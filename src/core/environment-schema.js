'use strict';

/**
 * Retune Declarative Environment & Scene Schema v1 (src/core/environment-schema.js)
 *
 * Strictly separates the AETHER Environment dimension from Layout, Theme, and Motion:
 * - Zero arbitrary executable JavaScript inside scenes
 * - Strictly bounded layers, particle counts, blur/opacity/speed ranges & resource budgets
 * - Safe Pure OLED disabled default (`enabled: false`) with zero animation loops or allocs
 */

const ENVIRONMENT_SCHEMA_VERSION = 1;
const ENVIRONMENT_PACKAGE_SCHEMA = 'retune.environment.v1';

const MAX_SCENE_LAYERS = 6;
const MAX_SCENE_PARTICLES = 240;

const VALID_PRESET_IDS = new Set([
  'pure-oled',
  'sakura',
  'deep-space',
  'rainfall',
  'album-world',
  'audio-reactive',
  'spectral-bloom',
  'aurora-glass',
  'liquid-spectrum',
  'euphoria-prismatic',
  'resonance-psychedelic',
  'syllable-aurora',
  'custom'
]);

const VALID_BG_TYPES = new Set(['none', 'solid', 'artwork', 'local-image', 'local-video', 'procedural']);
const VALID_BG_FIT = new Set(['cover', 'contain', 'fill']);
const VALID_LAYER_KINDS = new Set([
  'petals', 'stars', 'rain', 'snow', 'particles', 'audio-field', 'aurora-ribbons',
  'liquid-mesh', 'spectral-bloom', 'prismatic-caustics', 'harmonic-rings',
  'vocal-spectral-ribbons', 'bass-geometry-pulse', 'drum-transient-bloom', 'harmonic-chroma-field'
]);
const VALID_BLEND_MODES = new Set(['normal', 'screen', 'lighten', 'plus-lighter']);
const VALID_QUALITY_PRESETS = new Set(['low', 'balanced', 'high']);
const VALID_AUDIO_BANDS = new Set(['amplitude', 'bass', 'midrange', 'treble', 'spectrum']);

const FORBIDDEN_SCENE_KEYS = new Set([
  'script',
  'scripts',
  'code',
  'js',
  'eval',
  'html',
  'absolutePath',
  'filePath',
  'sourcePath',
  'cookies',
  'token',
  'password',
  'credentials'
]);

function clampNum(val, min, max, fallback, decimals = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(min, Math.min(max, n));
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

function sanitizeHexColor(val, fallback = '#000000') {
  const s = String(val || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s) || /^#[0-9a-fA-F]{3}$/.test(s)) return s;
  return fallback;
}

function makeDefaultRegions() {
  return {
    appBackground: true,
    navigationRail: false,
    contentCanvas: true,
    playbackDeck: false,
    contextPanel: false,
    cinematicStage: true,
    miniPlayer: false
  };
}

function makeDefaultLayer(kind = 'petals', idx = 0) {
  const safeKind = VALID_LAYER_KINDS.has(kind) ? kind : 'particles';
  const defaultsByKind = {
    petals: { name: 'Sakura Petals', count: 38, speed: 0.9, scale: 1.0, opacity: 0.72, directionDeg: 18, color: '#ffb7d5', secondaryColor: '#ff7eb6', depthParallax: 0.55, glow: 0.15, blendMode: 'screen' },
    stars: { name: 'Starfield', count: 110, speed: 0.45, scale: 1.0, opacity: 0.85, directionDeg: 0, color: '#e8f1ff', secondaryColor: '#8fbfff', depthParallax: 0.8, glow: 0.2, blendMode: 'screen' },
    rain: { name: 'Rainfall', count: 95, speed: 1.45, scale: 1.0, opacity: 0.58, directionDeg: 10, color: '#9cd8ff', secondaryColor: '#5ea7ff', depthParallax: 0.4, glow: 0.08, blendMode: 'screen' },
    snow: { name: 'Snowfall', count: 60, speed: 0.65, scale: 1.0, opacity: 0.72, directionDeg: 6, color: '#f4f8ff', secondaryColor: '#c7dcff', depthParallax: 0.5, glow: 0.1, blendMode: 'screen' },
    particles: { name: 'Ambient Dust', count: 48, speed: 0.55, scale: 1.0, opacity: 0.55, directionDeg: -20, color: '#00e5ff', secondaryColor: '#7c5cff', depthParallax: 0.45, glow: 0.25, blendMode: 'screen' },
    'audio-field': { name: 'Audio Resonance', count: 64, speed: 1.0, scale: 1.0, opacity: 0.75, directionDeg: 0, color: '#00e5ff', secondaryColor: '#ff4d94', depthParallax: 0.35, glow: 0.4, blendMode: 'screen' },
    'spectral-bloom': { name: 'Spectral Bloom', count: 36, speed: 0.75, scale: 1.0, opacity: 0.68, directionDeg: 0, color: '#d8b66a', secondaryColor: '#7c5cff', depthParallax: 0.4, glow: 0.45, blendMode: 'screen' },
    'aurora-ribbons': { name: 'Aurora Ribbons', count: 16, speed: 0.5, scale: 1.1, opacity: 0.62, directionDeg: 14, color: '#5eead4', secondaryColor: '#818cf8', depthParallax: 0.5, glow: 0.35, blendMode: 'screen' },
    'liquid-mesh': { name: 'Liquid Spectrum', count: 14, speed: 0.65, scale: 1.05, opacity: 0.64, directionDeg: -12, color: '#f3dda4', secondaryColor: '#a78bfa', depthParallax: 0.45, glow: 0.4, blendMode: 'screen' },
    'prismatic-caustics': { name: 'Prismatic Caustics', count: 18, speed: 0.72, scale: 1.1, opacity: 0.68, directionDeg: 8, color: '#d8b66a', secondaryColor: '#a78bfa', depthParallax: 0.45, glow: 0.42, blendMode: 'screen' },
    'harmonic-rings': { name: 'Harmonic Rings', count: 24, speed: 0.8, scale: 1.0, opacity: 0.6, directionDeg: 0, color: '#f3dda4', secondaryColor: '#5eead4', depthParallax: 0.35, glow: 0.4, blendMode: 'screen' },
    'vocal-spectral-ribbons': { name: 'Vocal Spectral Ribbons', count: 12, speed: 0.78, scale: 1.08, opacity: 0.66, directionDeg: 0, color: '#e6c278', secondaryColor: '#f472b6', depthParallax: 0.4, glow: 0.48, blendMode: 'screen' },
    'bass-geometry-pulse': { name: 'Bass Geometry Pulse', count: 16, speed: 0.65, scale: 1.05, opacity: 0.62, directionDeg: 0, color: '#a78bfa', secondaryColor: '#38bdf8', depthParallax: 0.35, glow: 0.4, blendMode: 'screen' },
    'drum-transient-bloom': { name: 'Drum Transient Bloom', count: 20, speed: 0.9, scale: 1.0, opacity: 0.58, directionDeg: 0, color: '#5eead4', secondaryColor: '#f3dda4', depthParallax: 0.45, glow: 0.45, blendMode: 'screen' },
    'harmonic-chroma-field': { name: 'Harmonic Chroma Field', count: 18, speed: 0.6, scale: 1.1, opacity: 0.54, directionDeg: 10, color: '#d8b66a', secondaryColor: '#7c5cff', depthParallax: 0.5, glow: 0.38, blendMode: 'screen' }
  };
  const d = defaultsByKind[safeKind] || defaultsByKind.particles;
  return {
    id: `${safeKind}-${idx + 1}`,
    kind: safeKind,
    name: d.name,
    enabled: true,
    count: d.count,
    speed: d.speed,
    scale: d.scale,
    opacity: d.opacity,
    directionDeg: d.directionDeg,
    color: d.color,
    secondaryColor: d.secondaryColor,
    depthParallax: d.depthParallax,
    glow: d.glow,
    blendMode: d.blendMode
  };
}

const ENVIRONMENT_PRESETS = Object.freeze({
  'pure-oled': {
    id: 'pure-oled',
    name: 'Pure OLED',
    description: 'True neutral OLED black with zero background effects, zero animations, and zero GPU overhead.',
    config: {
      enabled: false,
      presetId: 'pure-oled',
      background: {
        type: 'none',
        color: '#000000',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 0,
        brightness: 1,
        blurPx: 0,
        saturation: 1,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [],
      canvasScrimOpacity: 0.94,
      audioReactivity: { enabled: false, band: 'bass', sensitivity: 1.0, smoothing: 0.78, responseSpeed: 1.0, intensity: 0.65, maxAmplitude: 1.0 }
    }
  },
  sakura: {
    id: 'sakura',
    name: 'Sakura',
    description: 'Gently drifting cherry blossom petals with breeze sway on deep twilight obsidian.',
    config: {
      enabled: true,
      presetId: 'sakura',
      background: {
        type: 'procedural',
        color: '#060409',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 0.85,
        brightness: 0.95,
        blurPx: 0,
        saturation: 1,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [makeDefaultLayer('petals', 0)],
      canvasScrimOpacity: 0.38,
      audioReactivity: { enabled: false, band: 'amplitude', sensitivity: 0.9, smoothing: 0.8, responseSpeed: 0.9, intensity: 0.35, maxAmplitude: 0.85 }
    }
  },
  'deep-space': {
    id: 'deep-space',
    name: 'Deep Space',
    description: 'Restrained multi-depth parallax starfield on true black without forced nebula glare.',
    config: {
      enabled: true,
      presetId: 'deep-space',
      background: {
        type: 'solid',
        color: '#000002',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 1,
        brightness: 1,
        blurPx: 0,
        saturation: 1,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [makeDefaultLayer('stars', 0)],
      canvasScrimOpacity: 0.40,
      audioReactivity: { enabled: false, band: 'amplitude', sensitivity: 0.85, smoothing: 0.82, responseSpeed: 0.8, intensity: 0.3, maxAmplitude: 0.8 }
    }
  },
  rainfall: {
    id: 'rainfall',
    name: 'Rainfall',
    description: 'Calm diagonal rain streaks with configurable speed, wind angle, and subtle surface sheen.',
    config: {
      enabled: true,
      presetId: 'rainfall',
      background: {
        type: 'solid',
        color: '#03050a',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 0.95,
        brightness: 0.9,
        blurPx: 0,
        saturation: 1,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [makeDefaultLayer('rain', 0)],
      canvasScrimOpacity: 0.38,
      audioReactivity: { enabled: false, band: 'treble', sensitivity: 0.95, smoothing: 0.75, responseSpeed: 1.0, intensity: 0.4, maxAmplitude: 0.9 }
    }
  },
  'album-world': {
    id: 'album-world',
    name: 'Album World',
    description: 'Softly diffused backdrop derived from the active track artwork with configurable blur & contrast scrim.',
    config: {
      enabled: true,
      presetId: 'album-world',
      background: {
        type: 'artwork',
        color: '#05060a',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1.12,
        opacity: 0.56,
        brightness: 0.62,
        blurPx: 44,
        saturation: 1.08,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [],
      canvasScrimOpacity: 0.68,
      audioReactivity: { enabled: false, band: 'amplitude', sensitivity: 1.0, smoothing: 0.8, responseSpeed: 1.0, intensity: 0.45, maxAmplitude: 0.9 }
    }
  },
  'audio-reactive': {
    id: 'audio-reactive',
    name: 'Audio Reactive',
    description: 'Responsive frequency-band visual environment driven through RetuneAudioEngine with clean non-reactive fallback.',
    config: {
      enabled: true,
      presetId: 'audio-reactive',
      background: {
        type: 'solid',
        color: '#020408',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 1,
        brightness: 1,
        blurPx: 0,
        saturation: 1,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [makeDefaultLayer('audio-field', 0)],
      canvasScrimOpacity: 0.72,
      audioReactivity: { enabled: true, band: 'bass', sensitivity: 1.15, smoothing: 0.74, responseSpeed: 1.1, intensity: 0.78, maxAmplitude: 1.0 }
    }
  },
  'spectral-bloom': {
    id: 'spectral-bloom',
    name: 'Spectral Bloom',
    description: 'Luminous harmonic rings and soft artwork-tinted spectrum halos calibrated for pure OLED contrast.',
    config: {
      enabled: true,
      presetId: 'spectral-bloom',
      background: {
        type: 'procedural',
        color: '#030408',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 0.88,
        brightness: 0.96,
        blurPx: 0,
        saturation: 1,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [makeDefaultLayer('spectral-bloom', 0)],
      canvasScrimOpacity: 0.56,
      audioReactivity: { enabled: true, band: 'amplitude', sensitivity: 1.05, smoothing: 0.78, responseSpeed: 1.0, intensity: 0.72, maxAmplitude: 0.95 }
    }
  },
  'aurora-glass': {
    id: 'aurora-glass',
    name: 'Aurora Glass',
    description: 'Flowing silk aurora ribbons over deep carbon glass with low-frequency motion reactivity.',
    config: {
      enabled: true,
      presetId: 'aurora-glass',
      background: {
        type: 'procedural',
        color: '#02050a',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 0.9,
        brightness: 0.95,
        blurPx: 0,
        saturation: 1,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [makeDefaultLayer('aurora-ribbons', 0)],
      canvasScrimOpacity: 0.56,
      audioReactivity: { enabled: true, band: 'bass', sensitivity: 1.0, smoothing: 0.82, responseSpeed: 0.85, intensity: 0.62, maxAmplitude: 0.9 }
    }
  },
  'euphoria-prismatic': {
    id: 'euphoria-prismatic',
    name: 'Euphoria Prismatic',
    description: 'Flagship multi-harmonic caustic light ribbons & audio-reactive frequency halos tuned for clear foreground legibility.',
    config: {
      enabled: true,
      presetId: 'euphoria-prismatic',
      background: {
        type: 'procedural',
        color: '#040308',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 0.92,
        brightness: 0.98,
        blurPx: 0,
        saturation: 1.06,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [makeDefaultLayer('prismatic-caustics', 0), makeDefaultLayer('harmonic-rings', 1)],
      canvasScrimOpacity: 0.54,
      audioReactivity: { enabled: true, band: 'bass', sensitivity: 1.15, smoothing: 0.76, responseSpeed: 1.0, intensity: 0.76, maxAmplitude: 0.96 }
    }
  },
  'liquid-spectrum': {
    id: 'liquid-spectrum',
    name: 'Liquid Spectrum',
    description: 'Slowly morphing champagne & prism light pools driven by gentle harmonic transients.',
    config: {
      enabled: true,
      presetId: 'liquid-spectrum',
      background: {
        type: 'procedural',
        color: '#040407',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 0.9,
        brightness: 0.94,
        blurPx: 0,
        saturation: 1,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [makeDefaultLayer('liquid-mesh', 0)],
      canvasScrimOpacity: 0.56,
      audioReactivity: { enabled: true, band: 'midrange', sensitivity: 1.08, smoothing: 0.76, responseSpeed: 1.0, intensity: 0.68, maxAmplitude: 0.95 }
    }
  },
  'resonance-psychedelic': {
    id: 'resonance-psychedelic',
    name: 'Resonance Psychedelic',
    description: 'Stem-reactive vocal ribbons, bass geometry, drum transients, and harmonic chroma fields grounded on deep OLED black.',
    config: {
      enabled: true,
      presetId: 'resonance-psychedelic',
      background: {
        type: 'procedural',
        color: '#020205',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 0.92,
        brightness: 0.96,
        blurPx: 0,
        saturation: 1.04,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [
        makeDefaultLayer('vocal-spectral-ribbons', 0),
        makeDefaultLayer('bass-geometry-pulse', 1),
        makeDefaultLayer('drum-transient-bloom', 2),
        makeDefaultLayer('harmonic-chroma-field', 3)
      ],
      canvasScrimOpacity: 0.58,
      audioReactivity: { enabled: true, band: 'spectrum', sensitivity: 1.12, smoothing: 0.74, responseSpeed: 1.05, intensity: 0.74, maxAmplitude: 0.95 }
    }
  },
  'syllable-aurora': {
    id: 'syllable-aurora',
    name: 'Syllable Vocal Aurora',
    description: 'Vocal-ribboned deep OLED black sanctuary crafted for crisp word-by-word & polyphonic Living Lyrics legibility.',
    config: {
      enabled: true,
      presetId: 'syllable-aurora',
      background: {
        type: 'procedural',
        color: '#020306',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 0.9,
        brightness: 0.94,
        blurPx: 0,
        saturation: 1.02,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [
        makeDefaultLayer('vocal-spectral-ribbons', 0),
        makeDefaultLayer('aurora-ribbons', 1)
      ],
      canvasScrimOpacity: 0.68,
      audioReactivity: { enabled: true, band: 'midrange', sensitivity: 1.1, smoothing: 0.78, responseSpeed: 0.95, intensity: 0.68, maxAmplitude: 0.92 }
    }
  },
  custom: {
    id: 'custom',
    name: 'Custom Scene',
    description: 'User-composed scene layers, local backgrounds, region assignments, and reactive rules.',
    config: {
      enabled: true,
      presetId: 'custom',
      background: {
        type: 'solid',
        color: '#030408',
        fit: 'cover',
        positionX: 50,
        positionY: 50,
        scale: 1,
        opacity: 0.92,
        brightness: 0.9,
        blurPx: 0,
        saturation: 1,
        playbackSpeed: 1,
        loop: true,
        localAsset: null
      },
      layers: [makeDefaultLayer('particles', 0)],
      canvasScrimOpacity: 0.74,
      audioReactivity: { enabled: false, band: 'amplitude', sensitivity: 1.0, smoothing: 0.78, responseSpeed: 1.0, intensity: 0.65, maxAmplitude: 1.0 }
    }
  }
});

function makeDefaultEnvironmentConfig() {
  const pure = ENVIRONMENT_PRESETS['pure-oled'].config;
  return {
    schemaVersion: ENVIRONMENT_SCHEMA_VERSION,
    enabled: false,
    presetId: 'pure-oled',
    background: { ...pure.background },
    layers: [],
    regions: makeDefaultRegions(),
    canvasScrimOpacity: pure.canvasScrimOpacity,
    audioReactivity: { ...pure.audioReactivity },
    performance: {
      quality: 'balanced',
      fpsCap: 60,
      maxParticles: 140,
      resolutionScale: 1,
      pauseWhenHidden: true,
      respectReducedMotion: true
    }
  };
}

function normalizeLocalAssetMeta(rawAsset) {
  if (!rawAsset || typeof rawAsset !== 'object' || Array.isArray(rawAsset)) return null;
  const assetId = String(rawAsset.assetId || '').trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80);
  if (!assetId || assetId.includes('..')) return null;
  const kind = rawAsset.kind === 'video' ? 'video' : (rawAsset.kind === 'image' ? 'image' : null);
  if (!kind) return null;
  return {
    assetId,
    kind,
    mime: String(rawAsset.mime || (kind === 'video' ? 'video/mp4' : 'image/png')).slice(0, 64),
    filename: String(rawAsset.filename || assetId).replace(/[\\/]/g, '').slice(0, 120),
    bytes: clampNum(rawAsset.bytes || 0, 0, 100 * 1024 * 1024, 0, 0),
    sha256: String(rawAsset.sha256 || '').replace(/[^a-fA-F0-9]/g, '').slice(0, 64)
  };
}

function normalizeEnvironmentLayer(rawLayer = {}, idx = 0) {
  const src = rawLayer && typeof rawLayer === 'object' ? rawLayer : {};
  const kind = VALID_LAYER_KINDS.has(src.kind) ? src.kind : 'particles';
  const def = makeDefaultLayer(kind, idx);
  return {
    id: String(src.id || def.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || def.id,
    kind,
    name: String(src.name || def.name).trim().slice(0, 48) || def.name,
    enabled: src.enabled !== false,
    count: Math.round(clampNum(src.count ?? def.count, 4, MAX_SCENE_PARTICLES, def.count, 0)),
    speed: clampNum(src.speed ?? def.speed, 0.05, 4, def.speed, 2),
    scale: clampNum(src.scale ?? def.scale, 0.3, 3, def.scale, 2),
    opacity: clampNum(src.opacity ?? def.opacity, 0, 1, def.opacity, 2),
    directionDeg: Math.round(clampNum(src.directionDeg ?? def.directionDeg, -180, 180, def.directionDeg, 0)),
    color: sanitizeHexColor(src.color, def.color),
    secondaryColor: sanitizeHexColor(src.secondaryColor, def.secondaryColor),
    depthParallax: clampNum(src.depthParallax ?? def.depthParallax, 0, 1, def.depthParallax, 2),
    glow: clampNum(src.glow ?? def.glow, 0, 1, def.glow, 2),
    blendMode: VALID_BLEND_MODES.has(src.blendMode) ? src.blendMode : def.blendMode
  };
}

function normalizeEnvironmentConfig(input = {}, base = null) {
  const fallback = base ? normalizeEnvironmentConfig(base, null) : makeDefaultEnvironmentConfig();
  const src = input && typeof input === 'object' ? input : {};
  const presetId = VALID_PRESET_IDS.has(src.presetId) ? src.presetId : fallback.presetId;
  const bgSrc = src.background && typeof src.background === 'object' ? src.background : {};
  const baseBg = fallback.background;

  const regSrc = src.regions && typeof src.regions === 'object' ? src.regions : {};
  const baseReg = fallback.regions || makeDefaultRegions();
  const regions = {};
  for (const k of Object.keys(makeDefaultRegions())) {
    regions[k] = typeof regSrc[k] === 'boolean' ? regSrc[k] : Boolean(baseReg[k]);
  }

  const arSrc = src.audioReactivity && typeof src.audioReactivity === 'object' ? src.audioReactivity : {};
  const baseAr = fallback.audioReactivity;

  const pfSrc = src.performance && typeof src.performance === 'object' ? src.performance : {};
  const basePf = fallback.performance;

  const rawLayers = Array.isArray(src.layers) ? src.layers : fallback.layers;
  const layers = rawLayers.slice(0, MAX_SCENE_LAYERS).map((l, idx) => normalizeEnvironmentLayer(l, idx));

  const nextLocalAsset =
    bgSrc.localAsset === null
      ? null
      : (bgSrc.localAsset !== undefined ? normalizeLocalAssetMeta(bgSrc.localAsset) : normalizeLocalAssetMeta(baseBg.localAsset));

  const bgType = VALID_BG_TYPES.has(bgSrc.type) ? bgSrc.type : baseBg.type;

  return {
    schemaVersion: ENVIRONMENT_SCHEMA_VERSION,
    enabled: typeof src.enabled === 'boolean' ? src.enabled : fallback.enabled,
    presetId,
    background: {
      type: bgType,
      color: sanitizeHexColor(bgSrc.color, baseBg.color),
      fit: VALID_BG_FIT.has(bgSrc.fit) ? bgSrc.fit : baseBg.fit,
      positionX: Math.round(clampNum(bgSrc.positionX ?? baseBg.positionX, 0, 100, 50, 0)),
      positionY: Math.round(clampNum(bgSrc.positionY ?? baseBg.positionY, 0, 100, 50, 0)),
      scale: clampNum(bgSrc.scale ?? baseBg.scale, 0.5, 2.5, 1, 2),
      opacity: clampNum(bgSrc.opacity ?? baseBg.opacity, 0, 1, baseBg.opacity, 2),
      brightness: clampNum(bgSrc.brightness ?? baseBg.brightness, 0.2, 1.8, baseBg.brightness, 2),
      blurPx: Math.round(clampNum(bgSrc.blurPx ?? baseBg.blurPx, 0, 80, baseBg.blurPx, 0)),
      saturation: clampNum(bgSrc.saturation ?? baseBg.saturation, 0, 2, baseBg.saturation, 2),
      playbackSpeed: clampNum(bgSrc.playbackSpeed ?? baseBg.playbackSpeed, 0.25, 2, 1, 2),
      loop: typeof bgSrc.loop === 'boolean' ? bgSrc.loop : Boolean(baseBg.loop !== false),
      localAsset: nextLocalAsset
    },
    layers,
    regions,
    canvasScrimOpacity: clampNum(src.canvasScrimOpacity ?? fallback.canvasScrimOpacity, 0.25, 0.98, 0.74, 2),
    audioReactivity: {
      enabled: typeof arSrc.enabled === 'boolean' ? arSrc.enabled : Boolean(baseAr.enabled),
      band: VALID_AUDIO_BANDS.has(arSrc.band) ? arSrc.band : baseAr.band,
      sensitivity: clampNum(arSrc.sensitivity ?? baseAr.sensitivity, 0.2, 3, baseAr.sensitivity, 2),
      smoothing: clampNum(arSrc.smoothing ?? baseAr.smoothing, 0.1, 0.96, baseAr.smoothing, 2),
      responseSpeed: clampNum(arSrc.responseSpeed ?? baseAr.responseSpeed, 0.2, 2.5, baseAr.responseSpeed, 2),
      intensity: clampNum(arSrc.intensity ?? baseAr.intensity, 0, 1, baseAr.intensity, 2),
      maxAmplitude: clampNum(arSrc.maxAmplitude ?? baseAr.maxAmplitude, 0.1, 1, baseAr.maxAmplitude, 2)
    },
    performance: {
      quality: VALID_QUALITY_PRESETS.has(pfSrc.quality) ? pfSrc.quality : basePf.quality,
      fpsCap: Math.round(clampNum(pfSrc.fpsCap ?? basePf.fpsCap, 15, 120, basePf.fpsCap, 0)),
      maxParticles: Math.round(clampNum(pfSrc.maxParticles ?? basePf.maxParticles, 16, MAX_SCENE_PARTICLES, basePf.maxParticles, 0)),
      resolutionScale: clampNum(pfSrc.resolutionScale ?? basePf.resolutionScale, 0.5, 1.5, basePf.resolutionScale, 2),
      pauseWhenHidden: typeof pfSrc.pauseWhenHidden === 'boolean' ? pfSrc.pauseWhenHidden : (basePf.pauseWhenHidden !== false),
      respectReducedMotion: typeof pfSrc.respectReducedMotion === 'boolean' ? pfSrc.respectReducedMotion : (basePf.respectReducedMotion !== false)
    }
  };
}

function applyEnvironmentPreset(presetId, current = null) {
  const id = VALID_PRESET_IDS.has(presetId) ? presetId : 'pure-oled';
  const presetDef = ENVIRONMENT_PRESETS[id] || ENVIRONMENT_PRESETS['pure-oled'];
  const base = current ? normalizeEnvironmentConfig(current) : makeDefaultEnvironmentConfig();
  return normalizeEnvironmentConfig(
    {
      ...presetDef.config,
      regions: base.regions,
      performance: base.performance
    },
    base
  );
}

function findUnsafeSceneKeys(obj, pathPrefix = '', out = []) {
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => findUnsafeSceneKeys(v, `${pathPrefix}[${i}]`, out));
    return out;
  }
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_SCENE_KEYS.has(k) || /^on[A-Z]/.test(k)) {
      out.push(`${pathPrefix ? pathPrefix + '.' : ''}${k}`);
    }
    if (typeof v === 'string' && (/^file:|^javascript:|<\s*script/i.test(v) || /^[a-zA-Z]:\\/.test(v))) {
      out.push(`${pathPrefix ? pathPrefix + '.' : ''}${k}:unsafe-value`);
    }
    findUnsafeSceneKeys(v, `${pathPrefix ? pathPrefix + '.' : ''}${k}`, out);
  }
  return out;
}

function validateEnvironmentPackage(rawInput) {
  let parsed;
  try {
    parsed = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
  } catch {
    return { ok: false, error: 'Invalid JSON in Retune environment package.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Environment package root must be a JSON object.' };
  }
  if (parsed.schema && parsed.schema !== ENVIRONMENT_PACKAGE_SCHEMA) {
    return { ok: false, error: `Unsupported environment schema "${parsed.schema}".` };
  }
  const envSrc = parsed.environment || parsed.scene || parsed;
  if (!envSrc || typeof envSrc !== 'object' || Array.isArray(envSrc)) {
    return { ok: false, error: 'Environment package does not contain valid scene configuration.' };
  }
  const unsafe = findUnsafeSceneKeys(parsed);
  if (unsafe.length > 0) {
    return { ok: false, error: `Rejected unsafe or private field(s): ${unsafe.slice(0, 4).join(', ')}` };
  }
  if (Array.isArray(envSrc.layers) && envSrc.layers.length > MAX_SCENE_LAYERS) {
    return { ok: false, error: `Environment exceeds maximum layer limit (${MAX_SCENE_LAYERS}).` };
  }
  for (const l of envSrc.layers || []) {
    if (Number(l?.count) > MAX_SCENE_PARTICLES) {
      return { ok: false, error: `Layer particle count exceeds safe limit (${MAX_SCENE_PARTICLES}).` };
    }
  }
  const normalized = normalizeEnvironmentConfig(envSrc);
  return {
    ok: true,
    name: String(parsed.name || 'Imported Environment').trim().slice(0, 64),
    description: String(parsed.description || '').trim().slice(0, 200),
    author: String(parsed.author || '').trim().slice(0, 48),
    version: String(parsed.version || '1.0.0').trim().slice(0, 24),
    requiresRelink: Boolean(normalized.background.localAsset),
    environment: normalized
  };
}

module.exports = {
  ENVIRONMENT_SCHEMA_VERSION,
  ENVIRONMENT_PACKAGE_SCHEMA,
  MAX_SCENE_LAYERS,
  MAX_SCENE_PARTICLES,
  ENVIRONMENT_PRESETS,
  makeDefaultRegions,
  makeDefaultLayer,
  makeDefaultEnvironmentConfig,
  normalizeEnvironmentLayer,
  normalizeEnvironmentConfig,
  applyEnvironmentPreset,
  validateEnvironmentPackage
};
