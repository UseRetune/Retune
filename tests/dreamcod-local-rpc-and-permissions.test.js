'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const WebSocketServer = WebSocket.Server;

const { PluginHost } = require('../src/plugins/plugin-host');
const { createDreamcodConnectPlugin } = require('../plugins/dreamcod-connect');
const { discoverLocalDreamcodRpc } = require('../plugins/dreamcod-connect/local-rpc');

function makeSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s, 'utf8'),
    decryptString: (b) => Buffer.from(b).toString('utf8')
  };
}

function createPermissionTestServer() {
  const state = {
    scopes: ['profile:identity:read', 'activity:write', 'activity:read'],
    widgetEnabled: false,
    widgetMode: 'now_playing',
    allowMusicWidgetOnGrant: true,
    published: [],
    widgetUpdates: [],
    lastAuthScopeRequested: '',
    actorId: 'actor_perm_1',
    username: 'perm_tester'
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const body = bodyText ? JSON.parse(bodyText) : {};

    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    if (req.method === 'GET' && url.pathname === '/.well-known/dreamcod-resonance.json') {
      return send(200, {
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        clientId: 'dca_wellknown_public'
      });
    }

    if (req.method === 'GET' && url.pathname === '/oauth/authorize') {
      state.lastAuthScopeRequested = url.searchParams.get('scope') || '';
      // Grant whatever scopes were requested in this consent round
      state.scopes = state.lastAuthScopeRequested.split(/\s+/).filter(Boolean);
      const cb = new URL(url.searchParams.get('redirect_uri'));
      cb.searchParams.set('code', 'dcac_perm_code');
      cb.searchParams.set('state', url.searchParams.get('state'));
      res.writeHead(302, { Location: cb.toString() });
      res.end();
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/v1/oauth/token') {
      return send(200, {
        accessToken: 'dcr_at_perm_1',
        refreshToken: 'dcr_rt_perm_1',
        expiresIn: 7200,
        scope: state.scopes.join(' '),
        actor: { id: state.actorId, username: state.username, nickname: 'Perm Tester' }
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/v1/activity/me') {
      return send(200, {
        actor: { id: state.actorId, username: state.username, nickname: 'Perm Tester', picture: null },
        appId: 'app_perm',
        clientId: 'dca_wellknown_public',
        grantId: 'dcg_perm',
        scopes: state.scopes,
        state: {
          actorId: state.actorId,
          hidden: false,
          externalActivityEnabled: true,
          isDreamcodOnline: false,
          isInvisible: false,
          activities: [],
          musicWidget: state.widgetEnabled
            ? {
                enabled: true,
                mode: state.widgetMode,
                audience: 'everyone',
                showWhileOffline: true,
                state: 'idle',
                track: null
              }
            : null
        }
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/v1/activity/music-widget') {
      if (!state.scopes.includes('widget:music:read')) {
        return send(403, { message: 'Missing required scope: widget:music:read.' });
      }
      return send(200, {
        musicWidget: state.widgetEnabled
          ? { enabled: true, mode: state.widgetMode, audience: 'everyone', showWhileOffline: true, state: 'idle', track: null }
          : null
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/v1/activity/ws-ticket') {
      return send(200, {
        ticket: 'ticket_perm',
        expiresAt: Date.now() + 60_000,
        wsUrl: `ws://127.0.0.1:${server.address().port}/ws/v1/activity`
      });
    }

    if (req.method === 'PUT' && url.pathname === '/api/v1/activity/music-widget') {
      if (!state.scopes.includes('widget:music:write')) {
        return send(403, { message: 'Missing required scope: widget:music:write.' });
      }
      if (!state.allowMusicWidgetOnGrant) {
        return send(403, { message: 'Music Widget write permission for this application is disabled or revoked.' });
      }
      if (!state.widgetEnabled) {
        return send(403, { message: 'Music Widget is disabled by this account.' });
      }
      state.widgetUpdates.push(body);
      return send(200, { updated: true });
    }

    if (req.method === 'DELETE' && url.pathname.startsWith('/api/v1/activity/sessions/')) {
      return send(200, { cleared: true });
    }

    return send(404, { message: 'Not found' });
  });

  const wss = new WebSocketServer({ server, path: '/ws/v1/activity' });
  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      const frame = JSON.parse(raw.toString('utf8'));
      if (frame.type === 'auth') {
        ws.send(JSON.stringify({ type: 'hello', actorId: state.actorId, appId: 'app_perm', grantId: 'dcg_perm', heartbeatIntervalMs: 25000 }));
      } else if (frame.type === 'publish') {
        state.published.push({ transport: 'ws', payload: frame.payload });
        ws.send(JSON.stringify({ type: 'ack', id: frame.id, result: { activityId: 'dca_perm' } }));
      } else if (frame.type === 'clear') {
        ws.send(JSON.stringify({ type: 'ack', id: frame.id, result: { cleared: true } }));
      }
    });
  });

  return {
    state,
    async start() {
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      return `http://127.0.0.1:${server.address().port}`;
    },
    async close() {
      await new Promise((r) => wss.close(r));
      await new Promise((r) => server.close(r));
    }
  };
}

function createLocalRpcServer({ actorId = 'actor_perm_1', username = 'perm_tester', token = 'dcr_ipc_secret_token', isFakeNonDreamcod = false } = {}) {
  const state = {
    published: [],
    clears: 0,
    sockets: [],
    token
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (isFakeNonDreamcod) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 0, message: '404: Not Found (Discord RPC mock)' }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/rpc/v1/info') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          service: 'dreamcod-desktop-rpc',
          rpcVersion: 1,
          requiresToken: true,
          capabilities: ['activity'],
          actor: { id: actorId, username }
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ server, path: '/rpc/v1/ws' });
  wss.on('connection', (ws) => {
    state.sockets.push(ws);
    ws.on('message', (raw) => {
      const frame = JSON.parse(raw.toString('utf8'));
      if (frame.type === 'auth') {
        if (frame.token !== state.token) {
          ws.send(JSON.stringify({ type: 'unauthorized', message: 'Invalid local RPC token' }));
          ws.close(4001, 'revoked');
          return;
        }
        ws.send(
          JSON.stringify({
            type: 'hello',
            service: 'dreamcod-desktop-rpc',
            actor: { id: actorId, username },
            capabilities: ['activity']
          })
        );
      } else if (frame.type === 'publish') {
        state.published.push(frame.payload);
        ws.send(JSON.stringify({ type: 'ack', id: frame.id, result: { ok: true } }));
      } else if (frame.type === 'clear') {
        state.clears++;
        ws.send(JSON.stringify({ type: 'ack', id: frame.id, result: { cleared: true } }));
      } else if (frame.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', id: frame.id }));
      }
    });
  });

  return {
    state,
    async start() {
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      return server.address().port;
    },
    async close() {
      for (const s of state.sockets) {
        try { s.terminate(); } catch {}
      }
      await new Promise((r) => wss.close(r));
      await new Promise((r) => server.close(r));
    }
  };
}

test('Permission reconciliation detects missing widget:music:write, handles unconfigured widget, and upgrades cleanly via incremental reauth', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytm-dc-perm-'));
  const srv = createPermissionTestServer();
  const baseUrl = await srv.start();

  const host = new PluginHost({
    userDataDir: dir,
    openExternalUrl: async (authorizeUrl) => {
      await fetch(authorizeUrl, { redirect: 'follow' });
    }
  });

  try {
    host.register(createDreamcodConnectPlugin({ safeStorage: makeSafeStorage(), discoveryPaths: [] }));
    await host.install('dreamcod-connect', { enable: true });

    // Auto-discovery via .well-known resolves clientId without manual input
    await host.configure('dreamcod-connect', { baseUrl, syncMusicWidget: false });
    await host.invokeAction('dreamcod-connect', 'refreshStatus', {}).catch(() => {});

    // Authorize initially with Rich Presence ONLY (no widget:music:write)
    await host.invokeAction('dreamcod-connect', 'startPkceAuth', {});
    for (let i = 0; i < 30; i++) {
      const st = host.getPluginState('dreamcod-connect');
      if (st.activeAccount && st.publisher.connectionState === 'connected') break;
      await new Promise((r) => setTimeout(r, 60));
    }

    // User toggles Sync Persistent Music Widget ON -> plugin detects missing widget:music:write!
    await host.configure('dreamcod-connect', { syncMusicWidget: true });
    let plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.publisher.permissions.missingMusicWidget, true);
    assert.equal(plugin.publisher.capabilities.musicWidget.status, 'missing_scope');
    assert.equal(plugin.publisher.capabilities.musicWidget.actionRequired, 'authorize_music_widget');

    // Playback emits Rich Presence, but does NOT falsely claim Music Widget is synced
    host.emitPlayback({ title: 'Tailor Swif', artist: 'A$AP Rocky', album: 'Tailor Swif', status: 'playing', durationMs: 159000, positionMs: 5000 });
    await new Promise((r) => setTimeout(r, 100));
    plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.publisher.capabilities.richPresence.status, 'active');
    assert.equal(plugin.publisher.publishedActivity.widgetSyncActive, false);

    // Initiate incremental re-authorization for missing scopes
    await host.invokeAction('dreamcod-connect', 'authorizeMissingScopes', {});
    for (let i = 0; i < 30; i++) {
      const st = host.getPluginState('dreamcod-connect');
      if (st.activeAccount?.scopes?.includes('widget:music:write')) break;
      await new Promise((r) => setTimeout(r, 60));
    }

    // Scope granted, but Music Widget is NOT enabled on Dreamcod yet -> must report not_configured_on_server
    plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.publisher.permissions.missingMusicWidget, false);
    assert.equal(plugin.publisher.capabilities.musicWidget.status, 'not_configured_on_server');
    assert.equal(plugin.publisher.publishedActivity.widgetSyncActive, false);

    // Enable Music Widget on Dreamcod & refreshStatus -> transitions immediately to active!
    srv.state.widgetEnabled = true;
    srv.state.widgetMode = 'last_played';
    await host.invokeAction('dreamcod-connect', 'refreshStatus', {});
    await new Promise((r) => setTimeout(r, 100));

    plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.publisher.capabilities.musicWidget.status, 'active');
    assert.equal(plugin.publisher.capabilities.musicWidget.serverMode, 'last_played');
    assert.equal(plugin.publisher.publishedActivity.widgetSyncActive, true);
    assert.equal(srv.state.published.at(-1).payload.syncMusicWidget, true);

    // Widget-only mode handles 403 disabled widget cleanly without breaking plugin
    srv.state.widgetEnabled = false;
    await host.configure('dreamcod-connect', { publishRichPresence: false, syncMusicWidget: true });
    await new Promise((r) => setTimeout(r, 100));
    plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.publisher.capabilities.musicWidget.status, 'not_configured_on_server');
  } finally {
    await host.shutdown(300).catch(() => {});
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Local RPC discovery rejects SearXNG 8080 and non-Dreamcod services, coordinates transport ownership, and blocks account mismatch', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytm-dc-lrpc-'));
  const discoveryFile = path.join(dir, 'rpc-discovery.json');
  const remoteSrv = createPermissionTestServer();
  const baseUrl = await remoteSrv.start();
  const fakeDiscord = createLocalRpcServer({ isFakeNonDreamcod: true });
  const fakePort = await fakeDiscord.start();

  // 1. Verify port 8080 and fake non-Dreamcod (Discord-like) server are both safely ignored
  fs.writeFileSync(discoveryFile, JSON.stringify({ bindHost: '127.0.0.1', port: 8080, token: 'bad' }));
  const rejected8080 = await discoverLocalDreamcodRpc({ discoveryPaths: [discoveryFile], candidatePorts: [fakePort] });
  assert.equal(rejected8080.available, false);

  // 2. Start genuine Dreamcod Desktop Local RPC for matching account
  const localRpc = createLocalRpcServer({ actorId: 'actor_perm_1', username: 'perm_tester', token: 'dcr_ipc_match_123' });
  const localPort = await localRpc.start();
  fs.writeFileSync(
    discoveryFile,
    JSON.stringify({ bindHost: '127.0.0.1', port: localPort, token: 'dcr_ipc_match_123' })
  );

  const host = new PluginHost({
    userDataDir: dir,
    openExternalUrl: async (u) => { await fetch(u, { redirect: 'follow' }); }
  });

  try {
    host.register(
      createDreamcodConnectPlugin({
        safeStorage: makeSafeStorage(),
        discoveryPaths: [discoveryFile],
        candidatePorts: [fakePort]
      })
    );
    await host.install('dreamcod-connect', { enable: true });
    await host.configure('dreamcod-connect', { baseUrl, clientId: 'dca_wellknown_public' });
    await host.invokeAction('dreamcod-connect', 'startPkceAuth', {});

    for (let i = 0; i < 30; i++) {
      const st = host.getPluginState('dreamcod-connect');
      if (st.activeAccount && st.publisher.transport === 'local_rpc') break;
      await new Promise((r) => setTimeout(r, 80));
    }

    let plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.publisher.transport, 'local_rpc');
    assert.equal(plugin.publisher.localRpc.status, 'connected');

    // Emit playback -> publishes via Local RPC ONLY (zero duplicate remote Rich Presence!)
    const remotePubBefore = remoteSrv.state.published.length;
    host.emitPlayback({ title: 'Resonance', artist: 'HOME', status: 'playing', durationMs: 213000, positionMs: 1000 });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(localRpc.state.published.length, 1);
    assert.equal(remoteSrv.state.published.length, remotePubBefore);

    // Close Dreamcod Desktop Local RPC -> seamless failover to Remote WebSocket!
    await localRpc.close();
    for (let i = 0; i < 30; i++) {
      const st = host.getPluginState('dreamcod-connect');
      if (st.publisher.transport === 'ws' && remoteSrv.state.published.length > remotePubBefore) break;
      await new Promise((r) => setTimeout(r, 80));
    }
    plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.publisher.transport, 'ws');
    assert.ok(remoteSrv.state.published.length > remotePubBefore);

    // Start Local RPC signed into a DIFFERENT Dreamcod account -> must detect account mismatch & refuse cross-account publish!
    const mismatchRpc = createLocalRpcServer({ actorId: 'actor_other_999', username: 'wrong_user', token: 'dcr_ipc_other' });
    const mismatchPort = await mismatchRpc.start();
    fs.writeFileSync(
      discoveryFile,
      JSON.stringify({ bindHost: '127.0.0.1', port: mismatchPort, token: 'dcr_ipc_other' })
    );
    await host.invokeAction('dreamcod-connect', 'probeLocalRpc', {});
    plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.publisher.localRpc.accountMismatch, true);
    assert.equal(plugin.publisher.localRpc.status, 'account_mismatch');
    assert.equal(mismatchRpc.state.published.length, 0);
    await mismatchRpc.close();
  } finally {
    await host.shutdown(300).catch(() => {});
    await fakeDiscord.close();
    await remoteSrv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
