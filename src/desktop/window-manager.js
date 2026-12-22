'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, WebContentsView, session, shell, Menu, screen } = require('electron');
const { getAdapter } = require('../adapters/registry');
const { resolveTheme, compileThemeCss, compileComponentOverridesCss } = require('../core/theme-engine');
const { normalizeAudioState } = require('../core/audio-presets');
const { makeDefaultStudioLayout, normalizeStudioLayout } = require('../core/layout-schema');
const { FidelityModelManager } = require('../core/fidelity-models');
const { normalizeResonanceConfig } = require('../core/resonance-mixer-schema');
const { getLocalFontCss } = require('../core/font-loader');
const { TabDragCoordinator } = require('./tab-drag-coordinator');
const { ImmersiveEdgeReveal } = require('./immersive-edge-reveal');
const { isRtlLocale } = require('./shell/titlebar-geometry');

let nextSecondaryWinSeq = 1;

class RetuneWindowManager {
  constructor(deps) {
    this.repoRoot = deps.repoRoot;
    this.appRegistry = deps.appRegistry;
    this.sessionManager = deps.sessionManager;
    this.workspaceStore = deps.workspaceStore;
    this.profileManager = deps.profileManager;
    this.extensionManager = deps.extensionManager;
    this.presenceManager = deps.presenceManager;
    this.miniPlayerManager = deps.miniPlayerManager || null;
    this.chromiumExtManager = deps.chromiumExtManager || null;
    this.chromiumExtHost = deps.chromiumExtHost || null;
    this.diagnostics = deps.diagnostics;
    this.configureSessionHeaders = deps.configureSessionHeaders;
    this.isGoogleSignInEntryUrl = deps.isGoogleSignInEntryUrl;
    this.isAllowedInAuthWindow = deps.isAllowedInAuthWindow;
    this.openSignInForSession = deps.openSignInForSession;
    this.injectYtmEngine = deps.injectYtmEngine;

    this.shellWindow = null;
    this.detachedWindows = new Map(); // tabId -> BrowserWindow (compat view)
    this.secondaryWindows = new Map(); // windowId -> { id, win, tabIds: [], activeTabId }
    this.tabViews = new Map(); // tabId -> { view, appId, sessionId, webContentsId, suspended, isDetached, windowId }
    this.webContentsToTab = new Map(); // webContentsId -> tabId
    this.configuredSessions = new Set();
    this.activeDownloadsByWc = new Map(); // webContentsId -> count
    this.activeCaptureByWc = new Set(); // webContentsId with active media/display capture permission
    this.tabActivityByTab = new Map(); // tabId -> { formDirty, hasActiveCallOrStream }

    this.layoutMetrics = {
      topChromeHeight: 38,
      leftRailWidth: 0,
      inspectorWidth: 0,
      overlayOpen: true // Launcher initially open if startupMode === 'launcher'
    };
    this.autoHideRevealed = false;
    this.immersiveRecoveryRevealed = false;
    this.focusedSplitTabId = null;
    this.fullscreenGuestTabId = null;
    this.lastWorkspaceReturnContext = { workspaceId: 'main', presentationMode: 'workspace' };
    this.previousWorkspaceId = null;
    this.startupNotice = null;

    this.assetCache = null;
    this.fidelityModelManager =
      deps.fidelityModelManager ||
      new FidelityModelManager(deps.repoRoot, deps.workspaceStore?.userDataDir || null);
    this.idleTimer = null;

    this.tabDragCoordinator = new TabDragCoordinator({ windowManager: this });
    this.immersiveEdgeReveal = new ImmersiveEdgeReveal({
      repoRoot: this.repoRoot,
      getHostWindow: () => this.shellWindow,
      onReturnWorkspace: () => this.returnToWorkspace(),
      onOpenLauncher: () => {
        this.immersiveEdgeReveal?.destroy();
        this.autoHideRevealed = true;
        this.sendShellAction('toggle-launcher');
      },
      getThemeState: () => {
        const p = this.workspaceStore.getSnapshot().prefs;
        return { shellTheme: p.shellTheme, visualQuality: p.visualQuality };
      }
    });
  }

  getRuntimeAssets() {
    if (this.assetCache) return this.assetCache;
    const layoutsCssPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-layouts.css');
    const mediaDesignCssPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-media-design.css');
    const presentationCssPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-presentation.css');
    const signatureDesignCssPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-signature-design.css');
    const euphoriaDesignCssPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-euphoria-design.css');
    const livingLyricsCssPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-living-lyrics.css');
    const sceneCssPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-scene-engine.css');
    const trustedHtmlJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-trusted-html.js');
    const atmosphereJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-atmosphere.js');
    const sceneEngineJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-scene-engine.js');
    const videoBridgeJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-video-bridge.js');
    const audioEngineJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-audio-engine.js');
    const mediaClockJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-media-clock.js');
    const syllablePredictorJsPath = path.join(this.repoRoot, 'src', 'core', 'syllable-predictor.js');
    const livingLyricsJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-living-lyrics.js');
    const lyricsOffsetJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-lyrics-offset.js');
    const lyricsSourceSelectorJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-lyrics-source-selector.js');
    const fidelityWorkletPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-fidelity-worklet.js');
    const contentVisibilityJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-content-visibility.js');
    const mediaSessionJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-media-session.js');
    const universalMediaJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-universal-media.js');
    const youtubeCanvasCssPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-youtube-canvas.css');
    const youtubeExperienceJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-youtube-experience.js');
    const artworkIntegrityJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-artwork-integrity.js');
    const presentationJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-presentation-engine.js');
    const runtimeJsPath = path.join(this.repoRoot, 'src', 'runtime', 'retune-runtime.js');
    this.assetCache = {
      layoutsCss: fs.existsSync(layoutsCssPath) ? fs.readFileSync(layoutsCssPath, 'utf8') : '',
      mediaDesignCss: fs.existsSync(mediaDesignCssPath) ? fs.readFileSync(mediaDesignCssPath, 'utf8') : '',
      presentationCss: fs.existsSync(presentationCssPath) ? fs.readFileSync(presentationCssPath, 'utf8') : '',
      signatureDesignCss: fs.existsSync(signatureDesignCssPath) ? fs.readFileSync(signatureDesignCssPath, 'utf8') : '',
      euphoriaDesignCss: fs.existsSync(euphoriaDesignCssPath) ? fs.readFileSync(euphoriaDesignCssPath, 'utf8') : '',
      livingLyricsCss: fs.existsSync(livingLyricsCssPath) ? fs.readFileSync(livingLyricsCssPath, 'utf8') : '',
      sceneCss: fs.existsSync(sceneCssPath) ? fs.readFileSync(sceneCssPath, 'utf8') : '',
      trustedHtmlJs: fs.existsSync(trustedHtmlJsPath) ? fs.readFileSync(trustedHtmlJsPath, 'utf8') : '',
      atmosphereJs: fs.existsSync(atmosphereJsPath) ? fs.readFileSync(atmosphereJsPath, 'utf8') : '',
      sceneEngineJs: fs.existsSync(sceneEngineJsPath) ? fs.readFileSync(sceneEngineJsPath, 'utf8') : '',
      videoBridgeJs: fs.existsSync(videoBridgeJsPath) ? fs.readFileSync(videoBridgeJsPath, 'utf8') : '',
      audioEngineJs: fs.existsSync(audioEngineJsPath) ? fs.readFileSync(audioEngineJsPath, 'utf8') : '',
      mediaClockJs: fs.existsSync(mediaClockJsPath) ? fs.readFileSync(mediaClockJsPath, 'utf8') : '',
      syllablePredictorJs: fs.existsSync(syllablePredictorJsPath) ? fs.readFileSync(syllablePredictorJsPath, 'utf8') : '',
      livingLyricsJs: fs.existsSync(livingLyricsJsPath) ? fs.readFileSync(livingLyricsJsPath, 'utf8') : '',
      lyricsOffsetJs: fs.existsSync(lyricsOffsetJsPath) ? fs.readFileSync(lyricsOffsetJsPath, 'utf8') : '',
      lyricsSourceSelectorJs: fs.existsSync(lyricsSourceSelectorJsPath) ? fs.readFileSync(lyricsSourceSelectorJsPath, 'utf8') : '',
      fidelityWorkletJs: fs.existsSync(fidelityWorkletPath) ? fs.readFileSync(fidelityWorkletPath, 'utf8') : '',
      contentVisibilityJs: fs.existsSync(contentVisibilityJsPath) ? fs.readFileSync(contentVisibilityJsPath, 'utf8') : '',
      mediaSessionJs: fs.existsSync(mediaSessionJsPath) ? fs.readFileSync(mediaSessionJsPath, 'utf8') : '',
      universalMediaJs: fs.existsSync(universalMediaJsPath) ? fs.readFileSync(universalMediaJsPath, 'utf8') : '',
      youtubeCanvasCss: fs.existsSync(youtubeCanvasCssPath) ? fs.readFileSync(youtubeCanvasCssPath, 'utf8') : '',
      youtubeExperienceJs: fs.existsSync(youtubeExperienceJsPath) ? fs.readFileSync(youtubeExperienceJsPath, 'utf8') : '',
      artworkIntegrityJs: fs.existsSync(artworkIntegrityJsPath) ? fs.readFileSync(artworkIntegrityJsPath, 'utf8') : '',
      presentationJs: fs.existsSync(presentationJsPath) ? fs.readFileSync(presentationJsPath, 'utf8') : '',
      runtimeJs: fs.existsSync(runtimeJsPath) ? fs.readFileSync(runtimeJsPath, 'utf8') : ''
    };
    return this.assetCache;
  }

  getElectronSession(sessionId, originalUserAgent) {
    const partition = this.sessionManager.getPartitionForSession(sessionId);
    const ses = partition ? session.fromPartition(partition) : session.defaultSession;
    if (!this.configuredSessions.has(ses)) {
      this.configuredSessions.add(ses);
      if (typeof this.configureSessionHeaders === 'function') {
        this.configureSessionHeaders(ses, originalUserAgent);
      }
      // BUG-08 fix: Bind permission handler once per Electron session and look up the requesting app dynamically
      ses.setPermissionRequestHandler((wc, permission, callback) => {
        const ctx = wc && !wc.isDestroyed() ? this.resolveGuestContext(wc.id) : null;
        const app = ctx?.app || null;
        if (!app) return callback(false);
        if (permission === 'notifications') return callback(Boolean(app.permissions?.notifications));
        if (permission === 'media' || permission === 'mediaKeySystem' || permission === 'display-capture') {
          const allowed = Boolean(app.permissions?.media ?? true);
          if (allowed && (permission === 'media' || permission === 'display-capture')) {
            this.activeCaptureByWc.add(wc.id);
          }
          return callback(allowed);
        }
        if (permission === 'fullscreen') return callback(Boolean(app.permissions?.fullscreen ?? true));
        return callback(false);
      });
      ses.on('will-download', (_ev, item, wc) => {
        if (!wc || wc.isDestroyed()) return;
        const wcId = wc.id;
        this.activeDownloadsByWc.set(wcId, (this.activeDownloadsByWc.get(wcId) || 0) + 1);
        item.once('done', () => {
          const next = (this.activeDownloadsByWc.get(wcId) || 1) - 1;
          if (next <= 0) this.activeDownloadsByWc.delete(wcId);
          else this.activeDownloadsByWc.set(wcId, next);
        });
      });
    }
    return ses;
  }

  createShellWindow({ isHeadlessSilent = false } = {}) {
    const iconPath = path.join(this.repoRoot, 'icons', 'icon-128.png');
    const shellPreloadPath = path.join(this.repoRoot, 'src', 'desktop', 'shell-preload.js');
    const shellHtmlPath = path.join(this.repoRoot, 'src', 'desktop', 'shell', 'index.html');

    this.shellWindow = new BrowserWindow({
      width: 1480,
      height: 920,
      minWidth: 760,
      minHeight: 640,
      ...(isHeadlessSilent
        ? { x: -3200, y: -3200, focusable: false, skipTaskbar: true, show: false }
        : {}),
      title: 'Retune — The Web, Retuned.',
      backgroundColor: '#000000',
      roundedCorners: true,
      hasShadow: true,
      autoHideMenuBar: true,
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        color: '#000000',
        symbolColor: '#E6ECF5',
        height: 36
      },
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
      webPreferences: {
        preload: shellPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    });

    if (isHeadlessSilent) {
      this.shellWindow.once('ready-to-show', () => {
        if (this.shellWindow && !this.shellWindow.isDestroyed()) {
          this.shellWindow.showInactive();
        }
      });
    }

    const pushWindowGeometry = () => {
      if (!this.shellWindow || this.shellWindow.isDestroyed()) return;
      const sysLocale = typeof app?.getLocale === 'function' ? app.getLocale() : 'en-US';
      let scaleFactor = 1;
      try {
        scaleFactor = screen.getDisplayMatching(this.shellWindow.getBounds()).scaleFactor || 1;
      } catch {}
      this.shellWindow.webContents.send('retune:window:geometry-sync', {
        isMaximized: Boolean(this.shellWindow.isMaximized()),
        isFullscreen: Boolean(this.shellWindow.isFullScreen?.()),
        scaleFactor,
        systemLocale: sysLocale,
        isSystemRtl: isRtlLocale(sysLocale)
      });
    };

    const onDisplayMetricsChanged = () => pushWindowGeometry();
    screen?.on?.('display-metrics-changed', onDisplayMetricsChanged);

    this.shellWindow.on('resize', () => {
      this.relayoutViews();
      this.immersiveEdgeReveal?._syncBounds();
      pushWindowGeometry();
    });
    this.shellWindow.on('move', () => {
      this.immersiveEdgeReveal?._syncBounds();
    });
    this.shellWindow.on('maximize', () => {
      this.relayoutViews();
      this.immersiveEdgeReveal?._syncBounds();
      pushWindowGeometry();
    });
    this.shellWindow.on('unmaximize', () => {
      this.relayoutViews();
      this.immersiveEdgeReveal?._syncBounds();
      pushWindowGeometry();
    });
    this.shellWindow.on('enter-full-screen', () => {
      this.relayoutViews();
      pushWindowGeometry();
    });
    this.shellWindow.on('leave-full-screen', () => {
      this.relayoutViews();
      pushWindowGeometry();
    });
    this.shellWindow.on('enter-html-full-screen', () => {
      this.relayoutViews();
      pushWindowGeometry();
    });
    this.shellWindow.on('leave-html-full-screen', () => {
      this.relayoutViews();
      pushWindowGeometry();
    });
    this.shellWindow.on('minimize', () => this.relayoutViews());
    this.shellWindow.on('restore', () => {
      this.relayoutViews();
      pushWindowGeometry();
    });
    this.shellWindow.webContents.on('did-finish-load', () => pushWindowGeometry());

    this.shellWindow.webContents.on('before-input-event', (e, input) => {
      this._handleRecoveryShortcuts(input, e);
    });

    this.shellWindow.on('app-command', (_e, cmd) => {
      if (cmd === 'browser-backward') this.navigateActiveContext('back');
      else if (cmd === 'browser-forward') this.navigateActiveContext('forward');
      else if (cmd === 'browser-refresh') this.navigateActiveContext('reload');
    });

    this.shellWindow.on('closed', () => {
      screen?.removeListener?.('display-metrics-changed', onDisplayMetricsChanged);
      this.immersiveEdgeReveal?.destroy();
      this.tabDragCoordinator?.dispose();
      for (const [, sec] of this.secondaryWindows) {
        if (sec?.win && !sec.win.isDestroyed()) sec.win.close();
      }
      this.secondaryWindows.clear();
      this.detachedWindows.clear();
      this.tabViews.clear();
      this.webContentsToTab.clear();
      this.shellWindow = null;
    });

    this.shellWindow.loadFile(shellHtmlPath);
    this._startIdleSweep();
    return this.shellWindow;
  }

  _handleRecoveryShortcuts(input, event = null) {
    if (!input || input.type !== 'keyDown') return;
    const key = String(input.key || '').toUpperCase();

    // Alt+R reveals recovery controls in Immersive / Auto-hide or opens Chrome tab
    if (input.alt && !input.control && !input.shift && key === 'R') {
      event?.preventDefault?.();
      const mode = this.getEffectivePresentationMode();
      if (mode === 'immersive') {
        this.setImmersiveRecoveryRevealed(!this.immersiveRecoveryRevealed);
      } else if (mode === 'auto-hide') {
        this.setAutoHideRevealed(!this.autoHideRevealed);
      } else {
        this.sendShellAction('open-chrome-recovery');
      }
      return;
    }

    // Alt+Left / Alt+Right / F5 / Ctrl+R scoped strictly to active navigation context (no background tab leaks)
    if (input.alt && !input.control && !input.shift) {
      if (input.key === 'ArrowLeft') {
        event?.preventDefault?.();
        this.navigateActiveContext('back');
        return;
      }
      if (input.key === 'ArrowRight') {
        event?.preventDefault?.();
        this.navigateActiveContext('forward');
        return;
      }
    }
    if (key === 'F5' && !input.alt && !input.control && !input.shift) {
      event?.preventDefault?.();
      this.navigateActiveContext('reload');
      return;
    }

    // Standard Tab & Command Navigation Shortcuts (Ctrl+K, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+W, Ctrl+Shift+T, Ctrl+1..9, Ctrl+R)
    if (input.control && !input.alt) {
      if (key === 'K' && !input.shift) {
        event?.preventDefault?.();
        this.sendShellAction('toggle-command-palette');
        return;
      }
      if (key === 'R' && !input.shift) {
        event?.preventDefault?.();
        this.navigateActiveContext('reload');
        return;
      }
      if (key === 'TAB') {
        event?.preventDefault?.();
        const ws = this.workspaceStore.getActiveWorkspace();
        if (ws.tabs.length > 1) {
          const curIdx = Math.max(0, ws.tabs.findIndex((t) => t.id === ws.activeTabId));
          const delta = input.shift ? -1 : 1;
          const next = ws.tabs[(curIdx + delta + ws.tabs.length) % ws.tabs.length];
          if (next) this.switchTab(next.id);
        }
        return;
      }
      if (key === 'W' && !input.shift) {
        event?.preventDefault?.();
        const ws = this.workspaceStore.getActiveWorkspace();
        if (ws.activeTabId) this.closeTab(ws.activeTabId);
        return;
      }
      if (key === 'T' && input.shift) {
        event?.preventDefault?.();
        this.reopenClosedTab();
        return;
      }
      if (!input.shift && /^[1-9]$/.test(key)) {
        event?.preventDefault?.();
        const ws = this.workspaceStore.getActiveWorkspace();
        if (ws.tabs.length > 0) {
          const idx = key === '9' ? ws.tabs.length - 1 : Math.min(ws.tabs.length - 1, Number(key) - 1);
          const target = ws.tabs[idx];
          if (target) this.switchTab(target.id);
        }
        return;
      }
    }

    if (!input.control || !input.shift) return;
    if (key === 'L') {
      event?.preventDefault?.();
      if (this.getEffectivePresentationMode() === 'auto-hide') {
        this.autoHideRevealed = true;
      }
      this.sendShellAction('toggle-launcher');
    } else if (key === 'M') {
      event?.preventDefault?.();
      const curMode = this.getEffectivePresentationMode();
      if (curMode !== 'workspace') {
        this.returnToWorkspace();
      } else {
        this.setPresentationMode('immersive', { persist: true });
      }
    } else if (key === 'E') {
      event?.preventDefault?.();
      const mode = this.getEffectivePresentationMode();
      if (mode === 'immersive') {
        this.returnToWorkspace();
      } else if (mode === 'auto-hide') {
        this.setAutoHideRevealed(true);
      }
      const ws = this.workspaceStore.getActiveWorkspace();
      if (ws.activeTabId) this.sendCommandToTab(ws.activeTabId, 'toggle-studio', {});
      this.sendShellAction('open-inspector-studio');
    } else if (key === 'S') {
      event?.preventDefault?.();
      const cur = this.workspaceStore.getSnapshot().prefs.safeMode;
      this.setSafeMode(!cur);
    } else if (key === '0' || key === ')') {
      event?.preventDefault?.();
      const ws = this.workspaceStore.getActiveWorkspace();
      const tab = ws.tabs.find((t) => t.id === ws.activeTabId);
      if (tab) this.restoreOfficialInterface(tab.appId);
    }
  }

  sendShellAction(action, payload = {}) {
    if (this.shellWindow && !this.shellWindow.isDestroyed()) {
      this.shellWindow.webContents.send('retune:shell-action', { action, payload });
    }
  }

  broadcastState() {
    if (this.shellWindow && !this.shellWindow.isDestroyed()) {
      this.shellWindow.webContents.send('retune:state-changed', this.buildFullState());
    }
  }

  getEffectivePresentationMode() {
    const wsSnap = this.workspaceStore.getSnapshot();
    const ws = this.workspaceStore.getActiveWorkspace();
    const activeTab = ws.tabs.find((t) => t.id === ws.activeTabId) || null;
    const activeApp = activeTab ? this.appRegistry.getApp(activeTab.appId) : null;
    if (activeApp && activeApp.presentationMode && activeApp.presentationMode !== 'inherit') {
      return activeApp.presentationMode;
    }
    return wsSnap.prefs.presentationMode || 'workspace';
  }

  setPresentationMode(mode, { appId = null, persist = true } = {}) {
    const valid = ['workspace', 'standalone', 'immersive', 'auto-hide'];
    if (!valid.includes(mode)) return this.getEffectivePresentationMode();
    const prevMode = this.getEffectivePresentationMode();
    if (prevMode === 'workspace' && mode !== 'workspace') {
      this.lastWorkspaceReturnContext = {
        workspaceId: this.workspaceStore.getActiveWorkspace().id,
        presentationMode: 'workspace'
      };
    }
    if (appId) {
      this.appRegistry.updateApp(appId, { presentationMode: mode });
    } else {
      const ws = this.workspaceStore.getActiveWorkspace();
      const activeTab = ws.tabs.find((t) => t.id === ws.activeTabId);
      const activeApp = activeTab ? this.appRegistry.getApp(activeTab.appId) : null;
      if (activeApp && activeApp.presentationMode && activeApp.presentationMode !== 'inherit') {
        this.appRegistry.updateApp(activeApp.id, { presentationMode: 'inherit' });
      }
      if (persist) {
        this.workspaceStore.setPresentationMode(mode);
      }
    }
    if (mode !== 'auto-hide') {
      this.autoHideRevealed = false;
    }
    if (mode !== 'immersive') {
      this.immersiveRecoveryRevealed = false;
    }
    this.syncTitleBarOverlay();
    this.relayoutViews();
    this.broadcastState();
    return mode;
  }

  setAutoHideRevealed(flag) {
    const next = Boolean(flag);
    if (this.autoHideRevealed === next) return next;
    this.autoHideRevealed = next;
    this.relayoutViews();
    this.broadcastState();
    return next;
  }

  setImmersiveRecoveryRevealed(flag) {
    const next = Boolean(flag);
    this.immersiveRecoveryRevealed = next;
    if (this.getEffectivePresentationMode() === 'immersive' && !this.layoutMetrics.overlayOpen) {
      this.immersiveEdgeReveal?.setActive(true);
      this.immersiveEdgeReveal?.setManualPinned(next);
    } else {
      this.immersiveEdgeReveal?.setManualPinned(false);
    }
    this.relayoutViews();
    this.broadcastState();
    return next;
  }

  reattachTabToWorkspace(tabId, { targetWorkspaceId = null } = {}) {
    const entry = this.tabViews.get(tabId);
    if (!entry) return null;
    const moved = this.moveTabToWindow(tabId, 'main', { activate: true });
    if (targetWorkspaceId) {
      this.workspaceStore.adoptTabIntoWorkspace(tabId, targetWorkspaceId);
    }
    this.workspaceStore.setPresentationMode('workspace');
    this.layoutMetrics.overlayOpen = false;
    this.autoHideRevealed = false;
    this.immersiveRecoveryRevealed = false;
    this.immersiveEdgeReveal?.destroy();
    this.presenceManager.setActiveTab(tabId);
    this.syncTitleBarOverlay();
    this.relayoutViews();
    if (this.shellWindow && !this.shellWindow.isDestroyed()) {
      if (this.shellWindow.isMinimized()) this.shellWindow.restore();
      this.shellWindow.show();
      this.shellWindow.focus();
    }
    this.broadcastState();
    return {
      reattached: true,
      tabId,
      workspaceId: moved?.workspaceId || this.workspaceStore.getActiveWorkspace().id
    };
  }

  reattachWindowTabsToWorkspace(windowId) {
    const sec = this.secondaryWindows.get(windowId);
    if (!sec) return null;
    const ids = sec.tabIds.slice();
    let lastTabId = null;
    for (const tid of ids) {
      this.moveTabToWindow(tid, 'main', { activate: true });
      lastTabId = tid;
    }
    if (lastTabId) {
      return this.reattachTabToWorkspace(lastTabId);
    }
    return null;
  }

  returnToWorkspace({ tabId = null } = {}) {
    if (tabId && this.detachedWindows.has(tabId)) {
      return this.reattachTabToWorkspace(tabId);
    }

    const wsSnap = this.workspaceStore.getSnapshot();
    const targetWsId =
      this.lastWorkspaceReturnContext?.workspaceId &&
      wsSnap.workspaces.some((w) => w.id === this.lastWorkspaceReturnContext.workspaceId)
        ? this.lastWorkspaceReturnContext.workspaceId
        : wsSnap.activeWorkspaceId;

    const curWs = this.workspaceStore.getActiveWorkspace();
    const curTabId = tabId || curWs.activeTabId;
    if (curTabId && targetWsId && curWs.id !== targetWsId) {
      this.workspaceStore.adoptTabIntoWorkspace(curTabId, targetWsId);
    } else if (targetWsId && curWs.id !== targetWsId) {
      this.workspaceStore.switchWorkspace(targetWsId);
    }

    // Clear per-app presentation override if active app locked itself to standalone/immersive
    const finalWs = this.workspaceStore.getActiveWorkspace();
    const activeTab = finalWs.tabs.find((t) => t.id === (curTabId || finalWs.activeTabId));
    if (activeTab) {
      const app = this.appRegistry.getApp(activeTab.appId);
      if (app && app.presentationMode && app.presentationMode !== 'inherit') {
        this.appRegistry.updateApp(app.id, { presentationMode: 'inherit' });
      }
      this.presenceManager.setActiveTab(activeTab.id);
    }

    this.workspaceStore.setPresentationMode('workspace');
    this.autoHideRevealed = false;
    this.immersiveRecoveryRevealed = false;
    this.layoutMetrics.overlayOpen = false;
    this.syncTitleBarOverlay();
    this.relayoutViews();
    this.broadcastState();
    return { returned: true, workspaceId: finalWs.id, activeTabId: finalWs.activeTabId, presentationMode: 'workspace' };
  }

  syncTitleBarOverlay() {
    if (!this.shellWindow || this.shellWindow.isDestroyed()) return;
    const prefs = this.workspaceStore.getSnapshot().prefs;
    const isLight = prefs.shellTheme === 'light';
    const density = prefs.chrome?.density || 'compact';
    const overlayHeight = density === 'minimal' ? 34 : density === 'expanded' ? 48 : 42;
    const mat = prefs.windowMaterial || 'opaque';
    const hasBackdropMat = process.platform === 'win32' && ['mica', 'acrylic', 'tabbed'].includes(mat);
    const color = hasBackdropMat ? '#00000000' : (isLight ? '#F4F6FA' : '#000000');
    const symbolColor = isLight ? '#0D1320' : '#E6ECF5';
    try {
      this.shellWindow.setBackgroundColor(isLight ? '#F4F6FA' : '#000000');
      if (process.platform === 'win32' && typeof this.shellWindow.setBackgroundMaterial === 'function') {
        this.shellWindow.setBackgroundMaterial(hasBackdropMat ? mat : 'none');
      }
      if (typeof this.shellWindow.setTitleBarOverlay === 'function') {
        this.shellWindow.setTitleBarOverlay({ color: isLight ? '#F4F6FA' : '#000000', symbolColor, height: overlayHeight });
      }
    } catch {
      // Unsupported on non-Windows or older OS builds cleanly ignored
    }
  }

  resolveNavigationContext(explicitTabId = null) {
    if (this.layoutMetrics.overlayOpen) {
      return {
        context: 'launcher',
        activeViewType: 'launcher',
        tabId: null,
        appId: null,
        appName: 'Retune Launcher',
        canGoBack: false,
        canGoForward: false,
        canReload: false,
        isSplitPane: false
      };
    }

    const ws = this.workspaceStore.getActiveWorkspace();
    const visibleIds = [];
    if (ws.splitView?.enabled && ws.splitView.primaryTabId && ws.splitView.secondaryTabId) {
      visibleIds.push(ws.splitView.primaryTabId, ws.splitView.secondaryTabId);
    } else if (ws.activeTabId) {
      visibleIds.push(ws.activeTabId);
    }

    let targetTabId = null;
    if (explicitTabId && visibleIds.includes(explicitTabId)) {
      targetTabId = explicitTabId;
    } else if (explicitTabId && !visibleIds.includes(explicitTabId)) {
      // Refuse background tab navigation when caller passed a non-visible tab
      return {
        context: 'background-blocked',
        activeViewType: ws.splitView?.enabled ? 'split' : 'app',
        tabId: null,
        appId: null,
        appName: null,
        canGoBack: false,
        canGoForward: false,
        canReload: false,
        isSplitPane: Boolean(ws.splitView?.enabled)
      };
    } else if (ws.splitView?.enabled && this.focusedSplitTabId && visibleIds.includes(this.focusedSplitTabId)) {
      targetTabId = this.focusedSplitTabId;
    } else {
      targetTabId = ws.activeTabId || visibleIds[0] || null;
    }

    if (!targetTabId) {
      return {
        context: 'empty-workspace',
        activeViewType: 'empty',
        tabId: null,
        appId: null,
        appName: ws.name || 'Workspace',
        canGoBack: false,
        canGoForward: false,
        canReload: false,
        isSplitPane: false
      };
    }

    const entry = this.tabViews.get(targetTabId);
    const wc = entry?.view && !entry.view.webContents.isDestroyed() ? entry.view.webContents : null;
    const tab = ws.tabs.find((t) => t.id === targetTabId) || null;
    const app = tab ? this.appRegistry.getApp(tab.appId) : null;
    const navHistory = wc?.navigationHistory || wc;
    const canGoBack = Boolean(
      typeof navHistory?.canGoBack === 'function' ? navHistory.canGoBack() : false
    );
    const canGoForward = Boolean(
      typeof navHistory?.canGoForward === 'function' ? navHistory.canGoForward() : false
    );

    return {
      context: 'app',
      activeViewType: ws.splitView?.enabled ? 'split' : 'app',
      tabId: targetTabId,
      appId: app?.id || tab?.appId || null,
      appName: app?.name || tab?.title || 'Application',
      canGoBack,
      canGoForward,
      canReload: Boolean(wc),
      isSplitPane: Boolean(ws.splitView?.enabled)
    };
  }

  navigateActiveContext(action, explicitTabId = null) {
    const ctx = this.resolveNavigationContext(explicitTabId);
    if (ctx.context !== 'app' || !ctx.tabId) {
      return {
        ok: false,
        isolated: true,
        context: ctx.context,
        reason: ctx.context === 'launcher' ? 'launcher-active' : 'no-visible-tab'
      };
    }
    const entry = this.tabViews.get(ctx.tabId);
    const wc = entry?.view && !entry.view.webContents.isDestroyed() ? entry.view.webContents : null;
    if (!wc) {
      return { ok: false, isolated: true, context: ctx.context, reason: 'webcontents-unavailable' };
    }
    if (action === 'reload') {
      wc.reload();
      return { ok: true, action, tabId: ctx.tabId, context: 'app' };
    }
    const navHistory = wc.navigationHistory || wc;
    if (action === 'back') {
      if (typeof navHistory?.canGoBack === 'function' && navHistory.canGoBack()) {
        navHistory.goBack();
        this.broadcastState();
        return { ok: true, action, tabId: ctx.tabId, context: 'app' };
      }
      return { ok: false, isolated: false, action, tabId: ctx.tabId, reason: 'no-back-history' };
    }
    if (action === 'forward') {
      if (typeof navHistory?.canGoForward === 'function' && navHistory.canGoForward()) {
        navHistory.goForward();
        this.broadcastState();
        return { ok: true, action, tabId: ctx.tabId, context: 'app' };
      }
      return { ok: false, isolated: false, action, tabId: ctx.tabId, reason: 'no-forward-history' };
    }
    return { ok: false, reason: 'unknown-action' };
  }

  buildFullState() {
    const wsSnap = this.workspaceStore.getSnapshot();
    const apps = this.appRegistry.listApps();
    const ws = this.workspaceStore.getActiveWorkspace();
    const activeTab = ws.tabs.find((t) => t.id === ws.activeTabId) || null;
    const activeApp = activeTab ? this.appRegistry.getApp(activeTab.appId) : null;
    const activeProfile = activeApp ? this.profileManager.getActiveProfileForApp(activeApp) : null;
    const activeAdapter = activeApp ? getAdapter(activeApp.adapterId) : null;

    const sysLocale = typeof app?.getLocale === 'function' ? app.getLocale() : 'en-US';
    return {
      appVersion: typeof app?.getVersion === 'function' ? app.getVersion() : '0.0.1',
      systemLocale: sysLocale,
      isSystemRtl: isRtlLocale(sysLocale),
      firstRunEligible: Boolean(
        !wsSnap.prefs?.firstRunCompleted &&
        (process.env.RETUNE_TEST_PROBE !== '1' || process.env.RETUNE_TEST_FIRST_RUN === '1')
      ),
      prefs: wsSnap.prefs,
      effectivePresentationMode: this.getEffectivePresentationMode(),
      autoHideRevealed: this.autoHideRevealed,
      immersiveRecoveryRevealed: this.immersiveRecoveryRevealed,
      previousWorkspaceId: this.previousWorkspaceId,
      startupNotice: this.startupNotice,
      activeWorkspaceId: wsSnap.activeWorkspaceId,
      workspaces: wsSnap.workspaces,
      apps,
      activeTab,
      activeApp,
      activeProfile,
      activeAppTheme: activeProfile
        ? resolveTheme(activeProfile.portable?.themeId, activeProfile.portable?.themeTokens)
        : null,
      activeAdapter,
      savedLayouts: activeApp ? (this.profileManager.listSavedLayouts?.(activeApp.id) || []) : [],
      savedEnvironments: activeApp ? (this.profileManager.listSavedEnvironments?.(activeApp.id) || []) : [],
      savedPalettes: this.profileManager.listSavedPalettes?.() || [],
      experienceState: activeApp ? (this.profileManager.getExperienceStateForApp?.(activeApp.id) || null) : null,
      sessions: this.sessionManager.listSessions(),
      presence: this.presenceManager.getStatus(),
      overlayOpen: this.layoutMetrics.overlayOpen,
      navigationContext: this.resolveNavigationContext(),
      inspectorWidth: this.layoutMetrics.inspectorWidth,
      immersiveEdgeReveal: this.immersiveEdgeReveal ? this.immersiveEdgeReveal.getStatus() : null,
      secondaryWindowCount: this.secondaryWindows.size,
      detachedTabIds: Array.from(this.detachedWindows.keys()),
      miniPlayerOpen: Boolean(this.miniPlayerManager?.isOpen()),
      miniPlayerVisible: Boolean(this.miniPlayerManager?.isVisible?.() ?? this.miniPlayerManager?.isOpen()),
      miniPlayerOnDifferentDisplay: Boolean(this.miniPlayerManager?.getState?.()?.onDifferentDisplay),
      miniPlayerMode: this.miniPlayerManager?.mode || 'compact',
      miniPlayerSmartMode: Boolean(this.miniPlayerManager?.smartMode),
      protectedTabCount: this._countProtectedTabs(),
      chromiumExtensions: this.chromiumExtManager ? this.chromiumExtManager.listExtensions() : []
    };
  }

  setLayoutMetrics(metrics = {}) {
    if (typeof metrics.topChromeHeight === 'number') {
      this.layoutMetrics.topChromeHeight = Math.max(0, Math.min(180, Math.round(metrics.topChromeHeight)));
    }
    if (typeof metrics.leftRailWidth === 'number') {
      this.layoutMetrics.leftRailWidth = Math.max(0, Math.min(280, Math.round(metrics.leftRailWidth)));
    }
    if (typeof metrics.inspectorWidth === 'number') {
      this.layoutMetrics.inspectorWidth = Math.max(0, Math.min(540, Math.round(metrics.inspectorWidth)));
    }
    let overlayChanged = false;
    if (typeof metrics.overlayOpen === 'boolean') {
      overlayChanged = metrics.overlayOpen !== this.layoutMetrics.overlayOpen;
      this.layoutMetrics.overlayOpen = metrics.overlayOpen;
    }
    this.relayoutViews();
    if (overlayChanged) {
      this.broadcastState();
    }
    return { ...this.layoutMetrics };
  }

  _notifyTabHostVisibility(entry, isVisible) {
    if (!entry?.view || entry.view.webContents.isDestroyed()) return;
    const vis = Boolean(isVisible);
    if (entry._lastHostVisible === vis) return;
    entry._lastHostVisible = vis;
    entry.view.webContents.executeJavaScript(`window.__retuneSceneEngine?.setHostVisible?.(${vis})`).catch(() => {});
  }

  relayoutViews() {
    if (!this.shellWindow || this.shellWindow.isDestroyed()) return;
    const [winW, winH] = this.shellWindow.getContentSize();
    const ws = this.workspaceStore.getActiveWorkspace();
    const mode = this.getEffectivePresentationMode();
    const isImmersive = !this.layoutMetrics.overlayOpen && mode === 'immersive';
    this.immersiveEdgeReveal?.setActive(isImmersive);

    let top = this.layoutMetrics.topChromeHeight;
    let left = this.layoutMetrics.leftRailWidth;
    const right = this.layoutMetrics.inspectorWidth;

    if (!this.layoutMetrics.overlayOpen) {
      if (mode === 'immersive') {
        // Edge-to-edge zero website layout jump: floating ImmersiveEdgeReveal overlays top edge without resizing views
        top = 0;
        left = 0;
      } else if (mode === 'auto-hide') {
        top = this.autoHideRevealed ? Math.max(36, this.layoutMetrics.topChromeHeight || 38) : 4;
        left = this.autoHideRevealed ? this.layoutMetrics.leftRailWidth : 0;
      } else if (mode === 'standalone') {
        left = 0;
      }
    }

    const availW = Math.max(120, winW - left - right);
    const availH = Math.max(120, winH - top);

    const visibleBoundsMap = new Map();
    const fsEntry = this.fullscreenGuestTabId ? this.tabViews.get(this.fullscreenGuestTabId) : null;
    if (fsEntry && !fsEntry.isDetached && fsEntry.view && !fsEntry.view.webContents.isDestroyed()) {
      visibleBoundsMap.set(this.fullscreenGuestTabId, { x: 0, y: 0, width: winW, height: winH });
    } else if (!this.layoutMetrics.overlayOpen) {
      if (ws.splitView?.enabled && ws.splitView.primaryTabId && ws.splitView.secondaryTabId) {
        const divider = 6;
        const primaryW = Math.max(120, Math.round((availW - divider) * (ws.splitView.ratio || 0.5)));
        const secondaryW = Math.max(120, availW - primaryW - divider);
        visibleBoundsMap.set(ws.splitView.primaryTabId, { x: left, y: top, width: primaryW, height: availH });
        visibleBoundsMap.set(ws.splitView.secondaryTabId, {
          x: left + primaryW + divider,
          y: top,
          width: secondaryW,
          height: availH
        });
      } else if (ws.activeTabId) {
        visibleBoundsMap.set(ws.activeTabId, { x: left, y: top, width: availW, height: availH });
      }
    }

    for (const [tabId, entry] of this.tabViews) {
      if (entry.isDetached || !entry.view || entry.view.webContents.isDestroyed()) continue;
      const bounds = visibleBoundsMap.get(tabId);
      const tabObj = ws.tabs.find((t) => t.id === tabId);
      const keepActive = Boolean(bounds) || Boolean(tabObj?.playingAudio);
      if (typeof entry.view.webContents.setBackgroundThrottling === 'function') {
        entry.view.webContents.setBackgroundThrottling(!keepActive);
      }
      const isMinimized = Boolean(this.shellWindow && !this.shellWindow.isDestroyed() && this.shellWindow.isMinimized());
      if (bounds) {
        entry.view.setVisible(true);
        entry.view.setBounds(bounds);
        this._notifyTabHostVisibility(entry, !isMinimized);
      } else {
        entry.view.setVisible(false);
        this._notifyTabHostVisibility(entry, false);
      }
    }
  }

  _buildBootstrapConfigForApp(app) {
    const prefs = this.workspaceStore.getSnapshot().prefs;
    const profile = this.profileManager.getActiveProfileForApp(app);
    const adapter = getAdapter(app.adapterId);
    const theme = resolveTheme(profile.portable.themeId, profile.portable.themeTokens);
    const combinedCss = [
      compileThemeCss(theme, profile.portable.customCss, prefs.safeMode),
      compileComponentOverridesCss(profile.portable.componentOverrides || {}, prefs.safeMode),
      app.customCss || ''
    ].filter(Boolean).join('\n');

    let origin = '';
    try {
      origin = new URL(app.url).origin;
    } catch {
      origin = '';
    }
    const extensions = this.extensionManager.getActiveExtensionsForContext({
      appId: app.id,
      origin,
      safeMode: prefs.safeMode
    });

    return {
      appId: app.id,
      appCategory: app.category || 'general',
      adapterId: adapter.id,
      layoutPreset: profile.portable.layoutPreset || 'original',
      themeId: profile.portable.themeId || 'champagne',
      themeTokens: profile.portable.themeTokens || {},
      componentOverrides: profile.portable.componentOverrides || {},
      showYtmCornerArt: Boolean(profile.portable.showYtmCornerArt),
      typographyPreset: prefs.typographyPreset || 'retune-signature',
      playbackBarStyle: prefs.playbackBarStyle || 'floating',
      visualizerStyle: prefs.visualizerStyle || 'bars',
      atmosphere: prefs.atmosphere || { enabled: false, intensity: 0.72, saturation: 0.85, blur: 42, oledPreservation: true, audioReactive: true },
      presentation: prefs.presentation || { deckArrangement: 'balanced', panelOpen: false, panelDock: 'right', panelWidth: 344, panelTab: 'now' },
      themeMode: theme.mode,
      themeCss: combinedCss,
      customCss: '',
      safeMode: prefs.safeMode,
      visualQuality: profile?.portable?.visualQuality || prefs.visualQuality || 'pizzazz',
      hostedInShell: true,
      miniPlayerCompatibility: prefs.miniPlayerCompatibility || 'none',
      studioLayout: normalizeStudioLayout(profile.portable.studioLayout || {}),
      environment: profile.portable.environment || null,
      audioState: normalizeAudioState(profile.portable.audioPreset || {}),
      resonanceConfig: normalizeResonanceConfig(profile.portable.resonanceConfig || {}),
      extensions,
      regionsMeta: adapter.regions || []
    };
  }

  async _injectIntoGuestView(webContents, app) {
    if (!webContents || webContents.isDestroyed()) return;
    const prefs = this.workspaceStore.getSnapshot().prefs;
    if (prefs.safeMode) return; // Safe Mode skips all modifications cleanly

    const currentUrl = webContents.getURL() || '';
    if (!currentUrl || currentUrl === 'about:blank') return;

    const assets = this.getRuntimeAssets();
    if (assets.trustedHtmlJs && !webContents.__retuneTrustedHtmlInjected) {
      try {
        await webContents.executeJavaScript(assets.trustedHtmlJs, true);
        webContents.__retuneTrustedHtmlInjected = true;
      } catch {
        // Retry on next navigation if context wasn't ready
      }
    }
    if (assets.audioEngineJs && !webContents.__retuneAudioEngineInjected) {
      try {
        if (assets.fidelityWorkletJs) {
          await webContents.executeJavaScript(
            `window.__retuneFidelityWorkletSource = ${JSON.stringify(assets.fidelityWorkletJs)};`,
            true
          );
        }
        try {
          const modelsMap = {};
          for (const modelId of ['retune-bwe-lite-v1', 'retune-spectral-bwe-v2']) {
            try {
              const weights = this.fidelityModelManager?.getModelWeights(modelId);
              if (weights) modelsMap[modelId] = weights;
            } catch {
              // Skip missing/unverified individual model cleanly
            }
          }
          if (Object.keys(modelsMap).length > 0) {
            const primary = modelsMap['retune-bwe-lite-v1'] || modelsMap['retune-spectral-bwe-v2'];
            await webContents.executeJavaScript(
              `window.__retuneFidelityModel = ${JSON.stringify(primary)}; window.__retuneFidelityModels = ${JSON.stringify(modelsMap)};`,
              true
            );
          }
        } catch {
          // Model absent or unverified — neural mode stays cleanly unavailable
        }
        await webContents.executeJavaScript(assets.audioEngineJs, true);
        webContents.__retuneAudioEngineInjected = true;
      } catch {
        // Retry on next navigation if context wasn't ready
      }
    }

    // Preserve YTM Retune enhancement engine injection for YouTube Music
    if ((app.id === 'youtube-music' || app.adapterId === 'youtube-music') && typeof this.injectYtmEngine === 'function') {
      await this.injectYtmEngine(webContents);
    }

    // Scope local offline variable fonts to media-domain apps unless set to system-native
    const adapter = getAdapter(app.adapterId);
    const isMediaSurface = app.category === 'media' || adapter.domain === 'media';
    if (isMediaSurface && prefs.typographyPreset !== 'system-native' && !webContents.__retuneFontsInjectedForLoad) {
      webContents.__retuneFontsInjectedForLoad = true;
      try {
        const fontCss = getLocalFontCss({ guestSafe: true });
        if (fontCss) {
          await webContents.insertCSS(fontCss);
        }
      } catch {
        // Non-fatal fallback to native OS font stack
      }
    }

    if (webContents.__retuneRuntimeInjectedForLoad) return;
    webContents.__retuneRuntimeInjectedForLoad = true;

    try {
      if (isMediaSurface && assets.mediaDesignCss) {
        await webContents.insertCSS(assets.mediaDesignCss);
      }
      if (assets.layoutsCss) {
        await webContents.insertCSS(assets.layoutsCss);
      }
      if (isMediaSurface && assets.presentationCss) {
        await webContents.insertCSS(assets.presentationCss);
      }
      if (isMediaSurface && assets.signatureDesignCss) {
        await webContents.insertCSS(assets.signatureDesignCss);
      }
      if (isMediaSurface && assets.euphoriaDesignCss) {
        await webContents.insertCSS(assets.euphoriaDesignCss);
      }
      if (isMediaSurface && assets.livingLyricsCss) {
        await webContents.insertCSS(assets.livingLyricsCss);
      }
      if (assets.sceneCss) {
        await webContents.insertCSS(assets.sceneCss);
      }
      if (isMediaSurface && assets.atmosphereJs) {
        await webContents.executeJavaScript(assets.atmosphereJs, true);
      }
      if (assets.sceneEngineJs) {
        await webContents.executeJavaScript(assets.sceneEngineJs, true);
      }
      if (isMediaSurface && assets.videoBridgeJs) {
        await webContents.executeJavaScript(assets.videoBridgeJs, true);
      }
      if (isMediaSurface && assets.mediaClockJs) {
        await webContents.executeJavaScript(assets.mediaClockJs, true);
      }
      if (isMediaSurface && assets.syllablePredictorJs) {
        await webContents.executeJavaScript(assets.syllablePredictorJs, true);
      }
      if (isMediaSurface && assets.livingLyricsJs) {
        await webContents.executeJavaScript(assets.livingLyricsJs, true);
      }
      if (isMediaSurface && assets.lyricsOffsetJs) {
        await webContents.executeJavaScript(assets.lyricsOffsetJs, true);
      }
      if (isMediaSurface && assets.lyricsSourceSelectorJs) {
        await webContents.executeJavaScript(assets.lyricsSourceSelectorJs, true);
      }
      if (adapter.id === 'youtube-music' && assets.mediaSessionJs) {
        await webContents.executeJavaScript(assets.mediaSessionJs, true);
      } else if (assets.universalMediaJs) {
        await webContents.executeJavaScript(assets.universalMediaJs, true);
      }
      if (adapter.id === 'youtube' && assets.youtubeCanvasCss) {
        await webContents.insertCSS(assets.youtubeCanvasCss);
      }
      if (isMediaSurface && assets.contentVisibilityJs) {
        await webContents.executeJavaScript(assets.contentVisibilityJs, true);
      }
      if (isMediaSurface && assets.artworkIntegrityJs) {
        await webContents.executeJavaScript(assets.artworkIntegrityJs, true);
      }
      if (adapter.id === 'youtube-music' && assets.presentationJs) {
        await webContents.executeJavaScript(assets.presentationJs, true);
      }
      if (adapter.id === 'youtube' && assets.youtubeExperienceJs) {
        await webContents.executeJavaScript(assets.youtubeExperienceJs, true);
      }
      if (assets.runtimeJs) {
        await webContents.executeJavaScript(assets.runtimeJs, true);
      }
      const cfg = this._buildBootstrapConfigForApp(app);
      await webContents.executeJavaScript(
        `window.__retuneRuntime?.applyConfig(${JSON.stringify(cfg)})`,
        true
      );
    } catch (err) {
      webContents.__retuneRuntimeInjectedForLoad = false;
      this.diagnostics.recordError('guest-inject', err?.message || 'Injection error', { appId: app.id });
    }

    if (this.chromiumExtHost) {
      try {
        await this.chromiumExtHost.injectMatchingContentScripts(webContents, app, prefs.safeMode);
      } catch (err) {
        this.diagnostics.recordError('crx-inject', err?.message || 'Chromium extension injection error', { appId: app.id });
      }
    }
  }

  _createGuestView(tab, app) {
    const guestPreload = path.join(this.repoRoot, 'preload.js');
    const originalUserAgent = this.shellWindow?.webContents?.getUserAgent() || '';
    const ses = this.getElectronSession(app.sessionId, originalUserAgent);

    // Enforce per-app permissions on this session
    const view = new WebContentsView({
      webPreferences: {
        preload: guestPreload,
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        backgroundThrottling: true
      }
    });

    const wc = view.webContents;
    if (process.env.YTM_HEADLESS_SILENT === '1' || tab.muted) {
      wc.setAudioMuted(true);
    }

    const wcId = wc.id;
    this.tabViews.set(tab.id, {
      view,
      appId: app.id,
      sessionId: app.sessionId || 'default',
      webContentsId: wcId,
      suspended: false,
      isDetached: false,
      windowId: 'main'
    });
    this.webContentsToTab.set(wcId, tab.id);

    wc.on('before-input-event', (e, input) => {
      this._handleRecoveryShortcuts(input, e);
    });

    wc.on('did-start-navigation', (_e, url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        wc.__retuneTrustedHtmlInjected = false;
        wc.__ytmEngineInjectedForLoad = false;
        wc.__retuneAudioEngineInjected = false;
        wc.__retuneRuntimeInjectedForLoad = false;
        wc.__retuneCrxShimInjected = false;
        this.workspaceStore.updateTabMeta(tab.id, { loading: true, error: null });
        this.broadcastState();
      }
    });

    wc.on('did-navigate', (_e, url) => {
      this.activeCaptureByWc.delete(wc.id);
      this.tabActivityByTab.delete(tab.id);
      this.chromiumExtHost?.dispatchWebNavigation('onCommitted', {
        tabId: tab.id,
        appId: app.id,
        url
      });
      this.broadcastState();
    });

    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame) {
        this.chromiumExtHost?.dispatchWebNavigation('onHistoryStateUpdated', {
          tabId: tab.id,
          appId: app.id,
          url
        });
        this.broadcastState();
      }
    });

    wc.on('focus', () => {
      const wsCur = this.workspaceStore.getActiveWorkspace();
      if (wsCur.splitView?.enabled && (wsCur.splitView.primaryTabId === tab.id || wsCur.splitView.secondaryTabId === tab.id)) {
        if (this.focusedSplitTabId !== tab.id) {
          this.focusedSplitTabId = tab.id;
          this.broadcastState();
        }
      }
    });

    wc.on('enter-html-full-screen', () => {
      this.fullscreenGuestTabId = tab.id;
      this.relayoutViews();
      this.broadcastState();
    });
    wc.on('leave-html-full-screen', () => {
      if (this.fullscreenGuestTabId === tab.id) {
        this.fullscreenGuestTabId = null;
        this.relayoutViews();
        this.broadcastState();
      }
    });
    wc.on('destroyed', () => {
      if (this.fullscreenGuestTabId === tab.id) {
        this.fullscreenGuestTabId = null;
        this.relayoutViews();
      }
    });

    wc.on('dom-ready', () => {
      this._injectIntoGuestView(wc, app);
    });

    wc.on('did-finish-load', () => {
      const currentUrl = wc.getURL() || tab.url;
      this.workspaceStore.updateTabMeta(tab.id, {
        loading: false,
        title: wc.getTitle() || app.name,
        url: currentUrl
      });
      this._injectIntoGuestView(wc, app);
      this.chromiumExtHost?.dispatchWebNavigation('onCompleted', {
        tabId: tab.id,
        appId: app.id,
        url: currentUrl
      });
      this.broadcastState();
    });

    wc.on('page-title-updated', (_e, title) => {
      this.workspaceStore.updateTabMeta(tab.id, { title });
      this._syncAllSecondaryWindows();
      this.broadcastState();
    });

    wc.on('media-started-playing', () => {
      if (typeof wc.setBackgroundThrottling === 'function') {
        wc.setBackgroundThrottling(false);
      }
      this.workspaceStore.updateTabMeta(tab.id, { playingAudio: true });
      this._syncAllSecondaryWindows();
      this.broadcastState();
    });

    wc.on('media-paused', () => {
      const wsCur = this.workspaceStore.getActiveWorkspace();
      const visible = !this.layoutMetrics.overlayOpen && (wsCur.activeTabId === tab.id || (wsCur.splitView?.enabled && wsCur.splitView.secondaryTabId === tab.id));
      if (!visible && typeof wc.setBackgroundThrottling === 'function') {
        wc.setBackgroundThrottling(true);
      }
      this.workspaceStore.updateTabMeta(tab.id, { playingAudio: false });
      this._syncAllSecondaryWindows();
      this.broadcastState();
    });

    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      this.workspaceStore.updateTabMeta(tab.id, { loading: false, error: `${desc} (${code})` });
      this.diagnostics.recordError('navigation', `${desc} (${code})`, { tabId: tab.id, url });
      this.broadcastState();
    });

    // Respect per-app navigation & isolated Google Sign-In
    wc.on('will-navigate', (event, navigationUrl) => {
      this.chromiumExtHost?.dispatchWebNavigation('onBeforeNavigate', {
        tabId: tab.id,
        appId: app.id,
        url: navigationUrl
      });
      if (this.isGoogleSignInEntryUrl?.(navigationUrl)) {
        event.preventDefault();
        this.openSignInForSession?.(navigationUrl, originalUserAgent, ses, () => {
          if (!wc.isDestroyed()) wc.loadURL(app.url);
        });
      }
    });

    wc.on('will-redirect', (event, redirectUrl) => {
      if (this.isGoogleSignInEntryUrl?.(redirectUrl)) {
        event.preventDefault();
        this.openSignInForSession?.(redirectUrl, originalUserAgent, ses, () => {
          if (!wc.isDestroyed()) wc.loadURL(app.url);
        });
      }
    });

    wc.setWindowOpenHandler(({ url }) => {
      if (this.isGoogleSignInEntryUrl?.(url) || this.isAllowedInAuthWindow?.(url)) {
        this.openSignInForSession?.(url, originalUserAgent, ses, () => {
          if (!wc.isDestroyed()) wc.loadURL(app.url);
        });
        return { action: 'deny' };
      }
      try {
        const targetOrigin = new URL(url).origin;
        const allowedOrigins = Array.isArray(app.origins) ? app.origins : [];
        if (allowedOrigins.includes(targetOrigin)) {
          return { action: 'allow' };
        }
      } catch {
        // invalid URL
      }
      if (process.env.YTM_SKIP_SHELL_OPEN !== '1' && /^https?:\/\//i.test(url)) {
        shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    wc.loadURL(tab.url || app.url);
    return view;
  }

  openTab(appId, options = {}) {
    const app = this.appRegistry.getApp(appId);
    if (!app) throw new Error(`Unknown application: ${appId}`);
    this.appRegistry.markUsed(appId);
    this.profileManager.ensureDefaultProfile(app);

    const tab = this.workspaceStore.openTab(app, options);
    if (options.presentationMode && ['workspace', 'standalone', 'immersive', 'auto-hide'].includes(options.presentationMode)) {
      this.workspaceStore.setPresentationMode(options.presentationMode);
      this.syncTitleBarOverlay();
    }
    this.layoutMetrics.overlayOpen = false;

    if (!this.tabViews.has(tab.id) && this.shellWindow && !this.shellWindow.isDestroyed()) {
      const view = this._createGuestView(tab, app);
      this.shellWindow.contentView.addChildView(view);
    }

    this.presenceManager.setActiveTab(tab.id);
    this.chromiumExtHost?.syncExtensions(this.workspaceStore.getSnapshot().prefs.safeMode);
    this.relayoutViews();
    this.broadcastState();
    return tab;
  }

  switchTab(tabId) {
    const tab = this.workspaceStore.switchTab(tabId);
    if (!tab) return null;
    this.layoutMetrics.overlayOpen = false;
    const entry = this.tabViews.get(tabId);
    if (!entry) {
      const app = this.appRegistry.getApp(tab.appId);
      if (app && this.shellWindow && !this.shellWindow.isDestroyed()) {
        const view = this._createGuestView(tab, app);
        this.shellWindow.contentView.addChildView(view);
      }
    } else if (entry.suspended) {
      this.resumeTab(tabId);
    }
    this.presenceManager.setActiveTab(tabId);
    this.relayoutViews();
    this.broadcastState();
    return tab;
  }

  switchWorkspace(workspaceId) {
    const prevId = this.workspaceStore.getActiveWorkspace().id;
    if (prevId && prevId !== workspaceId) {
      this.previousWorkspaceId = prevId;
    }
    const ws = this.workspaceStore.switchWorkspace(workspaceId);
    if (ws.activeTabId) {
      const tab = ws.tabs.find((t) => t.id === ws.activeTabId);
      if (tab && !this.tabViews.has(tab.id)) {
        const app = this.appRegistry.getApp(tab.appId);
        if (app && this.shellWindow && !this.shellWindow.isDestroyed()) {
          const view = this._createGuestView(tab, app);
          this.shellWindow.contentView.addChildView(view);
        }
      }
      this.presenceManager.setActiveTab(ws.activeTabId);
    } else {
      this.presenceManager.setActiveTab(null);
    }
    this.layoutMetrics.overlayOpen = false;
    this.chromiumExtHost?.syncExtensions(this.workspaceStore.getSnapshot().prefs.safeMode);
    if (prevId && prevId !== workspaceId && this.workspaceStore.getSnapshot().prefs.hibernateInactiveWorkspaces) {
      this._hibernateInactiveWorkspaceViews(workspaceId);
    }
    this.relayoutViews();
    this.broadcastState();
    return ws;
  }

  recordTabActivity(tabId, activity = {}) {
    if (!tabId) return;
    const prev = this.tabActivityByTab.get(tabId) || {};
    this.tabActivityByTab.set(tabId, {
      formDirty: typeof activity.formDirty === 'boolean' ? activity.formDirty : Boolean(prev.formDirty),
      hasActiveCallOrStream: typeof activity.hasActiveCallOrStream === 'boolean'
        ? activity.hasActiveCallOrStream
        : Boolean(prev.hasActiveCallOrStream)
    });
  }

  canSafelySuspendTab(tabId, { allowActiveTab = false } = {}) {
    const entry = this.tabViews.get(tabId);
    if (!entry || entry.suspended) return { safe: false, reason: 'not-live' };
    if (entry.isDetached) return { safe: false, reason: 'detached-window' };
    const snap = this.workspaceStore.getSnapshot();
    let tabObj = null;
    let ownerWs = null;
    for (const ws of snap.workspaces) {
      const hit = ws.tabs.find((t) => t.id === tabId);
      if (hit) {
        tabObj = hit;
        ownerWs = ws;
        break;
      }
    }
    if (!tabObj) return { safe: true, reason: 'orphan' };
    if (tabObj.playingAudio) return { safe: false, reason: 'playing-audio' };
    if (tabObj.pinned) return { safe: false, reason: 'pinned' };
    if (!allowActiveTab && ownerWs && ownerWs.id === snap.activeWorkspaceId) {
      if (ownerWs.activeTabId === tabId) return { safe: false, reason: 'active-tab' };
      if (
        ownerWs.splitView?.enabled &&
        (ownerWs.splitView.primaryTabId === tabId || ownerWs.splitView.secondaryTabId === tabId)
      ) {
        return { safe: false, reason: 'split-view' };
      }
    }
    const wcId = entry.webContentsId;
    if ((this.activeDownloadsByWc.get(wcId) || 0) > 0) {
      return { safe: false, reason: 'active-download' };
    }
    if (this.activeCaptureByWc.has(wcId)) {
      return { safe: false, reason: 'active-capture' };
    }
    const act = this.tabActivityByTab.get(tabId);
    if (act?.formDirty) return { safe: false, reason: 'unsaved-form' };
    if (act?.hasActiveCallOrStream) return { safe: false, reason: 'active-call' };
    return { safe: true, reason: 'idle' };
  }

  _countProtectedTabs() {
    let protectedCount = 0;
    for (const tabId of this.tabViews.keys()) {
      if (!this.canSafelySuspendTab(tabId).safe) {
        protectedCount += 1;
      }
    }
    return protectedCount;
  }

  _hibernateInactiveWorkspaceViews(activeWsId) {
    const snap = this.workspaceStore.getSnapshot();
    let released = 0;
    for (const ws of snap.workspaces) {
      if (ws.id === activeWsId) continue;
      for (const t of ws.tabs) {
        if (this.canSafelySuspendTab(t.id, { allowActiveTab: true }).safe) {
          this.suspendTab(t.id);
          released += 1;
        }
      }
    }
    return released;
  }

  deleteWorkspace(workspaceId, opts = {}) {
    const snap = this.workspaceStore.getSnapshot();
    const target = snap.workspaces.find((w) => w.id === workspaceId);
    const tabsToDestroy = target && opts.force ? target.tabs.map((t) => t.id) : [];
    const nextSnap = this.workspaceStore.deleteWorkspace(workspaceId, opts);
    for (const tid of tabsToDestroy) {
      this._destroyTabView(tid);
      this.presenceManager.clearTab(tid);
      this.diagnostics.removeTab(tid);
    }
    this.chromiumExtHost?.syncExtensions(this.workspaceStore.getSnapshot().prefs.safeMode);
    this.relayoutViews();
    this.broadcastState();
    return nextSnap;
  }

  trimIdleMemory({ aggressive = false } = {}) {
    const activeWs = this.workspaceStore.getActiveWorkspace();
    let released = this._hibernateInactiveWorkspaceViews(activeWs.id);
    if (aggressive) {
      for (const t of activeWs.tabs) {
        if (this.canSafelySuspendTab(t.id).safe) {
          if (this.suspendTab(t.id)) released += 1;
        }
      }
    }
    this.chromiumExtHost?.syncExtensions(this.workspaceStore.getSnapshot().prefs.safeMode);
    return { releasedTabs: released, activeLiveViews: this.tabViews.size };
  }

  _destroyTabView(tabId) {
    const entry = this.tabViews.get(tabId);
    if (entry) {
      this.webContentsToTab.delete(entry.webContentsId);
      this.activeDownloadsByWc.delete(entry.webContentsId);
      this.activeCaptureByWc.delete(entry.webContentsId);
      if (entry.view && !entry.view.webContents.isDestroyed()) {
        if (!entry.isDetached && this.shellWindow && !this.shellWindow.isDestroyed()) {
          this.shellWindow.contentView.removeChildView(entry.view);
        }
        entry.view.webContents.close();
      }
      this.tabViews.delete(tabId);
    }
    const detWin = this.detachedWindows.get(tabId);
    if (detWin && !detWin.isDestroyed()) {
      detWin.__retuneReattaching = true;
      detWin.close();
    }
    this.detachedWindows.delete(tabId);
    this.presenceManager.clearTab(tabId);
    this.diagnostics.removeTab(tabId);
  }

  duplicateTab(tabId) {
    const ws = this.workspaceStore.getActiveWorkspace();
    const tab = ws.tabs.find((t) => t.id === tabId);
    const app = tab ? this.appRegistry.getApp(tab.appId) : null;
    if (!tab || !app) return null;
    const cloned = this.workspaceStore.duplicateTab(tabId, app);
    if (!cloned) return null;
    this.layoutMetrics.overlayOpen = false;
    if (this.shellWindow && !this.shellWindow.isDestroyed()) {
      const view = this._createGuestView(cloned, app);
      this.shellWindow.contentView.addChildView(view);
    }
    this.presenceManager.setActiveTab(cloned.id);
    this.relayoutViews();
    this.broadcastState();
    return cloned;
  }

  closeOtherTabs(tabId) {
    const res = this.workspaceStore.closeOtherTabs(tabId);
    for (const cid of res.closedIds) {
      this._destroyTabView(cid);
    }
    if (res.activeTabId) {
      this.presenceManager.setActiveTab(res.activeTabId);
    }
    this.chromiumExtHost?.syncExtensions(this.workspaceStore.getSnapshot().prefs.safeMode);
    this.relayoutViews();
    this.broadcastState();
    return res;
  }

  closeTabsToRight(tabId) {
    const res = this.workspaceStore.closeTabsToRight(tabId);
    for (const cid of res.closedIds) {
      this._destroyTabView(cid);
    }
    if (res.activeTabId) {
      this.presenceManager.setActiveTab(res.activeTabId);
    }
    this.chromiumExtHost?.syncExtensions(this.workspaceStore.getSnapshot().prefs.safeMode);
    this.relayoutViews();
    this.broadcastState();
    return res;
  }

  closeTab(tabId) {
    const entry = this.tabViews.get(tabId);
    if (entry) {
      const winId = entry.windowId || 'main';
      this.webContentsToTab.delete(entry.webContentsId);
      if (winId === 'main') {
        if (entry.view && !entry.view.webContents.isDestroyed() && this.shellWindow && !this.shellWindow.isDestroyed()) {
          try {
            this.shellWindow.contentView.removeChildView(entry.view);
          } catch {
            // ignore
          }
        }
      } else {
        const sec = this.secondaryWindows.get(winId);
        if (sec) {
          try {
            if (entry.view && !entry.view.webContents.isDestroyed() && sec.win && !sec.win.isDestroyed()) {
              sec.win.contentView.removeChildView(entry.view);
            }
          } catch {
            // ignore
          }
          sec.tabIds = sec.tabIds.filter((id) => id !== tabId);
          if (sec.activeTabId === tabId) sec.activeTabId = sec.tabIds[0] || null;
          if (sec.tabIds.length === 0 && sec.win && !sec.win.isDestroyed()) {
            sec.win.__retuneTransferring = true;
            this.secondaryWindows.delete(winId);
            sec.win.close();
          } else if (sec.tabIds.length > 0) {
            this._syncSecondaryWindow(winId);
          }
        }
      }
      this.detachedWindows.delete(tabId);
      this.activeDownloadsByWc.delete(entry.webContentsId);
      this.activeCaptureByWc.delete(entry.webContentsId);
      if (entry.view && !entry.view.webContents.isDestroyed()) {
        entry.view.webContents.close();
      }
      this.tabViews.delete(tabId);
    }
    this.tabActivityByTab.delete(tabId);
    this.presenceManager.clearTab(tabId);
    this.miniPlayerManager?.clearTab?.(tabId);
    this.diagnostics.removeTab(tabId);

    const res = this.workspaceStore.closeTab(tabId);
    if (res?.activeTabId) {
      const next = this.workspaceStore.getActiveWorkspace().tabs.find((t) => t.id === res.activeTabId);
      if (next && !this.tabViews.has(next.id)) {
        const app = this.appRegistry.getApp(next.appId);
        if (app && this.shellWindow && !this.shellWindow.isDestroyed()) {
          const view = this._createGuestView(next, app);
          this.shellWindow.contentView.addChildView(view);
        }
      }
      this.presenceManager.setActiveTab(res.activeTabId);
    } else {
      this.layoutMetrics.overlayOpen = true;
      this.presenceManager.setActiveTab(null);
    }
    this.chromiumExtHost?.syncExtensions(this.workspaceStore.getSnapshot().prefs.safeMode);
    this.relayoutViews();
    this.broadcastState();
    return res;
  }

  reopenClosedTab() {
    const restored = this.workspaceStore.reopenClosedTab();
    if (!restored) return null;
    const app = this.appRegistry.getApp(restored.appId);
    if (app && this.shellWindow && !this.shellWindow.isDestroyed()) {
      const view = this._createGuestView(restored, app);
      this.shellWindow.contentView.addChildView(view);
    }
    this.layoutMetrics.overlayOpen = false;
    this.chromiumExtHost?.syncExtensions(this.workspaceStore.getSnapshot().prefs.safeMode);
    this.relayoutViews();
    this.broadcastState();
    return restored;
  }

  toggleMute(tabId) {
    const tab = this.workspaceStore.toggleMute(tabId);
    if (!tab) return null;
    const entry = this.tabViews.get(tabId);
    if (entry && entry.view && !entry.view.webContents.isDestroyed()) {
      entry.view.webContents.setAudioMuted(tab.muted);
    }
    this.broadcastState();
    return tab;
  }

  getTabsForWindow(windowId = 'main') {
    const ws = this.workspaceStore.getActiveWorkspace();
    if (windowId === 'main') {
      return ws.tabs.filter((t) => {
        const e = this.tabViews.get(t.id);
        return !e || e.windowId === 'main';
      });
    }
    const sec = this.secondaryWindows.get(windowId);
    if (!sec) return [];
    const allTabs = this.workspaceStore.getSnapshot().workspaces.flatMap((w) => w.tabs);
    return sec.tabIds.map((id) => allTabs.find((t) => t.id === id)).filter(Boolean);
  }

  _layoutSecondaryWindow(windowId) {
    const sec = this.secondaryWindows.get(windowId);
    if (!sec || !sec.win || sec.win.isDestroyed()) return;
    const [w, h] = sec.win.getContentSize();
    const BAR_H = 42;
    const secMin = Boolean(sec.win.isMinimized());
    for (const tid of sec.tabIds) {
      const entry = this.tabViews.get(tid);
      if (!entry?.view || entry.view.webContents.isDestroyed()) continue;
      if (tid === sec.activeTabId) {
        entry.view.setVisible(true);
        entry.view.setBounds({ x: 0, y: BAR_H, width: Math.max(120, w), height: Math.max(80, h - BAR_H) });
        entry.view.webContents.setBackgroundThrottling?.(false);
        this._notifyTabHostVisibility(entry, !secMin);
      } else {
        entry.view.setVisible(false);
        this._notifyTabHostVisibility(entry, false);
      }
    }
  }

  _syncSecondaryWindow(windowId) {
    const sec = this.secondaryWindows.get(windowId);
    if (!sec || !sec.win || sec.win.isDestroyed()) return;
    const prefs = this.workspaceStore.getSnapshot().prefs;
    const tabs = this.getTabsForWindow(windowId);
    sec.win.webContents.send('retune-secondary:state', {
      windowId,
      activeTabId: sec.activeTabId,
      theme: prefs.shellTheme,
      visualQuality: prefs.visualQuality,
      tabs: tabs.map((t) => ({
        id: t.id,
        appId: t.appId,
        title: t.title,
        playingAudio: Boolean(t.playingAudio),
        muted: Boolean(t.muted)
      }))
    });
    this._layoutSecondaryWindow(windowId);
  }

  _syncAllSecondaryWindows() {
    for (const [windowId] of this.secondaryWindows) {
      this._syncSecondaryWindow(windowId);
    }
  }

  switchSecondaryTab(windowId, tabId) {
    const sec = this.secondaryWindows.get(windowId);
    if (!sec || !sec.tabIds.includes(tabId)) return false;
    sec.activeTabId = tabId;
    this._syncSecondaryWindow(windowId);
    return true;
  }

  reorderSecondaryTab(windowId, tabId, targetIndex) {
    const sec = this.secondaryWindows.get(windowId);
    if (!sec) return false;
    const idx = sec.tabIds.indexOf(tabId);
    if (idx === -1) return false;
    const clamped = Math.max(0, Math.min(sec.tabIds.length - 1, Number(targetIndex) || 0));
    sec.tabIds.splice(idx, 1);
    sec.tabIds.splice(clamped, 0, tabId);
    this._syncSecondaryWindow(windowId);
    return true;
  }

  moveTabToWindow(tabId, targetWindowId = 'main', { insertIndex = null, activate = true } = {}) {
    const entry = this.tabViews.get(tabId);
    if (!entry || !entry.view || entry.view.webContents.isDestroyed()) return null;

    const srcWindowId = entry.windowId || 'main';
    // 1. Remove view safely from current host window
    if (srcWindowId === 'main') {
      try {
        if (this.shellWindow && !this.shellWindow.isDestroyed()) {
          this.shellWindow.contentView.removeChildView(entry.view);
        }
      } catch {
        // ignore if already removed
      }
      const ws = this.workspaceStore.getActiveWorkspace();
      if (ws.activeTabId === tabId) {
        const nextMainTab = ws.tabs.find((t) => {
          const e = this.tabViews.get(t.id);
          return t.id !== tabId && (!e || e.windowId === 'main');
        });
        if (nextMainTab) {
          this.workspaceStore.switchTab(nextMainTab.id);
        }
      }
    } else {
      const srcSec = this.secondaryWindows.get(srcWindowId);
      if (srcSec) {
        try {
          if (srcSec.win && !srcSec.win.isDestroyed()) {
            srcSec.win.contentView.removeChildView(entry.view);
          }
        } catch {
          // ignore
        }
        srcSec.tabIds = srcSec.tabIds.filter((id) => id !== tabId);
        if (srcSec.activeTabId === tabId) {
          srcSec.activeTabId = srcSec.tabIds[0] || null;
        }
        if (srcSec.tabIds.length === 0) {
          if (srcSec.win && !srcSec.win.isDestroyed()) {
            srcSec.win.__retuneTransferring = true;
            this.secondaryWindows.delete(srcWindowId);
            srcSec.win.close();
          } else {
            this.secondaryWindows.delete(srcWindowId);
          }
        } else {
          this._syncSecondaryWindow(srcWindowId);
        }
      }
    }

    this.detachedWindows.delete(tabId);

    // 2. Attach live view cleanly into destination window
    if (targetWindowId === 'main') {
      entry.isDetached = false;
      entry.windowId = 'main';
      if (this.shellWindow && !this.shellWindow.isDestroyed()) {
        try {
          this.shellWindow.contentView.addChildView(entry.view);
        } catch {
          // already present
        }
      }
      const adopted = this.workspaceStore.adoptTabIntoWorkspace(tabId, null);
      if (typeof insertIndex === 'number' && Number.isFinite(insertIndex)) {
        this.workspaceStore.reorderTab(tabId, Math.round(insertIndex));
      }
      this.layoutMetrics.overlayOpen = false;
      if (activate) {
        this.workspaceStore.switchTab(tabId);
        this.presenceManager.setActiveTab(tabId);
      }
      this.chromiumExtHost?.syncExtensions(this.workspaceStore.getSnapshot().prefs.safeMode);
      this.relayoutViews();
      this.broadcastState();
      return { tabId, windowId: 'main', workspaceId: adopted?.workspaceId || this.workspaceStore.getActiveWorkspace().id };
    }

    const dstSec = this.secondaryWindows.get(targetWindowId);
    if (!dstSec || !dstSec.win || dstSec.win.isDestroyed()) return null;
    entry.isDetached = true;
    entry.windowId = targetWindowId;
    try {
      dstSec.win.contentView.addChildView(entry.view);
    } catch {
      // ignore
    }
    if (!dstSec.tabIds.includes(tabId)) {
      if (typeof insertIndex === 'number' && Number.isFinite(insertIndex)) {
        const clamped = Math.max(0, Math.min(dstSec.tabIds.length, Math.round(insertIndex)));
        dstSec.tabIds.splice(clamped, 0, tabId);
      } else {
        dstSec.tabIds.push(tabId);
      }
    }
    if (activate) {
      dstSec.activeTabId = tabId;
    }
    this.detachedWindows.set(tabId, dstSec.win);
    this._syncSecondaryWindow(targetWindowId);
    this.chromiumExtHost?.syncExtensions(this.workspaceStore.getSnapshot().prefs.safeMode);
    this.relayoutViews();
    this.broadcastState();
    return { tabId, windowId: targetWindowId };
  }

  detachTab(tabId, opts = {}) {
    const ws = this.workspaceStore.getActiveWorkspace();
    const allTabs = this.workspaceStore.getSnapshot().workspaces.flatMap((w) => w.tabs);
    const tab = allTabs.find((t) => t.id === tabId);
    const app = tab ? this.appRegistry.getApp(tab.appId) : null;
    if (!tab || !app) return null;

    let entry = this.tabViews.get(tabId);
    if (!entry) {
      const view = this._createGuestView(tab, app);
      entry = this.tabViews.get(tabId);
      entry.view = view;
    } else if (entry.windowId === 'main' && this.shellWindow && !this.shellWindow.isDestroyed()) {
      try {
        this.shellWindow.contentView.removeChildView(entry.view);
      } catch {
        // ignore
      }
      if (ws.activeTabId === tabId) {
        const nextMainTab = ws.tabs.find((t) => {
          const e = this.tabViews.get(t.id);
          return t.id !== tabId && (!e || e.windowId === 'main');
        });
        if (nextMainTab) this.workspaceStore.switchTab(nextMainTab.id);
      }
    } else if (entry.windowId && entry.windowId !== 'main') {
      const oldSec = this.secondaryWindows.get(entry.windowId);
      if (oldSec) {
        try {
          if (oldSec.win && !oldSec.win.isDestroyed()) {
            oldSec.win.contentView.removeChildView(entry.view);
          }
        } catch {
          // ignore
        }
        oldSec.tabIds = oldSec.tabIds.filter((id) => id !== tabId);
        if (oldSec.activeTabId === tabId) oldSec.activeTabId = oldSec.tabIds[0] || null;
        if (oldSec.tabIds.length === 0 && oldSec.win && !oldSec.win.isDestroyed()) {
          oldSec.win.__retuneTransferring = true;
          this.secondaryWindows.delete(entry.windowId);
          oldSec.win.close();
        } else {
          this._syncSecondaryWindow(entry.windowId);
        }
      }
    }

    const windowId = `sec-${nextSecondaryWinSeq++}`;
    const iconPath = path.join(this.repoRoot, 'icons', 'icon-128.png');
    const detachedPreload = path.join(this.repoRoot, 'src', 'desktop', 'detached-preload.js');
    const detachedHtml = path.join(this.repoRoot, 'src', 'desktop', 'detached-window.html');
    const b = opts.bounds || {};
    const win = new BrowserWindow({
      width: Math.round(b.width || 1180),
      height: Math.round(b.height || 800),
      ...(typeof b.x === 'number' && typeof b.y === 'number' ? { x: Math.round(b.x), y: Math.round(b.y) } : {}),
      show: opts.focus !== false,
      title: `${app.name} — Retune`,
      backgroundColor: '#000000',
      autoHideMenuBar: true,
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
      webPreferences: {
        preload: detachedPreload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    });

    entry.isDetached = true;
    entry.windowId = windowId;
    const secRecord = { id: windowId, win, tabIds: [tabId], activeTabId: tabId };
    this.secondaryWindows.set(windowId, secRecord);
    this.detachedWindows.set(tabId, win);

    win.loadFile(detachedHtml);
    win.webContents.on('did-finish-load', () => {
      if (!win.isDestroyed()) {
        win.webContents.send('retune-detached:meta', { tabId, windowId, title: tab.title || app.name });
        this._syncSecondaryWindow(windowId);
      }
    });
    win.contentView.addChildView(entry.view);
    this._layoutSecondaryWindow(windowId);
    win.on('resize', () => this._layoutSecondaryWindow(windowId));
    win.on('closed', () => {
      const remaining = secRecord.tabIds.slice();
      this.secondaryWindows.delete(windowId);
      for (const tid of remaining) {
        this.detachedWindows.delete(tid);
      }
      if (!win.__retuneReattaching && !win.__retuneTransferring) {
        for (const tid of remaining) {
          this.closeTab(tid);
        }
      }
    });

    this.relayoutViews();
    this.broadcastState();
    return { detached: true, tabId, windowId };
  }

  openInWindow(appId) {
    const tab = this.openTab(appId, { forceNew: true, activate: false });
    return this.detachTab(tab.id);
  }

  suspendTab(tabId) {
    const entry = this.tabViews.get(tabId);
    if (!entry || entry.suspended) return false;
    this.webContentsToTab.delete(entry.webContentsId);
    this.activeDownloadsByWc.delete(entry.webContentsId);
    this.activeCaptureByWc.delete(entry.webContentsId);
    this.tabActivityByTab.delete(tabId);
    if (entry.view && !entry.view.webContents.isDestroyed()) {
      if (!entry.isDetached && this.shellWindow && !this.shellWindow.isDestroyed()) {
        this.shellWindow.contentView.removeChildView(entry.view);
      }
      entry.view.webContents.close();
    }
    this.tabViews.delete(tabId);
    this.workspaceStore.updateTabMeta(tabId, { suspended: true, playingAudio: false });
    this.broadcastState();
    return true;
  }

  resumeTab(tabId) {
    const ws = this.workspaceStore.getActiveWorkspace();
    const tab = ws.tabs.find((t) => t.id === tabId);
    if (!tab) return false;
    const app = this.appRegistry.getApp(tab.appId);
    if (!app) return false;
    this.workspaceStore.updateTabMeta(tabId, { suspended: false, loading: true });
    if (!this.tabViews.has(tabId) && this.shellWindow && !this.shellWindow.isDestroyed()) {
      const view = this._createGuestView(tab, app);
      this.shellWindow.contentView.addChildView(view);
    }
    this.relayoutViews();
    this.broadcastState();
    return true;
  }

  _startIdleSweep() {
    if (this.idleTimer) clearInterval(this.idleTimer);
    this.idleTimer = setInterval(() => {
      const candidates = this.workspaceStore.findIdleSuspendCandidates();
      for (const tabId of candidates) {
        if (this.canSafelySuspendTab(tabId).safe) {
          this.suspendTab(tabId);
        }
      }
    }, 60_000);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  syncAllTabsConfig() {
    const seenApps = new Set();
    for (const [, entry] of this.tabViews) {
      if (entry.appId && !seenApps.has(entry.appId)) {
        seenApps.add(entry.appId);
        this.syncAppConfigToTabs(entry.appId);
      }
    }
  }

  sendCommandToTab(tabId, type, payload = {}) {
    const entry = this.tabViews.get(tabId);
    if (!entry || !entry.view || entry.view.webContents.isDestroyed()) return false;
    entry.view.webContents.send('retune-app:command', { type, payload });
    return true;
  }

  syncAppConfigToTabs(appId, opts = {}) {
    const app = this.appRegistry.getApp(appId);
    if (!app) return;
    const cfg = this._buildBootstrapConfigForApp(app);
    cfg.audioExplicit = Boolean(opts.audioExplicit);
    if (!cfg.audioExplicit) {
      delete cfg.audioState;
    }
    for (const [tabId, entry] of this.tabViews) {
      if (entry.appId === appId && !entry.view.webContents.isDestroyed()) {
        entry.view.webContents.send('retune-app:command', { type: 'apply-config', payload: cfg });
        if (entry.view && !cfg.safeMode && !entry.view.webContents.__retuneRuntimeInjectedForLoad) {
          this._injectIntoGuestView(entry.view.webContents, app);
        }
      }
      void tabId;
    }
  }

  setSafeMode(flag) {
    const prefs = this.workspaceStore.updatePrefs({ safeMode: Boolean(flag) });
    for (const [, entry] of this.tabViews) {
      if (!entry.view || entry.view.webContents.isDestroyed()) continue;
      entry.view.webContents.send('retune-app:command', {
        type: 'set-safe-mode',
        payload: { safeMode: prefs.safeMode }
      });
      if (!prefs.safeMode) {
        const app = this.appRegistry.getApp(entry.appId);
        if (app) this._injectIntoGuestView(entry.view.webContents, app);
      }
    }
    this.chromiumExtHost?.syncExtensions(prefs.safeMode);
    this.broadcastState();
    return prefs;
  }

  restoreOfficialInterface(appId) {
    const app = this.appRegistry.getApp(appId);
    if (!app) return null;
    const profile = this.profileManager.getActiveProfileForApp(app);
    this.profileManager.updatePortableConfig(profile.id, {
      layoutPreset: 'original',
      themeId: 'native',
      customCss: '',
      studioLayout: makeDefaultStudioLayout()
    });
    this.syncAppConfigToTabs(appId);
    this.broadcastState();
    return this.profileManager.getProfile(profile.id);
  }

  resolveGuestContext(webContentsId) {
    const tabId = this.webContentsToTab.get(webContentsId);
    if (!tabId) return null;
    const entry = this.tabViews.get(tabId);
    if (!entry) return null;
    const app = this.appRegistry.getApp(entry.appId);
    return {
      tabId,
      appId: entry.appId,
      sessionId: entry.sessionId,
      app
    };
  }

  showTabContextMenu(tabId) {
    if (!this.shellWindow || this.shellWindow.isDestroyed()) return;
    const ws = this.workspaceStore.getActiveWorkspace();
    const tabIdx = ws.tabs.findIndex((t) => t.id === tabId);
    const tab = tabIdx >= 0 ? ws.tabs[tabIdx] : null;
    if (!tab) return;
    const hasRightTabs = ws.tabs.slice(tabIdx + 1).some((t) => !t.pinned);
    const hasOtherTabs = ws.tabs.some((t) => t.id !== tabId && !t.pinned);
    const menu = Menu.buildFromTemplate([
      { label: tab.pinned ? 'Unpin Tab' : 'Pin Tab', click: () => { this.workspaceStore.togglePin(tabId); this.broadcastState(); } },
      { label: tab.muted ? 'Unmute Audio' : 'Mute Audio', click: () => this.toggleMute(tabId) },
      { label: 'Duplicate Tab', click: () => this.duplicateTab(tabId) },
      {
        label: 'Split View with Active Tab',
        enabled: ws.tabs.length >= 2 && ws.activeTabId !== tabId,
        click: () => {
          this.workspaceStore.setSplitView({ enabled: true, primaryTabId: ws.activeTabId, secondaryTabId: tabId });
          this.relayoutViews();
          this.broadcastState();
        }
      },
      { label: 'Move to Dedicated Window', click: () => this.detachTab(tabId) },
      { type: 'separator' },
      {
        label: 'Reload Tab',
        click: () => {
          const entry = this.tabViews.get(tabId);
          entry?.view?.webContents?.reload();
        }
      },
      { label: 'Close Tab', click: () => this.closeTab(tabId) },
      { label: 'Close Other Tabs', enabled: hasOtherTabs, click: () => this.closeOtherTabs(tabId) },
      { label: 'Close Tabs to the Right', enabled: hasRightTabs, click: () => this.closeTabsToRight(tabId) },
      {
        label: 'Reopen Closed Tab',
        enabled: Array.isArray(ws.recentlyClosed) && ws.recentlyClosed.length > 0,
        click: () => this.reopenClosedTab()
      }
    ]);
    menu.popup({ window: this.shellWindow });
  }

  getActiveWebContents(tabId) {
    const targetId = tabId || this.workspaceStore.getActiveWorkspace().activeTabId;
    const entry = targetId ? this.tabViews.get(targetId) : null;
    if (entry && entry.view && !entry.view.webContents.isDestroyed()) {
      return entry.view.webContents;
    }
    return null;
  }

  bootstrapInitialTabs(cliArgs = []) {
    const safeFlag = cliArgs.includes('--safe-mode');
    if (safeFlag) {
      this.workspaceStore.updatePrefs({ safeMode: true });
    }
    const appArg = cliArgs.find((a) => a.startsWith('--app='));
    const modeArg = cliArgs.find((a) => a.startsWith('--mode='));
    const launcherFlag = cliArgs.includes('--launcher');
    const prefs = this.workspaceStore.getSnapshot().prefs;
    const startup = prefs.startup || {
      mode: prefs.startupMode === 'default-app' ? 'app' : prefs.startupMode || 'launcher',
      targetAppId: prefs.defaultAppId || 'youtube-music',
      targetWorkspaceId: 'main',
      presentationMode: prefs.presentationMode || 'workspace'
    };

    const requestedMode = modeArg ? modeArg.slice('--mode='.length).trim() : startup.presentationMode;
    if (['workspace', 'standalone', 'immersive', 'auto-hide'].includes(requestedMode)) {
      this.workspaceStore.setPresentationMode(requestedMode);
    }

    if (appArg) {
      const targetAppId = appArg.slice('--app='.length).trim();
      if (this.appRegistry.getApp(targetAppId)) {
        this.openTab(targetAppId, { reuseExisting: true });
        return;
      }
      this.startupNotice = `Startup app "${targetAppId}" was not found; showing Launcher instead.`;
    }

    if (launcherFlag || startup.mode === 'launcher') {
      this.layoutMetrics.overlayOpen = true;
      this.relayoutViews();
      this.broadcastState();
      return;
    }

    if (startup.mode === 'workspace' || startup.mode === 'restore-workspace') {
      if (startup.mode === 'workspace' && startup.targetWorkspaceId) {
        this.workspaceStore.switchWorkspace(startup.targetWorkspaceId);
      }
      const ws = this.workspaceStore.getActiveWorkspace();
      let openedCount = 0;
      if (ws.tabs.length > 0) {
        // Wave 4 lazy tab materialization: instantiate active tab + optional split secondary immediately;
        // inactive saved tabs stay lightweight in WorkspaceStore until selected via switchTab.
        const eagerIds = new Set([ws.activeTabId || ws.tabs[0]?.id]);
        if (ws.splitView?.enabled && ws.splitView.secondaryTabId) {
          eagerIds.add(ws.splitView.secondaryTabId);
        }
        for (const tab of ws.tabs) {
          if (!eagerIds.has(tab.id)) continue;
          const app = this.appRegistry.getApp(tab.appId);
          if (app && !this.tabViews.has(tab.id) && this.shellWindow && !this.shellWindow.isDestroyed()) {
            const view = this._createGuestView(tab, app);
            this.shellWindow.contentView.addChildView(view);
            openedCount += 1;
          }
        }
      }
      if (openedCount > 0) {
        this.layoutMetrics.overlayOpen = false;
        this.relayoutViews();
        this.broadcastState();
        return;
      }
      this.startupNotice = 'Selected workspace had no saved apps to restore; showing Launcher.';
      this.layoutMetrics.overlayOpen = true;
      this.relayoutViews();
      this.broadcastState();
      return;
    }

    if (startup.mode === 'app') {
      const targetApp = this.appRegistry.getApp(startup.targetAppId);
      if (targetApp) {
        this.openTab(targetApp.id, { reuseExisting: true });
        return;
      }
      this.startupNotice = `Startup app "${startup.targetAppId}" is unavailable; recovered safely to Launcher.`;
      this.workspaceStore.updateStartup({ mode: 'launcher' });
      this.layoutMetrics.overlayOpen = true;
      this.relayoutViews();
      this.broadcastState();
      return;
    }

    this.layoutMetrics.overlayOpen = true;
    this.relayoutViews();
    this.broadcastState();
  }

  async clearSessionCookies(sessionId) {
    const partition = this.sessionManager.getPartitionForSession(sessionId);
    const ses = partition ? session.fromPartition(partition) : session.defaultSession;
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.cookies.flushStore();
    return true;
  }

  shutdown() {
    this.immersiveEdgeReveal?.destroy();
    this.tabDragCoordinator?.dispose();
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
  }
}

module.exports = { RetuneWindowManager };
