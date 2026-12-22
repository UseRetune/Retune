'use strict';

/**
 * Retune Declarative Layout Schema v2 (src/core/layout-schema.js)
 *
 * Strictly separates structural layout composition (`canvas`), visible content
 * hiding (`contentVisibility`), region docking (`regions`), and manual rules
 * (`elementRules`) from authentication/session data, themes, and audio DSP.
 */

const LAYOUT_SCHEMA_VERSION = 2;
const LAYOUT_PACKAGE_SCHEMA = 'retune.layout.v2';

const DEFAULT_CANVAS_NAV_ITEMS = Object.freeze([
  { id: 'home', label: 'Home', kind: 'provider', visible: true, pinned: true },
  { id: 'explore', label: 'Explore', kind: 'provider', visible: true, pinned: false },
  { id: 'search', label: 'Search', kind: 'provider', visible: true, pinned: true },
  { id: 'library', label: 'Library', kind: 'provider', visible: true, pinned: true },
  { id: 'playlists', label: 'Playlists', kind: 'provider', visible: true, pinned: false },
  { id: 'stage', label: 'Cinematic Stage', kind: 'retune', visible: true, pinned: true },
  { id: 'retune-playlists', label: 'Retune Playlists', kind: 'retune', visible: true, pinned: false },
  { id: 'mini-player', label: 'Mini Player', kind: 'retune', visible: true, pinned: false },
  { id: 'studio', label: 'Retune Studio', kind: 'retune', visible: true, pinned: false }
]);

const DEFAULT_CANVAS_DECK_MODULES = Object.freeze([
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
]);

const DEFAULT_CONTENT_VISIBILITY = Object.freeze({
  artistOnboarding: false,
  signinPromo: false,
  moodChips: false,
  podcasts: false,
  musicVideos: false,
  recommendations: false,
  related: false,
  comments: false,
  promos: false
});

const VALID_SURFACES = new Set(['oled-black', 'obsidian', 'graphite']);
const VALID_LAYOUT_ARCHITECTURES = new Set(['signature', 'horizon', 'orbit', 'focus', 'gallery', 'console']);
const VALID_BORDERS = new Set(['subtle', 'crisp', 'none']);
const VALID_WIDTH_MODES = new Set(['adaptive', 'wide', 'focused']);
const VALID_DECK_MODES = new Set(['integrated', 'floating']);
const VALID_DECK_DENSITIES = new Set(['comfortable', 'compact']);
const VALID_TIMELINE_POS = new Set(['top-edge', 'inline', 'below-controls']);
const VALID_ZONES = new Set(['left', 'center', 'right']);

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeNavItems(input) {
  const byId = new Map();
  if (Array.isArray(input)) {
    for (const item of input) {
      if (!item || typeof item !== 'object' || !item.id) continue;
      const def = DEFAULT_CANVAS_NAV_ITEMS.find((d) => d.id === item.id);
      if (!def) continue;
      byId.set(item.id, {
        id: def.id,
        label: def.label,
        kind: def.kind,
        visible: item.visible !== false,
        pinned: Boolean(item.pinned)
      });
    }
  }
  const ordered = [];
  if (Array.isArray(input)) {
    for (const item of input) {
      if (item?.id && byId.has(item.id) && !ordered.some((x) => x.id === item.id)) {
        ordered.push(byId.get(item.id));
      }
    }
  }
  for (const def of DEFAULT_CANVAS_NAV_ITEMS) {
    if (!ordered.some((x) => x.id === def.id)) {
      ordered.push({ ...def });
    }
  }
  return ordered;
}

function normalizeDeckModules(input) {
  const ordered = [];
  const seen = new Set();
  if (Array.isArray(input)) {
    for (const item of input) {
      if (!item || typeof item !== 'object' || !item.id || seen.has(item.id)) continue;
      const def = DEFAULT_CANVAS_DECK_MODULES.find((d) => d.id === item.id);
      if (!def) continue;
      seen.add(def.id);
      ordered.push({
        id: def.id,
        zone: VALID_ZONES.has(item.zone) ? item.zone : def.zone,
        visible: item.visible !== false
      });
    }
  }
  for (const def of DEFAULT_CANVAS_DECK_MODULES) {
    if (!seen.has(def.id)) {
      ordered.push({ ...def });
    }
  }
  return ordered;
}

const VALID_ARTWORK_MODES = new Set(['integrated', 'floating-pill', 'native-corner']);
const VALID_PLAYBACK_PRESENTATIONS = new Set(['retune-now-playing', 'stay-in-browse', 'native-player']);
const VALID_SHELF_HEADER_LAYOUTS = new Set(['grouped-right', 'inline-title']);
const VALID_CONTENT_DENSITIES = new Set(['compact', 'balanced', 'spacious', 'custom']);
const VALID_MATERIALS = new Set(['solid-oled', 'matte', 'graphite', 'frosted', 'translucent', 'reflective-accent']);
const VALID_CAST_PLACEMENTS = new Set(['deck', 'header', 'devices-menu', 'context-menu', 'hidden']);
const VALID_STAGE_PRESETS = new Set(['album', 'video', 'karaoke', 'audio', 'minimal', 'custom']);
const VALID_STAGE_COMPOSITIONS = new Set(['balanced', 'asymmetric-gallery', 'console-dock', 'floating-focus']);
const VALID_VISUALIZER_STYLES = new Set(['bars', 'radial', 'oscilloscope', 'waveform', 'spectral-ribbons', 'resonance-rings']);
const VALID_VOLUME_MODES = new Set(['popover', 'horizontal-popover', 'inline', 'compact']);
const VALID_PERCENT_PLACEMENTS = new Set(['below', 'beside', 'popover-only', 'hidden']);
const VALID_VOL_ANIM = new Set(['snappy', 'smooth', 'none']);
const VALID_LYRICS_SURFACE_MODES = new Set(['canvas', 'immersive', 'fullscreen']);
const VALID_LYRICS_BG_MODES = new Set(['solid', 'artwork', 'translucent', 'environment', 'custom']);

function sanitizeHexOrEmpty(val) {
  const s = String(val || '').trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  return '';
}

function makeDefaultVolumeControl() {
  return {
    mode: 'popover', // 'popover' | 'horizontal-popover' | 'inline' | 'compact'
    liquidIcon: true,
    fillDirection: 'bottom-up', // 'bottom-up' | 'left-right'
    showPercentage: false,
    percentagePlacement: 'below', // 'below' | 'beside' | 'popover-only' | 'hidden'
    percentageFontSizePx: 10,
    percentageColor: '',
    iconSizePx: 20,
    iconStrokeWidth: 1.75,
    gradientStart: '',
    gradientMid: '',
    gradientEnd: '',
    animationIntensity: 'snappy', // 'snappy' | 'smooth' | 'none'
    popoverOrientation: 'vertical', // 'vertical' | 'horizontal'
    popoverHeightPx: 176,
    wheelEnabled: true,
    wheelStep: 5
  };
}

function normalizeVolumeControl(input = {}, base = null) {
  const fb = base || makeDefaultVolumeControl();
  const src = input && typeof input === 'object' ? input : {};
  const strokeRaw = Number(src.iconStrokeWidth ?? fb.iconStrokeWidth ?? 1.75);
  const iconStrokeWidth = Number.isFinite(strokeRaw) ? Math.max(1.2, Math.min(2.6, Math.round(strokeRaw * 20) / 20)) : 1.75;
  const mode = VALID_VOLUME_MODES.has(src.mode) ? src.mode : fb.mode;
  const defaultOrient = mode === 'horizontal-popover' ? 'horizontal' : (fb.popoverOrientation || 'vertical');
  return {
    mode,
    liquidIcon: typeof src.liquidIcon === 'boolean' ? src.liquidIcon : (fb.liquidIcon !== false),
    fillDirection: src.fillDirection === 'left-right' ? 'left-right' : (src.fillDirection === 'bottom-up' ? 'bottom-up' : fb.fillDirection),
    showPercentage: typeof src.showPercentage === 'boolean' ? src.showPercentage : Boolean(fb.showPercentage),
    percentagePlacement: VALID_PERCENT_PLACEMENTS.has(src.percentagePlacement) ? src.percentagePlacement : fb.percentagePlacement,
    percentageFontSizePx: clampInt(src.percentageFontSizePx ?? fb.percentageFontSizePx, 8, 14, 10),
    percentageColor: sanitizeHexOrEmpty(src.percentageColor !== undefined ? src.percentageColor : fb.percentageColor),
    iconSizePx: clampInt(src.iconSizePx ?? fb.iconSizePx, 16, 26, 20),
    iconStrokeWidth,
    gradientStart: sanitizeHexOrEmpty(src.gradientStart !== undefined ? src.gradientStart : fb.gradientStart),
    gradientMid: sanitizeHexOrEmpty(src.gradientMid !== undefined ? src.gradientMid : fb.gradientMid),
    gradientEnd: sanitizeHexOrEmpty(src.gradientEnd !== undefined ? src.gradientEnd : fb.gradientEnd),
    animationIntensity: VALID_VOL_ANIM.has(src.animationIntensity) ? src.animationIntensity : fb.animationIntensity,
    popoverOrientation: src.popoverOrientation === 'horizontal' ? 'horizontal' : (src.popoverOrientation === 'vertical' ? 'vertical' : defaultOrient),
    popoverHeightPx: clampInt(src.popoverHeightPx ?? fb.popoverHeightPx, 132, 240, 176),
    wheelEnabled: typeof src.wheelEnabled === 'boolean' ? src.wheelEnabled : (fb.wheelEnabled !== false),
    wheelStep: clampInt(src.wheelStep ?? fb.wheelStep, 1, 15, 5)
  };
}

const VALID_LYRICS_LIVING_STYLES = new Set([
  'liquid-fill',
  'kinetic-typography',
  'vocal-bloom',
  'spectral-ink',
  'phonetic-flow',
  'polyphonic-duet'
]);

function makeDefaultLyricsAppearance() {
  return {
    surfaceMode: 'canvas', // 'canvas' | 'immersive' | 'fullscreen'
    bgMode: 'solid', // 'solid' | 'artwork' | 'translucent' | 'environment' | 'custom'
    livingStyle: 'liquid-fill',
    fontFamily: '',
    fontSizePx: 24,
    fontWeight: 600,
    lineHeight: 1.45,
    align: 'left', // 'left' | 'center'
    activeColor: '',
    inactiveColor: '',
    inactiveOpacity: 0.56,
    transitionMs: 180,
    scrimOpacity: 0.86,
    showArtwork: true
  };
}

function normalizeLyricsAppearance(input = {}, base = null) {
  const fb = base || makeDefaultLyricsAppearance();
  const src = input && typeof input === 'object' ? input : {};
  const lhNum = Number(src.lineHeight ?? fb.lineHeight ?? 1.45);
  const opNum = Number(src.inactiveOpacity ?? fb.inactiveOpacity ?? 0.56);
  const scNum = Number(src.scrimOpacity ?? fb.scrimOpacity ?? 0.86);
  return {
    surfaceMode: VALID_LYRICS_SURFACE_MODES.has(src.surfaceMode) ? src.surfaceMode : fb.surfaceMode,
    bgMode: VALID_LYRICS_BG_MODES.has(src.bgMode) ? src.bgMode : fb.bgMode,
    livingStyle: VALID_LYRICS_LIVING_STYLES.has(src.livingStyle) ? src.livingStyle : (fb.livingStyle || 'liquid-fill'),
    fontFamily: String(src.fontFamily !== undefined ? src.fontFamily : (fb.fontFamily || '')).replace(/[;{}<>]/g, '').slice(0, 64),
    fontSizePx: clampInt(src.fontSizePx ?? fb.fontSizePx, 16, 40, 24),
    fontWeight: clampInt(src.fontWeight ?? fb.fontWeight, 400, 800, 600),
    lineHeight: Number.isFinite(lhNum) ? Math.max(1.15, Math.min(2.0, Math.round(lhNum * 20) / 20)) : 1.45,
    align: src.align === 'center' ? 'center' : (src.align === 'left' ? 'left' : fb.align),
    activeColor: sanitizeHexOrEmpty(src.activeColor !== undefined ? src.activeColor : fb.activeColor),
    inactiveColor: sanitizeHexOrEmpty(src.inactiveColor !== undefined ? src.inactiveColor : fb.inactiveColor),
    inactiveOpacity: Number.isFinite(opNum) ? Math.max(0.2, Math.min(0.9, Math.round(opNum * 20) / 20)) : 0.56,
    transitionMs: clampInt(src.transitionMs ?? fb.transitionMs, 0, 420, 180),
    scrimOpacity: Number.isFinite(scNum) ? Math.max(0.35, Math.min(1, Math.round(scNum * 20) / 20)) : 0.86,
    showArtwork: typeof src.showArtwork === 'boolean' ? src.showArtwork : (fb.showArtwork !== false)
  };
}

function makeDefaultMotionPrefs() {
  return {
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
}

function normalizeMotionPrefs(input = {}, base = null) {
  const fb = base || makeDefaultMotionPrefs();
  const src = input && typeof input === 'object' ? input : {};
  const scNum = Number(src.speedScale ?? fb.speedScale ?? 1.0);
  const hsNum = Number(src.hoverScale ?? fb.hoverScale ?? 1.02);
  const psNum = Number(src.pressScale ?? fb.pressScale ?? 0.96);
  const magRaw = src.magneticIntensity ?? fb.magneticIntensity ?? 'subtle';
  const magneticIntensity = ['off', 'subtle', 'expressive'].includes(magRaw) ? magRaw : 'subtle';
  return {
    speedScale: Number.isFinite(scNum) ? Math.max(0.4, Math.min(1.8, Math.round(scNum * 20) / 20)) : 1.0,
    hoverMs: clampInt(src.hoverMs ?? fb.hoverMs, 30, 200, 85),
    pressMs: clampInt(src.pressMs ?? fb.pressMs, 30, 180, 75),
    iconMs: clampInt(src.iconMs ?? fb.iconMs, 40, 240, 120),
    popoverMs: clampInt(src.popoverMs ?? fb.popoverMs, 60, 280, 145),
    panelMs: clampInt(src.panelMs ?? fb.panelMs, 80, 340, 190),
    railMs: clampInt(src.railMs ?? fb.railMs, 80, 340, 200),
    stageMs: clampInt(src.stageMs ?? fb.stageMs, 100, 400, 240),
    hoverScale: Number.isFinite(hsNum) ? Math.max(1.0, Math.min(1.08, Math.round(hsNum * 100) / 100)) : 1.02,
    pressScale: Number.isFinite(psNum) ? Math.max(0.9, Math.min(1.0, Math.round(psNum * 100) / 100)) : 0.96,
    magneticIntensity,
    reactiveSurfaces: typeof src.reactiveSurfaces === 'boolean' ? src.reactiveSurfaces : (fb.reactiveSurfaces !== false)
  };
}

const STAGE_PRESET_MODULES = Object.freeze({
  album: { artwork: true, video: false, lyrics: true, visualizer: false, queue: false, metadata: true, audioShortcuts: true, environment: true },
  video: { artwork: false, video: true, lyrics: true, visualizer: false, queue: false, metadata: true, audioShortcuts: true, environment: true },
  karaoke: { artwork: true, video: false, lyrics: true, visualizer: true, queue: false, metadata: true, audioShortcuts: false, environment: true },
  audio: { artwork: true, video: false, lyrics: false, visualizer: true, queue: true, metadata: true, audioShortcuts: true, environment: true },
  minimal: { artwork: true, video: false, lyrics: false, visualizer: false, queue: false, metadata: true, audioShortcuts: false, environment: false }
});

function makeDefaultStageConfig() {
  return {
    open: false,
    preset: 'album',
    composition: 'balanced',
    visualizerStyle: 'bars',
    orientation: 'horizontal',
    splitRatio: 0.54,
    artworkScale: 1.0,
    surfaceOpacity: 0.96,
    typographyScale: 1.0,
    paletteFromArtwork: false,
    metadataAlign: 'center',
    showContextBadges: true,
    modules: { ...STAGE_PRESET_MODULES.album, related: false, neuralDock: false }
  };
}

function normalizeStageConfig(input = {}, base = null) {
  const fallback = base || makeDefaultStageConfig();
  const src = input && typeof input === 'object' ? input : {};
  const preset = VALID_STAGE_PRESETS.has(src.preset) ? src.preset : (fallback.preset || 'album');
  const composition = VALID_STAGE_COMPOSITIONS.has(src.composition)
    ? src.composition
    : (VALID_STAGE_COMPOSITIONS.has(fallback.composition) ? fallback.composition : 'balanced');
  const presetBase = STAGE_PRESET_MODULES[preset] || STAGE_PRESET_MODULES.album;
  const modSrc = src.modules && typeof src.modules === 'object' ? src.modules : {};
  const baseMods = fallback.modules || presetBase;
  const modules = {
    artwork: typeof modSrc.artwork === 'boolean' ? modSrc.artwork : Boolean(baseMods.artwork),
    video: typeof modSrc.video === 'boolean' ? modSrc.video : Boolean(baseMods.video),
    lyrics: typeof modSrc.lyrics === 'boolean' ? modSrc.lyrics : Boolean(baseMods.lyrics),
    visualizer: typeof modSrc.visualizer === 'boolean' ? modSrc.visualizer : Boolean(baseMods.visualizer),
    queue: typeof modSrc.queue === 'boolean' ? modSrc.queue : Boolean(baseMods.queue),
    metadata: typeof modSrc.metadata === 'boolean' ? modSrc.metadata : (baseMods.metadata !== false),
    audioShortcuts: typeof modSrc.audioShortcuts === 'boolean' ? modSrc.audioShortcuts : Boolean(baseMods.audioShortcuts),
    environment: typeof modSrc.environment === 'boolean' ? modSrc.environment : (baseMods.environment !== false),
    related: typeof modSrc.related === 'boolean' ? modSrc.related : Boolean(baseMods.related),
    neuralDock: typeof modSrc.neuralDock === 'boolean' ? modSrc.neuralDock : Boolean(baseMods.neuralDock)
  };
  const ratioNum = Number(src.splitRatio ?? fallback.splitRatio ?? 0.54);
  const splitRatio = Number.isFinite(ratioNum) ? Math.max(0.28, Math.min(0.75, Math.round(ratioNum * 100) / 100)) : 0.54;
  const artScaleNum = Number(src.artworkScale ?? fallback.artworkScale ?? 1.0);
  const artworkScale = Number.isFinite(artScaleNum) ? Math.max(0.75, Math.min(1.25, Math.round(artScaleNum * 20) / 20)) : 1.0;
  const opNum = Number(src.surfaceOpacity ?? fallback.surfaceOpacity ?? 0.96);
  const surfaceOpacity = Number.isFinite(opNum) ? Math.max(0.55, Math.min(1.0, Math.round(opNum * 20) / 20)) : 0.96;
  const tsNum = Number(src.typographyScale ?? fallback.typographyScale ?? 1.0);
  const typographyScale = Number.isFinite(tsNum) ? Math.max(0.85, Math.min(1.35, Math.round(tsNum * 20) / 20)) : 1.0;
  return {
    open: typeof src.open === 'boolean' ? src.open : Boolean(fallback.open),
    preset,
    composition,
    visualizerStyle: VALID_VISUALIZER_STYLES.has(src.visualizerStyle)
      ? src.visualizerStyle
      : (VALID_VISUALIZER_STYLES.has(fallback.visualizerStyle) ? fallback.visualizerStyle : 'bars'),
    orientation: src.orientation === 'vertical' ? 'vertical' : (src.orientation === 'horizontal' ? 'horizontal' : (fallback.orientation || 'horizontal')),
    splitRatio,
    artworkScale,
    surfaceOpacity,
    typographyScale,
    paletteFromArtwork: typeof src.paletteFromArtwork === 'boolean' ? src.paletteFromArtwork : Boolean(fallback.paletteFromArtwork),
    metadataAlign: src.metadataAlign === 'left' ? 'left' : (src.metadataAlign === 'center' ? 'center' : (fallback.metadataAlign || 'center')),
    showContextBadges: typeof src.showContextBadges === 'boolean' ? src.showContextBadges : (fallback.showContextBadges !== false),
    modules
  };
}

function makeDefaultRailConfig() {
  return {
    itemHeightPx: 40,
    itemGapPx: 4,
    iconSizePx: 18,
    iconStrokeWidth: 1.75,
    itemRadiusPx: 10,
    indicatorStyle: 'pill-bar', // 'pill-bar' | 'full-pill' | 'dot' | 'none'
    animationIntensity: 'expressive', // 'expressive' | 'subtle' | 'off'
    sectionGapPx: 12
  };
}

function normalizeRailConfig(input = {}, base = null) {
  const fb = base || makeDefaultRailConfig();
  const src = input && typeof input === 'object' ? input : {};
  const sw = Number(src.iconStrokeWidth ?? fb.iconStrokeWidth ?? 1.75);
  const iconStrokeWidth = Number.isFinite(sw) ? Math.max(1.4, Math.min(2.4, Math.round(sw * 20) / 20)) : 1.75;
  const indicatorStyle = ['pill-bar', 'full-pill', 'dot', 'none'].includes(src.indicatorStyle)
    ? src.indicatorStyle
    : (fb.indicatorStyle || 'pill-bar');
  const animationIntensity = ['expressive', 'subtle', 'off'].includes(src.animationIntensity)
    ? src.animationIntensity
    : (fb.animationIntensity || 'expressive');
  return {
    itemHeightPx: clampInt(src.itemHeightPx ?? fb.itemHeightPx, 34, 52, 40),
    itemGapPx: clampInt(src.itemGapPx ?? fb.itemGapPx, 2, 10, 4),
    iconSizePx: clampInt(src.iconSizePx ?? fb.iconSizePx, 16, 24, 18),
    iconStrokeWidth,
    itemRadiusPx: clampInt(src.itemRadiusPx ?? fb.itemRadiusPx, 6, 16, 10),
    indicatorStyle,
    animationIntensity,
    sectionGapPx: clampInt(src.sectionGapPx ?? fb.sectionGapPx, 8, 22, 12)
  };
}

function makeDefaultCornerPreviewConfig() {
  return {
    position: 'bottom-right', // 'bottom-right' | 'bottom-left' | 'top-right'
    size: 'standard', // 'compact' | 'standard' | 'large'
    placementBehavior: 'floating' // 'floating' | 'reserved-inset'
  };
}

function normalizeCornerPreviewConfig(input = {}, base = null) {
  const fb = base || makeDefaultCornerPreviewConfig();
  const src = input && typeof input === 'object' ? input : {};
  return {
    position: ['bottom-right', 'bottom-left', 'top-right'].includes(src.position) ? src.position : (fb.position || 'bottom-right'),
    size: ['compact', 'standard', 'large'].includes(src.size) ? src.size : (fb.size || 'standard'),
    placementBehavior: ['floating', 'reserved-inset'].includes(src.placementBehavior) ? src.placementBehavior : (fb.placementBehavior || 'floating')
  };
}

function makeDefaultHeaderConfig() {
  return {
    heightPx: 60,
    gapPx: 12,
    searchHeightPx: 40,
    searchRadiusPx: 12,
    overflowSizePx: 36,
    overflowPosition: 'left', // 'left' | 'right'
    castVisible: false,
    castPlacement: 'deck', // 'deck' | 'header' | 'devices-menu' | 'context-menu' | 'hidden'
    castPosition: 'right', // 'left' | 'right'
    accountPosition: 'right', // 'left' | 'right'
    orderPreset: 'retune-default' // 'retune-default' | 'search-first' | 'classic-right'
  };
}

function normalizeHeaderConfig(input = {}, base = null) {
  const fb = base || makeDefaultHeaderConfig();
  const src = input && typeof input === 'object' ? input : {};
  const preset = ['retune-default', 'search-first', 'classic-right'].includes(src.orderPreset)
    ? src.orderPreset
    : (fb.orderPreset || 'retune-default');
  let castPlacement = VALID_CAST_PLACEMENTS.has(src.castPlacement)
    ? src.castPlacement
    : (VALID_CAST_PLACEMENTS.has(fb.castPlacement) ? fb.castPlacement : 'deck');
  if (!src.castPlacement && src.castVisible === false && !base) {
    castPlacement = 'hidden';
  }
  const castVisible = castPlacement === 'header';
  return {
    heightPx: clampInt(src.heightPx ?? fb.heightPx, 48, 76, 60),
    gapPx: clampInt(src.gapPx ?? fb.gapPx, 6, 20, 12),
    searchHeightPx: clampInt(src.searchHeightPx ?? fb.searchHeightPx, 34, 48, 40),
    searchRadiusPx: clampInt(src.searchRadiusPx ?? fb.searchRadiusPx, 6, 24, 12),
    overflowSizePx: clampInt(src.overflowSizePx ?? fb.overflowSizePx, 30, 44, 36),
    overflowPosition: src.overflowPosition === 'right' ? 'right' : (src.overflowPosition === 'left' ? 'left' : fb.overflowPosition),
    castVisible,
    castPlacement,
    castPosition: src.castPosition === 'left' ? 'left' : (src.castPosition === 'right' ? 'right' : fb.castPosition),
    accountPosition: src.accountPosition === 'left' ? 'left' : (src.accountPosition === 'right' ? 'right' : fb.accountPosition),
    orderPreset: preset
  };
}

function makeDefaultCanvasConfig() {
  return {
    layoutArchitecture: 'signature',
    railExpanded: false,
    railWidthPx: 244,
    railPosition: 'left',
    navItems: DEFAULT_CANVAS_NAV_ITEMS.map((item) => ({ ...item })),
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
    deckModules: DEFAULT_CANVAS_DECK_MODULES.map((m) => ({ ...m })),
    header: makeDefaultHeaderConfig(),
    rail: makeDefaultRailConfig(),
    cornerPreview: makeDefaultCornerPreviewConfig()
  };
}

function makeDefaultContentVisibility() {
  return {
    categories: { ...DEFAULT_CONTENT_VISIBILITY },
    hiddenShelves: []
  };
}

function makeDefaultStudioLayout() {
  return {
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    regions: {},
    elementRules: [],
    density: 'comfortable',
    canvas: makeDefaultCanvasConfig(),
    contentVisibility: makeDefaultContentVisibility(),
    stage: makeDefaultStageConfig(),
    volumeControl: makeDefaultVolumeControl(),
    lyricsAppearance: makeDefaultLyricsAppearance(),
    motionPrefs: makeDefaultMotionPrefs()
  };
}

function normalizeCanvasConfig(input = {}, base = null) {
  const fallback = base || makeDefaultCanvasConfig();
  const src = input && typeof input === 'object' ? input : {};
  const nextDensity = VALID_DECK_DENSITIES.has(src.deckDensity) ? src.deckDensity : fallback.deckDensity;
  const defaultDeckH = nextDensity === 'compact' ? 72 : 92;
  const nextArtworkMode = VALID_ARTWORK_MODES.has(src.artworkMode) ? src.artworkMode : (fallback.artworkMode || 'integrated');
  const nextPlaybackPres = VALID_PLAYBACK_PRESENTATIONS.has(src.playbackPresentation)
    ? src.playbackPresentation
    : (fallback.playbackPresentation || 'stay-in-browse');
  const nextShelfHeaderLayout = VALID_SHELF_HEADER_LAYOUTS.has(src.shelfHeaderLayout)
    ? src.shelfHeaderLayout
    : (fallback.shelfHeaderLayout || 'grouped-right');
  const contentDensity = VALID_CONTENT_DENSITIES.has(src.contentDensity) ? src.contentDensity : (fallback.contentDensity || 'balanced');
  const material = VALID_MATERIALS.has(src.material) ? src.material : (fallback.material || 'matte');
  return {
    layoutArchitecture: VALID_LAYOUT_ARCHITECTURES.has(src.layoutArchitecture)
      ? src.layoutArchitecture
      : (VALID_LAYOUT_ARCHITECTURES.has(fallback.layoutArchitecture) ? fallback.layoutArchitecture : 'signature'),
    railExpanded: typeof src.railExpanded === 'boolean' ? src.railExpanded : fallback.railExpanded,
    railWidthPx: clampInt(src.railWidthPx ?? fallback.railWidthPx, 200, 340, 244),
    railPosition: src.railPosition === 'right' ? 'right' : (src.railPosition === 'left' ? 'left' : fallback.railPosition),
    navItems: src.navItems ? normalizeNavItems(src.navItems) : normalizeNavItems(fallback.navItems),
    canvasMarginPx: clampInt(src.canvasMarginPx ?? fallback.canvasMarginPx, 0, 24, 10),
    canvasRadiusPx: clampInt(src.canvasRadiusPx ?? fallback.canvasRadiusPx, 0, 24, 14),
    canvasSurface: VALID_SURFACES.has(src.canvasSurface) ? src.canvasSurface : fallback.canvasSurface,
    canvasBorder: VALID_BORDERS.has(src.canvasBorder) ? src.canvasBorder : fallback.canvasBorder,
    material,
    contentWidthMode: VALID_WIDTH_MODES.has(src.contentWidthMode) ? src.contentWidthMode : fallback.contentWidthMode,
    contentDensity,
    densityHeaderGapPx: clampInt(src.densityHeaderGapPx ?? fallback.densityHeaderGapPx, 4, 28, 10),
    densityChipGapPx: clampInt(src.densityChipGapPx ?? fallback.densityChipGapPx, 6, 36, 16),
    densitySectionGapPx: clampInt(src.densitySectionGapPx ?? fallback.densitySectionGapPx, 16, 56, 28),
    densityRowHeightPx: clampInt(src.densityRowHeightPx ?? fallback.densityRowHeightPx, 44, 68, 54),
    densityCardGapPx: clampInt(src.densityCardGapPx ?? fallback.densityCardGapPx, 10, 32, 18),
    artworkMode: nextArtworkMode,
    playbackPresentation: nextPlaybackPres,
    shelfHeaderLayout: nextShelfHeaderLayout,
    deckMode: VALID_DECK_MODES.has(src.deckMode) ? src.deckMode : fallback.deckMode,
    deckDensity: nextDensity,
    deckHeightPx: clampInt(src.deckHeightPx ?? fallback.deckHeightPx, 60, 116, defaultDeckH),
    deckTimelinePos: VALID_TIMELINE_POS.has(src.deckTimelinePos) ? src.deckTimelinePos : fallback.deckTimelinePos,
    deckModules: src.deckModules ? normalizeDeckModules(src.deckModules) : normalizeDeckModules(fallback.deckModules),
    header: normalizeHeaderConfig(src.header, fallback.header),
    rail: normalizeRailConfig(src.rail, fallback.rail),
    cornerPreview: normalizeCornerPreviewConfig(src.cornerPreview, fallback.cornerPreview)
  };
}

function normalizeContentVisibility(input = {}, base = null) {
  const fallback = base || makeDefaultContentVisibility();
  const src = input && typeof input === 'object' ? input : {};
  const catsSrc = src.categories && typeof src.categories === 'object' ? src.categories : {};
  const categories = { ...DEFAULT_CONTENT_VISIBILITY, ...(fallback.categories || {}) };
  for (const key of Object.keys(DEFAULT_CONTENT_VISIBILITY)) {
    if (typeof catsSrc[key] === 'boolean') {
      categories[key] = catsSrc[key];
    }
  }
  const hiddenInput = Array.isArray(src.hiddenShelves) ? src.hiddenShelves : fallback.hiddenShelves;
  const hiddenShelves = [];
  const seenIds = new Set();
  for (const shelf of hiddenInput || []) {
    if (!shelf || typeof shelf !== 'object') continue;
    const id = String(shelf.id || '').trim().slice(0, 120);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    hiddenShelves.push({
      id,
      label: String(shelf.label || 'Hidden section').trim().slice(0, 96),
      route: String(shelf.route || '').trim().slice(0, 120),
      tagName: String(shelf.tagName || '').trim().slice(0, 64),
      hiddenAt: Number(shelf.hiddenAt) || Date.now()
    });
  }
  return { categories, hiddenShelves };
}

function normalizeStudioLayout(input = {}, base = null) {
  const defaults = base ? normalizeStudioLayout(base, null) : makeDefaultStudioLayout();
  const src = input && typeof input === 'object' ? input : {};
  return {
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    regions: src.regions && typeof src.regions === 'object' && !Array.isArray(src.regions)
      ? JSON.parse(JSON.stringify(src.regions))
      : JSON.parse(JSON.stringify(defaults.regions || {})),
    elementRules: Array.isArray(src.elementRules)
      ? src.elementRules.filter((r) => r && typeof r === 'object' && r.selector).slice(0, 120)
      : JSON.parse(JSON.stringify(defaults.elementRules || [])),
    density: src.density === 'compact' || src.density === 'spacious' ? src.density : defaults.density,
    canvas: normalizeCanvasConfig(src.canvas, defaults.canvas),
    contentVisibility: normalizeContentVisibility(src.contentVisibility, defaults.contentVisibility),
    stage: normalizeStageConfig(src.stage, defaults.stage),
    volumeControl: normalizeVolumeControl(src.volumeControl, defaults.volumeControl),
    lyricsAppearance: normalizeLyricsAppearance(src.lyricsAppearance, defaults.lyricsAppearance),
    motionPrefs: normalizeMotionPrefs(src.motionPrefs, defaults.motionPrefs)
  };
}

function validateLayoutPackage(rawInput) {
  let parsed;
  try {
    parsed = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
  } catch {
    return { ok: false, error: 'Invalid JSON in Retune layout package.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Layout package root must be a JSON object.' };
  }
  if (parsed.schema && parsed.schema !== LAYOUT_PACKAGE_SCHEMA) {
    return { ok: false, error: `Unsupported layout schema "${parsed.schema}".` };
  }
  const layoutSrc = parsed.studioLayout || parsed.layout || parsed;
  if (!layoutSrc || typeof layoutSrc !== 'object') {
    return { ok: false, error: 'Missing studioLayout definition.' };
  }
  return {
    ok: true,
    name: String(parsed.name || 'Imported Canvas Layout').trim().slice(0, 64),
    adapterId: String(parsed.adapterId || 'youtube-music'),
    layoutPreset: String(parsed.layoutPreset || 'retune-canvas'),
    studioLayout: normalizeStudioLayout(layoutSrc)
  };
}

module.exports = {
  LAYOUT_SCHEMA_VERSION,
  LAYOUT_PACKAGE_SCHEMA,
  DEFAULT_CANVAS_NAV_ITEMS,
  DEFAULT_CANVAS_DECK_MODULES,
  DEFAULT_CONTENT_VISIBILITY,
  STAGE_PRESET_MODULES,
  VALID_SHELF_HEADER_LAYOUTS,
  VALID_LAYOUT_ARCHITECTURES,
  VALID_VISUALIZER_STYLES,
  VALID_MATERIALS,
  VALID_CAST_PLACEMENTS,
  makeDefaultCanvasConfig,
  makeDefaultContentVisibility,
  makeDefaultStageConfig,
  makeDefaultVolumeControl,
  makeDefaultLyricsAppearance,
  makeDefaultMotionPrefs,
  makeDefaultHeaderConfig,
  makeDefaultRailConfig,
  makeDefaultCornerPreviewConfig,
  makeDefaultStudioLayout,
  normalizeCanvasConfig,
  normalizeHeaderConfig,
  normalizeRailConfig,
  normalizeCornerPreviewConfig,
  normalizeContentVisibility,
  normalizeStageConfig,
  normalizeVolumeControl,
  normalizeLyricsAppearance,
  normalizeMotionPrefs,
  normalizeStudioLayout,
  validateLayoutPackage
};
