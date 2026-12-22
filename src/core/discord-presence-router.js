'use strict';

const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const DEFAULT_DISCORD_CLIENT_ID = '1583243219733315716';
const RETUNE_GITHUB_URL = 'https://github.com/UseRetune/Retune';

function sanitizeDiscordClientId(raw) {
  const trimmed = String(raw == null ? '' : raw).trim();
  if (!trimmed) return { ok: true, value: '' };
  if (/^\d{17,22}$/.test(trimmed)) return { ok: true, value: trimmed };
  return {
    ok: false,
    error: 'Discord Application ID must be a 17-22 digit numeric snowflake (or blank to inherit default).'
  };
}

const IPC_OPCODES = {
  HANDSHAKE: 0,
  FRAME: 1,
  CLOSE: 2,
  PING: 3,
  PONG: 4
};

const DISCORD_ACTIVITY_TYPE = {
  PLAYING: 0,
  LISTENING: 2,
  WATCHING: 3
};

const DEFAULT_CHANNEL_CONFIG = {
  enabled: true,
  showTitle: true,
  showArtist: true,
  showAlbum: true,
  showArtwork: true,
  showTimestamps: true,
  showProvider: true,
  customDetailsTemplate: '',
  customStateTemplate: '',
  showListenButton: true,
  showGetRetuneButton: true,
  privacyHideWhenPaused: false
};

function getDiscordIpcPipePath(id) {
  if (process.platform === 'win32') {
    return `\\\\?\\pipe\\discord-ipc-${id}`;
  }
  const { XDG_RUNTIME_DIR, TMPDIR, TMP, TEMP } = process.env;
  const prefix = XDG_RUNTIME_DIR || TMPDIR || TMP || TEMP || '/tmp';
  return `${prefix.replace(/\/$/, '')}/discord-ipc-${id}`;
}

function classifyDiscordEndpoint(apiEndpoint = '') {
  const host = String(apiEndpoint || '').toLowerCase();
  if (!host) return 'stable';
  if (host.includes('canary.discord')) return 'canary';
  if (host.includes('ptb.discord')) return 'ptb';
  if (host.includes('discord.com') || host.includes('discordapp.com')) return 'stable';
  return 'custom';
}

function channelDisplayName(channel) {
  if (channel === 'canary') return 'Discord Canary';
  if (channel === 'ptb') return 'Discord PTB';
  if (channel === 'stable') return 'Discord Stable';
  return 'Discord RPC Client';
}

function encodeDiscordIpcPacket(op, data) {
  const json = JSON.stringify(data);
  const len = Buffer.byteLength(json, 'utf8');
  const packet = Buffer.alloc(8 + len);
  packet.writeInt32LE(op, 0);
  packet.writeInt32LE(len, 4);
  packet.write(json, 8, len, 'utf8');
  return packet;
}

function decodeDiscordIpcFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const op = buffer.readInt32LE(offset);
    const len = buffer.readInt32LE(offset + 4);
    if (len < 0 || offset + 8 + len > buffer.length) break;
    const raw = buffer.slice(offset + 8, offset + 8 + len).toString('utf8');
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
    frames.push({ op, data });
    offset += 8 + len;
  }
  return { frames, remaining: buffer.slice(offset) };
}

function clampRpcString(val, fallback = '') {
  const clean = String(val || '').trim();
  if (!clean) return fallback;
  return (clean.length < 2 ? `${clean} ` : clean).slice(0, 128);
}

function applyTemplate(tpl, vars) {
  return String(tpl || '')
    .replace(/\{title\}/gi, vars.title || '')
    .replace(/\{artist\}/gi, vars.artist || '')
    .replace(/\{album\}/gi, vars.album || '')
    .replace(/\{provider\}/gi, vars.provider || 'Retune')
    .trim();
}

function formatDiscordActivityForClient(payload, channelCfg = {}) {
  if (!payload || !payload.title) return null;
  const cfg = { ...DEFAULT_CHANNEL_CONFIG, ...(channelCfg || {}) };
  if (!cfg.enabled) return null;

  const isPlaying = Boolean(payload.isPlaying);
  if (!isPlaying && cfg.privacyHideWhenPaused) return null;

  const providerName = String(payload.providerName || payload.appName || 'YouTube Music').trim();
  const svcId = String(payload.appId || payload.providerId || '').trim().toLowerCase();
  const isLive = Boolean(payload.isLive);
  const isVideo = payload.mediaType === 'video' || Boolean(payload.isVideo) || isLive || svcId === 'youtube' || svcId === 'twitch';
  const type = isVideo ? DISCORD_ACTIVITY_TYPE.WATCHING : DISCORD_ACTIVITY_TYPE.LISTENING;

  const title = cfg.showTitle ? clampRpcString(payload.title, isVideo ? 'Watching' : 'Listening') : 'Retune Media';
  const artist = cfg.showArtist ? clampRpcString(payload.artist, providerName) : '';
  const album = cfg.showAlbum ? clampRpcString(payload.album, '') : '';

  const detailsRaw = cfg.customDetailsTemplate
    ? applyTemplate(cfg.customDetailsTemplate, { title, artist, album, provider: providerName })
    : title;
  const defaultState = isLive
    ? (artist ? `LIVE · ${artist}` : `LIVE · ${providerName}`)
    : (artist || (cfg.showProvider ? providerName : 'Playing'));
  const stateRaw = cfg.customStateTemplate
    ? applyTemplate(cfg.customStateTemplate, { title, artist, album, provider: providerName })
    : defaultState;

  const activity = {
    type,
    details: clampRpcString(detailsRaw, isVideo ? 'Watching in Retune' : 'Listening in Retune'),
    state: clampRpcString(stateRaw, isPlaying ? 'Playing' : 'Paused'),
    instance: false
  };

  if (cfg.showArtwork && /^https?:\/\//i.test(String(payload.artwork || payload.artworkUrl || ''))) {
    const imgUrl = String(payload.artwork || payload.artworkUrl);
    activity.assets = {
      large_image: imgUrl.slice(0, 256),
      large_text: clampRpcString(album || title, 'Retune')
    };
  } else if (cfg.showProvider) {
    activity.assets = {
      large_text: clampRpcString(`${providerName} · Retune`, 'Retune')
    };
  }

  if (cfg.showTimestamps && isPlaying) {
    const now = Date.now();
    if (isLive) {
      const startTs = Number(payload.startTimestamp) || now;
      activity.timestamps = { start: startTs };
    } else if (Number(payload.duration) > 0) {
      const curSec = Math.max(0, Number(payload.currentTime) || 0);
      const durSec = Math.max(0, Number(payload.duration) || 0);
      const startTs = Number(payload.startTimestamp) || Math.round(now - curSec * 1000);
      const endTs = Number(payload.endTimestamp) || Math.round(startTs + durSec * 1000);
      if (endTs > now) {
        activity.timestamps = { start: startTs, end: endTs };
      }
    }
  }

  const buttons = [];
  const listenUrl = String(payload.trackUrl || payload.listenUrl || '');
  if (cfg.showListenButton && /^https?:\/\//i.test(listenUrl)) {
    const actionVerb = isVideo ? 'Watch on' : 'Open in';
    buttons.push({
      label: clampRpcString(`${actionVerb} ${providerName}`, isVideo ? 'Watch' : 'Listen').slice(0, 32),
      url: listenUrl.slice(0, 512)
    });
  }
  if (cfg.showGetRetuneButton !== false) {
    buttons.push({ label: 'Get Retune', url: RETUNE_GITHUB_URL });
  }
  if (buttons.length > 0) {
    activity.buttons = buttons.slice(0, 2);
  }

  return activity;
}

class DiscordPresenceRouter {
  constructor(userDataDir, options = {}) {
    this.userDataDir = userDataDir;
    this.filePath = path.join(userDataDir, 'retune-presence-router.json');
    this.fallbackClientId = String(options.clientId || DEFAULT_DISCORD_CLIENT_ID).trim() || DEFAULT_DISCORD_CLIENT_ID;
    this.pipeScanner = options.pipeScanner || null;
    this.config = this._loadConfig();
    this.activeClientId = this.config.defaultClientId || this.fallbackClientId;
    this.clientId = this.activeClientId;
    this.clients = new Map(); // id -> { id, pipeId, channel, label, apiEndpoint, user, socket, connected, ... }
    this.latestPayload = null;
    this.lastSentAtByClient = new Map();
    this._scanTimer = null;
    this._isScanning = false;
    this._destroying = false;
    this._switchEpoch = 0;
  }

  _loadConfig() {
    const saved = safeReadJson(this.filePath);
    if (saved && typeof saved === 'object') {
      const defCheck = sanitizeDiscordClientId(saved.defaultClientId);
      const savedMap = {};
      if (saved.clientIdsByService && typeof saved.clientIdsByService === 'object') {
        for (const [k, v] of Object.entries(saved.clientIdsByService)) {
          const svcKey = String(k || '').trim().toLowerCase().slice(0, 64);
          const vCheck = sanitizeDiscordClientId(v);
          if (svcKey && vCheck.ok && vCheck.value) savedMap[svcKey] = vCheck.value;
        }
      }
      return {
        globalEnabled: saved.globalEnabled !== false,
        defaultClientId: defCheck.ok ? defCheck.value : '',
        clientIdsByService: savedMap,
        channels: {
          stable: { ...DEFAULT_CHANNEL_CONFIG, ...(saved.channels?.stable || {}) },
          ptb: { ...DEFAULT_CHANNEL_CONFIG, ...(saved.channels?.ptb || {}) },
          canary: { ...DEFAULT_CHANNEL_CONFIG, ...(saved.channels?.canary || {}) },
          custom: { ...DEFAULT_CHANNEL_CONFIG, ...(saved.channels?.custom || {}) }
        }
      };
    }
    const initial = {
      globalEnabled: true,
      defaultClientId: '',
      clientIdsByService: {},
      channels: {
        stable: { ...DEFAULT_CHANNEL_CONFIG },
        ptb: { ...DEFAULT_CHANNEL_CONFIG },
        canary: { ...DEFAULT_CHANNEL_CONFIG },
        custom: { ...DEFAULT_CHANNEL_CONFIG }
      }
    };
    atomicWriteJson(this.filePath, initial);
    return initial;
  }

  resolveClientIdForService(serviceId = '') {
    const key = String(serviceId || '').trim().toLowerCase();
    if (key && this.config.clientIdsByService?.[key]) {
      return this.config.clientIdsByService[key];
    }
    return this.config.defaultClientId || this.fallbackClientId;
  }

  async _switchClientIdAndReconnect(nextClientId) {
    const targetId = String(nextClientId || '').trim() || this.fallbackClientId;
    const epoch = ++this._switchEpoch;
    for (const client of this.clients.values()) {
      if (client.connected) {
        this._sendClearToClient(client);
      }
      try {
        client.socket?.write?.(encodeDiscordIpcPacket(IPC_OPCODES.CLOSE, {}));
        client.socket?.destroy?.();
      } catch {}
      client.connected = false;
    }
    this.clients.clear();
    this.lastSentAtByClient.clear();
    this.activeClientId = targetId;
    this.clientId = targetId;

    // Wait briefly if a discovery scan is currently mid-flight so the new Client ID cleanly re-handshakes
    let waitSteps = 0;
    while (this._isScanning && waitSteps < 30) {
      if (epoch !== this._switchEpoch) return this.getStatus();
      await new Promise((r) => setTimeout(r, 50));
      waitSteps += 1;
    }
    if (epoch !== this._switchEpoch) return this.getStatus();
    return this.discoverAndConnect();
  }

  async updateClientIds(patch = {}) {
    let nextDefault = this.config.defaultClientId || '';
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'defaultClientId')) {
      const check = sanitizeDiscordClientId(patch.defaultClientId);
      if (!check.ok) {
        return { ok: false, error: check.error, status: this.getStatus() };
      }
      nextDefault = check.value;
    }

    const nextByService = { ...(this.config.clientIdsByService || {}) };
    if (patch && patch.clientIdsByService && typeof patch.clientIdsByService === 'object') {
      for (const [rawKey, rawVal] of Object.entries(patch.clientIdsByService)) {
        const svcKey = String(rawKey || '').trim().toLowerCase().slice(0, 64);
        if (!svcKey) continue;
        const check = sanitizeDiscordClientId(rawVal);
        if (!check.ok) {
          return { ok: false, error: `${svcKey}: ${check.error}`, status: this.getStatus() };
        }
        if (!check.value) {
          delete nextByService[svcKey];
        } else {
          nextByService[svcKey] = check.value;
        }
      }
    }

    this.config.defaultClientId = nextDefault;
    this.config.clientIdsByService = nextByService;
    this._saveConfig();

    const activeService = String(this.latestPayload?.appId || this.latestPayload?.providerId || '').trim().toLowerCase();
    const desiredClientId = this.resolveClientIdForService(activeService);
    if (desiredClientId !== this.activeClientId) {
      await this._switchClientIdAndReconnect(desiredClientId);
    } else if (this.latestPayload && this.config.globalEnabled) {
      this.publishActivity(this.latestPayload, true);
    }

    return { ok: true, status: this.getStatus() };
  }

  _saveConfig() {
    atomicWriteJson(this.filePath, this.config);
  }

  getChannelConfig(channel) {
    return { ...DEFAULT_CHANNEL_CONFIG, ...(this.config.channels[channel] || {}) };
  }

  setGlobalEnabled(flag) {
    this.config.globalEnabled = Boolean(flag);
    this._saveConfig();
    if (!this.config.globalEnabled) {
      this.clearAll();
    } else if (this.latestPayload) {
      this.publishActivity(this.latestPayload, true);
    }
    return this.getStatus();
  }

  updateChannelConfig(channel, patch = {}) {
    if (!['stable', 'ptb', 'canary', 'custom'].includes(channel)) return this.getStatus();
    const cur = this.getChannelConfig(channel);
    const next = { ...cur };
    for (const k of [
      'enabled', 'showTitle', 'showArtist', 'showAlbum', 'showArtwork',
      'showTimestamps', 'showProvider', 'showListenButton', 'showGetRetuneButton', 'privacyHideWhenPaused'
    ]) {
      if (typeof patch[k] === 'boolean') next[k] = patch[k];
    }
    if (typeof patch.customDetailsTemplate === 'string') next.customDetailsTemplate = patch.customDetailsTemplate.slice(0, 128);
    if (typeof patch.customStateTemplate === 'string') next.customStateTemplate = patch.customStateTemplate.slice(0, 128);
    this.config.channels[channel] = next;
    this._saveConfig();

    if (!next.enabled) {
      for (const client of this.clients.values()) {
        if (client.channel === channel) this._sendClearToClient(client);
      }
    } else if (this.latestPayload && this.config.globalEnabled) {
      this.publishActivity(this.latestPayload, true);
    }
    return this.getStatus();
  }

  _safeSocketWrite(sock, data, onError) {
    if (!sock || sock.destroyed || sock.writable === false || sock.writableEnded) return false;
    try {
      sock.write(data, (err) => {
        if (err) onError?.(err);
      });
      return true;
    } catch (err) {
      onError?.(err);
      return false;
    }
  }

  _handshakePipe(pipeId, timeoutMs = 1100) {
    if (typeof this.pipeScanner === 'function') {
      return this.pipeScanner(pipeId, this.clientId);
    }
    return new Promise((resolve) => {
      const pipePath = getDiscordIpcPipePath(pipeId);
      let settled = false;
      let recvBuf = Buffer.alloc(0);
      const sock = net.createConnection(pipePath);

      const finish = (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!res) {
          try { sock.destroy(); } catch {}
        }
        resolve(res);
      };

      const onHandshakeError = () => finish(null);
      const timer = setTimeout(() => finish(null), timeoutMs);
      sock.on('error', onHandshakeError);
      sock.once('connect', () => {
        this._safeSocketWrite(
          sock,
          encodeDiscordIpcPacket(IPC_OPCODES.HANDSHAKE, { v: 1, client_id: this.clientId }),
          () => finish(null)
        );
      });

      const onData = (chunk) => {
        recvBuf = Buffer.concat([recvBuf, chunk]);
        const { frames, remaining } = decodeDiscordIpcFrames(recvBuf);
        recvBuf = remaining;
        for (const f of frames) {
          if (f.op === IPC_OPCODES.FRAME && f.data?.cmd === 'DISPATCH' && f.data?.evt === 'READY') {
            sock.removeListener('data', onData);
            const apiEndpoint = f.data?.data?.config?.api_endpoint || '';
            const user = f.data?.data?.user || null;
            finish({ sock, apiEndpoint, user, pipeId, readyFrame: f.data, _onHandshakeError: onHandshakeError });
            return;
          }
          if (f.op === IPC_OPCODES.CLOSE) {
            finish(null);
            return;
          }
        }
      };
      sock.on('data', onData);
    });
  }

  _attachClientHandlers(entry) {
    const sock = entry.socket;
    if (!sock || typeof sock.on !== 'function') return;
    let buf = Buffer.alloc(0);
    const onSockError = (err) => {
      entry.connected = false;
      entry.lastError = err?.message || 'IPC socket error';
    };
    sock.on('error', onSockError);
    if (entry._onHandshakeError && typeof sock.removeListener === 'function') {
      sock.removeListener('error', entry._onHandshakeError);
      delete entry._onHandshakeError;
    }
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const { frames, remaining } = decodeDiscordIpcFrames(buf);
      buf = remaining;
      for (const f of frames) {
        if (f.op === IPC_OPCODES.PING) {
          this._safeSocketWrite(sock, encodeDiscordIpcPacket(IPC_OPCODES.PONG, f.data || {}), onSockError);
        } else if (f.op === IPC_OPCODES.FRAME && f.data?.evt === 'ERROR') {
          entry.lastError = String(f.data?.data?.message || 'Discord RPC frame error');
        } else if (f.op === IPC_OPCODES.CLOSE) {
          entry.connected = false;
          entry.lastError = 'Pipe closed by Discord client';
        }
      }
    });
    sock.once('close', () => {
      entry.connected = false;
      entry.disconnectCount += 1;
    });
  }

  async discoverAndConnect() {
    if (this._isScanning || this._destroying) return this.getStatus();
    this._isScanning = true;
    try {
      const results = await Promise.all(
        Array.from({ length: 10 }, (_x, id) => this._handshakePipe(id))
      );

      for (const hit of results) {
        if (!hit) continue;
        const channel = classifyDiscordEndpoint(hit.apiEndpoint);
        const key = `${channel}:ipc-${hit.pipeId}`;
        const existing = this.clients.get(key);
        if (existing && existing.connected) {
          // Already holding an active connection on this exact pipe
          this._safeSocketWrite(hit.sock, encodeDiscordIpcPacket(IPC_OPCODES.CLOSE, {}), () => {});
          try { hit.sock?.end?.(); } catch {}
          continue;
        }
        if (existing?.socket && !existing.socket.destroyed) {
          try { existing.socket.destroy(); } catch {}
        }

        const entry = {
          id: key,
          pipeId: hit.pipeId,
          channel,
          label: channelDisplayName(channel),
          apiEndpoint: hit.apiEndpoint || '',
          user: hit.user ? { username: hit.user.username, id: hit.user.id } : null,
          socket: hit.sock || null,
          _onHandshakeError: hit._onHandshakeError || null,
          connected: true,
          lastUpdateAt: null,
          lastError: null,
          disconnectCount: existing?.disconnectCount || 0
        };
        this.clients.set(key, entry);
        this._attachClientHandlers(entry);
      }

      if (this.latestPayload && this.config.globalEnabled) {
        this.publishActivity(this.latestPayload, true);
      }
    } finally {
      this._isScanning = false;
    }
    return this.getStatus();
  }

  startPolling(intervalMs = 20000) {
    if (this._scanTimer) return;
    this.discoverAndConnect().catch(() => {});
    this._scanTimer = setInterval(() => {
      this.discoverAndConnect().catch(() => {});
    }, Math.max(5000, intervalMs));
  }

  stopPolling() {
    if (this._scanTimer) {
      clearInterval(this._scanTimer);
      this._scanTimer = null;
    }
  }

  _sendActivityToClient(client, activity) {
    if (!client?.connected || !client?.socket) return false;
    const packet = encodeDiscordIpcPacket(IPC_OPCODES.FRAME, {
      cmd: 'SET_ACTIVITY',
      args: { pid: process.pid, activity },
      nonce: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`
    });
    const ok = this._safeSocketWrite(client.socket, packet, (err) => {
      client.connected = false;
      client.lastError = err?.message || 'Failed writing RPC frame';
    });
    if (!ok) {
      client.connected = false;
      return false;
    }
    client.lastUpdateAt = Date.now();
    client.lastError = null;
    return true;
  }

  _sendClearToClient(client) {
    return this._sendActivityToClient(client, null);
  }

  publishActivity(payload, force = false) {
    if (this._destroying) return { sentCount: 0, destroying: true };
    this.latestPayload = payload ? { ...payload } : null;
    if (!payload || !payload.title || !this.config.globalEnabled) {
      this.clearAll();
      return { sentCount: 0 };
    }
    const serviceId = String(payload.appId || payload.providerId || '').trim().toLowerCase();
    const targetClientId = this.resolveClientIdForService(serviceId);
    if (targetClientId !== this.activeClientId) {
      this._switchClientIdAndReconnect(targetClientId).catch(() => {});
      return { sentCount: 0, reconnectingClientId: targetClientId };
    }
    const now = Date.now();
    let sentCount = 0;
    for (const client of this.clients.values()) {
      if (!client.connected) continue;
      const chCfg = this.getChannelConfig(client.channel);
      if (!chCfg.enabled) {
        this._sendClearToClient(client);
        continue;
      }
      const last = this.lastSentAtByClient.get(client.id) || 0;
      if (!force && now - last < 1200) continue;

      const activity = formatDiscordActivityForClient(payload, chCfg);
      if (!activity) {
        this._sendClearToClient(client);
        continue;
      }
      if (this._sendActivityToClient(client, activity)) {
        this.lastSentAtByClient.set(client.id, now);
        sentCount += 1;
      }
    }
    return { sentCount };
  }

  clearAll() {
    let clearedCount = 0;
    for (const client of this.clients.values()) {
      if (client.connected && this._sendClearToClient(client)) {
        clearedCount += 1;
      }
    }
    return { clearedCount };
  }

  async shutdownGracefully(timeoutMs = 500) {
    this._destroying = true;
    this._switchEpoch += 1;
    this.stopPolling();
    this.latestPayload = null;
    const waitPromises = [];
    for (const client of this.clients.values()) {
      const sock = client.socket;
      const wasConnected = Boolean(client.connected);
      if (sock && !sock.destroyed && wasConnected) {
        this._sendActivityToClient(client, null);
      }
      client.connected = false;
      if (!sock || sock.destroyed) continue;
      this._safeSocketWrite(sock, encodeDiscordIpcPacket(IPC_OPCODES.CLOSE, {}), () => {});
      const done = new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(t);
          try { if (!sock.destroyed) sock.destroy(); } catch {}
          resolve();
        };
        const t = setTimeout(finish, Math.max(50, timeoutMs));
        if (typeof sock.once === 'function') {
          sock.once('close', finish);
          sock.once('error', finish);
          sock.once('finish', finish);
        }
        try {
          if (typeof sock.end === 'function') sock.end();
          else finish();
        } catch {
          finish();
        }
      });
      waitPromises.push(done);
    }
    if (waitPromises.length > 0) {
      await Promise.race([
        Promise.allSettled(waitPromises),
        new Promise((r) => setTimeout(r, Math.max(80, timeoutMs + 50)))
      ]);
    }
    this.clients.clear();
    this.lastSentAtByClient.clear();
    return { ok: true };
  }

  destroy() {
    this._destroying = true;
    this._switchEpoch += 1;
    this.stopPolling();
    this.latestPayload = null;
    for (const client of this.clients.values()) {
      const sock = client.socket;
      const wasConnected = Boolean(client.connected);
      client.connected = false;
      if (sock && !sock.destroyed) {
        if (wasConnected) {
          this._safeSocketWrite(sock, encodeDiscordIpcPacket(IPC_OPCODES.FRAME, {
            cmd: 'SET_ACTIVITY',
            args: { pid: process.pid, activity: null },
            nonce: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`
          }), () => {});
        }
        this._safeSocketWrite(sock, encodeDiscordIpcPacket(IPC_OPCODES.CLOSE, {}), () => {});
        try { sock.end?.(); } catch {}
        try { sock.destroy?.(); } catch {}
      }
    }
    this.clients.clear();
  }

  getStatus() {
    return {
      globalEnabled: this.config.globalEnabled,
      defaultClientId: this.config.defaultClientId || '',
      fallbackClientId: this.fallbackClientId,
      effectiveDefaultClientId: this.config.defaultClientId || this.fallbackClientId,
      activeClientId: this.activeClientId,
      clientIdsByService: { ...(this.config.clientIdsByService || {}) },
      channels: this.config.channels,
      clients: Array.from(this.clients.values()).map((c) => ({
        id: c.id,
        pipeId: c.pipeId,
        channel: c.channel,
        label: c.label,
        apiEndpoint: c.apiEndpoint,
        username: c.user?.username || null,
        connected: Boolean(c.connected),
        enabled: Boolean(this.getChannelConfig(c.channel).enabled),
        lastUpdateAt: c.lastUpdateAt,
        lastError: c.lastError,
        disconnectCount: c.disconnectCount
      }))
    };
  }
}

module.exports = {
  DEFAULT_DISCORD_CLIENT_ID,
  RETUNE_GITHUB_URL,
  sanitizeDiscordClientId,
  DEFAULT_CHANNEL_CONFIG,
  IPC_OPCODES,
  DISCORD_ACTIVITY_TYPE,
  getDiscordIpcPipePath,
  classifyDiscordEndpoint,
  encodeDiscordIpcPacket,
  decodeDiscordIpcFrames,
  formatDiscordActivityForClient,
  DiscordPresenceRouter
};
