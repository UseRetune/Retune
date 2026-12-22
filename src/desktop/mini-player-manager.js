'use strict';

const path = require('path');
const { BrowserWindow, screen } = require('electron');
const { resolveTheme } = require('../core/theme-engine');

const MIN_MINI_WIDTH = 300;
const MIN_MINI_HEIGHT = 96;

const BASE_MODULES = {
  video: false,
  artwork: true,
  lyrics: false,
  visualizer: false,
  metadata: true,
  controls: true,
  timeline: true,
  volume: false,
  audioBadge: true,
  queue: false
};

const MINI_PLAYER_PRESETS = {
  compact: {
    width: 404,
    height: 128,
    label: 'Compact',
    modules: { ...BASE_MODULES, video: false, artwork: true, lyrics: false, visualizer: false }
  },
  artwork: {
    width: 404,
    height: 440,
    label: 'Artwork',
    modules: { ...BASE_MODULES, video: false, artwork: true, lyrics: false, visualizer: false }
  },
  lyrics: {
    width: 432,
    height: 368,
    label: 'Lyrics',
    modules: { ...BASE_MODULES, video: false, artwork: true, lyrics: true, visualizer: false }
  },
  visualizer: {
    width: 432,
    height: 248,
    label: 'Visualizer',
    modules: { ...BASE_MODULES, video: false, artwork: true, lyrics: false, visualizer: true }
  },
  video: {
    width: 480,
    height: 356,
    label: 'Video',
    modules: { ...BASE_MODULES, video: true, artwork: false, lyrics: false, visualizer: false }
  },
  cinema: {
    width: 640,
    height: 416,
    label: 'Cinema',
    modules: { ...BASE_MODULES, video: true, artwork: false, lyrics: false, visualizer: false, audioBadge: false }
  },
  karaoke: {
    width: 520,
    height: 430,
    label: 'Karaoke',
    modules: { ...BASE_MODULES, video: false, artwork: true, lyrics: true, visualizer: true }
  },
  'video-lyrics': {
    width: 580,
    height: 472,
    label: 'Video + Lyrics',
    modules: { ...BASE_MODULES, video: true, artwork: false, lyrics: true, visualizer: false }
  },
  'video-visualizer': {
    width: 540,
    height: 418,
    label: 'Video + Vis',
    modules: { ...BASE_MODULES, video: true, artwork: false, lyrics: false, visualizer: true }
  },
  'artwork-lyrics': {
    width: 520,
    height: 420,
    label: 'Art + Lyrics',
    modules: { ...BASE_MODULES, video: false, artwork: true, lyrics: true, visualizer: false }
  },
  'artwork-visualizer': {
    width: 480,
    height: 448,
    label: 'Art + Vis',
    modules: { ...BASE_MODULES, video: false, artwork: true, lyrics: false, visualizer: true }
  },
  'video-lyrics-visualizer': {
    width: 620,
    height: 528,
    label: 'Video + Lyrics + Vis',
    modules: { ...BASE_MODULES, video: true, artwork: false, lyrics: true, visualizer: true }
  },
  custom: {
    width: 500,
    height: 380,
    label: 'Custom',
    modules: { ...BASE_MODULES }
  }
};

// Backwards-compatible 4-mode base map preserved alongside full RENAISSANCE modular presets
const MINI_PLAYER_MODES = {
  compact: MINI_PLAYER_PRESETS.compact,
  artwork: MINI_PLAYER_PRESETS.artwork,
  lyrics: MINI_PLAYER_PRESETS.lyrics,
  visualizer: MINI_PLAYER_PRESETS.visualizer
};

function normalizeModules(raw = {}) {
  const out = { ...BASE_MODULES };
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(BASE_MODULES)) {
      if (typeof raw[key] === 'boolean') out[key] = raw[key];
    }
  }
  return out;
}

function inferPresetFromModules(modules) {
  const m = normalizeModules(modules);
  const candidates = ['compact', 'artwork', 'lyrics', 'visualizer', 'video', 'video-lyrics', 'video-visualizer', 'artwork-visualizer', 'video-lyrics-visualizer', 'karaoke'];
  for (const id of candidates) {
    const target = MINI_PLAYER_PRESETS[id]?.modules;
    if (!target) continue;
    if (
      Boolean(m.video) === Boolean(target.video) &&
      Boolean(m.artwork) === Boolean(target.artwork) &&
      Boolean(m.lyrics) === Boolean(target.lyrics) &&
      Boolean(m.visualizer) === Boolean(target.visualizer) &&
      Boolean(m.queue) === Boolean(target.queue) &&
      Boolean(m.volume) === Boolean(target.volume)
    ) {
      return id;
    }
  }
  return 'custom';
}

function computeMinDimensionsForModules(modules = {}, lyricsPlacement = 'below') {
  const m = normalizeModules(modules);
  let minWidth = MIN_MINI_WIDTH;
  let minHeight = MIN_MINI_HEIGHT;
  if (m.video) {
    minWidth = Math.max(minWidth, lyricsPlacement === 'side' && m.lyrics ? 480 : 340);
    minHeight += m.lyrics && lyricsPlacement === 'below' ? 236 : 168;
  } else if (m.artwork && (m.lyrics || m.visualizer)) {
    minWidth = Math.max(minWidth, 340);
    minHeight += 150;
  } else if (m.lyrics) {
    minWidth = Math.max(minWidth, 340);
    minHeight += 136;
  } else if (m.visualizer) {
    minHeight += 76;
  }
  if (m.queue) {
    minWidth = Math.max(minWidth, 360);
    minHeight += 90;
  }
  return { minWidth, minHeight };
}

function rectsOverlapArea(a, b) {
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return xOverlap * yOverlap;
}

function extractDisplayWorkArea(d) {
  if (!d || typeof d !== 'object') return null;
  const r = d.workArea || d.bounds || d;
  if (!r || !Number.isFinite(r.width) || !Number.isFinite(r.height)) return null;
  return {
    id: d.id ?? null,
    x: Math.round(r.x || 0),
    y: Math.round(r.y || 0),
    width: Math.round(r.width),
    height: Math.round(r.height),
    primary: Boolean(d.primary)
  };
}

function sanitizeMiniPlayerBounds(savedBounds, displays = [], fallbackDims = { width: 404, height: 128 }, opts = {}) {
  const safeDisplays = Array.isArray(displays) && displays.length > 0
    ? displays.map(extractDisplayWorkArea).filter(Boolean)
    : [{ id: 'fallback', x: 0, y: 0, width: 1280, height: 720, primary: true }];

  const primaryArea =
    extractDisplayWorkArea(opts?.primaryDisplay) ||
    safeDisplays.find((d) => d.primary) ||
    safeDisplays[0];
  const preferredArea =
    extractDisplayWorkArea(opts?.initiatingDisplay) ||
    primaryArea;

  const baseW = Math.max(MIN_MINI_WIDTH, Math.round(Number(savedBounds?.width) || Number(fallbackDims?.width) || 404));
  const baseH = Math.max(MIN_MINI_HEIGHT, Math.round(Number(savedBounds?.height) || Number(fallbackDims?.height) || 128));

  const placeOnArea = (area, recovered = false) => {
    const w = Math.min(baseW, Math.max(MIN_MINI_WIDTH, area.width - 24));
    const h = Math.min(baseH, Math.max(MIN_MINI_HEIGHT, area.height - 24));
    return {
      x: Math.round(area.x + area.width - w - 28),
      y: Math.round(area.y + area.height - h - 28),
      width: w,
      height: h,
      displayId: area.id,
      recovered
    };
  };

  if (!savedBounds || typeof savedBounds !== 'object' || !Number.isFinite(savedBounds.x) || !Number.isFinite(savedBounds.y)) {
    return placeOnArea(preferredArea, false);
  }

  // Migrated v1 auto-bounds or explicit 'auto' placement should follow initiating/primary display cleanly
  if (Number(opts?.boundsSchemaVersion) === 1 && opts?.boundsSource !== 'user') {
    return placeOnArea(preferredArea, true);
  }
  if (opts?.forcePreferredDisplay || (opts?.boundsSource === 'auto' && opts?.initiatingDisplay)) {
    return placeOnArea(preferredArea, false);
  }

  let bestArea = 0;
  let hostArea = preferredArea;
  const candidate = { x: Math.round(savedBounds.x), y: Math.round(savedBounds.y), width: baseW, height: baseH };
  for (const disp of safeDisplays) {
    const overlap = rectsOverlapArea(candidate, disp);
    if (overlap > bestArea) {
      bestArea = overlap;
      hostArea = disp;
    }
  }

  const recovered = bestArea < Math.min(4800, baseW * baseH * 0.15);
  if (recovered) {
    return placeOnArea(preferredArea, true);
  }

  const width = Math.min(baseW, Math.max(MIN_MINI_WIDTH, hostArea.width - 16));
  const height = Math.min(baseH, Math.max(MIN_MINI_HEIGHT, hostArea.height - 16));
  const clampedX = Math.max(hostArea.x + 8, Math.min(hostArea.x + hostArea.width - width - 8, candidate.x));
  const clampedY = Math.max(hostArea.y + 8, Math.min(hostArea.y + hostArea.height - height - 8, candidate.y));
  return {
    x: Math.round(clampedX),
    y: Math.round(clampedY),
    width,
    height,
    displayId: hostArea.id,
    recovered: false
  };
}

const DEFAULT_PANE_PROPORTIONS = {
  mediaRatio: 0.54,
  visHeightPx: 74,
  queueHeightPx: 104,
  overlayPct: 46
};

function normalizePaneProportions(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mediaRatio = Number.isFinite(Number(src.mediaRatio)) ? Math.max(0.25, Math.min(0.78, Number(src.mediaRatio))) : DEFAULT_PANE_PROPORTIONS.mediaRatio;
  const visHeightPx = Number.isFinite(Number(src.visHeightPx)) ? Math.max(44, Math.min(180, Math.round(Number(src.visHeightPx)))) : DEFAULT_PANE_PROPORTIONS.visHeightPx;
  const queueHeightPx = Number.isFinite(Number(src.queueHeightPx)) ? Math.max(64, Math.min(220, Math.round(Number(src.queueHeightPx)))) : DEFAULT_PANE_PROPORTIONS.queueHeightPx;
  const overlayPct = Number.isFinite(Number(src.overlayPct)) ? Math.max(22, Math.min(65, Math.round(Number(src.overlayPct)))) : DEFAULT_PANE_PROPORTIONS.overlayPct;
  return { mediaRatio, visHeightPx, queueHeightPx, overlayPct };
}

class RetuneMiniPlayerManager {
  constructor(deps = {}) {
    this.repoRoot = deps.repoRoot;
    this.getWindowManager = deps.getWindowManager || (() => null);
    this.win = null;
    this.mode = 'compact';
    this.modules = { ...MINI_PLAYER_PRESETS.compact.modules };
    this.lyricsPlacement = 'below';
    this.alwaysOnTop = true;
    this.aspectLock = false;
    this.customSized = false;
    this.videoBadgeMode = 'hover';
    this.smartMode = false;
    this._manualOverrideTrackKey = '';
    this.paneProportions = { ...DEFAULT_PANE_PROPORTIONS };
    this.boundsSchemaVersion = 2;
    this.boundsSource = 'auto';
    this.savedBounds = null;
    this.sourceTabId = null;
    this._programmaticBoundsChange = false;
    this._boundsSaveTimer = null;
    this._videoBridgeActiveTabId = null;

    this.videoStatus = {
      state: 'idle',
      hasVideo: false,
      width: 0,
      height: 0,
      transport: '',
      reason: ''
    };

    this.playback = {
      title: 'No Track Playing',
      artist: 'Retune Audio',
      album: '',
      artworkUrl: '',
      status: 'paused',
      positionMs: 0,
      durationMs: 0,
      volume: 100,
      lyricsSynced: false,
      lyricsTrackKey: '',
      lyricsLines: [],
      plainLyricsText: '',
      queueItems: [],
      updatedAt: Date.now()
    };

    this._hydrated = false;
  }

  static get MODE_DIMENSIONS() {
    return MINI_PLAYER_PRESETS;
  }

  _hydrateFromPrefs() {
    if (this._hydrated) return;
    this._hydrated = true;
    const wm = this.getWindowManager();
    const mp = wm?.workspaceStore?.getSnapshot()?.prefs?.miniPlayer;
    if (!mp || typeof mp !== 'object') return;
    if (mp.preset && MINI_PLAYER_PRESETS[mp.preset]) {
      this.mode = mp.preset;
    }
    this.modules = normalizeModules(mp.modules || MINI_PLAYER_PRESETS[this.mode]?.modules);
    if (['below', 'side', 'overlay'].includes(mp.lyricsPlacement)) {
      this.lyricsPlacement = mp.lyricsPlacement;
    }
    if (typeof mp.alwaysOnTop === 'boolean') this.alwaysOnTop = mp.alwaysOnTop;
    if (typeof mp.aspectLock === 'boolean') this.aspectLock = mp.aspectLock;
    if (typeof mp.customSized === 'boolean') this.customSized = mp.customSized;
    if (['hover', 'always', 'off'].includes(mp.videoBadgeMode)) this.videoBadgeMode = mp.videoBadgeMode;
    if (typeof mp.smartMode === 'boolean') this.smartMode = mp.smartMode;
    this.paneProportions = normalizePaneProportions(mp.paneProportions);
    this.boundsSchemaVersion = Number(mp.boundsSchemaVersion) || 1;
    this.boundsSource = mp.boundsSource === 'user' ? 'user' : 'auto';
    if (mp.bounds && typeof mp.bounds === 'object') {
      this.savedBounds = { ...mp.bounds };
    }
  }

  _persistPrefs() {
    const wm = this.getWindowManager();
    wm?.workspaceStore?.updatePrefs?.({
      miniPlayer: {
        preset: this.mode,
        modules: { ...this.modules },
        lyricsPlacement: this.lyricsPlacement,
        alwaysOnTop: this.alwaysOnTop,
        aspectLock: this.aspectLock,
        customSized: this.customSized,
        videoBadgeMode: this.videoBadgeMode,
        smartMode: Boolean(this.smartMode),
        paneProportions: { ...this.paneProportions },
        boundsSchemaVersion: 2,
        boundsSource: this.boundsSource,
        bounds: this.savedBounds ? { ...this.savedBounds } : null
      }
    });
  }

  _getInitiatingDisplay() {
    const wm = this.getWindowManager();
    const shellWin = wm?.shellWindow;
    try {
      if (shellWin && !shellWin.isDestroyed()) {
        return screen.getDisplayMatching(shellWin.getBounds());
      }
    } catch {}
    try {
      return screen.getPrimaryDisplay();
    } catch {
      return null;
    }
  }

  isOpen() {
    return Boolean(this.win && !this.win.isDestroyed());
  }

  isVisible() {
    return Boolean(this.win && !this.win.isDestroyed() && this.win.isVisible() && !this.win.isMinimized());
  }

  _resolveTargetEntry() {
    const wm = this.getWindowManager();
    if (!wm) return null;
    if (this.sourceTabId && wm.tabViews?.has(this.sourceTabId)) {
      const entry = wm.tabViews.get(this.sourceTabId);
      if (entry?.view && !entry.view.webContents.isDestroyed()) {
        return { tabId: this.sourceTabId, entry };
      }
    }
    const ws = wm.workspaceStore?.getActiveWorkspace();
    if (ws?.activeTabId && wm.tabViews?.has(ws.activeTabId)) {
      const entry = wm.tabViews.get(ws.activeTabId);
      if (entry?.view && !entry.view.webContents.isDestroyed()) {
        return { tabId: ws.activeTabId, entry };
      }
    }
    for (const [tabId, entry] of wm.tabViews || []) {
      if (entry?.view && !entry.view.webContents.isDestroyed()) {
        return { tabId, entry };
      }
    }
    return null;
  }

  _buildAudioBadgeState() {
    const wm = this.getWindowManager();
    const resolved = this._resolveTargetEntry();
    const app = resolved?.entry ? wm?.appRegistry?.getApp(resolved.entry.appId) : null;
    const profile = app ? wm?.profileManager?.getActiveProfileForApp(app) : null;
    const audio = profile?.portable?.audioPreset || {};
    const fid = audio.fidelity || {};
    let spatialLabel = '';
    if (fid.mode === 'spatial' || (fid.mode === 'custom' && fid.spatialEnabled)) {
      spatialLabel = `Spatial 2.0 · ${fid.spatialPresetId || 'cinema'}`;
    } else if (fid.mode && fid.mode !== 'disabled') {
      spatialLabel = `Fidelity · ${fid.mode}`;
    }
    return {
      sourceAppName: app?.name || 'Retune',
      spatialLabel,
      presetId: audio.presetId || 'clean'
    };
  }

  getState() {
    this._hydrateFromPrefs();
    const wm = this.getWindowManager();
    const prefs = wm?.workspaceStore?.getSnapshot()?.prefs || {};
    const currentBounds =
      this.win && !this.win.isDestroyed()
        ? this.win.getBounds()
        : this.savedBounds || null;
    let displayId = null;
    let onDifferentDisplay = false;
    try {
      if (currentBounds && typeof screen?.getDisplayMatching === 'function') {
        const miniDisp = screen.getDisplayMatching(currentBounds);
        displayId = miniDisp?.id ?? null;
        const initDisp = this._getInitiatingDisplay();
        if (initDisp && miniDisp && initDisp.id !== miniDisp.id) {
          onDifferentDisplay = true;
        }
      }
    } catch {}
    const resolved = this._resolveTargetEntry();
    const targetApp = resolved?.entry ? wm?.appRegistry?.getApp?.(resolved.entry.appId) : null;
    const targetProfile = targetApp ? wm?.profileManager?.getActiveProfileForApp?.(targetApp) : null;
    const rawEnv = targetProfile?.portable?.environment || null;
    const miniEnv =
      !prefs.safeMode && rawEnv?.enabled && rawEnv?.presetId !== 'pure-oled' && rawEnv?.regions?.miniPlayer
        ? {
            enabled: true,
            presetId: rawEnv.presetId,
            background: rawEnv.background
          }
        : { enabled: false, presetId: 'pure-oled' };

    const resolvedTheme = targetProfile?.portable
      ? resolveTheme(targetProfile.portable.themeId || 'champagne', targetProfile.portable.themeTokens || {})
      : null;
    const targetVolumeControl = targetProfile?.portable?.studioLayout?.volumeControl || null;

    return {
      open: this.isOpen(),
      visible: this.isVisible(),
      minimized: Boolean(this.win && !this.win.isDestroyed() && this.win.isMinimized()),
      displayId,
      onDifferentDisplay,
      mode: this.mode,
      preset: this.mode,
      modules: { ...this.modules },
      lyricsPlacement: this.lyricsPlacement,
      alwaysOnTop: this.alwaysOnTop,
      aspectLock: this.aspectLock,
      customSized: this.customSized,
      videoBadgeMode: this.videoBadgeMode,
      smartMode: Boolean(this.smartMode),
      miniPlayerCompatibility: prefs.miniPlayerCompatibility || 'none',
      paneProportions: { ...this.paneProportions },
      bounds: currentBounds ? { ...currentBounds } : null,
      sourceTabId: this.sourceTabId,
      shellTheme: prefs.shellTheme || 'champagne',
      themeId: resolvedTheme?.id || targetProfile?.portable?.themeId || 'champagne',
      themeTokens: resolvedTheme?.tokens || null,
      volumeControl: targetVolumeControl,
      visualQuality: prefs.visualQuality || 'pizzazz',
      typographyPreset: prefs.typographyPreset || 'retune-signature',
      environment: miniEnv,
      videoStatus: { ...this.videoStatus },
      playback: { ...this.playback },
      ...this._buildAudioBadgeState()
    };
  }

  _applyAspectRatio() {
    if (!this.win || this.win.isDestroyed()) return;
    try {
      const onlyVideo = Boolean(this.modules.video && !this.modules.lyrics && !this.modules.visualizer && !this.modules.queue);
      if (this.aspectLock && this.modules.video && onlyVideo) {
        const vw = Number(this.videoStatus.width) || 16;
        const vh = Number(this.videoStatus.height) || 9;
        this.win.setAspectRatio(vw / Math.max(1, vh), { width: 0, height: 108 });
      } else {
        this.win.setAspectRatio(0);
      }
    } catch {
      // ignore unsupported platform ratio lock
    }
  }

  _syncVideoBridge() {
    const wm = this.getWindowManager();
    const shouldStream = Boolean(this.win && !this.win.isDestroyed() && this.modules.video);
    const resolved = this._resolveTargetEntry();
    const targetTabId = resolved?.tabId || null;

    if (!shouldStream || !targetTabId) {
      if (this._videoBridgeActiveTabId) {
        wm?.sendCommandToTab?.(this._videoBridgeActiveTabId, 'mini-video-stop', {});
        this._videoBridgeActiveTabId = null;
      }
      this._videoBridgeSessionId = '';
      if (!shouldStream) {
        this.videoStatus = { state: 'idle', hasVideo: false, width: 0, height: 0, transport: '', reason: '' };
      }
      return;
    }

    if (this._videoBridgeActiveTabId === targetTabId && ['streaming', 'ready'].includes(this.videoStatus.state)) {
      return;
    }
    if (this._videoBridgeActiveTabId && this._videoBridgeActiveTabId !== targetTabId) {
      wm?.sendCommandToTab?.(this._videoBridgeActiveTabId, 'mini-video-stop', {});
    }
    this._videoBridgeActiveTabId = targetTabId;
    this._videoBridgeSessionId = `mini-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    wm?.sendCommandToTab?.(targetTabId, 'mini-video-start', { sessionId: this._videoBridgeSessionId });
  }

  relaySignalFromGuest(tabId, signal) {
    if (!signal || typeof signal !== 'object') return false;
    if (!this._videoBridgeActiveTabId || tabId !== this._videoBridgeActiveTabId) {
      return false;
    }
    if (this._videoBridgeSessionId && signal.sessionId && signal.sessionId !== this._videoBridgeSessionId) {
      return false;
    }
    if (!this.win || this.win.isDestroyed() || this.win.webContents.isDestroyed() || !this.modules.video) {
      return false;
    }
    this.win.webContents.send('retune-mini:video-signal', signal);
    return true;
  }

  relaySignalFromMini(signal) {
    if (!signal || typeof signal !== 'object') return false;
    const resolved = this._resolveTargetEntry();
    const wm = this.getWindowManager();
    if (!resolved?.tabId || !wm) return false;
    if (this._videoBridgeSessionId && signal.sessionId && signal.sessionId !== this._videoBridgeSessionId) {
      return false;
    }
    return wm.sendCommandToTab(resolved.tabId, 'mini-video-signal', signal);
  }

  updateVideoStatus(tabId, status) {
    if (!status || typeof status !== 'object') return;
    if (this._videoBridgeActiveTabId && tabId !== this._videoBridgeActiveTabId) {
      return;
    }
    const isFailClosedDrm = status.state === 'drm-protected';
    if (!isFailClosedDrm && this._videoBridgeSessionId && status.sessionId && status.sessionId !== this._videoBridgeSessionId) {
      return;
    }
    this.videoStatus = {
      state: String(status.state || 'idle'),
      hasVideo: Boolean(status.hasVideo),
      drmProtected: Boolean(status.drmProtected),
      width: Number(status.width) || 0,
      height: Number(status.height) || 0,
      paused: Boolean(status.paused),
      transport: String(status.transport || ''),
      reason: String(status.reason || '')
    };
    this._applyAspectRatio();
    this.pushState();
  }

  _scheduleSaveBounds() {
    if (this._boundsSaveTimer) clearTimeout(this._boundsSaveTimer);
    this._boundsSaveTimer = setTimeout(() => {
      this._boundsSaveTimer = null;
      if (!this.win || this.win.isDestroyed()) return;
      this.savedBounds = this.win.getBounds();
      this._persistPrefs();
    }, 220);
  }

  _setBoundsProgrammatic(bounds) {
    if (!this.win || this.win.isDestroyed()) return;
    this._programmaticBoundsChange = true;
    this.win.setBounds(bounds, false);
    this.savedBounds = this.win.getBounds();
    setTimeout(() => {
      this._programmaticBoundsChange = false;
    }, 80);
  }

  _createWindow() {
    this._hydrateFromPrefs();
    if (this.win && !this.win.isDestroyed()) return this.win;
    const presetDims = MINI_PLAYER_PRESETS[this.mode] || MINI_PLAYER_PRESETS.compact;
    const displays = screen.getAllDisplays();
    const primaryDisplay = screen.getPrimaryDisplay();
    const initiatingDisplay = this._getInitiatingDisplay();
    const bounds = sanitizeMiniPlayerBounds(this.savedBounds, displays, presetDims, {
      primaryDisplay,
      initiatingDisplay,
      boundsSchemaVersion: this.boundsSchemaVersion,
      boundsSource: this.boundsSource
    });
    const { minWidth, minHeight } = computeMinDimensionsForModules(this.modules, this.lyricsPlacement);
    const initialW = Math.max(minWidth, bounds.width);
    const initialH = Math.max(minHeight, bounds.height);

    this.win = new BrowserWindow({
      width: initialW,
      height: initialH,
      minWidth: MIN_MINI_WIDTH,
      minHeight: MIN_MINI_HEIGHT,
      x: bounds.x,
      y: bounds.y,
      frame: false,
      resizable: true,
      maximizable: true,
      minimizable: true,
      fullscreenable: false,
      alwaysOnTop: this.alwaysOnTop,
      skipTaskbar: false,
      backgroundColor: '#04060a',
      title: 'Retune Mini Player',
      icon: this.repoRoot ? path.join(this.repoRoot, 'icons', 'retune.ico') : undefined,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'mini-player-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    });

    this.win.loadFile(path.join(__dirname, 'mini-player.html'));
    this.win.once('ready-to-show', () => {
      if (!this.win || this.win.isDestroyed()) return;
      if (process.env.YTM_HEADLESS_SILENT !== '1') {
        this.win.show();
      }
      this._applyAspectRatio();
      this._syncVideoBridge();
      this.pushState();
      this.getWindowManager()?.broadcastState?.();
    });
    this.win.webContents.on('did-fail-load', () => {
      this.getWindowManager()?.broadcastState?.();
    });

    this.win.on('show', () => this.getWindowManager()?.broadcastState?.());
    this.win.on('hide', () => this.getWindowManager()?.broadcastState?.());
    this.win.on('minimize', () => this.getWindowManager()?.broadcastState?.());
    this.win.on('restore', () => this.getWindowManager()?.broadcastState?.());

    this.win.on('resize', () => {
      if (!this._programmaticBoundsChange) {
        this.customSized = true;
        this.boundsSource = 'user';
        this.boundsSchemaVersion = 2;
      }
      this._scheduleSaveBounds();
    });
    this.win.on('move', () => {
      if (!this._programmaticBoundsChange) {
        this.boundsSource = 'user';
        this.boundsSchemaVersion = 2;
      }
      this._scheduleSaveBounds();
    });
    this.win.on('closed', () => {
      if (this._boundsSaveTimer) {
        clearTimeout(this._boundsSaveTimer);
        this._boundsSaveTimer = null;
      }
      const wm = this.getWindowManager();
      if (this._videoBridgeActiveTabId) {
        wm?.sendCommandToTab?.(this._videoBridgeActiveTabId, 'mini-video-stop', {});
        this._videoBridgeActiveTabId = null;
      }
      this._videoBridgeSessionId = '';
      this.videoStatus = { state: 'idle', hasVideo: false, width: 0, height: 0, transport: '', reason: '' };
      this.win = null;
      wm?.broadcastState?.();
    });

    return this.win;
  }

  bringToCurrentDisplay() {
    this._hydrateFromPrefs();
    const displays = screen.getAllDisplays();
    const primaryDisplay = screen.getPrimaryDisplay();
    const initiatingDisplay = this._getInitiatingDisplay();
    const presetDims = MINI_PLAYER_PRESETS[this.mode] || MINI_PLAYER_PRESETS.compact;
    const target = sanitizeMiniPlayerBounds(
      this.win && !this.win.isDestroyed() ? this.win.getBounds() : this.savedBounds,
      displays,
      presetDims,
      {
        primaryDisplay,
        initiatingDisplay,
        forcePreferredDisplay: true
      }
    );
    this.boundsSource = 'auto';
    this.boundsSchemaVersion = 2;
    this.savedBounds = { x: target.x, y: target.y, width: target.width, height: target.height };
    if (this.win && !this.win.isDestroyed()) {
      if (this.win.isMinimized()) this.win.restore();
      this._setBoundsProgrammatic({ x: target.x, y: target.y, width: target.width, height: target.height });
      if (process.env.YTM_HEADLESS_SILENT !== '1') {
        this.win.show();
        this.win.focus();
      }
    }
    this._persistPrefs();
    this.pushState();
    this.getWindowManager()?.broadcastState?.();
    return this.getState();
  }

  setVideoBadgeMode(mode) {
    this._hydrateFromPrefs();
    if (!['hover', 'always', 'off'].includes(mode)) return this.getState();
    this.videoBadgeMode = mode;
    this._persistPrefs();
    this.pushState();
    this.getWindowManager()?.broadcastState?.();
    return this.getState();
  }

  setPaneProportions(patch = {}) {
    this._hydrateFromPrefs();
    this.paneProportions = normalizePaneProportions({ ...this.paneProportions, ...(patch || {}) });
    this._persistPrefs();
    this.pushState();
    return this.getState();
  }

  open(opts = {}) {
    this._hydrateFromPrefs();
    if (opts.tabId) this.sourceTabId = opts.tabId;
    if (opts.mode && MINI_PLAYER_PRESETS[opts.mode]) {
      this.setPreset(opts.mode, { forceResize: Boolean(opts.forceResize), skipOpenShow: true });
    }
    try {
      const created = !this.win || this.win.isDestroyed();
      const win = this._createWindow();
      if (!created && !win.isDestroyed()) {
        const sanitized = sanitizeMiniPlayerBounds(
          this.savedBounds || win.getBounds(),
          screen.getAllDisplays(),
          MINI_PLAYER_PRESETS[this.mode] || MINI_PLAYER_PRESETS.compact,
          {
            primaryDisplay: screen.getPrimaryDisplay(),
            initiatingDisplay: this._getInitiatingDisplay(),
            boundsSchemaVersion: this.boundsSchemaVersion,
            boundsSource: this.boundsSource
          }
        );
        this._setBoundsProgrammatic({
          x: sanitized.x,
          y: sanitized.y,
          width: sanitized.width,
          height: sanitized.height
        });
        if (win.isMinimized()) win.restore();
        if (process.env.YTM_HEADLESS_SILENT !== '1') {
          win.show();
          win.focus();
        }
        this._syncVideoBridge();
      }
      this.pushState();
      this.getWindowManager()?.broadcastState?.();
      return this.getState();
    } catch (err) {
      this.win = null;
      this.getWindowManager()?.broadcastState?.();
      return { open: false, visible: false, error: err?.message || 'Failed to open Mini Player' };
    }
  }

  close() {
    if (this.win && !this.win.isDestroyed()) {
      this.savedBounds = this.win.getBounds();
      this._persistPrefs();
      this.win.close();
    }
    this.win = null;
    this.getWindowManager()?.broadcastState?.();
    return { open: false, visible: false, mode: this.mode };
  }

  toggle(opts = {}) {
    if (this.win && !this.win.isDestroyed()) {
      if (this.win.isMinimized() || !this.win.isVisible()) {
        return this.open(opts);
      }
      return this.close();
    }
    return this.open(opts);
  }

  setSmartMode(flag) {
    this._hydrateFromPrefs();
    this.smartMode = Boolean(flag);
    this._manualOverrideTrackKey = '';
    if (this.smartMode) {
      this._applySmartComposition();
    }
    this._persistPrefs();
    this.pushState();
    this.getWindowManager()?.broadcastState?.();
    return this.getState();
  }

  _applySmartComposition() {
    if (!this.smartMode) return false;
    const tk = this.playback?.lyricsTrackKey || '';
    if (this._manualOverrideTrackKey && tk && this._manualOverrideTrackKey === tk) return false;
    const hasLiveVideo = Boolean(this.videoStatus?.hasVideo && !this.videoStatus?.drmProtected && Number(this.videoStatus?.width || 0) > 0);
    const hasSyncedLyrics = Boolean(this.playback?.lyricsSynced && Array.isArray(this.playback?.lyricsLines) && this.playback.lyricsLines.length > 0);
    let nextMods = { ...this.modules };
    if (hasLiveVideo) {
      nextMods = { ...nextMods, video: true, artwork: false };
    } else if (hasSyncedLyrics) {
      nextMods = { ...nextMods, video: false, artwork: true, lyrics: true };
    } else {
      nextMods = { ...nextMods, video: false, artwork: true, lyrics: false };
    }
    const changed = ['video', 'artwork', 'lyrics'].some((k) => Boolean(this.modules[k]) !== Boolean(nextMods[k]));
    if (!changed) return false;
    this.modules = normalizeModules(nextMods);
    this.mode = inferPresetFromModules(this.modules);
    return true;
  }

  setPreset(presetId, { forceResize = false, skipOpenShow = false } = {}) {
    this._hydrateFromPrefs();
    if (!MINI_PLAYER_PRESETS[presetId]) return this.getState();
    this._manualOverrideTrackKey = this.playback?.lyricsTrackKey || '';
    this.mode = presetId;
    this.modules = normalizeModules(MINI_PLAYER_PRESETS[presetId].modules);
    if (!forceResize && !this.customSized) {
      forceResize = true;
    }
    if (this.win && !this.win.isDestroyed()) {
      const presetDims = MINI_PLAYER_PRESETS[presetId];
      const { minWidth, minHeight } = computeMinDimensionsForModules(this.modules, this.lyricsPlacement);
      const cur = this.win.getBounds();
      const targetW = forceResize ? presetDims.width : Math.max(cur.width, minWidth);
      const targetH = forceResize ? presetDims.height : Math.max(cur.height, minHeight);
      if (targetW !== cur.width || targetH !== cur.height) {
        const nextX = cur.x + (cur.width - targetW);
        const nextY = cur.y + (cur.height - targetH);
        const disp = screen.getDisplayMatching(cur).workArea;
        const clampedX = Math.max(disp.x + 8, Math.min(disp.x + disp.width - targetW - 8, nextX));
        const clampedY = Math.max(disp.y + 8, Math.min(disp.y + disp.height - targetH - 8, nextY));
        this._setBoundsProgrammatic({ x: clampedX, y: clampedY, width: targetW, height: targetH });
      }
      this._applyAspectRatio();
      if (!skipOpenShow) this._syncVideoBridge();
    }
    this._persistPrefs();
    this.pushState();
    this.getWindowManager()?.broadcastState?.();
    return this.getState();
  }

  // Preserved alias for shell/preload compatibility
  setMode(mode, opts = {}) {
    return this.setPreset(mode, opts);
  }

  setModules(patch = {}) {
    this._hydrateFromPrefs();
    this._manualOverrideTrackKey = this.playback?.lyricsTrackKey || '';
    this.modules = normalizeModules({ ...this.modules, ...(patch || {}) });
    this.mode = inferPresetFromModules(this.modules);

    if (this.win && !this.win.isDestroyed()) {
      const cur = this.win.getBounds();
      const { minWidth, minHeight } = computeMinDimensionsForModules(this.modules, this.lyricsPlacement);
      const targetW = this.customSized ? Math.max(cur.width, minWidth) : Math.max(cur.width, minWidth);
      const targetH = this.customSized ? Math.max(cur.height, minHeight) : Math.max(cur.height, minHeight);
      if (targetW !== cur.width || targetH !== cur.height) {
        const disp = screen.getDisplayMatching(cur).workArea;
        const clampedX = Math.max(disp.x + 8, Math.min(disp.x + disp.width - targetW - 8, cur.x + (cur.width - targetW)));
        const clampedY = Math.max(disp.y + 8, Math.min(disp.y + disp.height - targetH - 8, cur.y + (cur.height - targetH)));
        this._setBoundsProgrammatic({ x: clampedX, y: clampedY, width: targetW, height: targetH });
      }
      this._applyAspectRatio();
      this._syncVideoBridge();
    }

    this._persistPrefs();
    this.pushState();
    this.getWindowManager()?.broadcastState?.();
    return this.getState();
  }

  setLyricsPlacement(placement) {
    this._hydrateFromPrefs();
    if (!['below', 'side', 'overlay'].includes(placement)) return this.getState();
    this.lyricsPlacement = placement;
    if (this.win && !this.win.isDestroyed() && placement === 'side' && this.modules.lyrics) {
      const cur = this.win.getBounds();
      const { minWidth, minHeight } = computeMinDimensionsForModules(this.modules, this.lyricsPlacement);
      if (cur.width < minWidth || cur.height < minHeight) {
        this._setBoundsProgrammatic({
          x: cur.x,
          y: cur.y,
          width: Math.max(cur.width, minWidth),
          height: Math.max(cur.height, minHeight)
        });
      }
    }
    this._persistPrefs();
    this.pushState();
    return this.getState();
  }

  setAspectLock(flag) {
    this._hydrateFromPrefs();
    this.aspectLock = Boolean(flag);
    this._applyAspectRatio();
    this._persistPrefs();
    this.pushState();
    return this.getState();
  }

  fitPresetSize() {
    this._hydrateFromPrefs();
    this.customSized = false;
    const presetDims = MINI_PLAYER_PRESETS[this.mode] || computeMinDimensionsForModules(this.modules, this.lyricsPlacement);
    const targetW = Math.max(MIN_MINI_WIDTH, presetDims.width || presetDims.minWidth || 440);
    const targetH = Math.max(MIN_MINI_HEIGHT, presetDims.height || presetDims.minHeight || 320);
    if (this.win && !this.win.isDestroyed()) {
      const cur = this.win.getBounds();
      const disp = screen.getDisplayMatching(cur).workArea;
      const clampedX = Math.max(disp.x + 8, Math.min(disp.x + disp.width - targetW - 8, cur.x + (cur.width - targetW)));
      const clampedY = Math.max(disp.y + 8, Math.min(disp.y + disp.height - targetH - 8, cur.y + (cur.height - targetH)));
      this._setBoundsProgrammatic({ x: clampedX, y: clampedY, width: targetW, height: targetH });
    }
    this._persistPrefs();
    this.pushState();
    return this.getState();
  }

  setAlwaysOnTop(flag) {
    this._hydrateFromPrefs();
    this.alwaysOnTop = Boolean(flag);
    if (this.win && !this.win.isDestroyed()) {
      this.win.setAlwaysOnTop(this.alwaysOnTop, 'floating');
    }
    this._persistPrefs();
    this.pushState();
    return this.getState();
  }

  updatePlayback(tabId, _app, snapshot) {
    if (!snapshot || !snapshot.title) {
      if (this.sourceTabId === tabId) {
        this.playback = {
          ...this.playback,
          status: 'paused',
          updatedAt: Date.now()
        };
        this.pushState();
      }
      return;
    }
    const prevTab = this.sourceTabId;
    this.sourceTabId = tabId || this.sourceTabId;
    const trackKey = String(snapshot.lyricsTrackKey || `${snapshot.trackId || ''}|${snapshot.title || ''}|${snapshot.artist || ''}`);
    const sameTrack = trackKey === this.playback.lyricsTrackKey || this.playback.title === snapshot.title;
    const hasIncomingLyrics = Array.isArray(snapshot.lyricsLines) && snapshot.lyricsLines.length > 0;
    const nextLyricsLines = hasIncomingLyrics
      ? snapshot.lyricsLines.slice(0, 600)
      : (sameTrack ? this.playback.lyricsLines : []);
    const hasIncomingPlain = typeof snapshot.plainLyricsText === 'string' && snapshot.plainLyricsText.trim().length > 0;
    const nextPlain = hasIncomingPlain
      ? snapshot.plainLyricsText
      : (sameTrack ? this.playback.plainLyricsText : '');
    const nextSynced = hasIncomingLyrics
      ? Boolean(snapshot.lyricsSynced ?? nextLyricsLines.some((l) => Number.isFinite(l?.time)))
      : (sameTrack && Array.isArray(this.playback.lyricsLines) && this.playback.lyricsLines.length > 0)
        ? Boolean(this.playback.lyricsSynced)
        : Boolean(snapshot.lyricsSynced);
    this.playback = {
      title: String(snapshot.title || 'No Track Playing'),
      artist: String(snapshot.artist || ''),
      album: String(snapshot.album || ''),
      artworkUrl: String(snapshot.artworkUrl || snapshot.artwork || ''),
      status: snapshot.status === 'playing' ? 'playing' : 'paused',
      positionMs: Number(snapshot.positionMs) || 0,
      durationMs: Number(snapshot.durationMs) || 0,
      volume: Number.isFinite(Number(snapshot.volume)) ? Math.max(0, Math.min(100, Number(snapshot.volume))) : this.playback.volume,
      muted: typeof snapshot.muted === 'boolean' ? snapshot.muted : Boolean(this.playback.muted),
      lyricsSynced: nextSynced,
      lyricsTrackKey: trackKey,
      lyricsLines: nextLyricsLines,
      plainLyricsText: nextPlain,
      lyricsSourceLabel: String(snapshot.lyricsSourceLabel || (sameTrack ? (this.playback.lyricsSourceLabel || '') : '')),
      lyricsSyncType: String(snapshot.lyricsSyncType || (sameTrack ? (this.playback.lyricsSyncType || '') : '')),
      lyricsProvenance: String(snapshot.lyricsProvenance || (sameTrack ? (this.playback.lyricsProvenance || '') : '')),
      lyricsOffsetMs: Number.isFinite(Number(snapshot.lyricsOffsetMs))
        ? Math.max(-5000, Math.min(5000, Math.round(Number(snapshot.lyricsOffsetMs))))
        : (sameTrack ? (Number(this.playback.lyricsOffsetMs) || 0) : 0),
      pipelineLatencyMs: Number.isFinite(Number(snapshot.pipelineLatencyMs))
        ? Math.max(0, Math.round(Number(snapshot.pipelineLatencyMs)))
        : (sameTrack ? (Number(this.playback.pipelineLatencyMs) || 0) : 0),
      queueStatus: snapshot.queueStatus || (Array.isArray(snapshot.queueItems) && snapshot.queueItems.length > 0 ? 'ready' : 'unavailable'),
      queueHash: snapshot.queueHash || '',
      activeQueueIndex: Number.isFinite(Number(snapshot.activeQueueIndex)) ? Number(snapshot.activeQueueIndex) : -1,
      repeatMode: snapshot.repeatMode || 'off',
      shuffle: Boolean(snapshot.shuffle),
      queueItems: Array.isArray(snapshot.queueItems)
        ? snapshot.queueItems.slice(0, 40)
        : (sameTrack ? this.playback.queueItems : []),
      updatedAt: Date.now()
    };
    if (this.smartMode && !sameTrack) {
      this._manualOverrideTrackKey = '';
      this._applySmartComposition();
    } else if (this.smartMode && hasIncomingLyrics && nextSynced && !this.modules.lyrics) {
      this._applySmartComposition();
    }
    if (this.modules.video && (!sameTrack || prevTab !== this.sourceTabId) && this.win && !this.win.isDestroyed()) {
      this._syncVideoBridge();
    }
    this.pushState();
  }

  clearTab(tabId) {
    if (this.sourceTabId && tabId && this.sourceTabId === tabId) {
      if (this._videoBridgeActiveTabId === tabId) {
        this.getWindowManager()?.sendCommandToTab?.(tabId, 'mini-video-stop', {});
        this._videoBridgeActiveTabId = null;
      }
      this.playback = {
        ...this.playback,
        status: 'paused',
        updatedAt: Date.now()
      };
      this.pushState();
    }
  }

  pushState() {
    if (this.win && !this.win.isDestroyed() && !this.win.webContents.isDestroyed()) {
      this.win.webContents.send('retune-mini:state-changed', this.getState());
    }
  }

  async dispatchControl(action, payload = {}) {
    const target = this._resolveTargetEntry();
    if (!target || !target.entry?.view || target.entry.view.webContents.isDestroyed()) {
      return { ok: false, reason: 'no-active-media-tab' };
    }
    const wc = target.entry.view.webContents;
    const safeAction = String(action || '');
    const safeVal = Number(payload?.value);

    // Guard stale track-bound lyric seeks across rapid track changes
    if (safeAction === 'seek' && payload?.trackKey && this.playback.lyricsTrackKey && payload.trackKey !== this.playback.lyricsTrackKey) {
      return { ok: false, reason: 'stale-track-key' };
    }

    const script = `(async () => {
      try {
        const act = ${JSON.stringify(safeAction)};
        if (act === 'open-lyrics-source') {
          if (window.__retuneLyricsSourceBridge?.openSelector) {
            window.__retuneLyricsSourceBridge.openSelector(null, 'search');
            return { ok: true };
          }
          return { ok: false, reason: 'lyrics-source-unavailable' };
        }
        const val = ${Number.isFinite(safeVal) ? safeVal : 'null'};
        if (act === 'lyrics-offset-step' && Number.isFinite(val)) {
          const next = window.__retuneLyricsOffset?.stepOffset?.(val);
          return { ok: true, offsetMs: Number.isFinite(next) ? next : 0 };
        }
        if (act === 'lyrics-offset-set' && Number.isFinite(val)) {
          const next = window.__retuneLyricsOffset?.setOffset?.(val, { persist: true });
          return { ok: true, offsetMs: Number.isFinite(next) ? next : 0 };
        }
        const ms = window.__retuneMediaSession;
        if (ms && typeof ms.dispatchCommand === 'function') {
          if (act === 'play-pause') return await ms.dispatchCommand('playPause');
          if (act === 'next') return await ms.dispatchCommand('next');
          if (act === 'prev') return await ms.dispatchCommand('prev');
          if (act === 'seek' && Number.isFinite(val)) return await ms.dispatchCommand('seek', val);
          if (act === 'volume' && Number.isFinite(val)) return await ms.dispatchCommand('volume', val, { source: 'mini-player' });
          if (act === 'mute') return await ms.dispatchCommand('mute', typeof val === 'boolean' ? val : undefined, { source: 'mini-player' });
          if (act === 'repeat') return await ms.dispatchCommand('repeat');
          if (act === 'shuffle') return await ms.dispatchCommand('shuffle');
          if (act === 'play-queue-index' && Number.isFinite(val)) return await ms.dispatchCommand('queueSelect', val);
        }
        const media = document.querySelector('video, audio');
        if (act === 'play-pause') {
          const btn = document.querySelector('ytmusic-player-bar #play-pause-button, ytmusic-player-bar .play-pause-button');
          if (media) {
            const wasPaused = media.paused;
            if (btn?.click) { btn.click(); }
            if (media.paused === wasPaused) {
              if (wasPaused) { await media.play?.().catch(() => {}); }
              else { media.pause?.(); }
            }
            return { ok: true, status: media.paused ? 'paused' : 'playing', currentTime: media.currentTime };
          }
          if (btn?.click) { btn.click(); return { ok: true }; }
          return { ok: false };
        }
        if (act === 'next') {
          const btn = document.querySelector('ytmusic-player-bar .next-button');
          if (btn?.click) { btn.click(); return { ok: true }; }
          if (media && Number.isFinite(media.duration)) { media.currentTime = Math.min(media.duration, media.currentTime + 10); return { ok: true }; }
        }
        if (act === 'prev') {
          const btn = document.querySelector('ytmusic-player-bar .previous-button');
          if (btn?.click) { btn.click(); return { ok: true }; }
          if (media) { media.currentTime = Math.max(0, media.currentTime - 10); return { ok: true }; }
        }
        if (act === 'seek' && Number.isFinite(val)) {
          const dur = Number.isFinite(media?.duration) && media.duration > 0 ? media.duration : Infinity;
          const clamped = Math.max(0, Math.min(dur, val));
          let did = false;
          const mp = document.getElementById('movie_player');
          if (mp && typeof mp.seekTo === 'function') {
            try { mp.seekTo(clamped, true); did = true; } catch {}
          }
          if (media) {
            media.currentTime = clamped;
            did = true;
          }
          return did ? { ok: true, currentTime: media ? media.currentTime : clamped } : { ok: false };
        }
        if (act === 'volume' && Number.isFinite(val)) {
          const pct = Math.max(0, Math.min(100, Math.round(val * 100)));
          const mp = document.getElementById('movie_player');
          if (mp && typeof mp.setVolume === 'function') {
            mp.setVolume(pct);
            if (pct > 0 && mp.isMuted?.()) mp.unMute?.();
            return { ok: true, volume: pct };
          }
          if (media) {
            media.volume = pct / 100;
            return { ok: true, volume: Math.round(media.volume * 100) };
          }
        }
        if (act === 'play-queue-index' && Number.isFinite(val)) {
          const items = document.querySelectorAll('ytmusic-player-queue-item');
          const row = items[Math.max(0, Math.round(val))];
          if (row) {
            const playBtn = row.querySelector('#play-button, ytmusic-play-button-renderer, .play-button') || row;
            playBtn.click?.();
            return { ok: true };
          }
          return { ok: false };
        }
        if (act === 'native-pip') {
          const pipBtn = document.getElementById('ytm-cyber-pip-btn');
          if (pipBtn) {
            pipBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
            return { ok: true };
          }
          if (media?.requestPictureInPicture) {
            media.requestPictureInPicture().catch(() => {});
            return { ok: true };
          }
        }
        return { ok: false };
      } catch (e) {
        return { ok: false, error: e?.message || 'dispatch error' };
      }
    })()`;

    try {
      const result = await wc.executeJavaScript(script, true);
      if (safeAction === 'play-pause' && result?.status) {
        this.playback.status = result.status;
        if (Number.isFinite(result.currentTime)) {
          this.playback.positionMs = Math.round(result.currentTime * 1000);
        }
        this.playback.updatedAt = Date.now();
        this.pushState();
      } else if (safeAction === 'seek' && Number.isFinite(safeVal) && result?.ok) {
        const appliedSec = Number.isFinite(result.currentTime) ? result.currentTime : safeVal;
        this.playback.positionMs = Math.round(Math.max(0, appliedSec) * 1000);
        this.playback.updatedAt = Date.now();
        this.pushState();
      } else if (safeAction === 'volume' && Number.isFinite(result?.volume)) {
        this.playback.volume = result.volume;
        this.pushState();
      }
      return result || { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'failed' };
    }
  }

  returnToApp() {
    const wm = this.getWindowManager();
    if (!wm) return false;
    const resolved = this._resolveTargetEntry();
    if (wm.shellWindow && !wm.shellWindow.isDestroyed()) {
      if (wm.shellWindow.isMinimized()) wm.shellWindow.restore();
      wm.shellWindow.show();
      wm.shellWindow.focus();
    }
    wm.layoutMetrics.overlayOpen = false;
    if (resolved?.tabId) {
      wm.switchTab(resolved.tabId);
    } else {
      wm.relayoutViews();
      wm.broadcastState();
    }
    return true;
  }

  destroy() {
    if (this._boundsSaveTimer) {
      clearTimeout(this._boundsSaveTimer);
      this._boundsSaveTimer = null;
    }
    if (this.win && !this.win.isDestroyed()) {
      this.win.close();
    }
    this.win = null;
  }
}

module.exports = {
  RetuneMiniPlayerManager,
  MINI_PLAYER_MODES,
  MINI_PLAYER_PRESETS,
  MIN_MINI_WIDTH,
  MIN_MINI_HEIGHT,
  normalizeModules,
  DEFAULT_PANE_PROPORTIONS,
  normalizePaneProportions,
  inferPresetFromModules,
  computeMinDimensionsForModules,
  sanitizeMiniPlayerBounds
};
