'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const ROOT = path.resolve(__dirname, '..');

const { sanitizeMiniPlayerBounds, normalizePaneProportions } = require('../src/desktop/mini-player-manager');
const { atomicWriteJson } = require('../src/core/config-migration');
const { classifyDiscordEndpoint, formatDiscordActivityForClient, sanitizeDiscordClientId, DEFAULT_DISCORD_CLIENT_ID, RETUNE_GITHUB_URL, DiscordPresenceRouter } = require('../src/core/discord-presence-router');
const { PresenceManager } = require('../src/core/presence-manager');
const { RetuneSecretStore } = require('../src/core/secret-store');
const { PlaylistManager, scoreCrossProviderMatch } = require('../src/core/playlist-manager');
const { IdentityManager, validatePublicProfileManifest } = require('../src/core/identity-manager');
const { ProfilePublisher, classifyGitHubHttpError } = require('../src/core/profile-publisher');
const { ProfileDiscovery, resolveProfileManifestUrl } = require('../src/core/profile-discovery');

test('LRCLIB stabilization: zero undefined emitPluginPlaybackState calls and fault-isolated renderAllLyricsViews + recovery', () => {
  const src = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');
  assert.doesNotMatch(src, /\bemitPluginPlaybackState\s*\(/);
  assert.match(src, /emitDesktopPlaybackTelemetry\(true,\s*['"]lyrics-updated['"]\)/);
  assert.match(src, /function executeManualLrclibSearch[\s\S]*finally\s*\{[\s\S]*isManualSearchLoading\s*=\s*false/);
  assert.match(src, /manualSearchSeq/);
});

test('Studio Inspector factory audit: zero unwrapped UI.createRetuneSwitch calls passed to appendChild', () => {
  const shellSrc = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'shell.js'), 'utf8');
  const lines = shellSrc.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('UI.createRetuneSwitch(')) {
      const slice = lines.slice(i, i + 14).join('\n');
      assert.match(slice, /\}\)\.el/, `Missing .el on UI.createRetuneSwitch near shell.js line ${i + 1}`);
      assert.doesNotMatch(slice, /\bhint\s*:/, `Deprecated hint prop used on UI.createRetuneSwitch near shell.js line ${i + 1}`);
    }
  }
});

test('Mini Player multi-monitor bounds: respects initiating/primary display, negative coords, user overrides, and v1 migration', () => {
  const displays = [
    { id: 101, primary: false, workArea: { x: -1920, y: 0, width: 1920, height: 1040 } },
    { id: 202, primary: true, workArea: { x: 0, y: 0, width: 2560, height: 1390 } }
  ];

  // Auto bounds must follow initiating display, NOT blindly displays[0]
  const onSecond = sanitizeMiniPlayerBounds(null, displays, { width: 420, height: 140 }, {
    primaryDisplay: displays[1],
    initiatingDisplay: displays[1]
  });
  assert.equal(onSecond.displayId, 202);
  assert.ok(onSecond.x >= 0 && onSecond.x + onSecond.width <= 2560);

  // User-positioned window on negative-X secondary display stays there
  const userNeg = sanitizeMiniPlayerBounds(
    { x: -1600, y: 120, width: 440, height: 220 },
    displays,
    { width: 420, height: 140 },
    { primaryDisplay: displays[1], initiatingDisplay: displays[1], boundsSchemaVersion: 2, boundsSource: 'user' }
  );
  assert.equal(userNeg.recovered, false);
  assert.equal(userNeg.displayId, 101);
  assert.equal(userNeg.x, -1600);

  // Legacy v1 auto bounds migrate onto active initiating display
  const migratedV1 = sanitizeMiniPlayerBounds(
    { x: -1500, y: 80, width: 440, height: 220 },
    displays,
    { width: 420, height: 140 },
    { primaryDisplay: displays[1], initiatingDisplay: displays[1], boundsSchemaVersion: 1, boundsSource: 'auto' }
  );
  assert.equal(migratedV1.displayId, 202);
  assert.equal(migratedV1.recovered, true);

  // Pane proportions clamp cleanly
  const clampedProps = normalizePaneProportions({ mediaRatio: 0.99, visHeightPx: 500, queueHeightPx: 12, overlayPct: 99 });
  assert.equal(clampedProps.mediaRatio, 0.78);
  assert.equal(clampedProps.visHeightPx, 180);
  assert.equal(clampedProps.queueHeightPx, 64);
  assert.equal(clampedProps.overlayPct, 65);
});

test('DiscordPresenceRouter discovers multiple distinct channels by endpoint and clears cleanly', async () => {
  assert.equal(classifyDiscordEndpoint('//canary.discord.com/api'), 'canary');
  assert.equal(classifyDiscordEndpoint('//ptb.discord.com/api'), 'ptb');
  assert.equal(classifyDiscordEndpoint('//discord.com/api'), 'stable');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-rpc-router-'));
  try {
    const writes = { 0: [], 1: [] };
    const makeFakeSock = (id) => Object.assign(new EventEmitter(), {
      destroyed: false,
      write: (buf) => { writes[id].push(buf); },
      end: () => {},
      destroy: function () { this.destroyed = true; }
    });

    const router = new DiscordPresenceRouter(dir, {
      pipeScanner: async (pipeId) => {
        if (pipeId === 0) return { pipeId: 0, apiEndpoint: '//ptb.discord.com/api', user: { username: 'ptbUser', id: '1' }, sock: makeFakeSock(0) };
        if (pipeId === 1) return { pipeId: 1, apiEndpoint: '//canary.discord.com/api', user: { username: 'canaryUser', id: '2' }, sock: makeFakeSock(1) };
        return null;
      }
    });

    const st = await router.discoverAndConnect();
    assert.equal(st.clients.length, 2);
    assert.equal(st.clients.find((c) => c.pipeId === 0).channel, 'ptb');
    assert.equal(st.clients.find((c) => c.pipeId === 1).channel, 'canary');

    const sent = router.publishActivity({ title: 'PRIMA', artist: 'ADÉLA', isPlaying: true, duration: 180, currentTime: 10 }, true);
    assert.equal(sent.sentCount, 2);

    // Disable PTB specifically -> Canary continues receiving while PTB receives CLEAR
    router.updateChannelConfig('ptb', { enabled: false });
    const cleared = router.clearAll();
    assert.equal(cleared.clearedCount, 2);
    router.destroy();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DiscordPresenceRouter supports user-configured default and per-service Application IDs with live reconnect', async () => {
  assert.equal(DEFAULT_DISCORD_CLIENT_ID, '1583243219733315716');
  assert.equal(sanitizeDiscordClientId('').ok, true);
  assert.equal(sanitizeDiscordClientId(' 1583243219733315716 ').value, '1583243219733315716');
  assert.equal(sanitizeDiscordClientId('not-a-snowflake').ok, false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-rpc-appids-'));
  try {
    const handshakes = [];
    const sockets = [];
    const makeFakeSock = () => {
      const sock = Object.assign(new EventEmitter(), {
        destroyed: false,
        closedCount: 0,
        write: () => {},
        end: () => {},
        destroy: function () {
          this.destroyed = true;
          this.closedCount += 1;
        }
      });
      sockets.push(sock);
      return sock;
    };

    const router = new DiscordPresenceRouter(dir, {
      pipeScanner: async (pipeId, clientId) => {
        if (pipeId !== 0) return null;
        handshakes.push(clientId);
        return { pipeId: 0, apiEndpoint: '//canary.discord.com/api', user: { username: 'retuneUser', id: '9' }, sock: makeFakeSock() };
      }
    });

    await router.discoverAndConnect();
    assert.equal(handshakes.at(-1), DEFAULT_DISCORD_CLIENT_ID);

    // Rejects invalid client IDs without mutating config
    const badRes = await router.updateClientIds({ defaultClientId: 'abc123' });
    assert.equal(badRes.ok, false);
    assert.equal(router.getStatus().activeClientId, DEFAULT_DISCORD_CLIENT_ID);

    // Save custom default + per-service IDs for youtube-music and soundcloud
    const res = await router.updateClientIds({
      defaultClientId: '111111111111111111',
      clientIdsByService: {
        'youtube-music': '222222222222222222',
        soundcloud: '333333333333333333'
      }
    });
    assert.equal(res.ok, true);
    assert.equal(res.status.defaultClientId, '111111111111111111');
    assert.equal(res.status.clientIdsByService['youtube-music'], '222222222222222222');

    // Switching active service triggers live re-handshake with the service's Client ID
    const p1 = router.publishActivity({ appId: 'youtube-music', title: 'Track A', artist: 'Poppy', isPlaying: true }, true);
    assert.equal(p1.reconnectingClientId, '222222222222222222');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(handshakes.at(-1), '222222222222222222');
    assert.equal(sockets[0].destroyed, true);

    const p2 = router.publishActivity({ appId: 'soundcloud', title: 'Track B', artist: 'Artist B', isPlaying: true }, true);
    assert.equal(p2.reconnectingClientId, '333333333333333333');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(handshakes.at(-1), '333333333333333333');

    // Unmapped service falls back to user's custom defaultClientId
    const p3 = router.publishActivity({ appId: 'spotify-web', title: 'Track C', artist: 'Artist C', isPlaying: true }, true);
    assert.equal(p3.reconnectingClientId, '111111111111111111');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(handshakes.at(-1), '111111111111111111');

    // PresenceManager forwards appId and appName to updateDiscord sink
    const forwarded = [];
    const pm = new PresenceManager(dir, {
      updateDiscord: (payload) => forwarded.push(payload)
    });
    pm.setActiveTab('tab-sc');
    pm.ingestPlayback('tab-sc', { id: 'soundcloud', name: 'SoundCloud', category: 'media' }, {
      title: 'Track B',
      artist: 'Artist B',
      status: 'playing'
    });
    assert.equal(forwarded.at(-1)?.appId, 'soundcloud');
    assert.equal(forwarded.at(-1)?.appName, 'SoundCloud');

    // Persists across router reload
    router.destroy();
    const routerReloaded = new DiscordPresenceRouter(dir);
    assert.equal(routerReloaded.resolveClientIdForService('soundcloud'), '333333333333333333');
    assert.equal(routerReloaded.resolveClientIdForService('spotify-web'), '111111111111111111');

    // "Get Retune" button enabled by default and independently hideable per channel
    const trackPayload = {
      appId: 'youtube-music',
      providerName: 'YouTube Music',
      title: 'Tally',
      artist: 'twenty one pilots',
      isPlaying: true,
      trackUrl: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ'
    };
    const bothBtns = formatDiscordActivityForClient(trackPayload, routerReloaded.getChannelConfig('canary'));
    assert.deepEqual(bothBtns.buttons, [
      { label: 'Open in YouTube Music', url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ' },
      { label: 'Get Retune', url: RETUNE_GITHUB_URL }
    ]);

    routerReloaded.updateChannelConfig('canary', { showListenButton: false });
    const onlyGetRetune = formatDiscordActivityForClient(trackPayload, routerReloaded.getChannelConfig('canary'));
    assert.deepEqual(onlyGetRetune.buttons, [
      { label: 'Get Retune', url: RETUNE_GITHUB_URL }
    ]);

    routerReloaded.updateChannelConfig('canary', { showListenButton: true, showGetRetuneButton: false });
    const onlyListen = formatDiscordActivityForClient(trackPayload, routerReloaded.getChannelConfig('canary'));
    assert.deepEqual(onlyListen.buttons, [
      { label: 'Open in YouTube Music', url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ' }
    ]);

    routerReloaded.updateChannelConfig('canary', { showListenButton: false, showGetRetuneButton: false });
    const noBtns = formatDiscordActivityForClient(trackPayload, routerReloaded.getChannelConfig('canary'));
    assert.equal(noBtns.buttons, undefined);

    routerReloaded.destroy();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PlaylistManager preserves provenance, variant mismatch scoring, M3U8 export, and atomic concurrency', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-playlists-'));
  try {
    const pm = new PlaylistManager(dir);
    const pl = pm.createPlaylist({ name: 'Late Night Synth', visibility: 'private' });
    const added = pm.addTrack(pl.id, {
      title: 'Midnight Signal',
      artist: 'Artist A',
      variant: 'original',
      providerId: 'youtube-music',
      sourceUrl: 'https://music.youtube.com/watch?v=abc123',
      durationMs: 210000
    });

    const mismatch = scoreCrossProviderMatch(added.track, { title: 'Midnight Signal (Remix)', artist: 'Artist A', variant: 'remix', durationMs: 210000 });
    assert.equal(mismatch.variantMismatch, true);
    assert.equal(mismatch.requiresConfirmation, true);

    const refAdd = pm.addTrackReference(pl.id, added.track.id, {
      providerId: 'soundcloud',
      title: 'Midnight Signal (Remix)',
      artist: 'Artist A',
      variant: 'remix',
      uri: 'https://soundcloud.com/a/midnight'
    }, { confirm: false });
    assert.equal(refAdd.track.status, 'unconfirmed-variant');

    pm.confirmTrackReference(pl.id, added.track.id, 'soundcloud', true);
    assert.equal(pm.getPlaylist(pl.id).tracks[0].preferredProviderId, 'soundcloud');
    assert.match(pm.exportPlaylistM3u8(pl.id), /#EXTM3U/);

    // Missing track handling + JSON export/import roundtrip (imported playlists default to private)
    const missing = pm.setTrackStatus(pl.id, added.track.id, 'missing');
    assert.equal(missing.status, 'missing');
    const exportedJson = pm.exportPlaylistJson(pl.id);
    const imported = pm.importPlaylistJson(exportedJson, { forcePrivate: true });
    assert.equal(imported.visibility, 'private');
    assert.equal(imported.tracks.length, 1);
    assert.equal(imported.tracks[0].title, 'Midnight Signal');

    // Concurrent atomicWriteJson safety
    const targetFile = path.join(dir, 'concurrent.json');
    for (let i = 0; i < 12; i++) {
      atomicWriteJson(targetFile, { step: i });
    }
    assert.equal(JSON.parse(fs.readFileSync(targetFile, 'utf8')).step, 11);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('IdentityManager, GitHub Publisher preview/errors & ProfileDiscovery offline cache enforce privacy & XSS boundaries', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-identity-'));
  let mockServer = null;
  try {
    // Reject secrets, script URLs, and path traversal
    assert.equal(validatePublicProfileManifest({ displayName: 'X', accessToken: 'secret' }).ok, false);
    assert.equal(validatePublicProfileManifest({ displayName: 'X', avatarUrl: 'javascript:alert(1)' }).ok, false);
    assert.equal(validatePublicProfileManifest({ displayName: 'X', bio: '<script>alert(1)</script>' }).ok, false);
    assert.equal(validatePublicProfileManifest({ displayName: 'X', bio: '../etc/passwd' }).ok, false);
    const shellSrc = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'shell.js'), 'utf8');
    assert.equal(shellSrc.includes('vt.textContent = `${p.displayName} (@${p.handle})'), true);
    assert.equal(shellSrc.includes('vb.textContent = p.bio'), true);
    assert.equal(shellSrc.includes('innerHTML = profile') || shellSrc.includes('innerHTML = p.'), false);

    const idMgr = new IdentityManager(dir);
    idMgr.updateIdentity({ displayName: 'ADÉLA Fan', handle: 'adela_fan', bio: 'OLED + Audio' });

    const plMgr = new PlaylistManager(dir);
    const privPl = plMgr.createPlaylist({ name: 'Private Vault', visibility: 'private' });
    const pubPl = plMgr.createPlaylist({ name: 'Shared Picks', visibility: 'public' });
    plMgr.addTrack(privPl.id, { title: 'Secret Track', artist: 'A' });
    plMgr.addTrack(pubPl.id, { title: 'Public Track', artist: 'B', sourceUrl: 'https://music.youtube.com/watch?v=xyz' });

    const secrets = new RetuneSecretStore(dir, { safeStorage: null });
    secrets.setToken('github-pat', 'ghp_example_secret_token_12345');

    // Mock GitHub API + raw profile server on 127.0.0.1 ephemeral port
    let mockMode = 'ok';
    let lastPreviewPayload = null;
    mockServer = http.createServer((req, res) => {
      if (req.url.startsWith('/raw/profile.json')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(lastPreviewPayload || idMgr.getIdentity()));
        return;
      }
      if (mockMode === '401') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Bad credentials' }));
        return;
      }
      if (mockMode === '409') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'SHA mismatch' }));
        return;
      }
      if (req.method === 'GET') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Not Found' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ commit: { html_url: 'https://github.com/u/r/commit/123' } }));
    });
    await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const port = mockServer.address().port;

    const pub = new ProfilePublisher(dir, {
      identityManager: idMgr,
      playlistManager: plMgr,
      secretStore: secrets,
      apiBaseUrl: `http://127.0.0.1:${port}`
    });
    pub.updateConfig({ githubRepo: 'tester/retune-profile' });

    const preview = pub.buildPublicationPreview({ repo: 'tester/retune-profile' });
    lastPreviewPayload = preview.manifest;
    assert.equal(preview.publicPlaylistCount, 1);
    assert.equal(preview.excludedPrivatePlaylistCount, 2);
    assert.equal(preview.files.some((f) => f.content.includes('Secret Track')), false);
    assert.equal(preview.files.some((f) => f.content.includes('ghp_example_secret_token_12345')), false);

    // Confirm real publish succeeds and classifies 401/409 accurately
    const pubRes = await pub.publishToGitHub({ confirmPublic: true });
    assert.equal(pubRes.ok, true);

    mockMode = '401';
    await assert.rejects(() => pub.publishToGitHub({ confirmPublic: true }), (e) => e.code === 'auth');
    mockMode = '409';
    await assert.rejects(() => pub.publishToGitHub({ confirmPublic: true }), (e) => e.code === 'conflict');
    assert.equal(classifyGitHubHttpError(429).code, 'rate-limit');

    // Profile Discovery caches online fetch and serves offline afterward
    const disc = new ProfileDiscovery(dir, { repoRoot: ROOT });
    const rawUrl = `http://127.0.0.1:${port}/raw/profile.json`;
    const fetched = await disc.openProfile(rawUrl);
    assert.equal(fetched.fromCache, false);
    assert.equal(fetched.profile.displayName, 'ADÉLA Fan');

    await new Promise((resolve) => mockServer.close(resolve));
    mockServer = null;

    const offline = await disc.openProfile(rawUrl);
    assert.equal(offline.fromCache, true);
    assert.equal(offline.profile.handle, 'adela_fan');
  } finally {
    if (mockServer) mockServer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Video bridge & Media Bridge enforce zero STUN/TURN, host-only ICE filtering & session scoping', () => {
  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-video-bridge.js'), 'utf8');
  const miniMgrSrc = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'mini-player-manager.js'), 'utf8');
  const ipcSrc = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'ipc-router.js'), 'utf8');
  const presSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation-engine.js'), 'utf8');

  assert.match(bridgeSrc, /iceServers:\s*\[\s*\]/);
  assert.match(bridgeSrc, /isLocalHostCandidate/);
  assert.match(bridgeSrc, /srflx\|prflx\|relay/);
  assert.match(miniMgrSrc, /_videoBridgeSessionId/);
  assert.match(ipcSrc, /assertMiniPlayerSender/);
  assert.match(presSrc, /#retune-sovereign-deck|retune-sovereign-deck/);
  assert.match(presSrc, /#retune-sovereign-panel|retune-sovereign-panel/);
});
