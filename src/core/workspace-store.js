'use strict';

const path = require('path');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const PRESENTATION_MODES = ['workspace', 'standalone', 'immersive', 'auto-hide'];
const STARTUP_MODES = ['launcher', 'app', 'restore-workspace', 'workspace'];
const SHELL_THEMES = ['champagne', 'platinum', 'obsidian', 'ivory', 'crimson', 'amethyst', 'oled-cyan', 'oled-violet', 'oled-magenta', 'oled-mono', 'light'];
const SHELL_PALETTE_MODES = ['independent', 'follow-active-app', 'neutral-with-app-accent', 'explicit'];
const VISUAL_QUALITIES = ['minimal', 'balanced', 'pizzazz', 'custom'];
const TYPOGRAPHY_PRESETS = ['retune-signature', 'editorial', 'compact-mono', 'system-native'];
const PLAYBACK_BAR_STYLES = ['floating', 'docked', 'compact'];
const VISUALIZER_STYLES = ['bars', 'spectrum-wave', 'radial-halo', 'oscilloscope'];
const WINDOW_MATERIALS = ['opaque', 'mica', 'acrylic', 'tabbed'];
const TAB_STYLES = ['inverted', 'classic', 'floating', 'minimal', 'custom'];
const MINI_PLAYER_COMPAT_MODES = ['none', 'youtube-music', 'youtube', 'both'];

function isProviderMiniCompatEnabled(mode, appId) {
  if (mode === 'both') return appId === 'youtube-music' || appId === 'youtube';
  if (mode === 'youtube-music') return appId === 'youtube-music';
  if (mode === 'youtube') return appId === 'youtube';
  return false;
}

const DEFAULT_VISUAL_EFFECTS = {
  glow: true,
  transitions: true,
  pointerSheen: true,
  animatedEq: true,
  ambientBackdrop: false,
  microPress: true,
  audioReactive: true
};

const DEFAULT_CHROME = {
  density: 'compact', // 'minimal' | 'compact' | 'expanded'
  tabPosition: 'horizontal', // 'horizontal' | 'vertical' | 'compact' | 'hidden'
  tabStyle: 'inverted', // 'inverted' | 'classic' | 'floating' | 'minimal' | 'custom'
  tabHeightPx: 32,
  tabMinWidthPx: 112,
  tabMaxWidthPx: 224,
  tabRadiusPx: 10,
  tabGapPx: 2,
  showTabs: true,
  showNavButtons: true,
  showLauncherButton: true,
  showWorkspaceSelector: true,
  showStudioButton: true,
  showInspectorButton: true,
  showAudioPill: true,
  showExtensionActions: true,
  showSafeModeButton: false,
  autoHideTriggerHeight: 6
};

const DEFAULT_STARTUP = {
  mode: 'launcher', // 'launcher' | 'app' | 'restore-workspace' | 'workspace'
  targetAppId: 'youtube-music',
  targetWorkspaceId: 'main',
  presentationMode: 'workspace'
};

const DEFAULT_MINI_PLAYER_MODULES = {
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

const DEFAULT_MINI_PLAYER_PROPORTIONS = {
  mediaRatio: 0.54,
  visHeightPx: 74,
  queueHeightPx: 104,
  overlayPct: 46
};

const DEFAULT_MINI_PLAYER = {
  preset: 'compact',
  modules: { ...DEFAULT_MINI_PLAYER_MODULES },
  lyricsPlacement: 'below',
  alwaysOnTop: true,
  aspectLock: false,
  customSized: false,
  videoBadgeMode: 'hover', // 'hover' | 'always' | 'off'
  paneProportions: { ...DEFAULT_MINI_PLAYER_PROPORTIONS },
  boundsSchemaVersion: 2,
  boundsSource: 'auto', // 'auto' | 'user'
  bounds: null
};

const DEFAULT_PREFS = {
  startupMode: 'launcher', // legacy mirror synced with prefs.startup.mode
  defaultAppId: 'youtube-music', // legacy mirror synced with prefs.startup.targetAppId
  startup: { ...DEFAULT_STARTUP },
  presentationMode: 'workspace', // 'workspace' | 'standalone' | 'immersive' | 'auto-hide'
  tabPresentation: 'horizontal', // 'horizontal' | 'vertical' | 'compact' | 'hidden'
  shellTheme: 'champagne', // 'champagne' | 'platinum' | 'obsidian' | 'ivory' | 'crimson' | 'amethyst' | legacy
  shellPaletteMode: 'independent', // 'independent' | 'follow-active-app' | 'neutral-with-app-accent' | 'explicit'
  visualQuality: 'pizzazz', // 'minimal' | 'balanced' | 'pizzazz' | 'custom'
  visualEffects: { ...DEFAULT_VISUAL_EFFECTS },
  chrome: { ...DEFAULT_CHROME },
  typographyPreset: 'retune-signature', // 'retune-signature' | 'editorial' | 'compact-mono' | 'system-native'
  playbackBarStyle: 'floating', // 'floating' | 'docked' | 'compact'
  visualizerStyle: 'bars', // 'bars' | 'spectrum-wave' | 'radial-halo' | 'oscilloscope'
  windowMaterial: 'opaque', // 'opaque' | 'mica' | 'acrylic' | 'tabbed'
  atmosphere: {
    enabled: false,
    intensity: 0.72,
    saturation: 0.85,
    blur: 42,
    oledPreservation: true,
    audioReactive: true
  },
  idleSuspendMinutes: 0, // 0 = off; never suspends active media/pinned/split tabs
  hibernateInactiveWorkspaces: true,
  miniPlayerNotifications: true,
  miniPlayerCompatibility: 'none', // 'none' | 'youtube-music' | 'youtube' | 'both' (experimental; never overrides provider restrictions)
  firstRunCompleted: false,
  presentation: {
    deckArrangement: 'balanced',
    panelOpen: false,
    panelDock: 'right',
    panelWidth: 344,
    panelTab: 'now'
  },
  safeMode: false,
  miniPlayer: {
    ...DEFAULT_MINI_PLAYER,
    modules: { ...DEFAULT_MINI_PLAYER_MODULES },
    paneProportions: { ...DEFAULT_MINI_PLAYER_PROPORTIONS }
  }
};

function migratePrefs(rawPrefs = {}) {
  const saved = rawPrefs && typeof rawPrefs === 'object' ? rawPrefs : {};
  const savedFx = saved.visualEffects && typeof saved.visualEffects === 'object' ? saved.visualEffects : {};
  const migratedFx = {
    ...DEFAULT_VISUAL_EFFECTS,
    ...(typeof savedFx.ambientGlow === 'boolean' ? { glow: savedFx.ambientGlow } : {}),
    ...(typeof savedFx.tabTransitions === 'boolean' ? { transitions: savedFx.tabTransitions } : {}),
    ...(typeof savedFx.audioPulse === 'boolean' ? { animatedEq: savedFx.audioPulse } : {}),
    ...(typeof savedFx.motion === 'boolean' ? { microPress: savedFx.motion } : {})
  };
  for (const k of Object.keys(DEFAULT_VISUAL_EFFECTS)) {
    if (typeof savedFx[k] === 'boolean') migratedFx[k] = savedFx[k];
  }
  const merged = {
    ...DEFAULT_PREFS,
    ...saved,
    startup: { ...DEFAULT_STARTUP, ...(saved.startup || {}) },
    chrome: {
      ...DEFAULT_CHROME,
      ...(saved.chrome || {}),
      tabStyle: TAB_STYLES.includes(saved.chrome?.tabStyle) ? saved.chrome.tabStyle : DEFAULT_CHROME.tabStyle,
      tabHeightPx: Number.isFinite(Number(saved.chrome?.tabHeightPx)) ? Math.max(24, Math.min(40, Math.round(Number(saved.chrome.tabHeightPx)))) : DEFAULT_CHROME.tabHeightPx,
      tabMinWidthPx: Number.isFinite(Number(saved.chrome?.tabMinWidthPx)) ? Math.max(64, Math.min(180, Math.round(Number(saved.chrome.tabMinWidthPx)))) : DEFAULT_CHROME.tabMinWidthPx,
      tabMaxWidthPx: Number.isFinite(Number(saved.chrome?.tabMaxWidthPx)) ? Math.max(120, Math.min(360, Math.round(Number(saved.chrome.tabMaxWidthPx)))) : DEFAULT_CHROME.tabMaxWidthPx,
      tabRadiusPx: Number.isFinite(Number(saved.chrome?.tabRadiusPx)) ? Math.max(0, Math.min(18, Math.round(Number(saved.chrome.tabRadiusPx)))) : DEFAULT_CHROME.tabRadiusPx,
      tabGapPx: Number.isFinite(Number(saved.chrome?.tabGapPx)) ? Math.max(0, Math.min(12, Math.round(Number(saved.chrome.tabGapPx)))) : DEFAULT_CHROME.tabGapPx
    },
    atmosphere: { ...DEFAULT_PREFS.atmosphere, ...(saved.atmosphere || {}) },
    presentation: { ...DEFAULT_PREFS.presentation, ...(saved.presentation || {}) },
    visualEffects: migratedFx,
    miniPlayer: {
      ...DEFAULT_MINI_PLAYER,
      ...(saved.miniPlayer || {}),
      modules: { ...DEFAULT_MINI_PLAYER_MODULES, ...(saved.miniPlayer?.modules || {}) },
      paneProportions: { ...DEFAULT_MINI_PLAYER_PROPORTIONS, ...(saved.miniPlayer?.paneProportions || {}) },
      bounds: saved.miniPlayer?.bounds && typeof saved.miniPlayer.bounds === 'object' ? { ...saved.miniPlayer.bounds } : null
    }
  };

  // Migrate legacy GENESIS startup keys cleanly when structured startup wasn't explicitly written
  if (!saved.startup && saved.startupMode) {
    if (saved.startupMode === 'default-app') {
      merged.startup.mode = 'app';
      merged.startup.targetAppId = saved.defaultAppId || 'youtube-music';
    } else if (saved.startupMode === 'restore-workspace') {
      merged.startup.mode = 'restore-workspace';
    } else {
      merged.startup.mode = 'launcher';
    }
  }

  if (saved.shellTheme === 'dark' || !SHELL_THEMES.includes(merged.shellTheme)) {
    merged.shellTheme = 'champagne';
  }
  if (!saved.chromaticMigrated) {
    if (!saved.shellTheme || saved.shellTheme === 'oled-cyan' || saved.shellTheme === 'dark') {
      merged.shellTheme = 'champagne';
    }
    merged.chromaticMigrated = true;
  }
  if (!VISUAL_QUALITIES.includes(merged.visualQuality)) {
    merged.visualQuality = 'pizzazz';
  }
  if (!TYPOGRAPHY_PRESETS.includes(merged.typographyPreset)) {
    merged.typographyPreset = 'retune-signature';
  }
  if (!PLAYBACK_BAR_STYLES.includes(merged.playbackBarStyle)) {
    merged.playbackBarStyle = 'floating';
  }
  if (!VISUALIZER_STYLES.includes(merged.visualizerStyle)) {
    merged.visualizerStyle = 'bars';
  }
  if (!WINDOW_MATERIALS.includes(merged.windowMaterial)) {
    merged.windowMaterial = 'opaque';
  }
  if (!PRESENTATION_MODES.includes(merged.presentationMode)) {
    merged.presentationMode = 'workspace';
  }
  if (!PRESENTATION_MODES.includes(merged.startup.presentationMode)) {
    merged.startup.presentationMode = merged.presentationMode;
  }
  if (!STARTUP_MODES.includes(merged.startup.mode)) {
    merged.startup.mode = 'launcher';
  }
  if (!MINI_PLAYER_COMPAT_MODES.includes(merged.miniPlayerCompatibility)) {
    merged.miniPlayerCompatibility = 'none';
  }
  if (saved.tabPresentation && !saved.chrome?.tabPosition) {
    merged.chrome.tabPosition = saved.tabPresentation;
  }
  if (!saved.reconstructionOledMigrated) {
    merged.atmosphere.enabled = false;
    merged.visualEffects.ambientBackdrop = false;
    merged.reconstructionOledMigrated = true;
  }
  merged.tabPresentation = merged.chrome.tabPosition;
  merged.startupMode =
    merged.startup.mode === 'app' ? 'default-app' : merged.startup.mode;
  merged.defaultAppId = merged.startup.targetAppId || 'youtube-music';
  return merged;
}

function makeTabId() {
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function makeWorkspace(id, name) {
  return {
    id,
    name,
    tabs: [],
    activeTabId: null,
    splitView: {
      enabled: false,
      primaryTabId: null,
      secondaryTabId: null,
      ratio: 0.5
    },
    tabGroups: [],
    recentlyClosed: []
  };
}

class WorkspaceStore {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.filePath = path.join(userDataDir, 'retune-workspaces.json');
    this.state = this._load();
  }

  _load() {
    const saved = safeReadJson(this.filePath);
    if (saved && Array.isArray(saved.workspaces) && saved.workspaces.length > 0) {
      const migrated = migratePrefs(saved.prefs);
      // Existing/migrated profiles never get interrupted by first-run onboarding
      if (typeof saved.prefs?.firstRunCompleted !== 'boolean') {
        migrated.firstRunCompleted = true;
      }
      return {
        schema: 'retune.workspaces.v1',
        prefs: migrated,
        activeWorkspaceId: saved.activeWorkspaceId || saved.workspaces[0].id,
        workspaces: saved.workspaces
      };
    }
    const initial = {
      schema: 'retune.workspaces.v1',
      prefs: migratePrefs({ ...DEFAULT_PREFS, firstRunCompleted: false }),
      activeWorkspaceId: 'main',
      workspaces: [makeWorkspace('main', 'Main Workspace')]
    };
    this._save(initial);
    return initial;
  }

  _save(state = this.state) {
    atomicWriteJson(this.filePath, state);
  }

  getActiveWorkspace() {
    let ws = this.state.workspaces.find((w) => w.id === this.state.activeWorkspaceId);
    if (!ws) {
      ws = this.state.workspaces[0];
      this.state.activeWorkspaceId = ws.id;
    }
    return ws;
  }

  getSnapshot() {
    return JSON.parse(JSON.stringify(this.state));
  }

  updatePrefs(patch = {}) {
    const next = {
      ...this.state.prefs,
      startup: { ...(this.state.prefs.startup || DEFAULT_STARTUP) },
      chrome: { ...(this.state.prefs.chrome || DEFAULT_CHROME) },
      visualEffects: { ...(this.state.prefs.visualEffects || DEFAULT_VISUAL_EFFECTS) }
    };

    if (patch.startup && typeof patch.startup === 'object') {
      if (STARTUP_MODES.includes(patch.startup.mode)) {
        next.startup.mode = patch.startup.mode;
      }
      if (typeof patch.startup.targetAppId === 'string' && patch.startup.targetAppId.trim()) {
        next.startup.targetAppId = patch.startup.targetAppId.trim();
      }
      if (typeof patch.startup.targetWorkspaceId === 'string' && patch.startup.targetWorkspaceId.trim()) {
        next.startup.targetWorkspaceId = patch.startup.targetWorkspaceId.trim();
      }
      if (PRESENTATION_MODES.includes(patch.startup.presentationMode)) {
        next.startup.presentationMode = patch.startup.presentationMode;
      }
    }

    if (['launcher', 'default-app', 'restore-workspace', 'app', 'workspace'].includes(patch.startupMode)) {
      next.startup.mode = patch.startupMode === 'default-app' ? 'app' : patch.startupMode;
    }
    if (typeof patch.defaultAppId === 'string' && patch.defaultAppId.trim()) {
      next.startup.targetAppId = patch.defaultAppId.trim();
    }
    if (PRESENTATION_MODES.includes(patch.presentationMode)) {
      next.presentationMode = patch.presentationMode;
    }
    if (patch.chrome && typeof patch.chrome === 'object') {
      if (['minimal', 'compact', 'expanded'].includes(patch.chrome.density)) {
        next.chrome.density = patch.chrome.density;
      }
      if (['horizontal', 'vertical', 'compact', 'hidden'].includes(patch.chrome.tabPosition)) {
        next.chrome.tabPosition = patch.chrome.tabPosition;
      }
      for (const boolKey of [
        'showTabs',
        'showNavButtons',
        'showLauncherButton',
        'showWorkspaceSelector',
        'showStudioButton',
        'showInspectorButton',
        'showAudioPill',
        'showExtensionActions',
        'showSafeModeButton'
      ]) {
        if (typeof patch.chrome[boolKey] === 'boolean') {
          next.chrome[boolKey] = patch.chrome[boolKey];
        }
      }
      if (typeof patch.chrome.autoHideTriggerHeight === 'number') {
        next.chrome.autoHideTriggerHeight = Math.max(2, Math.min(20, Math.round(patch.chrome.autoHideTriggerHeight)));
      }
      if (TAB_STYLES.includes(patch.chrome.tabStyle)) {
        next.chrome.tabStyle = patch.chrome.tabStyle;
      }
      const tabRanges = {
        tabHeightPx: [24, 40],
        tabMinWidthPx: [64, 180],
        tabMaxWidthPx: [120, 360],
        tabRadiusPx: [0, 18],
        tabGapPx: [0, 12]
      };
      for (const [k, [minV, maxV]] of Object.entries(tabRanges)) {
        if (typeof patch.chrome[k] === 'number' && Number.isFinite(patch.chrome[k])) {
          next.chrome[k] = Math.max(minV, Math.min(maxV, Math.round(patch.chrome[k])));
        }
      }
      if (next.chrome.tabMaxWidthPx < next.chrome.tabMinWidthPx) {
        next.chrome.tabMaxWidthPx = next.chrome.tabMinWidthPx;
      }
    }
    if (['horizontal', 'vertical', 'compact', 'hidden'].includes(patch.tabPresentation)) {
      next.chrome.tabPosition = patch.tabPresentation;
    }
    if (patch.shellTheme === 'dark') {
      next.shellTheme = 'oled-cyan';
    } else if (SHELL_THEMES.includes(patch.shellTheme)) {
      next.shellTheme = patch.shellTheme;
    }
    if (SHELL_PALETTE_MODES.includes(patch.shellPaletteMode)) {
      next.shellPaletteMode = patch.shellPaletteMode;
    }
    if (VISUAL_QUALITIES.includes(patch.visualQuality)) {
      next.visualQuality = patch.visualQuality;
      if (patch.visualQuality === 'minimal') {
        next.visualEffects = { motion: false, ambientGlow: false, audioPulse: false, tabTransitions: false, pointerSheen: false };
      } else if (patch.visualQuality === 'balanced') {
        next.visualEffects = { motion: true, ambientGlow: true, audioPulse: true, tabTransitions: true, pointerSheen: false };
      } else if (patch.visualQuality === 'pizzazz') {
        next.visualEffects = { ...DEFAULT_VISUAL_EFFECTS };
      }
    }
    if (patch.visualEffects && typeof patch.visualEffects === 'object') {
      for (const k of Object.keys(DEFAULT_VISUAL_EFFECTS)) {
        if (typeof patch.visualEffects[k] === 'boolean') {
          next.visualEffects[k] = patch.visualEffects[k];
        }
      }
    }
    if (typeof patch.idleSuspendMinutes === 'number' && Number.isFinite(patch.idleSuspendMinutes)) {
      next.idleSuspendMinutes = Math.max(0, Math.min(240, Math.round(patch.idleSuspendMinutes)));
    }
    if (typeof patch.hibernateInactiveWorkspaces === 'boolean') {
      next.hibernateInactiveWorkspaces = patch.hibernateInactiveWorkspaces;
    }
    if (typeof patch.miniPlayerNotifications === 'boolean') {
      next.miniPlayerNotifications = patch.miniPlayerNotifications;
    }
    if (MINI_PLAYER_COMPAT_MODES.includes(patch.miniPlayerCompatibility)) {
      next.miniPlayerCompatibility = patch.miniPlayerCompatibility;
    }
    if (typeof patch.firstRunCompleted === 'boolean') {
      next.firstRunCompleted = patch.firstRunCompleted;
    }
    if (patch.presentation && typeof patch.presentation === 'object') {
      const curPres = { ...DEFAULT_PREFS.presentation, ...(next.presentation || {}) };
      const pp = patch.presentation;
      if (['balanced', 'centered-art', 'compact-rail', 'provider-native'].includes(pp.deckArrangement)) {
        curPres.deckArrangement = pp.deckArrangement;
      }
      if (typeof pp.panelOpen === 'boolean') curPres.panelOpen = pp.panelOpen;
      if (['right', 'left', 'floating'].includes(pp.panelDock)) curPres.panelDock = pp.panelDock;
      if (Number.isFinite(Number(pp.panelWidth))) curPres.panelWidth = Math.max(260, Math.min(520, Math.round(Number(pp.panelWidth))));
      if (['now', 'lyrics', 'queue'].includes(pp.panelTab)) curPres.panelTab = pp.panelTab;
      next.presentation = curPres;
    }
    if (patch.atmosphere && typeof patch.atmosphere === 'object') {
      const curAtm = { ...DEFAULT_PREFS.atmosphere, ...(next.atmosphere || {}) };
      const ap = patch.atmosphere;
      if (typeof ap.enabled === 'boolean') curAtm.enabled = ap.enabled;
      if (Number.isFinite(Number(ap.intensity))) curAtm.intensity = Math.max(0, Math.min(1, Number(ap.intensity)));
      if (Number.isFinite(Number(ap.saturation))) curAtm.saturation = Math.max(0, Math.min(2, Number(ap.saturation)));
      next.atmosphere = curAtm;
    }
    if (typeof patch.safeMode === 'boolean') {
      next.safeMode = patch.safeMode;
    }
    if (WINDOW_MATERIALS.includes(patch.windowMaterial)) {
      next.windowMaterial = patch.windowMaterial;
    }
    if (patch.miniPlayer && typeof patch.miniPlayer === 'object') {
      const curMp = next.miniPlayer || {
        ...DEFAULT_MINI_PLAYER,
        modules: { ...DEFAULT_MINI_PLAYER_MODULES },
        paneProportions: { ...DEFAULT_MINI_PLAYER_PROPORTIONS }
      };
      const mpPatch = patch.miniPlayer;
      const mergedModules = { ...DEFAULT_MINI_PLAYER_MODULES, ...(curMp.modules || {}) };
      if (mpPatch.modules && typeof mpPatch.modules === 'object') {
        for (const k of Object.keys(DEFAULT_MINI_PLAYER_MODULES)) {
          if (typeof mpPatch.modules[k] === 'boolean') {
            mergedModules[k] = mpPatch.modules[k];
          }
        }
      }
      const curProps = { ...DEFAULT_MINI_PLAYER_PROPORTIONS, ...(curMp.paneProportions || {}) };
      const inProps = mpPatch.paneProportions && typeof mpPatch.paneProportions === 'object' ? mpPatch.paneProportions : {};
      next.miniPlayer = {
        preset: typeof mpPatch.preset === 'string' ? mpPatch.preset : curMp.preset || 'compact',
        modules: mergedModules,
        lyricsPlacement: ['below', 'side', 'overlay'].includes(mpPatch.lyricsPlacement)
          ? mpPatch.lyricsPlacement
          : (curMp.lyricsPlacement || 'below'),
        alwaysOnTop: typeof mpPatch.alwaysOnTop === 'boolean' ? mpPatch.alwaysOnTop : (curMp.alwaysOnTop !== false),
        aspectLock: typeof mpPatch.aspectLock === 'boolean' ? mpPatch.aspectLock : Boolean(curMp.aspectLock),
        customSized: typeof mpPatch.customSized === 'boolean' ? mpPatch.customSized : Boolean(curMp.customSized),
        videoBadgeMode: ['hover', 'always', 'off'].includes(mpPatch.videoBadgeMode)
          ? mpPatch.videoBadgeMode
          : (curMp.videoBadgeMode || 'hover'),
        paneProportions: {
          mediaRatio: Number.isFinite(Number(inProps.mediaRatio)) ? Math.max(0.25, Math.min(0.78, Number(inProps.mediaRatio))) : curProps.mediaRatio,
          visHeightPx: Number.isFinite(Number(inProps.visHeightPx)) ? Math.max(44, Math.min(180, Math.round(Number(inProps.visHeightPx)))) : curProps.visHeightPx,
          queueHeightPx: Number.isFinite(Number(inProps.queueHeightPx)) ? Math.max(64, Math.min(220, Math.round(Number(inProps.queueHeightPx)))) : curProps.queueHeightPx,
          overlayPct: Number.isFinite(Number(inProps.overlayPct)) ? Math.max(22, Math.min(65, Math.round(Number(inProps.overlayPct)))) : curProps.overlayPct
        },
        boundsSchemaVersion: Number(mpPatch.boundsSchemaVersion) || Number(curMp.boundsSchemaVersion) || 2,
        boundsSource: ['auto', 'user'].includes(mpPatch.boundsSource)
          ? mpPatch.boundsSource
          : (curMp.boundsSource || 'auto'),
        bounds: mpPatch.bounds === null
          ? null
          : mpPatch.bounds && typeof mpPatch.bounds === 'object'
            ? {
                x: Math.round(Number(mpPatch.bounds.x) || 0),
                y: Math.round(Number(mpPatch.bounds.y) || 0),
                width: Math.max(240, Math.round(Number(mpPatch.bounds.width) || 396)),
                height: Math.max(88, Math.round(Number(mpPatch.bounds.height) || 126))
              }
            : (curMp.bounds || null)
      };
    }

    next.tabPresentation = next.chrome.tabPosition;
    next.startupMode = next.startup.mode === 'app' ? 'default-app' : next.startup.mode;
    next.defaultAppId = next.startup.targetAppId || 'youtube-music';

    this.state.prefs = next;
    this._save();
    return JSON.parse(JSON.stringify(next));
  }

  setPresentationMode(mode) {
    return this.updatePrefs({ presentationMode: mode });
  }

  updateStartup(patch = {}) {
    return this.updatePrefs({ startup: patch });
  }

  updateChrome(patch = {}) {
    return this.updatePrefs({ chrome: patch });
  }

  openTab(app, options = {}) {
    const ws = this.getActiveWorkspace();
    if (!options.forceNew) {
      const existing = ws.tabs.find((t) => t.appId === app.id);
      if (existing && options.reuseExisting) {
        ws.activeTabId = existing.id;
        existing.lastActiveAt = Date.now();
        existing.suspended = false;
        this._save();
        return { ...existing };
      }
    }
    const tab = {
      id: options.id || makeTabId(),
      appId: app.id,
      title: options.title || app.name,
      url: options.url || app.url,
      iconText: app.iconText || app.name.slice(0, 2).toUpperCase(),
      iconUrl: app.iconUrl || '',
      accentColor: app.accentColor || '#00E5FF',
      pinned: Boolean(options.pinned),
      muted: Boolean(options.muted),
      playingAudio: false,
      suspended: false,
      groupId: options.groupId || null,
      loading: true,
      error: null,
      lastActiveAt: Date.now()
    };
    ws.tabs.push(tab);
    if (options.activate !== false) {
      ws.activeTabId = tab.id;
    }
    this._save();
    return { ...tab };
  }

  switchTab(tabId) {
    const ws = this.getActiveWorkspace();
    const tab = ws.tabs.find((t) => t.id === tabId);
    if (!tab) return null;
    ws.activeTabId = tab.id;
    tab.suspended = false;
    tab.lastActiveAt = Date.now();
    this._save();
    return { ...tab };
  }

  closeTab(tabId) {
    const ws = this.getActiveWorkspace();
    const idx = ws.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return null;
    const [removed] = ws.tabs.splice(idx, 1);
    ws.recentlyClosed = [removed, ...ws.recentlyClosed].slice(0, 10);

    if (ws.splitView.primaryTabId === tabId || ws.splitView.secondaryTabId === tabId) {
      ws.splitView.enabled = false;
      ws.splitView.primaryTabId = null;
      ws.splitView.secondaryTabId = null;
    }

    if (ws.activeTabId === tabId) {
      const fallback = ws.tabs[Math.min(idx, ws.tabs.length - 1)] || null;
      ws.activeTabId = fallback ? fallback.id : null;
    }
    this._save();
    return { closed: removed, activeTabId: ws.activeTabId };
  }

  reopenClosedTab() {
    const ws = this.getActiveWorkspace();
    const last = ws.recentlyClosed.shift();
    if (!last) return null;
    const restored = { ...last, suspended: false, lastActiveAt: Date.now() };
    ws.tabs.push(restored);
    ws.activeTabId = restored.id;
    this._save();
    return { ...restored };
  }

  reorderTab(tabId, targetIndex) {
    const ws = this.getActiveWorkspace();
    const idx = ws.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return false;
    const clamped = Math.max(0, Math.min(ws.tabs.length - 1, Number(targetIndex) || 0));
    const [tab] = ws.tabs.splice(idx, 1);
    ws.tabs.splice(clamped, 0, tab);
    this._save();
    return true;
  }

  duplicateTab(tabId, app) {
    const ws = this.getActiveWorkspace();
    const idx = ws.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return null;
    const src = ws.tabs[idx];
    const cloned = {
      ...src,
      id: makeTabId(),
      title: app?.name || src.title,
      url: app?.url || src.url,
      pinned: false,
      playingAudio: false,
      suspended: false,
      loading: true,
      error: null,
      lastActiveAt: Date.now()
    };
    ws.tabs.splice(idx + 1, 0, cloned);
    ws.activeTabId = cloned.id;
    this._save();
    return { ...cloned };
  }

  closeOtherTabs(tabId) {
    const ws = this.getActiveWorkspace();
    const target = ws.tabs.find((t) => t.id === tabId);
    if (!target) return { closedIds: [], activeTabId: ws.activeTabId };
    const closed = [];
    const kept = [];
    for (const t of ws.tabs) {
      if (t.id === tabId || t.pinned) kept.push(t);
      else closed.push(t);
    }
    ws.tabs = kept;
    ws.recentlyClosed = [...closed].reverse().concat(ws.recentlyClosed).slice(0, 15);
    if (!kept.some((t) => t.id === ws.activeTabId)) {
      ws.activeTabId = target.id;
    }
    if (ws.splitView?.enabled && (closed.some((c) => c.id === ws.splitView.primaryTabId || c.id === ws.splitView.secondaryTabId))) {
      ws.splitView.enabled = false;
      ws.splitView.primaryTabId = null;
      ws.splitView.secondaryTabId = null;
    }
    this._save();
    return { closedIds: closed.map((c) => c.id), activeTabId: ws.activeTabId };
  }

  closeTabsToRight(tabId) {
    const ws = this.getActiveWorkspace();
    const idx = ws.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return { closedIds: [], activeTabId: ws.activeTabId };
    const closed = [];
    const kept = [];
    ws.tabs.forEach((t, i) => {
      if (i > idx && !t.pinned) closed.push(t);
      else kept.push(t);
    });
    ws.tabs = kept;
    ws.recentlyClosed = [...closed].reverse().concat(ws.recentlyClosed).slice(0, 15);
    if (!kept.some((t) => t.id === ws.activeTabId)) {
      ws.activeTabId = tabId;
    }
    if (ws.splitView?.enabled && closed.some((c) => c.id === ws.splitView.primaryTabId || c.id === ws.splitView.secondaryTabId)) {
      ws.splitView.enabled = false;
      ws.splitView.primaryTabId = null;
      ws.splitView.secondaryTabId = null;
    }
    this._save();
    return { closedIds: closed.map((c) => c.id), activeTabId: ws.activeTabId };
  }

  adoptTabIntoWorkspace(tabId, targetWorkspaceId = null) {
    let sourceWs = null;
    let tabObj = null;
    for (const w of this.state.workspaces) {
      const found = w.tabs.find((t) => t.id === tabId);
      if (found) {
        sourceWs = w;
        tabObj = found;
        break;
      }
    }
    if (!tabObj) return null;
    const destWs = targetWorkspaceId
      ? this.state.workspaces.find((w) => w.id === targetWorkspaceId) || this.getActiveWorkspace()
      : this.getActiveWorkspace();
    if (sourceWs.id !== destWs.id) {
      sourceWs.tabs = sourceWs.tabs.filter((t) => t.id !== tabId);
      if (sourceWs.activeTabId === tabId) {
        sourceWs.activeTabId = sourceWs.tabs[0]?.id || null;
      }
      destWs.tabs.push(tabObj);
    }
    destWs.activeTabId = tabObj.id;
    this.state.activeWorkspaceId = destWs.id;
    this._save();
    return { workspaceId: destWs.id, moved: sourceWs.id !== destWs.id, tab: { ...tabObj } };
  }

  togglePin(tabId) {
    const ws = this.getActiveWorkspace();
    const tab = ws.tabs.find((t) => t.id === tabId);
    if (!tab) return null;
    tab.pinned = !tab.pinned;
    // Keep pinned tabs grouped at the left
    ws.tabs.sort((a, b) => Number(b.pinned) - Number(a.pinned));
    this._save();
    return { ...tab };
  }

  toggleMute(tabId) {
    const ws = this.getActiveWorkspace();
    const tab = ws.tabs.find((t) => t.id === tabId);
    if (!tab) return null;
    tab.muted = !tab.muted;
    this._save();
    return { ...tab };
  }

  updateTabMeta(tabId, patch = {}) {
    for (const ws of this.state.workspaces) {
      const tab = ws.tabs.find((t) => t.id === tabId);
      if (!tab) continue;
      if (typeof patch.title === 'string' && patch.title.trim()) tab.title = patch.title.trim().slice(0, 120);
      if (typeof patch.url === 'string' && patch.url.trim()) tab.url = patch.url.trim();
      if (typeof patch.playingAudio === 'boolean') tab.playingAudio = patch.playingAudio;
      if (typeof patch.loading === 'boolean') tab.loading = patch.loading;
      if (patch.error !== undefined) tab.error = patch.error;
      if (typeof patch.suspended === 'boolean') tab.suspended = patch.suspended;
      if (patch.groupId !== undefined) tab.groupId = patch.groupId;
      this._save();
      return { ...tab };
    }
    return null;
  }

  setSplitView({ enabled, primaryTabId, secondaryTabId, ratio } = {}) {
    const ws = this.getActiveWorkspace();
    if (!enabled) {
      ws.splitView = { enabled: false, primaryTabId: null, secondaryTabId: null, ratio: ws.splitView.ratio || 0.5 };
      this._save();
      return { ...ws.splitView };
    }
    const primary = ws.tabs.find((t) => t.id === (primaryTabId || ws.activeTabId));
    const secondary = ws.tabs.find((t) => t.id === secondaryTabId && t.id !== primary?.id)
      || ws.tabs.find((t) => t.id !== primary?.id);
    if (!primary || !secondary) {
      throw new Error('Split view requires at least two open tabs.');
    }
    primary.suspended = false;
    secondary.suspended = false;
    ws.splitView = {
      enabled: true,
      primaryTabId: primary.id,
      secondaryTabId: secondary.id,
      ratio: typeof ratio === 'number' ? Math.max(0.25, Math.min(0.75, ratio)) : (ws.splitView.ratio || 0.5)
    };
    this._save();
    return { ...ws.splitView };
  }

  setSplitRatio(ratio) {
    const ws = this.getActiveWorkspace();
    const clamped = Math.max(0.25, Math.min(0.75, Number(ratio) || 0.5));
    ws.splitView.ratio = clamped;
    this._save();
    return clamped;
  }

  /**
   * Returns tab IDs eligible for idle suspension.
   * Never suspends active tab, split-view panes, pinned tabs, or tabs actively playing audio.
   */
  findIdleSuspendCandidates(now = Date.now()) {
    const mins = this.state.prefs.idleSuspendMinutes || 0;
    if (mins <= 0) return [];
    const cutoff = mins * 60 * 1000;
    const ws = this.getActiveWorkspace();
    const protectedIds = new Set([ws.activeTabId]);
    if (ws.splitView.enabled) {
      protectedIds.add(ws.splitView.primaryTabId);
      protectedIds.add(ws.splitView.secondaryTabId);
    }
    return ws.tabs
      .filter(
        (t) =>
          !t.suspended &&
          !t.pinned &&
          !t.playingAudio &&
          !protectedIds.has(t.id) &&
          now - (t.lastActiveAt || now) >= cutoff
      )
      .map((t) => t.id);
  }

  createWorkspace(name) {
    const clean = String(name || '').trim() || `Workspace ${this.state.workspaces.length + 1}`;
    const id = `ws-${Date.now().toString(36)}`;
    const ws = makeWorkspace(id, clean.slice(0, 48));
    this.state.workspaces.push(ws);
    this.state.activeWorkspaceId = ws.id;
    this._save();
    return JSON.parse(JSON.stringify(ws));
  }

  switchWorkspace(workspaceId) {
    const ws = this.state.workspaces.find((w) => w.id === workspaceId);
    if (!ws) throw new Error(`Unknown workspace: ${workspaceId}`);
    this.state.activeWorkspaceId = ws.id;
    this._save();
    return JSON.parse(JSON.stringify(ws));
  }

  renameWorkspace(workspaceId, name) {
    const ws = this.state.workspaces.find((w) => w.id === workspaceId);
    if (!ws) throw new Error(`Unknown workspace: ${workspaceId}`);
    const clean = String(name || '').trim();
    if (!clean) throw new Error('Workspace name cannot be empty.');
    ws.name = clean.slice(0, 48);
    this._save();
    return JSON.parse(JSON.stringify(ws));
  }

  deleteWorkspace(workspaceId, { force = false } = {}) {
    if (this.state.workspaces.length <= 1) {
      throw new Error('Cannot delete the only remaining workspace.');
    }
    const idx = this.state.workspaces.findIndex((w) => w.id === workspaceId);
    if (idx === -1) throw new Error(`Unknown workspace: ${workspaceId}`);
    const target = this.state.workspaces[idx];
    if (!force && Array.isArray(target.tabs) && target.tabs.length > 0) {
      throw new Error(`Workspace "${target.name}" still has ${target.tabs.length} open tab(s). Confirm force removal or close tabs first.`);
    }
    this.state.workspaces.splice(idx, 1);
    if (this.state.activeWorkspaceId === workspaceId) {
      this.state.activeWorkspaceId = this.state.workspaces[0].id;
    }
    this._save();
    return this.getSnapshot();
  }
}

module.exports = {
  DEFAULT_PREFS,
  SHELL_THEMES,
  SHELL_PALETTE_MODES,
  TAB_STYLES,
  MINI_PLAYER_COMPAT_MODES,
  isProviderMiniCompatEnabled,
  WorkspaceStore
};
