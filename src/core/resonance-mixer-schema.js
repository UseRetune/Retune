'use strict';

const RESONANCE_MODES = ['live', 'balanced', 'high', 'studio', 'custom'];
const SPATIAL_MODES = ['off', 'classical', 'binaural-hrtf', 'neural-spatial'];
const RESOURCE_BUDGETS = ['full', 'balanced', 'gaming'];
const LEGACY_MODE_MAP = {
  direct: 'live',
  'neural-live': 'live',
  'neural-balanced': 'balanced',
  'neural-studio': 'studio'
};
const QUALITY_MODE_SPECS = {
  live: {
    id: 'live',
    label: 'Live',
    description: 'Responsive streaming with low-latency neural vocal separation.',
    overlap: 2,
    preferredArch: ['BsRoformerResurrection', 'MdxNet', 'TcnLive'],
    requiresGpu: false,
    realTimeSuitable: true
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description: 'Improved vocal purity with controlled lookahead buffering.',
    overlap: 2,
    preferredArch: ['MelBandRoformer', 'BsRoformerResurrection', 'MdxNet'],
    requiresGpu: true,
    realTimeSuitable: true
  },
  high: {
    id: 'high',
    label: 'High',
    description: 'Stronger studio separation using full GPU Transformer bandwidth.',
    overlap: 2,
    preferredArch: ['BsRoformer1297', 'MelBandRoformer', 'ScNet'],
    requiresGpu: true,
    realTimeSuitable: true
  },
  studio: {
    id: 'studio',
    label: 'Studio',
    description: 'Maximum practical separation + 4-stem fidelity for buffered or local analysis.',
    overlap: 4,
    useEnsemble: true,
    preferredArch: ['BsRoformer1297', 'MelBandRoformer', 'ScNet', 'HtDemucs'],
    requiresGpu: true,
    realTimeSuitable: false
  },
  custom: {
    id: 'custom',
    label: 'Custom',
    description: 'Manual model, execution provider, overlap, and ensemble configuration.',
    overlap: 2,
    requiresGpu: false,
    realTimeSuitable: true
  }
};

function normalizeProcessingMode(rawMode) {
  const s = String(rawMode || '').trim().toLowerCase();
  if (RESONANCE_MODES.includes(s)) return s;
  if (LEGACY_MODE_MAP[s]) return LEGACY_MODE_MAP[s];
  return 'live';
}

function getExposedQualityModes(hardwareCaps = {}, installedModels = []) {
  const hasCuda = Boolean(hardwareCaps?.cudaAvailable || hardwareCaps?.backends?.some((b) => b.id === 'onnxruntime-cuda' && b.runnable));
  const hasDml = Boolean(hardwareCaps?.directmlAvailable || hardwareCaps?.backends?.some((b) => b.id === 'onnxruntime-directml' && b.runnable));
  const hasAnyGpu = hasCuda || hasDml;
  const readyModels = (Array.isArray(installedModels) ? installedModels : []).filter(
    (m) => m && m.installed && m.enabled !== false && (m.role === 'stems' || m.role === 'vocal-stems' || m.role === '4stem')
  );
  const hasRoformer = readyModels.some((m) => String(m.id || '').includes('roformer'));
  const hasMdxOrLite = readyModels.some((m) => String(m.id || '').includes('mdx') || String(m.id || '').includes('tcn'));

  return RESONANCE_MODES.map((id) => {
    const spec = QUALITY_MODE_SPECS[id];
    let available = true;
    let reason = '';
    if (readyModels.length === 0) {
      available = id === 'custom';
      reason = id === 'custom' ? 'Original Mix / custom local import ready.' : 'Install a neural stem model in Model Manager 3.0 to enable.';
    } else if ((id === 'balanced' || id === 'high' || id === 'studio') && !hasCuda) {
      if (id === 'balanced' && hasDml && hasMdxOrLite) {
        available = true;
      } else {
        available = false;
        reason = hasAnyGpu
          ? 'Requires CUDA GPU execution for Transformer RoFormer/SCNet numerical parity.'
          : 'Requires CUDA GPU; CPU fallback available in Live or Custom mode.';
      }
    } else if (id === 'studio' && !hasRoformer) {
      available = false;
      reason = 'Requires a curated RoFormer/SCNet model installed.';
    }
    return { ...spec, available, reason };
  });
}
const SOURCE_MODES = ['manual', 'community', 'neural', 'hybrid'];
const OVERLAP_POLICIES = ['preserve', 'precision', 'aggressive', 'shared-vocal-attenuation', 'manual'];
const MIX_MODES = ['original', 'neural', 'ab'];
const STEM_KEYS = ['vocals', 'drums', 'bass', 'other'];

function clampNum(v, lo, hi, fb) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb;
}

function makeDefaultStemChannel() {
  return {
    gain: 1.0,
    mute: false,
    solo: false,
    pan: 0.0,
    width: 1.0,
    eqLowDb: 0.0,
    eqMidDb: 0.0,
    eqHighDb: 0.0,
    distance: 0.0,
    azimuthDeg: 0.0,
    roomSend: 0.0
  };
}

function makeDefaultResonanceConfig() {
  return {
    schema: 'retune.resonance.config.v1',
    enabled: false, // Disabled by default per RESONANCE mandate
    abBypass: false,
    mixMode: 'original',
    processingMode: 'live',
    resourceBudget: 'balanced',
    sourceMode: 'manual',
    overlapPolicy: 'preserve',
    selectedStemModelId: 'retune-stems-tcn-live-v1',
    selectedVocalStemModelId: '',
    selectedFourStemModelId: '',
    selectedKaraokeModelId: '',
    selectedEmbedModelId: 'retune-vocal-embed-v1',
    selectedTseModelId: 'retune-target-vocal-tse-v1',
    customQualityConfig: {
      overlap: 2,
      useEnsemble: false,
      preferredBackend: 'auto'
    },
    outputGain: 1.0,
    softLimiter: true,
    cpuThreads: 4,
    stems: {
      vocals: makeDefaultStemChannel(),
      drums: makeDefaultStemChannel(),
      bass: makeDefaultStemChannel(),
      other: makeDefaultStemChannel()
    },
    targetParticipants: {}, // participantId -> { gain: 1.0, mute: false, solo: false }
    spatialMixer: {
      enabled: false,
      mode: 'off',
      presetId: 'neutral',
      width: 1.0,
      centerFocus: 0.5,
      depth: 0.35,
      roomCharacter: 0.25,
      roomSize: 0.25
    },
    sceneRouting: {
      enabled: false,
      presetId: 'resonance-psychedelic',
      layerSources: {
        ribbons: 'vocals',
        geometry: 'bass',
        transients: 'drums',
        chroma: 'other'
      },
      intensity: 0.72
    }
  };
}

function normalizeStemChannel(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    gain: clampNum(src.gain, 0, 1.5, 1.0),
    mute: Boolean(src.mute),
    solo: Boolean(src.solo),
    pan: clampNum(src.pan, -1, 1, 0),
    width: clampNum(src.width, 0, 2, 1),
    eqLowDb: clampNum(src.eqLowDb, -12, 12, 0),
    eqMidDb: clampNum(src.eqMidDb, -12, 12, 0),
    eqHighDb: clampNum(src.eqHighDb, -12, 12, 0),
    distance: clampNum(src.distance, 0, 1, 0),
    azimuthDeg: clampNum(src.azimuthDeg, -90, 90, 0),
    roomSend: clampNum(src.roomSend, 0, 1, 0)
  };
}

function normalizeResonanceConfig(raw) {
  const def = makeDefaultResonanceConfig();
  const src = raw && typeof raw === 'object' ? raw : {};
  const stemsOut = {};
  for (const k of STEM_KEYS) {
    stemsOut[k] = normalizeStemChannel(src.stems?.[k]);
  }
  const tpOut = {};
  if (src.targetParticipants && typeof src.targetParticipants === 'object') {
    for (const [pid, pcfg] of Object.entries(src.targetParticipants)) {
      const cleanId = String(pid || '').trim().slice(0, 64);
      if (!cleanId || !pcfg || typeof pcfg !== 'object') continue;
      tpOut[cleanId] = {
        gain: clampNum(pcfg.gain, 0, 1.5, 1.0),
        mute: Boolean(pcfg.mute),
        solo: Boolean(pcfg.solo)
      };
    }
  }
  const validSource = (v, fb) => (['full-mix', ...STEM_KEYS, 'bands'].includes(v) ? v : fb);
  return {
    schema: 'retune.resonance.config.v1',
    enabled: Boolean(src.enabled),
    abBypass: Boolean(src.abBypass),
    mixMode: MIX_MODES.includes(src.mixMode) ? src.mixMode : def.mixMode,
    processingMode: src.processingMode ? normalizeProcessingMode(src.processingMode) : def.processingMode,
    resourceBudget: RESOURCE_BUDGETS.includes(src.resourceBudget) ? src.resourceBudget : def.resourceBudget,
    sourceMode: SOURCE_MODES.includes(src.sourceMode) ? src.sourceMode : def.sourceMode,
    overlapPolicy: OVERLAP_POLICIES.includes(src.overlapPolicy) ? src.overlapPolicy : def.overlapPolicy,
    selectedStemModelId: String(src.selectedStemModelId || def.selectedStemModelId).slice(0, 80),
    selectedVocalStemModelId: String(src.selectedVocalStemModelId || def.selectedVocalStemModelId).slice(0, 80),
    selectedFourStemModelId: String(src.selectedFourStemModelId || def.selectedFourStemModelId).slice(0, 80),
    selectedKaraokeModelId: String(src.selectedKaraokeModelId || def.selectedKaraokeModelId).slice(0, 80),
    selectedEmbedModelId: String(src.selectedEmbedModelId || def.selectedEmbedModelId).slice(0, 80),
    selectedTseModelId: String(src.selectedTseModelId || def.selectedTseModelId).slice(0, 80),
    customQualityConfig: {
      overlap: Math.round(clampNum(src.customQualityConfig?.overlap, 1, 8, 2)),
      useEnsemble: Boolean(src.customQualityConfig?.useEnsemble),
      preferredBackend: ['auto', 'cuda', 'directml', 'cpu'].includes(src.customQualityConfig?.preferredBackend)
        ? src.customQualityConfig.preferredBackend
        : 'auto'
    },
    outputGain: clampNum(src.outputGain, 0, 1.5, 1.0),
    softLimiter: src.softLimiter !== false,
    cpuThreads: Math.round(clampNum(src.cpuThreads, 1, 32, 4)),
    stems: stemsOut,
    targetParticipants: tpOut,
    spatialMixer: {
      enabled: Boolean(src.spatialMixer?.enabled),
      mode: SPATIAL_MODES.includes(src.spatialMixer?.mode) ? src.spatialMixer.mode : 'off',
      presetId: String(src.spatialMixer?.presetId || 'neutral').slice(0, 48),
      width: clampNum(src.spatialMixer?.width, 0, 2, 1.0),
      centerFocus: clampNum(src.spatialMixer?.centerFocus, 0, 1, 0.5),
      depth: clampNum(src.spatialMixer?.depth, 0, 1, 0.35),
      roomCharacter: clampNum(
        src.spatialMixer?.roomCharacter ?? src.spatialMixer?.roomSize,
        0,
        1,
        0.25
      ),
      roomSize: clampNum(
        src.spatialMixer?.roomSize ?? src.spatialMixer?.roomCharacter,
        0,
        1,
        0.25
      )
    },
    sceneRouting: {
      enabled: Boolean(src.sceneRouting?.enabled),
      presetId: String(src.sceneRouting?.presetId || 'resonance-psychedelic').slice(0, 64),
      layerSources: {
        ribbons: validSource(src.sceneRouting?.layerSources?.ribbons, 'vocals'),
        geometry: validSource(src.sceneRouting?.layerSources?.geometry, 'bass'),
        transients: validSource(src.sceneRouting?.layerSources?.transients, 'drums'),
        chroma: validSource(src.sceneRouting?.layerSources?.chroma, 'other')
      },
      intensity: clampNum(src.sceneRouting?.intensity, 0.1, 1.5, 0.72)
    }
  };
}

const SPATIAL_STEM_PRESETS = {
  neutral: {
    label: 'Neutral Mix',
    stems: {
      vocals: { azimuthDeg: 0, distance: 0, width: 1.0 },
      drums: { azimuthDeg: 0, distance: 0, width: 1.0 },
      bass: { azimuthDeg: 0, distance: 0, width: 0.9 },
      other: { azimuthDeg: 0, distance: 0, width: 1.0 }
    }
  },
  'studio-front': {
    label: 'Studio Front',
    stems: {
      vocals: { azimuthDeg: 0, distance: 0.05, width: 0.85 },
      drums: { azimuthDeg: 0, distance: 0.22, width: 1.18 },
      bass: { azimuthDeg: -4, distance: 0.12, width: 0.7 },
      other: { azimuthDeg: 8, distance: 0.18, width: 1.32 }
    }
  },
  'vocal-intimate': {
    label: 'Vocal Intimate',
    stems: {
      vocals: { azimuthDeg: 0, distance: 0, width: 0.75, gain: 1.12 },
      drums: { azimuthDeg: 0, distance: 0.35, width: 1.1, gain: 0.85 },
      bass: { azimuthDeg: 0, distance: 0.25, width: 0.8, gain: 0.92 },
      other: { azimuthDeg: 0, distance: 0.38, width: 1.35, gain: 0.82 }
    }
  },
  'wide-stage': {
    label: 'Wide Stage',
    stems: {
      vocals: { azimuthDeg: 0, distance: 0.08, width: 0.92 },
      drums: { azimuthDeg: -14, distance: 0.18, width: 1.4 },
      bass: { azimuthDeg: 0, distance: 0.1, width: 0.85 },
      other: { azimuthDeg: 18, distance: 0.22, width: 1.65 }
    }
  },
  'club-immersion': {
    label: 'Club Immersion',
    stems: {
      vocals: { azimuthDeg: 0, distance: 0.12, width: 0.95 },
      drums: { azimuthDeg: -18, distance: 0.16, width: 1.38, gain: 1.1 },
      bass: { azimuthDeg: 0, distance: 0.06, width: 0.72, gain: 1.15 },
      other: { azimuthDeg: 22, distance: 0.25, width: 1.55, roomSend: 0.22 }
    }
  },
  'late-night-headphones': {
    label: 'Late-Night Headphones',
    stems: {
      vocals: { azimuthDeg: 0, distance: 0.14, width: 0.82 },
      drums: { azimuthDeg: -10, distance: 0.28, width: 1.05, gain: 0.9 },
      bass: { azimuthDeg: 0, distance: 0.22, width: 0.75, gain: 0.88 },
      other: { azimuthDeg: 12, distance: 0.24, width: 1.2 }
    }
  }
};

function applySpatialStemPreset(cfg, presetId) {
  const norm = normalizeResonanceConfig(cfg);
  const preset = SPATIAL_STEM_PRESETS[presetId] || SPATIAL_STEM_PRESETS.neutral;
  for (const k of STEM_KEYS) {
    if (preset.stems[k]) {
      norm.stems[k] = normalizeStemChannel({ ...norm.stems[k], ...preset.stems[k] });
    }
  }
  norm.spatialMixer.presetId = presetId in SPATIAL_STEM_PRESETS ? presetId : 'neutral';
  if (norm.spatialMixer.presetId === 'neutral') {
    norm.spatialMixer.enabled = false;
    norm.spatialMixer.mode = 'off';
  } else {
    norm.spatialMixer.enabled = true;
    if (norm.spatialMixer.mode === 'off') {
      norm.spatialMixer.mode = 'neural-spatial';
    }
  }
  return norm;
}

function toRustWorkerParams(cfg) {
  const norm = normalizeResonanceConfig(cfg);
  const spMode = norm.spatialMixer.enabled
    ? (norm.spatialMixer.mode === 'off' ? 'binaural-hrtf' : norm.spatialMixer.mode)
    : norm.spatialMixer.mode;
  return {
    stems: STEM_KEYS.map((k) => {
      const s = norm.stems[k];
      return {
        gain: s.gain,
        mute: s.mute,
        solo: s.solo,
        pan: s.pan,
        width: s.width,
        eqLowDb: s.eqLowDb,
        eqMidDb: s.eqMidDb,
        eqHighDb: s.eqHighDb,
        distance: s.distance,
        azimuthDeg: s.azimuthDeg
      };
    }),
    abBypass: Boolean(norm.abBypass || norm.mixMode === 'original' || !norm.enabled),
    outputGain: norm.outputGain,
    softLimiter: norm.softLimiter,
    spatial: {
      mode: spMode,
      width: norm.spatialMixer.width,
      centerFocus: norm.spatialMixer.centerFocus,
      depth: norm.spatialMixer.depth,
      roomCharacter: norm.spatialMixer.roomCharacter
    }
  };
}

module.exports = {
  RESONANCE_MODES,
  SPATIAL_MODES,
  RESOURCE_BUDGETS,
  LEGACY_MODE_MAP,
  QUALITY_MODE_SPECS,
  SOURCE_MODES,
  OVERLAP_POLICIES,
  MIX_MODES,
  STEM_KEYS,
  SPATIAL_STEM_PRESETS,
  normalizeProcessingMode,
  getExposedQualityModes,
  makeDefaultStemChannel,
  makeDefaultResonanceConfig,
  normalizeResonanceConfig,
  applySpatialStemPreset,
  toRustWorkerParams
};
