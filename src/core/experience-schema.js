'use strict';

/**
 * Retune Experience Profiles Schema v1 (src/core/experience-schema.js)
 *
 * Orchestrates Layout + Theme/Palette + Material + Motion + Environment + Visualizer + Stage
 * into coherent, shareable Experience Profiles while keeping Audio strictly opt-in (`includeAudio: false`).
 * Blocks executable scripts, credentials, cookies, and raw OS paths cleanly.
 */

const { makeDefaultCanvasConfig, makeDefaultMotionPrefs, makeDefaultStageConfig } = require('./layout-schema');
const { applyEnvironmentPreset, makeDefaultEnvironmentConfig, validateEnvironmentPackage } = require('./environment-schema');

const EXPERIENCE_PACKAGE_SCHEMA = 'retune.experience.v1';

const FORBIDDEN_EXPERIENCE_KEYS = new Set([
  'script',
  'scripts',
  'code',
  'js',
  'eval',
  'html',
  'cookies',
  'cookie',
  'token',
  'accesstoken',
  'refreshtoken',
  'password',
  'credentials',
  'localstorage',
  'sessionstorage',
  'absolutePath',
  'filePath',
  'sourcePath'
]);

const BUILTIN_EXPERIENCES = Object.freeze({
  'champagne-noir': {
    id: 'champagne-noir',
    name: 'Champagne Noir',
    tagline: 'Pure black OLED precision, tactile obsidian matte, and warm champagne accents.',
    character: 'restrained',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'champagne',
      themeTokens: {},
      visualQuality: 'pizzazz',
      canvasPatch: {
        material: 'matte',
        canvasSurface: 'obsidian',
        canvasBorder: 'subtle',
        contentDensity: 'balanced'
      },
      motionPrefs: {
        speedScale: 1.0,
        magneticIntensity: 'subtle',
        reactiveSurfaces: true
      },
      stagePatch: {
        preset: 'album',
        visualizerStyle: 'bars'
      },
      environment: makeDefaultEnvironmentConfig()
    },
    optionalAudioPreset: {
      presetId: 'clean',
      spatialEnabled: false
    }
  },
  'absolute-oled': {
    id: 'absolute-oled',
    name: 'Absolute OLED',
    tagline: 'True #000000 zero-noise interface with zero background shaders or motion overhead.',
    character: 'restrained',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'obsidian',
      themeTokens: {},
      visualQuality: 'minimal',
      canvasPatch: {
        material: 'solid-oled',
        canvasSurface: 'oled-black',
        canvasBorder: 'subtle',
        contentDensity: 'compact'
      },
      motionPrefs: {
        speedScale: 1.0,
        magneticIntensity: 'off',
        reactiveSurfaces: false
      },
      stagePatch: {
        preset: 'minimal',
        visualizerStyle: 'bars'
      },
      environment: makeDefaultEnvironmentConfig()
    },
    optionalAudioPreset: {
      presetId: 'clean',
      spatialEnabled: false
    }
  },
  euphoria: {
    id: 'euphoria',
    name: 'Euphoria',
    tagline: 'Flagship audiovisual composition: prismatic caustics, spectral ribbons & expressive motion.',
    character: 'expressive',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'champagne',
      themeTokens: {
        accent: '#f3dda4',
        accentBright: '#ffffff',
        accentSecondary: '#a78bfa'
      },
      visualQuality: 'pizzazz',
      canvasPatch: {
        material: 'reflective-accent',
        canvasSurface: 'obsidian',
        canvasBorder: 'crisp',
        contentDensity: 'balanced'
      },
      motionPrefs: {
        speedScale: 0.95,
        magneticIntensity: 'expressive',
        reactiveSurfaces: true
      },
      stagePatch: {
        preset: 'audio',
        visualizerStyle: 'spectral-ribbons',
        modules: {
          artwork: true,
          video: false,
          lyrics: true,
          visualizer: true,
          queue: true,
          metadata: true,
          audioShortcuts: true,
          environment: true,
          related: false
        }
      },
      environment: applyEnvironmentPreset('euphoria-prismatic')
    },
    optionalAudioPreset: {
      presetId: 'clean',
      spatialEnabled: true,
      spatialPresetId: 'cinema'
    }
  },
  'after-hours': {
    id: 'after-hours',
    name: 'After Hours',
    tagline: 'Warm low-glare cinema atmosphere with slow aurora drift and resonance rings.',
    character: 'expressive',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'crimson',
      themeTokens: {},
      visualQuality: 'pizzazz',
      canvasPatch: {
        material: 'graphite',
        canvasSurface: 'obsidian',
        canvasBorder: 'subtle',
        contentDensity: 'spacious'
      },
      motionPrefs: {
        speedScale: 1.05,
        magneticIntensity: 'subtle',
        reactiveSurfaces: true
      },
      stagePatch: {
        preset: 'album',
        visualizerStyle: 'resonance-rings'
      },
      environment: applyEnvironmentPreset('aurora-glass')
    },
    optionalAudioPreset: {
      presetId: 'late-night',
      spatialEnabled: false
    }
  },
  'liquid-glass': {
    id: 'liquid-glass',
    name: 'Liquid Glass',
    tagline: 'Controlled optical translucency and frosted depth floating above liquid light caustics.',
    character: 'expressive',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'platinum',
      themeTokens: {},
      visualQuality: 'pizzazz',
      canvasPatch: {
        material: 'frosted',
        canvasSurface: 'obsidian',
        canvasBorder: 'subtle',
        contentDensity: 'balanced'
      },
      motionPrefs: {
        speedScale: 1.0,
        magneticIntensity: 'subtle',
        reactiveSurfaces: true
      },
      stagePatch: {
        preset: 'karaoke',
        visualizerStyle: 'waveform'
      },
      environment: applyEnvironmentPreset('liquid-spectrum')
    },
    optionalAudioPreset: {
      presetId: 'clean',
      spatialEnabled: false
    }
  },
  'analog-studio': {
    id: 'analog-studio',
    name: 'Analog Studio',
    tagline: 'Instrument-grade charcoal graphite Deck with inline timeline and live oscilloscope.',
    character: 'restrained',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'champagne',
      themeTokens: {},
      visualQuality: 'balanced',
      canvasPatch: {
        material: 'graphite',
        canvasSurface: 'graphite',
        canvasBorder: 'crisp',
        contentDensity: 'balanced',
        deckTimelinePos: 'inline'
      },
      motionPrefs: {
        speedScale: 0.9,
        magneticIntensity: 'subtle',
        reactiveSurfaces: false
      },
      stagePatch: {
        preset: 'audio',
        visualizerStyle: 'oscilloscope'
      },
      environment: makeDefaultEnvironmentConfig()
    },
    optionalAudioPreset: {
      presetId: 'clean',
      spatialEnabled: false
    }
  },
  resonance: {
    id: 'resonance',
    name: 'Resonance Stem Sanctuary',
    tagline: 'Stem-reactive visual atmosphere tuned for calm reading and opt-in neural separation.',
    description: 'Expressive deep-black Resonance workspace with stem-reactive chromatic layers while keeping neural audio processing strictly opt-in.',
    character: 'expressive',
    isCustom: false,
    appearance: {
      themeId: 'champagne',
      visualQuality: 'pizzazz',
      showYtmCornerArt: false,
      canvasPatch: {
        material: 'glass',
        canvasSurface: 'obsidian',
        canvasBorder: 'subtle',
        contentDensity: 'balanced',
        deckTimelinePos: 'inline'
      },
      motionPrefs: {
        speedScale: 1.0,
        magneticIntensity: 'expressive',
        reactiveSurfaces: true
      },
      stagePatch: {
        preset: 'audio',
        visualizerStyle: 'spectral-ribbons'
      },
      environment: applyEnvironmentPreset('resonance-psychedelic')
    },
    optionalAudioPreset: {
      presetId: 'clean',
      spatialEnabled: false
    }
  },
  syllable: {
    id: 'syllable',
    name: 'Syllable Living Stage',
    tagline: 'Editorial obsidian sanctuary crafted around frame-locked Living Lyrics and vocal ribbon reactivity.',
    description: 'Dedicated Syllable typography-first listening experience pairing opaque readable lyric surfaces with vocal-band aurora ribbons.',
    character: 'expressive',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'champagne',
      themeTokens: {
        accent: '#f0cf8e',
        accentBright: '#ffffff',
        accentSecondary: '#5eead4'
      },
      visualQuality: 'pizzazz',
      canvasPatch: {
        material: 'matte',
        canvasSurface: 'obsidian',
        canvasBorder: 'subtle',
        contentDensity: 'balanced',
        deckTimelinePos: 'top-edge'
      },
      motionPrefs: {
        speedScale: 1.0,
        magneticIntensity: 'subtle',
        reactiveSurfaces: true
      },
      stagePatch: {
        preset: 'karaoke',
        visualizerStyle: 'spectral-ribbons'
      },
      environment: applyEnvironmentPreset('syllable-aurora')
    },
    optionalAudioPreset: {
      presetId: 'clean',
      spatialEnabled: false
    }
  },
  'obsidian-zen': {
    id: 'obsidian-zen',
    name: 'Obsidian Zen',
    tagline: 'Pure zero-glare OLED minimalism with floating focus composition and crisp hairline rhythm.',
    character: 'restrained',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'obsidian',
      themeTokens: {
        accent: '#e2e8f0',
        accentBright: '#ffffff',
        accentSecondary: '#94a3b8'
      },
      visualQuality: 'minimal',
      canvasPatch: {
        material: 'solid-oled',
        canvasSurface: 'oled-black',
        canvasBorder: 'none',
        contentDensity: 'spacious',
        deckTimelinePos: 'top-edge'
      },
      motionPrefs: {
        speedScale: 1.0,
        magneticIntensity: 'off',
        reactiveSurfaces: false
      },
      stagePatch: {
        preset: 'minimal',
        composition: 'floating-focus',
        visualizerStyle: 'bars',
        surfaceOpacity: 1.0,
        typographyScale: 1.05,
        paletteFromArtwork: false,
        modules: { artwork: true, video: false, lyrics: true, visualizer: false, queue: false, metadata: true, audioShortcuts: false, environment: false, neuralDock: false }
      },
      environment: makeDefaultEnvironmentConfig()
    },
    optionalAudioPreset: { presetId: 'clean', spatialEnabled: false }
  },
  'spatial-cinema': {
    id: 'spatial-cinema',
    name: 'Spatial Cinema',
    tagline: 'Asymmetric gallery stage with album-art dynamic aura, wide editorial lyrics, and restrained depth.',
    character: 'expressive',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'champagne',
      themeTokens: {
        accent: '#f0cf8e',
        accentBright: '#ffffff',
        accentSecondary: '#38bdf8'
      },
      visualQuality: 'pizzazz',
      canvasPatch: {
        material: 'frosted',
        canvasSurface: 'obsidian',
        canvasBorder: 'subtle',
        contentDensity: 'spacious',
        deckTimelinePos: 'inline'
      },
      motionPrefs: {
        speedScale: 1.05,
        magneticIntensity: 'subtle',
        reactiveSurfaces: true
      },
      stagePatch: {
        preset: 'album',
        composition: 'asymmetric-gallery',
        splitRatio: 0.45,
        visualizerStyle: 'resonance-rings',
        surfaceOpacity: 0.84,
        typographyScale: 1.12,
        paletteFromArtwork: true,
        metadataAlign: 'left',
        modules: { artwork: true, video: false, lyrics: true, visualizer: true, queue: false, metadata: true, audioShortcuts: true, environment: true, neuralDock: false }
      },
      environment: applyEnvironmentPreset('album-world')
    },
    optionalAudioPreset: { presetId: 'clean', spatialEnabled: true, spatialPresetId: 'cinema' }
  },
  'chromatic-pulse': {
    id: 'chromatic-pulse',
    name: 'Chromatic Pulse',
    tagline: 'Colorful audio-reactive audiovisual canvas driven by album-art palette and live stem harmonics.',
    character: 'expressive',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'champagne',
      themeTokens: {
        accent: '#5eead4',
        accentBright: '#f8fafc',
        accentSecondary: '#f472b6'
      },
      visualQuality: 'pizzazz',
      canvasPatch: {
        material: 'reflective-accent',
        canvasSurface: 'obsidian',
        canvasBorder: 'crisp',
        contentDensity: 'balanced',
        deckTimelinePos: 'top-edge'
      },
      motionPrefs: {
        speedScale: 0.9,
        magneticIntensity: 'expressive',
        reactiveSurfaces: true
      },
      stagePatch: {
        preset: 'audio',
        composition: 'asymmetric-gallery',
        splitRatio: 0.54,
        visualizerStyle: 'spectral-ribbons',
        surfaceOpacity: 0.78,
        typographyScale: 1.08,
        paletteFromArtwork: true,
        modules: { artwork: true, video: false, lyrics: true, visualizer: true, queue: true, metadata: true, audioShortcuts: true, environment: true, neuralDock: true }
      },
      environment: applyEnvironmentPreset('spectral-bloom')
    },
    optionalAudioPreset: { presetId: 'clean', spatialEnabled: true, spatialPresetId: 'wide-stage' }
  },
  'mastering-console': {
    id: 'mastering-console',
    name: 'Mastering Console',
    tagline: 'Precision neural-mixing instrument deck with live oscilloscope, crisp borders, and quick-mix dock.',
    character: 'restrained',
    builtIn: true,
    appearance: {
      layoutPreset: 'retune-canvas',
      themeId: 'platinum',
      themeTokens: {
        accent: '#d8b66a',
        accentBright: '#ffffff',
        accentSecondary: '#5eead4'
      },
      visualQuality: 'balanced',
      canvasPatch: {
        material: 'graphite',
        canvasSurface: 'graphite',
        canvasBorder: 'crisp',
        contentDensity: 'compact',
        deckTimelinePos: 'inline'
      },
      motionPrefs: {
        speedScale: 0.85,
        magneticIntensity: 'subtle',
        reactiveSurfaces: false
      },
      stagePatch: {
        preset: 'audio',
        composition: 'console-dock',
        splitRatio: 0.62,
        visualizerStyle: 'oscilloscope',
        surfaceOpacity: 0.98,
        typographyScale: 0.95,
        paletteFromArtwork: false,
        metadataAlign: 'left',
        modules: { artwork: true, video: false, lyrics: true, visualizer: true, queue: true, metadata: true, audioShortcuts: true, environment: false, neuralDock: true }
      },
      environment: makeDefaultEnvironmentConfig()
    },
    optionalAudioPreset: { presetId: 'clean', spatialEnabled: false }
  }
});

function cloneDeep(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function listBuiltinExperiences() {
  return Object.values(BUILTIN_EXPERIENCES).map((exp) => cloneDeep(exp));
}

function getBuiltinExperience(id) {
  const key = String(id || '').trim();
  const hit = BUILTIN_EXPERIENCES[key];
  return hit ? cloneDeep(hit) : null;
}

function findForbiddenExperienceFields(obj, prefix = '', out = []) {
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => findForbiddenExperienceFields(v, `${prefix}[${i}]`, out));
    return out;
  }
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_EXPERIENCE_KEYS.has(k) || FORBIDDEN_EXPERIENCE_KEYS.has(k.toLowerCase())) {
      out.push(prefix ? `${prefix}.${k}` : k);
    }
    if (typeof v === 'string' && (/^file:|^javascript:|<\s*script/i.test(v) || /^[a-zA-Z]:[/\\]{1,2}Users[/\\]/i.test(v))) {
      out.push(`${prefix ? prefix + '.' : ''}${k}:unsafe-value`);
    }
    findForbiddenExperienceFields(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}

function normalizeExperienceEntry(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const app = src.appearance && typeof src.appearance === 'object' ? src.appearance : {};
  const baseCanvas = makeDefaultCanvasConfig();
  const cvIn = app.canvasPatch && typeof app.canvasPatch === 'object' ? app.canvasPatch : {};
  const mpBase = makeDefaultMotionPrefs();
  const mpIn = app.motionPrefs && typeof app.motionPrefs === 'object' ? app.motionPrefs : {};
  const stBase = makeDefaultStageConfig();
  const stIn = app.stagePatch && typeof app.stagePatch === 'object' ? app.stagePatch : {};
  const envCheck = validateEnvironmentPackage({ environment: app.environment || makeDefaultEnvironmentConfig() });

  return {
    id: String(src.id || `exp-${Date.now().toString(36)}`).trim().slice(0, 64),
    name: String(src.name || 'Custom Experience').trim().slice(0, 64),
    tagline: String(src.tagline || 'User-customized Retune Experience').trim().slice(0, 180),
    character: src.character === 'restrained' ? 'restrained' : 'expressive',
    builtIn: false,
    appearance: {
      layoutPreset: String(app.layoutPreset || 'retune-canvas').slice(0, 48),
      themeId: String(app.themeId || 'champagne').slice(0, 48),
      themeTokens: app.themeTokens && typeof app.themeTokens === 'object' && !Array.isArray(app.themeTokens) ? cloneDeep(app.themeTokens) : {},
      visualQuality: ['minimal', 'balanced', 'pizzazz', 'custom'].includes(app.visualQuality) ? app.visualQuality : 'pizzazz',
      canvasPatch: {
        material: cvIn.material || baseCanvas.material,
        canvasSurface: cvIn.canvasSurface || baseCanvas.canvasSurface,
        canvasBorder: cvIn.canvasBorder || baseCanvas.canvasBorder,
        contentDensity: cvIn.contentDensity || baseCanvas.contentDensity,
        deckTimelinePos: cvIn.deckTimelinePos || baseCanvas.deckTimelinePos
      },
      motionPrefs: {
        speedScale: Number.isFinite(Number(mpIn.speedScale)) ? Math.max(0.4, Math.min(1.8, Number(mpIn.speedScale))) : mpBase.speedScale,
        magneticIntensity: ['off', 'subtle', 'expressive'].includes(mpIn.magneticIntensity) ? mpIn.magneticIntensity : mpBase.magneticIntensity,
        reactiveSurfaces: typeof mpIn.reactiveSurfaces === 'boolean' ? mpIn.reactiveSurfaces : mpBase.reactiveSurfaces
      },
      stagePatch: {
        preset: stIn.preset || stBase.preset,
        composition: stIn.composition || stBase.composition,
        visualizerStyle: stIn.visualizerStyle || stBase.visualizerStyle,
        splitRatio: stIn.splitRatio,
        surfaceOpacity: stIn.surfaceOpacity,
        typographyScale: stIn.typographyScale,
        paletteFromArtwork: typeof stIn.paletteFromArtwork === 'boolean' ? stIn.paletteFromArtwork : undefined,
        metadataAlign: stIn.metadataAlign,
        modules: stIn.modules && typeof stIn.modules === 'object' ? cloneDeep(stIn.modules) : undefined
      },
      environment: envCheck.ok ? envCheck.environment : makeDefaultEnvironmentConfig()
    },
    optionalAudioPreset: src.optionalAudioPreset && typeof src.optionalAudioPreset === 'object'
      ? { presetId: String(src.optionalAudioPreset.presetId || 'clean').slice(0, 32), spatialEnabled: Boolean(src.optionalAudioPreset.spatialEnabled) }
      : null
  };
}

function validateExperiencePackage(rawInput) {
  let parsed;
  try {
    parsed = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
  } catch {
    return { ok: false, error: 'Invalid JSON in Retune Experience package.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Experience package root must be a JSON object.' };
  }
  if (parsed.schema && parsed.schema !== EXPERIENCE_PACKAGE_SCHEMA) {
    return { ok: false, error: `Unsupported experience schema "${parsed.schema}".` };
  }
  const unsafe = findForbiddenExperienceFields(parsed);
  if (unsafe.length > 0) {
    return { ok: false, error: `Rejected unsafe or private field(s): ${unsafe.slice(0, 4).join(', ')}` };
  }
  const src = parsed.experience && typeof parsed.experience === 'object' ? parsed.experience : parsed;
  const normalized = normalizeExperienceEntry(src);
  return {
    ok: true,
    name: normalized.name,
    experience: normalized
  };
}

module.exports = {
  EXPERIENCE_PACKAGE_SCHEMA,
  BUILTIN_EXPERIENCES,
  listBuiltinExperiences,
  getBuiltinExperience,
  normalizeExperienceEntry,
  validateExperiencePackage
};
