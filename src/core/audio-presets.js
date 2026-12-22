'use strict';

const DEFAULT_FIDELITY_STATE = {
  mode: 'disabled', // 'disabled' | 'dsp-only' | 'spatial' | 'neural-lite' | 'neural-spectral-v2' | 'custom'
  restorationStage: 'off', // 'off' | 'dsp' | 'neural-lite' | 'neural-spectral-v2'
  spatialEnabled: false,
  spatialPresetId: 'cinema',
  harmonicsClassic: false,
  outputMode: 'headphones', // 'headphones' | 'speakers'
  spatialIntensity: 0.85,
  width: 2.0,
  centerFocus: 0.7,
  roomSize: 0.6,
  reflectionIntensity: 0.56,
  reflectionTiming: 0.48,
  reverbDecay: 0.52,
  listenerDistance: 0.42,
  spatialDepth: 0.62,
  bassFocus: 0.82,
  monoBassHz: 140,
  restorationAmount: 0.55,
  transientRestore: 0.35,
  neuralModelId: 'retune-spectral-bwe-v2',
  computeBudgetRtf: 0.65,
  abBypass: false,
  loudnessMatch: true,
  customStages: {
    spatial: true,
    dspRestore: true,
    neural: false
  },
  customSpatialPresets: []
};

const FIDELITY_MODES = new Set([
  'disabled',
  'dsp-only',
  'spatial',
  'neural-lite',
  'neural-spectral-v2',
  'custom'
]);

const RESTORATION_STAGES = new Set(['off', 'dsp', 'neural-lite', 'neural-spectral-v2']);

const SPATIAL_PRESETS = {
  cinema: {
    id: 'cinema',
    name: 'Cinema (AURORA Reference)',
    description: 'Expansive theater soundstage anchored to 200% Width / 70% Center Focus / 60% Room Character with controlled low-end lock.',
    patch: {
      harmonicsClassic: false,
      outputMode: 'headphones',
      width: 2.0,
      centerFocus: 0.7,
      roomSize: 0.6,
      spatialIntensity: 0.85,
      reflectionIntensity: 0.56,
      reflectionTiming: 0.48,
      reverbDecay: 0.52,
      listenerDistance: 0.42,
      spatialDepth: 0.62,
      bassFocus: 0.82,
      monoBassHz: 140
    }
  },
  'harmonics-classic': {
    id: 'harmonics-classic',
    name: 'HARMONICS Classic',
    description: 'Exact bit-faithful preservation of the HARMONICS Spatial 1.0 4-tap early reflection curve (200% / 70% / 60%).',
    patch: {
      harmonicsClassic: true,
      outputMode: 'headphones',
      width: 2.0,
      centerFocus: 0.7,
      roomSize: 0.6,
      spatialIntensity: 0.85,
      reflectionIntensity: 0.6,
      reflectionTiming: 0.48,
      reverbDecay: 0.45,
      listenerDistance: 0.35,
      spatialDepth: 0.5,
      bassFocus: 1.0,
      monoBassHz: 140
    }
  },
  'concert-hall': {
    id: 'concert-hall',
    name: 'Concert Hall',
    description: 'Lush lateral wall reflections and spacious orchestral tail with deep front-to-back stage depth.',
    patch: {
      harmonicsClassic: false,
      width: 1.75,
      centerFocus: 0.58,
      roomSize: 0.82,
      spatialIntensity: 0.8,
      reflectionIntensity: 0.68,
      reflectionTiming: 0.72,
      reverbDecay: 0.78,
      listenerDistance: 0.65,
      spatialDepth: 0.72,
      bassFocus: 0.86,
      monoBassHz: 120
    }
  },
  arena: {
    id: 'arena',
    name: 'Arena',
    description: 'Large stadium acoustics with distant virtual array cues and long atmospheric decay.',
    patch: {
      harmonicsClassic: false,
      width: 1.9,
      centerFocus: 0.62,
      roomSize: 0.92,
      spatialIntensity: 0.9,
      reflectionIntensity: 0.76,
      reflectionTiming: 0.85,
      reverbDecay: 0.84,
      listenerDistance: 0.78,
      spatialDepth: 0.8,
      bassFocus: 0.8,
      monoBassHz: 130
    }
  },
  studio: {
    id: 'studio',
    name: 'Studio Nearfield',
    description: 'Tight treated control-room virtual monitors with subtle crossfeed and pinpoint center imaging.',
    patch: {
      harmonicsClassic: false,
      width: 1.18,
      centerFocus: 0.84,
      roomSize: 0.2,
      spatialIntensity: 0.55,
      reflectionIntensity: 0.22,
      reflectionTiming: 0.18,
      reverbDecay: 0.2,
      listenerDistance: 0.22,
      spatialDepth: 0.3,
      bassFocus: 0.94,
      monoBassHz: 150
    }
  },
  intimate: {
    id: 'intimate',
    name: 'Intimate Lounge',
    description: 'Warm close-mic acoustic space that keeps vocals forward while softly enveloping instrumentation.',
    patch: {
      harmonicsClassic: false,
      width: 1.28,
      centerFocus: 0.88,
      roomSize: 0.32,
      spatialIntensity: 0.5,
      reflectionIntensity: 0.3,
      reflectionTiming: 0.26,
      reverbDecay: 0.32,
      listenerDistance: 0.18,
      spatialDepth: 0.36,
      bassFocus: 0.9,
      monoBassHz: 140
    }
  },
  'night-drive': {
    id: 'night-drive',
    name: 'Night Drive',
    description: 'Tight cabin acoustics, focused sub-bass, and enveloping side ambience tailored for electronic and hip-hop.',
    patch: {
      harmonicsClassic: false,
      width: 1.62,
      centerFocus: 0.74,
      roomSize: 0.44,
      spatialIntensity: 0.72,
      reflectionIntensity: 0.42,
      reflectionTiming: 0.34,
      reverbDecay: 0.38,
      listenerDistance: 0.28,
      spatialDepth: 0.54,
      bassFocus: 0.92,
      monoBassHz: 160
    }
  },
  club: {
    id: 'club',
    name: 'Club',
    description: 'Dense early room energy and rhythmic low-mid warmth with locked center kick weight.',
    patch: {
      harmonicsClassic: false,
      width: 1.68,
      centerFocus: 0.66,
      roomSize: 0.55,
      spatialIntensity: 0.78,
      reflectionIntensity: 0.58,
      reflectionTiming: 0.38,
      reverbDecay: 0.48,
      listenerDistance: 0.32,
      spatialDepth: 0.5,
      bassFocus: 0.95,
      monoBassHz: 170
    }
  },
  natural: {
    id: 'natural',
    name: 'Natural Crossfeed',
    description: 'Gentle externalized speaker-like presentation on headphones without overt room coloration.',
    patch: {
      harmonicsClassic: false,
      width: 1.15,
      centerFocus: 0.8,
      roomSize: 0.16,
      spatialIntensity: 0.38,
      reflectionIntensity: 0.18,
      reflectionTiming: 0.2,
      reverbDecay: 0.16,
      listenerDistance: 0.2,
      spatialDepth: 0.24,
      bassFocus: 0.92,
      monoBassHz: 130
    }
  },
  custom: {
    id: 'custom',
    name: 'Custom',
    description: 'User-customized Spatial 2.0 virtual acoustics profile.',
    patch: {}
  }
};

const DEFAULT_AUDIO_STATE = {
  presetId: 'clean',
  speed: 1.0,
  extendedSpeedUnlocked: false,
  preservesPitch: true,
  eq: {
    band60: 0,
    band250: 0,
    band1k: 0,
    band4k: 0,
    band12k: 0
  },
  bass: 0,
  treble: 0,
  reverb: 0,
  echo: 0,
  lowpass: 20000,
  orbit8d: false,
  balance: 0,
  limiterEnabled: true,
  bypass: false,
  fidelity: { ...DEFAULT_FIDELITY_STATE, customStages: { ...DEFAULT_FIDELITY_STATE.customStages } }
};

const AUDIO_PRESETS = {
  clean: {
    id: 'clean',
    name: 'Clean Reference',
    description: 'Bit-transparent playback with optional limiter protection.',
    patch: {
      speed: 1.0,
      preservesPitch: true,
      eq: { band60: 0, band250: 0, band1k: 0, band4k: 0, band12k: 0 },
      bass: 0,
      treble: 0,
      reverb: 0,
      echo: 0,
      lowpass: 20000,
      orbit8d: false,
      balance: 0
    }
  },
  nightcore: {
    id: 'nightcore',
    name: 'Nightcore',
    description: '1.25x tempo with unpreserved pitch and crisp upper air.',
    patch: {
      speed: 1.25,
      preservesPitch: false,
      eq: { band60: 2, band250: 0, band1k: 0, band4k: 2, band12k: 4 },
      bass: 2,
      treble: 4,
      reverb: 10,
      echo: 0,
      lowpass: 20000,
      orbit8d: false,
      balance: 0
    }
  },
  daycore: {
    id: 'daycore',
    name: 'Daycore',
    description: '0.82x relaxed tempo with unpreserved pitch and warm sub-bass.',
    patch: {
      speed: 0.82,
      preservesPitch: false,
      eq: { band60: 3, band250: 1, band1k: -1, band4k: -2, band12k: -3 },
      bass: 3,
      treble: -2,
      reverb: 28,
      echo: 8,
      lowpass: 15500,
      orbit8d: false,
      balance: 0
    }
  },
  'slowed-reverb': {
    id: 'slowed-reverb',
    name: 'Slowed + Reverb',
    description: '0.85x unpreserved pitch with lush hall convolution.',
    patch: {
      speed: 0.85,
      preservesPitch: false,
      eq: { band60: 3, band250: 1, band1k: 0, band4k: -1, band12k: -2 },
      bass: 3,
      treble: -2,
      reverb: 58,
      echo: 12,
      lowpass: 14000,
      orbit8d: false,
      balance: 0
    }
  },
  'bass-boost': {
    id: 'bass-boost',
    name: 'Bass Boost',
    description: 'Low-end punch with protective output limiting.',
    patch: {
      speed: 1.0,
      preservesPitch: true,
      eq: { band60: 8, band250: 4, band1k: 0, band4k: 0, band12k: 1 },
      bass: 10,
      treble: 0,
      reverb: 0,
      echo: 0,
      lowpass: 20000,
      orbit8d: false,
      balance: 0,
      limiterEnabled: true
    }
  },
  '8d-hall': {
    id: '8d-hall',
    name: '8D Spatial Hall',
    description: 'Slow stereo spatial orbit with ambient hall depth.',
    patch: {
      speed: 1.0,
      preservesPitch: true,
      eq: { band60: 2, band250: 0, band1k: 0, band4k: 1, band12k: 2 },
      bass: 2,
      treble: 1,
      reverb: 45,
      echo: 15,
      lowpass: 20000,
      orbit8d: true,
      balance: 0
    }
  },
  lofi: {
    id: 'lofi',
    name: 'Lo-Fi Tape',
    description: 'Band-limited warm mid-focus with subtle room tail.',
    patch: {
      speed: 0.92,
      preservesPitch: false,
      eq: { band60: 3, band250: 2, band1k: 1, band4k: -4, band12k: -8 },
      bass: 4,
      treble: -6,
      reverb: 35,
      echo: 10,
      lowpass: 1600,
      orbit8d: false,
      balance: 0
    }
  },
  'vocal-clarity': {
    id: 'vocal-clarity',
    name: 'Vocal Clarity',
    description: 'Presence boost across 1kHz-4kHz for podcasts and vocals.',
    patch: {
      speed: 1.0,
      preservesPitch: true,
      eq: { band60: -2, band250: -1, band1k: 3, band4k: 5, band12k: 2 },
      bass: -2,
      treble: 3,
      reverb: 0,
      echo: 0,
      lowpass: 20000,
      orbit8d: false,
      balance: 0
    }
  },
  'dialogue-clarity': {
    id: 'dialogue-clarity',
    name: 'Dialogue Clarity',
    description: 'Low-rumble cut with speech-band intelligibility boost (0 ms GPU cost, A/V locked).',
    patch: {
      speed: 1.0,
      preservesPitch: true,
      eq: { band60: -5, band250: -2, band1k: 4, band4k: 6, band12k: 2 },
      bass: -4,
      treble: 2,
      reverb: 0,
      echo: 0,
      lowpass: 14000,
      limiterEnabled: true,
      orbit8d: false,
      balance: 0
    }
  },
  'podcast-studio': {
    id: 'podcast-studio',
    name: 'Podcast & Lecture',
    description: 'Warm broadcast presence and soft limiting tuned for long spoken-word videos.',
    patch: {
      speed: 1.0,
      preservesPitch: true,
      eq: { band60: -3, band250: 1, band1k: 3, band4k: 4, band12k: 1 },
      bass: -1,
      treble: 1,
      reverb: 0,
      echo: 0,
      lowpass: 13000,
      limiterEnabled: true,
      orbit8d: false,
      balance: 0
    }
  },
  'cinema-video': {
    id: 'cinema-video',
    name: 'Cinema Video',
    description: 'Balanced low-end weight and clear dialogue for trailers, films, and essays.',
    patch: {
      speed: 1.0,
      preservesPitch: true,
      eq: { band60: 3, band250: 0, band1k: 2, band4k: 3, band12k: 2 },
      bass: 3,
      treble: 2,
      reverb: 0,
      echo: 0,
      lowpass: 20000,
      limiterEnabled: true,
      orbit8d: false,
      balance: 0
    }
  },
  'late-night': {
    id: 'late-night',
    name: 'Late Night Leveler',
    description: 'Tames sub-bass peaks and sharp highs with gentle limiting for quiet listening.',
    patch: {
      speed: 1.0,
      preservesPitch: true,
      eq: { band60: -4, band250: 1, band1k: 2, band4k: 1, band12k: -3 },
      bass: -3,
      treble: -2,
      reverb: 0,
      echo: 0,
      lowpass: 11000,
      limiterEnabled: true,
      orbit8d: false,
      balance: 0
    }
  }
};

function clampNumber(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function normalizeCustomSpatialPresets(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 24)) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.name !== 'string') continue;
    const p = item.patch && typeof item.patch === 'object' ? item.patch : {};
    out.push({
      id: item.id.slice(0, 48),
      name: item.name.trim().slice(0, 48) || 'Custom Preset',
      description: typeof item.description === 'string' ? item.description.slice(0, 180) : 'User-saved Spatial 2.0 preset.',
      patch: {
        harmonicsClassic: Boolean(p.harmonicsClassic),
        outputMode: p.outputMode === 'speakers' ? 'speakers' : 'headphones',
        width: Number(clampNumber(p.width, 0, 2.0, 1.4).toFixed(2)),
        centerFocus: Number(clampNumber(p.centerFocus, 0, 1.0, 0.7).toFixed(2)),
        roomSize: Number(clampNumber(p.roomSize, 0, 1.0, 0.45).toFixed(2)),
        spatialIntensity: Number(clampNumber(p.spatialIntensity, 0, 1.5, 0.75).toFixed(2)),
        reflectionIntensity: Number(clampNumber(p.reflectionIntensity, 0, 1.0, 0.45).toFixed(2)),
        reflectionTiming: Number(clampNumber(p.reflectionTiming, 0, 1.0, 0.45).toFixed(2)),
        reverbDecay: Number(clampNumber(p.reverbDecay, 0, 1.0, 0.45).toFixed(2)),
        listenerDistance: Number(clampNumber(p.listenerDistance, 0, 1.0, 0.35).toFixed(2)),
        spatialDepth: Number(clampNumber(p.spatialDepth, 0, 1.0, 0.48).toFixed(2)),
        bassFocus: Number(clampNumber(p.bassFocus, 0, 1.0, 0.85).toFixed(2)),
        monoBassHz: Math.round(clampNumber(p.monoBassHz, 60, 250, 140))
      }
    });
  }
  return out;
}

function deriveModeFromStages(restorationStage, spatialEnabled) {
  if (!spatialEnabled && restorationStage === 'off') return 'disabled';
  if (spatialEnabled && restorationStage === 'off') return 'spatial';
  if (!spatialEnabled && restorationStage === 'dsp') return 'dsp-only';
  if (!spatialEnabled && restorationStage === 'neural-lite') return 'neural-lite';
  if (!spatialEnabled && restorationStage === 'neural-spectral-v2') return 'neural-spectral-v2';
  return 'custom';
}

function normalizeFidelityState(raw = {}) {
  const f = raw && typeof raw === 'object' ? raw : {};
  const cs = f.customStages && typeof f.customStages === 'object' ? f.customStages : {};
  const hasExplicitStages = typeof f.restorationStage === 'string' || typeof f.spatialEnabled === 'boolean';
  let mode = FIDELITY_MODES.has(f.mode) ? f.mode : null;
  let restorationStage = RESTORATION_STAGES.has(f.restorationStage) ? f.restorationStage : null;
  let spatialEnabled = typeof f.spatialEnabled === 'boolean' ? f.spatialEnabled : null;
  let neuralModelId = typeof f.neuralModelId === 'string' && f.neuralModelId ? f.neuralModelId : DEFAULT_FIDELITY_STATE.neuralModelId;

  if (mode === 'disabled') {
    restorationStage = 'off';
    spatialEnabled = false;
  } else if (mode === 'spatial') {
    restorationStage = 'off';
    spatialEnabled = true;
  } else if (mode === 'dsp-only') {
    restorationStage = 'dsp';
    spatialEnabled = false;
  } else if (mode === 'neural-lite') {
    restorationStage = 'neural-lite';
    spatialEnabled = false;
    if (!f.neuralModelId) neuralModelId = 'retune-bwe-lite-v1';
  } else if (mode === 'neural-spectral-v2') {
    restorationStage = 'neural-spectral-v2';
    spatialEnabled = false;
    neuralModelId = 'retune-spectral-bwe-v2';
  } else if (mode === 'custom') {
    if (spatialEnabled === null) {
      spatialEnabled = 'spatial' in cs ? cs.spatial !== false : true;
    }
    if (!restorationStage) {
      if (cs.neural) {
        restorationStage = neuralModelId === 'retune-bwe-lite-v1' ? 'neural-lite' : 'neural-spectral-v2';
      } else {
        restorationStage = cs.dspRestore !== false ? 'dsp' : 'off';
      }
    }
  } else if (hasExplicitStages) {
    restorationStage = restorationStage || 'off';
    spatialEnabled = Boolean(spatialEnabled);
    mode = deriveModeFromStages(restorationStage, spatialEnabled);
    if (restorationStage === 'neural-lite' && !f.neuralModelId) neuralModelId = 'retune-bwe-lite-v1';
    if (restorationStage === 'neural-spectral-v2') neuralModelId = 'retune-spectral-bwe-v2';
  } else {
    mode = 'disabled';
    restorationStage = 'off';
    spatialEnabled = false;
  }

  const customStages = {
    spatial: Boolean(spatialEnabled),
    dspRestore: restorationStage === 'dsp' || restorationStage === 'neural-lite' || restorationStage === 'neural-spectral-v2',
    neural: restorationStage === 'neural-lite' || restorationStage === 'neural-spectral-v2'
  };

  const spatialPresetId = typeof f.spatialPresetId === 'string' && f.spatialPresetId
    ? f.spatialPresetId
    : DEFAULT_FIDELITY_STATE.spatialPresetId;

  return {
    mode,
    restorationStage,
    spatialEnabled: Boolean(spatialEnabled),
    spatialPresetId,
    harmonicsClassic: Boolean(f.harmonicsClassic),
    outputMode: f.outputMode === 'speakers' ? 'speakers' : 'headphones',
    spatialIntensity: Number(clampNumber(f.spatialIntensity, 0, 1.5, DEFAULT_FIDELITY_STATE.spatialIntensity).toFixed(2)),
    width: Number(clampNumber(f.width, 0, 2.0, DEFAULT_FIDELITY_STATE.width).toFixed(2)),
    centerFocus: Number(clampNumber(f.centerFocus, 0, 1.0, DEFAULT_FIDELITY_STATE.centerFocus).toFixed(2)),
    roomSize: Number(clampNumber(f.roomSize, 0, 1.0, DEFAULT_FIDELITY_STATE.roomSize).toFixed(2)),
    reflectionIntensity: Number(clampNumber(f.reflectionIntensity, 0, 1.0, DEFAULT_FIDELITY_STATE.reflectionIntensity).toFixed(2)),
    reflectionTiming: Number(clampNumber(f.reflectionTiming, 0, 1.0, DEFAULT_FIDELITY_STATE.reflectionTiming).toFixed(2)),
    reverbDecay: Number(clampNumber(f.reverbDecay, 0, 1.0, DEFAULT_FIDELITY_STATE.reverbDecay).toFixed(2)),
    listenerDistance: Number(clampNumber(f.listenerDistance, 0, 1.0, DEFAULT_FIDELITY_STATE.listenerDistance).toFixed(2)),
    spatialDepth: Number(clampNumber(f.spatialDepth, 0, 1.0, DEFAULT_FIDELITY_STATE.spatialDepth).toFixed(2)),
    bassFocus: Number(clampNumber(f.bassFocus, 0, 1.0, DEFAULT_FIDELITY_STATE.bassFocus).toFixed(2)),
    monoBassHz: Math.round(clampNumber(f.monoBassHz, 60, 250, DEFAULT_FIDELITY_STATE.monoBassHz)),
    restorationAmount: Number(clampNumber(f.restorationAmount, 0, 1.0, DEFAULT_FIDELITY_STATE.restorationAmount).toFixed(2)),
    transientRestore: Number(clampNumber(f.transientRestore, 0, 1.0, DEFAULT_FIDELITY_STATE.transientRestore).toFixed(2)),
    neuralModelId,
    computeBudgetRtf: Number(clampNumber(f.computeBudgetRtf, 0.15, 0.9, DEFAULT_FIDELITY_STATE.computeBudgetRtf).toFixed(2)),
    abBypass: Boolean(f.abBypass),
    loudnessMatch: f.loudnessMatch !== false,
    customStages,
    customSpatialPresets: normalizeCustomSpatialPresets(f.customSpatialPresets)
  };
}

function listSpatialPresets(customPresets = []) {
  const builtIn = Object.values(SPATIAL_PRESETS).map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    builtIn: true,
    patch: JSON.parse(JSON.stringify(p.patch))
  }));
  const userList = normalizeCustomSpatialPresets(customPresets).map((p) => ({
    ...p,
    builtIn: false
  }));
  return [...builtIn, ...userList];
}

function applySpatialPreset(presetId, currentFidelity = DEFAULT_FIDELITY_STATE) {
  const current = normalizeFidelityState(currentFidelity);
  const all = listSpatialPresets(current.customSpatialPresets);
  const found = all.find((p) => p.id === presetId);
  if (!found) return current;
  const nextStage = current.restorationStage || 'off';
  const nextMode = deriveModeFromStages(nextStage, true);
  return normalizeFidelityState({
    ...current,
    ...found.patch,
    spatialPresetId: found.id,
    spatialEnabled: true,
    restorationStage: nextStage,
    mode: nextMode,
    abBypass: false
  });
}

function normalizeAudioState(raw = {}) {
  const maxSpeed = raw.extendedSpeedUnlocked ? 16.0 : 5.0;
  const eqRaw = raw.eq && typeof raw.eq === 'object' ? raw.eq : {};
  return {
    presetId: typeof raw.presetId === 'string' && raw.presetId ? raw.presetId : 'custom',
    speed: Number(clampNumber(raw.speed, 0.25, maxSpeed, 1.0).toFixed(2)),
    extendedSpeedUnlocked: Boolean(raw.extendedSpeedUnlocked),
    preservesPitch: raw.preservesPitch !== false,
    eq: {
      band60: clampNumber(eqRaw.band60, -12, 12, 0),
      band250: clampNumber(eqRaw.band250, -12, 12, 0),
      band1k: clampNumber(eqRaw.band1k, -12, 12, 0),
      band4k: clampNumber(eqRaw.band4k, -12, 12, 0),
      band12k: clampNumber(eqRaw.band12k, -12, 12, 0)
    },
    bass: clampNumber(raw.bass, -12, 15, 0),
    treble: clampNumber(raw.treble, -12, 15, 0),
    reverb: clampNumber(raw.reverb, 0, 100, 0),
    echo: clampNumber(raw.echo, 0, 100, 0),
    lowpass: clampNumber(raw.lowpass, 400, 20000, 20000),
    orbit8d: Boolean(raw.orbit8d),
    balance: Number(clampNumber(raw.balance, -1, 1, 0).toFixed(2)),
    limiterEnabled: raw.limiterEnabled !== false,
    bypass: Boolean(raw.bypass),
    fidelity: normalizeFidelityState(raw.fidelity)
  };
}

function applyAudioPreset(presetId, currentState = DEFAULT_AUDIO_STATE) {
  const preset = AUDIO_PRESETS[presetId];
  if (!preset) return normalizeAudioState(currentState);
  return normalizeAudioState({
    ...currentState,
    ...preset.patch,
    presetId: preset.id,
    bypass: false
  });
}

function listAudioPresets() {
  return Object.values(AUDIO_PRESETS).map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    patch: JSON.parse(JSON.stringify(p.patch))
  }));
}

module.exports = {
  DEFAULT_FIDELITY_STATE,
  DEFAULT_AUDIO_STATE,
  FIDELITY_MODES,
  RESTORATION_STAGES,
  AUDIO_PRESETS,
  SPATIAL_PRESETS,
  normalizeFidelityState,
  normalizeAudioState,
  applyAudioPreset,
  applySpatialPreset,
  listAudioPresets,
  listSpatialPresets
};
