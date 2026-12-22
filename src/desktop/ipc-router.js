'use strict';

const fs = require('fs');
const { dialog } = require('electron');
const { discoverSiteMetadata } = require('../core/app-registry');
const { listThemes, validatePalettePackage } = require('../core/theme-engine');
const {
  listAudioPresets,
  listSpatialPresets,
  applyAudioPreset,
  applySpatialPreset,
  normalizeAudioState
} = require('../core/audio-presets');
const { getNativeStatus } = require('../core/native-bridge');
const { getCapabilityMatrix } = require('../adapters/registry');
const { FidelityModelManager } = require('../core/fidelity-models');
const { makeDefaultStudioLayout, normalizeStudioLayout, normalizeStageConfig } = require('../core/layout-schema');
const {
  makeDefaultEnvironmentConfig,
  normalizeEnvironmentConfig,
  applyEnvironmentPreset
} = require('../core/environment-schema');
const {
  makeDefaultResonanceConfig,
  normalizeResonanceConfig,
  applySpatialStemPreset,
  toRustWorkerParams
} = require('../core/resonance-mixer-schema');
const { compareContributions, composeContributions } = require('../core/resonance-exchange');
const { authorizeShellEvent, authorizeMiniPlayerEvent, authorizeGuestEvent, isPlainObject, assertValidString, hasForbiddenObjectKeys } = require('../core/ipc-auth');
const {
  parseLrc,
  parseEnhancedLrc,
  exportLrc,
  exportEnhancedLrc,
  parseTtml,
  exportTtml,
  parseLyricsfileYaml,
  exportLyricsfileYaml,
  exportRetuneTimingExtension,
  autoDetectAndParseLyrics,
  audioMapV2ToLyricsLines,
  lyricsLinesToAudioMapV2,
  searchLrclibCandidates,
  getLrclibRecord,
  compareLyricVersions,
  publishToLrclib,
  analyzeTimingAndTextHealth
} = require('../core/lyrics-intelligence');
const { exportExchangeSafeMap } = require('../core/audio-map-manager');
const { importLocalSceneAsset } = require('../core/scene-assets');

function withExecTimeout(promise, ms = 1500, fallback = null) {
  let timer = null;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function assertShellSender(event, windowManager) {
  if (!authorizeShellEvent(event, windowManager)) {
    throw new Error('Unauthorized IPC sender: Shell privileges required.');
  }
}

function assertMiniPlayerSender(event, windowManager) {
  if (!authorizeMiniPlayerEvent(event, windowManager)) {
    throw new Error('Unauthorized IPC sender: Mini Player privileges required.');
  }
}

function registerRetuneIpc({
  ipcMain,
  windowManager,
  miniPlayerManager,
  appRegistry,
  sessionManager,
  workspaceStore,
  profileManager,
  extensionManager,
  chromiumExtManager,
  chromiumExtHost,
  packageManager,
  presenceManager,
  discordRouter,
  playlistManager,
  identityManager,
  profilePublisher,
  profileDiscovery,
  diagnostics,
  fidelityModelManager,
  resonanceModelManager,
  resonanceRuntime,
  audioMapManager,
  vocalIdentityManager,
  audioRulesEngine,
  resonanceExchange,
  resonanceContributionStudio,
  syllableAlignerManager,
  lyricsVersionStore,
  transcriptCacheStore,
  autonomousContributionManager
}) {
  const fidelityModels =
    fidelityModelManager ||
    new FidelityModelManager(
      windowManager?.repoRoot,
      windowManager?.workspaceStore?.userDataDir || null
    );

  const handleShell = (channel, fn) => {
    ipcMain.handle(channel, async (event, ...args) => {
      assertShellSender(event, windowManager);
      return fn(...args);
    });
  };

  // --- Shell Window & Layout Metrics ---
  handleShell('retune:window:minimize', () => windowManager.shellWindow?.minimize());
  handleShell('retune:window:toggle-maximize', () => {
    const win = windowManager.shellWindow;
    if (!win || win.isDestroyed()) return false;
    if (win.isMaximized()) {
      win.unmaximize();
      return false;
    }
    win.maximize();
    return true;
  });
  handleShell('retune:window:close', () => windowManager.shellWindow?.close());
  handleShell('retune:window:is-maximized', () => Boolean(windowManager.shellWindow?.isMaximized()));
  handleShell('retune:window:set-metrics', (metrics) => windowManager.setLayoutMetrics(metrics));

  handleShell('retune:state:get', () => windowManager.buildFullState());

  // --- Apps Registry & BYO-Web ---
  handleShell('retune:apps:list', (filter) => appRegistry.listApps(filter));
  handleShell('retune:apps:create', (input) => {
    if (input?.sessionId && input.sessionId !== 'default') {
      sessionManager.ensureSession(input.sessionId, input.sessionName || `${input.name} Session`);
    }
    const created = appRegistry.createApp(input);
    if (created.sessionId && created.sessionId !== 'default') {
      sessionManager.ensureSession(created.sessionId, `${created.name} Session`);
    }
    profileManager.ensureDefaultProfile(created);
    windowManager.broadcastState();
    return created;
  });
  handleShell('retune:apps:update', (appId, patch) => {
    const updated = appRegistry.updateApp(appId, patch);
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    return updated;
  });
  handleShell('retune:apps:delete', async (appId, opts = {}) => {
    const app = appRegistry.getApp(appId);
    if (!app) return false;
    const ws = workspaceStore.getActiveWorkspace();
    for (const t of ws.tabs.filter((x) => x.appId === appId)) {
      windowManager.closeTab(t.id);
    }
    const removed = appRegistry.deleteApp(appId);
    if (opts.clearSessionData && removed.sessionId && removed.sessionId !== 'default') {
      await windowManager.clearSessionCookies(removed.sessionId);
    }
    windowManager.broadcastState();
    return true;
  });
  handleShell('retune:apps:toggle-favorite', (appId) => {
    const updated = appRegistry.toggleFavorite(appId);
    windowManager.broadcastState();
    return updated;
  });
  handleShell('retune:apps:discover-meta', (url) => discoverSiteMetadata(url));

  // --- Tabs & Workspaces ---
  handleShell('retune:tabs:open', (appId, opts) => windowManager.openTab(appId, opts));
  handleShell('retune:tabs:open-window', (appId) => windowManager.openInWindow(appId));
  handleShell('retune:tabs:close', (tabId) => windowManager.closeTab(tabId));
  handleShell('retune:tabs:reopen', () => windowManager.reopenClosedTab());
  handleShell('retune:tabs:switch', (tabId) => windowManager.switchTab(tabId));
  handleShell('retune:tabs:reorder', (tabId, idx) => {
    const ok = workspaceStore.reorderTab(tabId, idx);
    windowManager.broadcastState();
    return ok;
  });
  handleShell('retune:tabs:pin', (tabId) => {
    const tab = workspaceStore.togglePin(tabId);
    windowManager.broadcastState();
    return tab;
  });
  handleShell('retune:tabs:mute', (tabId) => windowManager.toggleMute(tabId));
  handleShell('retune:tabs:detach', (tabId) => windowManager.detachTab(tabId));
  handleShell('retune:tabs:duplicate', (tabId) => windowManager.duplicateTab(tabId));
  handleShell('retune:tabs:close-others', (tabId) => windowManager.closeOtherTabs(tabId));
  handleShell('retune:tabs:close-right', (tabId) => windowManager.closeTabsToRight(tabId));
  handleShell('retune:tabs:reattach', (tabId, opts) => windowManager.reattachTabToWorkspace(tabId, opts || {}));
  handleShell('retune:tabs:resume', (tabId) => windowManager.resumeTab(tabId));
  handleShell('retune:tabs:reload', (tabId) => windowManager.navigateActiveContext('reload', tabId || null));
  handleShell('retune:tabs:back', (tabId) => windowManager.navigateActiveContext('back', tabId || null));
  handleShell('retune:tabs:forward', (tabId) => windowManager.navigateActiveContext('forward', tabId || null));
  handleShell('retune:tabs:context-menu', (tabId) => {
    windowManager.showTabContextMenu(tabId);
    return true;
  });
  handleShell('retune:workspace:split', (cfg) => {
    const split = workspaceStore.setSplitView(cfg);
    windowManager.relayoutViews();
    windowManager.broadcastState();
    return split;
  });
  handleShell('retune:workspace:split-ratio', (ratio) => {
    const next = workspaceStore.setSplitRatio(ratio);
    windowManager.relayoutViews();
    return next;
  });
  handleShell('retune:workspace:create', (name) => {
    const ws = workspaceStore.createWorkspace(name);
    windowManager.relayoutViews();
    windowManager.broadcastState();
    return ws;
  });
  handleShell('retune:workspace:switch', (id) => windowManager.switchWorkspace(id));
  handleShell('retune:workspace:rename', (id, name) => {
    const ws = workspaceStore.renameWorkspace(id, name);
    windowManager.broadcastState();
    return ws;
  });
  handleShell('retune:workspace:delete', (id, opts) => {
    try {
      const snap = windowManager.deleteWorkspace(id, opts || {});
      return { ok: true, snapshot: snap };
    } catch (err) {
      return {
        ok: false,
        reason: /open tab/i.test(err?.message || '') ? 'workspace-not-empty' : 'error',
        error: err?.message || 'Unable to delete workspace.'
      };
    }
  });
  handleShell('retune:performance:trim', (opts) => windowManager.trimIdleMemory(opts || {}));
  handleShell('retune:prefs:update', (patch) => {
    const prefs = workspaceStore.updatePrefs(patch);
    windowManager.syncTitleBarOverlay();
    windowManager._syncAllSecondaryWindows?.();
    windowManager.immersiveEdgeReveal?._pushState?.();
    if (patch && ('typographyPreset' in patch || 'playbackBarStyle' in patch || 'visualizerStyle' in patch || 'atmosphere' in patch)) {
      windowManager.syncAllTabsConfig?.();
    }
    windowManager.relayoutViews();
    windowManager.broadcastState();
    miniPlayerManager?.pushState?.();
    return prefs;
  });
  handleShell('retune:mini:toggle', (opts) => (miniPlayerManager ? miniPlayerManager.toggle(opts || {}) : null));
  handleShell('retune:mini:state', () => (miniPlayerManager ? miniPlayerManager.getState() : null));
  handleShell('retune:mini:set-mode', (mode) => (miniPlayerManager ? miniPlayerManager.setMode(mode) : null));
  handleShell('retune:mini:bring-here', () => (miniPlayerManager ? miniPlayerManager.bringToCurrentDisplay() : null));
  handleShell('retune:mini:set-video-badge', (mode) => (miniPlayerManager ? miniPlayerManager.setVideoBadgeMode(mode) : null));
  handleShell('retune:mini:set-smart', (flag) => (miniPlayerManager ? miniPlayerManager.setSmartMode(flag) : null));
  handleShell('retune:presentation:set', (mode, opts) => windowManager.setPresentationMode(mode, opts || {}));
  handleShell('retune:presentation:return-workspace', (opts) => windowManager.returnToWorkspace(opts || {}));
  handleShell('retune:presentation:auto-hide-reveal', (flag) => windowManager.setAutoHideRevealed(flag));
  handleShell('retune:presentation:immersive-reveal', (flag) => windowManager.setImmersiveRecoveryRevealed(flag));
  handleShell('retune:apps:reorder', (orderedIds) => {
    const apps = appRegistry.reorderApps(orderedIds);
    windowManager.broadcastState();
    return apps;
  });
  handleShell('retune:apps:create-instance', (sourceAppId, opts) => {
    const created = appRegistry.createInstance(sourceAppId, opts || {});
    profileManager.ensureDefaultProfile(created);
    windowManager.broadcastState();
    return created;
  });

  // --- Sessions ---
  handleShell('retune:sessions:list', () => sessionManager.listSessions());
  handleShell('retune:sessions:create', (input) => {
    const s = sessionManager.createSession(input);
    windowManager.broadcastState();
    return s;
  });
  handleShell('retune:sessions:clear', (sessionId) => windowManager.clearSessionCookies(sessionId));
  handleShell('retune:sessions:describe', (appId) =>
    sessionManager.describeIsolation(appId, appRegistry.listApps())
  );

  // --- Profiles & Themes ---
  handleShell('retune:profiles:list', (appId) => profileManager.listProfiles(appId));
  handleShell('retune:profiles:create', (appId, name) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const p = profileManager.createProfile(app, name);
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    return p;
  });
  handleShell('retune:profiles:duplicate', (profileId, name) => {
    const p = profileManager.duplicateProfile(profileId, name);
    windowManager.broadcastState();
    return p;
  });
  handleShell('retune:profiles:rename', (profileId, name) => {
    const p = profileManager.renameProfile(profileId, name);
    windowManager.broadcastState();
    return p;
  });
  handleShell('retune:profiles:switch', (appId, profileId) => {
    const p = profileManager.switchProfile(appId, profileId);
    windowManager.syncAppConfigToTabs(appId, { audioExplicit: true });
    windowManager.broadcastState();
    return p;
  });
  handleShell('retune:profiles:reset', (profileId) => {
    const p = profileManager.resetProfile(profileId);
    windowManager.syncAppConfigToTabs(p.targetAppId, { audioExplicit: true });
    windowManager.broadcastState();
    return p;
  });
  handleShell('retune:profiles:export-dialog', async (profileId) => {
    const exported = profileManager.exportProfile(profileId);
    const { canceled, filePath } = await dialog.showSaveDialog(windowManager.shellWindow, {
      title: 'Export Portable Retune Profile',
      defaultPath: `${exported.targetAppId}-${exported.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.retune`,
      filters: [{ name: 'Retune Profile (.retune)', extensions: ['retune', 'json'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    fs.writeFileSync(filePath, JSON.stringify(exported, null, 2), 'utf8');
    return { ok: true, filePath };
  });
  handleShell('retune:profiles:import-preview', (rawJson, appId) =>
    profileManager.previewImport(rawJson, appRegistry.getApp(appId))
  );
  handleShell('retune:profiles:import-file-dialog', async (appId) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Import Retune Profile',
      properties: ['openFile'],
      filters: [{ name: 'Retune Profile (.retune, .json)', extensions: ['retune', 'json'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const rawJson = fs.readFileSync(filePaths[0], 'utf8');
    return { ok: true, rawJson, preview: profileManager.previewImport(rawJson, appRegistry.getApp(appId)) };
  });
  handleShell('retune:profiles:import-commit', (rawJson, appId, opts) => {
    const app = appRegistry.getApp(appId);
    const p = profileManager.commitImport(rawJson, app, opts);
    if (app) windowManager.syncAppConfigToTabs(app.id, { audioExplicit: true });
    windowManager.broadcastState();
    return p;
  });
  handleShell('retune:themes:list', () => listThemes());
  handleShell('retune:themes:apply', (appId, themePatch) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const profile = profileManager.getActiveProfileForApp(app);
    const nextPatch = {};
    if (themePatch.themeId !== undefined) nextPatch.themeId = themePatch.themeId;
    if (themePatch.resetTokens) {
      nextPatch.replaceThemeTokens = true;
      nextPatch.themeTokens = themePatch.themeTokens && typeof themePatch.themeTokens === 'object'
        ? { ...themePatch.themeTokens }
        : {};
    } else if (themePatch.themeTokens !== undefined) {
      nextPatch.themeTokens = { ...(profile.portable.themeTokens || {}), ...themePatch.themeTokens };
    }
    if (themePatch.customCss !== undefined) nextPatch.customCss = themePatch.customCss;
    if (typeof themePatch.showYtmCornerArt === 'boolean') nextPatch.showYtmCornerArt = themePatch.showYtmCornerArt;
    const updated = profileManager.updatePortableConfig(profile.id, nextPatch);
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    miniPlayerManager?.pushState?.();
    return updated;
  });

  // --- CHROMATIC Saved Palettes & Component Overrides ---
  handleShell('retune:palettes:list', () => profileManager.listSavedPalettes());
  handleShell('retune:palettes:save', (opts) => {
    const saved = profileManager.saveCustomPalette(opts || {});
    windowManager.broadcastState();
    return saved;
  });
  handleShell('retune:palettes:duplicate', (paletteId, name) => {
    const saved = profileManager.duplicateSavedPalette(paletteId, name);
    windowManager.broadcastState();
    return saved;
  });
  handleShell('retune:palettes:rename', (paletteId, name) => {
    const renamed = profileManager.renameSavedPalette(paletteId, name);
    windowManager.broadcastState();
    return renamed;
  });
  handleShell('retune:palettes:delete', (paletteId) => {
    const ok = profileManager.deleteSavedPalette(paletteId);
    windowManager.broadcastState();
    return ok;
  });
  handleShell('retune:palettes:export-dialog', async (paletteId) => {
    const exported = profileManager.exportSavedPalette(paletteId);
    const { canceled, filePath } = await dialog.showSaveDialog(windowManager.shellWindow, {
      title: 'Export Retune Palette (.json)',
      defaultPath: `${String(exported.name || 'palette').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.retune-palette.json`,
      filters: [{ name: 'Retune Palette (.json)', extensions: ['json', 'retune-palette'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    fs.writeFileSync(filePath, JSON.stringify(exported, null, 2), 'utf8');
    return { ok: true, filePath };
  });
  handleShell('retune:palettes:import-dialog', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Import Retune Palette',
      properties: ['openFile'],
      filters: [{ name: 'Retune Palette (.json)', extensions: ['json', 'retune-palette'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const rawJson = fs.readFileSync(filePaths[0], 'utf8');
    const saved = profileManager.importSavedPalette(rawJson);
    windowManager.broadcastState();
    return { ok: true, palette: saved };
  });
  handleShell('retune:palettes:apply-global', (themeId, themeTokens) => {
    const check = validatePalettePackage({
      schema: 'retune.palette.v1',
      name: 'Global',
      baseThemeId: themeId || 'champagne',
      tokens: themeTokens || {}
    });
    if (!check.valid) throw new Error(check.reason);
    const appIds = profileManager.applyPaletteGlobally(check.sanitized.baseThemeId, check.sanitized.tokens);
    for (const id of appIds) {
      windowManager.syncAppConfigToTabs(id);
    }
    windowManager.broadcastState();
    miniPlayerManager?.pushState?.();
    return { ok: true, appIds };
  });

  handleShell('retune:components:update', (appId, patch) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const updated = profileManager.updateComponentOverrides(appId, patch || {});
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    return updated;
  });
  handleShell('retune:components:reset', (appId, componentId) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const updated = profileManager.resetComponentOverride(appId, componentId || null);
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    return updated;
  });

  // --- EUPHORIA Experience Studio IPCs (Per-app isolated, Audio strictly opt-in) ---
  handleShell('retune:experiences:list', (appId) => profileManager.getExperienceStateForApp(appId || 'youtube-music'));
  handleShell('retune:experiences:preview', (appId, expId) => profileManager.previewExperienceDiff(appId || 'youtube-music', expId));
  handleShell('retune:experiences:apply', (appId, expId, opts = {}) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const res = profileManager.applyExperience(appId, expId, opts || {});
    windowManager.syncAppConfigToTabs(appId);
    if (opts?.includeAudio === true && res?.profile?.portable?.audioPreset) {
      const nextAudio = normalizeAudioState(res.profile.portable.audioPreset);
      for (const [tabId, entry] of windowManager.tabViews) {
        if (entry.appId === appId) {
          windowManager.sendCommandToTab(tabId, 'apply-audio', nextAudio);
        }
      }
    }
    miniPlayerManager?.pushState?.();
    windowManager.broadcastState();
    return res;
  });
  handleShell('retune:experiences:undo', (appId) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const res = profileManager.undoLastExperience(appId);
    windowManager.syncAppConfigToTabs(appId);
    miniPlayerManager?.pushState?.();
    windowManager.broadcastState();
    return res;
  });
  handleShell('retune:experiences:redo', (appId) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const res = profileManager.redoLastExperience(appId);
    windowManager.syncAppConfigToTabs(appId);
    miniPlayerManager?.pushState?.();
    windowManager.broadcastState();
    return res;
  });
  handleShell('retune:experiences:save', (appId, opts = {}) => {
    const entry = profileManager.saveCustomExperience(appId || 'youtube-music', opts || {});
    windowManager.broadcastState();
    return entry;
  });
  handleShell('retune:experiences:rename', (appId, expId, name) => {
    const entry = profileManager.renameSavedExperience(appId || 'youtube-music', expId, name);
    windowManager.broadcastState();
    return entry;
  });
  handleShell('retune:experiences:duplicate', (appId, expId, name) => {
    const entry = profileManager.duplicateSavedExperience(appId || 'youtube-music', expId, name);
    windowManager.broadcastState();
    return entry;
  });
  handleShell('retune:experiences:delete', (appId, expId) => {
    const ok = profileManager.deleteSavedExperience(appId || 'youtube-music', expId);
    windowManager.broadcastState();
    return ok;
  });
  handleShell('retune:experiences:export-dialog', async (appId, expId) => {
    const exported = profileManager.exportSavedExperience(appId || 'youtube-music', expId);
    const { canceled, filePath } = await dialog.showSaveDialog(windowManager.shellWindow, {
      title: 'Export Retune Experience (.json)',
      defaultPath: `${String(exported.experience?.name || 'experience').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.retune-experience.json`,
      filters: [{ name: 'Retune Experience (.json)', extensions: ['json', 'retune-experience'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    fs.writeFileSync(filePath, JSON.stringify(exported, null, 2), 'utf8');
    return { ok: true, filePath };
  });
  handleShell('retune:experiences:import-dialog', async (appId) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Import Retune Experience',
      properties: ['openFile'],
      filters: [{ name: 'Retune Experience (.json)', extensions: ['json', 'retune-experience'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const rawJson = fs.readFileSync(filePaths[0], 'utf8');
    const saved = profileManager.importSavedExperience(appId || 'youtube-music', rawJson);
    windowManager.broadcastState();
    return { ok: true, experience: saved };
  });

  // --- Retune Studio ---
  handleShell('retune:studio:preset', (appId, presetId) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const profile = profileManager.getActiveProfileForApp(app);
    const updated = profileManager.updatePortableConfig(profile.id, { layoutPreset: presetId });
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    return updated;
  });
  handleShell('retune:studio:toggle', (enabled) => {
    const ws = workspaceStore.getActiveWorkspace();
    if (!ws.activeTabId) return false;
    return windowManager.sendCommandToTab(ws.activeTabId, 'toggle-studio', { enabled });
  });
  handleShell('retune:studio:command', (type, payload) => {
    const ws = workspaceStore.getActiveWorkspace();
    if (!ws.activeTabId) return false;
    return windowManager.sendCommandToTab(ws.activeTabId, type, payload);
  });
  handleShell('retune:studio:reset', (appId) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const profile = profileManager.getActiveProfileForApp(app);
    const updated = profileManager.updatePortableConfig(profile.id, {
      layoutPreset: app.id === 'youtube-music' ? 'retune-canvas' : 'original',
      studioLayout: makeDefaultStudioLayout()
    });
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    return updated;
  });
  handleShell('retune:studio:update-layout', (appId, studioPatch) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const profile = profileManager.getActiveProfileForApp(app);
    const updated = profileManager.updatePortableConfig(profile.id, {
      studioLayout: studioPatch || {}
    });
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    return updated;
  });
  handleShell('retune:studio:list-saved-layouts', (appId) => profileManager.listSavedLayouts(appId));
  handleShell('retune:studio:save-layout', (appId, opts) => {
    const saved = profileManager.saveCustomLayout(appId, opts || {});
    windowManager.broadcastState();
    return saved;
  });
  handleShell('retune:studio:duplicate-layout', (appId, layoutId, name) => {
    const saved = profileManager.duplicateSavedLayout(appId, layoutId, name);
    windowManager.broadcastState();
    return saved;
  });
  handleShell('retune:studio:apply-saved-layout', (appId, layoutId) => {
    const updated = profileManager.applySavedLayout(appId, layoutId);
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    return updated;
  });
  handleShell('retune:studio:delete-saved-layout', (appId, layoutId) => {
    const ok = profileManager.deleteSavedLayout(appId, layoutId);
    windowManager.broadcastState();
    return ok;
  });
  handleShell('retune:studio:export-layout-dialog', async (appId, layoutId) => {
    const exported = profileManager.exportSavedLayout(appId, layoutId);
    const { canceled, filePath } = await dialog.showSaveDialog(windowManager.shellWindow, {
      title: 'Export Retune Canvas Layout (.json)',
      defaultPath: `${appId}-${String(exported.name || 'layout').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.retune-layout.json`,
      filters: [{ name: 'Retune Layout (.json)', extensions: ['json', 'retune-layout'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    fs.writeFileSync(filePath, JSON.stringify(exported, null, 2), 'utf8');
    return { ok: true, filePath };
  });
  handleShell('retune:studio:import-layout-dialog', async (appId) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Import Retune Canvas Layout',
      properties: ['openFile'],
      filters: [{ name: 'Retune Layout (.json)', extensions: ['json', 'retune-layout'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const rawJson = fs.readFileSync(filePaths[0], 'utf8');
    const saved = profileManager.importSavedLayout(appId, rawJson);
    windowManager.broadcastState();
    return { ok: true, layout: saved };
  });

  // --- AETHER Environments & Scene Engine ---
  const syncEnvToAllTabsAndMini = (appId) => {
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    miniPlayerManager?.pushState?.();
  };

  handleShell('retune:env:update', (appId, envPatch) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const profile = profileManager.getActiveProfileForApp(app);
    const cur = normalizeEnvironmentConfig(profile.portable.environment || {});
    const p = envPatch && typeof envPatch === 'object' ? envPatch : {};
    const nextEnv = normalizeEnvironmentConfig({
      ...cur,
      ...p,
      background: p.background ? { ...cur.background, ...p.background } : cur.background,
      regions: p.regions ? { ...cur.regions, ...p.regions } : cur.regions,
      audioReactivity: p.audioReactivity ? { ...cur.audioReactivity, ...p.audioReactivity } : cur.audioReactivity,
      performance: p.performance ? { ...cur.performance, ...p.performance } : cur.performance,
      layers: Array.isArray(p.layers) ? p.layers : cur.layers
    });
    const updated = profileManager.updatePortableConfig(profile.id, { environment: nextEnv });
    syncEnvToAllTabsAndMini(appId);
    return updated;
  });

  handleShell('retune:env:preset', (appId, presetId) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const profile = profileManager.getActiveProfileForApp(app);
    const nextEnv = applyEnvironmentPreset(presetId, profile.portable.environment || {});
    const updated = profileManager.updatePortableConfig(profile.id, { environment: nextEnv });
    syncEnvToAllTabsAndMini(appId);
    return updated;
  });

  handleShell('retune:env:reset', (appId) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const profile = profileManager.getActiveProfileForApp(app);
    const updated = profileManager.updatePortableConfig(profile.id, {
      environment: makeDefaultEnvironmentConfig()
    });
    syncEnvToAllTabsAndMini(appId);
    return updated;
  });

  handleShell('retune:env:list-saved', (appId) => profileManager.listSavedEnvironments(appId));

  handleShell('retune:env:save', (appId, opts) => {
    const saved = profileManager.saveCustomEnvironment(appId, opts || {});
    windowManager.broadcastState();
    return saved;
  });

  handleShell('retune:env:duplicate', (appId, envId, name) => {
    const saved = profileManager.duplicateSavedEnvironment(appId, envId, name);
    windowManager.broadcastState();
    return saved;
  });

  handleShell('retune:env:apply-saved', (appId, envId) => {
    const updated = profileManager.applySavedEnvironment(appId, envId);
    syncEnvToAllTabsAndMini(appId);
    return updated;
  });

  handleShell('retune:env:delete-saved', (appId, envId) => {
    const ok = profileManager.deleteSavedEnvironment(appId, envId);
    windowManager.broadcastState();
    return ok;
  });

  handleShell('retune:env:pick-local-media', async (appId, kindHint = 'any') => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const filters = kindHint === 'video'
      ? [{ name: 'Looping Background Video', extensions: ['mp4', 'webm'] }]
      : kindHint === 'image'
        ? [{ name: 'Background Image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] }]
        : [{ name: 'Scene Background Media', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'mp4', 'webm'] }];
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Choose Local Environment Media',
      properties: ['openFile'],
      filters
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const imported = importLocalSceneAsset(workspaceStore.userDataDir, filePaths[0]);
    if (!imported.ok) return imported;
    const profile = profileManager.getActiveProfileForApp(app);
    const cur = normalizeEnvironmentConfig(profile.portable.environment || {});
    const bgType = imported.asset.kind === 'video' ? 'local-video' : 'local-image';
    const nextEnv = normalizeEnvironmentConfig({
      ...cur,
      enabled: true,
      presetId: 'custom',
      background: {
        ...cur.background,
        type: bgType,
        opacity: Math.max(0.45, Number(cur.background.opacity) || 0.72),
        localAsset: imported.asset
      }
    });
    profileManager.updatePortableConfig(profile.id, { environment: nextEnv });
    syncEnvToAllTabsAndMini(appId);
    return { ok: true, asset: imported.asset, environment: nextEnv };
  });

  handleShell('retune:env:clear-local-media', (appId) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const profile = profileManager.getActiveProfileForApp(app);
    const cur = normalizeEnvironmentConfig(profile.portable.environment || {});
    const nextEnv = normalizeEnvironmentConfig({
      ...cur,
      background: {
        ...cur.background,
        type: cur.background.type === 'local-image' || cur.background.type === 'local-video' ? 'solid' : cur.background.type,
        localAsset: null
      }
    });
    profileManager.updatePortableConfig(profile.id, { environment: nextEnv });
    syncEnvToAllTabsAndMini(appId);
    return { ok: true, environment: nextEnv };
  });

  handleShell('retune:env:export-dialog', async (appId, envId) => {
    const exported = profileManager.exportSavedEnvironment(appId, envId);
    const { canceled, filePath } = await dialog.showSaveDialog(windowManager.shellWindow, {
      title: 'Export Retune Environment Package (.json)',
      defaultPath: `${appId}-${String(exported.name || 'environment').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.retune-env.json`,
      filters: [{ name: 'Retune Environment (.json)', extensions: ['json', 'retune-env'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    fs.writeFileSync(filePath, JSON.stringify(exported, null, 2), 'utf8');
    return { ok: true, filePath };
  });

  handleShell('retune:env:import-dialog', async (appId) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Import Retune Environment Package',
      properties: ['openFile'],
      filters: [{ name: 'Retune Environment (.json)', extensions: ['json', 'retune-env'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const rawJson = fs.readFileSync(filePaths[0], 'utf8');
    const saved = profileManager.importSavedEnvironment(appId, rawJson);
    windowManager.broadcastState();
    return { ok: true, environment: saved };
  });

  handleShell('retune:stage:update', (appId, stagePatch) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const profile = profileManager.getActiveProfileForApp(app);
    const curLayout = normalizeStudioLayout(profile.portable.studioLayout || {});
    const nextStage = normalizeStageConfig(stagePatch || {}, curLayout.stage);
    const updated = profileManager.updatePortableConfig(profile.id, {
      studioLayout: { stage: nextStage }
    });
    windowManager.syncAppConfigToTabs(appId);
    windowManager.broadcastState();
    return updated;
  });

  // --- Volume Provenance Diagnostics (opt-in, local-only) ---
  const resolveProvenanceWebContents = (appId) => {
    const ws = workspaceStore.getActiveWorkspace();
    const candidates = [];
    if (ws?.activeTabId && windowManager.tabViews.has(ws.activeTabId)) {
      const activeEntry = windowManager.tabViews.get(ws.activeTabId);
      if (!appId || activeEntry.appId === appId) candidates.push(activeEntry);
    }
    for (const [, entry] of windowManager.tabViews) {
      if (entry.view && !entry.view.webContents.isDestroyed() && (!appId || entry.appId === appId)) {
        candidates.push(entry);
      }
    }
    return candidates[0]?.view?.webContents || null;
  };
  handleShell('retune:audio:provenance-state', async (appId) => {
    const wc = resolveProvenanceWebContents(appId);
    if (!wc) return { enabled: false, events: [], available: false };
    try {
      const res = await withExecTimeout(
        wc.executeJavaScript('(() => { const ms = window.__retuneMediaSession; if (!ms) return { enabled: false, events: [] }; return { enabled: Boolean(ms.isVolumeProvenanceEnabled?.()), events: ms.getVolumeProvenance?.() || [] }; })()', true),
        1500,
        null
      );
      return res ? { ...res, available: true } : { enabled: false, events: [], available: false };
    } catch {
      return { enabled: false, events: [], available: false };
    }
  });
  handleShell('retune:audio:provenance-toggle', async (appId, enabled) => {
    const wc = resolveProvenanceWebContents(appId);
    if (!wc) return { enabled: Boolean(enabled), events: [], available: false };
    try {
      const flag = Boolean(enabled);
      await wc.executeJavaScript(`(() => { window.__retuneMediaSession?.setVolumeProvenanceEnabled?.(${flag}); })()`, true);
      const res = await wc.executeJavaScript('(() => { const ms = window.__retuneMediaSession; if (!ms) return { enabled: false, events: [] }; return { enabled: Boolean(ms.isVolumeProvenanceEnabled?.()), events: ms.getVolumeProvenance?.() || [] }; })()', true);
      return { ...res, available: true };
    } catch {
      return { enabled: false, events: [], available: false };
    }
  });
  handleShell('retune:audio:provenance-clear', async (appId) => {
    const wc = resolveProvenanceWebContents(appId);
    if (!wc) return { ok: false };
    try {
      await wc.executeJavaScript('(() => { window.__retuneMediaSession?.clearVolumeProvenance?.(); })()', true);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });
  handleShell('retune:audio:provenance-export-dialog', async (appId) => {
    const wc = resolveProvenanceWebContents(appId);
    let payload = { schema: 'retune.volume-provenance.v1', exportedAt: new Date().toISOString(), enabled: false, events: [] };
    if (wc) {
      try {
        payload = await wc.executeJavaScript('(() => window.__retuneMediaSession?.exportVolumeProvenance?.() || null)()', true) || payload;
      } catch {}
    }
    const { canceled, filePath } = await dialog.showSaveDialog(windowManager.shellWindow, {
      title: 'Export Volume Provenance Diagnostics (.json)',
      defaultPath: `retune-volume-provenance-${Date.now()}.json`,
      filters: [{ name: 'JSON Diagnostics (.json)', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
    return { ok: true, filePath };
  });

  // --- Audio ---
  handleShell('retune:audio:presets', () => listAudioPresets());
  handleShell('retune:fidelity:spatial-presets', (appId) => {
    const app = appRegistry.getApp(appId);
    const profile = app ? profileManager.getActiveProfileForApp(app) : null;
    const custom = profile?.portable?.audioPreset?.fidelity?.customSpatialPresets || [];
    return listSpatialPresets(custom);
  });
  handleShell('retune:audio:get', (appId) => {
    const app = appRegistry.getApp(appId);
    if (!app) return normalizeAudioState({});
    const profile = profileManager.getActiveProfileForApp(app);
    return normalizeAudioState(profile.portable.audioPreset || {});
  });
  handleShell('retune:audio:set', (appId, patch) => {
    const app = appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown app: ${appId}`);
    const profile = profileManager.getActiveProfileForApp(app);
    const current = normalizeAudioState(profile.portable.audioPreset || {});
    let nextFidelity = current.fidelity;

    if (patch?.fidelity && typeof patch.fidelity === 'object') {
      const fp = patch.fidelity;
      if (fp.applySpatialPresetId) {
        nextFidelity = applySpatialPreset(fp.applySpatialPresetId, current.fidelity);
      } else {
        const mergedFid = {
          ...(current.fidelity || {}),
          ...fp,
          customStages: {
            ...(current.fidelity?.customStages || {}),
            ...(fp.customStages || {})
          }
        };
        // Avoid letting a stale mode override explicit composable stage edits or vice versa
        if (('restorationStage' in fp || 'spatialEnabled' in fp) && !('mode' in fp)) {
          delete mergedFid.mode;
        } else if ('mode' in fp && !('restorationStage' in fp) && !('spatialEnabled' in fp)) {
          delete mergedFid.restorationStage;
          delete mergedFid.spatialEnabled;
        }
        nextFidelity = mergedFid;
      }

      if (fp.saveSpatialPreset && fp.saveSpatialPreset.name) {
        const list = Array.isArray(nextFidelity.customSpatialPresets)
          ? [...nextFidelity.customSpatialPresets]
          : [];
        const id = fp.saveSpatialPreset.id || `user-${Date.now().toString(36)}`;
        const entry = {
          id,
          name: fp.saveSpatialPreset.name,
          description: fp.saveSpatialPreset.description || 'User Spatial 2.0 preset',
          patch: fp.saveSpatialPreset.patch || {
            harmonicsClassic: false,
            outputMode: nextFidelity.outputMode,
            width: nextFidelity.width,
            centerFocus: nextFidelity.centerFocus,
            roomSize: nextFidelity.roomSize,
            spatialIntensity: nextFidelity.spatialIntensity,
            reflectionIntensity: nextFidelity.reflectionIntensity,
            reflectionTiming: nextFidelity.reflectionTiming,
            reverbDecay: nextFidelity.reverbDecay,
            listenerDistance: nextFidelity.listenerDistance,
            spatialDepth: nextFidelity.spatialDepth,
            bassFocus: nextFidelity.bassFocus,
            monoBassHz: nextFidelity.monoBassHz
          }
        };
        const idx = list.findIndex((p) => p.id === id);
        if (idx >= 0) list[idx] = entry;
        else list.push(entry);
        nextFidelity = { ...nextFidelity, customSpatialPresets: list, spatialPresetId: id };
      } else if (fp.deleteSpatialPresetId) {
        const list = (nextFidelity.customSpatialPresets || []).filter((p) => p.id !== fp.deleteSpatialPresetId);
        nextFidelity = {
          ...nextFidelity,
          customSpatialPresets: list,
          spatialPresetId: nextFidelity.spatialPresetId === fp.deleteSpatialPresetId ? 'cinema' : nextFidelity.spatialPresetId
        };
      }
    }

    const mergedPatch = {
      ...current,
      ...patch,
      eq: patch?.eq ? { ...(current.eq || {}), ...patch.eq } : current.eq,
      fidelity: nextFidelity
    };
    const nextAudio = patch?.presetId && patch.applyPreset
      ? applyAudioPreset(patch.presetId, current)
      : normalizeAudioState({ ...mergedPatch, presetId: patch?.presetId || current.presetId || 'custom' });
    profileManager.updatePortableConfig(profile.id, { audioPreset: nextAudio });
    for (const [tabId, entry] of windowManager.tabViews) {
      if (entry.appId === appId) {
        windowManager.sendCommandToTab(tabId, 'apply-audio', nextAudio);
      }
    }
    windowManager.broadcastState();
    return nextAudio;
  });

  // --- Presence & Discord Presence Router ---
  handleShell('retune:presence:get', () => presenceManager.getStatus());
  handleShell('retune:presence:update', (patch) => {
    const res = presenceManager.updateConfig(patch || {});
    windowManager.broadcastState();
    return res;
  });
  handleShell('retune:presence:router-status', () => (discordRouter ? discordRouter.getStatus() : { globalEnabled: false, clients: [] }));
  handleShell('retune:presence:router-refresh', async () => {
    const st = discordRouter ? await discordRouter.discoverAndConnect() : { globalEnabled: false, clients: [] };
    windowManager.broadcastState();
    return st;
  });
  handleShell('retune:presence:router-set-global', (flag) => {
    const st = discordRouter ? discordRouter.setGlobalEnabled(flag) : null;
    windowManager.broadcastState();
    return st;
  });
  handleShell('retune:presence:router-update-client', (channel, patch) => {
    const st = discordRouter ? discordRouter.updateChannelConfig(channel, patch || {}) : null;
    windowManager.broadcastState();
    return st;
  });
  handleShell('retune:presence:router-set-client-ids', async (patch) => {
    const res = discordRouter ? await discordRouter.updateClientIds(patch || {}) : { ok: false, error: 'Discord router unavailable' };
    windowManager.broadcastState();
    return res;
  });
  handleShell('retune:presence:router-clear-all', () => (discordRouter ? discordRouter.clearAll() : { clearedCount: 0 }));

  // --- Retune Playlists ---
  handleShell('retune:playlists:list', () => (playlistManager ? playlistManager.listPlaylists() : []));
  handleShell('retune:playlists:create', (input) => (playlistManager ? playlistManager.createPlaylist(input || {}) : null));
  handleShell('retune:playlists:update', (id, patch) => (playlistManager ? playlistManager.updatePlaylist(id, patch || {}) : null));
  handleShell('retune:playlists:delete', (id) => (playlistManager ? playlistManager.deletePlaylist(id) : false));
  handleShell('retune:playlists:add-track', (id, track) => (playlistManager ? playlistManager.addTrack(id, track || {}) : null));
  handleShell('retune:playlists:remove-track', (id, trackId) => (playlistManager ? playlistManager.removeTrack(id, trackId) : false));
  handleShell('retune:playlists:reorder-track', (id, trackId, idx) => (playlistManager ? playlistManager.reorderTracks(id, trackId, idx) : null));
  handleShell('retune:playlists:add-ref', (plId, trkId, ref, opts) => (playlistManager ? playlistManager.addTrackReference(plId, trkId, ref, opts) : null));
  handleShell('retune:playlists:confirm-ref', (plId, trkId, provId, ok) => (playlistManager ? playlistManager.confirmTrackReference(plId, trkId, provId, ok) : null));
  handleShell('retune:playlists:export-json', (id) => (playlistManager ? playlistManager.exportPlaylistJson(id) : ''));
  handleShell('retune:playlists:export-m3u8', (id) => (playlistManager ? playlistManager.exportPlaylistM3u8(id) : ''));
  handleShell('retune:playlists:import-json', (raw) => (playlistManager ? playlistManager.importPlaylistJson(raw) : null));
  handleShell('retune:playlists:open-ref', (ref) => {
    if (!ref) return false;
    const url = ref.uri || '';
    if (/^https?:\/\//i.test(url)) {
      const targetAppId = ref.providerId || 'youtube-music';
      const tab = windowManager.openTab(targetAppId, { forceNew: false });
      const wc = windowManager.getActiveWebContents(tab?.id);
      if (wc && !wc.isDestroyed()) wc.loadURL(url);
      windowManager.layoutMetrics.overlayOpen = false;
      windowManager.relayoutViews();
      windowManager.broadcastState();
      return true;
    }
    return false;
  });

  // --- Retune Identity, Publishing & Profile Discovery ---
  handleShell('retune:identity:get', () => (identityManager ? identityManager.getIdentity() : null));
  handleShell('retune:identity:update', (patch) => (identityManager ? identityManager.updateIdentity(patch || {}) : null));
  handleShell('retune:publish:get-config', () => (profilePublisher ? profilePublisher.getConfig() : null));
  handleShell('retune:publish:update-config', (patch) => (profilePublisher ? profilePublisher.updateConfig(patch || {}) : null));
  handleShell('retune:publish:preview', (opts) => (profilePublisher ? profilePublisher.buildPublicationPreview(opts || {}) : null));
  handleShell('retune:publish:github', (opts) => (profilePublisher ? profilePublisher.publishToGitHub(opts || {}) : null));
  handleShell('retune:publish:unpublish-github', (opts) => (profilePublisher ? profilePublisher.unpublishFromGitHub(opts || {}) : null));
  handleShell('retune:publish:export-dialog', async () => {
    if (!profilePublisher) return { ok: false };
    const { canceled, filePath } = await dialog.showSaveDialog(windowManager.shellWindow, {
      title: 'Export Portable Public Profile',
      defaultPath: `${identityManager?.getIdentity()?.handle || 'retune-profile'}.retune-profile.json`,
      filters: [{ name: 'Retune Public Profile', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    return profilePublisher.exportPortableBundle(filePath);
  });
  handleShell('retune:discovery:open', (ref) => (profileDiscovery ? profileDiscovery.openProfile(ref) : null));
  handleShell('retune:discovery:bookmarks', () => (profileDiscovery ? profileDiscovery.listBookmarks() : []));
  handleShell('retune:discovery:bookmark', (ref, summary) => (profileDiscovery ? profileDiscovery.bookmarkProfile(ref, summary) : []));
  handleShell('retune:discovery:unbookmark', (ref) => (profileDiscovery ? profileDiscovery.removeBookmark(ref) : []));
  handleShell('retune:discovery:directory', () => (profileDiscovery ? profileDiscovery.listDirectoryEntries() : []));

  // --- Retune SDK Extensions, Scripts & Community Packages ---
  handleShell('retune:extensions:list', () => ({
    plugins: extensionManager.listPlugins(),
    scripts: extensionManager.listScripts()
  }));
  handleShell('retune:extensions:toggle-plugin', (id, enabled, opts) => {
    const res = extensionManager.setPluginEnabled(id, enabled, opts);
    for (const app of appRegistry.listApps()) {
      windowManager.syncAppConfigToTabs(app.id);
    }
    return res;
  });
  handleShell('retune:extensions:install-local-dialog', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Install Local Retune Plugin Directory',
      properties: ['openDirectory']
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const plugin = extensionManager.registerLocalPluginDir(filePaths[0], { enable: false });
    return { ok: true, plugin };
  });
  handleShell('retune:extensions:remove-plugin', (id) => {
    const ok = extensionManager.removePlugin(id);
    for (const app of appRegistry.listApps()) {
      windowManager.syncAppConfigToTabs(app.id);
    }
    return ok;
  });
  handleShell('retune:scripts:save', (input) => {
    const script = extensionManager.saveScript(input);
    for (const appId of script.targetApps) {
      windowManager.syncAppConfigToTabs(appId);
    }
    return script;
  });
  handleShell('retune:scripts:toggle', (id, enabled) => {
    const script = extensionManager.setScriptEnabled(id, enabled);
    for (const appId of script.targetApps) {
      windowManager.syncAppConfigToTabs(appId);
    }
    return script;
  });
  handleShell('retune:scripts:delete', (id) => {
    const ok = extensionManager.deleteScript(id);
    for (const app of appRegistry.listApps()) {
      windowManager.syncAppConfigToTabs(app.id);
    }
    return ok;
  });

  handleShell('retune:packages:indexes', () => packageManager.listIndexes());
  handleShell('retune:packages:add-index', (input) => packageManager.addIndex(input));
  handleShell('retune:packages:fetch-index', (indexId) => packageManager.fetchIndexPackages(indexId));
  handleShell('retune:packages:preview', (source) => packageManager.previewPackage(source));
  handleShell('retune:packages:install', async (source, opts) => {
    const installed = await packageManager.installPackage(source, opts);
    if (installed.packageType === 'plugin' && installed.installPath) {
      extensionManager.registerLocalPluginDir(installed.installPath, { enable: false });
    }
    return installed;
  });
  handleShell('retune:packages:rollback', (pkgId) => packageManager.rollbackPackage(pkgId));
  handleShell('retune:packages:installed', () => packageManager.listInstalled());

  // --- Diagnostics, Safe Mode & Recovery ---
  handleShell('retune:diagnostics:get', () => ({
    ...diagnostics.buildReport({
      nativeStatus: getNativeStatus(),
      safeMode: workspaceStore.getSnapshot().prefs.safeMode,
      tabsCount: workspaceStore.getActiveWorkspace().tabs.length,
      extensionsCount:
        extensionManager.listPlugins().filter((p) => p.enabled).length +
        extensionManager.listScripts().filter((s) => s.enabled).length
    }),
    capabilityMatrix: getCapabilityMatrix()
  }));
  handleShell('retune:safe-mode:toggle', (flag) => windowManager.setSafeMode(flag));
  handleShell('retune:recovery:restore-official', (appId) => windowManager.restoreOfficialInterface(appId));

  // --- Chromium Extensions (MV2 & MV3, Isolated & App-Scoped) ---
  handleShell('retune:crx:list', () => (chromiumExtManager ? chromiumExtManager.listExtensions() : []));
  handleShell('retune:crx:install-dir-dialog', async () => {
    if (!chromiumExtManager) return { ok: false, error: 'Chromium extension subsystem unavailable.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Load Unpacked Chromium Extension (MV2 / MV3)',
      properties: ['openDirectory']
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const extension = chromiumExtManager.installFromDirectory(filePaths[0]);
      windowManager.broadcastState();
      return { ok: true, extension };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to load unpacked extension.' };
    }
  });
  handleShell('retune:crx:install-archive-dialog', async () => {
    if (!chromiumExtManager) return { ok: false, error: 'Chromium extension subsystem unavailable.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Install Chromium Extension Package (.zip / .crx)',
      properties: ['openFile'],
      filters: [{ name: 'Chromium Extension Packages (.zip, .crx)', extensions: ['zip', 'crx'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const extension = chromiumExtManager.installFromArchive(filePaths[0]);
      windowManager.broadcastState();
      return { ok: true, extension };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to install extension archive.' };
    }
  });
  handleShell('retune:crx:install-path', (sourcePath, opts) => {
    if (!chromiumExtManager) return { ok: false, error: 'Unavailable' };
    const isDir = fs.existsSync(sourcePath) && fs.statSync(sourcePath).isDirectory();
    const ext = isDir
      ? chromiumExtManager.installFromDirectory(sourcePath, opts)
      : chromiumExtManager.installFromArchive(sourcePath, opts);
    if (ext.enabled && chromiumExtHost) {
      chromiumExtHost.startExtension(ext.id);
      for (const appId of ext.allowedAppIds || []) {
        windowManager.syncAppConfigToTabs(appId);
      }
    }
    windowManager.broadcastState();
    return { ok: true, extension: ext };
  });
  const syncCrxTabsForExt = (ext) => {
    if (!chromiumExtHost) return;
    const safeMode = workspaceStore.getSnapshot().prefs.safeMode;
    chromiumExtHost.syncExtensions(safeMode);
    for (const [, e] of windowManager.tabViews) {
      if (!e.view || e.view.webContents.isDestroyed()) continue;
      if (!safeMode && chromiumExtManager.isExtensionAuthorizedForApp(ext.id, e.appId)) {
        const app = appRegistry.getApp(e.appId);
        if (app) {
          chromiumExtHost.injectMatchingContentScripts(e.view.webContents, app, safeMode).catch(() => {});
        }
      } else {
        e.view.webContents
          .executeJavaScript(`window.__retuneCrxRunner?.clearInjected(${JSON.stringify(ext.id)})`, true)
          .catch(() => {});
      }
    }
  };

  handleShell('retune:crx:set-enabled', (extId, flag) => {
    if (!chromiumExtManager) return null;
    const ext = chromiumExtManager.setEnabled(extId, flag);
    syncCrxTabsForExt(ext);
    windowManager.broadcastState();
    return ext;
  });
  handleShell('retune:crx:set-apps', (extId, allowedAppIds) => {
    if (!chromiumExtManager) return null;
    const ext = chromiumExtManager.setAppAssignment(extId, allowedAppIds);
    syncCrxTabsForExt(ext);
    windowManager.broadcastState();
    return ext;
  });
  handleShell('retune:crx:set-app-disabled', (extId, appId, disabled) => {
    if (!chromiumExtManager) return null;
    const ext = chromiumExtManager.setAppDisabled(extId, appId, disabled);
    syncCrxTabsForExt(ext);
    windowManager.broadcastState();
    return ext;
  });
  handleShell('retune:crx:grant-app', (extId, appId) => {
    if (!chromiumExtManager) return null;
    const ext = chromiumExtManager.grantAppAccess(extId, appId);
    syncCrxTabsForExt(ext);
    windowManager.broadcastState();
    return ext;
  });
  handleShell('retune:crx:revoke-app', (extId, appId) => {
    if (!chromiumExtManager) return null;
    const ext = chromiumExtManager.revokeAppAccess(extId, appId);
    syncCrxTabsForExt(ext);
    windowManager.broadcastState();
    return ext;
  });
  handleShell('retune:crx:set-access-mode', (extId, accessMode) => {
    if (!chromiumExtManager) return null;
    const ext = chromiumExtManager.setAccessMode(extId, accessMode);
    syncCrxTabsForExt(ext);
    windowManager.broadcastState();
    return ext;
  });

  // --- Retune Fidelity (Local Neural & Spatial Audio) ---
  handleShell('retune:fidelity:models', () => ({
    models: fidelityModels.listModels(),
    hardware: fidelityModels.getHardwareCapabilities()
  }));
  handleShell('retune:fidelity:install-model', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Install Local Retune Fidelity Model (.json)',
      properties: ['openFile'],
      filters: [{ name: 'Retune Fidelity Model (.json)', extensions: ['json'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const model = fidelityModels.installFromFile(filePaths[0]);
      windowManager.broadcastState();
      return { ok: true, model };
    } catch (err) {
      return { ok: false, error: err?.message || 'Model verification failed.' };
    }
  });
  handleShell('retune:fidelity:remove-model', (modelId) => {
    const ok = fidelityModels.removeModel(modelId);
    windowManager.broadcastState();
    return { ok };
  });
  handleShell('retune:fidelity:diagnostics', async (tabId) => {
    const wc = windowManager.getActiveWebContents(tabId);
    if (!wc || wc.isDestroyed()) return null;
    try {
      return await wc.executeJavaScript('window.__retuneAudioEngine?.getDiagnostics?.() || null', true);
    } catch {
      return null;
    }
  });
  handleShell('retune:crx:remove', (extId) => {
    chromiumExtHost?.stopExtension(extId);
    const ok = chromiumExtManager ? chromiumExtManager.removeExtension(extId) : false;
    windowManager.broadcastState();
    return ok;
  });
  handleShell('retune:crx:trigger-action', (extId, tabId) => chromiumExtHost?.openPopup(extId, tabId));
  handleShell('retune:crx:open-options', (extId) => chromiumExtHost?.openOptions(extId));

  // --- Secondary Window, Cross-Window Drag & Immersive Pill Scoped IPCs ---
  const resolveSecondaryWindowSender = (event) => {
    for (const [windowId, sec] of windowManager.secondaryWindows) {
      if (sec?.win && !sec.win.isDestroyed() && sec.win.webContents.id === event.sender.id) {
        return { windowId, sec };
      }
    }
    return null;
  };
  const assertDragSender = (event) => {
    const shellId = windowManager?.shellWindow?.webContents?.id;
    if (shellId && event.sender.id === shellId) return 'main';
    const secHit = resolveSecondaryWindowSender(event);
    if (secHit) return secHit.windowId;
    throw new Error('Unauthorized drag IPC sender.');
  };
  const assertImmersivePillSender = (event) => {
    const pillId = windowManager?.immersiveEdgeReveal?.pillWin?.webContents?.id;
    if (!pillId || event.sender.id !== pillId) {
      throw new Error('Unauthorized immersive pill IPC sender.');
    }
  };

  ipcMain.handle('retune-detached:return-to-workspace', (event) => {
    const hit = resolveSecondaryWindowSender(event);
    if (!hit) return null;
    return windowManager.reattachWindowTabsToWorkspace(hit.windowId);
  });
  ipcMain.handle('retune-secondary:switch-tab', (event, tabId) => {
    const hit = resolveSecondaryWindowSender(event);
    if (!hit) return false;
    return windowManager.switchSecondaryTab(hit.windowId, tabId);
  });
  ipcMain.handle('retune-secondary:close-tab', (event, tabId) => {
    const hit = resolveSecondaryWindowSender(event);
    if (!hit || !hit.sec.tabIds.includes(tabId)) return null;
    return windowManager.closeTab(tabId);
  });
  ipcMain.handle('retune-secondary:reorder-tab', (event, tabId, targetIndex) => {
    const hit = resolveSecondaryWindowSender(event);
    if (!hit) return false;
    return windowManager.reorderSecondaryTab(hit.windowId, tabId, targetIndex);
  });

  ipcMain.handle('retune:drag:start', (event, payload) => {
    const senderWinId = assertDragSender(event);
    return windowManager.tabDragCoordinator.startCrossWindowDrag({
      ...(payload || {}),
      sourceWindowId: payload?.sourceWindowId || senderWinId
    });
  });
  ipcMain.on('retune:drag:update', (event, payload) => {
    assertDragSender(event);
    windowManager.tabDragCoordinator.updateDragAtPoint(payload);
  });
  ipcMain.handle('retune:drag:complete', (event) => {
    assertDragSender(event);
    return windowManager.tabDragCoordinator.completeDrag();
  });
  ipcMain.handle('retune:drag:cancel', (event) => {
    assertDragSender(event);
    return windowManager.tabDragCoordinator.cancelDrag();
  });

  ipcMain.handle('retune-immersive:return-workspace', (event) => {
    assertImmersivePillSender(event);
    return windowManager.returnToWorkspace();
  });
  ipcMain.handle('retune-immersive:open-launcher', (event) => {
    assertImmersivePillSender(event);
    windowManager.immersiveEdgeReveal?.onOpenLauncher?.();
    return true;
  });
  ipcMain.on('retune-immersive:hover', (event, flag) => {
    assertImmersivePillSender(event);
    windowManager.immersiveEdgeReveal?.setHover(flag);
  });
  ipcMain.on('retune-immersive:focus', (event, flag) => {
    assertImmersivePillSender(event);
    windowManager.immersiveEdgeReveal?.setFocus(flag);
  });

  // --- Retune Mini Player IPCs (Mini-Player-Window Scoped) ---
  ipcMain.handle('retune-mini:state', (event) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.getState() : null;
  });
  ipcMain.handle('retune-mini:set-mode', (event, mode) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.setMode(mode) : null;
  });
  ipcMain.handle('retune-mini:set-preset', (event, presetId, opts) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.setPreset(presetId, opts || {}) : null;
  });
  ipcMain.handle('retune-mini:set-modules', (event, patch) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.setModules(patch || {}) : null;
  });
  ipcMain.handle('retune-mini:set-lyrics-placement', (event, placement) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.setLyricsPlacement(placement) : null;
  });
  ipcMain.handle('retune-mini:set-aspect-lock', (event, flag) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.setAspectLock(flag) : null;
  });
  ipcMain.handle('retune-mini:set-video-badge', (event, mode) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.setVideoBadgeMode(mode) : null;
  });
  ipcMain.handle('retune-mini:set-smart', (event, flag) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.setSmartMode(flag) : null;
  });
  ipcMain.handle('retune-mini:set-proportions', (event, patch) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.setPaneProportions(patch || {}) : null;
  });
  ipcMain.handle('retune-mini:bring-here', (event) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.bringToCurrentDisplay() : null;
  });
  ipcMain.handle('retune-mini:fit-size', (event) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.fitPresetSize() : null;
  });
  ipcMain.handle('retune-mini:set-aot', (event, flag) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.setAlwaysOnTop(flag) : null;
  });
  ipcMain.handle('retune-mini:control', (event, action, payload) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.dispatchControl(action, payload || {}) : null;
  });
  ipcMain.on('retune-mini:video-signal', (event, signal) => {
    assertMiniPlayerSender(event, windowManager);
    miniPlayerManager?.relaySignalFromMini?.(signal);
  });
  ipcMain.handle('retune-mini:return-to-app', (event) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.returnToApp() : false;
  });
  ipcMain.handle('retune-mini:close', (event) => {
    assertMiniPlayerSender(event, windowManager);
    return miniPlayerManager ? miniPlayerManager.close() : null;
  });

  // --- Narrow Guest App IPCs (App-, Origin-, and Frame-Scoped) ---
  const resolveAuthorizedGuest = (event, opts) => authorizeGuestEvent(event, windowManager, opts);

  ipcMain.on('retune-app:mini-video-signal', (event, signal) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !isPlainObject(signal)) return;
    miniPlayerManager?.relaySignalFromGuest?.(ctx.tabId, signal);
  });
  ipcMain.on('retune-app:mini-video-status', (event, status) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !isPlainObject(status)) return;
    miniPlayerManager?.updateVideoStatus?.(ctx.tabId, status);
  });

  ipcMain.handle('retune-app:bootstrap', (event) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !ctx.app) return null;
    return windowManager._buildBootstrapConfigForApp(ctx.app);
  });

  ipcMain.on('retune-app:activity', (event, activity) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !isPlainObject(activity)) return;
    windowManager.recordTabActivity?.(ctx.tabId, activity);
  });

  ipcMain.handle('retune-app:toggle-mini-player', (event) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !miniPlayerManager) return null;
    return miniPlayerManager.toggle({ tabId: ctx.tabId });
  });

  ipcMain.handle('retune-app:open-studio', (event) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return false;
    windowManager.sendShellAction('open-inspector-studio');
    return true;
  });

  ipcMain.handle('retune-app:open-resonance-studio', (event) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return false;
    windowManager.sendShellAction('open-resonance-studio');
    return true;
  });

  ipcMain.handle('retune-app:open-playlists', (event) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return false;
    windowManager.sendShellAction('open-playlists');
    return true;
  });

  ipcMain.handle('retune-app:restore-official', (event) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return false;
    windowManager.restoreOfficialInterface(ctx.appId);
    return true;
  });

  ipcMain.on('retune-app:diagnostics', (event, report) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !isPlainObject(report)) return;
    diagnostics.recordAdapterReport(ctx.tabId, report);
    if (windowManager.shellWindow && !windowManager.shellWindow.isDestroyed()) {
      windowManager.shellWindow.webContents.send('retune:diagnostics-updated', {
        tabId: ctx.tabId,
        report
      });
    }
  });

  ipcMain.handle('retune-app:save-studio-layout', (event, studioLayout) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !ctx.app || !isPlainObject(studioLayout) || hasForbiddenObjectKeys(studioLayout)) return false;
    const profile = profileManager.getActiveProfileForApp(ctx.app);
    const currentPreset = profile?.portable?.layoutPreset || 'retune-canvas';
    const hasRegionOrElementEdits = Boolean(
      (studioLayout?.regions && Object.keys(studioLayout.regions).length > 0) ||
      (Array.isArray(studioLayout?.elementRules) && studioLayout.elementRules.length > 0)
    );
    const nextPreset = (currentPreset === 'retune-canvas' || !hasRegionOrElementEdits)
      ? currentPreset
      : 'custom';
    profileManager.updatePortableConfig(profile.id, {
      layoutPreset: nextPreset,
      studioLayout: normalizeStudioLayout(studioLayout || {}, profile?.portable?.studioLayout)
    });
    windowManager.broadcastState();
    return true;
  });

  ipcMain.handle('retune-app:update-stage', (event, stagePatch) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !ctx.app || !isPlainObject(stagePatch) || hasForbiddenObjectKeys(stagePatch)) return false;
    const profile = profileManager.getActiveProfileForApp(ctx.app);
    const curLayout = normalizeStudioLayout(profile?.portable?.studioLayout || {});
    profileManager.updatePortableConfig(profile.id, {
      studioLayout: { stage: normalizeStageConfig(stagePatch, curLayout.stage) }
    });
    windowManager.broadcastState();
    return true;
  });

  ipcMain.handle('retune-app:save-presentation-prefs', (event, patch) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !isPlainObject(patch) || hasForbiddenObjectKeys(patch)) return false;
    workspaceStore.updatePrefs({ presentation: patch });
    windowManager.syncAllTabsConfig?.();
    windowManager.broadcastState();
    return true;
  });

  ipcMain.handle('retune-app:add-track-playlist', (event, track) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !playlistManager || !isPlainObject(track) || hasForbiddenObjectKeys(track)) return { ok: false };
    const added = playlistManager.addTrackFromPlayback({
      ...track,
      providerId: ctx.appId || track.providerId || 'youtube-music'
    });
    windowManager.broadcastState();
    return { ok: true, ...added };
  });

  ipcMain.handle('retune-app:sync-audio-state', (event, audioState) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !ctx.app || !isPlainObject(audioState) || hasForbiddenObjectKeys(audioState)) return false;
    const profile = profileManager.getActiveProfileForApp(ctx.app);
    const normalized = normalizeAudioState(audioState);
    profileManager.updatePortableConfig(profile.id, { audioPreset: normalized });
    // Propagate to sibling tabs of the same app without bouncing back to sender
    for (const [tabId, entry] of windowManager.tabViews) {
      if (entry.appId === ctx.appId && entry.webContentsId !== event.sender.id) {
        windowManager.sendCommandToTab(tabId, 'apply-audio', normalized);
      }
    }
    windowManager.broadcastState();
    return normalized;
  });

  ipcMain.handle('retune-app:sync-theme-state', (event, ytmTheme) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !ctx.app || !isPlainObject(ytmTheme) || hasForbiddenObjectKeys(ytmTheme)) return false;
    const profile = profileManager.getActiveProfileForApp(ctx.app);
    const patchTokens = { ...(profile.portable.themeTokens || {}) };
    if (typeof ytmTheme.primary === 'string') patchTokens['--retune-accent'] = ytmTheme.primary;
    if (typeof ytmTheme.secondary === 'string') patchTokens['--retune-accent-2'] = ytmTheme.secondary;
    if (typeof ytmTheme.bg === 'string') patchTokens['--retune-bg'] = ytmTheme.bg;
    profileManager.updatePortableConfig(profile.id, {
      themeTokens: patchTokens,
      ytmThemeState: ytmTheme
    });
    windowManager.broadcastState();
    return true;
  });

  ipcMain.handle('retune-app:plugin-storage-get', (event, pluginId, key) => {
    const ctx = resolveAuthorizedGuest(event);
    const cleanPluginId = assertValidString(pluginId, 80);
    const cleanKey = assertValidString(key, 128);
    if (!ctx || !cleanPluginId || !cleanKey) return null;
    return extensionManager.getPluginStorage(`${ctx.appId}:${cleanPluginId}`, cleanKey);
  });

  ipcMain.handle('retune-app:plugin-storage-set', (event, pluginId, key, val) => {
    const ctx = resolveAuthorizedGuest(event);
    const cleanPluginId = assertValidString(pluginId, 80);
    const cleanKey = assertValidString(key, 128);
    if (!ctx || !cleanPluginId || !cleanKey || hasForbiddenObjectKeys(val)) return false;
    return extensionManager.setPluginStorage(`${ctx.appId}:${cleanPluginId}`, cleanKey, val);
  });

  // --- Universal Guest Playback Telemetry (non-YTM providers) & Transcript IPC ---
  const sanitizeTelemetryUrl = (raw) => {
    const s = String(raw || '').trim();
    return /^https?:\/\//i.test(s) ? s.slice(0, 512) : '';
  };
  ipcMain.on('retune-app:playback-update', (event, rawSnap) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !ctx.app || !isPlainObject(rawSnap)) return;
    const title = String(rawSnap.title || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!title) {
      presenceManager.clearTab(ctx.tabId);
      miniPlayerManager?.clearTab?.(ctx.tabId);
      return;
    }
    const sanitized = {
      providerId: ctx.app.adapterId || ctx.app.id,
      providerName: String(rawSnap.providerName || ctx.app.name || 'Media').slice(0, 64),
      trackId: String(rawSnap.trackId || '').slice(0, 64),
      title,
      artist: String(rawSnap.artist || '').slice(0, 140),
      album: String(rawSnap.album || '').slice(0, 140),
      artworkUrl: sanitizeTelemetryUrl(rawSnap.artworkUrl),
      listenUrl: sanitizeTelemetryUrl(rawSnap.listenUrl),
      status: ['playing', 'paused', 'buffering', 'idle'].includes(rawSnap.status) ? rawSnap.status : 'paused',
      mediaType: rawSnap.mediaType === 'video' ? 'video' : 'audio',
      isVideo: Boolean(rawSnap.isVideo || rawSnap.mediaType === 'video'),
      isLive: Boolean(rawSnap.isLive),
      contentKind: String(rawSnap.contentKind || 'mixed').slice(0, 24),
      durationMs: Math.max(0, Number.isFinite(Number(rawSnap.durationMs)) ? Number(rawSnap.durationMs) : 0),
      positionMs: Math.max(0, Number.isFinite(Number(rawSnap.positionMs)) ? Number(rawSnap.positionMs) : 0),
      isPlaying: Boolean(rawSnap.isPlaying)
    };
    presenceManager.ingestPlayback(ctx.tabId, ctx.app, sanitized);
    miniPlayerManager?.updatePlayback?.(ctx.tabId, ctx.app, sanitized);
  });
  ipcMain.on('retune-app:playback-clear', (event) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return;
    presenceManager.clearTab(ctx.tabId);
    miniPlayerManager?.clearTab?.(ctx.tabId);
  });
  ipcMain.handle('retune-app:lyrics-search-lrclib', async (event, opts) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || (opts !== undefined && !isPlainObject(opts))) return { ok: false, results: [] };
    try {
      const results = await searchLrclibCandidates(opts || {});
      return { ok: true, results };
    } catch (err) {
      return { ok: false, error: err?.message || 'LRCLIB search failed', results: [] };
    }
  });
  ipcMain.handle('retune-app:lyrics-get-lrclib', async (event, opts) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !isPlainObject(opts)) return { ok: false, record: null };
    try {
      const record = await getLrclibRecord(opts);
      return { ok: true, record };
    } catch (err) {
      return { ok: false, error: err?.message || 'LRCLIB get failed', record: null };
    }
  });
  ipcMain.handle('retune-app:lyrics-version-get', (event, recordingKey) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !lyricsVersionStore) {
      return { selected: null, versions: [], canRestoreOriginal: false, canRestorePrevious: false };
    }
    const meta = lyricsVersionStore.getMeta
      ? lyricsVersionStore.getMeta(recordingKey)
      : { selected: lyricsVersionStore.getSelectedVersion(recordingKey), versions: lyricsVersionStore.listVersions(recordingKey), originalVersionId: null, previousVersionId: null };
    const selId = meta.selected?.versionId || null;
    return {
      selected: meta.selected,
      versions: meta.versions,
      canRestoreOriginal: Boolean(meta.originalVersionId && meta.originalVersionId !== selId),
      canRestorePrevious: Boolean(meta.previousVersionId && meta.previousVersionId !== selId)
    };
  });
  ipcMain.handle('retune-app:lyrics-version-save', (event, recordingKey, record, opts) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !lyricsVersionStore) return { ok: false, error: 'Version store unavailable.' };
    return lyricsVersionStore.saveSelectedVersion(recordingKey, record || {}, opts || {});
  });
  ipcMain.handle('retune-app:lyrics-version-restore', (event, recordingKey, mode = 'original') => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !lyricsVersionStore) return { ok: false, selected: null };
    const rec = mode === 'previous' && lyricsVersionStore.restorePreviousVersion
      ? lyricsVersionStore.restorePreviousVersion(recordingKey)
      : lyricsVersionStore.restoreOriginalVersion(recordingKey);
    return { ok: Boolean(rec), selected: rec };
  });
  ipcMain.handle('retune-app:lyrics-offset-get', (event, recordingKey, revisionHash = '') => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !lyricsVersionStore?.getPresentationOffset) return { ok: false, offsetMs: 0 };
    return { ok: true, offsetMs: lyricsVersionStore.getPresentationOffset(recordingKey, revisionHash) };
  });
  ipcMain.handle('retune-app:lyrics-offset-set', (event, recordingKey, revisionHash = '', offsetMs = 0) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !lyricsVersionStore?.setPresentationOffset) return { ok: false, offsetMs: 0 };
    const saved = lyricsVersionStore.setPresentationOffset(recordingKey, revisionHash, offsetMs);
    if (miniPlayerManager?.playback) {
      miniPlayerManager.playback.lyricsOffsetMs = saved;
      miniPlayerManager.pushState?.();
    }
    return { ok: true, offsetMs: saved };
  });
  ipcMain.handle('retune-app:lyrics-parse-import', (event, input, meta) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return { ok: false, valid: false, errors: ['Unauthorized sender.'], warnings: [], lines: [] };
    try {
      return autoDetectAndParseLyrics(input, meta || {});
    } catch (err) {
      return { ok: false, valid: false, errors: [err?.message || 'Parse error.'], warnings: [], lines: [] };
    }
  });
  ipcMain.handle('retune-app:lyrics-import-dialog', async (event, meta) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return { ok: false, errors: ['Unauthorized sender.'] };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Import Lyrics (.lrc, .elrc, .yaml, .ttml, .txt, .json)',
      properties: ['openFile'],
      filters: [{ name: 'Lyrics & Timing Files', extensions: ['lrc', 'elrc', 'yaml', 'yml', 'ttml', 'xml', 'txt', 'json'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const fp = filePaths[0];
    const stat = fs.statSync(fp);
    if (stat.size > 2 * 1024 * 1024) {
      return { ok: false, errors: ['File exceeds 2 MiB safe lyrics limit.'] };
    }
    const raw = fs.readFileSync(fp, 'utf8');
    const parsed = autoDetectAndParseLyrics(raw, { ...(meta || {}), filename: path.basename(fp) });
    return { ...parsed, filename: path.basename(fp), raw };
  });
  ipcMain.handle('retune-app:lyrics-compare', (event, curLines, candLines) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return null;
    return compareLyricVersions(Array.isArray(curLines) ? curLines : [], Array.isArray(candLines) ? candLines : []);
  });
  ipcMain.handle('retune-app:open-lyrics-studio', (event, initialPayload) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return false;
    windowManager.sendShellAction('open-lyrics-studio', initialPayload || {});
    return true;
  });
  ipcMain.on('retune-app:lyrics-source-broadcast', (event, detail) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !detail || typeof detail !== 'object') return;
    if (miniPlayerManager?.playback) {
      miniPlayerManager.playback.lyricsSourceLabel = String(detail.sourceLabel || '').slice(0, 64);
      miniPlayerManager.playback.lyricsSyncType = String(detail.syncType || 'none').slice(0, 20);
      miniPlayerManager.playback.lyricsProvenance = String(detail.provenance || '').slice(0, 40);
      miniPlayerManager.pushState?.();
    }
  });
  ipcMain.handle('retune-app:transcript-cache-get', (event, videoKey) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !transcriptCacheStore) return null;
    return transcriptCacheStore.get(videoKey);
  });
  ipcMain.handle('retune-app:transcript-cache-save', (event, videoKey, record) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !transcriptCacheStore) return null;
    return transcriptCacheStore.save(videoKey, record || {});
  });
  ipcMain.handle('retune-app:syllable-transcribe-pcm', async (event, payload) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !resonanceRuntime) return { ok: false, error: 'Transcription runtime unavailable.' };
    try {
      const rawMono = payload?.mono;
      if (!rawMono || (!ArrayBuffer.isView(rawMono) && !Array.isArray(rawMono))) {
        return { ok: false, error: 'No PCM buffer provided.' };
      }
      const mono = rawMono instanceof Float32Array ? rawMono : Float32Array.from(rawMono);
      const sr = Math.max(8000, Math.min(48000, Math.round(Number(payload?.sampleRate) || 16000)));
      const maxSamples = sr * 30; // Bound explicit user transcription chunk <= 30s
      const bounded = mono.length > maxSamples ? mono.subarray(mono.length - maxSamples) : mono;
      if (bounded.length < sr) {
        return { ok: false, error: 'Need at least 1 second of playable audio.' };
      }
      const rep = await resonanceRuntime.transcribePcm({
        mono: bounded,
        sampleRate: sr,
        language: String(payload?.language || 'auto').slice(0, 12)
      });
      const offMs = Math.max(0, Math.round(Number(payload?.startOffsetMs) || 0));
      const lines = (rep.segments || []).map((seg, i) => ({
        id: `tr-${i + 1}`,
        startMs: seg.startMs + offMs,
        endMs: seg.endMs + offMs,
        text: seg.text,
        confidence: seg.confidence,
        timingState: 'verified',
        provenance: 'whisper-local-asr',
        words: []
      }));
      return { ok: true, ...rep, lines };
    } catch (err) {
      return { ok: false, error: err?.message || 'Local transcription failed' };
    }
  });

  // --- Guest Resonance Audio PCM Processing & Protected Media ---
  ipcMain.on('retune-app:resonance-protected-media', (event, flag) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !resonanceRuntime) return;
    resonanceRuntime.setProtectedMedia(Boolean(flag));
  });

  ipcMain.handle('retune-app:resonance-reset-buffers', async (event, opts) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return false;
    const trackSig = `${ctx.appId}:${ctx.tabId}`;
    audioRulesEngine?.resetForTrack?.(trackSig);
    if (resonanceRuntime) {
      const nextEpoch = Number.isFinite(Number(opts?.epoch)) ? Number(opts.epoch) : null;
      const streamId = opts?.streamId ? String(opts.streamId) : `tab-${ctx.tabId}`;
      await resonanceRuntime.resetBuffers(nextEpoch, streamId);
    }
    return true;
  });

  ipcMain.handle('retune-app:resonance-get-active-map', (event, trackIdentity) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !audioMapManager) return null;
    const hits = audioMapManager.findForRecording(trackIdentity || {});
    const best = Array.isArray(hits) ? (hits.find((h) => h.match?.autoApply) || hits[0]) : null;
    return best?.map || null;
  });

  ipcMain.handle('retune-app:syllable-status', (event) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx) return { ok: false, modelInstalled: false, backend: 'none', hardwareReady: false, cudaAvailable: false };
    const model = resonanceModelManager?.getModelById?.('wav2vec2-base-960h') || null;
    const modelInstalled = Boolean(model?.installed && model?.installedPath);
    // Zero-AI guarantee: never spawn retune-neural.exe when aligner model is not installed!
    if (!modelInstalled) {
      return {
        ok: true,
        modelId: 'wav2vec2-base-960h',
        modelInstalled: false,
        modelPath: null,
        modelSha256: null,
        backend: 'none',
        hardwareReady: false,
        cudaAvailable: false
      };
    }
    const hw = resonanceRuntime?.lastHardware || null;
    const backend = hw?.defaultBackend || resonanceRuntime?.metrics?.effectiveBackend || 'cpu';
    return {
      ok: true,
      modelId: 'wav2vec2-base-960h',
      modelInstalled: true,
      modelPath: model.installedPath,
      modelSha256: model.sha256 || null,
      backend,
      hardwareReady: Boolean(hw?.ok),
      cudaAvailable: Boolean(hw?.cudaAvailable || hw?.backends?.some((b) => b.id === 'onnxruntime-cuda' && b.runnable))
    };
  });

  ipcMain.handle('retune-app:syllable-get-cached', (event, keyParams) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !syllableAlignerManager) return null;
    return syllableAlignerManager.getCachedAlignment(keyParams || {});
  });

  ipcMain.handle('retune-app:syllable-align-pcm', async (event, payload) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !syllableAlignerManager || !resonanceRuntime) {
      return { ok: false, error: 'Syllable aligner unavailable.' };
    }
    try {
      const sr = Math.max(8000, Number(payload?.sampleRate) || 16000);
      const monoRaw = payload?.mono;
      const mono = monoRaw instanceof Float32Array
        ? monoRaw
        : ArrayBuffer.isView(monoRaw)
          ? new Float32Array(monoRaw.buffer.slice(monoRaw.byteOffset, monoRaw.byteOffset + monoRaw.byteLength))
          : Array.isArray(monoRaw)
            ? Float32Array.from(monoRaw)
            : null;
      if (!mono || mono.length < sr) {
        return { ok: false, error: 'Insufficient buffered audio for alignment.' };
      }
      const windowOffsetMs = Math.max(0, Math.round(Number(payload?.windowOffsetMs) || 0));
      const windowDurMs = Math.round((mono.length / sr) * 1000);
      const windowEndMs = windowOffsetMs + windowDurMs;
      const srcLines = Array.isArray(payload?.lines) ? payload.lines : [];
      const existingArr = Array.isArray(payload?.existingLines) ? payload.existingLines : [];

      const model = resonanceModelManager?.getModelById?.('wav2vec2-base-960h') || null;
      if (!model?.installed || !model?.installedPath) {
        return { ok: false, modelMissing: true, error: 'CTC aligner model (wav2vec2-base-960h.onnx) is not installed.' };
      }

      // Select only lines that overlap the captured audio window (and aren't already human-verified)
      const targetIndices = [];
      const shiftedLines = [];
      for (let i = 0; i < srcLines.length; i += 1) {
        const ln = srcLines[i];
        const prev = existingArr[i];
        if (prev?.verifiedByHuman) continue;
        const sMs = Math.max(0, Math.round(Number(ln.startMs ?? (ln.time != null ? ln.time * 1000 : 0)) || 0));
        const nextLn = srcLines[i + 1];
        const eMs = Math.max(
          sMs + 400,
          Math.round(Number(ln.endMs ?? (nextLn?.startMs ?? (nextLn?.time != null ? nextLn.time * 1000 : sMs + 4000))) || (sMs + 4000))
        );
        // Only align lines substantially inside the captured PCM window
        if (sMs >= windowOffsetMs - 500 && Math.min(eMs, sMs + 6000) <= windowEndMs + 250) {
          targetIndices.push(i);
          shiftedLines.push({
            id: String(ln.id || `line-${i + 1}`),
            startMs: Math.max(0, sMs - windowOffsetMs),
            endMs: Math.max(400, Math.min(windowDurMs, eMs - windowOffsetMs)),
            text: String(ln.text || ''),
            participantId: String(ln.participantId || 'lead')
          });
        }
      }

      if (shiftedLines.length === 0) {
        return { ok: true, skipped: true, reason: 'No lyric lines inside current buffered window.', lines: existingArr };
      }

      // Crop alignment strictly to the minimal bounding region of unaligned target lines
      // instead of running wav2vec2 over an entire 30-second rolling buffer every tick.
      const cropMinMs = Math.max(windowOffsetMs, Math.min(...shiftedLines.map((l) => l.startMs + windowOffsetMs)) - 500);
      const cropMaxMs = Math.min(windowEndMs, Math.max(...shiftedLines.map((l) => l.endMs + windowOffsetMs)) + 600);
      const sliceAudio = (buf, bufSr, bufOffMs, reqS, reqE) => {
        const sIdx = Math.max(0, Math.floor(((reqS - bufOffMs) / 1000) * bufSr));
        const eIdx = Math.min(buf.length, Math.ceil(((reqE - bufOffMs) / 1000) * bufSr));
        if (eIdx - sIdx < Math.round(bufSr * 0.8)) {
          return { mono: buf, offsetMs: bufOffMs, durationMs: Math.round((buf.length / bufSr) * 1000) };
        }
        const sub = buf.subarray(sIdx, eIdx);
        return {
          mono: sub,
          offsetMs: bufOffMs + Math.round((sIdx / bufSr) * 1000),
          durationMs: Math.round((sub.length / bufSr) * 1000)
        };
      };

      // Prefer pre-fader isolated vocals from the active neural worker (works even when user has muted vocals!),
      // falling back to anti-aliased original-mix if unavailable or lower confidence.
      let usedVocalSource = 'original-mix';
      let usedSliceDurMs = 0;
      let rawAlign = null;
      let isoWin = null;
      if (resonanceRuntime.state === 'active' && !resonanceRuntime._loadingModel && typeof resonanceRuntime.getIsolatedVocalWindow === 'function') {
        isoWin = await resonanceRuntime.getIsolatedVocalWindow({ startMs: cropMinMs, endMs: cropMaxMs }).catch(() => null);
      }
      if (isoWin && isoWin.peak > 0.002 && isoWin.durationMs >= 1600 && isoWin.mono?.length >= 12000) {
        const isoCropped = sliceAudio(isoWin.mono, 16000, isoWin.startMs, cropMinMs, cropMaxMs);
        const isoOffMs = isoCropped.offsetMs;
        const isoDurMs = isoCropped.durationMs;
        const isoShifted = shiftedLines.map((ln) => ({
          ...ln,
          startMs: Math.max(0, (ln.startMs + windowOffsetMs) - isoOffMs),
          endMs: Math.max(400, Math.min(isoDurMs, (ln.endMs + windowOffsetMs) - isoOffMs)),
          strictLineAnchors: true
        }));
        const isoAlign = await resonanceRuntime.alignPcm({
          mono: isoCropped.mono,
          sampleRate: 16000,
          lines: isoShifted,
          modelPath: model.installedPath,
          backend: payload?.backend || 'auto'
        }).catch(() => null);
        if (isoAlign?.ok && Number(isoAlign.meanConfidence) >= 0.24) {
          rawAlign = { ...isoAlign, __windowOffsetMs: isoOffMs };
          usedVocalSource = 'isolated-vocals';
          usedSliceDurMs = isoDurMs;
        }
      }
      if (!rawAlign) {
        const mixCropped = sliceAudio(mono, sr, windowOffsetMs, cropMinMs, cropMaxMs);
        const mixShifted = shiftedLines.map((ln) => ({
          ...ln,
          startMs: Math.max(0, (ln.startMs + windowOffsetMs) - mixCropped.offsetMs),
          endMs: Math.max(400, Math.min(mixCropped.durationMs, (ln.endMs + windowOffsetMs) - mixCropped.offsetMs)),
          strictLineAnchors: true
        }));
        rawAlign = await resonanceRuntime.alignPcm({
          mono: mixCropped.mono,
          sampleRate: sr,
          lines: mixShifted,
          modelPath: model.installedPath,
          backend: payload?.backend || 'auto'
        });
        rawAlign.__windowOffsetMs = mixCropped.offsetMs;
        usedSliceDurMs = mixCropped.durationMs;
      }
      const effOffsetMs = Number.isFinite(rawAlign.__windowOffsetMs) ? rawAlign.__windowOffsetMs : windowOffsetMs;

      const mergedLines = srcLines.map((ln, idx) => {
        const prev = existingArr[idx];
        if (prev && (prev.verifiedByHuman || (!prev.fallbackToLine && Array.isArray(prev.words) && prev.words.length > 0))) {
          return prev;
        }
        const sMs = Math.max(0, Math.round(Number(ln.startMs ?? (ln.time != null ? ln.time * 1000 : 0)) || 0));
        const eMs = Math.max(sMs + 400, Math.round(Number(ln.endMs) || sMs + 4000));
        return {
          lineIdx: idx,
          id: String(ln.id || `line-${idx + 1}`),
          participantId: String(ln.participantId || 'lead'),
          text: String(ln.text || ''),
          startMs: sMs,
          endMs: eMs,
          confidence: 0,
          fallbackToLine: true,
          analyzed: false,
          verifiedByHuman: false,
          words: []
        };
      });

      const alignedByTarget = Array.isArray(rawAlign?.lines) ? rawAlign.lines : [];
      targetIndices.forEach((origIdx, k) => {
        const resLine = alignedByTarget[k];
        if (!resLine) return;
        const shiftedWords = Array.isArray(resLine.words)
          ? resLine.words.map((w) => ({
              text: w.text,
              startMs: Math.round(Number(w.startMs) || 0) + effOffsetMs,
              endMs: Math.round(Number(w.endMs) || 0) + effOffsetMs,
              confidence: Number(w.confidence) || 0,
              lineIdx: origIdx,
              syllables: Array.isArray(w.syllables)
                ? w.syllables.map((sy) => ({
                    text: sy.text,
                    startMs: Math.round(Number(sy.startMs) || 0) + effOffsetMs,
                    endMs: Math.round(Number(sy.endMs) || 0) + effOffsetMs,
                    confidence: Number(sy.confidence) || 0
                  }))
                : []
            }))
          : [];
        const conf = Number(resLine.confidence) || 0;
        const fallback = Boolean(resLine.fallbackToLine) || shiftedWords.length === 0 || conf < 0.24;
        mergedLines[origIdx] = {
          lineIdx: origIdx,
          id: mergedLines[origIdx].id,
          participantId: mergedLines[origIdx].participantId,
          text: mergedLines[origIdx].text,
          startMs: mergedLines[origIdx].startMs,
          endMs: mergedLines[origIdx].endMs,
          confidence: Number(conf.toFixed(3)),
          fallbackToLine: fallback,
          analyzed: !fallback,
          verifiedByHuman: false,
          predicted: false,
          timingState: fallback ? 'line-fallback' : 'verified',
          anchorDriftMs: resLine.anchorDriftMs != null ? Math.round(Number(resLine.anchorDriftMs)) : null,
          anchorWarning: Boolean(resLine.anchorWarning),
          provenance: fallback ? 'line-sync-fallback' : 'verified-neural-ctc',
          vocalSource: usedVocalSource,
          words: fallback ? [] : shiftedWords
        };
      });

      const alignedLines = mergedLines.filter((l) => l.analyzed && !l.fallbackToLine);
      const totalWords = srcLines.reduce((acc, l) => acc + String(l.text || '').trim().split(/\s+/).filter(Boolean).length, 0);
      const alignedWords = alignedLines.reduce((acc, l) => acc + (l.words?.length || 0), 0);
      const coveragePct = totalWords > 0 ? Number(((alignedWords / totalWords) * 100).toFixed(1)) : 0;
      const meanConfidence = alignedLines.length > 0
        ? Number((alignedLines.reduce((s, l) => s + l.confidence, 0) / alignedLines.length).toFixed(3))
        : 0;

      const saved = syllableAlignerManager.saveCachedAlignment(
        {
          ...(payload?.keyParams || {}),
          vocalSource: usedVocalSource,
          alignerModelSha256: model.sha256 || '',
          lines: srcLines
        },
        {
          modelId: rawAlign?.modelId || 'wav2vec2-base-960h',
          vocalSource: usedVocalSource,
          analysisMode: 'buffered',
          audioDurationMs: Math.max(windowEndMs, Number(payload?.keyParams?.expectedDurationMs) || 0),
          analyzedUpToMs: Math.max(windowEndMs, Number(payload?.analyzedUpToMs) || 0),
          coveragePct,
          meanConfidence,
          lines: mergedLines
        }
      );
      return {
        ok: true,
        backend: rawAlign?.backend || 'cpu',
        vocalSource: usedVocalSource,
        inferenceMs: rawAlign?.inferenceMs ?? null,
        sliceDurationMs: usedSliceDurMs,
        ...saved
      };
    } catch (err) {
      return { ok: false, error: err?.message || 'Alignment error' };
    }
  });

  let autoStartResonancePromise = null;
  let activeResonanceStreamTabId = null;
  let activeResonanceStreamTs = 0;
  const resonanceCfgCache = new Map(); // appId -> { cfg, cachedAt }
  const invalidateResonanceCfgCache = (appId) => {
    if (appId) resonanceCfgCache.delete(appId);
    else resonanceCfgCache.clear();
  };
  ipcMain.handle('retune-app:resonance-process-pcm', async (event, payload) => {
    const ctx = resolveAuthorizedGuest(event);
    if (!ctx || !ctx.app || !resonanceRuntime) return { ok: false, bypassed: true };
    const now = Date.now();
    // Tab-scoped priority: keep a single shared neural worker owned by the active playing tab
    const isPlayingTab = Boolean(windowManager.workspaceStore?.getActiveWorkspace?.()?.activeTabId === ctx.tabId);
    if (activeResonanceStreamTabId && activeResonanceStreamTabId !== ctx.tabId && (now - activeResonanceStreamTs) < 2500 && !isPlayingTab) {
      return { ok: true, bypassed: true, deferredOtherTab: true, processed: false, left: payload?.left, right: payload?.right };
    }
    if (isPlayingTab || !activeResonanceStreamTabId || (now - activeResonanceStreamTs) >= 2500) {
      activeResonanceStreamTabId = ctx.tabId;
      activeResonanceStreamTs = now;
    }
    let entry = resonanceCfgCache.get(ctx.app.id);
    if (!entry || (now - entry.cachedAt) > 1500) {
      const profile = profileManager.getActiveProfileForApp(ctx.app);
      entry = { cfg: normalizeResonanceConfig(profile?.portable?.resonanceConfig || {}), cachedAt: now };
      resonanceCfgCache.set(ctx.app.id, entry);
    }
    const cfg = entry.cfg;
    if (!cfg.enabled || cfg.processingMode === 'direct') {
      return { ok: true, bypassed: true, left: payload?.left, right: payload?.right };
    }
    if (resonanceRuntime.state === 'disabled' && !autoStartResonancePromise) {
      autoStartResonancePromise = resonanceRuntime.applyConfig(cfg)
        .catch(() => null)
        .finally(() => { autoStartResonancePromise = null; });
    }
    if (autoStartResonancePromise || resonanceRuntime.state === 'recovering' || resonanceRuntime._loadingModel) {
      resonanceRuntime.metrics.bypassedDrops = (resonanceRuntime.metrics.bypassedDrops || 0) + 1;
      return {
        ok: true,
        bypassed: true,
        initializing: true,
        recovering: resonanceRuntime.state === 'recovering',
        processed: false,
        serverEpoch: resonanceRuntime.streamEpoch,
        left: payload?.left,
        right: payload?.right
      };
    }
    if (cfg.sourceMode !== 'manual' && audioRulesEngine && payload?.trackIdentity) {
      try {
        const hits = audioMapManager?.findForRecording?.(payload.trackIdentity) || [];
        const activeMap = (Array.isArray(hits) ? hits.find((h) => h.match?.autoApply)?.map : null) || null;
        const ruleEval = audioRulesEngine.evaluateAtTime({
          trackCtx: {
            providerId: payload.trackIdentity?.providerId || payload.trackIdentity?.trackId,
            versionKind: payload.trackIdentity?.versionKind,
            title: payload.trackIdentity?.title,
            artist: payload.trackIdentity?.artist
          },
          activeMap,
          currentTimeMs: Number(payload.currentTimeMs) || 0,
          overlapPolicy: cfg.overlapPolicy,
          capabilityMode: cfg.sourceMode === 'neural' ? 'stems' : 'metadata-only'
        });
        if (ruleEval?.stemGains) {
          const workerParams = toRustWorkerParams({
            ...cfg,
            stems: {
              ...cfg.stems,
              vocals: { ...cfg.stems.vocals, gain: cfg.stems.vocals.gain * (ruleEval.stemGains.vocals ?? 1) },
              drums: { ...cfg.stems.drums, gain: cfg.stems.drums.gain * (ruleEval.stemGains.drums ?? 1) },
              bass: { ...cfg.stems.bass, gain: cfg.stems.bass.gain * (ruleEval.stemGains.bass ?? 1) },
              other: { ...cfg.stems.other, gain: cfg.stems.other.gain * (ruleEval.stemGains.other ?? 1) }
            }
          });
          if (resonanceRuntime.state === 'active' && !resonanceRuntime._loadingModel) {
            await resonanceRuntime._send?.({ cmd: 'set_params', params: workerParams }).catch(() => {});
          }
        }
      } catch {}
    }
    if (!payload) return resonanceRuntime.processPcmBlock({ streamId: `tab-${ctx.tabId}` });
    if (!payload.streamId) payload.streamId = `tab-${ctx.tabId}`;
    return resonanceRuntime.processPcmBlock(payload);
  });

  // --- Shell RESONANCE Management & Studio IPC ---
  const resolveResApp = (appId) => {
    if (appId) return appRegistry.getApp(appId);
    const ws = workspaceStore.getActiveWorkspace();
    const tab = ws?.tabs?.find((t) => t.id === ws.activeTabId);
    return tab ? appRegistry.getApp(tab.appId) : appRegistry.listApps()[0];
  };

  handleShell('retune:resonance:config-get', (appId) => {
    const app = resolveResApp(appId);
    if (!app) return makeDefaultResonanceConfig();
    const profile = profileManager.getActiveProfileForApp(app);
    return normalizeResonanceConfig(profile?.portable?.resonanceConfig || {});
  });

  handleShell('retune:resonance:config-set', async (appId, patch) => {
    const app = resolveResApp(appId);
    if (!app) return makeDefaultResonanceConfig();
    const profile = profileManager.getActiveProfileForApp(app);
    const cur = normalizeResonanceConfig(profile?.portable?.resonanceConfig || {});
    const merged = normalizeResonanceConfig({
      ...cur,
      ...(patch || {}),
      stems: patch?.stems ? { ...cur.stems, ...patch.stems } : cur.stems,
      spatialMixer: patch?.spatialMixer ? { ...cur.spatialMixer, ...patch.spatialMixer } : cur.spatialMixer,
      sceneRouting: patch?.sceneRouting ? { ...cur.sceneRouting, ...patch.sceneRouting } : cur.sceneRouting
    });
    profileManager.updatePortableConfig(profile.id, { resonanceConfig: merged });
    invalidateResonanceCfgCache(app.id);
    if (resonanceRuntime) {
      try {
        await resonanceRuntime.applyConfig(merged);
      } catch {}
    }
    for (const [tabId, entry] of windowManager.tabViews) {
      if (entry.appId === app.id) {
        windowManager.sendCommandToTab(tabId, 'apply-resonance', merged);
      }
    }
    windowManager.broadcastState();
    return merged;
  });

  handleShell('retune:resonance:spatial-preset', async (appId, presetId) => {
    const app = resolveResApp(appId);
    if (!app) return makeDefaultResonanceConfig();
    const profile = profileManager.getActiveProfileForApp(app);
    const cur = normalizeResonanceConfig(profile?.portable?.resonanceConfig || {});
    const next = applySpatialStemPreset(cur, presetId);
    profileManager.updatePortableConfig(profile.id, { resonanceConfig: next });
    invalidateResonanceCfgCache(app.id);
    if (resonanceRuntime && next.enabled) {
      try { await resonanceRuntime.applyConfig(next); } catch {}
    }
    for (const [tabId, entry] of windowManager.tabViews) {
      if (entry.appId === app.id) windowManager.sendCommandToTab(tabId, 'apply-resonance', next);
    }
    windowManager.broadcastState();
    return next;
  });

  handleShell('retune:resonance:safe-bypass', async (reason) => (
    resonanceRuntime ? resonanceRuntime.safeBypass(reason) : null
  ));
  handleShell('retune:resonance:recover', async () => (
    resonanceRuntime ? resonanceRuntime.recoverFromCircuitBreaker() : null
  ));
  handleShell('retune:resonance:diagnostics', async (tabId) => {
    let tabClock = null;
    const entry = tabId ? windowManager.tabViews.get(tabId) : null;
    if (entry && !entry.view.webContents.isDestroyed()) {
      try {
        tabClock = await withExecTimeout(entry.view.webContents.executeJavaScript(`(() => {
          const eng = window.__retuneAudioEngine;
          if (!eng) return null;
          const rd = eng.getResonanceDiagnostics?.() || {};
          const ms = eng.getMediaStatus?.() || {};
          return {
            ...rd,
            attached: Boolean(ms.attached),
            hasMediaElement: Boolean(ms.hasMediaElement),
            contextState: ms.contextState || 'uninitialized',
            cspFallback: Boolean(ms.fidelity?.cspFallback),
            workletError: ms.fidelity?.workletError || null
          };
        })()`), 1500, null);
      } catch {}
    }
    return {
      worker: resonanceRuntime ? resonanceRuntime.getDiagnostics() : null,
      client: tabClock
    };
  });

  // Models
  handleShell('retune:resonance:models-list', () => (resonanceModelManager ? resonanceModelManager.listModels() : []));
  handleShell('retune:resonance:models-select', (role, modelId) => (
    resonanceModelManager ? resonanceModelManager.selectForRole(role, modelId) : null
  ));
  handleShell('retune:resonance:models-enable', (modelId, flag) => (
    resonanceModelManager ? resonanceModelManager.setEnabled(modelId, flag) : null
  ));
  handleShell('retune:resonance:models-pin', (modelId, ver) => (
    resonanceModelManager ? resonanceModelManager.pinVersion(modelId, ver) : null
  ));
  handleShell('retune:resonance:models-remove', (modelId) => (
    resonanceModelManager ? resonanceModelManager.removeModel(modelId) : null
  ));
  handleShell('retune:resonance:models-import-dialog', async () => {
    if (!resonanceModelManager) return { ok: false, error: 'Model manager unavailable.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Import Verified Local ONNX Audio Model (.onnx)',
      properties: ['openFile'],
      filters: [{ name: 'ONNX Models (*.onnx)', extensions: ['onnx'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const model = resonanceModelManager.importLocalModel({ filePath: filePaths[0] });
      return { ok: true, model };
    } catch (err) {
      return { ok: false, error: err?.message || 'ONNX validation rejected model.' };
    }
  });
  handleShell('retune:resonance:models-import-folder-dialog', async () => {
    if (!resonanceModelManager) return { ok: false, error: 'Model manager unavailable.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Select Folder Containing HARMONY ONNX Models',
      properties: ['openDirectory']
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      return resonanceModelManager.importModelsFromDirectory(filePaths[0], { curatedOnly: false });
    } catch (err) {
      return { ok: false, error: err?.message || 'Folder import failed.' };
    }
  });
  handleShell('retune:resonance:link-cuda-runtime-dialog', async () => {
    if (!resonanceModelManager) return { ok: false, error: 'Model manager unavailable.' };
    const { installLocalCudaRuntimeDir } = require('../core/cuda-runtime-paths');
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Select Local ONNX Runtime CUDA Folder (onnxruntime_providers_cuda.dll)',
      properties: ['openDirectory']
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const installed = installLocalCudaRuntimeDir(filePaths[0], resonanceModelManager.userDataDir);
      const hw = resonanceModelManager.detectHardware({ force: true });
      if (resonanceRuntime) {
        resonanceRuntime.lastHardware = hw;
        if (resonanceRuntime.child && !resonanceRuntime.child.killed) {
          resonanceRuntime.activeModelId = null;
          resonanceRuntime.shutdownSync();
        }
      }
      return { ok: true, ...installed, hardware: hw };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to install CUDA runtime folder.' };
    }
  });
  handleShell('retune:resonance:link-directml-runtime-dialog', async () => {
    if (!resonanceModelManager) return { ok: false, error: 'Model manager unavailable.' };
    const { installLocalDirectMlRuntimeDir } = require('../core/cuda-runtime-paths');
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Select Local ONNX Runtime DirectML Folder (DirectML.dll)',
      properties: ['openDirectory']
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const installed = installLocalDirectMlRuntimeDir(filePaths[0], resonanceModelManager.userDataDir);
      const hw = resonanceModelManager.detectHardware({ force: true });
      if (resonanceRuntime) {
        resonanceRuntime.lastHardware = hw;
        if (resonanceRuntime.child && !resonanceRuntime.child.killed) {
          resonanceRuntime.activeModelId = null;
          resonanceRuntime.shutdownSync();
        }
      }
      return { ok: true, ...installed, hardware: hw };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to install DirectML runtime folder.' };
    }
  });
  handleShell('retune:resonance:models-download', (opts) => {
    if (!resonanceModelManager) return null;
    return resonanceModelManager.downloadModelFromUrl({
      ...(opts || {}),
      onProgress: (p) => {
        try {
          windowManager.shellWindow?.webContents?.send('retune:resonance:download-progress', p);
        } catch {}
      }
    });
  });
  handleShell('retune:resonance:models-download-cancel', (id) => (
    resonanceModelManager ? resonanceModelManager.cancelDownload(id) : false
  ));
  handleShell('retune:resonance:models-cache-info', () => ({
    models: resonanceModelManager ? resonanceModelManager.getCacheSummary() : null,
    sharedAnalysis: resonanceRuntime?.sharedCache?.getStats?.() || null
  }));
  handleShell('retune:resonance:models-clear-cache', () => ({
    models: resonanceModelManager ? resonanceModelManager.clearIncompleteCache() : null,
    sharedAnalysis: resonanceRuntime?.sharedCache?.clearAll?.() || null
  }));
  handleShell('retune:resonance:setup-recommend', () => {
    if (!resonanceModelManager) return null;
    const hw = resonanceModelManager.detectHardware();
    if (resonanceRuntime && hw?.ok) resonanceRuntime.lastHardware = hw;
    return resonanceModelManager.getGuidedSetupRecommendation(hw);
  });
  handleShell('retune:resonance:hardware-detect', () => {
    if (!resonanceModelManager) return null;
    const hw = resonanceModelManager.detectHardware();
    if (resonanceRuntime && hw?.ok) resonanceRuntime.lastHardware = hw;
    return hw;
  });

  // Audio Maps
  handleShell('retune:resonance:maps-list', () => (audioMapManager ? audioMapManager.listMaps() : []));
  handleShell('retune:resonance:maps-save', (rawMap) => (audioMapManager ? audioMapManager.saveMap(rawMap) : null));
  handleShell('retune:resonance:maps-delete', (id) => (audioMapManager ? audioMapManager.deleteMap(id) : false));
  handleShell('retune:resonance:maps-bind-manual', (trackKey, mapId, offsetMs) => (
    audioMapManager ? audioMapManager.bindManualMapping(trackKey, mapId, offsetMs) : null
  ));
  handleShell('retune:resonance:maps-match', (trackIdentity) => (
    audioMapManager ? audioMapManager.findForRecording(trackIdentity) : null
  ));
  handleShell('retune:resonance:maps-export-dialog', async (id) => {
    if (!audioMapManager) return { ok: false };
    const { canceled, filePath } = await dialog.showSaveDialog(windowManager.shellWindow, {
      title: 'Export Retune Audio Map',
      defaultPath: `${String(id || 'audio-map').replace(/[^a-z0-9._-]+/gi, '_')}.audiomap.json`,
      filters: [{ name: 'Retune Audio Map (*.json)', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    audioMapManager.exportMap(id, filePath);
    return { ok: true, filePath };
  });
  handleShell('retune:resonance:maps-import-dialog', async () => {
    if (!audioMapManager) return { ok: false };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Import Retune Audio Map (.json)',
      properties: ['openFile'],
      filters: [{ name: 'JSON Audio Maps (*.json)', extensions: ['json'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const map = audioMapManager.importMap(filePaths[0]);
      return { ok: true, map };
    } catch (err) {
      return { ok: false, error: err?.message || 'Invalid audio map.' };
    }
  });

  // Vocal Identity
  handleShell('retune:resonance:voices-list', () => (vocalIdentityManager ? vocalIdentityManager.listProfiles() : []));
  handleShell('retune:resonance:voices-create', (name) => (vocalIdentityManager ? vocalIdentityManager.createProfile(name) : null));
  handleShell('retune:resonance:voices-remove-ref', (pid, rid) => (vocalIdentityManager ? vocalIdentityManager.removeReference(pid, rid) : null));
  handleShell('retune:resonance:voices-delete', (pid) => (vocalIdentityManager ? vocalIdentityManager.deleteProfile(pid) : false));
  handleShell('retune:resonance:voices-adapt', (pid) => (
    vocalIdentityManager ? vocalIdentityManager.adaptLocalPrototype(pid, { confirmExplicit: true }) : null
  ));
  handleShell('retune:resonance:voices-enroll-dialog', async (profileId) => {
    if (!vocalIdentityManager) return { ok: false };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Select Clean Mono/Stereo Reference Clip (.wav)',
      properties: ['openFile'],
      filters: [{ name: 'WAV Audio (*.wav)', extensions: ['wav'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const res = vocalIdentityManager.addReferenceWav(profileId, filePaths[0], 'local-clip');
      return { ok: true, ...res };
    } catch (err) {
      return { ok: false, error: err?.message || 'Reference enrollment failed.' };
    }
  });
  handleShell('retune:resonance:voices-evaluate-dialog', async (threshold) => {
    if (!vocalIdentityManager) return { ok: false };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Analyze Audio File Against Enrolled Voices (.wav)',
      properties: ['openFile'],
      filters: [{ name: 'WAV Audio (*.wav)', extensions: ['wav'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const res = vocalIdentityManager.evaluateWavMatch(filePaths[0], threshold);
      return { ok: true, result: res };
    } catch (err) {
      return { ok: false, error: err?.message || 'Vocal analysis failed.' };
    }
  });
  handleShell('retune:resonance:voices-propose-map-dialog', async (trackMeta) => {
    if (!vocalIdentityManager) return { ok: false };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Generate Editable Audio Map Draft from Local WAV',
      properties: ['openFile'],
      filters: [{ name: 'WAV Audio (*.wav)', extensions: ['wav'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const map = vocalIdentityManager.generateProposedAudioMap(filePaths[0], trackMeta || {});
      return { ok: true, map };
    } catch (err) {
      return { ok: false, error: err?.message || 'Draft generation failed.' };
    }
  });

  // Audio Rules
  handleShell('retune:resonance:rules-list', () => (audioRulesEngine ? audioRulesEngine.listRules() : []));
  handleShell('retune:resonance:rules-upsert', (rule) => (audioRulesEngine ? audioRulesEngine.upsertRule(rule) : null));
  handleShell('retune:resonance:rules-delete', (id) => (audioRulesEngine ? audioRulesEngine.deleteRule(id) : false));

  // Resonance Exchange
  handleShell('retune:resonance:exchange-sources', () => (resonanceExchange ? resonanceExchange.listSources() : []));
  handleShell('retune:resonance:exchange-local-only', (flag) => (resonanceExchange ? resonanceExchange.setLocalOnlyMode(flag) : false));
  handleShell('retune:resonance:exchange-add-local-dialog', async (name) => {
    if (!resonanceExchange) return { ok: false };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Add Local Resonance Contribution Folder',
      properties: ['openDirectory']
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const source = resonanceExchange.addLocalDirectorySource({ dirPath: filePaths[0], name });
    return { ok: true, source };
  });
  handleShell('retune:resonance:exchange-add-github', (opts) => (resonanceExchange ? resonanceExchange.addGitHubRepoSource(opts || {}) : null));
  handleShell('retune:resonance:exchange-update-source', (id, patch) => (resonanceExchange ? resonanceExchange.updateSource(id, patch) : null));
  handleShell('retune:resonance:exchange-remove-source', (id) => (resonanceExchange ? resonanceExchange.removeSource(id) : false));
  handleShell('retune:resonance:exchange-refresh', (id) => (resonanceExchange ? resonanceExchange.refreshSource(id) : null));
  handleShell('retune:resonance:exchange-discover', (opts) => (resonanceExchange ? resonanceExchange.discoverContributions(opts || {}) : []));
  handleShell('retune:resonance:exchange-compare', (a, b) => compareContributions(a, b));
  handleShell('retune:resonance:exchange-compose', (sel) => composeContributions(sel || {}));
  handleShell('retune:resonance:exchange-select', (recKey, contrib) => (resonanceExchange ? resonanceExchange.selectContribution(recKey, contrib) : null));
  handleShell('retune:resonance:exchange-rollback', (recKey) => (resonanceExchange ? resonanceExchange.rollbackContribution(recKey) : null));

  // Contribution Studio
  handleShell('retune:resonance:contrib-auth-status', () => (resonanceContributionStudio ? resonanceContributionStudio.getAuthStatus() : null));
  handleShell('retune:resonance:contrib-connect-token', (token, targetRepo) => (
    resonanceContributionStudio ? resonanceContributionStudio.connectWithToken({ token, targetRepo }) : null
  ));
  handleShell('retune:resonance:contrib-disconnect', () => (
    resonanceContributionStudio ? resonanceContributionStudio.disconnectAuth() : true
  ));
  handleShell('retune:resonance:contrib-device-flow', (clientId) => (
    resonanceContributionStudio ? resonanceContributionStudio.startDeviceFlow(clientId) : null
  ));
  handleShell('retune:resonance:contrib-preview', (opts) => (
    resonanceContributionStudio ? resonanceContributionStudio.buildPublicationPreview(opts || {}) : null
  ));
  handleShell('retune:resonance:contrib-publish', (opts) => (
    resonanceContributionStudio ? resonanceContributionStudio.publishContribution(opts || {}) : null
  ));
  handleShell('retune:resonance:contrib-issue-url', (opts) => (
    resonanceContributionStudio ? resonanceContributionStudio.buildSafeIssueDraftUrl(opts || {}) : ''
  ));
  handleShell('retune:resonance:set-backend', async (appId, backend) => {
    if (!resonanceRuntime) return null;
    const clean = resonanceRuntime.setPreferredBackend(backend);
    const app = resolveResApp(appId);
    if (app) {
      const profile = profileManager.getActiveProfileForApp(app);
      const cur = normalizeResonanceConfig(profile?.portable?.resonanceConfig || {});
      if (cur.enabled) {
        try { await resonanceRuntime.applyConfig(cur); } catch {}
      }
    }
    return { ok: true, backend: clean, diagnostics: resonanceRuntime.getDiagnostics() };
  });
  handleShell('retune:resonance:gh-cli-status', () => (
    resonanceContributionStudio ? resonanceContributionStudio.detectGhCliStatus() : { available: false, authenticated: false }
  ));
  handleShell('retune:resonance:gh-cli-connect', async (opts) => (
    resonanceContributionStudio ? resonanceContributionStudio.connectWithGhCli(opts || {}) : null
  ));
  handleShell('retune:resonance:export-exchange-safe', (mapObj, opts) => (
    exportExchangeSafeMap(mapObj, opts || {})
  ));

  // Syllable CTC Alignment, Cache & Timeline Studio IPC
  handleShell('retune:syllable:cache-get', (keyParams) => (
    syllableAlignerManager ? syllableAlignerManager.getCachedAlignment(keyParams || {}) : null
  ));
  handleShell('retune:syllable:cache-save', (keyParams, payload) => (
    syllableAlignerManager ? syllableAlignerManager.saveCachedAlignment(keyParams || {}, payload || {}) : null
  ));
  handleShell('retune:syllable:align-wav-dialog', async ({ keyParams = {}, lines = [], mode = 'pre-analyzed', separateVocalsFirst = true } = {}) => {
    if (!syllableAlignerManager || !resonanceRuntime) return { ok: false, error: 'Syllable aligner unavailable.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Select Authorized Local Audio Track (.wav) for Lyric Alignment',
      properties: ['openFile'],
      filters: [{ name: 'WAV Audio (*.wav)', extensions: ['wav'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const wavPath = filePaths[0];
    let targetWav = wavPath;
    if (separateVocalsFirst) {
      const tmpSep = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'retune-vox-sep-'));
      try {
        const sep = await resonanceRuntime.separateFile({ wavPath, outDir: tmpSep });
        if (sep?.stems?.vocals && fs.existsSync(sep.stems.vocals)) {
          targetWav = sep.stems.vocals;
        }
      } catch {}
    }
    return syllableAlignerManager.align({
      keyParams: { ...keyParams, vocalSource: separateVocalsFirst ? 'separated-vocals' : 'authorized-local' },
      lines,
      mode,
      wavPath: targetWav
    });
  });
  handleShell('retune:syllable:regional-reanalyze', async (opts) => {
    if (!syllableAlignerManager) return { ok: false, error: 'Syllable aligner unavailable.' };
    return syllableAlignerManager.align({
      ...(opts || {}),
      mode: 'regional-reanalyze'
    });
  });
  handleShell('retune:resonance:export-package-dialog', async (appId, opts) => {
    const app = resolveResApp(appId);
    if (!app) return { ok: false };
    const profile = profileManager.getActiveProfileForApp(app);
    const { canceled, filePath } = await dialog.showSaveDialog(windowManager.shellWindow, {
      title: 'Export Privacy-Safe Portable Resonance Package (.json)',
      defaultPath: `${String(profile?.name || 'resonance').replace(/[^a-z0-9._-]+/gi, '_')}.resonance.json`,
      filters: [{ name: 'Retune Resonance Package (*.json)', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    const pkg = profileManager.exportResonancePackage({
      profileId: profile.id,
      audioMaps: opts?.includeMaps && audioMapManager ? audioMapManager.listMaps() : [],
      audioRules: opts?.includeRules && audioRulesEngine ? audioRulesEngine.listRules() : [],
      modelIds: opts?.includeModels && resonanceModelManager ? resonanceModelManager.listModels().map((m) => m.id) : []
    });
    fs.writeFileSync(filePath, JSON.stringify(pkg, null, 2), 'utf8');
    return { ok: true, filePath };
  });

  // FORESIGHT: Lyrics Source Freedom, Local Whisper ASR, Interchange & Autonomous Contribution IPC
  handleShell('retune:lyrics:search-lrclib', async (opts) => {
    try {
      const results = await searchLrclibCandidates(opts || {});
      return { ok: true, results };
    } catch (err) {
      return { ok: false, error: err?.message || 'LRCLIB search failed', results: [] };
    }
  });
  handleShell('retune:lyrics:compare', (curLines, candLines) => (
    compareLyricVersions(Array.isArray(curLines) ? curLines : [], Array.isArray(candLines) ? candLines : [])
  ));
  handleShell('retune:lyrics:version-get', (recordingKey) => ({
    selected: lyricsVersionStore ? lyricsVersionStore.getSelectedVersion(recordingKey) : null,
    versions: lyricsVersionStore ? lyricsVersionStore.listVersions(recordingKey) : []
  }));
  handleShell('retune:lyrics:version-save', (recordingKey, record, opts) => (
    lyricsVersionStore ? lyricsVersionStore.saveSelectedVersion(recordingKey, record, opts) : { ok: false, error: 'Version store unavailable' }
  ));
  handleShell('retune:lyrics:version-restore', (recordingKey, mode = 'original') => {
    const orig = lyricsVersionStore
      ? (mode === 'previous' && lyricsVersionStore.restorePreviousVersion
          ? lyricsVersionStore.restorePreviousVersion(recordingKey)
          : lyricsVersionStore.restoreOriginalVersion(recordingKey))
      : null;
    return { ok: Boolean(orig), selected: orig };
  });
  handleShell('retune:lyrics:offset-set', (recordingKey, revisionHash = '', offsetMs = 0) => {
    const saved = lyricsVersionStore?.setPresentationOffset
      ? lyricsVersionStore.setPresentationOffset(recordingKey, revisionHash, offsetMs)
      : 0;
    if (miniPlayerManager?.playback) {
      miniPlayerManager.playback.lyricsOffsetMs = saved;
      miniPlayerManager.pushState?.();
    }
    return { ok: true, offsetMs: saved };
  });
  handleShell('retune:lyrics:import-file', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Import Lyrics (.lrc, .elrc, .yaml, .ttml, .txt, .json)',
      properties: ['openFile'],
      filters: [{ name: 'Lyrics Files', extensions: ['lrc', 'elrc', 'yaml', 'yml', 'ttml', 'xml', 'txt', 'json'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const fp = filePaths[0];
    const stat = fs.statSync(fp);
    if (stat.size > 2 * 1024 * 1024) {
      return { ok: false, error: 'File exceeds 2 MiB safe lyrics limit.' };
    }
    const raw = fs.readFileSync(fp, 'utf8');
    const parsed = autoDetectAndParseLyrics(raw, { filename: path.basename(fp) });
    return { ...parsed, filename: path.basename(fp), raw };
  });
  handleShell('retune:lyrics:export-file', async ({ format = 'lrc', lines = [], meta = {}, existingMap = null } = {}) => {
    const extMap = {
      lrc: 'lrc',
      elrc: 'elrc',
      ttml: 'ttml',
      lyricsfile: 'lyricsfile.yaml',
      'retune-timing-v1': 'lyrics-timing.json',
      'audiomap-v2': 'audiomap.json'
    };
    const ext = extMap[format] || 'lrc';
    const base = String(meta.title || 'lyrics').replace(/[^a-z0-9._-]+/gi, '_');
    const { canceled, filePath } = await dialog.showSaveDialog(windowManager.shellWindow, {
      title: `Export Lyrics (${format.toUpperCase()})`,
      defaultPath: `${base}.${ext}`,
      filters: [{ name: format.toUpperCase(), extensions: [ext.split('.').pop()] }]
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    let out = '';
    if (format === 'elrc') out = exportEnhancedLrc(lines);
    else if (format === 'ttml') out = exportTtml(lines, meta);
    else if (format === 'lyricsfile') out = exportLyricsfileYaml(lines, meta);
    else if (format === 'retune-timing-v1') out = JSON.stringify(exportRetuneTimingExtension(lines, meta), null, 2);
    else if (format === 'audiomap-v2') out = JSON.stringify(lyricsLinesToAudioMapV2(lines, meta, existingMap), null, 2);
    else out = exportLrc(lines);
    fs.writeFileSync(filePath, out, 'utf8');
    return { ok: true, format, filePath, bytes: Buffer.byteLength(out, 'utf8') };
  });
  handleShell('retune:lyrics:transcribe-wav', async ({ language = 'auto' } = {}) => {
    if (!resonanceRuntime) return { ok: false, error: 'Neural runtime unavailable.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
      title: 'Select Authorized Local Audio for Whisper Transcription (WAV)',
      properties: ['openFile'],
      filters: [{ name: 'WAV Audio', extensions: ['wav'] }]
    });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const rep = await resonanceRuntime.transcribeWav({ wavPath: filePaths[0], language });
      const lines = (rep.segments || []).map((seg, i) => ({
        id: `line-${i + 1}`,
        startMs: seg.startMs,
        endMs: seg.endMs,
        text: seg.text,
        confidence: seg.confidence,
        participantId: 'lead',
        fallbackToLine: true,
        timingState: 'verified',
        provenance: 'whisper-local-asr',
        words: []
      }));
      return { ok: true, ...rep, lines };
    } catch (err) {
      return { ok: false, error: err?.message || 'Transcription failed' };
    }
  });
  handleShell('retune:lyrics:transcribe-current', async ({ language = 'auto' } = {}) => {
    if (!resonanceRuntime) return { ok: false, error: 'Neural runtime unavailable.' };
    try {
      const iso = await resonanceRuntime.getIsolatedVocalWindow?.({});
      if (!iso?.mono || iso.durationMs < 1500) {
        return { ok: false, error: 'Not enough live pre-fader vocal audio buffered yet (play >= 2s or select a local WAV).' };
      }
      const rep = await resonanceRuntime.transcribePcm({ mono: iso.mono, sampleRate: 16000, language });
      const offMs = iso.startMs || 0;
      const lines = (rep.segments || []).map((seg, i) => ({
        id: `line-${i + 1}`,
        startMs: seg.startMs + offMs,
        endMs: seg.endMs + offMs,
        text: seg.text,
        confidence: seg.confidence,
        participantId: 'lead',
        fallbackToLine: true,
        timingState: 'verified',
        provenance: 'whisper-local-asr',
        words: []
      }));
      return { ok: true, vocalSource: 'isolated-vocals', ...rep, lines };
    } catch (err) {
      return { ok: false, error: err?.message || 'Live transcription failed' };
    }
  });
  handleShell('retune:lyrics:align-plain', async ({ plainText = '', lines = [] } = {}) => {
    if (!resonanceRuntime) return { ok: false, error: 'Neural runtime unavailable.' };
    try {
      const textLines = Array.isArray(lines) && lines.length > 0
        ? lines.map((l) => (typeof l === 'string' ? l : l.text || '')).filter(Boolean)
        : String(plainText || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (textLines.length === 0) return { ok: false, error: 'No plain lyric lines provided.' };
      const { canceled, filePaths } = await dialog.showOpenDialog(windowManager.shellWindow, {
        title: 'Select Authorized Local WAV for Plain-Lyrics Forced Alignment',
        properties: ['openFile'],
        filters: [{ name: 'WAV Audio', extensions: ['wav'] }]
      });
      if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
      const wavBuf = fs.readFileSync(filePaths[0]);
      // Delegate directly via alignWavFile with startMs=null so global Viterbi orders lines monotonically
      const rep = await resonanceRuntime.alignWavFile({
        wavPath: filePaths[0],
        lines: textLines.map((text, i) => ({ id: `line-${i + 1}`, text, startMs: null, endMs: null, strictLineAnchors: false }))
      });
      void wavBuf;
      return { ok: true, ...rep };
    } catch (err) {
      return { ok: false, error: err?.message || 'Plain-lyrics alignment failed' };
    }
  });
  handleShell('retune:lyrics:health-check', (lines, opts) => (
    analyzeTimingAndTextHealth(Array.isArray(lines) ? lines : [], opts || {})
  ));
  handleShell('retune:lyrics:contrib-state', () => (
    autonomousContributionManager ? autonomousContributionManager.getState() : null
  ));
  handleShell('retune:lyrics:contrib-config', (patch) => (
    autonomousContributionManager ? autonomousContributionManager.updateConfig(patch || {}) : null
  ));
  handleShell('retune:lyrics:contrib-queue', (candidate) => (
    autonomousContributionManager ? autonomousContributionManager.queueForReview(candidate || {}) : { ok: false, reasons: ['Contribution manager unavailable'] }
  ));
  handleShell('retune:lyrics:contrib-reject', (id) => (
    autonomousContributionManager ? autonomousContributionManager.rejectQueued(id) : { ok: false }
  ));
  handleShell('retune:lyrics:contrib-publish-lrclib', async (opts) => {
    try {
      const res = await publishToLrclib({
        ...(opts || {}),
        lines: Array.isArray(opts?.lines) ? opts.lines : null,
        includeWordSync: opts?.includeWordSync !== false,
        syncedLyrics: opts?.syncedLyrics || exportLrc(opts?.lines || []),
        plainLyrics: opts?.plainLyrics || (opts?.lines || []).map((l) => l.text || '').join('\n')
      });
      if (res.ok && !res.dryRun && opts?.id && autonomousContributionManager) {
        autonomousContributionManager.markPublished(opts, res);
      }
      return res;
    } catch (err) {
      return { ok: false, error: err?.message || 'LRCLIB publish failed' };
    }
  });
  handleShell('retune:lyrics:contrib-withdraw', (id, reason) => (
    autonomousContributionManager ? autonomousContributionManager.withdrawContribution(id, reason) : { ok: false }
  ));
  handleShell('retune:lyrics:contrib-export-bundle', (id) => (
    autonomousContributionManager ? autonomousContributionManager.exportContributionBundle(id) : null
  ));
}

module.exports = {
  assertShellSender,
  registerRetuneIpc
};
