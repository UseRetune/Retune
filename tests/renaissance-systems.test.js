'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  RetuneMiniPlayerManager,
  MINI_PLAYER_PRESETS,
  MIN_MINI_WIDTH,
  MIN_MINI_HEIGHT,
  inferPresetFromModules,
  computeMinDimensionsForModules,
  sanitizeMiniPlayerBounds
} = require('../src/desktop/mini-player-manager');
const { RetuneWindowManager } = require('../src/desktop/window-manager');
const { AppRegistry } = require('../src/core/app-registry');
const { SessionManager } = require('../src/core/session-manager');
const { WorkspaceStore } = require('../src/core/workspace-store');
const { ProfileManager } = require('../src/core/profile-manager');
const { RetuneExtensionManager } = require('../src/core/sdk-runtime');
const { PresenceManager } = require('../src/core/presence-manager');
const { DiagnosticsCollector } = require('../src/core/diagnostics');

const ROOT = path.resolve(__dirname, '..');

test('Title bar native OS drag regions allow dragging across empty central bar (0, 1, N tabs) and detached windows', () => {
  const shellCss = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'shell.css'), 'utf8');
  const shellHtml = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'index.html'), 'utf8');
  const detachedHtml = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'detached-window.html'), 'utf8');

  assert.match(shellHtml, /class="chrome-drag-spacer"/);
  assert.match(shellCss, /#chrome-bar[\s\S]*?\.chrome-tabs-zone[\s\S]*?-webkit-app-region:\s*drag;/);
  assert.doesNotMatch(shellCss, /#chrome-bar\s+\.chrome-tabs-zone[^}]*-webkit-app-region:\s*no-drag/);
  assert.match(shellCss, /#chrome-bar\s+\.tab-item[\s\S]*?-webkit-app-region:\s*no-drag;/);
  assert.match(shellCss, /\.tab-strip:empty\s*\{\s*display:\s*none;/);

  assert.match(detachedHtml, /\.sec-bar,\s*\.sec-strip\s*\{\s*-webkit-app-region:\s*drag;/);
  assert.match(detachedHtml, /\.sec-bar button,\s*\.sec-tab,\s*\.sec-tab \*\s*\{\s*-webkit-app-region:\s*no-drag;/);
});

test('Navigation Context Isolation blocks background tab navigation when Launcher is open and tracks Split View focus', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-nav-iso-'));
  try {
    const appRegistry = new AppRegistry(dir);
    const sessionManager = new SessionManager(dir);
    const workspaceStore = new WorkspaceStore(dir);
    const profileManager = new ProfileManager(dir);
    const extensionManager = new RetuneExtensionManager(dir, { repoRoot: ROOT });
    const presenceManager = new PresenceManager(dir);
    const diagnostics = new DiagnosticsCollector();

    const wm = new RetuneWindowManager({
      repoRoot: ROOT,
      appRegistry,
      sessionManager,
      workspaceStore,
      profileManager,
      extensionManager,
      presenceManager,
      diagnostics
    });

    const ytm = appRegistry.getApp('youtube-music');
    const yt = appRegistry.getApp('youtube');
    const t1 = workspaceStore.openTab(ytm, { forceNew: true, activate: true });
    const t2 = workspaceStore.openTab(yt, { forceNew: true, activate: false });

    let wentBack1 = 0;
    let wentBack2 = 0;
    let reloaded1 = 0;
    wm.tabViews.set(t1.id, {
      appId: ytm.id,
      windowId: 'main',
      view: {
        webContents: {
          isDestroyed: () => false,
          reload: () => { reloaded1 += 1; },
          navigationHistory: {
            canGoBack: () => true,
            canGoForward: () => false,
            goBack: () => { wentBack1 += 1; },
            goForward: () => {}
          }
        }
      }
    });
    wm.tabViews.set(t2.id, {
      appId: yt.id,
      windowId: 'main',
      view: {
        webContents: {
          isDestroyed: () => false,
          reload: () => {},
          navigationHistory: {
            canGoBack: () => true,
            canGoForward: () => true,
            goBack: () => { wentBack2 += 1; },
            goForward: () => {}
          }
        }
      }
    });

    // When Launcher overlay is active, context must isolate and refuse background tab navigation
    wm.layoutMetrics.overlayOpen = true;
    const launcherCtx = wm.resolveNavigationContext();
    assert.equal(launcherCtx.context, 'launcher');
    assert.equal(launcherCtx.canGoBack, false);
    assert.equal(launcherCtx.canGoForward, false);
    assert.equal(launcherCtx.canReload, false);

    const blockedBack = wm.navigateActiveContext('back', t1.id);
    const blockedReload = wm.navigateActiveContext('reload', t1.id);
    assert.equal(blockedBack.ok, false);
    assert.equal(blockedBack.isolated, true);
    assert.equal(blockedReload.ok, false);
    assert.equal(wentBack1, 0);
    assert.equal(reloaded1, 0);

    // When app is visible, active tab navigates cleanly while non-visible tab is still blocked
    wm.layoutMetrics.overlayOpen = false;
    const appCtx = wm.resolveNavigationContext();
    assert.equal(appCtx.context, 'app');
    assert.equal(appCtx.tabId, t1.id);
    assert.equal(appCtx.canGoBack, true);

    const bgBlocked = wm.navigateActiveContext('back', t2.id);
    assert.equal(bgBlocked.ok, false);
    assert.equal(wentBack2, 0);

    // Split View tracks focused pane
    workspaceStore.setSplitView({ enabled: true, primaryTabId: t1.id, secondaryTabId: t2.id });
    wm.focusedSplitTabId = t2.id;
    const splitCtx = wm.resolveNavigationContext();
    assert.equal(splitCtx.activeViewType, 'split');
    assert.equal(splitCtx.tabId, t2.id);
    const splitBack = wm.navigateActiveContext('back');
    assert.equal(splitBack.ok, true);
    assert.equal(splitBack.tabId, t2.id);
    assert.equal(wentBack2, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Mini Player 2.0 supports modular combinations, native resize clamping, disconnected-monitor recovery, and 600-line wrapped lyrics', () => {
  assert.ok(MINI_PLAYER_PRESETS['video']);
  assert.ok(MINI_PLAYER_PRESETS['video-lyrics']);
  assert.ok(MINI_PLAYER_PRESETS['video-visualizer']);
  assert.ok(MINI_PLAYER_PRESETS['video-lyrics-visualizer']);
  assert.ok(MINI_PLAYER_PRESETS['cinema']);
  assert.ok(MINI_PLAYER_PRESETS['karaoke']);

  assert.equal(inferPresetFromModules({ video: true, artwork: false, lyrics: true, visualizer: false }), 'video-lyrics');
  assert.equal(inferPresetFromModules({ video: true, artwork: true, lyrics: true, visualizer: true }), 'custom');

  const minDual = computeMinDimensionsForModules({ video: true, lyrics: true }, 'side');
  assert.ok(minDual.minWidth >= 480);
  assert.ok(minDual.minHeight >= MIN_MINI_HEIGHT);

  // Disconnected secondary monitor recovery clamps cleanly back onto primary display
  const primaryOnly = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];
  const recovered = sanitizeMiniPlayerBounds(
    { x: 2450, y: 200, width: 520, height: 420 },
    primaryOnly,
    { width: 404, height: 128 }
  );
  assert.equal(recovered.recovered, true);
  assert.ok(recovered.x >= 0 && recovered.x + recovered.width <= 1920);
  assert.ok(recovered.y >= 0 && recovered.y + recovered.height <= 1040);

  // Too-small bounds clamp up cleanly to minimums
  const minClamped = sanitizeMiniPlayerBounds({ x: 100, y: 100, width: 120, height: 40 }, primaryOnly);
  assert.ok(minClamped.width >= MIN_MINI_WIDTH);
  assert.ok(minClamped.height >= MIN_MINI_HEIGHT);

  const miniHtml = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'mini-player.html'), 'utf8');
  const miniJs = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'mini-player.js'), 'utf8');
  const bridgeJs = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-video-bridge.js'), 'utf8');

  assert.doesNotMatch(miniHtml, /\.mini-lyric-line\s*\{[^}]*text-overflow:\s*ellipsis/);
  assert.match(miniHtml, /\.mini-lyric-line[\s\S]*overflow-wrap:\s*anywhere;/);
  assert.match(miniHtml, /id="mini-lyrics-resync-btn"/);
  assert.match(miniHtml, /id="mini-video-el"/);
  assert.match(miniJs, /vEl\.muted\s*=\s*true/);
  assert.doesNotMatch(miniJs, /new\s+(?:webkit)?AudioContext\s*\(/i);
  assert.match(bridgeJs, /video\.mediaKeys/);
  assert.match(bridgeJs, /drm-protected/);
  assert.match(bridgeJs, /audio-only/);

  // 600-line lyrics preservation check
  const mp = new RetuneMiniPlayerManager({ repoRoot: ROOT });
  const bigLyrics = Array.from({ length: 240 }, (_, i) => ({ time: i * 1.5, text: `Line ${i} wrapped lyrics test` }));
  mp.updatePlayback('tab-1', { id: 'youtube-music', name: 'YouTube Music' }, {
    title: 'HELICOPTER',
    artist: 'A$AP Rocky',
    lyricsSynced: true,
    lyricsTrackKey: 'vid1|HELICOPTER|A$AP Rocky',
    lyricsLines: bigLyrics,
    status: 'playing'
  });
  assert.equal(mp.getState().playback.lyricsLines.length, 240);
  assert.equal(mp.getState().playback.lyricsSynced, true);
});

test('RENAISSANCE YTM structural CSS fixes real clipping seam, narrow Search, corner preview, and migrates untouched legacy defaults safely', () => {
  const mediaCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-media-design.css'), 'utf8');
  const layoutsCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');

  // Real music.youtube.com background seam selectors neutralized
  assert.match(mediaCss, /ytmusic-browse-response\s*>\s*ytmusic-fullbleed-thumbnail-renderer/);
  assert.match(mediaCss, /div\.background-gradient|\.background-gradient/);
  assert.match(mediaCss, /div#nav-bar-background/);
  assert.match(mediaCss, /div#mini-guide-background/);
  assert.match(mediaCss, /data-retune-corner-art="hidden"[\s\S]*player-ui-state="MINIPLAYER"/);

  // Search breaks 860px column ceiling
  assert.match(layoutsCss, /ytmusic-search-page[\s\S]*--ytmusic-content-width:\s*min\(1360px/);

  // Migration preserves explicit user cyberneon choice after first migration, upgrades untouched legacy once
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-ren-mig-'));
  try {
    const legacySeed = {
      schema: 'retune.profiles-store.v1',
      activeByApp: { 'youtube-music': 'ytm-default' },
      profiles: [{
        schema: 'retune.profile.v1',
        id: 'ytm-default',
        name: 'Default',
        targetAppId: 'youtube-music',
        adapterId: 'youtube-music',
        portable: {
          layoutPreset: 'original',
          themeId: 'cyberneon',
          customCss: '',
          audioPreset: { presetId: 'nightcore', speed: 1.25 }
        }
      }]
    };
    fs.writeFileSync(path.join(dir, 'retune-profiles.json'), JSON.stringify(legacySeed, null, 2));
    const pm = new ProfileManager(dir);
    const upgraded = pm.getProfile('ytm-default');
    assert.equal(upgraded.portable.layoutPreset, 'retune-signature');
    assert.equal(upgraded.portable.themeId, 'retune-signature');
    assert.equal(upgraded.portable.audioPreset.presetId, 'nightcore');
    assert.equal(upgraded.portable.renaissanceMigrated, true);

    // Explicit opt-back into legacy CyberNeon is never clobbered on next reload
    pm.updatePortableConfig('ytm-default', { themeId: 'cyberneon', layoutPreset: 'original' });
    const pm2 = new ProfileManager(dir);
    const reLoaded = pm2.getProfile('ytm-default');
    assert.equal(reLoaded.portable.themeId, 'cyberneon');
    assert.equal(reLoaded.portable.layoutPreset, 'original');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
