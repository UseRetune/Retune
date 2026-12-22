'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const { isLoopbackHostname, validateServerBaseUrl } = require('../../src/plugins/playback-types');

const RESERVED_SEARXNG_PORT = 8080;
const DEFAULT_LOCAL_RPC_PORTS = [6464, 6463];

function isValidLocalRpcPort(port) {
  const n = Number(port);
  return Number.isInteger(n) && n >= 1024 && n <= 65535 && n !== RESERVED_SEARXNG_PORT;
}

function validateLoopbackRpcEndpoint(rawHost, rawPort, rawUrl) {
  if (rawUrl) {
    try {
      const parsed = new URL(String(rawUrl));
      if (!isLoopbackHostname(parsed.hostname)) return null;
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
        return null;
      }
      const port = Number(parsed.port || (parsed.protocol === 'https:' || parsed.protocol === 'wss:' ? 443 : 80));
      if (!isValidLocalRpcPort(port)) return null;
      return {
        host: parsed.hostname,
        port,
        origin: `${parsed.protocol}//${parsed.hostname}:${port}`
      };
    } catch {
      return null;
    }
  }
  const host = String(rawHost || '127.0.0.1').trim();
  if (!isLoopbackHostname(host)) return null;
  if (!isValidLocalRpcPort(rawPort)) return null;
  return {
    host,
    port: Number(rawPort),
    origin: `http://${host}:${Number(rawPort)}`
  };
}

function getDefaultDiscoveryPaths() {
  const paths = [];
  if (process.env.YTM_DREAMCOD_RPC_DISCOVERY_PATH) {
    paths.push(process.env.YTM_DREAMCOD_RPC_DISCOVERY_PATH);
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    paths.push(
      path.join(localAppData, 'Dreamcod', 'rpc-discovery.json'),
      path.join(appData, 'Dreamcod', 'rpc-discovery.json')
    );
  } else {
    const xdgRuntime = process.env.XDG_RUNTIME_DIR;
    if (xdgRuntime) paths.push(path.join(xdgRuntime, 'dreamcod-rpc.json'));
    paths.push(path.join(os.homedir(), '.config', 'dreamcod', 'rpc-discovery.json'));
  }
  return paths;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 800, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      ...options,
      signal: controller.signal
    });
    const text = await res.text().catch(() => '');
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Discovers a running Dreamcod Desktop Local RPC server on loopback.
 * Strictly verifies the `dreamcod-desktop-rpc` identity banner so services like
 * Discord RPC (which also binds 127.0.0.1:6463) or SearXNG (8080) are never mistaken for Dreamcod.
 */
async function discoverLocalDreamcodRpc(options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const discoveryPaths = Array.isArray(options.discoveryPaths)
    ? options.discoveryPaths
    : getDefaultDiscoveryPaths();

  const candidates = [];
  const seenOrigins = new Set();

  const addCandidate = (host, port, rawUrl, fileToken = null) => {
    const valid = validateLoopbackRpcEndpoint(host, port, rawUrl);
    if (!valid) return;
    const httpOrigin = `http://${valid.host}:${valid.port}`;
    if (seenOrigins.has(httpOrigin)) return;
    seenOrigins.add(httpOrigin);
    candidates.push({ ...valid, httpOrigin, fileToken });
  };

  for (const filePath of discoveryPaths) {
    try {
      if (!filePath || !fs.existsSync(filePath)) continue;
      const stat = fs.statSync(filePath);
      if (stat.size <= 0 || stat.size > 16384) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        addCandidate(
          parsed.bindHost || parsed.host || '127.0.0.1',
          parsed.port,
          parsed.httpUrl || parsed.url,
          typeof parsed.token === 'string' && parsed.token.trim() ? parsed.token.trim() : null
        );
      }
    } catch {
      // Ignore malformed/unreadable discovery files
    }
  }

  if (process.env.YTM_DREAMCOD_RPC_PORT) {
    addCandidate('127.0.0.1', Number(process.env.YTM_DREAMCOD_RPC_PORT), null, null);
  }

  const configuredPorts = Array.isArray(options.candidatePorts)
    ? options.candidatePorts
    : DEFAULT_LOCAL_RPC_PORTS;
  for (const p of configuredPorts) {
    addCandidate('127.0.0.1', p, null, null);
  }

  let rejectedNonDreamcod = false;
  for (const cand of candidates) {
    try {
      const infoRes = await fetchJsonWithTimeout(
        `${cand.httpOrigin}/rpc/v1/info`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' }
        },
        options.timeoutMs || 700,
        fetchImpl
      );
      if (!infoRes.ok || !infoRes.data || infoRes.data.service !== 'dreamcod-desktop-rpc') {
        rejectedNonDreamcod = true;
        continue;
      }

      const info = infoRes.data;
      const baseUrl = info.baseUrl ? validateServerBaseUrl(info.baseUrl) : null;
      const clientId = typeof info.clientId === 'string' && info.clientId.trim() ? info.clientId.trim() : null;
      const wsEndpoint = validateLoopbackRpcEndpoint(
        cand.host,
        cand.port,
        info.wsUrl || `ws://${cand.host}:${cand.port}/rpc/v1/ws`
      );
      if (!wsEndpoint) continue;

      return {
        available: true,
        host: cand.host,
        port: cand.port,
        httpOrigin: cand.httpOrigin,
        wsUrl: info.wsUrl && validateLoopbackRpcEndpoint(null, null, info.wsUrl)
          ? info.wsUrl
          : `ws://${cand.host}:${cand.port}/rpc/v1/ws`,
        rpcVersion: Number(info.rpcVersion) || 1,
        requiresToken: info.requiresToken !== false,
        capabilities: Array.isArray(info.capabilities) ? info.capabilities.map(String) : ['activity'],
        baseUrl,
        clientId,
        fileToken: cand.fileToken,
        actor: info.actor && typeof info.actor === 'object' ? info.actor : null
      };
    } catch {
      // Port closed or timed out
    }
  }

  return {
    available: false,
    reason: rejectedNonDreamcod ? 'non_dreamcod_service' : 'not_listening',
    detail: rejectedNonDreamcod
      ? 'Local loopback port is occupied by another service (not Dreamcod Desktop RPC).'
      : 'Dreamcod Desktop local RPC listener is not active.'
  };
}

/**
 * Queries optional well-known Resonance metadata on a Dreamcod server (`/.well-known/dreamcod-resonance.json`)
 * so official or self-hosted deployments can advertise a public PKCE clientId without manual copy-paste.
 */
async function discoverServerWellKnownResonance(baseUrl, fetchImpl = fetch) {
  const validBase = validateServerBaseUrl(baseUrl);
  if (!validBase) return null;
  try {
    const res = await fetchJsonWithTimeout(
      `${validBase}/.well-known/dreamcod-resonance.json`,
      { method: 'GET', headers: { Accept: 'application/json' } },
      1200,
      fetchImpl
    );
    if (!res.ok || !res.data || typeof res.data !== 'object') return null;
    const discoveredBase = res.data.baseUrl ? validateServerBaseUrl(res.data.baseUrl) : validBase;
    const clientId = typeof res.data.clientId === 'string' && res.data.clientId.trim()
      ? res.data.clientId.trim()
      : null;
    if (!clientId) return null;
    return {
      baseUrl: discoveredBase || validBase,
      clientId
    };
  } catch {
    return null;
  }
}

/**
 * Authenticated loopback WebSocket client for Dreamcod Desktop Local RPC.
 * Enforces explicit token verification, account identity matching, and clean shutdown.
 */
class DreamcodLocalRpcClient {
  constructor(options = {}) {
    this.endpoint = options.endpoint;
    this.token = options.token || null;
    this.clientId = options.clientId || null;
    this.expectedActorId = options.expectedActorId || null;
    this.webSocketFactory = options.webSocketFactory || ((url) => new WebSocket(url));
    this.onStateChange = options.onStateChange || (() => {});
    this.onRevoked = options.onRevoked || (() => {});

    this.ws = null;
    this.state = 'disconnected'; // disconnected | connecting | connected | unauthorized | account_mismatch
    this.actor = null;
    this.capabilities = [];
    this.pending = new Map();
    this.seq = 0;
    this.pingTimer = null;
    this.closedByClient = false;
  }

  _setState(next, detail = null) {
    this.state = next;
    try {
      this.onStateChange({
        state: next,
        actor: this.actor,
        capabilities: [...this.capabilities],
        detail
      });
    } catch {}
  }

  async connect() {
    if (!this.endpoint?.wsUrl) {
      throw new Error('Local Dreamcod RPC endpoint is missing.');
    }
    if (this.endpoint.requiresToken !== false && !this.token) {
      this._setState('unauthorized', 'Explicit local RPC authorization is required.');
      throw new Error('Explicit local RPC authorization token is required.');
    }
    this.closedByClient = false;
    this._setState('connecting');

    const ws = this.webSocketFactory(this.endpoint.wsUrl);
    this.ws = ws;

    await new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(err);
      };

      const timeout = setTimeout(() => {
        try { ws.close(); } catch {}
        fail(new Error('Dreamcod Desktop RPC handshake timed out.'));
      }, 4000);

      const handleOpen = () => {
        ws.send(
          JSON.stringify({
            type: 'auth',
            service: 'dreamcod-desktop-rpc',
            token: this.token,
            ...(this.clientId ? { clientId: this.clientId } : {})
          })
        );
      };

      const handleMessage = (raw) => {
        let frame;
        try {
          frame = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8'));
        } catch {
          return;
        }
        if (frame.type === 'hello') {
          if (frame.service && frame.service !== 'dreamcod-desktop-rpc') {
            try { ws.close(4003, 'invalid_service'); } catch {}
            this._setState('disconnected', 'Connected service is not Dreamcod Desktop RPC.');
            fail(new Error('Invalid local RPC service banner.'));
            return;
          }
          clearTimeout(timeout);
          this.actor = frame.actor && typeof frame.actor === 'object' ? frame.actor : null;
          this.capabilities = Array.isArray(frame.capabilities)
            ? frame.capabilities.map(String)
            : this.endpoint.capabilities || ['activity'];

          if (
            this.expectedActorId &&
            this.actor?.id &&
            String(this.actor.id) !== String(this.expectedActorId)
          ) {
            this._setState('account_mismatch', 'Dreamcod Desktop is signed into a different account.');
            try { ws.close(4002, 'account_mismatch'); } catch {}
            fail(new Error('Dreamcod Desktop account does not match active Remote Resonance account.'));
            return;
          }

          this._setState('connected');
          this._startPing();
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }
        if (frame.type === 'revoked' || frame.type === 'unauthorized') {
          clearTimeout(timeout);
          this._setState('unauthorized', frame.message || 'Local RPC authorization revoked.');
          void this.onRevoked(frame.reason || frame.message || 'revoked');
          fail(new Error(frame.message || 'Local RPC authorization revoked.'));
          return;
        }
        if (frame.type === 'ack' || frame.type === 'pong') {
          const entry = frame.id ? this.pending.get(frame.id) : null;
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(frame.id);
            entry.resolve(frame.result ?? frame);
          }
          return;
        }
        if (frame.type === 'error') {
          const entry = frame.id ? this.pending.get(frame.id) : null;
          const err = new Error(frame.message || 'Local RPC error.');
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(frame.id);
            entry.reject(err);
          } else if (!settled) {
            fail(err);
          }
        }
      };

      const handleClose = (code, reason) => {
        clearTimeout(timeout);
        this._stopPing();
        this.ws = null;
        for (const [id, entry] of this.pending) {
          clearTimeout(entry.timer);
          entry.reject(new Error(`Local RPC closed (${code}).`));
          this.pending.delete(id);
        }
        if (code === 4001) {
          this._setState('unauthorized', String(reason || 'Local RPC revoked.'));
          void this.onRevoked(String(reason || 'revoked'));
        } else if (this.state !== 'account_mismatch' && this.state !== 'unauthorized') {
          this._setState('disconnected');
        }
        if (!settled) {
          fail(new Error(`Local RPC connection closed (${code}).`));
        }
      };

      if (typeof ws.on === 'function') {
        ws.on('open', handleOpen);
        ws.on('message', handleMessage);
        ws.on('close', handleClose);
        ws.on('error', (err) => fail(err instanceof Error ? err : new Error('Local RPC error.')));
      } else if (typeof ws.addEventListener === 'function') {
        ws.addEventListener('open', handleOpen);
        ws.addEventListener('message', (ev) => handleMessage(ev.data));
        ws.addEventListener('close', (ev) => handleClose(ev.code, ev.reason));
        ws.addEventListener('error', () => fail(new Error('Local RPC socket error.')));
      }
    });
  }

  _startPing() {
    this._stopPing();
    this.pingTimer = setInterval(() => {
      if (this.state === 'connected') {
        void this._send('ping', {}).catch(() => {});
      }
    }, 20_000);
    this.pingTimer.unref?.();
  }

  _stopPing() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  _send(type, extra = {}) {
    if (!this.ws || this.state !== 'connected') {
      return Promise.reject(new Error('Local Dreamcod RPC is not connected.'));
    }
    const id = `lrpc_${++this.seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Local RPC command timed out.'));
      }, 5000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ type, id, ...extra }));
    });
  }

  async publishActivity(sessionKey, payload) {
    return this._send('publish', { sessionKey, payload });
  }

  async heartbeatActivity(sessionKey, payload) {
    return this._send('heartbeat', { sessionKey, payload });
  }

  async clearActivity(sessionKey) {
    return this._send('clear', { sessionKey });
  }

  close() {
    this.closedByClient = true;
    this._stopPing();
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Local RPC closed.'));
      this.pending.delete(id);
    }
    try {
      this.ws?.close(1000, 'client_closed');
    } catch {}
    this.ws = null;
    if (this.state !== 'unauthorized' && this.state !== 'account_mismatch') {
      this._setState('disconnected');
    }
  }
}

module.exports = {
  DEFAULT_LOCAL_RPC_PORTS,
  RESERVED_SEARXNG_PORT,
  isValidLocalRpcPort,
  validateLoopbackRpcEndpoint,
  getDefaultDiscoveryPaths,
  discoverLocalDreamcodRpc,
  discoverServerWellKnownResonance,
  DreamcodLocalRpcClient
};
