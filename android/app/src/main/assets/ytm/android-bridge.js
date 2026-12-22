(function () {
  if (window.ytmCyberDesktop) return;

  // Force 1:1 mobile viewport scaling even if YouTube Music set a desktop viewport
  try {
    var head = document.head || document.documentElement;
    if (head) {
      var vp = document.querySelector('meta[name="viewport"]');
      if (!vp) {
        vp = document.createElement('meta');
        vp.name = 'viewport';
        head.appendChild(vp);
      }
      vp.content = 'width=device-width, initial-scale=1.0, viewport-fit=cover';
    }
  } catch {}

  // Keep Sign in / Profile accessible inside the hamburger drawer
  function syncDrawerAccountItem() {
    try {
      const guide = document.querySelector('ytmusic-guide-renderer #sections') || document.querySelector('ytmusic-guide-renderer');
      if (!guide) return;

      const signInEl = document.querySelector('ytmusic-nav-bar .sign-in-link');
      const profileBtn = document.querySelector('ytmusic-nav-bar ytmusic-topbar-menu-button-renderer button, ytmusic-nav-bar ytmusic-topbar-menu-button-renderer');
      const avatarImg = document.querySelector('ytmusic-nav-bar ytmusic-topbar-menu-button-renderer img');
      const avatarSrc = avatarImg && avatarImg.src ? avatarImg.src : '';

      let btn = document.getElementById('ytm-android-drawer-account');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'ytm-android-drawer-account';
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const drawer = document.querySelector('tp-yt-app-drawer#guide');
          if (drawer && typeof drawer.close === 'function') drawer.close();
          const targetSignIn = document.querySelector('ytmusic-nav-bar .sign-in-link');
          if (targetSignIn) {
            targetSignIn.click();
            return;
          }
          const targetProfile = document.querySelector('ytmusic-nav-bar ytmusic-topbar-menu-button-renderer button, ytmusic-nav-bar ytmusic-topbar-menu-button-renderer');
          if (targetProfile) targetProfile.click();
        });
        guide.prepend(btn);
      }

      const desiredMode = signInEl ? 'signin' : (profileBtn ? 'profile' : 'signin');
      if (btn.dataset.mode === desiredMode && btn.dataset.avatar === avatarSrc) return;
      btn.dataset.mode = desiredMode;
      btn.dataset.avatar = avatarSrc;
      btn.textContent = '';

      if (avatarSrc) {
        const img = document.createElement('img');
        img.src = avatarSrc;
        img.alt = 'Profile';
        btn.appendChild(img);
      }
      const label = document.createElement('span');
      label.textContent = desiredMode === 'profile' ? 'Profile & Account' : 'Sign in to YouTube Music';
      btn.appendChild(label);
    } catch {}
  }

  if (typeof MutationObserver !== 'undefined') {
    let syncScheduled = false;
    const drawerObserver = new MutationObserver(() => {
      if (syncScheduled) return;
      syncScheduled = true;
      requestAnimationFrame(() => {
        syncScheduled = false;
        syncDrawerAccountItem();
      });
    });
    const startObs = () => {
      if (document.body) {
        drawerObserver.observe(document.body, { childList: true, subtree: true });
        syncDrawerAccountItem();
      } else {
        setTimeout(startObs, 200);
      }
    };
    startObs();
  }

  const STORAGE_KEY = 'ytm_cyber_android_store_v1';
  const PLUGIN_KEY = 'ytm_cyber_android_dreamcod_v1';
  const DEFAULT_BASE_URL = 'https://dreamcod.now';
  const SUPPORTED_SCOPES = [
    'activity:write',
    'activity:read',
    'widget:music:write',
    'widget:music:read',
    'profile:identity:read'
  ];

  // --- Native Fetch Bridge (bypasses music.youtube.com CORS/CSP) ---
  const pendingFetches = new Map();
  let fetchSeq = 0;

  window.__ytmNativeFetchCallback = function (reqId, errMsg, payloadJson) {
    const entry = pendingFetches.get(reqId);
    if (!entry) return;
    pendingFetches.delete(reqId);
    if (errMsg) {
      entry.reject(new Error(errMsg));
      return;
    }
    try {
      const res = JSON.parse(payloadJson || '{}');
      entry.resolve({
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        headers: {
          get: (name) => {
            const lower = String(name || '').toLowerCase();
            for (const k of Object.keys(res.headers || {})) {
              if (k.toLowerCase() === lower) return res.headers[k];
            }
            return null;
          }
        },
        text: async () => res.body || '',
        json: async () => JSON.parse(res.body || '{}')
      });
    } catch (e) {
      entry.reject(e);
    }
  };

  function nativeFetch(url, init = {}) {
    if (!window.YtmAndroidNative || typeof window.YtmAndroidNative.nativeFetch !== 'function') {
      return fetch(url, init);
    }
    const reqId = 'f_' + (++fetchSeq);
    const method = String(init.method || 'GET').toUpperCase();
    const headersObj = {};
    if (init.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => { headersObj[k] = v; });
      } else if (typeof init.headers === 'object') {
        Object.assign(headersObj, init.headers);
      }
    }
    const body = typeof init.body === 'string' ? init.body : '';
    return new Promise((resolve, reject) => {
      pendingFetches.set(reqId, { resolve, reject });
      window.YtmAndroidNative.nativeFetch(reqId, String(url), method, JSON.stringify(headersObj), body);
    });
  }

  function openExternal(url) {
    if (window.YtmAndroidNative && typeof window.YtmAndroidNative.openExternalUrl === 'function') {
      window.YtmAndroidNative.openExternalUrl(String(url));
    } else {
      window.open(String(url), '_blank', 'noopener');
    }
  }

  // --- Persistent Storage ---
  function readStore() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
    } catch {
      return {};
    }
  }
  function writeStore(obj) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
    } catch {}
  }

  // --- Dreamcod Connect Plugin State ---
  function defaultPluginData() {
    return {
      installed: false,
      enabled: false,
      config: {
        baseUrl: DEFAULT_BASE_URL,
        clientId: '',
        publishRichPresence: true,
        syncMusicWidget: true,
        allowOfflinePublishing: true,
        autoConnectLocalRpc: false,
        requestActivityRead: true,
        requestMusicWidgetRead: true,
        ttlSeconds: 45,
        sessionKey: 'ytm-android'
      },
      accounts: [],
      activeAccountId: null
    };
  }

  function loadPluginData() {
    try {
      const raw = JSON.parse(localStorage.getItem(PLUGIN_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return defaultPluginData();
      const def = defaultPluginData();
      return {
        installed: Boolean(raw.installed),
        enabled: Boolean(raw.installed && raw.enabled),
        config: { ...def.config, ...(raw.config || {}) },
        accounts: Array.isArray(raw.accounts) ? raw.accounts : [],
        activeAccountId: raw.activeAccountId || null
      };
    } catch {
      return defaultPluginData();
    }
  }

  let pluginData = loadPluginData();
  function savePluginData() {
    try {
      localStorage.setItem(PLUGIN_KEY, JSON.stringify(pluginData));
    } catch {}
  }

  let authFlow = { status: 'idle', flow: null, userCode: null, verificationUri: null, error: null, reason: null };
  let authAbortController = null;
  let pubState = {
    connectionState: 'idle',
    transport: 'none',
    lastError: null,
    lastPublishedAtMs: null,
    lastHeartbeatAtMs: null,
    publishedActivity: null,
    serverState: null
  };
  let latestSnapshot = null;
  let lastPublishedSig = '';
  let publishDebounceTimer = null;
  let heartbeatTimer = null;
  let sequence = Date.now();
  const stateListeners = new Set();

  function getActiveAccount() {
    if (!pluginData.accounts.length) return null;
    return pluginData.accounts.find((a) => a.id === pluginData.activeAccountId) || pluginData.accounts[0];
  }

  function buildRequiredScopes(cfg) {
    const scopes = ['profile:identity:read'];
    if (cfg.publishRichPresence !== false) {
      scopes.push('activity:write');
      if (cfg.requestActivityRead !== false) scopes.push('activity:read');
    }
    if (cfg.syncMusicWidget !== false) {
      scopes.push('widget:music:write');
      if (cfg.requestMusicWidgetRead !== false) scopes.push('widget:music:read');
    }
    return scopes;
  }

  function buildPublicPlugin() {
    const active = getActiveAccount();
    const cfg = pluginData.config;
    const reqScopes = buildRequiredScopes(cfg);
    const granted = Array.isArray(active?.scopes) ? active.scopes : [];
    const missing = active ? reqScopes.filter((s) => !granted.includes(s)) : [];
    const hasWrite = granted.includes('activity:write');
    const hasWidgetWrite = granted.includes('widget:music:write');
    const connected = pubState.connectionState === 'connected' || pubState.connectionState === 'rest_fallback';

    return {
      id: 'dreamcod-connect',
      name: 'Dreamcod Connect',
      version: '2.0.0',
      official: true,
      optional: true,
      description: 'Remote Resonance Rich Presence and Living Profile Music Widget synchronization.',
      installed: pluginData.installed,
      enabled: pluginData.enabled,
      config: { ...cfg },
      accounts: pluginData.accounts.map((a) => ({
        id: a.id,
        username: a.username,
        displayName: a.displayName,
        avatarUrl: a.avatarUrl,
        scopes: a.scopes || []
      })),
      activeAccount: active
        ? { id: active.id, username: active.username, displayName: active.displayName, avatarUrl: active.avatarUrl, scopes: active.scopes || [] }
        : null,
      authFlow: { ...authFlow },
      supportedScopes: SUPPORTED_SCOPES,
      publisher: {
        ...pubState,
        permissions: {
          hasAccount: Boolean(active),
          requiredScopes: reqScopes,
          grantedScopes: granted,
          missingScopes: missing,
          missingRichPresence: Boolean(active && cfg.publishRichPresence && !hasWrite),
          missingMusicWidget: Boolean(active && cfg.syncMusicWidget && !hasWidgetWrite),
          missingWidgetRead: Boolean(active && cfg.requestMusicWidgetRead && !granted.includes('widget:music:read'))
        },
        capabilities: {
          richPresence: {
            enabledByUser: cfg.publishRichPresence !== false,
            hasScope: hasWrite,
            status: !active ? 'not_connected' : !hasWrite ? 'missing_scope' : connected ? 'active' : pubState.connectionState,
            transport: pubState.transport,
            reason: pubState.lastError,
            actionRequired: !active ? 'connect_account' : !hasWrite ? 'authorize_scopes' : null
          },
          musicWidget: {
            enabledByUser: cfg.syncMusicWidget !== false,
            hasScope: hasWidgetWrite,
            hasReadScope: granted.includes('widget:music:read'),
            serverConfigured: pubState.serverState?.musicWidget?.configured ?? null,
            serverMode: pubState.serverState?.musicWidget?.mode ?? null,
            showWhileOffline: pubState.serverState?.musicWidget?.showWhileOffline ?? null,
            widgetState: pubState.serverState?.musicWidget ?? null,
            status: !active ? 'not_connected' : !hasWidgetWrite ? 'missing_scope' : connected ? 'active' : pubState.connectionState,
            reason: pubState.lastError,
            actionRequired: !active ? 'connect_account' : !hasWidgetWrite ? 'authorize_scopes' : null
          },
          localRpc: {
            status: 'unavailable',
            host: null,
            port: null,
            actor: null,
            capabilities: [],
            accountMismatch: false,
            detail: 'Local Desktop RPC is desktop-only; Remote Resonance REST is active on Android.',
            checkedAtMs: Date.now()
          },
          remoteResonance: {
            connected,
            transport: pubState.transport,
            isDreamcodOnline: pubState.serverState?.online ?? null,
            isInvisible: pubState.serverState?.invisible ?? null,
            allowOfflinePublishing: cfg.allowOfflinePublishing !== false
          }
        },
        localRpc: {
          status: 'unavailable',
          detail: 'Desktop-only'
        }
      }
    };
  }

  function emitPluginChange() {
    const plugin = buildPublicPlugin();
    for (const cb of stateListeners) {
      try {
        cb({ pluginId: 'dreamcod-connect', plugin });
      } catch {}
    }
  }

  async function ensureFreshToken(account) {
    if (!account?.tokens?.accessToken) throw new Error('No access token.');
    if (Date.now() < (account.tokens.expiresAtMs || 0) - 30000) {
      return account.tokens.accessToken;
    }
    if (!account.tokens.refreshToken) return account.tokens.accessToken;
    const baseUrl = pluginData.config.baseUrl || DEFAULT_BASE_URL;
    const resp = await nativeFetch(new URL('/api/v1/oauth/token', baseUrl).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grantType: 'refresh_token',
        clientId: pluginData.config.clientId,
        refreshToken: account.tokens.refreshToken
      })
    });
    if (!resp.ok) throw new Error('Token refresh failed (' + resp.status + ')');
    const data = await resp.json();
    account.tokens = {
      accessToken: String(data.accessToken),
      refreshToken: data.refreshToken || account.tokens.refreshToken,
      expiresAtMs: Date.now() + (Number(data.expiresIn) || 7200) * 1000,
      scope: data.scope || account.tokens.scope
    };
    savePluginData();
    return account.tokens.accessToken;
  }

  async function authedApi(path, init = {}) {
    const account = getActiveAccount();
    if (!account) throw new Error('Not connected');
    const token = await ensureFreshToken(account);
    const baseUrl = pluginData.config.baseUrl || DEFAULT_BASE_URL;
    const headers = { Authorization: 'Bearer ' + token, ...(init.headers || {}) };
    if (init.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const resp = await nativeFetch(new URL(path, baseUrl).toString(), { ...init, headers });
    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      throw new Error(errBody.error_description || errBody.message || 'HTTP ' + resp.status);
    }
    return resp.json().catch(() => ({}));
  }

  async function refreshRemoteStatus() {
    if (!pluginData.installed || !pluginData.enabled || !getActiveAccount()) return;
    try {
      const me = await authedApi('/api/v1/activity/me', { method: 'GET' });
      pubState.serverState = me;
      const acct = getActiveAccount();
      if (acct && me?.actor) {
        acct.username = me.actor.username || acct.username;
        acct.displayName = me.actor.displayName || acct.displayName;
        acct.avatarUrl = me.actor.avatarUrl || acct.avatarUrl;
        if (Array.isArray(me.scopes)) acct.scopes = me.scopes;
        savePluginData();
      }
      pubState.connectionState = 'rest_fallback';
      pubState.transport = 'rest';
      pubState.lastError = null;
    } catch (e) {
      pubState.connectionState = 'error';
      pubState.lastError = e.message;
    }
    emitPluginChange();
  }

  // Bridge Cyber PiP button & HTMLVideoElement.requestPictureInPicture to Android Native PiP
  document.addEventListener('click', function (e) {
    const pipBtn = e.target && e.target.closest ? e.target.closest('#ytm-cyber-pip-btn') : null;
    if (pipBtn && window.YtmAndroidNative && typeof window.YtmAndroidNative.enterPip === 'function') {
      e.preventDefault();
      e.stopImmediatePropagation();
      window.YtmAndroidNative.enterPip();
    }
  }, true);

  if (typeof HTMLVideoElement !== 'undefined' && window.YtmAndroidNative && typeof window.YtmAndroidNative.enterPip === 'function') {
    HTMLVideoElement.prototype.requestPictureInPicture = function () {
      window.YtmAndroidNative.enterPip();
      return Promise.resolve();
    };
  }

  function schedulePublishSnapshot(snap) {
    latestSnapshot = snap;
    if (window.YtmAndroidNative && typeof window.YtmAndroidNative.setPlaybackActive === 'function') {
      window.YtmAndroidNative.setPlaybackActive(Boolean(snap && snap.isPlaying));
    }
    if (publishDebounceTimer) clearTimeout(publishDebounceTimer);
    publishDebounceTimer = setTimeout(() => {
      publishDebounceTimer = null;
      void publishSnapshot(latestSnapshot);
    }, 250);
  }

  async function publishSnapshot(snap) {
    latestSnapshot = snap;
    if (!pluginData.installed || !pluginData.enabled) return;
    const acct = getActiveAccount();
    if (!acct) return;
    const cfg = pluginData.config;
    const key = cfg.sessionKey || 'ytm-android';
    const sig = snap && snap.title
      ? `${snap.title}|${snap.artist || ''}|${snap.album || ''}|${Boolean(snap.isPlaying)}`
      : '__CLEAR__';
    if (sig === lastPublishedSig && pubState.connectionState === 'rest_fallback') return;
    lastPublishedSig = sig;

    try {
      if (!snap || !snap.title) {
        await authedApi('/api/v1/activity/sessions/' + encodeURIComponent(key), { method: 'DELETE' });
        pubState.publishedActivity = null;
        stopHeartbeat();
        emitPluginChange();
        return;
      }
      const status = snap.isPlaying ? 'playing' : 'paused';
      const nowMs = Date.now();
      const payload = {
        activityType: 'listening',
        title: snap.title,
        subtitle: snap.artist || 'YouTube Music',
        ...(snap.album ? { album: snap.album } : {}),
        providerName: 'YouTube Music',
        providerId: 'youtube-music',
        ...(snap.artworkUrl ? { artwork: { url: snap.artworkUrl, alt: snap.title } } : {}),
        playback: {
          status,
          ...(typeof snap.durationMs === 'number' ? { durationMs: snap.durationMs } : {}),
          ...(typeof snap.positionMs === 'number' ? { positionMs: snap.positionMs } : {}),
          startedAtMs: status === 'playing' ? nowMs - Math.max(0, snap.positionMs || 0) : undefined,
          ...(status === 'paused' ? { pausedAtMs: nowMs } : {})
        },
        ...(snap.listenUrl ? { links: [{ label: 'Listen', url: snap.listenUrl }] } : {}),
        sequence: ++sequence,
        ttlSeconds: cfg.ttlSeconds || 45,
        syncMusicWidget: cfg.syncMusicWidget !== false
      };
      await authedApi('/api/v1/activity/sessions/' + encodeURIComponent(key), {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      pubState.connectionState = 'rest_fallback';
      pubState.transport = 'rest';
      pubState.lastPublishedAtMs = nowMs;
      pubState.publishedActivity = payload;
      pubState.lastError = null;
      if (status === 'playing') startHeartbeat();
      else stopHeartbeat();
    } catch (e) {
      pubState.connectionState = 'error';
      pubState.lastError = e.message;
    }
    emitPluginChange();
  }

  function startHeartbeat() {
    if (heartbeatTimer) return;
    heartbeatTimer = setInterval(async () => {
      if (!pluginData.enabled || !getActiveAccount() || !latestSnapshot?.isPlaying) {
        stopHeartbeat();
        return;
      }
      try {
        const key = pluginData.config.sessionKey || 'ytm-android';
        await authedApi('/api/v1/activity/sessions/' + encodeURIComponent(key) + '/heartbeat', {
          method: 'POST',
          body: JSON.stringify({ sequence: ++sequence, ttlSeconds: pluginData.config.ttlSeconds || 45 })
        });
        pubState.lastHeartbeatAtMs = Date.now();
        emitPluginChange();
      } catch {}
    }, 25000);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  let immediatePollWake = null;
  window.__ytmDreamcodOnResume = function () {
    if (typeof immediatePollWake === 'function') immediatePollWake();
  };

  async function pollDeviceTokenInBackground(baseUrl, clientId, deviceCode, scopes, intervalSec, signal) {
    let intervalMs = Math.max(2000, (Number(intervalSec) || 5) * 1000);
    const deadline = Date.now() + 600000;
    try {
      while (Date.now() < deadline) {
        if (signal.aborted) return;
        await new Promise((r) => {
          const t = setTimeout(() => { immediatePollWake = null; r(); }, intervalMs);
          immediatePollWake = () => { clearTimeout(t); immediatePollWake = null; r(); };
        });
        if (signal.aborted) return;

        const tokResp = await nativeFetch(new URL('/api/v1/oauth/token', baseUrl).toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            grantType: 'device_code',
            clientId,
            deviceCode
          })
        });
        if (tokResp.ok) {
          const tok = await tokResp.json();
          const tokens = {
            accessToken: String(tok.accessToken),
            refreshToken: tok.refreshToken || null,
            expiresAtMs: Date.now() + (Number(tok.expiresIn) || 7200) * 1000,
            scope: tok.scope || scopes.join(' ')
          };
          const actor = tok.actor || {};
          const acctId = String(actor.id || actor.username || 'dreamcod_' + Date.now());
          const nextAcct = {
            id: acctId,
            username: actor.username || 'Dreamcod User',
            displayName: actor.displayName || actor.username || 'Dreamcod User',
            avatarUrl: actor.avatarUrl || null,
            scopes: String(tokens.scope || '').split(/\s+/).filter(Boolean),
            tokens
          };
          pluginData.accounts = pluginData.accounts.filter((a) => a.id !== acctId).concat([nextAcct]);
          pluginData.activeAccountId = acctId;
          savePluginData();
          authFlow = { status: 'idle', flow: null, userCode: null, verificationUri: null, error: null, reason: null };
          lastPublishedSig = '';
          await refreshRemoteStatus();
          if (latestSnapshot) void publishSnapshot(latestSnapshot);
          return;
        }
        const errBody = await tokResp.json().catch(() => ({}));
        if (errBody.error === 'authorization_pending') continue;
        if (errBody.error === 'slow_down') { intervalMs += 2000; continue; }
        throw new Error(errBody.error_description || errBody.message || 'Authorization failed');
      }
      throw new Error('Device authorization timed out');
    } catch (e) {
      if (!signal.aborted) {
        authFlow = { status: 'error', flow: null, userCode: null, verificationUri: null, error: e.message, reason: null };
        emitPluginChange();
      }
    }
  }

  async function startDeviceFlow(payload = {}) {
    if (authAbortController) authAbortController.abort();
    authAbortController = new AbortController();
    const signal = authAbortController.signal;

    const baseUrl = String(payload.baseUrl || pluginData.config.baseUrl || DEFAULT_BASE_URL).trim();
    const clientId = String(payload.clientId || pluginData.config.clientId || '').trim();
    if (!clientId) {
      authFlow = { status: 'error', flow: 'device', userCode: null, verificationUri: null, error: 'Dreamcod Application Client ID (dca_...) is required.', reason: null };
      emitPluginChange();
      return { ok: false, error: authFlow.error };
    }
    pluginData.config.baseUrl = baseUrl;
    pluginData.config.clientId = clientId;
    savePluginData();

    const scopes = buildRequiredScopes(pluginData.config);
    authFlow = { status: 'pending', flow: 'device', userCode: null, verificationUri: null, error: null, reason: 'Requesting device code...' };
    emitPluginChange();

    try {
      const codeResp = await nativeFetch(new URL('/api/v1/oauth/device/code', baseUrl).toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, scopes })
      });
      if (!codeResp.ok) {
        const err = await codeResp.json().catch(() => ({}));
        throw new Error(err.error_description || err.message || 'Device auth failed (' + codeResp.status + ')');
      }
      const codeData = await codeResp.json();
      const verifyUrl = codeData.verificationUriComplete || codeData.verificationUri;
      authFlow = {
        status: 'pending',
        flow: 'device',
        userCode: codeData.userCode || null,
        verificationUri: verifyUrl || null,
        error: null,
        reason: 'Approve in your browser'
      };
      emitPluginChange();
      if (verifyUrl) openExternal(verifyUrl);

      void pollDeviceTokenInBackground(baseUrl, clientId, codeData.deviceCode, scopes, codeData.interval, signal);
      return { ok: true, plugin: buildPublicPlugin() };
    } catch (e) {
      authFlow = { status: signal.aborted ? 'idle' : 'error', flow: null, userCode: null, verificationUri: null, error: signal.aborted ? null : e.message, reason: null };
      emitPluginChange();
      return { ok: false, error: e.message };
    }
  }

  // --- Expose window.ytmCyberDesktop ---
  window.ytmCyberDesktop = {
    isDesktopApp: true,
    platform: 'android',

    storageGet: async (keys) => {
      const store = readStore();
      if (!keys) return store;
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k];
      }
      return out;
    },
    storageSet: async (items) => {
      if (!items || typeof items !== 'object') return;
      const store = readStore();
      Object.assign(store, items);
      writeStore(store);
    },

    navGetState: async () => ({ canGoBack: window.history.length > 1, canGoForward: false }),
    navBack: async () => { window.history.back(); },
    navForward: async () => { window.history.forward(); },
    onNavStateChange: () => () => {},

    emitPlaybackState: (snapshot) => { schedulePublishSnapshot(snapshot); },
    clearPlaybackState: () => { schedulePublishSnapshot(null); },

    pluginsList: async () => ({ ok: true, plugins: [buildPublicPlugin()] }),
    pluginsGet: async (id) => id === 'dreamcod-connect' ? { ok: true, plugin: buildPublicPlugin() } : { ok: false },
    pluginsInstall: async (id, opts = {}) => {
      if (id !== 'dreamcod-connect') return { ok: false };
      pluginData.installed = true;
      pluginData.enabled = Boolean(opts.enable !== false);
      savePluginData();
      if (pluginData.enabled) void refreshRemoteStatus();
      emitPluginChange();
      return { ok: true, plugin: buildPublicPlugin() };
    },
    pluginsEnable: async (id) => {
      if (id !== 'dreamcod-connect') return { ok: false };
      pluginData.installed = true;
      pluginData.enabled = true;
      savePluginData();
      void refreshRemoteStatus();
      emitPluginChange();
      return { ok: true, plugin: buildPublicPlugin() };
    },
    pluginsDisable: async (id) => {
      if (id !== 'dreamcod-connect') return { ok: false };
      pluginData.enabled = false;
      stopHeartbeat();
      savePluginData();
      emitPluginChange();
      return { ok: true, plugin: buildPublicPlugin() };
    },
    pluginsUninstall: async (id) => {
      if (id !== 'dreamcod-connect') return { ok: false };
      stopHeartbeat();
      pluginData = defaultPluginData();
      savePluginData();
      emitPluginChange();
      return { ok: true, plugin: buildPublicPlugin() };
    },
    pluginsConfigure: async (id, patch = {}) => {
      if (id !== 'dreamcod-connect') return { ok: false };
      Object.assign(pluginData.config, patch);
      savePluginData();
      emitPluginChange();
      return { ok: true, plugin: buildPublicPlugin() };
    },
    pluginsAction: async (id, action, payload = {}) => {
      if (id !== 'dreamcod-connect') return { ok: false };
      const baseUrl = pluginData.config.baseUrl || DEFAULT_BASE_URL;
      switch (action) {
        case 'startDeviceAuth':
        case 'startPkceAuth':
        case 'authorizeMissingScopes':
          return startDeviceFlow(payload);
        case 'cancelAuth':
          if (authAbortController) authAbortController.abort();
          authFlow = { status: 'idle', flow: null, userCode: null, verificationUri: null, error: null, reason: null };
          emitPluginChange();
          return { ok: true, plugin: buildPublicPlugin() };
        case 'refreshStatus':
        case 'reconnect':
          await refreshRemoteStatus();
          if (latestSnapshot) await publishSnapshot(latestSnapshot);
          return { ok: true, plugin: buildPublicPlugin() };
        case 'switchAccount':
          pluginData.activeAccountId = payload.accountId || null;
          savePluginData();
          await refreshRemoteStatus();
          return { ok: true, plugin: buildPublicPlugin() };
        case 'disconnectAccount':
          pluginData.accounts = pluginData.accounts.filter((a) => a.id !== payload.accountId);
          if (pluginData.activeAccountId === payload.accountId) {
            pluginData.activeAccountId = pluginData.accounts[0]?.id || null;
          }
          savePluginData();
          stopHeartbeat();
          emitPluginChange();
          return { ok: true, plugin: buildPublicPlugin() };
        case 'openDreamcodIntegrationSettings':
          openExternal(new URL('/settings/integrations', baseUrl).toString());
          return { ok: true };
        case 'openWidgetSettings':
          openExternal(new URL('/settings/profile', baseUrl).toString());
          return { ok: true };
        case 'exportSafeConfig':
          return { ok: true, result: { ...pluginData.config } };
        case 'probeLocalRpc':
        case 'authorizeLocalRpc':
          emitPluginChange();
          return { ok: true, plugin: buildPublicPlugin() };
        default:
          return { ok: true, plugin: buildPublicPlugin() };
      }
    },
    onPluginsStateChange: (cb) => {
      if (typeof cb !== 'function') return () => {};
      stateListeners.add(cb);
      return () => stateListeners.delete(cb);
    }
  };

  // --- Retune Mobile Touch Control Sheet (Multi-App Switcher, Presets & Recovery) ---
  function initRetuneMobileSheet() {
    if (document.getElementById('retune-mobile-pill') || !document.body) return;

    const pill = document.createElement('button');
    pill.id = 'retune-mobile-pill';
    pill.type = 'button';
    pill.setAttribute('aria-label', 'Open Retune Mobile Controls');
    pill.setAttribute('data-retune-recovery', 'true');
    pill.textContent = 'RT';
    pill.style.cssText = [
      'position:fixed',
      'right:12px',
      'bottom:calc(78px + env(safe-area-inset-bottom, 0px))',
      'width:44px',
      'height:44px',
      'border-radius:12px',
      'border:1px solid rgba(243,240,234,0.22)',
      'background:#16191E',
      'color:#F3F0EA',
      'font-weight:700',
      'font-size:13px',
      'z-index:2147483640',
      'box-shadow:0 8px 24px rgba(0,0,0,0.45)',
      'touch-action:manipulation'
    ].join(';');

    const sheet = document.createElement('div');
    sheet.id = 'retune-mobile-sheet';
    sheet.style.cssText = [
      'position:fixed',
      'left:0',
      'right:0',
      'bottom:0',
      'max-height:78vh',
      'overflow-y:auto',
      'background:#0E1013',
      'color:#F3F0EA',
      'border-top:1px solid rgba(243,240,234,0.16)',
      'border-radius:16px 16px 0 0',
      'padding:16px 16px calc(20px + env(safe-area-inset-bottom, 0px))',
      'z-index:2147483642',
      'display:none',
      'font-family:system-ui,sans-serif'
    ].join(';');

    const BUILTIN_MOBILE_APPS = [
      { name: 'YouTube Music', url: 'https://music.youtube.com/' },
      { name: 'YouTube', url: 'https://m.youtube.com/' },
      { name: 'X', url: 'https://x.com/' },
      { name: 'Instagram', url: 'https://www.instagram.com/' }
    ];

    function renderSheet() {
      let customApps = [];
      try {
        if (window.YtmAndroidNative?.getMobileApps) {
          customApps = JSON.parse(window.YtmAndroidNative.getMobileApps() || '[]');
        }
      } catch {}
      const allApps = BUILTIN_MOBILE_APPS.concat(Array.isArray(customApps) ? customApps : []);

      sheet.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <strong style="font-size:15px;">Retune Mobile</strong>
          <button type="button" id="rm-close" style="min-height:44px;min-width:44px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#16191E;color:#F3F0EA;">Close</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">
          ${allApps.map((a) => `<button type="button" class="rm-app-btn" data-url="${a.url}" style="min-height:44px;border-radius:8px;border:1px solid rgba(255,255,255,0.14);background:#16191E;color:#F3F0EA;font-weight:600;">${a.name}</button>`).join('')}
        </div>
        <div style="display:flex;gap:8px;margin-bottom:14px;">
          <input id="rm-add-url" type="url" placeholder="https://reddit.com" style="flex:1;min-height:44px;padding:0 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#0B0D10;color:#F3F0EA;" />
          <button type="button" id="rm-add-btn" style="min-height:44px;padding:0 14px;border-radius:8px;border:none;background:#E85D2A;color:#fff;font-weight:600;">Add App</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
          <button type="button" class="rm-layout-btn" data-layout="original" style="min-height:44px;padding:0 12px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#16191E;color:#F3F0EA;">Original</button>
          <button type="button" class="rm-layout-btn" data-layout="minimal-listening" style="min-height:44px;padding:0 12px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#16191E;color:#F3F0EA;">Minimal</button>
          <button type="button" class="rm-layout-btn" data-layout="focused-feed" style="min-height:44px;padding:0 12px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);background:#16191E;color:#F3F0EA;">Focused</button>
          <button type="button" id="rm-safe-btn" style="min-height:44px;padding:0 12px;border-radius:8px;border:1px solid #E5484D;background:rgba(229,72,77,0.14);color:#ffb4b6;font-weight:600;">Toggle Safe Mode</button>
        </div>
      `;

      sheet.querySelector('#rm-close')?.addEventListener('click', () => {
        sheet.style.display = 'none';
      });
      sheet.querySelectorAll('.rm-app-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const url = btn.getAttribute('data-url');
          if (window.YtmAndroidNative?.switchMobileApp) window.YtmAndroidNative.switchMobileApp(url);
          else window.location.href = url;
        });
      });
      sheet.querySelector('#rm-add-btn')?.addEventListener('click', () => {
        const input = sheet.querySelector('#rm-add-url');
        const url = String(input?.value || '').trim();
        if (!url.startsWith('https://')) return;
        try {
          const host = new URL(url).hostname;
          if (window.YtmAndroidNative?.addMobileApp?.(host, url)) {
            window.YtmAndroidNative.switchMobileApp(url);
          }
        } catch {}
      });
      sheet.querySelectorAll('.rm-layout-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          window.__retuneRuntime?.setLayoutPreset(btn.getAttribute('data-layout'));
        });
      });
      sheet.querySelector('#rm-safe-btn')?.addEventListener('click', () => {
        if (window.YtmAndroidNative?.setSafeMode) {
          const cur = Boolean(window.YtmAndroidNative.getSafeMode());
          window.YtmAndroidNative.setSafeMode(!cur);
        } else {
          window.__retuneRuntime?.enterSafeMode(true);
        }
      });
    }

    pill.addEventListener('click', () => {
      const opening = sheet.style.display === 'none';
      if (opening) renderSheet();
      sheet.style.display = opening ? 'block' : 'none';
    });

    document.body.appendChild(pill);
    document.body.appendChild(sheet);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initRetuneMobileSheet, { once: true });
  } else {
    initRetuneMobileSheet();
  }
})();
