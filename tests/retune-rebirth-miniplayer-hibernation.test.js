'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { RetuneMiniPlayerManager, MINI_PLAYER_MODES } = require('../src/desktop/mini-player-manager');
const { RetuneWindowManager } = require('../src/desktop/window-manager');
const { AppRegistry } = require('../src/core/app-registry');
const { SessionManager } = require('../src/core/session-manager');
const { WorkspaceStore } = require('../src/core/workspace-store');
const { ProfileManager } = require('../src/core/profile-manager');
const { RetuneExtensionManager } = require('../src/core/sdk-runtime');
const { PresenceManager } = require('../src/core/presence-manager');
const { DiagnosticsCollector } = require('../src/core/diagnostics');

const ROOT = path.resolve(__dirname, '..');

test('REBIRTH Mini Player enforces strict security sandbox, 4 sizing modes, and zero second AudioContext', () => {
  assert.deepEqual(Object.keys(MINI_PLAYER_MODES), ['compact', 'artwork', 'lyrics', 'visualizer']);
  assert.ok(MINI_PLAYER_MODES.compact.height < MINI_PLAYER_MODES.lyrics.height);
  assert.ok(MINI_PLAYER_MODES.artwork.height > MINI_PLAYER_MODES.compact.height);

  const mgrSrc = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'mini-player-manager.js'), 'utf8');
  assert.doesNotMatch(mgrSrc, /sandbox:\s*false/);
  assert.doesNotMatch(mgrSrc, /nodeIntegration:\s*true/);
  assert.doesNotMatch(mgrSrc, /webSecurity:\s*false/);
  assert.match(mgrSrc, /contextIsolation:\s*true/);
  assert.match(mgrSrc, /sandbox:\s*true/);

  const miniJs = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'mini-player.js'), 'utf8');
  assert.doesNotMatch(miniJs, /new\s+(?:webkit)?AudioContext\s*\(/i);

  const mp = new RetuneMiniPlayerManager({ repoRoot: ROOT });
  mp.updatePlayback('tab-1', { id: 'youtube-music', name: 'YouTube Music' }, {
    title: 'Nicole Kidman',
    artist: 'ADÉLA',
    status: 'playing',
    durationMs: 185000,
    positionMs: 42000
  });
  const st = mp.getState();
  assert.equal(st.sourceTabId, 'tab-1');
  assert.equal(st.playback.title, 'Nicole Kidman');
  assert.equal(st.playback.artist, 'ADÉLA');
  assert.equal(st.playback.status, 'playing');
});

test('REBIRTH Activity-safe hibernation protects playing media, pinned tabs, active downloads, captures, and unsaved drafts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-hib-'));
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

    const app = appRegistry.getApp('youtube-music');
    const tIdle = workspaceStore.openTab(app, { forceNew: true, activate: false });
    const tPlaying = workspaceStore.openTab(app, { forceNew: true, activate: false });
    const tPinned = workspaceStore.openTab(app, { forceNew: true, activate: false });
    const tDownload = workspaceStore.openTab(app, { forceNew: true, activate: false });
    const tCapture = workspaceStore.openTab(app, { forceNew: true, activate: false });
    const tDraft = workspaceStore.openTab(app, { forceNew: true, activate: false });
    const tActive = workspaceStore.openTab(app, { forceNew: true, activate: true });

    const allTabs = [tIdle, tPlaying, tPinned, tDownload, tCapture, tDraft, tActive];
    allTabs.forEach((t, idx) => {
      wm.tabViews.set(t.id, {
        view: null,
        appId: app.id,
        sessionId: 'default',
        webContentsId: 500 + idx,
        suspended: false,
        isDetached: false,
        windowId: 'main'
      });
    });

    workspaceStore.updateTabMeta(tPlaying.id, { playingAudio: true });
    workspaceStore.togglePin(tPinned.id);
    wm.activeDownloadsByWc.set(503, 1); // tDownload wcId = 503
    wm.activeCaptureByWc.add(504); // tCapture wcId = 504
    wm.recordTabActivity(tDraft.id, { formDirty: true });

    assert.equal(wm.canSafelySuspendTab(tIdle.id).safe, true);
    assert.deepEqual(wm.canSafelySuspendTab(tPlaying.id), { safe: false, reason: 'playing-audio' });
    assert.deepEqual(wm.canSafelySuspendTab(tPinned.id), { safe: false, reason: 'pinned' });
    assert.deepEqual(wm.canSafelySuspendTab(tDownload.id), { safe: false, reason: 'active-download' });
    assert.deepEqual(wm.canSafelySuspendTab(tCapture.id), { safe: false, reason: 'active-capture' });
    assert.deepEqual(wm.canSafelySuspendTab(tDraft.id), { safe: false, reason: 'unsaved-form' });
    assert.deepEqual(wm.canSafelySuspendTab(tActive.id), { safe: false, reason: 'active-tab' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
