/**
 * Retune Presentation Engine v4 (src/runtime/retune-presentation-engine.js)
 *
 * Coordinated CANVAS II & Sovereign presentation layer:
 *  - Independent full-height collapsible Navigation Rail (#retune-canvas-rail)
 *  - Framed Content Canvas backdrop & pixel geometry coordinator (#retune-canvas-surface-frame)
 *  - Modular Three-Zone Playback Deck (#retune-sovereign-deck)
 *  - Persistent Media Context Panel (#retune-sovereign-panel)
 *  - Optional Floating Corner Artwork Pill (#retune-floating-art-pill)
 *
 * Subscribes strictly to window.__retuneMediaSession (Single Authoritative Media Session).
 */
(() => {
  'use strict';

  if (window.__retunePresentation && window.__retunePresentation.version >= 6) {
    return;
  }

  const RAIL_ID = 'retune-canvas-rail';
  const FRAME_ID = 'retune-canvas-surface-frame';
  const DECK_ID = 'retune-sovereign-deck';
  const MORE_MENU_ID = 'rt-deck-more-menu';
  const PANEL_ID = 'retune-sovereign-panel';
  const STAGE_ID = 'retune-cinematic-stage';
  const VOL_POPOVER_ID = 'retune-volume-popover';
  const DEVICES_POPOVER_ID = 'retune-devices-popover';
  const FLOATING_ART_ID = 'retune-floating-art-pill';

  const DEFAULT_VOLUME_CONTROL = {
    mode: 'popover',
    liquidIcon: true,
    fillDirection: 'bottom-up',
    showPercentage: false,
    percentagePlacement: 'below',
    percentageFontSizePx: 10,
    percentageColor: '',
    iconSizePx: 20,
    iconStrokeWidth: 1.75,
    gradientStart: '',
    gradientMid: '',
    gradientEnd: '',
    animationIntensity: 'snappy',
    popoverOrientation: 'vertical',
    popoverHeightPx: 176,
    wheelEnabled: true,
    wheelStep: 5
  };

  const DEFAULT_LYRICS_APPEARANCE = {
    surfaceMode: 'canvas',
    bgMode: 'solid',
    livingStyle: 'liquid-fill',
    fontFamily: '',
    fontSizePx: 24,
    fontWeight: 600,
    lineHeight: 1.45,
    align: 'left',
    activeColor: '',
    inactiveColor: '',
    inactiveOpacity: 0.56,
    transitionMs: 180,
    scrimOpacity: 0.86,
    showArtwork: true
  };

  const DEFAULT_MOTION_PREFS = {
    speedScale: 1.0,
    hoverMs: 85,
    pressMs: 75,
    iconMs: 120,
    popoverMs: 145,
    panelMs: 190,
    railMs: 200,
    stageMs: 240,
    hoverScale: 1.02,
    pressScale: 0.96,
    magneticIntensity: 'subtle',
    reactiveSurfaces: true
  };

  const DEFAULT_HEADER = {
    heightPx: 60,
    gapPx: 12,
    searchHeightPx: 40,
    searchRadiusPx: 12,
    overflowSizePx: 36,
    overflowPosition: 'left',
    castVisible: false,
    castPlacement: 'deck',
    castPosition: 'right',
    accountPosition: 'right',
    orderPreset: 'retune-default'
  };

  const STAGE_PRESETS = {
    album: { artwork: true, video: false, lyrics: true, visualizer: false, queue: false, metadata: true, audioShortcuts: true, environment: true },
    video: { artwork: false, video: true, lyrics: true, visualizer: false, queue: false, metadata: true, audioShortcuts: true, environment: true },
    karaoke: { artwork: true, video: false, lyrics: true, visualizer: true, queue: false, metadata: true, audioShortcuts: false, environment: true },
    audio: { artwork: true, video: false, lyrics: false, visualizer: true, queue: true, metadata: true, audioShortcuts: true, environment: true },
    minimal: { artwork: true, video: false, lyrics: false, visualizer: false, queue: false, metadata: true, audioShortcuts: false, environment: false }
  };

  const DEFAULT_CANVAS = {
    railExpanded: false,
    railWidthPx: 244,
    railPosition: 'left',
    navItems: [
      { id: 'home', label: 'Home', kind: 'provider', visible: true, pinned: true },
      { id: 'explore', label: 'Explore', kind: 'provider', visible: true, pinned: false },
      { id: 'search', label: 'Search', kind: 'provider', visible: true, pinned: true },
      { id: 'library', label: 'Library', kind: 'provider', visible: true, pinned: true },
      { id: 'playlists', label: 'Playlists', kind: 'provider', visible: true, pinned: false },
      { id: 'stage', label: 'Now Playing', kind: 'retune', visible: true, pinned: true },
      { id: 'retune-playlists', label: 'Retune Playlists', kind: 'retune', visible: true, pinned: false },
      { id: 'mini-player', label: 'Mini Player', kind: 'retune', visible: true, pinned: false },
      { id: 'studio', label: 'Retune Studio', kind: 'retune', visible: true, pinned: false }
    ],
    canvasMarginPx: 10,
    canvasRadiusPx: 14,
    canvasSurface: 'obsidian',
    canvasBorder: 'subtle',
    material: 'matte',
    contentWidthMode: 'adaptive',
    contentDensity: 'balanced',
    densityHeaderGapPx: 10,
    densityChipGapPx: 16,
    densitySectionGapPx: 28,
    densityRowHeightPx: 54,
    densityCardGapPx: 18,
    artworkMode: 'integrated',
    playbackPresentation: 'stay-in-browse',
    shelfHeaderLayout: 'grouped-right',
    deckMode: 'integrated',
    deckDensity: 'comfortable',
    deckHeightPx: 92,
    deckTimelinePos: 'top-edge',
    deckModules: [
      { id: 'art', zone: 'left', visible: true },
      { id: 'meta', zone: 'left', visible: true },
      { id: 'volume', zone: 'left', visible: true },
      { id: 'shuffle', zone: 'center', visible: true },
      { id: 'prev', zone: 'center', visible: true },
      { id: 'play', zone: 'center', visible: true },
      { id: 'next', zone: 'center', visible: true },
      { id: 'repeat', zone: 'center', visible: true },
      { id: 'lyrics', zone: 'center', visible: true },
      { id: 'like', zone: 'right', visible: true },
      { id: 'add-playlist', zone: 'right', visible: true },
      { id: 'queue', zone: 'right', visible: true },
      { id: 'devices', zone: 'right', visible: true },
      { id: 'panel', zone: 'right', visible: true },
      { id: 'mini', zone: 'right', visible: true },
      { id: 'more', zone: 'right', visible: true }
    ]
  };

  const CLASSIC_DECK_MODULES = [
    { id: 'art', zone: 'left', visible: true },
    { id: 'meta', zone: 'left', visible: true },
    { id: 'like', zone: 'left', visible: true },
    { id: 'add-playlist', zone: 'left', visible: true },
    { id: 'shuffle', zone: 'center', visible: true },
    { id: 'prev', zone: 'center', visible: true },
    { id: 'play', zone: 'center', visible: true },
    { id: 'next', zone: 'center', visible: true },
    { id: 'repeat', zone: 'center', visible: true },
    { id: 'lyrics', zone: 'right', visible: true },
    { id: 'queue', zone: 'right', visible: true },
    { id: 'panel', zone: 'right', visible: true },
    { id: 'stage', zone: 'right', visible: true },
    { id: 'mini', zone: 'right', visible: true },
    { id: 'volume', zone: 'right', visible: true }
  ];

  const DEFAULT_RAIL = {
    itemHeightPx: 40,
    itemGapPx: 4,
    iconSizePx: 18,
    iconStrokeWidth: 1.75,
    itemRadiusPx: 10,
    indicatorStyle: 'pill-bar',
    animationIntensity: 'expressive',
    sectionGapPx: 12
  };

  const DEFAULT_CORNER_PREVIEW = {
    position: 'bottom-right',
    size: 'standard',
    placementBehavior: 'floating'
  };

  const NAV_ICONS = {
    home: '<path class="rt-ico-part-a" d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9.5z" stroke-linejoin="round"/><path class="rt-ico-part-b" d="M9.5 21v-6h5v6" stroke-linejoin="round"/>',
    explore: '<circle class="rt-ico-part-a" cx="12" cy="12" r="9"/><polygon class="rt-ico-part-b" points="15.5 8.5 13.4 13.4 8.5 15.5 10.6 10.6 15.5 8.5" stroke-linejoin="round"/>',
    search: '<circle class="rt-ico-part-a" cx="11" cy="11" r="7"/><path class="rt-ico-part-b" d="M20 20l-3.8-3.8" stroke-linecap="round"/>',
    library: '<path class="rt-ico-part-a" d="M4 19V5M9 19V5" stroke-linecap="round"/><path class="rt-ico-part-b" d="M14 5l5 14" stroke-linecap="round"/>',
    playlists: '<path class="rt-ico-part-a" d="M3 6h13M3 12h13M3 18h9" stroke-linecap="round"/><polygon class="rt-ico-part-b" points="17 14 17 21 22 17.5" stroke-linejoin="round"/>',
    stage: '<rect class="rt-ico-part-a" x="2.5" y="4" width="19" height="16" rx="3"/><g class="rt-ico-part-b"><circle cx="9.5" cy="12" r="3"/><path d="M15.5 8.5v7M18 10.2v3.6" stroke-linecap="round"/></g>',
    'retune-playlists': '<rect class="rt-ico-part-a" x="3" y="4" width="18" height="16" rx="3"/><path class="rt-ico-part-b" d="M8 9h8M8 13h5M15 15.5l3-1.8v3.6L15 15.5z" stroke-linecap="round" stroke-linejoin="round"/>',
    'mini-player': '<rect class="rt-ico-part-a" x="3" y="5" width="18" height="14" rx="2.5"/><rect class="rt-ico-part-b" x="11" y="11" width="7" height="5" rx="1"/>',
    studio: '<g class="rt-ico-part-a"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" stroke-linecap="round"/></g><g class="rt-ico-part-b"><path d="M2 14h4M10 8h4M18 16h4" stroke-linecap="round"/></g>'
  };

  let cfg = {
    adapterId: 'generic-web',
    layoutPreset: 'original',
    themeId: 'champagne',
    safeMode: false,
    visualQuality: 'pizzazz',
    presentationMode: 'sovereign',
    deckArrangement: 'balanced',
    panelOpen: false,
    panelDock: 'right',
    panelWidth: 344,
    panelTab: 'now',
    studioLayout: null,
    capabilities: null
  };

  let fallbackTimer = null;
  let unsubscribeSession = null;
  let isSeeking = false;
  let lastTrackKey = '';
  let lastSemanticKey = '';
  let lastMetaRevision = 0;
  let metaSwapTimer = null;
  let lastArtUrl = '';
  const stageArtCtrl = window.__retuneArtworkIntegrity?.ArtworkIntegrityController
    ? new window.__retuneArtworkIntegrity.ArtworkIntegrityController({ maxEntries: 48 })
    : null;
  const deckArtCtrl = window.__retuneArtworkIntegrity?.ArtworkIntegrityController
    ? new window.__retuneArtworkIntegrity.ArtworkIntegrityController({ maxEntries: 48 })
    : null;
  let lastQueueSig = '';
  let lastLyricsSig = '';
  let lastLayoutArch = 'signature';
  let consolePanelDismissed = false;
  let lastRailSig = '';
  let lastRailStructSig = '';
  let searchFocusBound = false;
  let lastGeometrySig = '';
  let lastReflowSig = '';
  let reflowTimer = null;
  let lastGeoMetrics = null;
  let latestSnap = null;
  let moreMenuOpen = false;
  let volumePopoverOpen = false;
  let devicesPopoverOpen = false;
  let activePopoverDragCleanup = null;
  let windowResizeBound = false;
  let stageSecTab = 'lyrics';
  let stageLastArtKey = '';
  let stageLastLyricsSig = '';
  let stageLastQueueSig = '';
  let stageVisRaf = null;
  let stageVisFreqBuf = null;
  let stageVisResizeObs = null;
  let stageVisWakeCleanup = null;
  let stageVideoBound = null;
  let stageVideoRetryTimer = null;
  let stageCanvasMirrorRaf = null;
  let manualWatchMode = null;
  let lastBrowseClickTs = 0;
  let lastBrowseClickBound = false;
  let lastAutoMinTs = 0;
  let lastAutoMinTrackKey = '';
  let prevObservedPlayerOpen = false;
  let initialConfigSynced = false;
  let lastAppliedIpcStageOpen;
  const presentationCoordinator = {
    userIntentSeq: 0,
    destination: 'browse',
    stageOpenRuntime: false,
    hasExplicitBrowseExit: false,
    suppressedAutoStageTrackKey: '',
    lastUserNavTs: 0,
    lastTransitionReason: 'init'
  };

  function getTrackKey(obs) {
    return `${obs?.trackId || ''}|${obs?.title || ''}`;
  }

  function setUserDestination(dest, reason = 'user', opts = {}) {
    presentationCoordinator.userIntentSeq += 1;
    presentationCoordinator.lastUserNavTs = Date.now();
    presentationCoordinator.lastTransitionReason = reason;
    const trackKey = getTrackKey(latestSnap || opts.snap);
    if (dest === 'stage') {
      presentationCoordinator.destination = 'stage';
      presentationCoordinator.stageOpenRuntime = true;
      presentationCoordinator.hasExplicitBrowseExit = false;
      presentationCoordinator.suppressedAutoStageTrackKey = '';
      manualWatchMode = 'retune-now-playing';
    } else if (dest === 'native-player') {
      presentationCoordinator.destination = 'native-player';
      presentationCoordinator.stageOpenRuntime = false;
      presentationCoordinator.hasExplicitBrowseExit = true;
      presentationCoordinator.suppressedAutoStageTrackKey = trackKey;
      manualWatchMode = 'native-player';
    } else {
      presentationCoordinator.destination = 'browse';
      presentationCoordinator.stageOpenRuntime = false;
      if (reason !== 'init') {
        presentationCoordinator.hasExplicitBrowseExit = true;
      }
      if (trackKey && trackKey !== '|') {
        presentationCoordinator.suppressedAutoStageTrackKey = trackKey;
      }
      if (manualWatchMode === 'retune-now-playing' || manualWatchMode === 'native-player') {
        manualWatchMode = null;
      }
    }
    if (!opts.skipPersistStage) {
      persistStagePatch({ open: presentationCoordinator.stageOpenRuntime }, { fromCoordinator: true });
    } else {
      applyRootPresentationAttributes();
      updateCanvasRailDom();
      renderStage(latestSnap || readNormalizedState());
    }
    return presentationCoordinator.stageOpenRuntime;
  }

  function getStageCfg() {
    const raw = cfg.studioLayout?.stage;
    const preset = raw?.preset && STAGE_PRESETS[raw.preset] ? raw.preset : (raw?.preset === 'custom' ? 'custom' : 'album');
    const baseMods = STAGE_PRESETS[preset] || STAGE_PRESETS.album;
    const rawMods = raw?.modules && typeof raw.modules === 'object' ? raw.modules : {};
    const artScale = Number(raw?.artworkScale ?? 1.0);
    const visStyle = ['bars', 'radial', 'oscilloscope', 'waveform', 'spectral-ribbons', 'resonance-rings'].includes(raw?.visualizerStyle) ? raw.visualizerStyle : 'bars';
    return {
      open: Boolean(presentationCoordinator.stageOpenRuntime),
      preset,
      visualizerStyle: visStyle,
      orientation: raw?.orientation === 'vertical' ? 'vertical' : 'horizontal',
      splitRatio: Math.max(0.28, Math.min(0.75, Number(raw?.splitRatio) || 0.54)),
      artworkScale: Number.isFinite(artScale) ? Math.max(0.75, Math.min(1.25, artScale)) : 1.0,
      metadataAlign: raw?.metadataAlign === 'left' ? 'left' : 'center',
      showContextBadges: raw?.showContextBadges !== false,
      modules: {
        artwork: typeof rawMods.artwork === 'boolean' ? rawMods.artwork : baseMods.artwork,
        video: typeof rawMods.video === 'boolean' ? rawMods.video : baseMods.video,
        lyrics: typeof rawMods.lyrics === 'boolean' ? rawMods.lyrics : baseMods.lyrics,
        visualizer: typeof rawMods.visualizer === 'boolean' ? rawMods.visualizer : baseMods.visualizer,
        queue: typeof rawMods.queue === 'boolean' ? rawMods.queue : baseMods.queue,
        metadata: typeof rawMods.metadata === 'boolean' ? rawMods.metadata : true,
        audioShortcuts: typeof rawMods.audioShortcuts === 'boolean' ? rawMods.audioShortcuts : baseMods.audioShortcuts,
        environment: typeof rawMods.environment === 'boolean' ? rawMods.environment : true,
        related: typeof rawMods.related === 'boolean' ? rawMods.related : false
      }
    };
  }

  function persistStagePatch(stagePatch = {}, opts = {}) {
    if (!opts.fromCoordinator && typeof stagePatch.open === 'boolean') {
      presentationCoordinator.userIntentSeq += 1;
      presentationCoordinator.lastUserNavTs = Date.now();
      presentationCoordinator.lastTransitionReason = 'stage-patch';
      presentationCoordinator.stageOpenRuntime = Boolean(stagePatch.open);
      presentationCoordinator.destination = stagePatch.open ? 'stage' : 'browse';
      presentationCoordinator.hasExplicitBrowseExit = !stagePatch.open;
      if (stagePatch.open) {
        manualWatchMode = 'retune-now-playing';
        presentationCoordinator.suppressedAutoStageTrackKey = '';
      } else {
        const tk = getTrackKey(latestSnap);
        if (tk && tk !== '|') presentationCoordinator.suppressedAutoStageTrackKey = tk;
        if (manualWatchMode === 'retune-now-playing') manualWatchMode = null;
      }
    }
    const prevStudio = cfg.studioLayout && typeof cfg.studioLayout === 'object' ? cfg.studioLayout : {};
    const curStage = getStageCfg();
    const nextStage = {
      ...curStage,
      ...stagePatch,
      open: presentationCoordinator.stageOpenRuntime,
      modules: stagePatch.modules ? { ...curStage.modules, ...stagePatch.modules } : curStage.modules
    };
    lastAppliedIpcStageOpen = nextStage.open;
    cfg.studioLayout = { ...prevStudio, schemaVersion: 2, stage: nextStage };
    applyRootPresentationAttributes();
    updateCanvasRailDom();
    renderStage(latestSnap || readNormalizedState());
    window.retuneApp?.updateStageConfig?.(stagePatch);
  }

  function getVolumeControlCfg() {
    const raw = cfg.studioLayout?.volumeControl;
    const out = { ...DEFAULT_VOLUME_CONTROL, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (out.mode === 'horizontal-popover') out.popoverOrientation = 'horizontal';
    return out;
  }

  function getLyricsAppearanceCfg() {
    const raw = cfg.studioLayout?.lyricsAppearance;
    return { ...DEFAULT_LYRICS_APPEARANCE, ...(raw && typeof raw === 'object' ? raw : {}) };
  }

  function getMotionPrefsCfg() {
    const raw = cfg.studioLayout?.motionPrefs;
    return { ...DEFAULT_MOTION_PREFS, ...(raw && typeof raw === 'object' ? raw : {}) };
  }

  function getCanvasCfg() {
    const raw = cfg.studioLayout?.canvas;
    const out = { ...DEFAULT_CANVAS, ...(raw && typeof raw === 'object' ? raw : {}) };
    out.railWidthPx = Math.max(200, Math.min(340, Number(out.railWidthPx) || 244));
    out.canvasMarginPx = Math.max(0, Math.min(24, Number(out.canvasMarginPx ?? 10)));
    out.canvasRadiusPx = Math.max(0, Math.min(24, Number(out.canvasRadiusPx ?? 14)));
    out.deckHeightPx = Math.max(60, Math.min(116, Number(out.deckHeightPx) || (out.deckDensity === 'compact' ? 72 : 92)));
    out.artworkMode = ['integrated', 'floating-pill', 'native-corner'].includes(out.artworkMode) ? out.artworkMode : 'integrated';
    out.playbackPresentation = ['retune-now-playing', 'stay-in-browse', 'native-player'].includes(out.playbackPresentation)
      ? out.playbackPresentation
      : 'stay-in-browse';
    out.shelfHeaderLayout = ['grouped-right', 'inline-title'].includes(out.shelfHeaderLayout)
      ? out.shelfHeaderLayout
      : 'grouped-right';
    const hdrIn = out.header && typeof out.header === 'object' ? out.header : {};
    const validCastPlaces = ['deck', 'header', 'devices-menu', 'context-menu', 'hidden'];
    const castPlacement = validCastPlaces.includes(hdrIn.castPlacement)
      ? hdrIn.castPlacement
      : (hdrIn.castVisible === false ? 'hidden' : 'deck');
    out.header = {
      ...DEFAULT_HEADER,
      ...hdrIn,
      heightPx: Math.max(48, Math.min(76, Number(hdrIn.heightPx) || DEFAULT_HEADER.heightPx)),
      gapPx: Math.max(6, Math.min(20, Number(hdrIn.gapPx) || DEFAULT_HEADER.gapPx)),
      searchHeightPx: Math.max(34, Math.min(48, Number(hdrIn.searchHeightPx) || DEFAULT_HEADER.searchHeightPx)),
      searchRadiusPx: Math.max(6, Math.min(24, Number(hdrIn.searchRadiusPx ?? DEFAULT_HEADER.searchRadiusPx))),
      overflowSizePx: Math.max(30, Math.min(44, Number(hdrIn.overflowSizePx) || DEFAULT_HEADER.overflowSizePx)),
      overflowPosition: hdrIn.overflowPosition === 'right' ? 'right' : 'left',
      castVisible: castPlacement === 'header',
      castPlacement,
      castPosition: hdrIn.castPosition === 'left' ? 'left' : 'right',
      accountPosition: hdrIn.accountPosition === 'left' ? 'left' : 'right',
      orderPreset: ['retune-default', 'search-first', 'classic-right'].includes(hdrIn.orderPreset) ? hdrIn.orderPreset : 'retune-default'
    };
    out.material = ['solid-oled', 'matte', 'graphite', 'frosted', 'translucent', 'reflective-accent'].includes(out.material) ? out.material : 'matte';
    const railIn = out.rail && typeof out.rail === 'object' ? out.rail : {};
    const rSw = Number(railIn.iconStrokeWidth ?? DEFAULT_RAIL.iconStrokeWidth);
    out.rail = {
      ...DEFAULT_RAIL,
      ...railIn,
      itemHeightPx: Math.max(34, Math.min(52, Number(railIn.itemHeightPx) || DEFAULT_RAIL.itemHeightPx)),
      itemGapPx: Math.max(2, Math.min(10, Number(railIn.itemGapPx ?? DEFAULT_RAIL.itemGapPx))),
      iconSizePx: Math.max(16, Math.min(24, Number(railIn.iconSizePx) || DEFAULT_RAIL.iconSizePx)),
      iconStrokeWidth: Number.isFinite(rSw) ? Math.max(1.4, Math.min(2.4, Math.round(rSw * 20) / 20)) : 1.75,
      itemRadiusPx: Math.max(6, Math.min(16, Number(railIn.itemRadiusPx ?? DEFAULT_RAIL.itemRadiusPx))),
      indicatorStyle: ['pill-bar', 'full-pill', 'dot', 'none'].includes(railIn.indicatorStyle) ? railIn.indicatorStyle : 'pill-bar',
      animationIntensity: ['expressive', 'subtle', 'off'].includes(railIn.animationIntensity) ? railIn.animationIntensity : 'expressive',
      sectionGapPx: Math.max(8, Math.min(22, Number(railIn.sectionGapPx) || DEFAULT_RAIL.sectionGapPx))
    };
    const cpIn = out.cornerPreview && typeof out.cornerPreview === 'object' ? out.cornerPreview : {};
    out.cornerPreview = {
      ...DEFAULT_CORNER_PREVIEW,
      ...cpIn,
      position: ['bottom-right', 'bottom-left', 'top-right'].includes(cpIn.position) ? cpIn.position : 'bottom-right',
      size: ['compact', 'standard', 'large'].includes(cpIn.size) ? cpIn.size : 'standard',
      placementBehavior: ['floating', 'reserved-inset'].includes(cpIn.placementBehavior) ? cpIn.placementBehavior : 'floating'
    };
    if (!Array.isArray(out.navItems) || out.navItems.length === 0) out.navItems = DEFAULT_CANVAS.navItems;
    if (!Array.isArray(out.deckModules) || out.deckModules.length === 0) out.deckModules = DEFAULT_CANVAS.deckModules;
    return out;
  }

  function isSovereignEligible() {
    if (cfg.safeMode) return false;
    if (cfg.adapterId !== 'youtube-music') return false;
    if (cfg.layoutPreset === 'original' || cfg.themeId === 'cyberneon') return false;
    return true;
  }

  function isCanvasActive() {
    return isSovereignEligible() && cfg.layoutPreset === 'retune-canvas';
  }

  let lastCanvasPatchTs = 0;
  function persistCanvasPatch(canvasPatch) {
    lastCanvasPatchTs = Date.now();
    const prevStudio = cfg.studioLayout && typeof cfg.studioLayout === 'object' ? cfg.studioLayout : {};
    const prevCanvas = getCanvasCfg();
    const p = canvasPatch && typeof canvasPatch === 'object' ? canvasPatch : {};
    const nextCanvas = {
      ...prevCanvas,
      ...p,
      header: p.header ? { ...prevCanvas.header, ...p.header } : prevCanvas.header,
      rail: p.rail ? { ...prevCanvas.rail, ...p.rail } : prevCanvas.rail,
      cornerPreview: p.cornerPreview ? { ...prevCanvas.cornerPreview, ...p.cornerPreview } : prevCanvas.cornerPreview
    };
    const nextStudio = { ...prevStudio, schemaVersion: 2, canvas: nextCanvas };
    cfg.studioLayout = nextStudio;
    applyRootPresentationAttributes();
    updateCanvasRailDom();
    applyDeckModuleLayout();
    if (window.__retuneRuntime && typeof window.__retuneRuntime.updateStudioCanvas === 'function') {
      window.__retuneRuntime.updateStudioCanvas(canvasPatch);
    } else {
      window.retuneApp?.saveStudioLayout?.(nextStudio);
    }
  }

  function computeCanvasGeometry(cv, opts = {}) {
    const clientW = typeof document !== 'undefined' ? document.documentElement?.clientWidth : 0;
    const vw = Math.max(320, Math.round(clientW || (typeof window !== 'undefined' ? (window.innerWidth || 1440) : 1440)));
    const vh = Math.max(240, Math.round(typeof window !== 'undefined' ? (window.innerHeight || 900) : 900));
    const canvasActive = Boolean(opts.canvasActive);
    const sovereignActive = Boolean(opts.sovereignActive);
    const narrowViewport = vw <= 920;
    const effectiveExpanded = canvasActive && Boolean(cv.railExpanded) && !narrowViewport;
    const effectiveRailW = canvasActive ? (effectiveExpanded ? cv.railWidthPx : (narrowViewport ? 58 : 72)) : 0;
    const margin = canvasActive ? cv.canvasMarginPx : 0;
    const railPos = cv.railPosition === 'right' ? 'right' : 'left';
    const panelOpen = sovereignActive && Boolean(cfg.panelOpen);
    const panelW = Math.max(260, Math.min(520, Number(cfg.panelWidth) || 344));
    const panelDock = cfg.panelDock === 'left' ? 'left' : (cfg.panelDock === 'floating' ? 'floating' : 'right');

    const dockedLeftPanel = panelOpen && panelDock === 'left' ? (panelW + margin) : 0;
    const dockedRightPanel = panelOpen && panelDock === 'right' ? (panelW + margin) : 0;

    const leftInset = railPos === 'left'
      ? (effectiveRailW + margin + dockedLeftPanel)
      : (margin + dockedLeftPanel);
    const rightInset = railPos === 'right'
      ? (effectiveRailW + margin + dockedRightPanel)
      : (margin + dockedRightPanel);

    const innerW = Math.max(300, Math.round(vw - leftInset - rightInset));
    const padX = innerW <= 680 ? 16 : innerW <= 1020 ? 24 : innerW >= 2800 ? 48 : innerW >= 2000 ? 38 : 32;
    const availableInnerW = Math.max(268, innerW - padX * 2);

    const widthMode = cv.contentWidthMode || 'adaptive';
    let contentW = availableInnerW;
    if (widthMode === 'focused') {
      contentW = Math.min(availableInnerW, innerW >= 2200 ? 1680 : 1240);
    } else if (widthMode === 'adaptive') {
      contentW = innerW >= 3200 ? Math.min(availableInnerW, 2880) : availableInnerW;
    }

    const gapScale = cv.contentDensity === 'compact' ? -4 : (cv.contentDensity === 'spacious' ? 4 : 0);
    const gapPx = Math.max(12, (innerW >= 2200 ? 22 : innerW >= 1200 ? 18 : 14) + gapScale);
    const targetSquareCols = contentW >= 2600 ? 9 : contentW >= 2100 ? 8 : contentW >= 1560 ? 7 : contentW >= 1120 ? 6 : contentW >= 900 ? 5 : contentW >= 700 ? 4 : 3;
    const cardSquareW = Math.round(Math.max(156, Math.min(252, (contentW - (targetSquareCols - 1) * gapPx) / targetSquareCols)));

    const targetVideoCols = contentW >= 2600 ? 6 : contentW >= 2000 ? 5 : contentW >= 1520 ? 4 : contentW >= 920 ? 3 : contentW >= 600 ? 2 : 1;
    const cardVideoW = Math.round(Math.max(248, Math.min(430, (contentW - (targetVideoCols - 1) * gapPx) / targetVideoCols)));

    const songMixCols = contentW >= 2200 ? 4 : contentW >= 1220 ? 3 : contentW >= 680 ? 2 : 1;
    const songMixColW = Math.round(Math.max(270, Math.min(540, (contentW - (songMixCols - 1) * gapPx) / songMixCols)));

    return {
      vw,
      vh,
      narrowViewport,
      effectiveExpanded,
      effectiveRailW,
      railPos,
      margin,
      panelOpen,
      panelW,
      panelDock,
      leftInset,
      rightInset,
      innerW,
      padX,
      availableInnerW,
      contentW,
      gapPx,
      cardSquareW,
      cardVideoW,
      songMixCols,
      songMixColW
    };
  }

  function notifyProviderReflow(force = false) {
    if (!isCanvasActive()) return;
    const geo = lastGeoMetrics;
    const reflowSig = geo ? `${geo.innerW}|${geo.contentW}|${geo.panelOpen}|${geo.effectiveExpanded}` : '';
    if (!force && reflowSig === lastReflowSig) return;
    lastReflowSig = reflowSig;
    if (reflowTimer) clearTimeout(reflowTimer);
    reflowTimer = setTimeout(() => {
      reflowTimer = null;
      if (!isCanvasActive()) return;
      requestAnimationFrame(() => {
        try {
          const carousels = document.querySelectorAll('ytmusic-carousel, iron-list, ytmusic-carousel-shelf-renderer');
          for (const el of carousels) {
            if (typeof el.notifyResize === 'function') {
              el.notifyResize();
            } else if (typeof el.dispatchEvent === 'function') {
              el.dispatchEvent(new CustomEvent('iron-resize', { bubbles: false }));
            }
          }
          const appLayout = document.querySelector('ytmusic-app-layout');
          if (appLayout && typeof appLayout.notifyResize === 'function') {
            appLayout.notifyResize();
          }
        } catch {
          // Non-fatal if Polymer element is mid-teardown
        }
      });
    }, 60);
  }

  function applyRootPresentationAttributes() {
    const root = document.documentElement;
    const sovereignActive = isSovereignEligible();
    const canvasActive = isCanvasActive();
    const cv = getCanvasCfg();
    const layoutArch = ['signature', 'horizon', 'orbit', 'focus', 'gallery', 'console'].includes(cv.layoutArchitecture)
      ? cv.layoutArchitecture
      : 'signature';
    if (layoutArch !== lastLayoutArch) {
      const prevArch = lastLayoutArch;
      lastLayoutArch = layoutArch;
      if (layoutArch !== 'console') {
        consolePanelDismissed = false;
      } else if (canvasActive && !cfg.panelOpen && !consolePanelDismissed) {
        cfg.panelOpen = true;
      }
      if (prevArch !== layoutArch) {
        setTimeout(() => { try { notifyProviderReflow(true); } catch {} }, 40);
      }
    }
    const geo = computeCanvasGeometry(cv, { canvasActive, sovereignActive });
    lastGeoMetrics = geo;

    root.setAttribute('data-retune-presentation', sovereignActive ? 'sovereign' : 'classic');
    root.setAttribute('data-retune-canvas-active', canvasActive ? 'true' : 'false');
    root.setAttribute('data-retune-layout-arch', canvasActive ? layoutArch : 'signature');
    root.setAttribute('data-retune-rail-expanded', geo.effectiveExpanded ? 'true' : 'false');
    root.setAttribute('data-retune-rail-pos', geo.railPos);
    root.setAttribute('data-retune-canvas-surface', cv.canvasSurface || 'obsidian');
    root.setAttribute('data-retune-canvas-border', cv.canvasBorder || 'subtle');
    root.setAttribute('data-retune-canvas-width', cv.contentWidthMode || 'adaptive');
    const cDensity = cv.contentDensity || 'balanced';
    root.setAttribute('data-retune-content-density', cDensity);
    root.setAttribute('data-retune-material', cv.material || 'matte');
    const headerGapPx = cDensity === 'compact' ? 6 : (cDensity === 'spacious' ? 16 : (cDensity === 'custom' ? (Number(cv.densityHeaderGapPx) || 10) : 10));
    const chipGapPx = cDensity === 'compact' ? 10 : (cDensity === 'spacious' ? 26 : (cDensity === 'custom' ? (Number(cv.densityChipGapPx) || 16) : 16));
    const sectionGapPx = cDensity === 'compact' ? 22 : (cDensity === 'spacious' ? 40 : (cDensity === 'custom' ? (Number(cv.densitySectionGapPx) || 28) : 28));
    const rowHeightPx = cDensity === 'compact' ? 48 : (cDensity === 'spacious' ? 60 : (cDensity === 'custom' ? (Number(cv.densityRowHeightPx) || 54) : 54));
    const cardGapPx = cDensity === 'compact' ? 14 : (cDensity === 'spacious' ? 22 : (cDensity === 'custom' ? (Number(cv.densityCardGapPx) || 18) : 18));
    root.style.setProperty('--rt-density-header-gap', `${headerGapPx}px`);
    root.style.setProperty('--rt-density-chip-gap', `${chipGapPx}px`);
    root.style.setProperty('--rt-density-section-gap', `${sectionGapPx}px`);
    root.style.setProperty('--rt-density-row-h', `${rowHeightPx}px`);
    root.style.setProperty('--rt-density-card-gap', `${cardGapPx}px`);
    const stageCfgCur = getStageCfg();
    const effectiveWatchPres = manualWatchMode || cv.playbackPresentation || 'stay-in-browse';
    root.setAttribute('data-retune-stage-open', canvasActive && stageCfgCur.open ? 'true' : 'false');
    root.setAttribute('data-retune-watch-presentation', canvasActive ? effectiveWatchPres : 'native-player');
    root.setAttribute('data-retune-shelf-header', canvasActive ? (cv.shelfHeaderLayout || 'grouped-right') : 'inline-title');
    root.setAttribute('data-retune-stage-vis-style', stageCfgCur.visualizerStyle || 'bars');
    root.style.setProperty('--rt-stage-art-scale', String(stageCfgCur.artworkScale || 1.0));
    root.style.setProperty('--rt-stage-surface-opacity', String(stageCfgCur.surfaceOpacity ?? 0.96));
    root.style.setProperty('--rt-stage-type-scale', String(stageCfgCur.typographyScale ?? 1.0));
    root.setAttribute('data-retune-stage-composition', stageCfgCur.composition || 'balanced');
    root.setAttribute('data-retune-stage-art-palette', stageCfgCur.paletteFromArtwork ? 'true' : 'false');
    root.setAttribute('data-retune-stage-meta-align', stageCfgCur.metadataAlign || 'center');
    root.setAttribute('data-retune-artwork-mode', canvasActive ? cv.artworkMode : 'integrated');
    if (canvasActive && cv.artworkMode === 'native-corner') {
      root.setAttribute('data-retune-corner-art', 'visible');
    } else if (canvasActive && (cv.artworkMode === 'integrated' || cv.artworkMode === 'floating-pill')) {
      root.setAttribute('data-retune-corner-art', 'hidden');
    }
    root.setAttribute('data-retune-deck-active', sovereignActive && cfg.deckArrangement !== 'provider-native' ? 'true' : 'false');
    root.setAttribute('data-retune-deck-arrangement', cfg.deckArrangement || 'balanced');
    root.setAttribute('data-retune-deck-mode', canvasActive ? (cv.deckMode || 'integrated') : 'floating');
    root.setAttribute('data-retune-deck-density', canvasActive ? (cv.deckDensity || 'comfortable') : 'comfortable');
    root.setAttribute('data-retune-deck-timeline', canvasActive ? (cv.deckTimelinePos || 'top-edge') : 'inline');
    root.setAttribute('data-retune-visual-quality', cfg.visualQuality || 'pizzazz');
    root.setAttribute('data-retune-panel-open', geo.panelOpen ? 'true' : 'false');
    root.setAttribute('data-retune-panel-dock', geo.panelDock);

    root.style.setProperty('--retune-panel-width', `${geo.panelW}px`);
    root.style.setProperty('--rt-canvas-rail-expanded-w', `${cv.railWidthPx}px`);
    root.style.setProperty('--rt-canvas-rail-w', `${geo.effectiveRailW}px`);
    root.style.setProperty('--rt-canvas-margin', `${cv.canvasMarginPx}px`);
    root.style.setProperty('--rt-canvas-radius', `${cv.canvasRadiusPx}px`);
    root.style.setProperty('--rt-canvas-deck-h', `${cv.deckHeightPx}px`);

    // SIG-003..005 Canvas Header composition & order tokens
    const hdr = cv.header || DEFAULT_HEADER;
    const navBarEl = typeof document !== 'undefined' ? document.querySelector('ytmusic-nav-bar') : null;
    const hasSignInLink = Boolean(navBarEl?.querySelector('a.sign-in-link, .sign-in-link'));
    const hasAvatarSettings = Boolean(navBarEl?.querySelector('ytmusic-settings-button'));
    root.setAttribute('data-retune-signed-in', (!hasSignInLink && hasAvatarSettings) ? 'true' : 'false');
    const castPlacement = hdr.castPlacement || 'deck';
    root.setAttribute('data-retune-cast-placement', castPlacement);
    root.setAttribute('data-retune-cast-visible', castPlacement === 'header' ? 'true' : 'false');
    root.setAttribute('data-retune-cv-mood-chips', cfg.studioLayout?.contentVisibility?.categories?.moodChips ? 'true' : 'false');
    const castBtnEl = navBarEl?.querySelector('ytmusic-cast-button');
    if (castBtnEl) {
      const castHiddenByYtm = castBtnEl.hasAttribute('hidden');
      castBtnEl.setAttribute('data-retune-cast-unavailable', castHiddenByYtm ? 'true' : 'false');
      if (castHiddenByYtm && !castBtnEl.getAttribute('title')) {
        castBtnEl.setAttribute('title', 'Cast — No compatible receiver detected in session');
      }
    }
    const signInEl = navBarEl?.querySelector('a.sign-in-link');
    if (signInEl && !signInEl.getAttribute('title')) {
      signInEl.setAttribute('title', 'Sign in with your Google / YouTube Music account');
    }
    const menuBtnEl = navBarEl?.querySelector('#menu-button');
    if (menuBtnEl) {
      menuBtnEl.setAttribute('aria-label', 'YouTube Music Settings & Menu');
      if (!menuBtnEl.getAttribute('title')) menuBtnEl.setAttribute('title', 'YouTube Music Menu & Settings');
    }
    root.style.setProperty('--rt-header-h', `${hdr.heightPx}px`);
    root.style.setProperty('--rt-header-gap', `${hdr.gapPx}px`);
    root.style.setProperty('--rt-search-h', `${hdr.searchHeightPx}px`);
    root.style.setProperty('--rt-search-radius', `${hdr.searchRadiusPx}px`);
    root.style.setProperty('--rt-hdr-overflow-size', `${hdr.overflowSizePx}px`);
    let ordOverflow = hdr.overflowPosition === 'right' ? 4 : 1;
    let ordSearch = 2;
    let ordCast = hdr.castPosition === 'left' ? 1 : 3;
    let ordAccount = hdr.accountPosition === 'left' ? 1 : 5;
    if (hdr.orderPreset === 'search-first') {
      ordSearch = 1; ordOverflow = 2; ordCast = 3; ordAccount = 4;
    } else if (hdr.orderPreset === 'classic-right') {
      ordSearch = 1; ordCast = 2; ordOverflow = 3; ordAccount = 4;
    }
    root.setAttribute('data-retune-header-order', hdr.orderPreset || 'retune-default');
    root.style.setProperty('--rt-hdr-overflow-order', String(ordOverflow));
    root.style.setProperty('--rt-hdr-search-order', String(ordSearch));
    root.style.setProperty('--rt-hdr-cast-order', String(ordCast));
    root.style.setProperty('--rt-hdr-account-order', String(ordAccount));

    // SIG-007 Kinetic Rail metrics & attributes
    const rc = cv.rail || DEFAULT_RAIL;
    root.setAttribute('data-retune-rail-indicator', rc.indicatorStyle || 'pill-bar');
    root.setAttribute('data-retune-rail-anim', rc.animationIntensity || 'expressive');
    root.style.setProperty('--rt-rail-item-h', `${rc.itemHeightPx}px`);
    root.style.setProperty('--rt-rail-item-gap', `${rc.itemGapPx}px`);
    root.style.setProperty('--rt-rail-icon-sz', `${rc.iconSizePx}px`);
    root.style.setProperty('--rt-rail-icon-stroke', String(rc.iconStrokeWidth));
    root.style.setProperty('--rt-rail-item-radius', `${rc.itemRadiusPx}px`);
    root.style.setProperty('--rt-rail-section-gap', `${rc.sectionGapPx}px`);

    // SIG-010 Corner Preview attributes & reserved clearance
    const cp = cv.cornerPreview || DEFAULT_CORNER_PREVIEW;
    root.setAttribute('data-retune-corner-pos', cp.position || 'bottom-right');
    root.setAttribute('data-retune-corner-size', cp.size || 'standard');
    root.setAttribute('data-retune-corner-behavior', cp.placementBehavior || 'floating');
    const cornerActiveOnCanvas = canvasActive && (cv.artworkMode === 'floating-pill' || cv.artworkMode === 'native-corner');
    const reserveH = (cornerActiveOnCanvas && cp.placementBehavior === 'reserved-inset')
      ? (cp.size === 'large' ? 164 : cp.size === 'compact' ? 88 : 112)
      : 0;
    root.style.setProperty('--rt-corner-reserve-bottom', `${reserveH}px`);

    // Authoritative pixel geometry contract for CANVAS II (zero % intrinsic traps)
    root.style.setProperty('--rt-canvas-inner-w', `${geo.innerW}px`);
    root.style.setProperty('--rt-canvas-pad-x', `${geo.padX}px`);
    root.style.setProperty('--rt-canvas-content-w', `${geo.contentW}px`);
    root.style.setProperty('--rt-canvas-grid-gap', `${geo.gapPx}px`);
    root.style.setProperty('--rt-card-square-w', `${geo.cardSquareW}px`);
    root.style.setProperty('--rt-card-video-w', `${geo.cardVideoW}px`);
    root.style.setProperty('--rt-songmix-cols', `${geo.songMixCols}`);
    root.style.setProperty('--rt-songmix-col-w', `${geo.songMixColW}px`);

    // CHROMATIC Motion Tokens & EUPHORIA Magnetic/Reactive Hooks
    const mp = getMotionPrefsCfg();
    const magIntensity = cfg.visualQuality === 'minimal' ? 'off' : (mp.magneticIntensity || 'subtle');
    const reactiveOn = cfg.visualQuality !== 'minimal' && mp.reactiveSurfaces !== false;
    root.setAttribute('data-retune-magnetic', magIntensity);
    root.setAttribute('data-retune-reactive-surfaces', reactiveOn ? 'true' : 'false');
    const scaleMs = (ms) => (cfg.visualQuality === 'minimal' ? 0 : Math.max(0, Math.round(ms * (mp.speedScale || 1))));
    root.style.setProperty('--rt-motion-hover', `${scaleMs(mp.hoverMs || 85)}ms`);
    root.style.setProperty('--rt-motion-press', `${scaleMs(mp.pressMs || 75)}ms`);
    root.style.setProperty('--rt-motion-icon', `${scaleMs(mp.iconMs || 120)}ms`);
    root.style.setProperty('--rt-motion-volume', `${scaleMs(105)}ms`);
    root.style.setProperty('--rt-motion-popover', `${scaleMs(mp.popoverMs || 145)}ms`);
    root.style.setProperty('--rt-motion-rail', `${scaleMs(mp.railMs || 200)}ms`);
    root.style.setProperty('--rt-motion-panel', `${scaleMs(mp.panelMs || 190)}ms`);
    root.style.setProperty('--rt-motion-stage', `${scaleMs(mp.stageMs || 240)}ms`);
    root.style.setProperty('--rt-motion-hover-scale', cfg.visualQuality === 'minimal' ? '1' : String(mp.hoverScale ?? 1.02));
    root.style.setProperty('--rt-motion-press-scale', cfg.visualQuality === 'minimal' ? '1' : String(mp.pressScale ?? 0.96));

    // Liquid Volume Component Variables
    const vc = getVolumeControlCfg();
    root.setAttribute('data-retune-vol-mode', vc.mode || 'popover');
    root.style.setProperty('--rt-vol-icon-sz', `${vc.iconSizePx || 20}px`);
    root.style.setProperty('--rt-vol-stroke', String(vc.iconStrokeWidth ?? 1.75));
    root.style.setProperty('--rt-vol-pct-sz', `${vc.percentageFontSizePx || 10}px`);
    if (vc.percentageColor) root.style.setProperty('--rt-vol-pct-color', vc.percentageColor);
    else root.style.removeProperty('--rt-vol-pct-color');
    if (vc.gradientStart) root.style.setProperty('--rt-vol-grad-start', vc.gradientStart);
    else root.style.removeProperty('--rt-vol-grad-start');
    if (vc.gradientMid) root.style.setProperty('--rt-vol-grad-mid', vc.gradientMid);
    else root.style.removeProperty('--rt-vol-grad-mid');
    if (vc.gradientEnd) root.style.setProperty('--rt-vol-grad-end', vc.gradientEnd);
    else root.style.removeProperty('--rt-vol-grad-end');

    // Lyrics Appearance Variables & Synced Overlay Attributes
    const la = getLyricsAppearanceCfg();
    window.__retuneLyricsAppearance = la;
    if (la.fontFamily) root.style.setProperty('--rt-lyrics-font-family', la.fontFamily);
    else root.style.removeProperty('--rt-lyrics-font-family');
    root.style.setProperty('--rt-lyrics-font-size', `${la.fontSizePx || 24}px`);
    root.style.setProperty('--rt-lyrics-font-weight', String(la.fontWeight || 600));
    root.style.setProperty('--rt-lyrics-line-height', String(la.lineHeight || 1.45));
    root.style.setProperty('--rt-lyrics-align', la.align || 'left');
    root.style.setProperty('--rt-lyrics-inactive-opacity', String(la.inactiveOpacity ?? 0.56));
    root.style.setProperty('--rt-lyrics-transition-ms', `${scaleMs(la.transitionMs || 180)}ms`);
    root.style.setProperty('--rt-lyrics-scrim', String(la.scrimOpacity ?? 0.86));
    if (la.activeColor) root.style.setProperty('--rt-lyrics-active-color', la.activeColor);
    else root.style.removeProperty('--rt-lyrics-active-color');
    if (la.inactiveColor) root.style.setProperty('--rt-lyrics-inactive-color', la.inactiveColor);
    else root.style.removeProperty('--rt-lyrics-inactive-color');
      const lyrOverlay = document.getElementById('ytm-cyber-lyrics-overlay');
    if (lyrOverlay) {
      lyrOverlay.setAttribute('data-lyrics-surface-mode', la.surfaceMode || 'canvas');
      lyrOverlay.setAttribute('data-lyrics-bg-mode', la.bgMode || 'solid');
      lyrOverlay.setAttribute('data-living-style', la.livingStyle || 'liquid-fill');
      lyrOverlay.classList.toggle('rt-lyrics-fullscreen-backdrop', (la.surfaceMode || 'canvas') === 'fullscreen' && (la.bgMode || 'solid') === 'solid');
      lyrOverlay.querySelector('.ytm-lyrics-art')?.classList.toggle('hidden', la.showArtwork === false);
      lyrOverlay.querySelectorAll('.ytm-lyrics-surface-btn').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.surfaceMode === (la.surfaceMode || 'canvas'));
      });
      lyrOverlay.querySelector('.ytm-lyrics-fs-transport')?.classList.toggle('hidden', (la.surfaceMode || 'canvas') !== 'fullscreen');
    }

    const gSig = `${canvasActive}|${geo.innerW}|${geo.contentW}|${geo.cardSquareW}|${geo.cardVideoW}|${geo.songMixColW}|${geo.panelOpen}|${geo.effectiveExpanded}`;
    if (gSig !== lastGeometrySig) {
      lastGeometrySig = gSig;
      if (canvasActive) notifyProviderReflow(true);
    }

    if (!windowResizeBound && typeof window !== 'undefined') {
      windowResizeBound = true;
      const onViewportResize = () => {
        if (isCanvasActive()) {
          applyRootPresentationAttributes();
          syncKineticRailIndicator(true);
        }
      };
      window.addEventListener('resize', onViewportResize);
      if (typeof ResizeObserver === 'function' && document.documentElement) {
        try {
          const ro = new ResizeObserver(() => {
            if (!isCanvasActive()) return;
            const w = Math.round(document.documentElement.clientWidth || window.innerWidth || 0);
            const h = Math.round(document.documentElement.clientHeight || window.innerHeight || 0);
            if (!lastGeoMetrics || w !== lastGeoMetrics.vw || h !== lastGeoMetrics.vh) {
              onViewportResize();
            }
          });
          ro.observe(document.documentElement);
        } catch {}
      }
    }
  }

  function formatSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function readNormalizedState() {
    if (window.__retuneMediaSession?.getSnapshot) {
      return window.__retuneMediaSession.getSnapshot();
    }
    const pbBar = document.querySelector('ytmusic-player-bar');
    const media = document.querySelector('ytmusic-player video, #movie_player video, video, audio');
    return {
      hasTrack: Boolean(media && media.readyState > 0),
      title: pbBar?.querySelector('.title')?.textContent?.trim() || 'Ready to Play',
      artist: pbBar?.querySelector('.byline')?.textContent?.trim() || 'YouTube Music',
      album: '',
      artworkUrl: '',
      currentTimeSec: media?.currentTime || 0,
      durationSec: media?.duration || 0,
      paused: media ? Boolean(media.paused || media.ended) : true,
      muted: Boolean(media?.muted),
      volume: window.__retuneMediaSession?.getSnapshot?.()?.volume ?? (media && Number.isFinite(media.volume) ? Math.round(media.volume * 100) : 100),
      repeatMode: 'off',
      repeatLabel: 'Repeat Off',
      shuffle: false,
      liked: false,
      playerPageOpen: false,
      queueStatus: 'unavailable',
      queueItems: [],
      audioDiag: window.__retuneAudioEngine?.getDiagnostics?.() || null,
      lyrics: window.__retuneLyricsState || null
    };
  }

  async function dispatchAction(action, value, meta = {}) {
    if (window.__retuneMediaSession?.dispatchCommand) {
      return await window.__retuneMediaSession.dispatchCommand(action, value, meta);
    }
    const media = document.querySelector('video, audio');
    if (action === 'playPause' && media) {
      if (media.paused) await media.play?.().catch(() => {});
      else media.pause?.();
      return { ok: true, confirmed: true };
    }
    if (action === 'seek' && media && Number.isFinite(Number(value))) {
      media.currentTime = Math.max(0, Number(value));
      return { ok: true, confirmed: true };
    }
    return { ok: false, confirmed: false };
  }

  function clickProviderRoute(pathTargets, fallbackUrl) {
    // If native /watch or player page is open, minimize it back to browse MINIPLAYER cleanly first
    const playerPage = document.querySelector('ytmusic-player-page');
    if (playerPage && (playerPage.hasAttribute('player-page-open') || playerPage.hasAttribute('player-page-open_'))) {
      dispatchAction('togglePlayerPage');
    }
    const entries = Array.from(document.querySelectorAll('ytmusic-guide-renderer ytmusic-guide-entry-renderer, ytmusic-guide-entry-renderer'));
    for (const entry of entries) {
      const link = entry.querySelector('a[href]');
      const href = link?.getAttribute('href') || '';
      const rawLabel = (entry.querySelector('yt-formatted-string.title, .title')?.textContent || entry.textContent || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      const hitTarget = pathTargets.some((t) => {
        if (href && (href === t || (t !== '/' && href.startsWith(t)))) return true;
        if (t === '/' && rawLabel === 'home') return true;
        return t !== '/' && rawLabel === t.replace(/^\//, '').replace(/\/.*/, '');
      });
      if (hitTarget) {
        const paperItem = entry.querySelector('tp-yt-paper-item');
        (link || paperItem || entry).click();
        return true;
      }
    }
    try {
      const app = document.querySelector('ytmusic-app');
      if (app && typeof app.navigate === 'function' && fallbackUrl !== '/') {
        app.navigate(fallbackUrl);
        return true;
      }
    } catch {
      // Fallback to SPA pushState or assignment
    }
    if (location.pathname !== fallbackUrl) {
      try {
        window.history.pushState({}, '', fallbackUrl);
        window.dispatchEvent(new PopStateEvent('popstate'));
      } catch {
        location.assign(fallbackUrl);
      }
    }
    return true;
  }

  function normalizeProviderNavHref(rawHref) {
    const s = String(rawHref || '').trim();
    if (!s || /^javascript:|^data:|^vbscript:/i.test(s)) return '';
    try {
      const origin = typeof location !== 'undefined' && location.origin && location.origin !== 'null'
        ? location.origin
        : 'https://music.youtube.com';
      const u = new URL(s, origin);
      if (u.origin === 'https://music.youtube.com' || u.origin === origin) {
        return `${u.pathname}${u.search}${u.hash}`;
      }
    } catch {}
    return s.startsWith('/') ? s : `/${s}`;
  }

  function buildYtmEndpointForPath(normPath) {
    const clean = String(normPath || '').split('?')[0].split('#')[0];
    if (clean.startsWith('/channel/')) {
      const browseId = decodeURIComponent(clean.slice('/channel/'.length).split('/')[0] || '');
      if (browseId) {
        return {
          browseEndpoint: {
            browseId,
            browseEndpointContextSupportedConfigs: {
              browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' }
            }
          }
        };
      }
    }
    if (clean.startsWith('/browse/')) {
      const browseId = decodeURIComponent(clean.slice('/browse/'.length).split('/')[0] || '');
      if (browseId) {
        const pageType = browseId.startsWith('MPRE')
          ? 'MUSIC_PAGE_TYPE_ALBUM'
          : browseId.startsWith('VL')
            ? 'MUSIC_PAGE_TYPE_PLAYLIST'
            : browseId.startsWith('UC')
              ? 'MUSIC_PAGE_TYPE_ARTIST'
              : 'MUSIC_PAGE_TYPE_UNKNOWN';
        return {
          browseEndpoint: {
            browseId,
            browseEndpointContextSupportedConfigs: {
              browseEndpointContextMusicConfig: { pageType }
            }
          }
        };
      }
    }
    return null;
  }

  function ensureBrowsePagePopulated(targetHref) {
    const checkVisibleContent = () => {
      const responses = Array.from(document.querySelectorAll('ytmusic-browse-response'));
      for (const br of responses) {
        if (br.hasAttribute('hidden')) continue;
        const r = br.getBoundingClientRect();
        const textLen = (br.textContent || '').replace(/\s+/g, ' ').trim().length;
        if (r.height > 100 && textLen > 12) return true;
      }
      return false;
    };
    setTimeout(() => {
      if (normalizeProviderNavHref(location.pathname + location.search) === targetHref && !checkVisibleContent()) {
        // Provider left an empty SPA browse surface after anchor/endpoint dispatch — trigger clean SPA route or assign
        const app = document.querySelector('ytmusic-app');
        const ep = buildYtmEndpointForPath(targetHref);
        if (app && ep) {
          try {
            app.dispatchEvent(new CustomEvent('yt-navigate', {
              bubbles: true,
              composed: true,
              detail: { endpoint: ep }
            }));
          } catch {}
        }
        setTimeout(() => {
          if (!checkVisibleContent() && location.hostname === 'music.youtube.com') {
            location.assign(targetHref);
          }
        }, 900);
      }
    }, 1100);
  }

  function navigateMediaLink(href, label = '') {
    const raw = normalizeProviderNavHref(href);
    if (!raw || !raw.startsWith('/')) return false;
    if (document.getElementById('ytm-cyber-lyrics-overlay')?.classList?.contains('is-open')) {
      window.__retuneYtmServices?.toggleLyricsOverlay?.(false);
    }
    // Exit player page & Cinematic Stage cleanly so the navigated browse/artist page is visible
    const playerPage = document.querySelector('ytmusic-player-page');
    if (playerPage && (playerPage.hasAttribute('player-page-open') || playerPage.hasAttribute('player-page-open_'))) {
      dispatchAction('togglePlayerPage');
    }
    if (isCanvasActive()) {
      setUserDestination('browse', label ? `media-link:${label}` : 'media-link');
    }
    const baseRaw = raw.split('&')[0];
    const cleanLbl = String(label || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const candidates = Array.from(document.querySelectorAll('ytmusic-player-bar a[href], ytmusic-player-queue-item[selected] a[href]'));
    for (const a of candidates) {
      const aNorm = normalizeProviderNavHref(a.getAttribute('href'));
      const aText = String(a.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (aNorm === raw || aNorm.startsWith(`${raw}&`) || aNorm.split('&')[0] === baseRaw || (cleanLbl && aText === cleanLbl && aNorm.startsWith('/channel/'))) {
        try {
          a.click();
          setTimeout(updateCanvasRailDom, 120);
          ensureBrowsePagePopulated(raw);
          return true;
        } catch {}
      }
    }
    // Dispatch Polymer yt-navigate with valid browseEndpoint (never pass a raw URL string to app.navigate)
    try {
      const app = document.querySelector('ytmusic-app');
      const ep = buildYtmEndpointForPath(raw);
      if (app && ep) {
        app.dispatchEvent(new CustomEvent('yt-navigate', {
          bubbles: true,
          composed: true,
          detail: { endpoint: ep }
        }));
        setTimeout(updateCanvasRailDom, 120);
        ensureBrowsePagePopulated(raw);
        return true;
      }
    } catch {}
    try {
      window.history.pushState({}, '', raw);
      window.dispatchEvent(new PopStateEvent('popstate'));
    } catch {
      location.assign(raw);
    }
    setTimeout(updateCanvasRailDom, 120);
    ensureBrowsePagePopulated(raw);
    return true;
  }

  function renderInteractiveMeta(titleEl, subEl, obs, opts = {}) {
    if (!titleEl || !subEl || !obs) return;
    const links = (!obs.isAd && obs.mediaLinks) ? obs.mediaLinks : { trackHref: '', artists: [], album: null, playlist: null };
    const allowFallbackAction = Boolean(opts.allowTitleFallbackAction);
    const sig = JSON.stringify({
      t: obs.title || '',
      a: obs.artist || '',
      al: obs.album || '',
      th: links.trackHref || '',
      ar: links.artists || [],
      alb: links.album || null,
      pl: links.playlist || null,
      fb: allowFallbackAction && obs.hasTrack ? 1 : 0,
      cv: isCanvasActive() ? 1 : 0
    });
    if (titleEl.dataset.rtMetaSig === sig && subEl.dataset.rtMetaSig === sig) return;
    titleEl.dataset.rtMetaSig = sig;
    subEl.dataset.rtMetaSig = sig;

    titleEl.textContent = '';
    const titleText = obs.title || 'Ready to Play';
    if (links.trackHref) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rt-meta-link rt-meta-link-title';
      btn.dataset.rtHref = links.trackHref;
      btn.title = `Open track: ${titleText}`;
      btn.textContent = titleText;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        navigateMediaLink(links.trackHref, titleText);
      });
      titleEl.appendChild(btn);
    } else if (allowFallbackAction && obs.hasTrack && !obs.isAd) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rt-meta-link rt-meta-link-title rt-meta-fallback';
      btn.title = isCanvasActive() ? `Open Now Playing Stage: ${titleText}` : `Show track details: ${titleText}`;
      btn.textContent = titleText;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isCanvasActive()) toggleStage(true);
        else togglePanel(true, 'now');
      });
      titleEl.appendChild(btn);
    } else {
      titleEl.textContent = titleText;
    }

    subEl.textContent = '';
    const appendSep = () => {
      const sep = document.createElement('span');
      sep.className = 'rt-meta-sep';
      sep.textContent = ' · ';
      subEl.appendChild(sep);
    };
    const appendTokenLink = (name, href, role) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `rt-meta-link rt-meta-link-${role}`;
      btn.dataset.rtHref = href;
      btn.title = `Go to ${role}: ${name}`;
      btn.textContent = name;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        navigateMediaLink(href, name);
      });
      subEl.appendChild(btn);
    };

    if (Array.isArray(links.artists) && links.artists.length > 0) {
      links.artists.forEach((ar, idx) => {
        if (idx > 0) {
          const comma = document.createElement('span');
          comma.textContent = ', ';
          subEl.appendChild(comma);
        }
        appendTokenLink(ar.name, ar.href, 'artist');
      });
    } else if (obs.artist) {
      const span = document.createElement('span');
      span.className = 'rt-meta-static';
      span.textContent = obs.artist;
      subEl.appendChild(span);
    }

    if (links.album?.href) {
      if (subEl.childNodes.length > 0) appendSep();
      appendTokenLink(links.album.name, links.album.href, 'album');
    } else if (obs.album) {
      if (subEl.childNodes.length > 0) appendSep();
      const span = document.createElement('span');
      span.className = 'rt-meta-static';
      span.textContent = obs.album;
      subEl.appendChild(span);
    }

    if (links.playlist?.href && links.playlist.href !== links.album?.href) {
      if (subEl.childNodes.length > 0) appendSep();
      appendTokenLink(links.playlist.name, links.playlist.href, 'playlist');
    }
  }

  function focusProviderSearch() {
    if (document.getElementById('ytm-cyber-lyrics-overlay')?.classList?.contains('is-open')) {
      window.__retuneYtmServices?.toggleLyricsOverlay?.(false);
    }
    if (getStageCfg().open || presentationCoordinator.destination !== 'browse') {
      setUserDestination('browse', 'search-focus');
    }
    const box = document.querySelector('ytmusic-search-box');
    if (!box) return false;
    const inp = box.querySelector('input#input, input');
    box.setAttribute('opened', '');
    try { box.openSearch?.(); } catch {}
    const focusNow = () => {
      if (!inp) return;
      try {
        inp.focus({ preventScroll: true });
        const len = (inp.value || '').length;
        inp.setSelectionRange?.(len, len);
      } catch {}
    };
    focusNow();
    box.classList.remove('rt-search-focus-pulse');
    void box.offsetWidth;
    box.classList.add('rt-search-focus-pulse');
    setTimeout(() => box.classList.remove('rt-search-focus-pulse'), 520);
    requestAnimationFrame(() => {
      if (inp && document.activeElement !== inp) focusNow();
    });
    setTimeout(() => {
      if (inp && document.activeElement !== inp) focusNow();
    }, 45);
    return true;
  }

  function handleRailNavigation(navId) {
    if (navId === 'stage') {
      toggleStage();
      setTimeout(updateCanvasRailDom, 100);
      return;
    }
    if (['home', 'explore', 'search', 'library', 'playlists'].includes(navId)) {
      setUserDestination('browse', `rail-${navId}`);
    }
    if (navId === 'home') clickProviderRoute(['/'], '/');
    else if (navId === 'explore') clickProviderRoute(['/explore'], '/explore');
    else if (navId === 'search') focusProviderSearch();
    else if (navId === 'library') clickProviderRoute(['/library'], '/library');
    else if (navId === 'playlists') clickProviderRoute(['/library/playlists'], '/library/playlists');
    else if (navId === 'retune-playlists') window.retuneApp?.openPlaylists?.();
    else if (navId === 'mini-player') window.retuneApp?.toggleMiniPlayer?.();
    else if (navId === 'studio') window.retuneApp?.openStudio?.();
    setTimeout(updateCanvasRailDom, 120);
  }

  function getActiveRouteNavId() {
    if (isCanvasActive() && getStageCfg().open) return 'stage';
    const actEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (actEl && actEl.closest?.('ytmusic-search-box')) return 'search';
    const p = (location.pathname || '/').toLowerCase();
    if (p.startsWith('/search')) return 'search';
    if (p.startsWith('/explore')) return 'explore';
    if (p.startsWith('/library/playlists') || p.startsWith('/playlist')) return 'playlists';
    if (p.startsWith('/library')) return 'library';
    if (p === '/' || p === '') return 'home';
    return '';
  }

  function bindSearchFocusRailSync() {
    if (searchFocusBound || typeof document === 'undefined') return;
    searchFocusBound = true;
    document.addEventListener('focusin', (e) => {
      if (isCanvasActive() && e.target?.closest?.('ytmusic-search-box')) {
        if (getStageCfg().open) toggleStage(false);
        updateCanvasRailDom();
      }
    }, true);
    document.addEventListener('focusout', (e) => {
      if (isCanvasActive() && e.target?.closest?.('ytmusic-search-box')) {
        setTimeout(() => isCanvasActive() && updateCanvasRailDom(), 30);
      }
    }, true);
  }

  function readProviderPlaylists() {
    const found = [];
    const seen = new Set();
    const links = document.querySelectorAll('ytmusic-guide-section-renderer a[href*="list="], ytmusic-guide-entry-renderer a[href^="/playlist"]');
    for (const a of links) {
      const href = a.getAttribute('href') || '';
      const label = (a.textContent || a.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
      if (!href || !label || seen.has(href)) continue;
      seen.add(href);
      found.push({ href, label, el: a });
      if (found.length >= 8) break;
    }
    return found;
  }

  function getCanvasScrollContainer() {
    const candidates = [
      document.querySelector('ytmusic-search-page:not([hidden])'),
      document.getElementById('browse-page')
    ].filter(Boolean);
    for (const el of candidates) {
      if (el.hasAttribute('hidden')) continue;
      if (getComputedStyle(el).display === 'none') continue;
      return el;
    }
    return document.getElementById('browse-page') || document.scrollingElement || document.documentElement;
  }

  let lastScrollRelayTs = 0;
  let popupGuardObserver = null;
  function bindPopupViewportGuard() {
    if (popupGuardObserver || typeof document === 'undefined' || !isCanvasActive()) return;
    const popupHost = document.querySelector('ytmusic-popup-container');
    if (!popupHost) return;
    const clampDropdowns = () => {
      if (!isCanvasActive()) return;
      const drops = popupHost.querySelectorAll('tp-yt-iron-dropdown');
      for (const dd of drops) {
        if (getComputedStyle(dd).display === 'none') continue;
        const r = dd.getBoundingClientRect();
        if (r.width <= 0) continue;
        const minL = 12;
        const maxL = Math.max(minL, window.innerWidth - r.width - 12);
        if (r.left < minL) dd.style.left = `${minL}px`;
        else if (r.left > maxL) dd.style.left = `${Math.round(maxL)}px`;
        const maxTop = Math.max(16, window.innerHeight - r.height - 16);
        if (r.top > maxTop) dd.style.top = `${Math.round(maxTop)}px`;
      }
    };
    popupGuardObserver = new MutationObserver(() => requestAnimationFrame(clampDropdowns));
    popupGuardObserver.observe(popupHost, {
      attributes: true,
      attributeFilter: ['style', 'aria-hidden', 'opened'],
      childList: true,
      subtree: true
    });
  }

  function bindCanvasScrollRelay() {
    if (!isCanvasActive()) return;
    bindPopupViewportGuard();
    for (const el of [document.getElementById('browse-page'), document.querySelector('ytmusic-search-page')]) {
      if (!el || el.__rtScrollRelayBound) continue;
      el.__rtScrollRelayBound = true;
      el.addEventListener('scroll', () => {
        const now = Date.now();
        if (now - lastScrollRelayTs < 120) return;
        lastScrollRelayTs = now;
        try {
          window.dispatchEvent(new Event('scroll'));
        } catch {}
      }, { passive: true });
    }
  }

  function ensureCanvasFrameDom() {
    document.getElementById('retune-canvas-bottom-mask')?.remove();
    const ringId = 'retune-canvas-border-ring';
    if (!isCanvasActive()) {
      document.getElementById(FRAME_ID)?.remove();
      document.getElementById(ringId)?.remove();
      return null;
    }
    bindCanvasScrollRelay();
    if (!document.body) return null;
    let frame = document.getElementById(FRAME_ID);
    if (!frame) {
      frame = document.createElement('div');
      frame.id = FRAME_ID;
      frame.setAttribute('aria-hidden', 'true');
      document.body.prepend(frame);
    }
    if (!document.getElementById(ringId)) {
      const ring = document.createElement('div');
      ring.id = ringId;
      ring.setAttribute('aria-hidden', 'true');
      document.body.appendChild(ring);
    }
    return frame;
  }

  function ensureCanvasRailDom() {
    if (!isCanvasActive()) {
      document.getElementById(RAIL_ID)?.remove();
      return null;
    }
    let rail = document.getElementById(RAIL_ID);
    if (rail) return rail;
    if (!document.body) return null;

    rail = document.createElement('nav');
    rail.id = RAIL_ID;
    rail.setAttribute('data-retune-region', 'canvas-rail');
    rail.setAttribute('aria-label', 'Retune Navigation Rail');
    window.__retuneSetHtml?.(rail, `
      <div class="rt-rail-head">
        <div class="rt-rail-brand" title="Retune Canvas">
          <span class="rt-rail-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 4v4M12 16v4M4 12h4M16 12h4" stroke-linecap="round"/><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/></svg>
          </span>
          <span class="rt-rail-wordmark">Canvas</span>
        </div>
      </div>
      <div class="rt-rail-scroll" id="rt-rail-scroll">
        <div id="rt-rail-kinetic-indicator" class="rt-rail-kinetic-indicator" aria-hidden="true"></div>
        <div class="rt-rail-group" id="rt-rail-provider-list"></div>
        <div class="rt-rail-playlists" id="rt-rail-dynamic-playlists"></div>
        <div class="rt-rail-divider" aria-hidden="true"></div>
        <div class="rt-rail-group" id="rt-rail-retune-list"></div>
      </div>
      <button type="button" id="retune-canvas-rail-toggle" class="rt-rail-edge-toggle" aria-label="Expand or collapse navigation rail" aria-expanded="false" title="Expand / Collapse Rail (Alt+B)">
        <svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <div id="retune-canvas-rail-resizer" class="rt-rail-resizer" title="Drag to resize rail · Double-click to reset"></div>
    `);
    document.body.appendChild(rail);

    const toggleBtn = rail.querySelector('#retune-canvas-rail-toggle');
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cv = getCanvasCfg();
      persistCanvasPatch({ railExpanded: !cv.railExpanded });
    });

    const resizer = rail.querySelector('#retune-canvas-rail-resizer');
    resizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const cv = getCanvasCfg();
      if (!cv.railExpanded) {
        persistCanvasPatch({ railExpanded: true });
      }
      const startX = e.clientX;
      const startW = cv.railWidthPx;
      const isRight = cv.railPosition === 'right';
      rail.classList.add('is-resizing');
      const onMove = (mv) => {
        const dx = mv.clientX - startX;
        const nextW = Math.max(200, Math.min(340, Math.round(isRight ? startW - dx : startW + dx)));
        document.documentElement.style.setProperty('--rt-canvas-rail-expanded-w', `${nextW}px`);
        document.documentElement.style.setProperty('--rt-canvas-rail-w', `${nextW}px`);
        resizer.dataset.liveW = String(nextW);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        rail.classList.remove('is-resizing');
        const finalW = Number(resizer.dataset.liveW) || startW;
        delete resizer.dataset.liveW;
        persistCanvasPatch({ railExpanded: true, railWidthPx: finalW });
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
    resizer.addEventListener('dblclick', () => {
      persistCanvasPatch({ railExpanded: true, railWidthPx: 244 });
    });

    bindMagneticControl(toggleBtn);
    updateCanvasRailDom();
    return rail;
  }

  function createRailButton(item, activeRouteId) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `rt-rail-item${item.id === activeRouteId ? ' is-active' : ''}${item.pinned ? ' is-pinned' : ''}`;
    btn.dataset.navId = item.id;
    btn.dataset.navKind = item.kind;
    btn.title = item.label;
    btn.setAttribute('aria-label', item.label);
    const iconSvg = NAV_ICONS[item.id] || NAV_ICONS.home;
    window.__retuneSetHtml?.(btn, `
      <span class="rt-rail-ico" aria-hidden="true"><svg viewBox="0 0 24 24">${iconSvg}</svg></span>
      <span class="rt-rail-label">${item.label}</span>
    `);
    btn.addEventListener('click', () => handleRailNavigation(item.id));
    return btn;
  }

  function syncKineticRailIndicator(immediate = false) {
    const rail = document.getElementById(RAIL_ID);
    const scrollEl = rail?.querySelector('#rt-rail-scroll');
    let ind = rail?.querySelector('#rt-rail-kinetic-indicator');
    if (!rail || !scrollEl) return;
    if (!ind) {
      ind = document.createElement('div');
      ind.id = 'rt-rail-kinetic-indicator';
      ind.className = 'rt-rail-kinetic-indicator';
      ind.setAttribute('aria-hidden', 'true');
      scrollEl.prepend(ind);
    }
    const activeBtn = scrollEl.querySelector('.rt-rail-item.is-active');
    const style = document.documentElement.getAttribute('data-retune-rail-indicator') || 'pill-bar';
    if (!activeBtn || style === 'none') {
      ind.style.opacity = '0';
      return;
    }
    const sRect = scrollEl.getBoundingClientRect();
    const bRect = activeBtn.getBoundingClientRect();
    if (bRect.height <= 0 || sRect.height <= 0) {
      ind.style.opacity = '0';
      return;
    }
    const relY = Math.round((bRect.top - sRect.top) + scrollEl.scrollTop);
    const h = Math.round(bRect.height);
    if (immediate) ind.classList.add('is-instant');
    ind.style.height = `${h}px`;
    ind.style.transform = `translate3d(0, ${relY}px, 0)`;
    ind.style.opacity = '1';
    ind.dataset.activeNavId = activeBtn.dataset.navId || '';
    if (immediate) {
      void ind.offsetHeight;
      ind.classList.remove('is-instant');
    }
  }

  function updateCanvasRailDom() {
    const rail = document.getElementById(RAIL_ID);
    if (!rail) return;
    bindSearchFocusRailSync();
    const cv = getCanvasCfg();
    const activeRouteId = getActiveRouteNavId();
    const expanded = document.documentElement.getAttribute('data-retune-rail-expanded') === 'true';
    const toggleBtn = rail.querySelector('#retune-canvas-rail-toggle');
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      toggleBtn.title = expanded ? 'Collapse Navigation Rail (Alt+B)' : 'Expand Navigation Rail (Alt+B)';
    }

    const playlists = readProviderPlaylists();
    const structSig = `${cv.navItems.map((i) => `${i.id}:${i.visible ? 1 : 0}:${i.pinned ? 1 : 0}`).join(',')}`;
    const dynSig = `${activeRouteId}|${expanded}|${playlists.map((p) => p.href).join(',')}|${cv.rail?.itemHeightPx}|${cv.rail?.indicatorStyle}`;

    const providerList = rail.querySelector('#rt-rail-provider-list');
    const retuneList = rail.querySelector('#rt-rail-retune-list');
    const plContainer = rail.querySelector('#rt-rail-dynamic-playlists');
    if (!providerList || !retuneList) return;

    if (structSig !== lastRailStructSig || (!providerList.hasChildNodes() && !retuneList.hasChildNodes())) {
      lastRailStructSig = structSig;
      providerList.replaceChildren();
      retuneList.replaceChildren();
      const retuneLabel = document.createElement('div');
      retuneLabel.className = 'rt-rail-group-label';
      retuneLabel.textContent = 'Retune';
      retuneList.appendChild(retuneLabel);
      for (const item of cv.navItems) {
        if (item.visible === false) continue;
        const btn = createRailButton(item, activeRouteId);
        if (item.kind === 'retune') retuneList.appendChild(btn);
        else providerList.appendChild(btn);
      }
    }

    if (dynSig !== lastRailSig) {
      lastRailSig = dynSig;
      rail.querySelectorAll('.rt-rail-item').forEach((btn) => {
        const isAct = btn.dataset.navId === activeRouteId;
        btn.classList.toggle('is-active', isAct);
        btn.setAttribute('aria-current', isAct ? 'page' : 'false');
      });

      if (plContainer) {
        const plSig = expanded ? playlists.map((p) => p.href).join(',') : 'collapsed';
        if (plContainer.dataset.plSig !== plSig) {
          plContainer.dataset.plSig = plSig;
          plContainer.replaceChildren();
          if (expanded && playlists.length > 0) {
            const hdr = document.createElement('div');
            hdr.className = 'rt-rail-section-label';
            hdr.textContent = 'Library Playlists';
            plContainer.appendChild(hdr);
            for (const pl of playlists) {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'rt-rail-pl-item';
              btn.textContent = pl.label;
              btn.title = pl.label;
              btn.addEventListener('click', () => pl.el?.click?.());
              plContainer.appendChild(btn);
            }
          }
        }
      }
    }

    requestAnimationFrame(() => syncKineticRailIndicator(false));
  }

  function closeVolumePopover(restoreFocus = false) {
    if (activePopoverDragCleanup) {
      activePopoverDragCleanup();
      activePopoverDragCleanup = null;
    }
    volumePopoverOpen = false;
    const pop = document.getElementById(VOL_POPOVER_ID);
    if (pop) pop.classList.add('hidden');
    const trig = document.getElementById('rt-vol-trigger');
    if (trig) {
      trig.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trig.focus?.({ preventScroll: true });
    }
  }

  function positionVolumePopover(pop) {
    const trig = document.getElementById('rt-vol-trigger');
    if (!pop || !trig) return;
    const vc = getVolumeControlCfg();
    const isHoriz = vc.popoverOrientation === 'horizontal' || vc.mode === 'horizontal-popover';
    pop.setAttribute('data-orient', isHoriz ? 'horizontal' : 'vertical');
    if (!isHoriz) {
      pop.style.setProperty('--rt-vol-pop-track-h', `${Math.max(100, (vc.popoverHeightPx || 176) - 68)}px`);
    }
    const tr = trig.getBoundingClientRect();
    const deckRect = document.getElementById(DECK_ID)?.getBoundingClientRect();
    const pr = pop.getBoundingClientRect();
    const popW = Math.max(64, Math.round(pr.width || (isHoriz ? 228 : 68)));
    const popH = Math.max(88, Math.round(pr.height || (isHoriz ? 76 : (vc.popoverHeightPx || 176))));
    const cx = tr.left + tr.width / 2;
    const left = Math.max(10, Math.min(window.innerWidth - popW - 10, Math.round(cx - popW / 2)));
    const anchorTop = deckRect ? Math.min(tr.top, deckRect.top) : tr.top;
    const aboveTop = anchorTop - popH - 10;
    if (aboveTop >= 8) {
      pop.style.left = `${left}px`;
      pop.style.top = `${Math.round(aboveTop)}px`;
      pop.setAttribute('data-placement', 'top');
    } else {
      const belowTop = Math.min(window.innerHeight - popH - 10, tr.bottom + 10);
      pop.style.left = `${left}px`;
      pop.style.top = `${Math.max(8, Math.round(belowTop))}px`;
      pop.setAttribute('data-placement', 'bottom');
    }
  }

  function ensureVolumePopoverDom() {
    let pop = document.getElementById(VOL_POPOVER_ID);
    if (pop) return pop;
    if (!document.body) return null;
    pop = document.createElement('div');
    pop.id = VOL_POPOVER_ID;
    pop.className = 'rt-vol-popover hidden';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Volume Control');
    window.__retuneSetHtml?.(pop, `
      <div class="rt-vol-pop-head">
        <span class="rt-vol-pop-title">Volume</span>
        <span class="rt-vol-pop-readout" id="rt-pop-vol-pct">100%</span>
      </div>
      <div class="rt-vol-pop-track-wrap">
        <div
          id="rt-pop-slider"
          class="rt-vol-pop-slider"
          role="slider"
          tabindex="0"
          aria-label="Master Volume"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow="100"
        >
          <div class="rt-vol-pop-rail">
            <div class="rt-vol-pop-fill" id="rt-pop-vol-fill"></div>
            <div class="rt-vol-pop-thumb" id="rt-pop-vol-thumb"></div>
          </div>
        </div>
      </div>
      <div class="rt-vol-pop-actions">
        <button type="button" class="rt-vol-pop-btn" id="rt-pop-mute-btn" title="Mute / Unmute">Mute</button>
        <button type="button" class="rt-vol-pop-btn" id="rt-pop-audio-btn" title="Open Retune Audio Studio">Audio</button>
      </div>
    `);
    document.body.appendChild(pop);

    const slider = pop.querySelector('#rt-pop-slider');
    const setPctFromPointer = (ev) => {
      const r = slider.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const isHoriz = pop.getAttribute('data-orient') === 'horizontal';
      const frac = isHoriz
        ? Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width))
        : Math.max(0, Math.min(1, 1 - (ev.clientY - r.top) / r.height));
      const pct = Math.round(frac * 100);
      dispatchAction('volume', pct / 100, { source: 'deck-popover' });
    };

    slider.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      slider.focus({ preventScroll: true });
      setPctFromPointer(e);
      if (activePopoverDragCleanup) activePopoverDragCleanup();
      const onMove = (ev) => setPctFromPointer(ev);
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', cleanup);
        window.removeEventListener('pointercancel', cleanup);
        activePopoverDragCleanup = null;
      };
      activePopoverDragCleanup = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', cleanup);
      window.addEventListener('pointercancel', cleanup);
    });

    slider.addEventListener('keydown', (e) => {
      const cur = Number(slider.getAttribute('aria-valuenow')) || 0;
      let next = null;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = Math.min(100, cur + 2);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = Math.max(0, cur - 2);
      else if (e.key === 'PageUp') next = Math.min(100, cur + 10);
      else if (e.key === 'PageDown') next = Math.max(0, cur - 10);
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = 100;
      else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        dispatchAction('mute', undefined, { source: 'deck-popover' });
        return;
      }
      if (next !== null) {
        e.preventDefault();
        dispatchAction('volume', next / 100, { source: 'deck-popover' });
      }
    });

    pop.querySelector('#rt-pop-mute-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      dispatchAction('mute', undefined, { source: 'deck-popover' });
    });
    pop.querySelector('#rt-pop-audio-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      closeVolumePopover(false);
      window.retuneApp?.openAudioStudio?.() || window.retuneApp?.openStudio?.();
    });
    pop.addEventListener('wheel', (e) => {
      const vc = getVolumeControlCfg();
      if (vc.wheelEnabled === false) return;
      e.preventDefault();
      e.stopPropagation();
      const step = Math.max(1, Math.min(15, Number(vc.wheelStep) || 5));
      const cur = latestSnap?.muted ? 0 : Math.round(latestSnap?.volume ?? 100);
      const next = Math.max(0, Math.min(100, cur + (e.deltaY < 0 ? step : -step)));
      dispatchAction('volume', next / 100, { source: 'deck-popover' });
    }, { passive: false });

    return pop;
  }

  function toggleVolumePopover(forceOpen) {
    const pop = ensureVolumePopoverDom();
    const trig = document.getElementById('rt-vol-trigger');
    if (!pop || !trig) return false;
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !volumePopoverOpen;
    if (!nextOpen) {
      closeVolumePopover(false);
      return false;
    }
    if (moreMenuOpen) closeMoreMenu();
    volumePopoverOpen = true;
    pop.classList.remove('hidden');
    trig.setAttribute('aria-expanded', 'true');
    positionVolumePopover(pop);
    updateLiquidVolumeVisuals(latestSnap || readNormalizedState());
    return true;
  }

  function updateLiquidVolumeVisuals(obs) {
    const wrap = document.querySelector('.rt-deck-vol-wrap');
    const trig = document.getElementById('rt-vol-trigger');
    const pctEl = document.getElementById('rt-deck-vol-pct');
    const clipRect = document.getElementById('rt-vol-clip-rect');
    const volInlineEl = document.getElementById('rt-deck-vol');
    const vc = getVolumeControlCfg();

    const available = obs?.capabilities?.canVolume !== false;
    const muted = Boolean(obs?.muted);
    const configuredPct = Math.max(0, Math.min(100, Math.round(obs?.volume ?? 100)));
    const effectivePct = (!available || muted) ? 0 : configuredPct;
    const frac = effectivePct / 100;

    if (wrap) {
      wrap.setAttribute('data-vol-mode', vc.mode || 'popover');
      wrap.setAttribute('data-pct-placement', vc.percentagePlacement || 'below');
      wrap.setAttribute('data-show-pct', vc.showPercentage ? 'true' : 'false');
      wrap.setAttribute('data-muted', muted ? 'true' : 'false');
      wrap.setAttribute('data-zero', effectivePct === 0 ? 'true' : 'false');
      wrap.setAttribute('data-liquid', vc.liquidIcon !== false ? 'true' : 'false');
      wrap.setAttribute('data-anim', vc.animationIntensity || 'snappy');
    }

    if (trig) {
      const labelText = !available
        ? 'Volume unavailable'
        : muted
          ? `Muted (configured ${configuredPct}%) — Click to open volume control`
          : `Volume ${configuredPct}% — Click to open volume control`;
      trig.setAttribute('aria-label', labelText);
      trig.title = labelText;
    }

    if (clipRect) {
      if (vc.fillDirection === 'left-right') {
        clipRect.setAttribute('x', '0');
        clipRect.setAttribute('y', '0');
        clipRect.setAttribute('width', (24 * frac).toFixed(2));
        clipRect.setAttribute('height', '24');
      } else {
        const h = 16 * frac;
        clipRect.setAttribute('x', '0');
        clipRect.setAttribute('y', (20 - h).toFixed(2));
        clipRect.setAttribute('width', '24');
        clipRect.setAttribute('height', h.toFixed(2));
      }
    }

    if (pctEl) {
      const showLabel = Boolean(
        vc.showPercentage &&
        vc.percentagePlacement !== 'popover-only' &&
        vc.percentagePlacement !== 'hidden'
      );
      pctEl.classList.toggle('hidden', !showLabel);
      pctEl.textContent = !available ? '--%' : (muted ? `${configuredPct}%` : `${configuredPct}%`);
    }

    if (volInlineEl) {
      volInlineEl.classList.toggle('hidden', vc.mode !== 'inline');
      volInlineEl.value = String(effectivePct);
      volInlineEl.style.setProperty('--rt-vol-pct', `${effectivePct}%`);
    }

    const pop = document.getElementById(VOL_POPOVER_ID);
    if (pop && volumePopoverOpen) {
      const readEl = pop.querySelector('#rt-pop-vol-pct');
      const sliderEl = pop.querySelector('#rt-pop-slider');
      const fillEl = pop.querySelector('#rt-pop-vol-fill');
      const thumbEl = pop.querySelector('#rt-pop-vol-thumb');
      const muteBtn = pop.querySelector('#rt-pop-mute-btn');
      if (readEl) readEl.textContent = muted ? `Muted · ${configuredPct}%` : `${configuredPct}%`;
      if (sliderEl) sliderEl.setAttribute('aria-valuenow', String(effectivePct));
      if (fillEl) {
        if (pop.getAttribute('data-orient') === 'horizontal') {
          fillEl.style.width = `${effectivePct}%`;
          fillEl.style.height = '100%';
        } else {
          fillEl.style.height = `${effectivePct}%`;
          fillEl.style.width = '100%';
        }
      }
      if (thumbEl) {
        if (pop.getAttribute('data-orient') === 'horizontal') {
          thumbEl.style.left = `${effectivePct}%`;
          thumbEl.style.bottom = '50%';
        } else {
          thumbEl.style.bottom = `${effectivePct}%`;
          thumbEl.style.left = '50%';
        }
      }
      if (muteBtn) {
        muteBtn.textContent = muted ? 'Unmute' : 'Mute';
        muteBtn.classList.toggle('is-active', muted);
      }
    }
  }

  function bindMagneticControl(el) {
    if (!el || el.__rtMagBound) return;
    el.__rtMagBound = true;
    el.addEventListener('pointermove', (e) => {
      const mode = document.documentElement.getAttribute('data-retune-magnetic') || 'subtle';
      if (mode === 'off' || cfg.visualQuality === 'minimal') return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const amp = mode === 'expressive' ? 3.8 : 2.2;
      const dx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2)) * amp;
      const dy = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2)) * amp;
      el.style.setProperty('--rt-mag-x', `${dx.toFixed(2)}px`);
      el.style.setProperty('--rt-mag-y', `${dy.toFixed(2)}px`);
    });
    const reset = () => {
      el.style.setProperty('--rt-mag-x', '0px');
      el.style.setProperty('--rt-mag-y', '0px');
    };
    el.addEventListener('pointerleave', reset);
    el.addEventListener('pointercancel', reset);
  }

  function bindReactiveSurface(el) {
    if (!el || el.__rtReactBound) return;
    el.__rtReactBound = true;
    el.addEventListener('pointermove', (e) => {
      if (document.documentElement.getAttribute('data-retune-reactive-surfaces') !== 'true') {
        el.style.setProperty('--rt-spot-on', '0');
        return;
      }
      const r = el.getBoundingClientRect();
      el.style.setProperty('--rt-spot-x', `${Math.round(e.clientX - r.left)}px`);
      el.style.setProperty('--rt-spot-y', `${Math.round(e.clientY - r.top)}px`);
      el.style.setProperty('--rt-spot-on', '1');
    });
    const off = () => el.style.setProperty('--rt-spot-on', '0');
    el.addEventListener('pointerleave', off);
    el.addEventListener('pointercancel', off);
  }

  function triggerProviderCast() {
    const btn = document.querySelector('ytmusic-nav-bar > .right-content ytmusic-cast-button, ytmusic-cast-button');
    if (!btn) return { ok: false, reason: 'No Cast control exposed by provider' };
    try {
      const inner = btn.querySelector('button, tp-yt-paper-icon-button, yt-icon-button') || btn;
      inner.click();
      return { ok: true, connected: btn.getAttribute('cast-button-connection-state') === 'CONNECTED' };
    } catch (e) {
      return { ok: false, reason: e?.message || 'Cast invocation failed' };
    }
  }

  function closeDevicesPopover(restoreFocus = false) {
    devicesPopoverOpen = false;
    const devPop = document.getElementById(DEVICES_POPOVER_ID);
    if (devPop) {
      devPop.classList.add('hidden');
      devPop.setAttribute('aria-hidden', 'true');
    }
    const trig = document.getElementById('rt-deck-devices-btn');
    if (trig) {
      trig.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trig.focus?.({ preventScroll: true });
    }
  }

  async function refreshDevicesPopover(pop) {
    if (!pop) return;
    const cv = getCanvasCfg();
    const hdr = cv.header || DEFAULT_HEADER;
    const curPlacement = hdr.castPlacement || 'deck';
    const body = pop.querySelector('#rt-devices-body');
    if (!body) return;
    body.replaceChildren();

    const castSec = document.createElement('div');
    castSec.className = 'rt-devices-section-lbl';
    castSec.textContent = 'Provider Cast';
    body.appendChild(castSec);

    const castBtn = document.querySelector('ytmusic-nav-bar > .right-content ytmusic-cast-button, ytmusic-cast-button');
    const castState = castBtn?.getAttribute('cast-button-connection-state') || 'DISCONNECTED';
    const castHidden = !castBtn || castBtn.hasAttribute('hidden');
    const castRow = document.createElement('button');
    castRow.type = 'button';
    castRow.id = 'rt-devices-cast-row';
    castRow.className = `rt-devices-row${castState === 'CONNECTED' ? ' is-active' : ''}`;
    window.__retuneSetHtml?.(castRow, `
      <div>
        <div>YouTube Music Cast</div>
        <div class="rt-devices-sub">${castState === 'CONNECTED' ? 'Connected to Cast receiver' : (castHidden ? 'No compatible Cast receiver detected in this session' : 'Click to open official Cast picker')}</div>
      </div>
      <span>${castState === 'CONNECTED' ? 'Active' : (castHidden ? 'Idle' : 'Open')}</span>
    `);
    castRow.addEventListener('click', () => {
      triggerProviderCast();
      setTimeout(() => refreshDevicesPopover(pop), 260);
    });
    body.appendChild(castRow);

    const outSec = document.createElement('div');
    outSec.className = 'rt-devices-section-lbl';
    outSec.textContent = 'Audio Output';
    body.appendChild(outSec);

    const activeMedia = document.querySelector('ytmusic-player video, #movie_player video, video, audio');
    const canSetSink = Boolean(activeMedia && typeof activeMedia.setSinkId === 'function' && navigator.mediaDevices?.enumerateDevices);
    let audioOutputs = [];
    if (canSetSink) {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        audioOutputs = (all || []).filter((d) => d.kind === 'audiooutput' && d.deviceId);
      } catch {}
    }
    const currentSinkId = activeMedia?.sinkId || 'default';
    if (audioOutputs.length > 0) {
      for (const dev of audioOutputs.slice(0, 6)) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `rt-devices-row${currentSinkId === dev.deviceId || (currentSinkId === '' && dev.deviceId === 'default') ? ' is-active' : ''}`;
        const label = dev.label || (dev.deviceId === 'default' ? 'System Default Audio Output' : `Audio Output (${dev.deviceId.slice(0, 6)})`);
        window.__retuneSetHtml?.(row, `<div><div>${label}</div><div class="rt-devices-sub">Local Audio Output</div></div><span>${currentSinkId === dev.deviceId ? 'Active' : ''}</span>`);
        row.addEventListener('click', async () => {
          const targets = Array.from(document.querySelectorAll('video, audio'));
          for (const m of targets) {
            if (typeof m.setSinkId === 'function') {
              await m.setSinkId(dev.deviceId).catch(() => {});
            }
          }
          refreshDevicesPopover(pop);
        });
        body.appendChild(row);
      }
    } else {
      const defRow = document.createElement('div');
      defRow.className = 'rt-devices-row is-active';
      defRow.style.cursor = 'default';
      window.__retuneSetHtml?.(defRow, `<div><div>System Default Audio Output</div><div class="rt-devices-sub">${canSetSink ? 'No alternate audio endpoints exposed' : 'Controlled by OS / provider audio session'}</div></div><span>Default</span>`);
      body.appendChild(defRow);
    }

    const retSec = document.createElement('div');
    retSec.className = 'rt-devices-section-lbl';
    retSec.textContent = 'Retune Surface';
    body.appendChild(retSec);

    const miniRow = document.createElement('button');
    miniRow.type = 'button';
    miniRow.id = 'rt-devices-mini-row';
    miniRow.className = 'rt-devices-row';
    window.__retuneSetHtml?.(miniRow, '<div><div>Retune Mini Player</div><div class="rt-devices-sub">Always-on-top video, lyrics &amp; visualizer companion</div></div><span>Toggle</span>');
    miniRow.addEventListener('click', () => {
      closeDevicesPopover(false);
      window.retuneApp?.toggleMiniPlayer?.();
    });
    body.appendChild(miniRow);

    const placeSec = document.createElement('div');
    placeSec.className = 'rt-devices-section-lbl';
    placeSec.textContent = 'Cast Placement';
    body.appendChild(placeSec);

    const placeRow = document.createElement('div');
    placeRow.className = 'rt-devices-placement';
    [
      ['deck', 'Deck'],
      ['header', 'Header'],
      ['devices-menu', 'Devices'],
      ['context-menu', 'Menu'],
      ['hidden', 'Hidden']
    ].forEach(([id, lbl]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `rt-devices-place-pill${curPlacement === id ? ' is-active' : ''}`;
      b.dataset.castPlace = id;
      b.textContent = lbl;
      b.addEventListener('click', () => {
        const nextHdr = { ...(getCanvasCfg().header || DEFAULT_HEADER), castPlacement: id, castVisible: id === 'header' };
        persistCanvasPatch({ header: nextHdr });
        refreshDevicesPopover(pop);
      });
      placeRow.appendChild(b);
    });
    body.appendChild(placeRow);
  }

  function toggleDevicesPopover(anchorBtn) {
    let pop = document.getElementById(DEVICES_POPOVER_ID);
    if (!pop && document.body) {
      pop = document.createElement('div');
      pop.id = DEVICES_POPOVER_ID;
      pop.className = 'rt-devices-popover hidden';
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Playback Devices');
      pop.setAttribute('aria-hidden', 'true');
      window.__retuneSetHtml?.(pop, `
        <div class="rt-devices-head">
          <span>Playback Devices</span>
          <button type="button" class="rt-deck-icon-btn" id="rt-devices-close" style="width:22px;height:22px;" aria-label="Close">✕</button>
        </div>
        <div id="rt-devices-body" style="display:flex;flex-direction:column;gap:6px;"></div>
      `);
      document.body.appendChild(pop);
      pop.querySelector('#rt-devices-close')?.addEventListener('click', () => closeDevicesPopover(true));
    }
    const trig = anchorBtn || document.getElementById('rt-deck-devices-btn');
    if (!pop || !trig) return false;
    devicesPopoverOpen = !devicesPopoverOpen;
    if (!devicesPopoverOpen) {
      closeDevicesPopover(false);
      return false;
    }
    if (volumePopoverOpen) closeVolumePopover(false);
    if (moreMenuOpen) closeMoreMenu();
    pop.classList.remove('hidden');
    pop.setAttribute('aria-hidden', 'false');
    trig.setAttribute('aria-expanded', 'true');
    const r = trig.getBoundingClientRect();
    const rightPx = Math.max(12, Math.min(window.innerWidth - 300, Math.round(window.innerWidth - r.right)));
    pop.style.right = `${rightPx}px`;
    pop.style.bottom = `${Math.max(16, Math.round(window.innerHeight - r.top + 10))}px`;
    refreshDevicesPopover(pop);
    return true;
  }

  function closeMoreMenu() {
    moreMenuOpen = false;
    document.getElementById(MORE_MENU_ID)?.classList.add('hidden');
  }

  function toggleMoreMenu(anchorBtn) {
    let menu = document.getElementById(MORE_MENU_ID);
    if (!menu && document.body) {
      menu = document.createElement('div');
      menu.id = MORE_MENU_ID;
      menu.className = 'rt-deck-more-menu hidden';
      menu.setAttribute('role', 'menu');
      window.__retuneSetHtml?.(menu, `
        <button type="button" class="rt-more-item" data-more-act="cinematic-stage">Open Retune Now Playing (Ctrl+Shift+C)</button>
        <button type="button" class="rt-more-item" data-more-act="stage">Open Native Provider Player (/watch)</button>
        <button type="button" class="rt-more-item" data-more-act="cast">Cast Playback...</button>
        <button type="button" class="rt-more-item" data-more-act="fullscreen-lyrics">Fullscreen Synced Lyrics</button>
        <button type="button" class="rt-more-item" data-more-act="studio">Customize Playback Deck & Canvas</button>
        <button type="button" class="rt-more-item" data-more-act="playlists">Open Retune Playlists</button>
        <button type="button" class="rt-more-item" data-more-act="lastfm">Last.fm Scrobbler Settings</button>
        <button type="button" class="rt-more-item" data-more-act="dreamcod">Dreamcod Connect</button>
        <div class="rt-more-sep"></div>
        <button type="button" class="rt-more-item" data-more-act="restore">Restore Official YouTube Music</button>
      `);
      document.body.appendChild(menu);
      menu.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-more-act]');
        if (!btn) return;
        const act = btn.dataset.moreAct;
        closeMoreMenu();
        if (act === 'cinematic-stage') toggleStage();
        else if (act === 'stage') {
          setUserDestination('native-player', 'more-native-player');
          if (!latestSnap?.playerPageOpen) dispatchAction('togglePlayerPage');
        }
        else if (act === 'cast') triggerProviderCast();
        else if (act === 'fullscreen-lyrics') window.__retuneYtmServices?.openLyricsOverlay?.();
        else if (act === 'studio') window.retuneApp?.openStudio?.();
        else if (act === 'playlists') window.retuneApp?.openPlaylists?.();
        else if (act === 'lastfm') window.__retuneYtmServices?.openLastfmModal?.();
        else if (act === 'dreamcod') window.__retuneYtmServices?.openDreamcodModal?.();
        else if (act === 'restore') window.retuneApp?.restoreOfficial?.();
      });
    }
    if (!menu) return;
    const castPlace = getCanvasCfg().header?.castPlacement || 'deck';
    const castMenuItem = menu.querySelector('[data-more-act="cast"]');
    if (castMenuItem) castMenuItem.classList.toggle('hidden', castPlace === 'hidden');
    moreMenuOpen = !moreMenuOpen;
    if (!moreMenuOpen) {
      menu.classList.add('hidden');
      return;
    }
    if (devicesPopoverOpen) closeDevicesPopover(false);
    const r = anchorBtn.getBoundingClientRect();
    menu.classList.remove('hidden');
    menu.style.right = `${Math.max(12, Math.round(window.innerWidth - r.right))}px`;
    menu.style.bottom = `${Math.max(16, Math.round(window.innerHeight - r.top + 10))}px`;
  }

  function applyDeckModuleLayout(deckEl) {
    const deck = deckEl || document.getElementById(DECK_ID);
    if (!deck) return;
    const cv = getCanvasCfg();
    const canvasMode = isCanvasActive();
    const specs = canvasMode ? cv.deckModules : CLASSIC_DECK_MODULES;
    const pos = canvasMode ? (cv.deckTimelinePos || 'top-edge') : 'inline';
    const layoutSig = `${canvasMode ? 1 : 0}|${pos}|${specs.map((s) => `${s.id}:${s.zone}:${s.visible === false ? 0 : 1}`).join(',')}`;
    // RES-P0-002: Never re-append DOM nodes (especially .rt-deck-meta) when layout configuration is unchanged!
    if (deck.dataset.rtLayoutSig === layoutSig) {
      return;
    }
    deck.dataset.rtLayoutSig = layoutSig;

    const zones = {
      left: deck.querySelector('.rt-deck-left'),
      center: deck.querySelector('.rt-deck-transport'),
      right: deck.querySelector('.rt-deck-right')
    };
    const moduleMap = new Map();
    deck.querySelectorAll('[data-rt-mod]').forEach((el) => {
      moduleMap.set(el.getAttribute('data-rt-mod'), el);
    });

    for (const spec of specs) {
      const modEl = moduleMap.get(spec.id);
      const targetZone = zones[spec.zone];
      if (!modEl || !targetZone) continue;
      modEl.classList.toggle('rt-mod-hidden', spec.visible === false);
      targetZone.appendChild(modEl);
    }

    // Also hide modules not part of the active preset configuration cleanly
    const activeIds = new Set(specs.map((s) => s.id));
    for (const [id, modEl] of moduleMap) {
      if (!activeIds.has(id)) {
        modEl.classList.add('rt-mod-hidden');
      }
    }

    // Timeline placement across top-edge / inline / below-controls
    const timelineEl = deck.querySelector('.rt-deck-timeline');
    const centerCol = deck.querySelector('.rt-deck-center');
    if (timelineEl && centerCol) {
      if (pos === 'top-edge') {
        deck.prepend(timelineEl);
      } else if (pos === 'below-controls') {
        deck.appendChild(timelineEl);
      } else {
        centerCol.appendChild(timelineEl);
      }
    }
  }

  function ensureDeckDom() {
    if (!isSovereignEligible() || cfg.deckArrangement === 'provider-native') {
      document.getElementById(DECK_ID)?.remove();
      document.getElementById(MORE_MENU_ID)?.remove();
      return null;
    }
    let deck = document.getElementById(DECK_ID);
    if (deck) {
      applyDeckModuleLayout(deck);
      return deck;
    }
    if (!document.body) return null;

    deck = document.createElement('section');
    deck.id = DECK_ID;
    deck.setAttribute('data-retune-region', 'sovereign-deck');
    deck.setAttribute('aria-label', 'Retune Playback Deck');
    window.__retuneSetHtml?.(deck, `
      <div class="rt-deck-left">
        <button type="button" class="rt-deck-art-btn" data-rt-mod="art" id="rt-deck-art-btn" title="Toggle Now Playing Panel">
          <div class="rt-deck-art-fallback" id="rt-deck-art-fallback">R</div>
        </button>
        <div class="rt-deck-meta" data-rt-mod="meta">
          <div class="rt-deck-title" id="rt-deck-title">Ready to Play</div>
          <div class="rt-deck-sub" id="rt-deck-sub">YouTube Music</div>
        </div>
        <div class="rt-deck-vol-wrap rt-deck-secondary-hide" data-rt-mod="volume" data-vol-mode="popover" data-pct-placement="below" data-show-pct="false" data-muted="false" data-liquid="true">
          <button type="button" class="rt-vol-trigger" id="rt-vol-trigger" aria-label="Volume 100%" aria-haspopup="dialog" aria-expanded="false" title="Volume Control">
            <span class="rt-vol-icon-wrap" aria-hidden="true">
              <svg class="rt-liquid-vol-svg" viewBox="0 0 24 24">
                <defs>
                  <linearGradient id="rt-liquid-vol-grad" x1="0" y1="1" x2="0.4" y2="0">
                    <stop offset="0%" stop-color="var(--rt-vol-grad-start, #c8c8ce)" />
                    <stop offset="52%" stop-color="var(--rt-vol-grad-mid, #d8b66a)" />
                    <stop offset="100%" stop-color="var(--rt-vol-grad-end, #f3dda4)" />
                  </linearGradient>
                  <clipPath id="rt-liquid-vol-clip">
                    <rect id="rt-vol-clip-rect" x="0" y="4" width="24" height="16" />
                  </clipPath>
                </defs>
                <g class="rt-vol-base-outline" fill="none" stroke="currentColor" stroke-width="var(--rt-vol-stroke, 1.75)" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M11 5L6 9H3v6h3l5 4V5z" />
                  <path class="rt-vol-wave-inner" d="M14.8 9.2a4.2 4.2 0 0 1 0 5.6" />
                  <path class="rt-vol-wave-outer" d="M17.8 6.5a8.2 8.2 0 0 1 0 11" />
                </g>
                <g class="rt-vol-liquid-fill" clip-path="url(#rt-liquid-vol-clip)">
                  <path d="M11 5L6 9H3v6h3l5 4V5z" fill="url(#rt-liquid-vol-grad)" />
                  <path class="rt-vol-wave-inner" d="M14.8 9.2a4.2 4.2 0 0 1 0 5.6" fill="none" stroke="url(#rt-liquid-vol-grad)" stroke-width="var(--rt-vol-stroke, 1.85)" stroke-linecap="round" />
                  <path class="rt-vol-wave-outer" d="M17.8 6.5a8.2 8.2 0 0 1 0 11" fill="none" stroke="url(#rt-liquid-vol-grad)" stroke-width="var(--rt-vol-stroke, 1.85)" stroke-linecap="round" />
                </g>
                <path class="rt-vol-slash" d="M4 4l16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
              </svg>
            </span>
            <span class="rt-vol-pct hidden" id="rt-deck-vol-pct">100%</span>
          </button>
          <input type="range" class="rt-deck-range rt-deck-vol-range hidden" id="rt-deck-vol" min="0" max="100" step="1" value="100" aria-label="Volume" />
        </div>
      </div>
      <div class="rt-deck-center">
        <div class="rt-deck-transport">
          <button type="button" class="rt-deck-icon-btn rt-deck-secondary-hide" data-rt-mod="shuffle" id="rt-deck-shuffle" title="Shuffle" aria-label="Shuffle" aria-pressed="false">
            <svg viewBox="0 0 24 24"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="rt-deck-icon-btn" data-rt-mod="prev" id="rt-deck-prev" title="Previous Track" aria-label="Previous">
            <svg viewBox="0 0 24 24"><path d="M19 20L9 12l10-8v16zM5 19V5" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="rt-deck-play-btn" data-rt-mod="play" id="rt-deck-play" title="Play / Pause" aria-label="Play or Pause">
            <svg id="rt-deck-play-svg" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
          </button>
          <button type="button" class="rt-deck-icon-btn" data-rt-mod="next" id="rt-deck-next" title="Next Track" aria-label="Next">
            <svg viewBox="0 0 24 24"><path d="M5 4l10 8-10 8V4zM19 5v14" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="rt-deck-icon-btn rt-deck-secondary-hide" data-rt-mod="repeat" id="rt-deck-repeat" data-repeat-mode="off" title="Repeat: Off" aria-label="Repeat: Off" aria-pressed="false">
            <svg viewBox="0 0 24 24"><path d="M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <span class="rt-repeat-one-badge" aria-hidden="true">1</span>
          </button>
          <button type="button" class="rt-deck-pill-btn" data-rt-mod="lyrics" id="rt-deck-lyrics-btn" title="Toggle Panel Lyrics">Lyrics</button>
        </div>
        <div class="rt-deck-timeline">
          <span class="rt-deck-clock" id="rt-deck-cur">0:00</span>
          <input type="range" class="rt-deck-range" id="rt-deck-seek" min="0" max="100" step="1" value="0" aria-label="Seek Track" />
          <div class="rt-deck-seek-preview hidden" id="rt-deck-seek-preview">0:00</div>
          <span class="rt-deck-clock" id="rt-deck-dur">0:00</span>
        </div>
      </div>
      <div class="rt-deck-right">
        <button type="button" class="rt-deck-icon-btn rt-deck-secondary-hide" data-rt-mod="like" id="rt-deck-like" title="Like Track" aria-label="Like Track" aria-pressed="false">
          <svg viewBox="0 0 24 24"><path d="M12 21s-7-4.5-9.2-9C1 8.4 3.4 5 6.8 5c2 0 3.6 1 5.2 2.8C13.6 6 15.2 5 17.2 5 20.6 5 23 8.4 21.2 12 19 16.5 12 21 12 21z" stroke-linejoin="round"/></svg>
        </button>
        <button type="button" class="rt-deck-pill-btn rt-deck-secondary-hide" data-rt-mod="add-playlist" id="rt-deck-add-pl" title="Save Track to Local Retune Playlist">+ Playlist</button>
        <button type="button" class="rt-deck-pill-btn rt-deck-secondary-hide" data-rt-mod="queue" id="rt-deck-queue-btn" title="Toggle Panel Queue">Queue</button>
        <button type="button" class="rt-deck-icon-btn rt-deck-secondary-hide" data-rt-mod="devices" id="rt-deck-devices-btn" title="Playback Devices &amp; Cast" aria-label="Playback Devices &amp; Cast" aria-haspopup="dialog" aria-expanded="false">
          <svg viewBox="0 0 24 24"><path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6M2 20h.01" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button type="button" class="rt-deck-pill-btn" data-rt-mod="panel" id="rt-deck-panel-btn" title="Now Playing Panel (Ctrl+Shift+P)">Panel</button>
        <button type="button" class="rt-deck-pill-btn rt-deck-secondary-hide" data-rt-mod="stage" id="rt-deck-stage-btn" title="Toggle YouTube Music Player Stage">Stage</button>
        <button type="button" class="rt-deck-pill-btn rt-deck-secondary-hide" data-rt-mod="mini" id="rt-deck-mini-btn" title="Open Retune Mini Player">Mini</button>
        <button type="button" class="rt-deck-icon-btn" data-rt-mod="more" id="rt-deck-more-btn" title="Additional Actions" aria-label="More Actions" aria-haspopup="menu">
          <svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/></svg>
        </button>
      </div>
    `);
    document.body.appendChild(deck);
    applyDeckModuleLayout(deck);

    deck.querySelector('#rt-deck-art-btn').addEventListener('click', () => togglePanel());
    deck.querySelector('#rt-deck-play').addEventListener('click', () => dispatchAction('playPause'));
    deck.querySelector('#rt-deck-prev').addEventListener('click', () => dispatchAction('prev'));
    deck.querySelector('#rt-deck-next').addEventListener('click', () => dispatchAction('next'));
    deck.querySelector('#rt-deck-shuffle').addEventListener('click', () => dispatchAction('shuffle'));
    deck.querySelector('#rt-deck-repeat').addEventListener('click', async () => {
      const btn = deck.querySelector('#rt-deck-repeat');
      const res = await dispatchAction('repeat');
      if (!res?.ok && res?.unavailableReason && btn) {
        btn.title = res.unavailableReason;
      }
    });
    deck.querySelector('#rt-deck-like').addEventListener('click', () => dispatchAction('like'));
    deck.querySelector('#rt-deck-stage-btn').addEventListener('click', () => toggleStage());
    deck.querySelector('#rt-vol-trigger').addEventListener('click', (e) => {
      e.stopPropagation();
      if (getVolumeControlCfg().mode === 'inline') {
        dispatchAction('mute', undefined, { source: 'deck-inline' });
      } else {
        toggleVolumePopover();
      }
    });
    deck.querySelector('#rt-vol-trigger').addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        dispatchAction('mute', undefined, { source: 'deck-popover' });
      }
    });
    deck.querySelector('.rt-deck-vol-wrap').addEventListener('wheel', (e) => {
      const vc = getVolumeControlCfg();
      if (vc.wheelEnabled === false) return;
      e.preventDefault();
      e.stopPropagation();
      const step = Math.max(1, Math.min(15, Number(vc.wheelStep) || 5));
      const cur = latestSnap?.muted ? 0 : Math.round(latestSnap?.volume ?? 100);
      const next = Math.max(0, Math.min(100, cur + (e.deltaY < 0 ? step : -step)));
      dispatchAction('volume', next / 100, { source: 'deck-inline' });
    }, { passive: false });
    deck.querySelector('#rt-deck-mini-btn').addEventListener('click', () => window.retuneApp?.toggleMiniPlayer?.());

    deck.querySelector('#rt-deck-lyrics-btn').addEventListener('click', () => togglePanel(cfg.panelOpen && cfg.panelTab === 'lyrics' ? false : true, 'lyrics'));
    deck.querySelector('#rt-deck-queue-btn').addEventListener('click', () => togglePanel(cfg.panelOpen && cfg.panelTab === 'queue' ? false : true, 'queue'));
    deck.querySelector('#rt-deck-devices-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleDevicesPopover(e.currentTarget);
    });
    deck.querySelector('#rt-deck-panel-btn').addEventListener('click', () => togglePanel());
    deck.querySelector('#rt-deck-more-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMoreMenu(e.currentTarget);
    });

    deck.querySelector('#rt-deck-add-pl').addEventListener('click', async () => {
      const obs = latestSnap || readNormalizedState();
      if (!obs.hasTrack) return;
      const res = await window.retuneApp?.addTrackToRetunePlaylist?.({
        title: obs.title,
        artist: obs.artist,
        album: obs.album,
        artworkUrl: obs.artworkUrl,
        durationMs: Math.round((obs.durationSec || 0) * 1000),
        providerId: cfg.adapterId || 'youtube-music',
        sourceUrl: location.href,
        variant: 'original'
      });
      const btn = deck.querySelector('#rt-deck-add-pl');
      if (btn) {
        btn.textContent = res?.ok ? 'Saved ✓' : 'Local Only';
        setTimeout(() => { btn.textContent = '+ Playlist'; }, 1600);
      }
    });

    const seekEl = deck.querySelector('#rt-deck-seek');
    const seekPreview = deck.querySelector('#rt-deck-seek-preview');
    const timelineEl = deck.querySelector('.rt-deck-timeline');
    seekEl.addEventListener('pointerdown', () => { isSeeking = true; });
    seekEl.addEventListener('pointerup', () => { isSeeking = false; dispatchAction('seek', seekEl.value); });
    seekEl.addEventListener('change', () => { isSeeking = false; dispatchAction('seek', seekEl.value); });
    seekEl.addEventListener('pointermove', (e) => {
      if (!seekPreview || !timelineEl) return;
      const dur = Number(seekEl.max) || 0;
      if (dur <= 1) return;
      const sr = seekEl.getBoundingClientRect();
      const tr = timelineEl.getBoundingClientRect();
      if (sr.width <= 0) return;
      const frac = Math.max(0, Math.min(1, (e.clientX - sr.left) / sr.width));
      seekPreview.textContent = formatSec(frac * dur);
      seekPreview.style.setProperty('--rt-seek-hover-x', `${Math.round(e.clientX - tr.left)}px`);
      seekPreview.classList.remove('hidden');
    });
    seekEl.addEventListener('pointerleave', () => { seekPreview?.classList.add('hidden'); });

    bindReactiveSurface(deck);
    bindMagneticControl(deck.querySelector('#rt-deck-play'));
    bindMagneticControl(deck.querySelector('#rt-vol-trigger'));
    bindMagneticControl(deck.querySelector('#rt-deck-devices-btn'));

    const volEl = deck.querySelector('#rt-deck-vol');
    volEl.addEventListener('input', () => {
      const v = Math.max(0, Math.min(100, Number(volEl.value) || 0));
      volEl.style.setProperty('--rt-vol-pct', `${v}%`);
      dispatchAction('volume', v / 100, { source: 'deck-inline' });
    });

    return deck;
  }

  function ensureFloatingArtPillDom(obs) {
    const cv = getCanvasCfg();
    const shouldShow = isCanvasActive() && cv.artworkMode === 'floating-pill' && Boolean(obs?.hasTrack);
    let pill = document.getElementById(FLOATING_ART_ID);
    if (!shouldShow) {
      pill?.remove();
      return null;
    }
    if (!document.body) return null;
    if (!pill) {
      pill = document.createElement('div');
      pill.id = FLOATING_ART_ID;
      pill.className = 'rt-floating-art-pill';
      pill.setAttribute('data-retune-region', 'floating-corner-pill');
      window.__retuneSetHtml?.(pill, `
        <button type="button" class="rt-floating-art-main" title="Open Now Playing Panel" aria-label="Open Now Playing Panel">
          <img class="rt-floating-art-img" alt="" />
          <div class="rt-floating-art-info">
            <span class="rt-floating-art-title"></span>
            <span class="rt-floating-art-sub"></span>
          </div>
        </button>
        <div class="rt-floating-art-actions">
          <button type="button" class="rt-floating-art-act-btn rt-floating-play-btn" title="Play / Pause" aria-label="Play / Pause">▶</button>
          <button type="button" class="rt-floating-art-act-btn rt-floating-np-btn" title="Open Retune Now Playing" aria-label="Open Retune Now Playing">⤢</button>
          <button type="button" class="rt-floating-art-act-btn rt-floating-int-btn" title="Switch to Integrated Artwork" aria-label="Switch to Integrated Artwork">×</button>
        </div>
      `);
      pill.querySelector('.rt-floating-art-main')?.addEventListener('click', () => togglePanel(true, 'now'));
      pill.querySelector('.rt-floating-play-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        dispatchPlayback('playPause');
      });
      pill.querySelector('.rt-floating-np-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleStage(true);
      });
      pill.querySelector('.rt-floating-int-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        persistCanvasPatch({ artworkMode: 'integrated' });
        applyRootAttributes();
        syncPlaybackToDom();
      });
      document.body.appendChild(pill);
    }
    const imgEl = pill.querySelector('.rt-floating-art-img');
    const titleEl = pill.querySelector('.rt-floating-art-title');
    const subEl = pill.querySelector('.rt-floating-art-sub');
    const playEl = pill.querySelector('.rt-floating-play-btn');
    if (imgEl && obs.artworkUrl && imgEl.src !== obs.artworkUrl) imgEl.src = obs.artworkUrl;
    if (imgEl) imgEl.style.display = obs.artworkUrl ? 'block' : 'none';
    if (titleEl) titleEl.textContent = obs.title || 'Now Playing';
    if (subEl) subEl.textContent = obs.artist || 'YouTube Music';
    if (playEl) playEl.textContent = obs.playing ? '❚❚' : '▶';
    return pill;
  }

  function ensurePanelDom() {
    if (!isSovereignEligible()) {
      document.getElementById(PANEL_ID)?.remove();
      return null;
    }
    let panel = document.getElementById(PANEL_ID);
    if (panel) return panel;
    if (!document.body) return null;

    panel = document.createElement('aside');
    panel.id = PANEL_ID;
    panel.className = cfg.panelOpen ? '' : 'hidden';
    panel.setAttribute('data-retune-region', 'sovereign-panel');
    panel.setAttribute('aria-label', 'Retune Persistent Now Playing Panel');
    window.__retuneSetHtml?.(panel, `
      <div class="rt-panel-resizer" id="rt-panel-resizer" title="Drag to resize panel"></div>
      <div class="rt-panel-header">
        <div class="rt-panel-tabs" role="tablist">
          <button type="button" class="rt-panel-tab is-active" data-rt-tab="now">Now Playing</button>
          <button type="button" class="rt-panel-tab" data-rt-tab="lyrics">Lyrics</button>
          <button type="button" class="rt-panel-tab" data-rt-tab="queue">Queue</button>
        </div>
        <div style="display:flex;gap:4px;align-items:center;">
          <button type="button" class="rt-deck-icon-btn" id="rt-panel-dock-cycle" title="Switch Dock (Right / Left / Floating)">⇄</button>
          <button type="button" class="rt-deck-icon-btn" id="rt-panel-close" title="Close Panel">✕</button>
        </div>
      </div>
      <div class="rt-panel-body" id="rt-panel-body"></div>
    `);
    document.body.appendChild(panel);

    panel.querySelectorAll('.rt-panel-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        cfg.panelTab = btn.dataset.rtTab || 'now';
        renderFromSnapshot(latestSnap || readNormalizedState());
      });
    });
    panel.querySelector('#rt-panel-close').addEventListener('click', () => togglePanel(false));
    panel.querySelector('#rt-panel-dock-cycle').addEventListener('click', () => {
      const order = ['right', 'left', 'floating'];
      cfg.panelDock = order[(order.indexOf(cfg.panelDock) + 1) % order.length];
      applyRootPresentationAttributes();
      window.retuneApp?.savePresentationPrefs?.({ panelDock: cfg.panelDock });
    });

    const resizer = panel.querySelector('#rt-panel-resizer');
    resizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = Number(cfg.panelWidth) || 344;
      const isLeft = cfg.panelDock === 'left';
      const onMove = (mv) => {
        const dx = mv.clientX - startX;
        const nextW = Math.max(260, Math.min(520, isLeft ? startW + dx : startW - dx));
        cfg.panelWidth = nextW;
        document.documentElement.style.setProperty('--retune-panel-width', `${nextW}px`);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.retuneApp?.savePresentationPrefs?.({ panelWidth: cfg.panelWidth });
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    return panel;
  }

  function renderPanelBody(panel, obs) {
    const body = panel.querySelector('#rt-panel-body');
    if (!body) return;

    panel.querySelectorAll('.rt-panel-tab').forEach((t) => {
      t.classList.toggle('is-active', t.dataset.rtTab === cfg.panelTab);
    });

    if (cfg.panelTab === 'now') {
      const artHtml = obs.artworkUrl
        ? `<img src="${obs.artworkUrl}" alt="" />`
        : `<div class="rt-deck-art-fallback" style="font-size:44px;background:rgba(255,255,255,0.03);">${(obs.title || 'R').slice(0, 1).toUpperCase()}</div>`;
      const audStatus = obs.audioDiag?.presetId || 'clean';
      const fidStatus = obs.audioDiag?.fidelityMode && obs.audioDiag.fidelityMode !== 'disabled'
        ? obs.audioDiag.fidelityMode
        : 'inactive';
      const curHash = `now|${obs.title}|${obs.artist}|${obs.album}|${obs.artworkUrl}|${audStatus}|${fidStatus}|${obs.repeatMode}|${obs.shuffle ? 1 : 0}`;
      if (body.dataset.tab === 'now' && body.dataset.sig === curHash) return;
      body.dataset.tab = 'now';
      body.dataset.sig = curHash;

      body.replaceChildren();
      const art = document.createElement('div');
      art.className = 'rt-panel-now-art';
      window.__retuneSetHtml?.(art, artHtml);

      const tEl = document.createElement('div');
      tEl.className = 'rt-panel-now-title';
      tEl.textContent = obs.title;

      const sEl = document.createElement('div');
      sEl.className = 'rt-panel-now-sub';
      sEl.textContent = obs.album ? `${obs.artist} · ${obs.album}` : obs.artist;

      const act = document.createElement('div');
      act.className = 'rt-panel-actions';
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'rt-deck-pill-btn';
      saveBtn.textContent = '+ Save to Retune Playlist';
      saveBtn.addEventListener('click', () => document.getElementById('rt-deck-add-pl')?.click());
      const miniBtn = document.createElement('button');
      miniBtn.type = 'button';
      miniBtn.className = 'rt-deck-pill-btn';
      miniBtn.textContent = 'Open Mini Player';
      miniBtn.addEventListener('click', () => window.retuneApp?.toggleMiniPlayer?.());
      const fsLyrBtn = document.createElement('button');
      fsLyrBtn.type = 'button';
      fsLyrBtn.className = 'rt-deck-pill-btn';
      fsLyrBtn.textContent = 'Fullscreen Lyrics';
      fsLyrBtn.addEventListener('click', () => window.__retuneYtmServices?.openLyricsOverlay?.());
      const lfmBtn = document.createElement('button');
      lfmBtn.type = 'button';
      lfmBtn.className = 'rt-deck-pill-btn';
      lfmBtn.textContent = 'Last.fm';
      lfmBtn.addEventListener('click', () => window.__retuneYtmServices?.openLastfmModal?.());
      const dcBtn = document.createElement('button');
      dcBtn.type = 'button';
      dcBtn.className = 'rt-deck-pill-btn';
      dcBtn.textContent = 'Dreamcod';
      dcBtn.addEventListener('click', () => window.__retuneYtmServices?.openDreamcodModal?.());

      act.append(saveBtn, miniBtn, fsLyrBtn, lfmBtn, dcBtn);

      const diag = document.createElement('div');
      diag.className = 'rt-panel-diag';
      diag.textContent = `Audio: ${audStatus} · Fidelity: ${fidStatus} · Repeat: ${obs.repeatLabel || 'Off'} · Queue: ${obs.queueItems?.length || 0}`;

      body.append(art, tEl, sEl, act, diag);
      return;
    }

    if (cfg.panelTab === 'lyrics') {
      const lyr = obs.lyrics || {};
      const lines = Array.isArray(lyr.lines) ? lyr.lines : [];
      const curIdx = lyr.mode === 'synced' ? lines.findLastIndex((l) => l.time <= (obs.currentTimeSec || 0) + 0.15) : -1;
      const wordCnt = lines.reduce((a, l) => a + (l.words?.length || 0), 0);
      const sylSig = `${lyr.syllable?.status || ''}|${lyr.syllable?.coveragePct || 0}|${lyr.syllable?.livingStyle || ''}|${lyr.sourceLabel || ''}|${lyr.syncType || ''}|${Boolean(lyr.externalWordSync)}`;
      const sig = `lyr|${lyr.mode}|${lines.length}|${wordCnt}|${curIdx}|${wordCnt > 0 ? Math.floor((obs.currentTimeSec || 0) * 4) : 0}|${sylSig}|${lyr.statusMessage || ''}|${lyr.isManualSearchLoading}`;
      if (sig === lastLyricsSig && body.dataset.tab === 'lyrics') return;
      lastLyricsSig = sig;
      body.dataset.tab = 'lyrics';
      renderUnifiedLyricsView(body, obs, {
        lineClass: 'rt-panel-lyric-line',
        includeSearchFallback: true,
        autoCenterActive: false
      });
      return;
    }

    if (cfg.panelTab === 'queue') {
      const qItems = Array.isArray(obs.queueItems) ? obs.queueItems : [];
      const qSig = `${obs.queueStatus || 'unavailable'}|${obs.queueHash || qItems.length}`;
      if (qSig === lastQueueSig && body.dataset.tab === 'queue') return;
      lastQueueSig = qSig;
      body.dataset.tab = 'queue';
      renderUnifiedQueueView(body, obs, {
        emptyFallback: 'No observable queue items in this route yet. Start playback or open Up Next to sync.'
      });
    }
  }

  function matchParticipantsForTimestampSec(timeSec) {
    if (window.__retuneResonanceParticipantAccents === false) return [];
    const map = window.__retuneActiveAudioMap;
    const entries = Array.isArray(map?.annotations) ? map.annotations : (Array.isArray(map?.segments) ? map.segments : []);
    if (!map || entries.length === 0 || !Number.isFinite(Number(timeSec))) return [];
    const tMs = Number(timeSec) * 1000 - (Number(map.recording?.offsetMs) || 0);
    const pLookup = new Map((Array.isArray(map.participants) ? map.participants : []).map((p) => [p.id, p]));
    const matched = [];
    for (const seg of entries) {
      if (tMs >= Number(seg.startMs) && tMs <= Number(seg.endMs)) {
        const p = pLookup.get(seg.participantId);
        if (p && !matched.some((m) => m.id === p.id)) {
          matched.push({ ...p, label: p.displayName || p.label || p.id });
        }
      }
    }
    return matched;
  }

  function computeNeuralLyricsBarState(lyr) {
    const syl = lyr?.syllable || window.__retuneSyllableControl?.getState?.() || null;
    const isExternalWordSync = Boolean(lyr?.externalWordSync || syl?.externalWordSync || syl?.status === 'external-word-sync');
    const missing = !isExternalWordSync && Boolean(syl && !syl.modelInstalled);
    const enabled = isExternalWordSync || Boolean(syl?.enabled && syl?.modelInstalled);
    const prov = String(lyr?.provenance || syl?.provenance || '').toLowerCase();
    let pillText = 'Line Sync Fallback';
    let pillCls = 'rt-neural-lyrics-pill';
    if (isExternalWordSync) {
      const srcLabel = prov === 'user-manual'
        ? 'Manual Word Sync'
        : prov.includes('ttml')
          ? 'TTML Word Sync'
          : prov.includes('elrc')
            ? 'Enhanced LRC'
            : prov.includes('lyricsfile')
              ? 'LRCLIB Lyricsfile'
              : 'Community Word Sync';
      pillText = `${srcLabel} · No AI`;
      pillCls += ' is-active';
    } else if (syl) {
      if (!syl.modelInstalled) {
        pillText = 'Aligner Missing (Click Setup)';
        pillCls += ' is-warn';
      } else if (!syl.enabled) {
        pillText = 'Paused · Line Sync';
      } else if (syl.status === 'active') {
        const srcTag = syl.vocalSource === 'isolated-vocals' ? 'Vocals' : syl.vocalSource === 'original-mix' ? 'Mix' : '';
        const parts = [
          syl.backend ? syl.backend.replace('onnxruntime-', '').toUpperCase() : 'CTC',
          srcTag,
          `${Math.round(syl.coveragePct || 0)}%`,
          syl.meanConfidence ? `${Number(syl.meanConfidence).toFixed(2)} conf` : '',
          syl.cacheHit ? 'Cached' : 'Live'
        ].filter(Boolean);
        pillText = parts.join(' · ');
        pillCls += ' is-active';
      } else if (syl.status === 'aligning') {
        pillText = syl.detail || 'Aligning audio window...';
        pillCls += ' is-warn';
      } else if (syl.status === 'ad-playing') {
        pillText = syl.detail || 'Waiting for ad to finish';
      } else if (syl.status === 'waiting-vocals') {
        pillText = syl.detail || 'Waiting for lyric window...';
      } else if (syl.status === 'silence') {
        pillText = syl.detail || 'Audio tap receiving silence';
        pillCls += ' is-warn';
      } else if (syl.status === 'low-confidence') {
        pillText = syl.detail || 'Line Sync Fallback (low vocal conf)';
      } else if (syl.status === 'buffering') {
        pillText = syl.detail || 'Buffering playback audio...';
      } else if (syl.status === 'checking-cache') {
        pillText = 'Checking cache...';
      } else if (syl.status === 'error') {
        pillText = syl.detail || syl.error || 'Alignment error';
        pillCls += ' is-warn';
      }
    }
    const curStyle = syl?.livingStyle || getLyricsAppearanceCfg()?.livingStyle || 'liquid-fill';
    const srcShort = lyr?.sourceLabel ? `Source: ${lyr.sourceLabel} ▾` : 'Source ▾';
    return {
      isExternalWordSync,
      missing,
      enabled,
      btnText: isExternalWordSync ? 'Word Sync: Ext' : (missing ? 'Setup Word Sync' : enabled ? 'Word Sync: On' : 'Word Sync: Off'),
      btnCls: `rt-neural-lyrics-btn${enabled ? '' : ' is-off'}`,
      srcText: srcShort.length > 26 ? 'Source ▾' : srcShort,
      pillText,
      pillCls,
      curStyle
    };
  }

  function updateNeuralLyricsBar(bar, lyr) {
    if (!bar) return;
    const st = computeNeuralLyricsBarState(lyr);
    const btn = bar.querySelector('.rt-neural-lyrics-btn');
    if (btn) {
      if (btn.className !== st.btnCls) btn.className = st.btnCls;
      if (btn.textContent !== st.btnText) btn.textContent = st.btnText;
      btn.style.display = st.isExternalWordSync ? 'none' : '';
    }
    const srcBtn = bar.querySelector('.rt-lyrics-source-btn');
    if (srcBtn && srcBtn.textContent !== st.srcText) srcBtn.textContent = st.srcText;
    const pill = bar.querySelector('.rt-neural-lyrics-pill');
    if (pill) {
      if (pill.className !== st.pillCls) pill.className = st.pillCls;
      if (pill.textContent !== st.pillText) pill.textContent = st.pillText;
    }
    const sel = bar.querySelector('.rt-neural-lyrics-select');
    if (sel && sel.value !== st.curStyle) sel.value = st.curStyle;
  }

  function buildNeuralLyricsBar(lyr) {
    const bar = document.createElement('div');
    bar.className = 'rt-neural-lyrics-bar';
    const ctrl = window.__retuneSyllableControl;
    const st = computeNeuralLyricsBarState(lyr);

    const srcBtn = document.createElement('button');
    srcBtn.type = 'button';
    srcBtn.className = 'rt-lyrics-source-btn';
    srcBtn.textContent = st.srcText;
    srcBtn.title = 'Search LRCLIB, compare versions, paste/import, or switch lyrics source';
    srcBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.__retuneLyricsSourceBridge?.openSelector?.(srcBtn);
    });

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = st.btnCls;
    btn.textContent = st.btnText;
    btn.style.display = st.isExternalWordSync ? 'none' : '';
    btn.addEventListener('click', () => {
      const sylNow = window.__retuneSyllableControl?.getState?.();
      if (sylNow && !sylNow.modelInstalled) ctrl?.openSetup?.();
      else ctrl?.toggle?.();
    });

    const pill = document.createElement('span');
    pill.className = st.pillCls;
    pill.textContent = st.pillText;

    const styleSel = document.createElement('select');
    styleSel.className = 'rt-neural-lyrics-select';
    styleSel.setAttribute('aria-label', 'Living Lyrics style');
    [
      ['liquid-fill', 'Liquid Fill'],
      ['kinetic-typography', 'Kinetic'],
      ['vocal-bloom', 'Vocal Bloom'],
      ['spectral-ink', 'Spectral Ink'],
      ['phonetic-flow', 'Phonetic Flow'],
      ['polyphonic-duet', 'Duet']
    ].forEach(([val, lbl]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      opt.selected = val === st.curStyle;
      styleSel.appendChild(opt);
    });
    styleSel.addEventListener('change', () => {
      ctrl?.setLivingStyle?.(styleSel.value);
      if (bodyLivingHostRef?.__livingLyricsCtrl) {
        bodyLivingHostRef.__livingLyricsCtrl.setStyle(styleSel.value);
      }
    });

    const offCtrl = window.__retuneLyricsOffset?.createOffsetControl?.({ compact: false });
    if (offCtrl) bar.append(srcBtn, btn, pill, offCtrl, styleSel);
    else bar.append(srcBtn, btn, pill, styleSel);
    if (!window.__rtPresOffsetBound) {
      window.__rtPresOffsetBound = true;
      window.addEventListener('retune-lyrics-offset-changed', () => {
        const ms = window.__retuneMediaClock?.nowAudibleMs?.() ?? 0;
        if (bodyLivingHostRef?.__livingLyricsCtrl) {
          bodyLivingHostRef.__livingLyricsCtrl.updateAtTime(ms, { autoScroll: false });
        }
        stageLastLyricsSig = '';
        const stEl = document.getElementById(STAGE_ID);
        if (stEl && !stEl.classList.contains('hidden') && latestSnap) renderStage(latestSnap);
      });
    }
    return bar;
  }

  let bodyLivingHostRef = null;

  function renderUnifiedLyricsView(body, obs, opts = {}) {
    if (!body) return;
    const lyr = obs.lyrics || {};
    const lines = Array.isArray(lyr.lines) ? lyr.lines : [];
    const audibleMs = window.__retuneMediaClock?.nowAudibleMs?.() ?? (Number(obs.audibleTimeMs) || (obs.currentTimeSec || 0) * 1000);
    const activeMapLanes = window.__retuneActiveAudioMap?.lyricTiming?.lanes;
    const hasWordLevel = (Array.isArray(activeMapLanes) && activeMapLanes.some((ln) => ln.lines?.some((l) => l.words?.length > 0)))
      || lines.some((l) => Array.isArray(l.words) && l.words.length > 0 && !l.fallbackToLine);
    const syl = lyr.syllable || window.__retuneSyllableControl?.getState?.() || null;
    const livingStyle = syl?.livingStyle || getLyricsAppearanceCfg()?.livingStyle || 'liquid-fill';

    if (hasWordLevel && window.__retuneLivingLyrics?.LivingLyricsController) {
      // Key DOM rebuild strictly on track/line-text/style — NOT on coveragePct or status!
      const wordSig = `${lines.length}|${lines.reduce((a, l) => a + (l.words?.length || 0), 0)}|${lines[0]?.text || ''}|${livingStyle}`;
      const inputData = Array.isArray(activeMapLanes) && activeMapLanes.length > 0
        ? { lanes: activeMapLanes }
        : lines.map((l, i) => ({
            id: l.id || `l-${i}`,
            startMs: Math.round((Number(l.time) || 0) * 1000),
            endMs: Number(lines[i + 1]?.time) > Number(l.time) ? Math.round(Number(lines[i + 1].time) * 1000) : Math.round((Number(l.time) || 0) * 1000 + 4000),
            text: l.text || '',
            timingState: l.timingState || (l.predicted ? 'predicted' : (l.verifiedByHuman ? 'manual' : (l.fallbackToLine ? 'line-fallback' : 'verified'))),
            predicted: Boolean(l.predicted),
            verifiedByHuman: Boolean(l.verifiedByHuman),
            fallbackToLine: Boolean(l.fallbackToLine) || !Array.isArray(l.words) || l.words.length === 0,
            words: (l.words || []).map((w, wi) => {
              const wsMs = Math.round((Number(w.time) || Number(l.time) || 0) * 1000);
              const weMs = Number(w.endTime) > Number(w.time)
                ? Math.round(Number(w.endTime) * 1000)
                : Math.round((Number(l.words[wi + 1]?.time) || (Number(w.time) || 0) + 0.35) * 1000);
              return {
                wordId: w.wordId || `${l.id || `l-${i}`}:w${wi}`,
                text: w.text,
                startMs: wsMs,
                endMs: Math.max(wsMs + 20, weMs),
                predicted: Boolean(w.predicted),
                timingState: w.timingState || l.timingState || (w.predicted ? 'predicted' : 'verified'),
                syllables: w.syllables || []
              };
            })
          }));
      let listHost = body.querySelector('.rt-living-host');
      if (body.__livingLyricsCtrl && body.dataset.livingWordSig === wordSig && listHost) {
        body.__livingLyricsCtrl.updateLineTimingsInPlace(inputData);
        body.__livingLyricsCtrl.updateAtTime(audibleMs, { autoScroll: Boolean(opts.autoCenterActive) });
        body.__livingLyricsCtrl.startClockLoop?.(() => window.__retuneMediaClock?.nowAudibleMs?.() ?? 0, {
          autoScroll: Boolean(opts.autoCenterActive),
          isPlaying: () => (window.__retuneMediaClock?.status || 'playing') === 'playing',
          getMedia: () => document.querySelector('#movie_player video, ytmusic-player video, video, audio')
        });
        const oldBar = body.querySelector('.rt-neural-lyrics-bar');
        if (oldBar) updateNeuralLyricsBar(oldBar, lyr);
        return;
      }
      if (body.__livingLyricsCtrl) {
        if (body.__livingLyricsCtrl.dispose) body.__livingLyricsCtrl.dispose();
        else if (body.__livingLyricsCtrl.stopClockLoop) body.__livingLyricsCtrl.stopClockLoop();
        body.__livingLyricsCtrl = null;
      }
      if (bodyLivingHostRef === body) bodyLivingHostRef = null;
      body.replaceChildren();
      body.appendChild(buildNeuralLyricsBar(lyr));
      listHost = document.createElement('div');
      listHost.className = 'rt-living-host';
      body.appendChild(listHost);
      const ctrl = new window.__retuneLivingLyrics.LivingLyricsController(listHost, {
        style: livingStyle,
        onSeekMs: (seekMs) => {
          const clk = window.__retuneMediaClock;
          const targetMs = clk?.computeSeekTargetMs ? clk.computeSeekTargetMs(seekMs) : Math.max(0, Number(seekMs) || 0);
          clk?.seekReset?.(targetMs, { exactAudibleTarget: true });
          dispatchAction('seek', targetMs / 1000);
        }
      });
      ctrl.setLines(inputData);
      ctrl.updateAtTime(audibleMs, { autoScroll: Boolean(opts.autoCenterActive) });
      ctrl.startClockLoop?.(() => window.__retuneMediaClock?.nowAudibleMs?.() ?? 0, {
        autoScroll: Boolean(opts.autoCenterActive),
        isPlaying: () => (window.__retuneMediaClock?.status || 'playing') === 'playing',
        getMedia: () => document.querySelector('#movie_player video, ytmusic-player video, video, audio')
      });
      body.__livingLyricsCtrl = ctrl;
      bodyLivingHostRef = body;
      body.dataset.livingWordSig = wordSig;
      return;
    }

    if (body.__livingLyricsCtrl) {
      if (body.__livingLyricsCtrl.dispose) body.__livingLyricsCtrl.dispose();
      else if (body.__livingLyricsCtrl.stopClockLoop) body.__livingLyricsCtrl.stopClockLoop();
      body.__livingLyricsCtrl = null;
    }
    if (bodyLivingHostRef === body) bodyLivingHostRef = null;

    body.replaceChildren();
    body.dataset.livingWordSig = '';
    if (lines.length > 0 || window.__retuneSyllableControl) {
      body.appendChild(buildNeuralLyricsBar(lyr));
    }
    const curIdx = lyr.mode === 'synced' ? lines.findLastIndex((l) => l.time <= (audibleMs / 1000) + 0.15) : -1;
    const lineClass = opts.lineClass || 'rt-panel-lyric-line';

    if (lines.length > 0) {
      lines.forEach((line, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `${lineClass}${idx === curIdx ? ' is-active' : ''}`;
        const participants = matchParticipantsForTimestampSec(line.time);
        if (participants.length > 0) {
          btn.classList.add('rt-lyric-has-participant');
          btn.style.setProperty('--rt-lyric-participant-color', participants[0].color || '#d8b66a');
          btn.title = `${participants.map((p) => p.label).join(' + ')} (Approximate interval match)`;
          const textSpan = document.createElement('span');
          textSpan.textContent = line.text || '♪';
          btn.appendChild(textSpan);
          participants.slice(0, 2).forEach((p) => {
            const chip = document.createElement('span');
            chip.className = 'rt-lyric-participant-chip';
            chip.style.setProperty('--rt-lyric-participant-color', p.color || '#d8b66a');
            chip.title = 'Approximate interval match';
            chip.textContent = p.label;
            btn.appendChild(chip);
          });
        } else {
          btn.textContent = line.text || '♪';
        }
        btn.addEventListener('click', () => dispatchAction('seek', line.time));
        body.appendChild(btn);
      });
      if (opts.autoCenterActive) {
        body.querySelector(`.${lineClass}.is-active`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      return;
    }
    if (lyr.plainText) {
      const pre = document.createElement('div');
      pre.style.cssText = 'white-space:pre-wrap;line-height:1.65;font-size:14px;color:#d9e2f2;';
      pre.textContent = lyr.plainText;
      body.appendChild(pre);
      return;
    }

    const box = document.createElement('div');
    box.className = 'rt-panel-diag';
    box.textContent = lyr.statusMessage || (opts.includeSearchFallback
      ? 'Search LRCLIB manually for any track:'
      : 'Start a track to view synchronized lyrics or search manually below:');
    body.appendChild(box);
    if (opts.includeSearchFallback) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:6px;margin-top:8px;';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.placeholder = 'Track & artist...';
      inp.value = lyr.query || `${obs.title !== 'Ready to Play' ? obs.title : ''} ${obs.artist !== 'YouTube Music' ? obs.artist : ''}`.trim();
      inp.style.cssText = 'flex:1;padding:6px 8px;border-radius:7px;border:1px solid rgba(255,255,255,0.14);background:#070a12;color:#fff;font-size:12px;';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rt-deck-pill-btn';
      btn.textContent = lyr.isManualSearchLoading ? '...' : 'Search';
      btn.disabled = Boolean(lyr.isManualSearchLoading);
      btn.addEventListener('click', () => window.__retuneLrclibEngine?.searchManual?.(inp.value));
      row.append(inp, btn);
      body.appendChild(row);
      (lyr.results || []).slice(0, 8).forEach((item) => {
        const rBtn = document.createElement('button');
        rBtn.type = 'button';
        rBtn.className = 'rt-lyrics-cand-row';
        rBtn.textContent = `${item.trackName || item.name} · ${item.artistName || ''}`;
        rBtn.addEventListener('click', () => window.__retuneLrclibEngine?.bindResult?.(item));
        body.appendChild(rBtn);
      });
    }
  }

  function renderUnifiedQueueView(body, obs, opts = {}) {
    if (!body) return;
    body.replaceChildren();
    const qItems = Array.isArray(obs.queueItems) ? obs.queueItems : [];
    if (qItems.length === 0) {
      const msg = document.createElement('div');
      msg.className = 'rt-panel-diag';
      msg.textContent = obs.queueStatus === 'loading'
        ? 'Syncing provider queue...'
        : obs.queueStatus === 'empty'
          ? 'Provider queue is empty.'
          : (opts.emptyFallback || 'No observable queue items in this route yet.');
      body.appendChild(msg);
      return;
    }
    qItems.forEach((q, idx) => {
      const isCur = Boolean(q.selected || q.playing);
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `rt-panel-queue-row${isCur ? ' is-current' : ''}`;
      row.setAttribute('aria-current', isCur ? 'true' : 'false');

      const idxEl = document.createElement('span');
      idxEl.className = 'rt-q-idx';
      idxEl.textContent = isCur ? '▶' : String(idx + 1);

      const artWrap = document.createElement('span');
      artWrap.className = 'rt-q-thumb';
      if (q.artworkUrl) {
        const img = document.createElement('img');
        img.src = q.artworkUrl;
        img.alt = '';
        img.loading = 'lazy';
        artWrap.appendChild(img);
      } else {
        artWrap.textContent = (q.title || 'R').slice(0, 1).toUpperCase();
      }

      const txtCol = document.createElement('span');
      txtCol.className = 'rt-q-meta';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'rt-q-title';
      titleSpan.textContent = q.title;
      const artistSpan = document.createElement('span');
      artistSpan.className = 'rt-q-artist';
      artistSpan.textContent = q.artist || 'YouTube Music';
      txtCol.append(titleSpan, artistSpan);

      const dur = document.createElement('span');
      dur.className = 'rt-deck-clock';
      dur.textContent = q.duration || '';

      row.append(idxEl, artWrap, txtCol, dur);
      row.addEventListener('click', () => dispatchAction('queueSelect', q.index));
      body.appendChild(row);
    });
  }

  function stopStageVisLoop() {
    if (stageVisRaf !== null) {
      cancelAnimationFrame(stageVisRaf);
      stageVisRaf = null;
    }
    if (stageVisResizeObs) {
      try { stageVisResizeObs.disconnect(); } catch {}
      stageVisResizeObs = null;
    }
    if (typeof stageVisWakeCleanup === 'function') {
      try { stageVisWakeCleanup(); } catch {}
      stageVisWakeCleanup = null;
    }
    stageVisFreqBuf = null;
    try {
      window.__retuneAudioEngine?.releaseVisualizerContextIfIdle?.();
    } catch {}
  }

  function _stageVisMinIntervalMs() {
    const b = window.__retuneAudioEngine?.getResourceBudget?.() || 'balanced';
    return b === 'gaming' ? 41 : b === 'full' ? 16 : 22;
  }

  function startStageVisLoop(canvas) {
    if (!canvas || stageVisRaf !== null || document.hidden) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Cache dimensions via ResizeObserver, accent color, and media ref (eliminates 240 Hz forced sync layout/style).
    let cachedW = 0;
    let cachedH = 0;
    let cachedDpr = Math.min(2, window.devicePixelRatio || 1);
    const updateSize = (cr) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rw = cr?.width ?? canvas.clientWidth ?? 320;
      const rh = cr?.height ?? canvas.clientHeight ?? 96;
      cachedDpr = dpr;
      cachedW = Math.max(160, Math.round(rw * dpr));
      cachedH = Math.max(48, Math.round(rh * dpr));
    };
    updateSize();
    if (typeof ResizeObserver === 'function') {
      stageVisResizeObs = new ResizeObserver((entries) => {
        if (entries[0]?.contentRect) updateSize(entries[0].contentRect);
      });
      stageVisResizeObs.observe(canvas);
    }

    let cachedAccent = getComputedStyle(document.documentElement).getPropertyValue('--rt-pres-accent').trim() || '#d8b66a';
    let lastAccentTs = performance.now();
    let cachedMedia = null;
    let lastDrawTs = 0;

    const onVisOrPlay = () => {
      if (document.hidden) {
        if (stageVisRaf !== null) { cancelAnimationFrame(stageVisRaf); stageVisRaf = null; }
        return;
      }
      if (stageVisRaf === null && canvas.isConnected && isCanvasActive() && getStageCfg().open && getStageCfg().modules.visualizer) {
        stageVisRaf = requestAnimationFrame(draw);
      }
    };
    document.addEventListener('visibilitychange', onVisOrPlay, { passive: true });
    stageVisWakeCleanup = () => document.removeEventListener('visibilitychange', onVisOrPlay);

    const draw = (ts) => {
      stageVisRaf = null;
      const stageCfg = getStageCfg();
      if (!isCanvasActive() || !stageCfg.open || !stageCfg.modules.visualizer || document.hidden || !canvas.isConnected) {
        stopStageVisLoop();
        return;
      }
      if (!cachedMedia || !cachedMedia.isConnected) {
        cachedMedia = document.querySelector('ytmusic-player video, #movie_player video, video, audio');
        if (cachedMedia?.addEventListener) {
          cachedMedia.addEventListener('play', onVisOrPlay, { passive: true });
        }
      }
      const media = cachedMedia;
      const isPlaying = Boolean(media && !media.paused && !media.ended);
      const nowTs = typeof ts === 'number' ? ts : performance.now();
      const minDelta = _stageVisMinIntervalMs();
      if (lastDrawTs > 0 && (nowTs - lastDrawTs) < minDelta) {
        stageVisRaf = requestAnimationFrame(draw);
        return;
      }
      lastDrawTs = nowTs;

      const dpr = cachedDpr;
      const w = cachedW;
      const h = cachedH;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.clearRect(0, 0, w, h);

      let analyser = null;
      if (isPlaying) {
        try { analyser = window.__retuneAudioEngine?.ensureAnalyserForMedia?.(media) || null; } catch {}
      }
      if (analyser && analyser.frequencyBinCount) {
        if (!stageVisFreqBuf || stageVisFreqBuf.length !== analyser.frequencyBinCount) {
          stageVisFreqBuf = new Uint8Array(analyser.frequencyBinCount);
        }
        analyser.getByteFrequencyData(stageVisFreqBuf);
      }

      if (nowTs - lastAccentTs > 2000) {
        lastAccentTs = nowTs;
        cachedAccent = getComputedStyle(document.documentElement).getPropertyValue('--rt-pres-accent').trim() || '#d8b66a';
      }
      const accent = cachedAccent;
      const visStyle = ['bars', 'radial', 'oscilloscope', 'waveform', 'spectral-ribbons', 'resonance-rings'].includes(stageCfg.visualizerStyle) ? stageCfg.visualizerStyle : 'bars';
      const now = nowTs * 0.003;

      if (visStyle === 'spectral-ribbons') {
        const layers = [
          { color: accent, width: 3.2, alpha: 0.9, phase: 0, ampScale: 0.44, binsOffset: 0 },
          { color: '#c8c8ce', width: 2.2, alpha: 0.65, phase: 1.6, ampScale: 0.34, binsOffset: 6 },
          { color: '#a78bfa', width: 1.8, alpha: 0.5, phase: 3.1, ampScale: 0.28, binsOffset: 14 }
        ];
        const pts = 36;
        for (const layer of layers) {
          ctx.strokeStyle = layer.color;
          ctx.lineWidth = Math.max(1.5, dpr * layer.width * 0.65);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.globalAlpha = layer.alpha;
          ctx.beginPath();
          let prevX = 0;
          let prevY = h * 0.5;
          for (let i = 0; i < pts; i++) {
            let energy = 0.08;
            if (stageVisFreqBuf && isPlaying) {
              const idx = Math.min(stageVisFreqBuf.length - 1, Math.floor(((i + layer.binsOffset) / pts) * (stageVisFreqBuf.length * 0.55)));
              energy = Math.max(0.08, stageVisFreqBuf[idx] / 255);
            } else if (isPlaying) {
              energy = 0.2 + 0.28 * Math.abs(Math.sin(now * 1.15 + i * 0.34 + layer.phase));
            }
            const x = (i / (pts - 1)) * w;
            const wave = Math.sin(i * 0.42 + now * 1.3 + layer.phase) * energy * h * layer.ampScale;
            const y = h * 0.5 + wave;
            if (i === 0) {
              ctx.moveTo(x, y);
            } else {
              const mx = (prevX + x) * 0.5;
              const my = (prevY + y) * 0.5;
              ctx.quadraticCurveTo(prevX, prevY, mx, my);
            }
            prevX = x;
            prevY = y;
          }
          ctx.lineTo(w, prevY);
          ctx.stroke();
        }
      } else if (visStyle === 'resonance-rings') {
        const cx = w * 0.5;
        const cy = h * 0.5;
        const rings = 5;
        const maxR = Math.min(w * 0.44, h * 0.46);
        for (let rIdx = 0; rIdx < rings; rIdx++) {
          let energy = 0.1;
          if (stageVisFreqBuf && isPlaying) {
            const idx = Math.min(stageVisFreqBuf.length - 1, Math.floor((rIdx / rings) * (stageVisFreqBuf.length * 0.35)));
            energy = stageVisFreqBuf[idx] / 255;
          } else if (isPlaying) {
            energy = 0.22 + 0.28 * Math.abs(Math.sin(now * 1.25 - rIdx * 0.55));
          }
          const radius = Math.max(6, (maxR * (0.24 + rIdx * 0.18)) * (0.86 + energy * 0.28));
          ctx.strokeStyle = rIdx % 2 === 0 ? accent : '#c8c8ce';
          ctx.lineWidth = Math.max(1.4, dpr * (1.8 - rIdx * 0.18));
          ctx.globalAlpha = Math.max(0.18, 0.85 - rIdx * 0.13);
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (visStyle === 'radial') {
        const cx = w * 0.5;
        const cy = h * 0.5;
        const baseR = Math.max(10, Math.min(w, h) * 0.24);
        const rays = 36;
        ctx.strokeStyle = accent;
        ctx.lineCap = 'round';
        for (let i = 0; i < rays; i++) {
          let norm = 0.14;
          if (stageVisFreqBuf && isPlaying) {
            const idx = Math.min(stageVisFreqBuf.length - 1, Math.floor((i / rays) * (stageVisFreqBuf.length * 0.6)));
            norm = Math.max(0.1, stageVisFreqBuf[idx] / 255);
          } else if (isPlaying) {
            norm = 0.18 + 0.26 * Math.abs(Math.sin(now + i * 0.4));
          }
          const ang = (i / rays) * Math.PI * 2 + now * 0.2;
          const rIn = baseR;
          const rOut = baseR + norm * Math.max(12, Math.min(w, h) * 0.26);
          ctx.globalAlpha = 0.35 + norm * 0.65;
          ctx.lineWidth = Math.max(2, dpr * 1.6);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * rIn, cy + Math.sin(ang) * rIn);
          ctx.lineTo(cx + Math.cos(ang) * rOut, cy + Math.sin(ang) * rOut);
          ctx.stroke();
        }
      } else if (visStyle === 'oscilloscope') {
        const pts = 72;
        ctx.strokeStyle = accent;
        ctx.lineWidth = Math.max(2, dpr * 1.6);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.globalAlpha = 0.92;
        ctx.beginPath();
        for (let i = 0; i < pts; i++) {
          let amp = 0;
          if (stageVisFreqBuf && isPlaying) {
            const idx = Math.min(stageVisFreqBuf.length - 1, Math.floor((i / pts) * (stageVisFreqBuf.length * 0.55)));
            const v = stageVisFreqBuf[idx] / 255;
            amp = (v - 0.22) * (i % 2 === 0 ? 1 : -1);
          } else if (isPlaying) {
            amp = Math.sin(now * 2.4 + i * 0.32) * 0.42 + Math.cos(now * 1.3 - i * 0.18) * 0.22;
          }
          const x = (i / (pts - 1)) * w;
          const y = h * 0.5 + amp * (h * 0.36);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else if (visStyle === 'waveform') {
        const cols = 52;
        const gap = Math.max(2, Math.floor(w * 0.005));
        const cw = Math.max(2, Math.floor((w - (cols - 1) * gap) / cols));
        ctx.fillStyle = accent;
        for (let i = 0; i < cols; i++) {
          let norm = 0.08;
          if (stageVisFreqBuf && isPlaying) {
            const sym = i < cols / 2 ? i : (cols - 1 - i);
            const idx = Math.min(stageVisFreqBuf.length - 1, Math.floor((sym / (cols * 0.5)) * (stageVisFreqBuf.length * 0.5)));
            norm = Math.max(0.08, stageVisFreqBuf[idx] / 255);
          } else if (isPlaying) {
            norm = 0.18 + 0.28 * Math.abs(Math.sin(now * 1.4 + i * 0.28));
          }
          const bh = Math.max(4, Math.round(norm * (h - 8)));
          const x = i * (cw + gap);
          const y = Math.round((h - bh) * 0.5);
          ctx.globalAlpha = 0.38 + norm * 0.62;
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(x, y, cw, bh, 3) : ctx.rect(x, y, cw, bh);
          ctx.fill();
        }
      } else {
        const bars = 42;
        const gap = Math.max(2, Math.floor(w * 0.006));
        const bw = Math.max(3, Math.floor((w - (bars - 1) * gap) / bars));
        for (let i = 0; i < bars; i++) {
          let norm = 0.08;
          if (stageVisFreqBuf && isPlaying) {
            const idx = Math.min(stageVisFreqBuf.length - 1, Math.floor((i / bars) * (stageVisFreqBuf.length * 0.65)));
            norm = Math.max(0.08, stageVisFreqBuf[idx] / 255);
          } else if (isPlaying) {
            norm = 0.16 + 0.24 * Math.abs(Math.sin(now + i * 0.35));
          }
          const bh = Math.max(4, Math.round(norm * (h - 6)));
          const x = i * (bw + gap);
          const y = h - bh;
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.35 + norm * 0.65;
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(x, y, bw, bh, 3) : ctx.rect(x, y, bw, bh);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      if (isPlaying) {
        stageVisRaf = requestAnimationFrame(draw);
      }
    };
    stageVisRaf = requestAnimationFrame(draw);
  }

  function releaseStageVideoMirror(stage) {
    if (stageVideoRetryTimer) {
      clearTimeout(stageVideoRetryTimer);
      stageVideoRetryTimer = null;
    }
    if (stageCanvasMirrorRaf !== null) {
      cancelAnimationFrame(stageCanvasMirrorRaf);
      stageCanvasMirrorRaf = null;
    }
    const vidOut = stage?.querySelector('#rt-stage-video');
    if (vidOut && vidOut.srcObject) {
      try { vidOut.srcObject.getTracks?.().forEach((t) => t.stop?.()); } catch {}
      vidOut.srcObject = null;
    }
    stage?.querySelector('#rt-stage-video-canvas')?.classList?.add('hidden');
    if (stageVideoBound) {
      stageVideoBound = null;
      window.__retuneMediaSession?.reportVideoTransportStatus?.({ stageActive: false, transportFailed: false, transportReason: '' });
    }
  }

  function findAuthoritativeStageSourceVideo() {
    const helper = window.__retuneMediaSession?._debugHelpers?.findAuthoritativeProviderMedia;
    if (typeof helper === 'function') {
      const m = helper(document);
      return m && m.tagName === 'VIDEO' ? m : null;
    }
    const preferred = [
      document.querySelector('#movie_player video.html5-main-video'),
      document.querySelector('#movie_player video'),
      document.querySelector('ytmusic-player video')
    ].filter((el) => el && el.id !== 'rt-stage-video' && el.id !== 'rt-scene-video');
    if (preferred.length > 0) return preferred[0];
    return Array.from(document.querySelectorAll('video')).find((v) => v.id !== 'rt-stage-video' && v.id !== 'rt-scene-video' && !v.closest('#retune-aether-scene-root')) || null;
  }

  function startStageCanvasMirror(stage, srcVid) {
    const cvs = stage?.querySelector('#rt-stage-video-canvas');
    const vidOut = stage?.querySelector('#rt-stage-video');
    if (!cvs || !srcVid) return false;
    vidOut?.classList.add('hidden');
    cvs.classList.remove('hidden');
    stageVideoBound = srcVid;
    window.__retuneMediaSession?.reportVideoTransportStatus?.({ stageActive: true, transportFailed: false, transportReason: '' });
    if (stageCanvasMirrorRaf !== null) return true;
    let lastDraw = 0;
    const drawFrame = (ts) => {
      if (!document.getElementById(STAGE_ID) || !getStageCfg().open || !getStageCfg().modules?.video || document.hidden) {
        stageCanvasMirrorRaf = null;
        return;
      }
      const minDelta = (window.__retuneAudioEngine?.getResourceBudget?.() === 'gaming') ? 50 : 32;
      if (!srcVid.paused && !srcVid.ended && ts - lastDraw >= minDelta && srcVid.videoWidth > 0 && srcVid.videoHeight > 0 && !srcVid.mediaKeys) {
        lastDraw = ts;
        const maxW = 960;
        const scale = Math.min(1, maxW / srcVid.videoWidth);
        const tw = Math.max(160, Math.round(srcVid.videoWidth * scale));
        const th = Math.max(90, Math.round(srcVid.videoHeight * scale));
        if (cvs.width !== tw || cvs.height !== th) {
          cvs.width = tw;
          cvs.height = th;
        }
        try {
          const ctx = cvs.getContext('2d', { alpha: false });
          ctx?.drawImage(srcVid, 0, 0, tw, th);
        } catch {
          stageCanvasMirrorRaf = null;
          cvs.classList.add('hidden');
          window.__retuneMediaSession?.reportVideoTransportStatus?.({
            stageActive: false,
            transportFailed: true,
            transportReason: 'Protected video surface blocked canvas mirror.'
          });
          return;
        }
      }
      stageCanvasMirrorRaf = requestAnimationFrame(drawFrame);
    };
    stageCanvasMirrorRaf = requestAnimationFrame(drawFrame);
    return true;
  }

  const OVERLAY_ROOT_ID = 'retune-overlay-root';
  const STAGE_POPOVER_ID = 'rt-stage-customize-popover';
  let stagePopoverCleanupBound = false;

  function ensureOverlayRoot() {
    if (!document.body) return null;
    let overlayRoot = document.getElementById(OVERLAY_ROOT_ID);
    if (!overlayRoot) {
      overlayRoot = document.createElement('div');
      overlayRoot.id = OVERLAY_ROOT_ID;
      overlayRoot.setAttribute('data-retune-overlay-root', 'true');
      document.body.appendChild(overlayRoot);
    }
    return overlayRoot;
  }

  function closeStageCustomizePopover(restoreFocus = false) {
    const pop = document.getElementById(STAGE_POPOVER_ID);
    const btn = document.getElementById('rt-stage-customize-btn');
    if (pop) pop.classList.add('hidden');
    if (btn) {
      btn.setAttribute('aria-expanded', 'false');
      if (restoreFocus) btn.focus?.();
    }
  }

  function positionStageCustomizePopover() {
    const btn = document.getElementById('rt-stage-customize-btn');
    const pop = document.getElementById(STAGE_POPOVER_ID);
    if (!btn || !pop || pop.classList.contains('hidden')) return;
    const br = btn.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const pr = pop.getBoundingClientRect();
    const popW = Math.min(vw - 16, Math.max(240, Math.round(pr.width || 310)));
    const popH = Math.min(vh - 24, Math.max(120, Math.round(pr.height || 220)));
    const left = Math.max(8, Math.min(vw - popW - 8, Math.round(br.right - popW)));
    const top = Math.max(8, Math.min(vh - popH - 8, Math.round(br.bottom + 8)));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function ensureStageDom() {
    const stageCfg = getStageCfg();
    if (!isCanvasActive() || !stageCfg.open) {
      const stalePop = document.getElementById(STAGE_POPOVER_ID);
      if (stalePop) stalePop.remove();
      const existing = document.getElementById(STAGE_ID);
      if (existing) {
        const lyrBody = existing.querySelector('#rt-stage-lyrics-body') || bodyLivingHostRef;
        if (lyrBody?.__livingLyricsCtrl) {
          if (lyrBody.__livingLyricsCtrl.dispose) lyrBody.__livingLyricsCtrl.dispose();
          else if (lyrBody.__livingLyricsCtrl.stopClockLoop) lyrBody.__livingLyricsCtrl.stopClockLoop();
          lyrBody.__livingLyricsCtrl = null;
        }
        bodyLivingHostRef = null;
        releaseStageVideoMirror(existing);
        existing.remove();
      }
      stopStageVisLoop();
      return null;
    }
    if (!document.body) return null;
    let stage = document.getElementById(STAGE_ID);
    if (stage) return stage;

    stage = document.createElement('section');
    stage.id = STAGE_ID;
    stage.setAttribute('data-retune-now-playing', 'true');
    stage.setAttribute('aria-label', 'Retune Now Playing');
    window.__retuneSetHtml?.(stage, `
      <header class="rt-stage-bar">
        <div class="rt-stage-bar-zone">
          <button type="button" class="rt-stage-pill" id="rt-stage-close-btn" title="Return to Browsing (Esc)">← Browse</button>
          <span class="rt-stage-status-pill" id="rt-stage-status-pill">Audio</span>
        </div>
        <div class="rt-stage-bar-zone rt-stage-bar-center" id="rt-stage-presets">
          <button type="button" class="rt-stage-pill" data-stage-preset="album">Album</button>
          <button type="button" class="rt-stage-pill" data-stage-preset="video">Video</button>
          <button type="button" class="rt-stage-pill" data-stage-preset="karaoke">Karaoke</button>
          <button type="button" class="rt-stage-pill" data-stage-preset="audio">Audio</button>
          <button type="button" class="rt-stage-pill" data-stage-preset="minimal">Minimal</button>
        </div>
        <div class="rt-stage-bar-zone">
          <button type="button" class="rt-stage-pill" id="rt-stage-resonance-btn" title="Open Resonance Neural Audio Studio">Resonance</button>
          <div class="rt-stage-popover-wrap">
            <button type="button" class="rt-stage-pill" id="rt-stage-customize-btn" aria-expanded="false" aria-controls="rt-stage-customize-popover" title="Modules & Layout Options">Customize ▾</button>
          </div>
        </div>
      </header>
      <div class="rt-stage-ad-banner hidden" id="rt-stage-ad-banner">
        <span>Sponsored / Provider Ad Playing — Official playback lifecycle active</span>
        <button type="button" class="rt-stage-pill" id="rt-stage-ad-native-btn">Open Official Player</button>
      </div>
      <div class="rt-stage-grid" id="rt-stage-grid">
        <div class="rt-stage-primary" id="rt-stage-primary">
          <div class="rt-stage-media-frame" id="rt-stage-media-frame">
            <img class="rt-stage-art-img hidden" id="rt-stage-art-img" alt="" />
            <div class="rt-stage-art-fallback hidden" id="rt-stage-art-fallback">R</div>
            <video class="rt-stage-video hidden" id="rt-stage-video" muted playsinline autoplay></video>
            <canvas class="rt-stage-video hidden" id="rt-stage-video-canvas"></canvas>
            <div class="rt-stage-video-status hidden" id="rt-stage-video-status">
              <div id="rt-stage-video-msg"></div>
              <div class="rt-stage-video-actions" style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:10px;">
                <button type="button" class="rt-stage-pill" id="rt-stage-vid-retry-btn">Retry Video</button>
                <button type="button" class="rt-stage-pill" id="rt-stage-vid-art-btn">Switch to Artwork</button>
                <button type="button" class="rt-stage-pill" id="rt-stage-vid-native-btn">Open Native Player</button>
              </div>
            </div>
          </div>
          <div class="rt-stage-meta" id="rt-stage-meta">
            <div class="rt-stage-context-badge hidden" id="rt-stage-context-badge">YouTube Music · Retune Audio</div>
            <div class="rt-stage-title" id="rt-stage-title">Ready to Play</div>
            <div class="rt-stage-sub" id="rt-stage-sub">YouTube Music</div>
          </div>
          <div class="rt-stage-quick-actions" id="rt-stage-quick-actions">
            <button type="button" class="rt-stage-pill" id="rt-stage-like-btn" title="Like Track">Like</button>
            <button type="button" class="rt-stage-pill" id="rt-stage-addpl-btn" title="Save Track to Local Retune Playlist">+ Playlist</button>
            <button type="button" class="rt-stage-pill hidden" id="rt-stage-av-btn" title="Switch Song / Video Variant">Song / Video</button>
            <button type="button" class="rt-stage-pill" id="rt-stage-mini-btn" title="Open Retune Mini Player">Mini Player</button>
          </div>
          <div class="rt-stage-vis-wrap hidden" id="rt-stage-vis-wrap">
            <canvas class="rt-stage-vis-canvas" id="rt-stage-vis-canvas"></canvas>
          </div>
          <div class="rt-stage-audio-row" id="rt-stage-audio-row"></div>
        </div>
        <div class="rt-stage-splitter" id="rt-stage-splitter" role="separator" tabindex="0" title="Drag to resize · Double-click to reset"></div>
        <aside class="rt-stage-secondary" id="rt-stage-secondary">
          <div class="rt-stage-sec-tabs" id="rt-stage-sec-tabs">
            <button type="button" class="rt-stage-pill" data-stage-sec="lyrics">Synchronized Lyrics</button>
            <button type="button" class="rt-stage-pill" data-stage-sec="queue">Up Next Queue</button>
            <button type="button" class="rt-stage-pill" data-stage-sec="related">Track Info</button>
          </div>
          <div class="rt-stage-sec-body" id="rt-stage-sec-body"></div>
        </aside>
      </div>
    `);
    document.body.appendChild(stage);

    const overlayRoot = ensureOverlayRoot();
    let customizePop = document.getElementById(STAGE_POPOVER_ID);
    if (customizePop) customizePop.remove();
    customizePop = document.createElement('div');
    customizePop.className = 'rt-stage-popover hidden';
    customizePop.id = STAGE_POPOVER_ID;
    customizePop.setAttribute('role', 'menu');
    customizePop.setAttribute('aria-label', 'Stage Modules and Layout Options');
    window.__retuneSetHtml?.(customizePop, `
      <div class="rt-stage-popover-label">Stage Modules</div>
      <div class="rt-stage-bar-group" id="rt-stage-mods">
        <button type="button" class="rt-stage-pill" data-stage-mod="artwork">Art</button>
        <button type="button" class="rt-stage-pill" data-stage-mod="video">Video</button>
        <button type="button" class="rt-stage-pill" data-stage-mod="lyrics">Lyrics</button>
        <button type="button" class="rt-stage-pill" data-stage-mod="visualizer">Visualizer</button>
        <button type="button" class="rt-stage-pill" data-stage-mod="queue">Queue</button>
        <button type="button" class="rt-stage-pill" data-stage-mod="related">Related</button>
      </div>
      <div class="rt-stage-popover-label">Layout & Presentation</div>
      <div class="rt-stage-bar-group">
        <button type="button" class="rt-stage-pill" id="rt-stage-vis-style-btn" title="Switch Visualizer Style">Vis: Bars</button>
        <button type="button" class="rt-stage-pill" id="rt-stage-orient-btn" title="Switch Horizontal / Vertical Split">Split</button>
        <button type="button" class="rt-stage-pill" id="rt-stage-native-btn" title="Open Official Provider Player (/watch)">Native Player</button>
      </div>
    `);
    (overlayRoot || document.body).appendChild(customizePop);

    stage.querySelectorAll('[data-stage-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetId = btn.dataset.stagePreset;
        const modSet = STAGE_PRESETS[presetId] || STAGE_PRESETS.album;
        persistStagePatch({ preset: presetId, modules: { ...modSet } });
      });
    });

    customizePop.querySelectorAll('[data-stage-mod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.stageMod;
        const cur = getStageCfg();
        const nextVal = !cur.modules[key];
        const patchMods = { [key]: nextVal };
        if (key === 'video' && nextVal) patchMods.artwork = false;
        if (key === 'artwork' && nextVal && cur.modules.video) patchMods.video = false;
        persistStagePatch({ preset: 'custom', modules: patchMods });
      });
    });

    customizePop.querySelector('#rt-stage-vis-style-btn').addEventListener('click', () => {
      const order = ['bars', 'radial', 'oscilloscope', 'waveform', 'spectral-ribbons', 'resonance-rings'];
      const cur = getStageCfg().visualizerStyle || 'bars';
      const next = order[(order.indexOf(cur) + 1) % order.length];
      persistStagePatch({ visualizerStyle: next });
    });

    customizePop.querySelector('#rt-stage-orient-btn').addEventListener('click', () => {
      const cur = getStageCfg();
      persistStagePatch({ orientation: cur.orientation === 'vertical' ? 'horizontal' : 'vertical' });
    });

    const openNativeFallback = () => {
      closeStageCustomizePopover(false);
      setUserDestination('native-player', 'stage-native-fallback');
      if (!latestSnap?.playerPageOpen) {
        dispatchAction('togglePlayerPage');
      }
    };
    customizePop.querySelector('#rt-stage-native-btn').addEventListener('click', openNativeFallback);
    stage.querySelector('#rt-stage-ad-native-btn').addEventListener('click', openNativeFallback);
    stage.querySelector('#rt-stage-vid-native-btn').addEventListener('click', openNativeFallback);
    stage.querySelector('#rt-stage-vid-retry-btn')?.addEventListener('click', () => {
      releaseStageVideoMirror(stage);
      window.__retuneMediaSession?.reportVideoTransportStatus?.({ stageActive: false, transportFailed: false, transportReason: '' });
      renderStage(window.__retuneMediaSession?.refresh?.() || latestSnap);
    });
    stage.querySelector('#rt-stage-vid-art-btn')?.addEventListener('click', () => {
      persistStagePatch({ preset: 'custom', modules: { artwork: true, video: false } });
    });

    stage.querySelector('#rt-stage-close-btn').addEventListener('click', () => {
      setUserDestination('browse', 'stage-close-btn');
      if (latestSnap?.playerPageOpen) {
        dispatchAction('togglePlayerPage');
      }
    });

    stage.querySelector('#rt-stage-resonance-btn')?.addEventListener('click', () => {
      window.retuneApp?.openResonanceStudio?.() || window.retuneApp?.openStudio?.();
    });

    const customizeBtn = stage.querySelector('#rt-stage-customize-btn');
    if (customizeBtn && customizePop) {
      customizeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const livePop = document.getElementById(STAGE_POPOVER_ID);
        if (!livePop) return;
        const nextOpen = livePop.classList.contains('hidden');
        livePop.classList.toggle('hidden', !nextOpen);
        customizeBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        if (nextOpen) positionStageCustomizePopover();
      });
      if (!stagePopoverCleanupBound) {
        stagePopoverCleanupBound = true;
        document.addEventListener('pointerdown', (e) => {
          const livePop = document.getElementById(STAGE_POPOVER_ID);
          if (livePop && !livePop.classList.contains('hidden')
            && !e.target?.closest?.(`#${STAGE_POPOVER_ID}`)
            && !e.target?.closest?.('#rt-stage-customize-btn')) {
            closeStageCustomizePopover(false);
          }
        }, true);
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            const livePop = document.getElementById(STAGE_POPOVER_ID);
            if (livePop && !livePop.classList.contains('hidden')) {
              e.stopPropagation();
              closeStageCustomizePopover(true);
            }
          }
        }, true);
        window.addEventListener('resize', positionStageCustomizePopover, { passive: true });
        window.addEventListener('scroll', positionStageCustomizePopover, { capture: true, passive: true });
      }
    }

    stage.querySelector('#rt-stage-like-btn').addEventListener('click', () => dispatchAction('like'));
    stage.querySelector('#rt-stage-addpl-btn').addEventListener('click', () => document.getElementById('rt-deck-add-pl')?.click());
    stage.querySelector('#rt-stage-av-btn').addEventListener('click', () => dispatchAction('toggleAudioVideo'));
    stage.querySelector('#rt-stage-mini-btn').addEventListener('click', () => window.retuneApp?.toggleMiniPlayer?.());

    stage.querySelectorAll('[data-stage-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stageSecTab = btn.dataset.stageSec;
        stageLastLyricsSig = '';
        stageLastQueueSig = '';
        renderStage(latestSnap || readNormalizedState());
      });
    });

    const splitter = stage.querySelector('#rt-stage-splitter');
    let draftRatio = null;
    splitter.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      splitter.classList.add('is-dragging');
      splitter.setPointerCapture?.(e.pointerId);
      const grid = stage.querySelector('#rt-stage-grid');
      const rect = grid.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const startRatio = getStageCfg().splitRatio;
      const isVert = getStageCfg().orientation === 'vertical';
      const onMove = (mv) => {
        const total = Math.max(200, isVert ? rect.height : rect.width);
        const delta = isVert ? (mv.clientY - startY) : (mv.clientX - startX);
        const r = Math.max(0.28, Math.min(0.75, Math.round((startRatio + delta / total) * 100) / 100));
        draftRatio = r;
        grid.style.setProperty('--rt-stage-primary', String(r));
        grid.style.setProperty('--rt-stage-secondary', String((1 - r).toFixed(2)));
      };
      const onUp = () => {
        splitter.classList.remove('is-dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (draftRatio !== null) {
          const finalR = draftRatio;
          draftRatio = null;
          persistStagePatch({ splitRatio: finalR });
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
    splitter.addEventListener('dblclick', () => persistStagePatch({ splitRatio: 0.54 }));
    splitter.addEventListener('keydown', (e) => {
      if (e.key === 'Home') {
        e.preventDefault();
        persistStagePatch({ splitRatio: 0.54 });
      } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const step = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 0.04 : -0.04;
        const r = Math.max(0.28, Math.min(0.75, Math.round((getStageCfg().splitRatio + step) * 100) / 100));
        persistStagePatch({ splitRatio: r });
      }
    });

    return stage;
  }

  function renderStage(obs) {
    const stageCfg = getStageCfg();
    const stage = ensureStageDom();
    if (!stage) return;

    stage.setAttribute('data-stage-orient', stageCfg.orientation);
    stage.setAttribute('data-stage-composition', stageCfg.composition || 'balanced');
    stage.style.setProperty('--rt-stage-surface-opacity', String(stageCfg.surfaceOpacity ?? 0.96));
    stage.style.setProperty('--rt-stage-type-scale', String(stageCfg.typographyScale ?? 1.0));
    let dock = stage.querySelector('#rt-stage-neural-dock');
    if (stageCfg.modules?.neuralDock) {
      if (!dock) {
        dock = document.createElement('div');
        dock.id = 'rt-stage-neural-dock';
        dock.className = 'rt-stage-neural-dock';
        const items = [
          ['studio', 'Resonance Studio', () => window.retuneApp?.openResonanceStudio?.()]
        ];
        items.forEach(([_id, lbl, fn]) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'rt-stage-pill';
          b.textContent = lbl;
          b.addEventListener('click', fn);
          dock.appendChild(b);
        });
        const statusSpan = document.createElement('span');
        statusSpan.className = 'rt-stage-dock-status';
        statusSpan.id = 'rt-stage-dock-status';
        dock.appendChild(statusSpan);
        const gridEl = stage.querySelector('#rt-stage-grid');
        if (gridEl && gridEl.parentNode) gridEl.parentNode.appendChild(dock);
      }
      const stEl = dock.querySelector('#rt-stage-dock-status');
      const rDiag = window.__retuneAudioEngine?.getResonanceDiagnostics?.();
      if (stEl) {
        stEl.textContent = rDiag?.enabled
          ? `${String(rDiag.processingMode || 'live').toUpperCase()} · ${rDiag.signalPath?.realWetActive ? `Wet ${Math.round((rDiag.clock?.wetMix || 0) * 100)}%` : (rDiag.signalPath?.stage || 'standby')}`
          : 'Original Mix (Neural Off)';
      }
    } else if (dock) {
      dock.remove();
    }
    const grid = stage.querySelector('#rt-stage-grid');
    if (grid) {
      grid.style.setProperty('--rt-stage-primary', String(stageCfg.splitRatio));
      grid.style.setProperty('--rt-stage-secondary', String((1 - stageCfg.splitRatio).toFixed(2)));
    }

    stage.querySelectorAll('[data-stage-preset]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.stagePreset === stageCfg.preset);
    });
    const customizePopEl = document.getElementById(STAGE_POPOVER_ID);
    (customizePopEl || stage).querySelectorAll('[data-stage-mod]').forEach((btn) => {
      btn.classList.toggle('is-active', Boolean(stageCfg.modules[btn.dataset.stageMod]));
    });
    const orientBtn = (customizePopEl || stage).querySelector('#rt-stage-orient-btn');
    if (orientBtn) {
      orientBtn.textContent = stageCfg.orientation === 'vertical' ? 'Split: Vertical' : 'Split: Horizontal';
    }
    const visBtn = (customizePopEl || stage).querySelector('#rt-stage-vis-style-btn');
    if (visBtn) {
      const labels = {
        bars: 'Vis: Bars',
        radial: 'Vis: Radial',
        oscilloscope: 'Vis: Scope',
        waveform: 'Vis: Wave',
        'spectral-ribbons': 'Vis: Ribbons',
        'resonance-rings': 'Vis: Rings'
      };
      visBtn.textContent = labels[stageCfg.visualizerStyle] || 'Vis: Bars';
      visBtn.classList.toggle('hidden', !stageCfg.modules?.visualizer);
    }
    if (customizePopEl && !customizePopEl.classList.contains('hidden')) {
      positionStageCustomizePopover();
    }
    const statusPill = stage.querySelector('#rt-stage-status-pill');
    if (statusPill) {
      const resDiag = window.__retuneAudioEngine?.getResonanceDiagnostics?.();
      const neuralOn = Boolean(resDiag?.enabled && !resDiag?.abBypass && resDiag?.mixMode !== 'original');
      const vSt = obs.videoState || '';
      statusPill.classList.toggle('is-neural', neuralOn);
      statusPill.textContent = neuralOn
        ? 'Neural Stems Active'
        : vSt === 'video-active' || vSt === 'video-available'
          ? 'Video · HD'
          : vSt === 'video-loading'
            ? 'Video · Loading'
            : 'Audio';
    }

    const mods = stageCfg.modules;
    const showSecondary = Boolean(mods.lyrics || mods.queue || mods.related);
    const primaryEl = stage.querySelector('#rt-stage-primary');
    const splitterEl = stage.querySelector('#rt-stage-splitter');
    const secEl = stage.querySelector('#rt-stage-secondary');
    primaryEl?.classList.toggle('only-pane', !showSecondary);
    splitterEl?.classList.toggle('hidden', !showSecondary);
    secEl?.classList.toggle('hidden', !showSecondary);

    stage.querySelector('#rt-stage-ad-banner')?.classList.toggle('hidden', !obs.isAd);

    const frame = stage.querySelector('#rt-stage-media-frame');
    const showFrame = Boolean(mods.artwork || mods.video);
    frame?.classList.toggle('hidden', !showFrame);
    frame?.classList.toggle('is-video', Boolean(mods.video));

    const imgEl = stage.querySelector('#rt-stage-art-img');
    const fbEl = stage.querySelector('#rt-stage-art-fallback');
    const vidOut = stage.querySelector('#rt-stage-video');
    const vidCvs = stage.querySelector('#rt-stage-video-canvas');
    const vidStatus = stage.querySelector('#rt-stage-video-status');
    const vidMsg = stage.querySelector('#rt-stage-video-msg');
    const vidRetryBtn = stage.querySelector('#rt-stage-vid-retry-btn');

    if (mods.video) {
      imgEl?.classList.add('hidden');
      fbEl?.classList.add('hidden');
      const srcVid = findAuthoritativeStageSourceVideo();
      const vState = obs.videoState || (obs.mediaVariant === 'video' ? 'video-loading' : 'audio-only');
      frame?.setAttribute('data-video-state', vState);
      if (vState === 'audio-only' && !srcVid?.videoWidth) {
        releaseStageVideoMirror(stage);
        vidOut?.classList.add('hidden');
        vidCvs?.classList.add('hidden');
        vidStatus?.classList.remove('hidden');
        vidStatus?.classList.add('is-compact');
        vidRetryBtn?.classList.add('hidden');
        if (vidMsg) vidMsg.textContent = 'Audio-only track — switch to Artwork or Album View for cover art.';
      } else if (vState === 'video-protected' || srcVid?.mediaKeys) {
        releaseStageVideoMirror(stage);
        vidOut?.classList.add('hidden');
        vidCvs?.classList.add('hidden');
        vidStatus?.classList.remove('hidden');
        vidStatus?.classList.remove('is-compact');
        vidRetryBtn?.classList.add('hidden');
        if (vidMsg) vidMsg.textContent = 'Protected DRM video stream cannot be mirrored directly. Open Native Player to view video.';
      } else if (!srcVid || (srcVid.videoWidth || 0) === 0) {
        releaseStageVideoMirror(stage);
        vidOut?.classList.add('hidden');
        vidCvs?.classList.add('hidden');
        vidStatus?.classList.remove('hidden');
        vidStatus?.classList.toggle('is-compact', vState !== 'video-loading');
        vidRetryBtn?.classList.remove('hidden');
        if (vidMsg) {
          vidMsg.textContent = vState === 'video-loading'
            ? 'Loading music video stream…'
            : (obs.videoStateDetail || 'Music Video detected in provider, but decoded frames are currently unavailable in Stage.');
        }
        if (vState === 'video-loading' && !stageVideoRetryTimer) {
          stageVideoRetryTimer = setTimeout(() => {
            stageVideoRetryTimer = null;
            renderStage(window.__retuneMediaSession?.refresh?.() || latestSnap);
          }, 450);
        }
      } else {
        vidStatus?.classList.add('hidden');
        vidStatus?.classList.remove('is-compact');
        if (stageVideoBound !== srcVid || (!vidOut?.srcObject && vidCvs?.classList.contains('hidden'))) {
          let attached = false;
          try {
            const ms = (srcVid.captureStream || srcVid.mozCaptureStream)?.call(srcVid);
            const vTracks = ms ? ms.getVideoTracks() : [];
            if (ms && typeof ms.getAudioTracks === 'function') {
              ms.getAudioTracks().forEach((at) => { try { at.stop(); } catch {} });
            }
            if (vTracks.length > 0 && vidOut) {
              vidOut.muted = true;
              vidOut.srcObject = new MediaStream(vTracks);
              vidOut.play?.().catch(() => {});
              vidOut.classList.remove('hidden');
              vidCvs?.classList.add('hidden');
              stageVideoBound = srcVid;
              attached = true;
              window.__retuneMediaSession?.reportVideoTransportStatus?.({ stageActive: true, transportFailed: false, transportReason: '' });
            }
          } catch {}
          if (!attached) {
            startStageCanvasMirror(stage, srcVid);
          }
        }
      }
    } else {
      releaseStageVideoMirror(stage);
      vidOut?.classList.add('hidden');
      vidCvs?.classList.add('hidden');
      vidStatus?.classList.add('hidden');
      frame?.removeAttribute('data-video-state');

      if (mods.artwork) {
        const showFallback = (title) => {
          if (imgEl) {
            imgEl.classList.add('hidden');
            imgEl.style.opacity = '0';
          }
          if (fbEl) {
            fbEl.textContent = (title || 'R').slice(0, 1).toUpperCase();
            fbEl.classList.remove('hidden');
          }
        };
        const showCommittedUrl = (url) => {
          if (!imgEl || !url) return;
          if (imgEl.getAttribute('src') !== url) {
            imgEl.src = url;
          }
          imgEl.style.opacity = '1';
          imgEl.classList.remove('hidden');
          fbEl?.classList.add('hidden');
        };

        if (stageArtCtrl) {
          const res = stageArtCtrl.resolveForTrack(obs);
          if (res.mode === 'keep-good') {
            // Unconditionally restore visibility (fixes Video->Album, Stage reopen, and layout changes)
            showCommittedUrl(res.url);
            stageLastArtKey = `${res.trackKey}|${res.url}`;
          } else if (res.mode === 'load') {
            // Keep existing LKG visible for the SAME track while preloading upgrade; clear if track changed
            if (res.keepCurrentUrl) {
              showCommittedUrl(res.keepCurrentUrl);
            } else if (stageLastArtKey.split('|')[0] !== res.trackKey) {
              imgEl?.removeAttribute('src');
              showFallback(obs.title);
            }
            stageArtCtrl.loadWithPreload(res, {
              onCommit: (url, tk) => {
                if (!mods.artwork || stage.querySelector('#rt-stage-media-frame')?.classList.contains('is-video')) return;
                stageLastArtKey = `${tk}|${url}`;
                showCommittedUrl(url);
              },
              onPlaceholder: (tk) => {
                if (tk !== stageArtCtrl.activeTrackKey) return;
                stageLastArtKey = `${tk}|`;
                showFallback(obs.title);
              }
            });
          } else {
            stageLastArtKey = `${res.trackKey}|`;
            imgEl?.removeAttribute('src');
            showFallback(obs.title);
          }
        } else {
          const curArtKey = `${obs.trackId || ''}|${obs.title || ''}|${obs.artworkUrl || ''}`;
          if (obs.artworkUrl && imgEl) {
            if (curArtKey !== stageLastArtKey) {
              stageLastArtKey = curArtKey;
              imgEl.src = obs.artworkUrl;
            }
            imgEl.style.opacity = '1';
            imgEl.classList.remove('hidden');
            fbEl?.classList.add('hidden');
          } else if (!obs.artworkUrl) {
            if (curArtKey !== stageLastArtKey) {
              stageLastArtKey = curArtKey;
              imgEl?.removeAttribute('src');
              showFallback(obs.title);
            }
          }
        }
      }
    }

    const metaBox = stage.querySelector('#rt-stage-meta');
    metaBox?.classList.toggle('hidden', !mods.metadata);
    const ctxBadge = stage.querySelector('#rt-stage-context-badge');
    if (ctxBadge) {
      ctxBadge.classList.toggle('hidden', stageCfg.showContextBadges === false);
      const dspName = obs.audioDiag?.presetId || 'clean';
      const fidName = obs.audioDiag?.spatialEnabled ? ' · Spatial 2.0' : (obs.audioDiag?.fidelityMode && obs.audioDiag.fidelityMode !== 'disabled' ? ` · ${obs.audioDiag.fidelityMode}` : '');
      ctxBadge.textContent = `${obs.mediaVariant === 'video' ? 'Video' : 'Audio'} · DSP ${dspName}${fidName}`;
    }
    const titleEl = stage.querySelector('#rt-stage-title');
    const subEl = stage.querySelector('#rt-stage-sub');
    renderInteractiveMeta(titleEl, subEl, obs, { allowTitleFallbackAction: false });

    const likeBtn = stage.querySelector('#rt-stage-like-btn');
    if (likeBtn) {
      likeBtn.classList.toggle('is-active', Boolean(obs.liked));
      likeBtn.textContent = obs.liked ? 'Liked ✓' : 'Like';
    }
    const avBtn = stage.querySelector('#rt-stage-av-btn');
    if (avBtn) {
      avBtn.classList.toggle('hidden', !obs.capabilities?.canToggleAudioVideo);
      avBtn.textContent = obs.mediaVariant === 'video' ? 'Switch to Song' : 'Switch to Video';
    }

    const visWrap = stage.querySelector('#rt-stage-vis-wrap');
    visWrap?.classList.toggle('hidden', !mods.visualizer);
    if (mods.visualizer) {
      startStageVisLoop(stage.querySelector('#rt-stage-vis-canvas'));
    } else {
      stopStageVisLoop();
    }

    const audRow = stage.querySelector('#rt-stage-audio-row');
    if (audRow) {
      audRow.classList.toggle('hidden', !mods.audioShortcuts);
      if (mods.audioShortcuts && !audRow.hasChildNodes()) {
        [
          ['clean', 'Clean'],
          ['bass-boost', 'Bass Boost'],
          ['spatial', 'Spatial 2.0'],
          ['nightcore', 'Nightcore'],
          ['studio', 'Audio Studio']
        ].forEach(([act, lbl]) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'rt-stage-pill';
          b.dataset.stageAudioAct = act;
          b.textContent = lbl;
          b.addEventListener('click', () => {
            if (act === 'studio') window.retuneApp?.openAudioStudio?.() || window.retuneApp?.openStudio?.();
            else if (act === 'spatial') {
              const curSpat = Boolean(window.__retuneAudioEngine?.getDiagnostics?.()?.spatialEnabled);
              window.__retuneAudioEngine?.setFidelity?.({ enabled: !curSpat, spatial: { enabled: !curSpat } });
            } else window.__retuneAudioEngine?.setState?.({ presetId: act });
          });
          audRow.appendChild(b);
        });
      }
      audRow.querySelectorAll('[data-stage-audio-act]').forEach((b) => {
        const act = b.dataset.stageAudioAct;
        const active = act === 'spatial'
          ? Boolean(obs.audioDiag?.spatialEnabled)
          : (obs.audioDiag?.presetId || 'clean') === act;
        b.classList.toggle('is-active', active);
      });
    }

    if (showSecondary) {
      if (stageSecTab === 'lyrics' && !mods.lyrics) stageSecTab = mods.queue ? 'queue' : 'related';
      if (stageSecTab === 'queue' && !mods.queue) stageSecTab = mods.lyrics ? 'lyrics' : 'related';
      if (stageSecTab === 'related' && !mods.related) stageSecTab = mods.lyrics ? 'lyrics' : 'queue';
      stage.querySelectorAll('[data-stage-sec]').forEach((btn) => {
        const key = btn.dataset.stageSec;
        btn.classList.toggle('hidden', !mods[key]);
        btn.classList.toggle('is-active', key === stageSecTab);
      });
      const body = stage.querySelector('#rt-stage-sec-body');
      if (body && stageSecTab === 'lyrics') {
        const lyr = obs.lyrics || {};
        const lines = Array.isArray(lyr.lines) ? lyr.lines : [];
        const curIdx = lyr.mode === 'synced' ? lines.findLastIndex((l) => l.time <= (obs.currentTimeSec || 0) + 0.15) : -1;
        const wordCnt = lines.reduce((a, l) => a + (l.words?.length || 0), 0);
        const sylSig = `${lyr.syllable?.status || ''}|${lyr.syllable?.coveragePct || 0}|${lyr.syllable?.livingStyle || ''}|${lyr.sourceLabel || ''}|${lyr.syncType || ''}|${Boolean(lyr.externalWordSync)}`;
        const sig = `stage-lyr|${lyr.mode}|${lines.length}|${wordCnt}|${curIdx}|${Math.floor((obs.currentTimeSec || 0) * 4)}|${sylSig}|${lyr.statusMessage || ''}|${lyr.isManualSearchLoading}`;
        if (sig !== stageLastLyricsSig || body.dataset.tab !== 'lyrics') {
          stageLastLyricsSig = sig;
          body.dataset.tab = 'lyrics';
          renderUnifiedLyricsView(body, obs, {
            lineClass: 'rt-stage-lyric-line',
            includeSearchFallback: true,
            autoCenterActive: true
          });
        }
      } else if (body && stageSecTab === 'queue') {
        const qItems = Array.isArray(obs.queueItems) ? obs.queueItems : [];
        const qSig = `stage-q|${obs.queueStatus || 'unavailable'}|${obs.queueHash || qItems.length}`;
        if (qSig !== stageLastQueueSig || body.dataset.tab !== 'queue') {
          stageLastQueueSig = qSig;
          body.dataset.tab = 'queue';
          renderUnifiedQueueView(body, obs, {
            emptyFallback: 'No observable queue items in this route yet. Start playback or open Up Next to sync.'
          });
        }
      } else if (body && stageSecTab === 'related') {
        const relSig = `stage-rel|${obs.trackId}|${obs.title}|${obs.artist}|${obs.album}`;
        if (body.dataset.tab !== 'related' || body.dataset.sig !== relSig) {
          body.dataset.tab = 'related';
          body.dataset.sig = relSig;
          body.replaceChildren();
          const card = document.createElement('div');
          card.className = 'rt-panel-diag';
          window.__retuneSetHtml?.(card, `
            <div style="font-weight:700;color:#fff;margin-bottom:6px;">Provider Track Context</div>
            <div>Track: ${obs.title || 'Unknown'}</div>
            <div>Artist: ${obs.artist || 'YouTube Music'}</div>
            ${obs.album ? `<div>Album: ${obs.album}</div>` : ''}
            <div style="margin-top:10px;opacity:0.85;">Official YouTube Music Related mixes and Comments live inside the provider player tabs. Open Native Player whenever you want direct access to those provider tabs.</div>
          `);
          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'rt-stage-pill';
          openBtn.style.marginTop = '12px';
          openBtn.textContent = 'Open Provider Related & Comments';
          openBtn.addEventListener('click', () => {
            manualWatchMode = 'native-player';
            persistStagePatch({ open: false });
            if (!latestSnap?.playerPageOpen) dispatchAction('togglePlayerPage');
          });
          card.appendChild(openBtn);
          body.appendChild(card);
        }
      }
    }
  }

  function bindBrowseClickTracker() {
    if (lastBrowseClickBound || typeof document === 'undefined') return;
    lastBrowseClickBound = true;
    document.addEventListener('pointerdown', (e) => {
      const target = e.target;
      if (target.closest?.('#retune-canvas-rail [data-nav-id]') && target.closest?.('[data-nav-id]')?.dataset?.navId !== 'stage') {
        const navId = target.closest('[data-nav-id]')?.dataset?.navId || '';
        if (['home', 'explore', 'search', 'library', 'playlists'].includes(navId)) {
          presentationCoordinator.hasExplicitBrowseExit = true;
          presentationCoordinator.lastUserNavTs = Date.now();
        }
      }
      if (target.closest?.('#browse-page, ytmusic-search-page') && !target.closest?.('#retune-cinematic-stage, #retune-sovereign-deck')) {
        lastBrowseClickTs = Date.now();
      }
    }, { capture: true, passive: true });
  }

  function reconcileWatchPresentation(obs) {
    if (!isCanvasActive()) return;
    bindBrowseClickTracker();
    const cv = getCanvasCfg();
    const stageCfg = getStageCfg();
    const watchOpen = Boolean(obs?.playerPageOpen);
    const justOpened = watchOpen && !prevObservedPlayerOpen;
    prevObservedPlayerOpen = watchOpen;

    if (!watchOpen && !stageCfg.open && manualWatchMode === 'native-player') {
      manualWatchMode = null;
      presentationCoordinator.destination = 'browse';
    }

    const effectivePres = manualWatchMode || cv.playbackPresentation || 'stay-in-browse';
    if (!watchOpen || stageCfg.open || effectivePres === 'native-player') return;

    const fromBrowseClick = (Date.now() - lastBrowseClickTs) < 1600;
    const trackKey = getTrackKey(obs);
    if (effectivePres === 'stay-in-browse' || (effectivePres === 'retune-now-playing' && fromBrowseClick && justOpened)) {
      const now = Date.now();
      if (now - lastAutoMinTs > 1800 && lastAutoMinTrackKey !== trackKey) {
        lastAutoMinTs = now;
        lastAutoMinTrackKey = trackKey;
        setTimeout(() => {
          const cur = window.__retuneMediaSession?.getSnapshot?.() || latestSnap;
          if (cur?.playerPageOpen && !(manualWatchMode === 'native-player')) {
            dispatchAction('togglePlayerPage');
          }
        }, 90);
      }
      return;
    }

    // Navigation Sovereignty: never hijack explicit browsing or replay-suppressed tracks
    if (effectivePres === 'retune-now-playing' && justOpened && !fromBrowseClick) {
      const withinNavGrace = (Date.now() - presentationCoordinator.lastUserNavTs) < 4000;
      const sameSuppressedTrack = Boolean(trackKey && trackKey === presentationCoordinator.suppressedAutoStageTrackKey);
      if (presentationCoordinator.hasExplicitBrowseExit || withinNavGrace || sameSuppressedTrack) {
        return;
      }
      setUserDestination('stage', 'reconcile-now-playing', { snap: obs });
    }
  }

  function toggleStage(forceOpen) {
    if (!isCanvasActive()) return false;
    const cur = getStageCfg();
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !cur.open;
    setUserDestination(nextOpen ? 'stage' : 'browse', nextOpen ? 'toggle-stage-open' : 'toggle-stage-close');
    return nextOpen;
  }

  function renderFromSnapshot(snapInput) {
    latestSnap = snapInput || readNormalizedState();
    reconcileWatchPresentation(latestSnap);
    applyRootPresentationAttributes();
    ensureCanvasFrameDom();
    ensureCanvasRailDom();
    ensureFloatingArtPillDom(latestSnap);
    renderStage(latestSnap);
    const deck = ensureDeckDom();
    const panel = ensurePanelDom();
    if (!deck && (!panel || !cfg.panelOpen)) return;

    const obs = latestSnap;
    ensureDeckRecoveryPillDom();
    if (deck) {
      const titleEl = deck.querySelector('#rt-deck-title');
      const subEl = deck.querySelector('#rt-deck-sub');
      renderInteractiveMeta(titleEl, subEl, obs, { allowTitleFallbackAction: true });

      const normTitleKey = String(obs.title || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const normArtistKey = String(obs.artist || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const curSemanticKey = `${normTitleKey}|${normArtistKey}`;
      const curTrackKey = obs.semanticTrackKey || `${obs.trackId || ''}|${curSemanticKey}`;
      const curMetaRev = Number(obs.metadataRevision) || 0;
      const hadInitializedTrack = Boolean(lastSemanticKey && lastSemanticKey !== 'ready to play|youtube music');
      const semanticChanged = curSemanticKey !== lastSemanticKey;
      const revChanged = curMetaRev > 0 && curMetaRev !== lastMetaRevision;
      const shouldAnimateSwap = Boolean(
        hadInitializedTrack &&
        semanticChanged &&
        (revChanged || curTrackKey !== lastTrackKey) &&
        normTitleKey !== '' &&
        normTitleKey !== 'ready to play'
      );

      lastTrackKey = curTrackKey;
      lastSemanticKey = curSemanticKey;
      if (curMetaRev > 0) lastMetaRevision = curMetaRev;

      if (shouldAnimateSwap && titleEl && subEl) {
        if (metaSwapTimer) clearTimeout(metaSwapTimer);
        titleEl.classList.remove('rt-meta-swap');
        subEl.classList.remove('rt-meta-swap');
        void titleEl.offsetWidth;
        const clearSwap = () => {
          titleEl.classList.remove('rt-meta-swap');
          subEl.classList.remove('rt-meta-swap');
        };
        titleEl.addEventListener('animationend', clearSwap, { once: true });
        subEl.addEventListener('animationend', clearSwap, { once: true });
        metaSwapTimer = setTimeout(clearSwap, 260);
        titleEl.classList.add('rt-meta-swap');
        subEl.classList.add('rt-meta-swap');
      }

      const artBtn = deck.querySelector('#rt-deck-art-btn');
      if (artBtn) {
        const commitDeckUrl = (url) => {
          if (!url) return;
          lastArtUrl = url;
          let img = artBtn.querySelector('img');
          if (!img) {
            img = document.createElement('img');
            img.alt = '';
            artBtn.appendChild(img);
          }
          if (img.getAttribute('src') !== url) img.src = url;
          img.style.opacity = '1';
          artBtn.querySelector('.rt-deck-art-fallback')?.remove();
        };
        const showDeckFb = () => {
          lastArtUrl = '';
          artBtn.replaceChildren();
          const fb = document.createElement('div');
          fb.className = 'rt-deck-art-fallback';
          fb.textContent = (obs.title || 'R').slice(0, 1).toUpperCase();
          artBtn.appendChild(fb);
        };
        if (deckArtCtrl) {
          const dres = deckArtCtrl.resolveForTrack(obs);
          if (dres.mode === 'keep-good') {
            commitDeckUrl(dres.url);
          } else if (dres.mode === 'load') {
            if (dres.keepCurrentUrl) commitDeckUrl(dres.keepCurrentUrl);
            deckArtCtrl.loadWithPreload(dres, {
              onCommit: (url) => commitDeckUrl(url),
              onPlaceholder: () => showDeckFb()
            });
          } else {
            showDeckFb();
          }
        } else if ((obs.artworkUrl || '') !== lastArtUrl) {
          if (obs.artworkUrl) commitDeckUrl(obs.artworkUrl);
          else showDeckFb();
        }
      }

      const playSvg = deck.querySelector('#rt-deck-play-svg');
      if (playSvg) {
        window.__retuneSetHtml?.(playSvg, obs.paused
          ? '<path d="M8 5v14l11-7z"/>'
          : '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>');
      }
      deck.querySelector('#rt-deck-cur').textContent = formatSec(obs.currentTimeSec);
      deck.querySelector('#rt-deck-dur').textContent = formatSec(obs.durationSec);
      if (!isSeeking) {
        const seekEl = deck.querySelector('#rt-deck-seek');
        const durMax = Math.max(1, Math.round(obs.durationSec || 0));
        const curVal = Math.min(durMax, Math.round(obs.currentTimeSec || 0));
        seekEl.max = String(durMax);
        seekEl.value = String(curVal);
        seekEl.style.setProperty('--rt-seek-pct', `${Math.round((curVal / durMax) * 1000) / 10}%`);
      }
      updateLiquidVolumeVisuals(obs);

      const repBtn = deck.querySelector('#rt-deck-repeat');
      if (repBtn) {
        const mode = obs.repeatMode || 'off';
        repBtn.setAttribute('data-repeat-mode', mode);
        repBtn.classList.toggle('is-active', mode !== 'off');
        repBtn.setAttribute('aria-pressed', mode !== 'off' ? 'true' : 'false');
        const repLabel = mode === 'one' ? 'Repeat: One' : mode === 'all' ? 'Repeat: All' : 'Repeat: Off';
        repBtn.setAttribute('aria-label', repLabel);
        repBtn.title = repLabel;
      }

      const shufBtn = deck.querySelector('#rt-deck-shuffle');
      if (shufBtn) {
        shufBtn.classList.toggle('is-active', Boolean(obs.shuffle));
        shufBtn.setAttribute('aria-pressed', obs.shuffle ? 'true' : 'false');
      }

      const likeBtn = deck.querySelector('#rt-deck-like');
      if (likeBtn) {
        likeBtn.classList.toggle('is-active', Boolean(obs.liked));
        likeBtn.setAttribute('aria-pressed', obs.liked ? 'true' : 'false');
      }

      deck.querySelector('#rt-deck-stage-btn')?.classList.toggle('is-active', Boolean(isCanvasActive() ? getStageCfg().open : obs.playerPageOpen));
      deck.querySelector('#rt-deck-panel-btn')?.classList.toggle('is-active', Boolean(cfg.panelOpen));
      deck.querySelector('#rt-deck-lyrics-btn')?.classList.toggle('is-active', Boolean(cfg.panelOpen && cfg.panelTab === 'lyrics'));
      deck.querySelector('#rt-deck-queue-btn')?.classList.toggle('is-active', Boolean(cfg.panelOpen && cfg.panelTab === 'queue'));
    }

    if (panel) {
      panel.classList.toggle('hidden', !cfg.panelOpen);
      if (cfg.panelOpen) renderPanelBody(panel, obs);
    }
  }

  function ensureSubscription() {
    if (window.__retuneMediaSession?.subscribe) {
      if (!unsubscribeSession) {
        unsubscribeSession = window.__retuneMediaSession.subscribe((snap) => {
          renderFromSnapshot(snap);
        });
      }
      if (fallbackTimer) {
        clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
      return;
    }
    if (!fallbackTimer && isSovereignEligible()) {
      fallbackTimer = setInterval(() => {
        if (!document.hidden) renderFromSnapshot(readNormalizedState());
      }, 1000);
      if (fallbackTimer.unref) fallbackTimer.unref();
    }
  }

  function togglePanel(forceState, tab) {
    const nextOpen = typeof forceState === 'boolean' ? forceState : !cfg.panelOpen;
    if (tab && ['now', 'lyrics', 'queue'].includes(tab)) {
      cfg.panelTab = tab;
    }
    cfg.panelOpen = nextOpen;
    if (!nextOpen && (getCanvasCfg().layoutArchitecture === 'console')) {
      consolePanelDismissed = true;
    }
    lastLyricsSig = '';
    lastQueueSig = '';
    renderFromSnapshot(latestSnap || readNormalizedState());
    window.retuneApp?.savePresentationPrefs?.({ panelOpen: cfg.panelOpen, panelTab: cfg.panelTab });
    return { panelOpen: cfg.panelOpen, panelTab: cfg.panelTab };
  }

  function applyConfig(next = {}) {
    const prevPres = cfg.studioLayout?.canvas?.playbackPresentation;
    cfg = { ...cfg, ...next };
    lastRailSig = '';
    const nextIpcOpen = typeof next.studioLayout?.stage?.open === 'boolean' ? Boolean(next.studioLayout.stage.open) : undefined;
    const nextPres = next.studioLayout?.canvas?.playbackPresentation;
    if (nextPres && nextPres !== prevPres && nextPres === 'retune-now-playing') {
      presentationCoordinator.hasExplicitBrowseExit = false;
    }
    if (!initialConfigSynced) {
      initialConfigSynced = true;
      lastAppliedIpcStageOpen = nextIpcOpen;
      // Cold boot sovereignty: never auto-trap the user inside persisted stage.open on startup
      presentationCoordinator.stageOpenRuntime = false;
      presentationCoordinator.destination = 'browse';
    } else if (typeof nextIpcOpen === 'boolean' && nextIpcOpen !== lastAppliedIpcStageOpen) {
      lastAppliedIpcStageOpen = nextIpcOpen;
      const withinBrowseLock = nextIpcOpen && presentationCoordinator.destination === 'browse' && (Date.now() - presentationCoordinator.lastUserNavTs < 1200);
      const withinStageLock = !nextIpcOpen && presentationCoordinator.destination === 'stage' && (Date.now() - presentationCoordinator.lastUserNavTs < 1200);
      // Stale stage.open=false echoes from unrelated canvas/layout patches must never close an open Stage.
      const fromCanvasPatchEcho = !nextIpcOpen && presentationCoordinator.stageOpenRuntime && (Date.now() - lastCanvasPatchTs < 3000);
      if (fromCanvasPatchEcho && cfg.studioLayout?.stage) {
        lastAppliedIpcStageOpen = true;
        cfg.studioLayout = { ...cfg.studioLayout, stage: { ...cfg.studioLayout.stage, open: true } };
      } else if (!withinBrowseLock && !withinStageLock) {
        setUserDestination(nextIpcOpen ? 'stage' : 'browse', 'studio-ipc', { skipPersistStage: true });
      }
    }
    if (next.layoutPreset === 'library-centric' && typeof next.panelOpen !== 'boolean') {
      if (next.panelOpenByDefault !== false) cfg.panelOpen = true;
    }
    ensureSubscription();
    renderFromSnapshot(window.__retuneMediaSession?.getSnapshot?.() || readNormalizedState());
  }

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
      if (isSovereignEligible()) {
        e.preventDefault();
        togglePanel();
      }
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
      if (isCanvasActive()) {
        e.preventDefault();
        toggleStage();
      }
    } else if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'b') {
      if (isCanvasActive()) {
        e.preventDefault();
        const cv = getCanvasCfg();
        persistCanvasPatch({ railExpanded: !cv.railExpanded });
      }
    } else if (e.key === 'Escape') {
      if (volumePopoverOpen) {
        e.preventDefault();
        closeVolumePopover(true);
      } else if (devicesPopoverOpen) {
        e.preventDefault();
        closeDevicesPopover(true);
      } else if (moreMenuOpen) {
        closeMoreMenu();
      } else if (isCanvasActive() && getStageCfg().open) {
        e.preventDefault();
        toggleStage(false);
      }
    }
  });

  window.addEventListener('click', (e) => {
    if (volumePopoverOpen && !e.target.closest?.(`#${VOL_POPOVER_ID}`) && !e.target.closest?.('#rt-vol-trigger')) {
      closeVolumePopover(false);
    }
    if (devicesPopoverOpen && !e.target.closest?.(`#${DEVICES_POPOVER_ID}`) && !e.target.closest?.('#rt-deck-devices-btn')) {
      closeDevicesPopover(false);
    }
    if (moreMenuOpen && !e.target.closest?.(`#${MORE_MENU_ID}`) && !e.target.closest?.('#rt-deck-more-btn')) {
      closeMoreMenu();
    }
  });

  window.addEventListener('popstate', () => {
    if (isCanvasActive()) {
      const p = (location.pathname || '/').toLowerCase();
      if (!p.startsWith('/watch') && presentationCoordinator.stageOpenRuntime) {
        setUserDestination('browse', 'popstate');
      }
      bindCanvasScrollRelay();
      updateCanvasRailDom();
    }
  });
  window.addEventListener('yt-navigate-finish', () => {
    if (!isCanvasActive()) return;
    bindCanvasScrollRelay();
    const sc = getCanvasScrollContainer();
    if (sc && sc !== document.documentElement && sc !== document.body) {
      try { sc.scrollTop = 0; } catch {}
    }
    updateCanvasRailDom();
  });

  function ensureDeckRecoveryPillDom() {
    const RECOVERY_ID = 'retune-deck-recovery-pill';
    if (!isSovereignEligible() || cfg.deckArrangement === 'provider-native') {
      document.getElementById(RECOVERY_ID)?.remove();
      return null;
    }
    const deckEl = document.getElementById(DECK_ID);
    const hiddenByStudio = Boolean(
      cfg.studioLayout?.regions?.['sovereign-deck']?.hidden ||
      deckEl?.getAttribute('data-retune-region-hidden') === 'true'
    );
    const cv = getCanvasCfg();
    const specs = isCanvasActive() ? (cv.deckModules || []) : CLASSIC_DECK_MODULES;
    const byId = new Map(specs.map((s) => [s.id, s]));
    const noPrimaryTransport = ['play', 'prev', 'next'].every((id) => byId.get(id)?.visible === false);
    const needsRecovery = hiddenByStudio || noPrimaryTransport;

    let pill = document.getElementById(RECOVERY_ID);
    if (!needsRecovery) {
      pill?.remove();
      return null;
    }
    if (!document.body) return null;
    if (!pill) {
      pill = document.createElement('button');
      pill.id = RECOVERY_ID;
      pill.type = 'button';
      pill.textContent = 'Restore Playback Deck';
      pill.title = 'Restore hidden Playback Deck & transport controls';
      pill.setAttribute('aria-label', 'Restore Playback Deck');
      pill.addEventListener('click', () => {
        if (window.__retuneRuntime?.updateRegion && cfg.studioLayout?.regions?.['sovereign-deck']?.hidden) {
          window.__retuneRuntime.updateRegion('sovereign-deck', { hidden: false });
        }
        const curCv = getCanvasCfg();
        const patchedModules = (curCv.deckModules || DEFAULT_CANVAS.deckModules).map((m) =>
          ['art', 'meta', 'volume', 'shuffle', 'prev', 'play', 'next', 'repeat', 'more'].includes(m.id) ? { ...m, visible: true } : m
        );
        persistCanvasPatch({ deckModules: patchedModules });
        ensureDeckRecoveryPillDom();
      });
      document.body.appendChild(pill);
    }
    return pill;
  }

  window.__retunePresentation = {
    version: 6,
    applyConfig,
    togglePanel,
    toggleStage,
    openNowPlaying: () => toggleStage(true),
    goBrowse: () => setUserDestination('browse', 'api-goBrowse'),
    navigateMediaLink,
    openNativePlayer: () => {
      setUserDestination('native-player', 'api-native-player');
      if (!latestSnap?.playerPageOpen) dispatchAction('togglePlayerPage');
      return true;
    },
    setWatchPresentationMode: (mode) => {
      manualWatchMode = ['retune-now-playing', 'stay-in-browse', 'native-player'].includes(mode) ? mode : null;
      if (manualWatchMode === 'retune-now-playing') {
        presentationCoordinator.hasExplicitBrowseExit = false;
      }
      if (isCanvasActive()) persistCanvasPatch({ playbackPresentation: mode });
      applyRootPresentationAttributes();
      return manualWatchMode;
    },
    toggleVolumePopover,
    openVolumePopover: () => toggleVolumePopover(true),
    closeVolumePopover,
    updateStageConfig: (patch) => persistStagePatch(patch || {}),
    setLayoutArchitecture: (arch) => {
      const valid = ['signature', 'horizon', 'orbit', 'focus', 'gallery', 'console'];
      const nextArch = valid.includes(arch) ? arch : 'signature';
      consolePanelDismissed = false;
      if (nextArch === 'console') {
        cfg.panelOpen = true;
      }
      persistCanvasPatch({ layoutArchitecture: nextArch });
      renderFromSnapshot(latestSnap || readNormalizedState());
      return nextArch;
    },
    syncRecoveryPill: () => ensureDeckRecoveryPillDom(),
    toggleRail: () => {
      if (!isCanvasActive()) return false;
      const cv = getCanvasCfg();
      persistCanvasPatch({ railExpanded: !cv.railExpanded });
      return !cv.railExpanded;
    },
    getCanvasGeometry: () => {
      const vw = Math.max(320, Math.round(document.documentElement?.clientWidth || window.innerWidth || 1440));
      const vh = Math.max(240, Math.round(document.documentElement?.clientHeight || window.innerHeight || 900));
      if (!lastGeoMetrics || lastGeoMetrics.vw !== vw || lastGeoMetrics.vh !== vh) {
        applyRootPresentationAttributes();
      }
      return {
        ...(lastGeoMetrics || computeCanvasGeometry(getCanvasCfg(), { canvasActive: isCanvasActive(), sovereignActive: isSovereignEligible() }))
      };
    },
    getScrollContainer: () => getCanvasScrollContainer(),
    notifyProviderReflow: () => notifyProviderReflow(true),
    getState: () => ({
      ...cfg,
      canvas: getCanvasCfg(),
      stage: getStageCfg(),
      coordinator: { ...presentationCoordinator },
      sovereignActive: isSovereignEligible(),
      canvasActive: isCanvasActive()
    }),
    renderNow: () => renderFromSnapshot(window.__retuneMediaSession?.refresh?.() || readNormalizedState())
  };
})();
