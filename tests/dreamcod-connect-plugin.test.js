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

function createMockResonanceServer() {
  const state = {
    published: [],
    widgetUpdates: [],
    widgetClears: 0,
    activityClears: 0,
    revokedCalls: 0,
    tokenRefreshes: 0,
    wsConnections: [],
    currentAccessToken: 'dcr_at_initial_1',
    currentRefreshToken: 'dcr_rt_initial_1',
    username: 'resonance_tester',
    revoked: false,
    failNetwork: false
  };

  const server = http.createServer(async (req, res) => {
    if (state.failNetwork) {
      res.destroy();
      return;
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const body = bodyText ? JSON.parse(bodyText) : {};

    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    if (req.method === 'POST' && url.pathname === '/api/v1/oauth/device/code') {
      return send(200, {
        deviceCode: 'dcdc_mock_device',
        userCode: 'TEST-1234',
        verificationUri: `http://127.0.0.1:${server.address().port}/oauth/device`,
        verificationUriComplete: `http://127.0.0.1:${server.address().port}/oauth/device?user_code=TEST-1234`,
        expiresIn: 600,
        interval: 1,
        scopes: body.scopes,
        appName: 'Mock YTM'
      });
    }

    if (req.method === 'GET' && url.pathname === '/oauth/authorize') {
      const redirectUri = url.searchParams.get('redirect_uri');
      const oauthState = url.searchParams.get('state');
      const cb = new URL(redirectUri);
      cb.searchParams.set('code', 'dcac_mock_pkce_code');
      cb.searchParams.set('state', oauthState);
      res.writeHead(302, { Location: cb.toString() });
      res.end();
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/v1/oauth/token') {
      if (body.grantType === 'authorization_code') {
        assert.equal(body.code, 'dcac_mock_pkce_code');
        assert.ok(body.codeVerifier && body.codeVerifier.length >= 43);
        state.username = 'pkce_user';
        return send(200, {
          accessToken: state.currentAccessToken,
          refreshToken: state.currentRefreshToken,
          expiresIn: 7200,
          scope: 'profile:identity:read activity:write activity:read widget:music:write widget:music:read',
          actor: { id: 'actor_pkce', username: 'pkce_user', nickname: 'PKCE User' }
        });
      }
      if (body.grantType === 'device_code') {
        state.username = 'resonance_tester';
        return send(200, {
          accessToken: state.currentAccessToken,
          refreshToken: state.currentRefreshToken,
          expiresIn: 7200,
          scope: 'profile:identity:read activity:write activity:read widget:music:write widget:music:read',
          actor: { id: 'actor_1', username: 'resonance_tester', nickname: 'Tester' }
        });
      }
      if (body.grantType === 'refresh_token') {
        state.tokenRefreshes++;
        state.currentAccessToken = `dcr_at_rotated_${state.tokenRefreshes}`;
        state.currentRefreshToken = `dcr_rt_rotated_${state.tokenRefreshes}`;
        return send(200, {
          accessToken: state.currentAccessToken,
          refreshToken: state.currentRefreshToken,
          expiresIn: 7200,
          scope: 'profile:identity:read activity:write activity:read widget:music:write widget:music:read'
        });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/v1/oauth/revoke') {
      state.revokedCalls++;
      state.revoked = true;
      return send(200, { revoked: true });
    }

    const auth = req.headers.authorization || '';
    if (state.revoked || auth !== `Bearer ${state.currentAccessToken}`) {
      return send(401, { error: 'revoked', message: 'Authorization has been revoked.' });
    }

    if (req.method === 'GET' && url.pathname === '/api/v1/activity/me') {
      return send(200, {
        actor: { id: state.username === 'pkce_user' ? 'actor_pkce' : 'actor_1', username: state.username, nickname: 'Tester', picture: null },
        appId: 'app_1',
        clientId: 'dca_mock',
        grantId: 'dcg_mock',
        scopes: ['profile:identity:read', 'activity:write', 'activity:read', 'widget:music:write', 'widget:music:read'],
        state: {
          actorId: 'actor_1',
          hidden: false,
          externalActivityEnabled: true,
          isDreamcodOnline: false,
          isInvisible: false,
          activities: [],
          musicWidget: { enabled: true, mode: 'last_played', audience: 'everyone', showWhileOffline: true, state: 'idle', track: null }
        }
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/v1/activity/ws-ticket') {
      return send(200, {
        ticket: 'mock_ticket',
        expiresAt: Date.now() + 60_000,
        wsUrl: `ws://127.0.0.1:${server.address().port}/ws/v1/activity`
      });
    }

    if (req.method === 'PUT' && url.pathname.startsWith('/api/v1/activity/sessions/')) {
      state.published.push({ transport: 'rest', payload: body });
      return send(200, { activityId: 'dca_1', status: 'active' });
    }

    if (req.method === 'DELETE' && url.pathname.startsWith('/api/v1/activity/sessions/')) {
      state.activityClears++;
      return send(200, { cleared: true });
    }

    if (req.method === 'PUT' && url.pathname === '/api/v1/activity/music-widget') {
      state.widgetUpdates.push(body);
      return send(200, { updated: true });
    }

    if (req.method === 'DELETE' && url.pathname === '/api/v1/activity/music-widget/live') {
      state.widgetClears++;
      return send(200, { cleared: true });
    }

    return send(404, { message: 'Not found' });
  });

  const wss = new WebSocketServer({ server, path: '/ws/v1/activity' });
  wss.on('connection', (ws) => {
    state.wsConnections.push(ws);
    ws.on('message', (raw) => {
      const frame = JSON.parse(raw.toString('utf8'));
      if (frame.type === 'auth') {
        ws.send(JSON.stringify({ type: 'hello', actorId: 'actor_1', appId: 'app_1', grantId: 'dcg_mock', heartbeatIntervalMs: 25000 }));
        return;
      }
      if (frame.type === 'publish') {
        state.published.push({ transport: 'ws', payload: frame.payload });
        ws.send(JSON.stringify({ type: 'ack', id: frame.id, result: { activityId: 'dca_1' } }));
        return;
      }
      if (frame.type === 'clear') {
        state.activityClears++;
        ws.send(JSON.stringify({ type: 'ack', id: frame.id, result: { cleared: true } }));
        return;
      }
      if (frame.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', id: frame.id, serverNowMs: Date.now() }));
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
      for (const ws of state.wsConnections) {
        try { ws.terminate(); } catch {}
      }
      await new Promise((r) => wss.close(r));
      await new Promise((r) => server.close(r));
    }
  };
}

test('Dreamcod Connect plugin handles auth, independent Rich Presence vs Widget sync, revocation, and uninstall', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytm-dc-plugin-'));
  const mock = createMockResonanceServer();
  const baseUrl = await mock.start();

  const host = new PluginHost({ userDataDir: dir });
  let host2 = null;
  try {
    host.register(
      createDreamcodConnectPlugin({
        safeStorage: {
          isEncryptionAvailable: () => true,
          encryptString: (s) => Buffer.from(s, 'utf8'),
          decryptString: (b) => Buffer.from(b).toString('utf8')
        }
      })
    );

    // 1. Before install, zero network activity occurs even when playback fires
    host.emitPlayback({ title: 'Ignored Track', artist: 'Nobody', status: 'playing' });
    assert.equal(mock.state.published.length, 0);
    host.clearPlayback();

    // 2. Install & Enable, configure server & public clientId, authorize via Device Code
    await host.install('dreamcod-connect', { enable: true });
    await host.configure('dreamcod-connect', { baseUrl, clientId: 'dca_mock_public' });

    const devRes = await host.invokeAction('dreamcod-connect', 'startDeviceAuth', { openBrowser: false });
    assert.equal(devRes.result.userCode, 'TEST-1234');

    // Wait briefly for device poll & WS connect
    for (let i = 0; i < 40; i++) {
      const p = host.getPluginState('dreamcod-connect');
      if (p.activeAccount && p.publisher.connectionState === 'connected') break;
      await new Promise((r) => setTimeout(r, 100));
    }

    let plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.activeAccount.username, 'resonance_tester');
    assert.equal(plugin.publisher.connectionState, 'connected');

    // 3. Emit real track -> published via WebSocket with syncMusicWidget: true
    host.emitPlayback({
      trackId: 'dX3k_QDnzHE',
      title: 'Midnight City',
      artist: 'M83',
      album: 'Hurry Up',
      artworkUrl: 'https://lh3.googleusercontent.com/cover.jpg',
      listenUrl: 'https://music.youtube.com/watch?v=dX3k_QDnzHE',
      providerName: 'YouTube Music',
      providerId: 'youtube-music',
      status: 'playing',
      durationMs: 243_000,
      positionMs: 12_000
    });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(mock.state.published.length, 1);
    assert.equal(mock.state.published[0].transport, 'ws');
    assert.equal(mock.state.published[0].payload.syncMusicWidget, true);
    assert.equal(mock.state.published[0].payload.title, 'Midnight City');

    // 4. Toggle Music Widget OFF while keeping Rich Presence ON
    await host.configure('dreamcod-connect', { syncMusicWidget: false });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(mock.state.widgetClears, 1);
    assert.equal(mock.state.published.at(-1).payload.syncMusicWidget, false);

    // 5. Toggle Rich Presence OFF and Music Widget ON -> uses /api/v1/activity/music-widget directly
    await host.configure('dreamcod-connect', { publishRichPresence: false, syncMusicWidget: true });
    await new Promise((r) => setTimeout(r, 120));
    assert.ok(mock.state.activityClears >= 1);
    assert.equal(mock.state.widgetUpdates.length, 1);
    assert.equal(mock.state.widgetUpdates[0].title, 'Midnight City');

    // 6. Re-enable Rich Presence, then verify server revocation close frame 4001 purges credentials
    await host.configure('dreamcod-connect', { publishRichPresence: true, syncMusicWidget: true });
    await new Promise((r) => setTimeout(r, 120));
    mock.state.revoked = true;
    const activeWs = mock.state.wsConnections.at(-1);
    activeWs.send(JSON.stringify({ type: 'revoked', reason: 'revoked' }));
    activeWs.close(4001, 'revoked');
    await new Promise((r) => setTimeout(r, 120));

    plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.publisher.connectionState, 'revoked');
    assert.equal(plugin.activeAccount.status, 'revoked');

    // 7. Export safe config never includes credentials
    const exported = await host.invokeAction('dreamcod-connect', 'exportSafeConfig', {});
    assert.equal(exported.result.config.baseUrl, baseUrl);
    assert.equal(JSON.stringify(exported).includes('dcr_at_'), false);

    // 8. Uninstall cleans everything up
    await host.uninstall('dreamcod-connect');
    plugin = host.getPluginState('dreamcod-connect');
    assert.equal(plugin.installed, false);
    assert.equal(plugin.enabled, false);
    assert.equal(fs.existsSync(path.join(dir, 'dreamcod-connect-secrets.bin')), false);

    // 9. PKCE S256 browser loopback flow + pause/seek + offline outage recovery
    mock.state.revoked = false;
    await host.install('dreamcod-connect', { enable: true });
    await host.configure('dreamcod-connect', { baseUrl, clientId: 'dca_mock_public' });

    const dir2 = dir;
    host2 = new PluginHost({
      userDataDir: dir2,
      openExternalUrl: async (authorizeUrl) => {
        // Simulate user approving in browser and following redirect to loopback callback
        await fetch(authorizeUrl, { redirect: 'follow' });
      }
    });
    host2.register(
      createDreamcodConnectPlugin({
        safeStorage: {
          isEncryptionAvailable: () => true,
          encryptString: (s) => Buffer.from(s, 'utf8'),
          decryptString: (b) => Buffer.from(b).toString('utf8')
        }
      })
    );
    await host2.enable('dreamcod-connect');
    await host2.invokeAction('dreamcod-connect', 'startPkceAuth', {});

    for (let i = 0; i < 40; i++) {
      const p = host2.getPluginState('dreamcod-connect');
      if (p.activeAccount && p.publisher.connectionState === 'connected') break;
      await new Promise((r) => setTimeout(r, 80));
    }
    const pkcePlugin = host2.getPluginState('dreamcod-connect');
    assert.equal(pkcePlugin.activeAccount.username, 'pkce_user');

    // Pause + Seek while paused
    const countBefore = mock.state.published.length;
    host2.emitPlayback({
      trackId: 'dX3k_QDnzHE',
      title: 'Midnight City',
      artist: 'M83',
      status: 'paused',
      durationMs: 243_000,
      positionMs: 45_000,
      reason: 'pause'
    });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(mock.state.published.length, countBefore + 1);
    assert.equal(mock.state.published.at(-1).payload.playback.status, 'paused');

    host2.emitPlayback({
      trackId: 'dX3k_QDnzHE',
      title: 'Midnight City',
      artist: 'M83',
      status: 'paused',
      durationMs: 243_000,
      positionMs: 90_000,
      reason: 'seeked'
    });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(mock.state.published.length, countBefore + 2);
    assert.equal(mock.state.published.at(-1).payload.playback.positionMs, 90_000);

    // Graceful offline handling when server is unreachable
    mock.state.failNetwork = true;
    for (const ws of mock.state.wsConnections) {
      try { ws.terminate(); } catch {}
    }
    host2.emitPlayback({
      trackId: '8GW6sLrK40k',
      title: 'Resonance',
      artist: 'HOME',
      status: 'playing',
      durationMs: 213_000,
      positionMs: 5_000
    });
    await new Promise((r) => setTimeout(r, 120));
    const offlineState = host2.getPluginState('dreamcod-connect');
    assert.ok(['offline', 'reconnecting'].includes(offlineState.publisher.connectionState));

    // Recover when server returns
    mock.state.failNetwork = false;
    await host2.invokeAction('dreamcod-connect', 'reconnect', {});
    await new Promise((r) => setTimeout(r, 120));
    const recoveredState = host2.getPluginState('dreamcod-connect');
    assert.equal(recoveredState.publisher.connectionState, 'connected');
    assert.equal(recoveredState.publisher.publishedActivity.title, 'Resonance');

    await host2.uninstall('dreamcod-connect');
  } finally {
    await host.shutdown(300).catch(() => {});
    if (host2) await host2.shutdown(300).catch(() => {});
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Dreamcod Connect defaults to https://dreamcod.now and isolates credentials when switching server baseUrl', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytm-dc-domain-'));
  const mock = createMockResonanceServer();
  const localUrl = await mock.start();
  const host = new PluginHost({
    userDataDir: dir,
    openExternalUrl: async (authorizeUrl) => {
      await fetch(authorizeUrl, { redirect: 'follow' });
    }
  });

  try {
    host.register(
      createDreamcodConnectPlugin({
        safeStorage: {
          isEncryptionAvailable: () => true,
          encryptString: (s) => Buffer.from(s, 'utf8'),
          decryptString: (b) => Buffer.from(b).toString('utf8')
        },
        fetchImpl: async (url, init) => {
          if (String(url).startsWith('https://dreamcod.now/')) {
            return new Response('Not Found', { status: 404 });
          }
          return fetch(url, init);
        },
        discoveryPaths: [],
        candidatePorts: []
      })
    );

    const initial = host.getPluginState('dreamcod-connect');
    assert.equal(initial.config.baseUrl, 'https://dreamcod.now');

    await host.install('dreamcod-connect', { enable: true });
    await host.configure('dreamcod-connect', { baseUrl: localUrl, clientId: 'dca_local_test' });
    await host.invokeAction('dreamcod-connect', 'startPkceAuth', {});

    for (let i = 0; i < 40; i++) {
      const p = host.getPluginState('dreamcod-connect');
      if (p.activeAccount && p.publisher.connectionState === 'connected') break;
      await new Promise((r) => setTimeout(r, 60));
    }
    assert.equal(host.getPluginState('dreamcod-connect').activeAccount.username, 'pkce_user');

    // Switching to https://dreamcod.now must not reuse the localhost account or localhost-only clientId
    await host.configure('dreamcod-connect', { baseUrl: 'https://dreamcod.now' });
    const switched = host.getPluginState('dreamcod-connect');
    assert.equal(switched.config.baseUrl, 'https://dreamcod.now');
    assert.equal(switched.config.clientId, '');
    assert.equal(switched.activeAccount, null);
    assert.equal(switched.publisher.connectionState, 'idle');
    assert.equal(switched.accounts.length, 1);
    assert.equal(switched.accounts[0].matchesCurrentServer, false);
  } finally {
    await host.shutdown(300).catch(() => {});
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
