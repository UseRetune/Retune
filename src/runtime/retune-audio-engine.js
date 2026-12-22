(() => {
  'use strict';

  if (window.__retuneAudioEngine && window.__retuneAudioEngine.version >= 1) {
    return;
  }

  const DEFAULT_FIDELITY = {
    mode: 'disabled',
    restorationStage: 'off',
    spatialEnabled: false,
    spatialPresetId: 'cinema',
    harmonicsClassic: false,
    outputMode: 'headphones',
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
    }
  };

  const DEFAULT_STATE = {
    presetId: 'clean',
    speed: 1,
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
    fidelity: {
      ...DEFAULT_FIDELITY,
      customStages: { ...DEFAULT_FIDELITY.customStages }
    }
  };

  function clamp(num, min, max, fallback) {
    const n = Number(num);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function deriveModeFromStages(restorationStage, spatialEnabled) {
    if (!spatialEnabled && restorationStage === 'off') return 'disabled';
    if (spatialEnabled && restorationStage === 'off') return 'spatial';
    if (!spatialEnabled && restorationStage === 'dsp') return 'dsp-only';
    if (!spatialEnabled && restorationStage === 'neural-lite') return 'neural-lite';
    if (!spatialEnabled && restorationStage === 'neural-spectral-v2') return 'neural-spectral-v2';
    return 'custom';
  }

  function normalizeFidelity(input = {}, base = DEFAULT_FIDELITY) {
    const f = input && typeof input === 'object' ? input : {};
    const bf = base || DEFAULT_FIDELITY;
    const rawCs = f.customStages && typeof f.customStages === 'object' ? f.customStages : {};
    const baseCs = bf.customStages || DEFAULT_FIDELITY.customStages;
    const validModes = ['disabled', 'dsp-only', 'spatial', 'neural-lite', 'neural-spectral-v2', 'custom'];
    const validStages = ['off', 'dsp', 'neural-lite', 'neural-spectral-v2'];

    const explicitMode = validModes.includes(f.mode) ? f.mode : null;
    const hasExplicitStages = validStages.includes(f.restorationStage) || typeof f.spatialEnabled === 'boolean';

    let mode = explicitMode;
    let restorationStage = validStages.includes(f.restorationStage) ? f.restorationStage : (bf.restorationStage || 'off');
    let spatialEnabled = typeof f.spatialEnabled === 'boolean' ? f.spatialEnabled : Boolean(bf.spatialEnabled);
    let neuralModelId = typeof (f.neuralModelId || bf.neuralModelId) === 'string'
      ? (f.neuralModelId || bf.neuralModelId)
      : 'retune-spectral-bwe-v2';

    if (explicitMode && !hasExplicitStages) {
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
        spatialEnabled = rawCs.spatial !== undefined ? Boolean(rawCs.spatial) : baseCs.spatial !== false;
        const wantNeural = rawCs.neural !== undefined ? Boolean(rawCs.neural) : Boolean(baseCs.neural);
        const wantDsp = rawCs.dspRestore !== undefined ? Boolean(rawCs.dspRestore) : baseCs.dspRestore !== false;
        restorationStage = wantNeural
          ? (neuralModelId === 'retune-bwe-lite-v1' ? 'neural-lite' : 'neural-spectral-v2')
          : wantDsp ? 'dsp' : 'off';
      }
    } else if (!explicitMode && hasExplicitStages) {
      mode = deriveModeFromStages(restorationStage, spatialEnabled);
      if (restorationStage === 'neural-lite' && !f.neuralModelId) neuralModelId = 'retune-bwe-lite-v1';
      if (restorationStage === 'neural-spectral-v2') neuralModelId = 'retune-spectral-bwe-v2';
    } else if (explicitMode && hasExplicitStages) {
      if (mode === 'custom') {
        if (restorationStage === 'neural-lite' && !f.neuralModelId) neuralModelId = 'retune-bwe-lite-v1';
        if (restorationStage === 'neural-spectral-v2') neuralModelId = 'retune-spectral-bwe-v2';
      } else if (mode === 'disabled') {
        restorationStage = 'off';
        spatialEnabled = false;
      }
    } else {
      mode = validModes.includes(bf.mode) ? bf.mode : 'disabled';
      if (mode === 'disabled') {
        restorationStage = 'off';
        spatialEnabled = false;
      }
    }

    return {
      mode,
      restorationStage,
      spatialEnabled,
      spatialPresetId: typeof (f.spatialPresetId || bf.spatialPresetId) === 'string'
        ? (f.spatialPresetId || bf.spatialPresetId)
        : 'cinema',
      harmonicsClassic: f.harmonicsClassic !== undefined ? Boolean(f.harmonicsClassic) : Boolean(bf.harmonicsClassic),
      outputMode: (f.outputMode || bf.outputMode) === 'speakers' ? 'speakers' : 'headphones',
      spatialIntensity: clamp(f.spatialIntensity ?? bf.spatialIntensity, 0, 1.5, DEFAULT_FIDELITY.spatialIntensity),
      width: clamp(f.width ?? bf.width, 0, 2.0, DEFAULT_FIDELITY.width),
      centerFocus: clamp(f.centerFocus ?? bf.centerFocus, 0, 1.0, DEFAULT_FIDELITY.centerFocus),
      roomSize: clamp(f.roomSize ?? bf.roomSize, 0, 1.0, DEFAULT_FIDELITY.roomSize),
      reflectionIntensity: clamp(f.reflectionIntensity ?? bf.reflectionIntensity, 0, 1.0, DEFAULT_FIDELITY.reflectionIntensity),
      reflectionTiming: clamp(f.reflectionTiming ?? bf.reflectionTiming, 0, 1.0, DEFAULT_FIDELITY.reflectionTiming),
      reverbDecay: clamp(f.reverbDecay ?? bf.reverbDecay, 0, 1.0, DEFAULT_FIDELITY.reverbDecay),
      listenerDistance: clamp(f.listenerDistance ?? bf.listenerDistance, 0, 1.0, DEFAULT_FIDELITY.listenerDistance),
      spatialDepth: clamp(f.spatialDepth ?? bf.spatialDepth, 0, 1.0, DEFAULT_FIDELITY.spatialDepth),
      bassFocus: clamp(f.bassFocus ?? bf.bassFocus, 0, 1.0, DEFAULT_FIDELITY.bassFocus),
      monoBassHz: Math.round(clamp(f.monoBassHz ?? bf.monoBassHz, 60, 250, 140)),
      restorationAmount: clamp(f.restorationAmount ?? bf.restorationAmount, 0, 1.0, 0.55),
      transientRestore: clamp(f.transientRestore ?? bf.transientRestore, 0, 1.0, 0.35),
      neuralModelId,
      computeBudgetRtf: clamp(f.computeBudgetRtf ?? bf.computeBudgetRtf, 0.15, 0.9, 0.65),
      abBypass: f.abBypass !== undefined ? Boolean(f.abBypass) : Boolean(bf.abBypass),
      loudnessMatch: f.loudnessMatch !== undefined ? Boolean(f.loudnessMatch) : bf.loudnessMatch !== false,
      customStages: {
        spatial: Boolean(spatialEnabled),
        dspRestore: restorationStage === 'dsp' || restorationStage === 'neural-lite' || restorationStage === 'neural-spectral-v2',
        neural: restorationStage === 'neural-lite' || restorationStage === 'neural-spectral-v2'
      }
    };
  }

  function normalizeState(input = {}, base = DEFAULT_STATE) {
    const raw = input && typeof input === 'object' ? input : {};
    const prevEq = base.eq || DEFAULT_STATE.eq;
    const rawEq = raw.eq && typeof raw.eq === 'object' ? raw.eq : {};
    const extendedSpeedUnlocked =
      raw.extendedSpeedUnlocked !== undefined
        ? Boolean(raw.extendedSpeedUnlocked)
        : Boolean(base.extendedSpeedUnlocked);
    const maxSpeed = extendedSpeedUnlocked ? 16 : 5;

    return {
      presetId: typeof raw.presetId === 'string' && raw.presetId ? raw.presetId : base.presetId || 'clean',
      speed: clamp(raw.speed ?? base.speed, 0.25, maxSpeed, 1),
      extendedSpeedUnlocked,
      preservesPitch: raw.preservesPitch !== undefined ? Boolean(raw.preservesPitch) : base.preservesPitch !== false,
      eq: {
        band60: clamp(rawEq.band60 ?? raw.eq60 ?? prevEq.band60, -18, 18, 0),
        band250: clamp(rawEq.band250 ?? raw.eq250 ?? prevEq.band250, -18, 18, 0),
        band1k: clamp(rawEq.band1k ?? raw.eq1k ?? prevEq.band1k, -18, 18, 0),
        band4k: clamp(rawEq.band4k ?? raw.eq4k ?? prevEq.band4k, -18, 18, 0),
        band12k: clamp(rawEq.band12k ?? raw.eq12k ?? prevEq.band12k, -18, 18, 0)
      },
      bass: clamp(raw.bass ?? base.bass, -18, 18, 0),
      treble: clamp(raw.treble ?? base.treble, -18, 18, 0),
      reverb: clamp(raw.reverb ?? base.reverb, 0, 100, 0),
      echo: clamp(raw.echo ?? base.echo, 0, 100, 0),
      lowpass: clamp(raw.lowpass ?? base.lowpass, 400, 20000, 20000),
      orbit8d: raw.orbit8d !== undefined ? Boolean(raw.orbit8d) : Boolean(base.orbit8d),
      balance: clamp(raw.balance ?? base.balance, -1, 1, 0),
      limiterEnabled: raw.limiterEnabled !== undefined ? Boolean(raw.limiterEnabled) : base.limiterEnabled !== false,
      bypass: raw.bypass !== undefined ? Boolean(raw.bypass) : Boolean(base.bypass),
      fidelity: normalizeFidelity(raw.fidelity, base.fidelity || DEFAULT_FIDELITY)
    };
  }

  let state = normalizeState(DEFAULT_STATE, DEFAULT_STATE);
  let hydrated = false;
  let userModified = false;
  let audioCtx = null;
  let analyserNode = null;
  let dspNodes = null;
  let orbit8dRafId = null;
  let drmBlocked = false;
  let lastError = null;
  let applyingPlaybackRate = false;

  // Fidelity runtime state (completely dormant when fidelity.mode === 'disabled')
  let fidelityWorkletNode = null;
  let fidelityWorkletLoadPromise = null;
  let fidelityFallbackNodes = null;
  let lastSentModelId = null;
  let fidelityTelemetry = {
    backend: 'inactive',
    rtf: 0,
    avgRtf: 0,
    peakRtf: 0,
    belowResolution: false,
    timingSource: 'uninitialized',
    autoFallbackTriggered: false,
    cspFallback: false,
    bypassed: false,
    processedFrames: 0,
    processedBlocks: 0,
    inferenceExecutions: 0,
    underrunCount: 0,
    inputRmsDb: -120,
    outputRmsDb: -120,
    neuralResidualRmsDb: -120,
    deltaRmsDb: -120,
    audioSignalPresent: false,
    neuralContributing: false,
    activeStages: { dsp: false, neural: false, spatial: false },
    latencyMs: 0,
    workletError: null
  };

  let resonanceConfig = {
    enabled: false,
    abBypass: false,
    mixMode: 'original',
    processingMode: 'neural-live',
    resourceBudget: 'balanced',
    overlapPolicy: 'preserve'
  };
  let resonanceInFlight = 0;
  let resonanceStreamEpoch = 0;
  const resonanceStreamId = `rt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  let lastScenePushTs = 0;
  let syllableCaptureEnabled = false;
  const SYLLABLE_SR = 16000;
  const SYLLABLE_MAX_SAMPLES = SYLLABLE_SR * 30; // 30s rolling contiguous buffer
  let syllableChunks = []; // Array<{ samples: Float32Array, startMs: number, endMs: number }>
  let syllableTotalSamples = 0;
  let syllableEpoch = 0;
  let syllableWindowStartMs = null;
  const signalPath = {
    workletPcmBlocks: 0,
    workletNonSilentBlocks: 0,
    lastBlockRmsDb: -120,
    lastBlockPeak: 0,
    ipcForwardedBlocks: 0,
    ipcProcessedBlocks: 0,
    ipcBypassedBlocks: 0,
    ipcStaleBlocks: 0,
    ipcErrors: 0,
    lastIpcReason: 'idle',
    syllableBufferedBlocks: 0,
    syllableNonSilentBlocks: 0,
    syllableLastRmsDb: -120,
    syllableLastPeak: 0
  };
  let resonanceClock = {
    providerMediaTimeMs: 0,
    bufferedProcessingDelayMs: 0,
    outputPresentationTimeMs: 0,
    workletBufferedFrames: 0,
    workletUnderruns: 0,
    missingSamples: 0,
    discontinuities: 0,
    pipelineDelayMs: 0,
    wetMix: 0,
    lastRtf: null,
    stemMeters: []
  };

  function measureBlockLevel(arr) {
    if (!arr || !arr.length) return { rmsDb: -120, peak: 0 };
    let sq = 0;
    let peak = 0;
    let cnt = 0;
    for (let i = 0; i < arr.length; i += 4) {
      const s = arr[i] || 0;
      const a = s < 0 ? -s : s;
      if (a > peak) peak = a;
      sq += s * s;
      cnt += 1;
    }
    const meanSq = sq / Math.max(1, cnt);
    return { rmsDb: meanSq <= 1e-12 ? -120 : Number((10 * Math.log10(meanSq)).toFixed(2)), peak: Number(peak.toFixed(4)) };
  }

  function bumpResonanceEpoch() {
    resonanceStreamEpoch += 1;
    try { fidelityWorkletNode?.port?.postMessage({ type: 'resonance-reset', epoch: resonanceStreamEpoch }); } catch {}
    try { window.retuneApp?.resonanceResetBuffers?.({ streamId: resonanceStreamId, epoch: resonanceStreamEpoch }); } catch {}
  }

  function resetSyllableBuffer() {
    syllableChunks = [];
    syllableTotalSamples = 0;
    syllableWindowStartMs = null;
    syllableEpoch += 1;
    signalPath.syllableBufferedBlocks = 0;
  }

  function appendSyllablePcm(leftArr, rightArr, srcSr, currentTimeMs, media) {
    if (!syllableCaptureEnabled || !leftArr || !leftArr.length) return;
    if (!media || media.paused || media.readyState < 2 || isOfficialAdShowing()) return;
    const srIn = Math.max(8000, Number(srcSr) || 48000);
    const nIn = leftArr.length;
    const rate = Math.max(0.25, Math.min(4.0, Number(media?.playbackRate) || 1.0));
    // Convert wall-clock captured block duration to 1.0x recording-relative milliseconds (Nightcore/Daycore safe)
    const recordingDurMs = (nIn / srIn) * 1000 * rate;
    const step = (srIn * rate) / SYLLABLE_SR;
    const nOut = Math.max(1, Math.floor(nIn / step));
    // 7-tap Hann-windowed low-pass anti-aliasing FIR before 48 kHz -> 16 kHz decimation (prevents vocal aliasing into wav2vec2)
    const aaWeights = [0.035, 0.115, 0.215, 0.270, 0.215, 0.115, 0.035];
    const mono = new Float32Array(nOut);
    let sq = 0;
    let peak = 0;
    for (let i = 0; i < nOut; i++) {
      const center = Math.floor(i * step);
      let m = 0;
      for (let t = -3; t <= 3; t++) {
        const idx = Math.max(0, Math.min(nIn - 1, center + t));
        const l = leftArr[idx] || 0;
        const r = rightArr ? (rightArr[idx] || l) : l;
        m += 0.5 * (l + r) * aaWeights[t + 3];
      }
      mono[i] = m;
      const a = m < 0 ? -m : m;
      if (a > peak) peak = a;
      sq += m * m;
    }
    const meanSq = sq / Math.max(1, nOut);
    signalPath.syllableLastRmsDb = meanSq <= 1e-12 ? -120 : Number((10 * Math.log10(meanSq)).toFixed(2));
    signalPath.syllableLastPeak = Number(peak.toFixed(4));
    if (peak > 1e-4) signalPath.syllableNonSilentBlocks += 1;

    const mediaTimeMs = Number.isFinite(Number(currentTimeMs)) && Number(currentTimeMs) >= 0 ? Number(currentTimeMs) : 0;
    if (syllableChunks.length === 0 || syllableWindowStartMs == null) {
      syllableWindowStartMs = Math.max(0, mediaTimeMs - recordingDurMs);
    } else {
      const expectedEndMs = syllableWindowStartMs + (syllableTotalSamples / SYLLABLE_SR) * 1000;
      // Reset ring only on real seek or discontinuity (>2.5s drift from recording clock)
      if (Math.abs(mediaTimeMs - expectedEndMs) > 2500) {
        syllableChunks = [];
        syllableTotalSamples = 0;
        syllableWindowStartMs = Math.max(0, mediaTimeMs - recordingDurMs);
      }
    }
    const chunkStartMs = syllableWindowStartMs + (syllableTotalSamples / SYLLABLE_SR) * 1000;
    const chunkEndMs = chunkStartMs + (nOut / SYLLABLE_SR) * 1000;
    syllableChunks.push({ samples: mono, startMs: chunkStartMs, endMs: chunkEndMs });
    syllableTotalSamples += mono.length;
    signalPath.syllableBufferedBlocks = syllableChunks.length;
    while (syllableTotalSamples > SYLLABLE_MAX_SAMPLES && syllableChunks.length > 1) {
      const dropped = syllableChunks.shift();
      syllableTotalSamples -= dropped.samples.length;
      syllableWindowStartMs = syllableChunks[0].startMs;
    }
  }

  function getSyllableAudioWindow() {
    if (syllableChunks.length === 0 || syllableTotalSamples === 0) {
      return null;
    }
    const merged = new Float32Array(syllableTotalSamples);
    let off = 0;
    for (const c of syllableChunks) {
      merged.set(c.samples, off);
      off += c.samples.length;
    }
    const lvl = measureBlockLevel(merged);
    return {
      epoch: syllableEpoch,
      sampleRate: SYLLABLE_SR,
      startMs: Math.round(syllableChunks[0].startMs),
      endMs: Math.round(syllableChunks[syllableChunks.length - 1].endMs),
      durationMs: Math.round((merged.length / SYLLABLE_SR) * 1000),
      rmsDb: lvl.rmsDb,
      peak: lvl.peak,
      nonSilent: lvl.peak > 1e-4,
      mono: merged
    };
  }

  function getSyllableAudioSlice(reqStartMs, reqEndMs) {
    if (syllableChunks.length === 0 || syllableTotalSamples === 0) return null;
    const bufStartMs = syllableChunks[0].startMs;
    const bufEndMs = syllableChunks[syllableChunks.length - 1].endMs;
    const sMs = Math.max(bufStartMs, Number.isFinite(Number(reqStartMs)) ? Number(reqStartMs) : bufStartMs);
    const eMs = Math.min(bufEndMs, Number.isFinite(Number(reqEndMs)) ? Number(reqEndMs) : bufEndMs);
    if (eMs <= sMs + 200) return null;

    const pieces = [];
    let total = 0;
    let actualStartMs = null;
    let actualEndMs = sMs;
    for (const c of syllableChunks) {
      if (c.endMs <= sMs || c.startMs >= eMs) continue;
      const dur = Math.max(1e-3, c.endMs - c.startMs);
      const frac0 = Math.max(0, (sMs - c.startMs) / dur);
      const frac1 = Math.min(1, (eMs - c.startMs) / dur);
      const i0 = Math.max(0, Math.min(c.samples.length, Math.floor(frac0 * c.samples.length)));
      const i1 = Math.max(i0, Math.min(c.samples.length, Math.ceil(frac1 * c.samples.length)));
      if (i1 <= i0) continue;
      const sub = c.samples.subarray(i0, i1);
      if (actualStartMs == null) {
        actualStartMs = c.startMs + (i0 / c.samples.length) * dur;
      }
      actualEndMs = c.startMs + (i1 / c.samples.length) * dur;
      pieces.push(sub);
      total += sub.length;
    }
    if (total < 1600 || actualStartMs == null) return null;
    const merged = new Float32Array(total);
    let off = 0;
    for (const p of pieces) {
      merged.set(p, off);
      off += p.length;
    }
    const lvl = measureBlockLevel(merged);
    return {
      epoch: syllableEpoch,
      sampleRate: SYLLABLE_SR,
      startMs: Math.round(actualStartMs),
      endMs: Math.round(actualEndMs),
      durationMs: Math.round((merged.length / SYLLABLE_SR) * 1000),
      bufferStartMs: Math.round(bufStartMs),
      bufferEndMs: Math.round(bufEndMs),
      rmsDb: lvl.rmsDb,
      peak: lvl.peak,
      nonSilent: lvl.peak > 1e-4,
      mono: merged
    };
  }

  const mediaSources = new WeakMap();
  const streamSources = new WeakMap();
  const boundElements = new WeakSet();
  let hasBoundMediaElement = false;
  const listeners = new Set();

  function cloneState(s = state) {
    return {
      ...s,
      eq: { ...(s.eq || DEFAULT_STATE.eq) },
      fidelity: {
        ...(s.fidelity || DEFAULT_FIDELITY),
        customStages: { ...((s.fidelity || DEFAULT_FIDELITY).customStages || DEFAULT_FIDELITY.customStages) }
      }
    };
  }

  function hasActiveFidelity(s = state) {
    if (s.bypass) return false;
    if (resonanceConfig?.enabled) return true;
    if (syllableCaptureEnabled) return true;
    const f = s.fidelity;
    return Boolean(f && f.mode && f.mode !== 'disabled');
  }

  function hasActiveDsp(s = state) {
    if (s.bypass) return false;
    const eq = s.eq || {};
    return (
      s.reverb > 0 ||
      s.echo > 0 ||
      s.bass !== 0 ||
      s.treble !== 0 ||
      (eq.band60 || 0) !== 0 ||
      (eq.band250 || 0) !== 0 ||
      (eq.band1k || 0) !== 0 ||
      (eq.band4k || 0) !== 0 ||
      (eq.band12k || 0) !== 0 ||
      (s.balance || 0) !== 0 ||
      s.lowpass < 19900 ||
      Boolean(s.orbit8d) ||
      hasActiveFidelity(s)
    );
  }

  function isUsableMediaElement(el) {
    if (!el) return false;
    const tag = el.tagName ? String(el.tagName).toUpperCase() : '';
    if (tag && tag !== 'VIDEO' && tag !== 'AUDIO') return false;
    return Boolean(el.currentSrc || el.src || el.readyState > 0);
  }

  function queryPrimaryMedia() {
    const all = Array.from(document.querySelectorAll('video, audio'));
    if (all.length === 0) return null;
    return (
      all.find((el) => !el.paused && isUsableMediaElement(el)) ||
      all.find((el) => isUsableMediaElement(el)) ||
      null
    );
  }

  function isMediaDrmProtected(media) {
    if (!media) return false;
    try {
      return Boolean(media.mediaKeys);
    } catch {
      return false;
    }
  }

  function ensureContext() {
    if (audioCtx) return audioCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx({ latencyHint: 'playback' });
    return audioCtx;
  }

  function ensureAnalyserNode() {
    const ctx = ensureContext();
    if (!ctx) return null;
    if (!analyserNode) {
      analyserNode = ctx.createAnalyser();
      analyserNode.fftSize = 128;
      analyserNode.smoothingTimeConstant = 0.78;
      analyserNode.minDecibels = -85;
      analyserNode.maxDecibels = -14;
      if (dspNodes?.limiterNode) {
        try {
          dspNodes.limiterNode.connect(analyserNode);
        } catch {
          // ignore duplicate connection
        }
      }
    }
    return analyserNode;
  }

  function createReverbImpulseResponse(ctx, seconds = 2.2, decay = 2.6) {
    const rate = ctx.sampleRate || 48000;
    const length = Math.max(1, Math.floor(rate * seconds));
    const impulse = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const channelData = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        channelData[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    return impulse;
  }

  function ensureDspNodes() {
    const ctx = ensureContext();
    if (!ctx) return null;
    if (dspNodes) return dspNodes;

    const bassFilter = ctx.createBiquadFilter();
    bassFilter.type = 'lowshelf';
    bassFilter.frequency.value = 110;

    const eq250Filter = ctx.createBiquadFilter();
    eq250Filter.type = 'peaking';
    eq250Filter.frequency.value = 250;
    eq250Filter.Q.value = 1.0;

    const eq1kFilter = ctx.createBiquadFilter();
    eq1kFilter.type = 'peaking';
    eq1kFilter.frequency.value = 1000;
    eq1kFilter.Q.value = 1.0;

    const eq4kFilter = ctx.createBiquadFilter();
    eq4kFilter.type = 'peaking';
    eq4kFilter.frequency.value = 4000;
    eq4kFilter.Q.value = 1.0;

    const trebleFilter = ctx.createBiquadFilter();
    trebleFilter.type = 'highshelf';
    trebleFilter.frequency.value = 4500;

    const lowpassFilter = ctx.createBiquadFilter();
    lowpassFilter.type = 'lowpass';
    lowpassFilter.frequency.value = 20000;
    lowpassFilter.Q.value = 0.7;

    const panner = ctx.createStereoPanner();
    const dryGain = ctx.createGain();
    dryGain.gain.value = 1;
    const masterGain = ctx.createGain();
    masterGain.gain.value = 1;

    const limiterNode = ctx.createDynamicsCompressor();
    limiterNode.threshold.value = -1.5;
    limiterNode.knee.value = 6;
    limiterNode.ratio.value = 12;
    limiterNode.attack.value = 0.003;
    limiterNode.release.value = 0.12;

    const convolver = ctx.createConvolver();
    const reverbWetGain = ctx.createGain();
    reverbWetGain.gain.value = 0;

    const delayNode = ctx.createDelay(1.0);
    delayNode.delayTime.value = 0.28;
    const echoFeedback = ctx.createGain();
    echoFeedback.gain.value = 0.36;
    const echoWetGain = ctx.createGain();
    echoWetGain.gain.value = 0;

    bassFilter.connect(eq250Filter);
    eq250Filter.connect(eq1kFilter);
    eq1kFilter.connect(eq4kFilter);
    eq4kFilter.connect(trebleFilter);
    trebleFilter.connect(lowpassFilter);
    lowpassFilter.connect(panner);

    panner.connect(dryGain);
    dryGain.connect(masterGain);

    panner.connect(delayNode);
    delayNode.connect(echoFeedback);
    echoFeedback.connect(delayNode);
    delayNode.connect(echoWetGain);
    echoWetGain.connect(masterGain);

    masterGain.connect(limiterNode);
    limiterNode.connect(ctx.destination);

    if (analyserNode) {
      limiterNode.connect(analyserNode);
    }

    dspNodes = {
      bassFilter,
      eq250Filter,
      eq1kFilter,
      eq4kFilter,
      trebleFilter,
      lowpassFilter,
      panner,
      dryGain,
      convolver,
      reverbWetGain,
      reverbReady: false,
      delayNode,
      echoFeedback,
      echoWetGain,
      masterGain,
      limiterNode
    };
    return dspNodes;
  }

  function stopOrbit8dLoop() {
    if (orbit8dRafId !== null) {
      cancelAnimationFrame(orbit8dRafId);
      orbit8dRafId = null;
    }
    if (dspNodes?.panner && (state.bypass || !state.orbit8d)) {
      dspNodes.panner.pan.value = state.bypass ? 0 : state.balance;
    }
  }

  function startOrbit8dLoop() {
    if (orbit8dRafId !== null || state.bypass || !state.orbit8d || (typeof document !== 'undefined' && document.hidden)) return;
    let lastPanTs = 0;
    const step = (now) => {
      orbit8dRafId = null;
      if (state.bypass || !state.orbit8d || !dspNodes?.panner || (typeof document !== 'undefined' && document.hidden)) {
        return;
      }
      if (!lastPanTs || now - lastPanTs >= 16) {
        lastPanTs = now;
        dspNodes.panner.pan.value = Math.sin(now * 0.0012) * 0.85;
      }
      orbit8dRafId = requestAnimationFrame(step);
    };
    orbit8dRafId = requestAnimationFrame(step);
  }

  function ensureMediaConnectedToDsp(media) {
    if (!media) return null;
    if (isMediaDrmProtected(media)) {
      drmBlocked = true;
      lastError = 'Protected media (EME/DRM) prevents Web Audio DSP; speed & pitch remain active.';
      return null;
    }

    try {
      const ctx = ensureContext();
      if (!ctx) {
        lastError = 'Web Audio API unavailable.';
        return null;
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const nodes = ensureDspNodes();
      if (!nodes) return null;

      if (!mediaSources.has(media)) {
        if (streamSources.has(media)) {
          try {
            streamSources.get(media).disconnect();
          } catch {
            // ignore disconnect error
          }
          streamSources.delete(media);
        }
        const src = ctx.createMediaElementSource(media);
        src.connect(nodes.bassFilter);
        mediaSources.set(media, src);
        hasBoundMediaElement = true;
      }
      drmBlocked = false;
      lastError = null;
      return nodes;
    } catch (err) {
      const msg = String(err?.message || err || '');
      if (/mediaKeys|encrypted|cross-origin|Access/i.test(msg)) {
        drmBlocked = true;
        lastError = msg;
      } else {
        lastError = msg || 'Unable to bind media element audio graph.';
      }
      return null;
    }
  }

  function isOfficialAdShowing() {
    try {
      if (window.__retuneAdShowing === true) return true;
      return Boolean(document.querySelector('.ad-showing, .ad-interrupting'));
    } catch {
      return false;
    }
  }

  function applySpeedAndPitch(media) {
    const target = media || queryPrimaryMedia();
    if (!target) return;

    if (isOfficialAdShowing()) {
      applyingPlaybackRate = true;
      try {
        if (Math.abs((target.playbackRate || 1) - 1) > 0.004) {
          target.playbackRate = 1;
        }
      } catch {
        // ignore
      } finally {
        setTimeout(() => { applyingPlaybackRate = false; }, 16);
      }
      return;
    }

    const maxSpeed = state.extendedSpeedUnlocked ? 16 : 5;
    const effectiveSpeed = state.bypass ? 1 : clamp(state.speed, 0.25, maxSpeed, 1);
    const preserve = state.bypass ? true : state.preservesPitch !== false;

    applyingPlaybackRate = true;
    try {
      if ('preservesPitch' in target) target.preservesPitch = preserve;
      if ('mozPreservesPitch' in target) target.mozPreservesPitch = preserve;
      if ('webkitPreservesPitch' in target) target.webkitPreservesPitch = preserve;
      if (Math.abs((target.playbackRate || 1) - effectiveSpeed) > 0.004) {
        target.playbackRate = effectiveSpeed;
      }
    } catch {
      // ignore element rate rejection
    } finally {
      setTimeout(() => {
        applyingPlaybackRate = false;
      }, 0);
    }
  }

  function applyDspParameters(media) {
    const target = media || queryPrimaryMedia();
    if (hasActiveDsp(state) && target) {
      ensureMediaConnectedToDsp(target);
    }
    if (!dspNodes) return;

    if (audioCtx && audioCtx.state === 'suspended' && target && !target.paused) {
      audioCtx.resume().catch(() => {});
    }

    const bypassed = Boolean(state.bypass);
    const reverbRatio = bypassed ? 0 : clamp(state.reverb / 100, 0, 1, 0);
    const echoRatio = bypassed ? 0 : clamp(state.echo / 100, 0, 1, 0);
    const eq = state.eq || {};

    dspNodes.bassFilter.gain.value = bypassed ? 0 : clamp(state.bass + (eq.band60 || 0), -24, 24, 0);
    dspNodes.eq250Filter.gain.value = bypassed ? 0 : clamp(eq.band250 || 0, -18, 18, 0);
    dspNodes.eq1kFilter.gain.value = bypassed ? 0 : clamp(eq.band1k || 0, -18, 18, 0);
    dspNodes.eq4kFilter.gain.value = bypassed ? 0 : clamp(eq.band4k || 0, -18, 18, 0);
    dspNodes.trebleFilter.gain.value = bypassed ? 0 : clamp(state.treble + (eq.band12k || 0), -24, 24, 0);
    dspNodes.lowpassFilter.frequency.value = bypassed ? 20000 : clamp(state.lowpass, 400, 20000, 20000);

    if (reverbRatio > 0 && !dspNodes.reverbReady) {
      dspNodes.convolver.buffer = createReverbImpulseResponse(audioCtx, 2.2, 2.6);
      dspNodes.panner.connect(dspNodes.convolver);
      dspNodes.convolver.connect(dspNodes.reverbWetGain);
      dspNodes.reverbWetGain.connect(dspNodes.masterGain);
      dspNodes.reverbReady = true;
    }

    dspNodes.dryGain.gain.value = bypassed ? 1 : Math.max(0.45, 1 - reverbRatio * 0.35);
    dspNodes.reverbWetGain.gain.value = reverbRatio * 0.95;
    dspNodes.echoWetGain.gain.value = echoRatio * 0.7;
    dspNodes.limiterNode.ratio.value = state.limiterEnabled === false ? 1 : 12;

    if (!bypassed && state.orbit8d) {
      startOrbit8dLoop();
    } else {
      stopOrbit8dLoop();
      dspNodes.panner.pan.value = bypassed ? 0 : clamp(state.balance, -1, 1, 0);
    }

    applyFidelityRouting();
  }

  function resolveActiveFidelityModel() {
    const f = state.fidelity || DEFAULT_FIDELITY;
    const id = f.restorationStage === 'neural-spectral-v2'
      ? 'retune-spectral-bwe-v2'
      : f.restorationStage === 'neural-lite'
        ? (f.neuralModelId || 'retune-bwe-lite-v1')
        : (f.neuralModelId || 'retune-spectral-bwe-v2');
    const map = window.__retuneFidelityModels || {};
    if (map[id]) return { id, model: map[id] };
    if (window.__retuneFidelityModel && (!id || window.__retuneFidelityModel.id === id)) {
      return { id: window.__retuneFidelityModel.id || id, model: window.__retuneFidelityModel };
    }
    return { id, model: window.__retuneFidelityModel || null };
  }

  function syncFidelityWorkletParams() {
    if (!fidelityWorkletNode) return;
    try {
      const resolved = resolveActiveFidelityModel();
      if (resolved.model && resolved.id !== lastSentModelId) {
        lastSentModelId = resolved.id;
        fidelityWorkletNode.port.postMessage({ type: 'model', model: resolved.model });
      }
      fidelityWorkletNode.port.postMessage({
        type: 'config',
        params: {
          ...state.fidelity,
          abBypass: Boolean(state.bypass || state.fidelity?.abBypass),
          resonanceEnabled: Boolean(!state.bypass && !drmBlocked && resonanceConfig?.enabled),
          resonanceAbBypass: Boolean(state.bypass || resonanceConfig?.abBypass),
          resonanceMixMode: resonanceConfig?.mixMode || 'original',
          syllableCapture: Boolean(!drmBlocked && syllableCaptureEnabled)
        }
      });
    } catch {
      // ignore closed port
    }
  }

  function disposeFidelityNodes() {
    const hadWorklet = Boolean(fidelityWorkletNode);
    const hadFallback = Boolean(fidelityFallbackNodes);
    if (!hadWorklet && !hadFallback) {
      fidelityWorkletLoadPromise = null;
      fidelityTelemetry.backend = drmBlocked ? 'blocked-drm' : 'inactive';
      fidelityTelemetry.activeStages = { dsp: false, neural: false, spatial: false };
      fidelityTelemetry.neuralContributing = false;
      return;
    }
    try {
      if (dspNodes?.masterGain) {
        dspNodes.masterGain.disconnect();
      }
    } catch {
      // ignore
    }
    if (fidelityWorkletNode) {
      try {
        fidelityWorkletNode.port.onmessage = null;
        fidelityWorkletNode.disconnect();
      } catch {
        // ignore
      }
      fidelityWorkletNode = null;
      lastSentModelId = null;
    }
    if (fidelityFallbackNodes) {
      try {
        fidelityFallbackNodes.airFilter.disconnect();
        fidelityFallbackNodes.splitter.disconnect();
        fidelityFallbackNodes.delayL.disconnect();
        fidelityFallbackNodes.delayR.disconnect();
        fidelityFallbackNodes.crossGainL.disconnect();
        fidelityFallbackNodes.crossGainR.disconnect();
        fidelityFallbackNodes.merger.disconnect();
      } catch {
        // ignore
      }
      fidelityFallbackNodes = null;
    }
    fidelityWorkletLoadPromise = null;
    try {
      if (dspNodes?.masterGain && dspNodes?.limiterNode) {
        dspNodes.masterGain.connect(dspNodes.limiterNode);
      }
    } catch {
      // ignore
    }
    fidelityTelemetry.backend = drmBlocked ? 'blocked-drm' : 'inactive';
    fidelityTelemetry.rtf = 0;
    fidelityTelemetry.bypassed = false;
    fidelityTelemetry.neuralContributing = false;
    fidelityTelemetry.activeStages = { dsp: false, neural: false, spatial: false };
    fidelityTelemetry.latencyMs = 0;
  }

  function ensureFidelityWorklet() {
    if (fidelityWorkletNode || fidelityWorkletLoadPromise) return fidelityWorkletLoadPromise;
    if (!audioCtx || !dspNodes) return null;
    if (!audioCtx.audioWorklet || typeof AudioWorkletNode !== 'function' || !window.__retuneFidelityWorkletSource) {
      fidelityTelemetry.backend = 'web-audio-node-fallback';
      fidelityTelemetry.cspFallback = true;
      fidelityTelemetry.workletError = 'AudioWorklet API or source unavailable on this origin; using classical node fallback.';
      ensureFidelityNodeFallback();
      return null;
    }

    const workletSrc = window.__retuneFidelityWorkletSource;
    const blob = new Blob([workletSrc], { type: 'application/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    const toTrustedScriptUrl = (url) => (
      typeof window.__retuneTrustedScriptUrl === 'function' ? window.__retuneTrustedScriptUrl(url) : url
    );
    const loadWorkletModule = async () => {
      try {
        await audioCtx.audioWorklet.addModule(toTrustedScriptUrl(blobUrl));
        return true;
      } catch (blobErr) {
        try {
          const dataUrl = `data:text/javascript;base64,${btoa(unescape(encodeURIComponent(workletSrc)))}`;
          await audioCtx.audioWorklet.addModule(toTrustedScriptUrl(dataUrl));
          return true;
        } catch {
          throw blobErr;
        }
      }
    };
    fidelityWorkletLoadPromise = loadWorkletModule()
      .then(() => {
        URL.revokeObjectURL(blobUrl);
        if (!audioCtx || !dspNodes || !hasActiveFidelity(state)) {
          fidelityWorkletLoadPromise = null;
          return null;
        }
        const node = new AudioWorkletNode(audioCtx, 'retune-fidelity-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [Math.max(2, Math.min(8, audioCtx.destination.maxChannelCount || 2))]
        });
        node.port.onmessage = (ev) => {
          const msg = ev?.data || {};
          if (msg.type === 'telemetry') {
            fidelityTelemetry.rtf = msg.rtf || 0;
            fidelityTelemetry.avgRtf = msg.avgRtf ?? fidelityTelemetry.avgRtf;
            fidelityTelemetry.peakRtf = msg.peakRtf ?? fidelityTelemetry.peakRtf;
            fidelityTelemetry.belowResolution = Boolean(msg.belowResolution);
            fidelityTelemetry.timingSource = msg.timingSource || 'date-now-windowed';
            fidelityTelemetry.autoFallbackTriggered = Boolean(msg.autoFallbackTriggered);
            fidelityTelemetry.bypassed = Boolean(msg.bypassed);
            fidelityTelemetry.processedFrames = msg.processedFrames || 0;
            fidelityTelemetry.processedBlocks = msg.processedBlocks || 0;
            fidelityTelemetry.inferenceExecutions = msg.inferenceExecutions || 0;
            fidelityTelemetry.underrunCount = msg.underrunCount || 0;
            fidelityTelemetry.inputRmsDb = msg.inputRmsDb ?? -120;
            fidelityTelemetry.outputRmsDb = msg.outputRmsDb ?? -120;
            fidelityTelemetry.neuralResidualRmsDb = msg.neuralResidualRmsDb ?? -120;
            fidelityTelemetry.deltaRmsDb = msg.deltaRmsDb ?? -120;
            fidelityTelemetry.audioSignalPresent = Boolean(msg.audioSignalPresent);
            fidelityTelemetry.neuralContributing = Boolean(msg.neuralContributing);
            if (msg.activeStages) fidelityTelemetry.activeStages = msg.activeStages;
            if (msg.resonance) {
              const media = queryPrimaryMedia();
              const sr = audioCtx?.sampleRate || 48000;
              const pMs = media ? Math.round((media.currentTime || 0) * 1000) : 0;
              const delayMs = Number((((msg.resonance.delaySamples || 1024) + (msg.resonance.bufferedFrames || 0)) / sr * 1000).toFixed(2));
              resonanceClock.providerMediaTimeMs = pMs;
              resonanceClock.bufferedProcessingDelayMs = delayMs;
              resonanceClock.outputPresentationTimeMs = Math.max(0, Math.round(pMs - delayMs));
              resonanceClock.workletBufferedFrames = msg.resonance.bufferedFrames || 0;
              resonanceClock.workletUnderruns = msg.resonance.underruns || 0;
              resonanceClock.missingSamples = msg.resonance.missingSamples || 0;
              resonanceClock.discontinuities = msg.resonance.discontinuities || 0;
              resonanceClock.pipelineDelayMs = msg.resonance.pipelineDelayMs || 0;
              resonanceClock.wetMix = msg.resonance.wetMix || 0;
            }
          } else if (msg.type === 'resonance-pcm') {
            const media = queryPrimaryMedia();
            if (isMediaDrmProtected(media)) {
              drmBlocked = true;
              window.retuneApp?.resonanceReportProtectedMedia?.(true);
              return;
            }
            const lvl = measureBlockLevel(msg.left);
            signalPath.workletPcmBlocks += 1;
            signalPath.lastBlockRmsDb = lvl.rmsDb;
            signalPath.lastBlockPeak = lvl.peak;
            if (lvl.peak > 1e-4) signalPath.workletNonSilentBlocks += 1;

            const currentTimeMs = media ? Math.round((media.currentTime || 0) * 1000) : 0;
            if (syllableCaptureEnabled && msg.left) {
              appendSyllablePcm(msg.left, msg.right, msg.sampleRate || 48000, currentTimeMs, media);
            }
            if (msg.syllableOnly || !resonanceConfig?.enabled || !window.retuneApp?.resonanceProcessPcm || resonanceInFlight >= 24) {
              return;
            }
            // Prevent hidden, paused, or muted tabs from contending on the single shared neural worker
            if (document.hidden && (!media || media.paused || media.muted)) {
              return;
            }
            const reqEpoch = resonanceStreamEpoch;
            resonanceInFlight += 1;
            signalPath.ipcForwardedBlocks += 1;
            const startSampleIdx = typeof msg.startSampleIdx === 'number' ? msg.startSampleIdx : null;
            Promise.resolve(window.retuneApp.resonanceProcessPcm({
              left: msg.left,
              right: msg.right,
              startSampleIdx,
              sampleRate: msg.sampleRate || 48000,
              currentTimeMs,
              mediaTimeMs: currentTimeMs,
              epoch: reqEpoch,
              streamId: resonanceStreamId,
              abBypass: Boolean(state.bypass || resonanceConfig.abBypass || resonanceConfig.mixMode === 'original')
            }))
              .then((res) => {
                if (!res || !res.ok) {
                  signalPath.ipcErrors += 1;
                  signalPath.lastIpcReason = res?.error || 'ipc-error';
                  return;
                }
                if (res.stale) {
                  signalPath.ipcStaleBlocks += 1;
                  signalPath.lastIpcReason = 'stale-epoch';
                  if (typeof res.serverEpoch === 'number' && res.serverEpoch > resonanceStreamEpoch) {
                    resonanceStreamEpoch = res.serverEpoch;
                    try { fidelityWorkletNode?.port?.postMessage({ type: 'resonance-reset', epoch: resonanceStreamEpoch }); } catch {}
                  }
                  return;
                }
                if (res.backpressure || res.recovering || res.bypassed || res.initializing || res.processed === false) {
                  signalPath.ipcBypassedBlocks += 1;
                  signalPath.lastIpcReason = res.backpressure
                    ? 'backpressure-bypass'
                    : res.recovering
                      ? 'worker-recovering'
                      : res.initializing
                        ? 'worker-initializing'
                        : 'bypassed';
                  return;
                }
                if (!fidelityWorkletNode || reqEpoch !== resonanceStreamEpoch) {
                  signalPath.ipcStaleBlocks += 1;
                  signalPath.lastIpcReason = 'epoch-advanced-in-flight';
                  return;
                }
                signalPath.ipcProcessedBlocks += 1;
                signalPath.lastIpcReason = 'processing';
                resonanceClock.lastRtf = res.rtf ?? resonanceClock.lastRtf;
                if (Array.isArray(res.stemMeters)) {
                  resonanceClock.stemMeters = res.stemMeters;
                }
                const toTransferableF32 = (raw) => {
                  if (!raw) return null;
                  if (raw instanceof Float32Array) {
                    return raw.byteOffset === 0 && raw.byteLength === raw.buffer.byteLength
                      ? raw
                      : new Float32Array(raw);
                  }
                  if (ArrayBuffer.isView(raw)) return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
                  if (Array.isArray(raw)) return new Float32Array(raw);
                  return null;
                };
                const pL = toTransferableF32(res.left);
                const pR = toTransferableF32(res.right) || (pL ? new Float32Array(pL) : null);
                if (pL && pL.length > 0 && pR) {
                  const algoSamples = Number.isFinite(Number(res.algorithmicLatencySamples))
                    ? Number(res.algorithmicLatencySamples)
                    : Math.max(256, Math.round((res.algorithmicLatencyMs || 8.0) * ((msg.sampleRate || 48000) / 1000)));
                  fidelityWorkletNode.port.postMessage(
                    {
                      type: 'resonance-processed',
                      left: pL,
                      right: pR,
                      delaySamples: algoSamples,
                      startSampleIdx: typeof res.startSampleIdx === 'number' ? res.startSampleIdx : startSampleIdx,
                      epoch: reqEpoch
                    },
                    [pL.buffer, pR.buffer]
                  );
                }
                const now = performance.now();
                if (now - lastScenePushTs >= 32 && window.__retuneSceneEngine?.setStemTelemetry) {
                  lastScenePushTs = now;
                  const toEnergy = (name) => {
                    const m = (res.stemMeters || []).find((x) => x.name === name);
                    if (!m || !Number.isFinite(Number(m.rmsDb))) return 0;
                    return Math.max(0, Math.min(1, (Number(m.rmsDb) + 60) / 54));
                  };
                  window.__retuneSceneEngine.setStemTelemetry({
                    active: Boolean(resonanceConfig.enabled && !resonanceConfig.abBypass && resonanceConfig.mixMode !== 'original'),
                    vocals: toEnergy('vocals'),
                    drums: toEnergy('drums'),
                    bass: toEnergy('bass'),
                    other: toEnergy('other')
                  });
                }
              })
              .catch(() => {})
              .finally(() => {
                resonanceInFlight = Math.max(0, resonanceInFlight - 1);
              });
          }
        };
        const resolved = resolveActiveFidelityModel();
        if (resolved.model) {
          lastSentModelId = resolved.id;
          node.port.postMessage({ type: 'model', model: resolved.model });
        }
        fidelityWorkletNode = node;
        fidelityWorkletLoadPromise = null;
        try {
          dspNodes.masterGain.disconnect();
        } catch {
          // ignore
        }
        dspNodes.masterGain.connect(node);
        node.connect(dspNodes.limiterNode);
        fidelityTelemetry.backend = 'audioworklet-cpu';
        fidelityTelemetry.cspFallback = false;
        fidelityTelemetry.workletError = null;
        fidelityTelemetry.latencyMs = Number((((audioCtx.baseLatency || 0.01) + 128 / (audioCtx.sampleRate || 48000)) * 1000).toFixed(2));
        // Sync new AudioWorklet processor epoch before any params/PCM flow (prevents silent drop when client epoch > 0)
        node.port.postMessage({ type: 'resonance-reset', epoch: resonanceStreamEpoch });
        syncFidelityWorkletParams();
        return node;
      })
      .catch((err) => {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore
        }
        fidelityWorkletLoadPromise = null;
        fidelityTelemetry.backend = 'web-audio-node-fallback';
        fidelityTelemetry.cspFallback = true;
        fidelityTelemetry.workletError = err?.message || 'CSP blocked Blob AudioWorklet; fell back cleanly to classical Web Audio nodes.';
        ensureFidelityNodeFallback();
        return null;
      });
    return fidelityWorkletLoadPromise;
  }

  function ensureFidelityNodeFallback() {
    if (fidelityFallbackNodes || !audioCtx || !dspNodes) return fidelityFallbackNodes;
    // CSP-safe pure Web Audio M/S + binaural delay crossfeed + HF air shelf fallback
    const splitter = audioCtx.createChannelSplitter(2);
    const merger = audioCtx.createChannelMerger(2);
    const delayL = audioCtx.createDelay(0.05);
    const delayR = audioCtx.createDelay(0.05);
    delayL.delayTime.value = 0.00028;
    delayR.delayTime.value = 0.00028;
    const crossGainL = audioCtx.createGain();
    const crossGainR = audioCtx.createGain();
    const airFilter = audioCtx.createBiquadFilter();
    airFilter.type = 'highshelf';
    airFilter.frequency.value = 8500;
    airFilter.gain.value = 0;

    try {
      dspNodes.masterGain.disconnect();
    } catch {
      // ignore
    }
    dspNodes.masterGain.connect(airFilter);
    airFilter.connect(splitter);
    splitter.connect(merger, 0, 0);
    splitter.connect(merger, 1, 1);
    splitter.connect(delayR, 0);
    delayR.connect(crossGainR);
    crossGainR.connect(merger, 0, 1);
    splitter.connect(delayL, 1);
    delayL.connect(crossGainL);
    crossGainL.connect(merger, 0, 0);
    merger.connect(dspNodes.limiterNode);

    fidelityFallbackNodes = { splitter, merger, delayL, delayR, crossGainL, crossGainR, airFilter };
    updateFidelityNodeFallbackParams();
    return fidelityFallbackNodes;
  }

  function updateFidelityNodeFallbackParams() {
    if (!fidelityFallbackNodes) return;
    const f = state.fidelity || DEFAULT_FIDELITY;
    const off = state.bypass || f.abBypass || f.mode === 'disabled';
    const cross = off || (!f.spatialEnabled && f.mode !== 'spatial' && !(f.mode === 'custom' && f.customStages?.spatial)) || f.outputMode === 'speakers'
      ? 0
      : clamp(0.18 * (f.spatialIntensity || 0.5), 0, 0.35, 0);
    const hasDspStage = f.restorationStage && f.restorationStage !== 'off';
    const air = off || (!hasDspStage && f.mode !== 'dsp-only' && f.mode !== 'neural-lite' && f.mode !== 'neural-spectral-v2' && !(f.mode === 'custom' && f.customStages?.dspRestore))
      ? 0
      : clamp((f.restorationAmount || 0.5) * 4.5, 0, 5, 0);
    fidelityFallbackNodes.crossGainL.gain.value = cross;
    fidelityFallbackNodes.crossGainR.gain.value = cross;
    fidelityFallbackNodes.airFilter.gain.value = air;
  }

  function applyFidelityRouting() {
    if (!dspNodes) return;
    if (!hasActiveFidelity(state)) {
      disposeFidelityNodes();
      return;
    }

    if (fidelityWorkletNode) {
      syncFidelityWorkletParams();
    } else if (fidelityFallbackNodes) {
      updateFidelityNodeFallbackParams();
    } else {
      ensureFidelityWorklet();
    }
  }

  function bindMediaElement(media) {
    if (!media) return;
    if (!boundElements.has(media)) {
      boundElements.add(media);
      media.addEventListener('play', () => {
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        applySpeedAndPitch(media);
        applyDspParameters(media);
      });
      media.addEventListener('ratechange', () => {
        if (applyingPlaybackRate) return;
        const maxSpeed = state.extendedSpeedUnlocked ? 16 : 5;
        const expected = state.bypass ? 1 : clamp(state.speed, 0.25, maxSpeed, 1);
        if (Math.abs((media.playbackRate || 1) - expected) > 0.01) {
          applySpeedAndPitch(media);
        }
      });
      media.addEventListener('loadedmetadata', () => {
        if (!isUsableMediaElement(media) || media !== queryPrimaryMedia()) return;
        applySpeedAndPitch(media);
        if (hasActiveDsp(state)) applyDspParameters(media);
        resetSyllableBuffer();
        if (resonanceConfig?.enabled) {
          bumpResonanceEpoch();
        }
      });
      media.addEventListener('seeked', () => {
        if (!isUsableMediaElement(media) || media !== queryPrimaryMedia()) return;
        resetSyllableBuffer();
        if (resonanceConfig?.enabled) {
          bumpResonanceEpoch();
        }
      });
    }
    applySpeedAndPitch(media);
    if (hasActiveDsp(state)) {
      applyDspParameters(media);
    }
  }

  function ensureAnalyserForMedia(media) {
    const target = media || queryPrimaryMedia();
    const analyser = ensureAnalyserNode();
    if (!analyser || !target) return analyser;

    if (mediaSources.has(target)) {
      if (audioCtx && audioCtx.state === 'suspended' && !target.paused) {
        audioCtx.resume().catch(() => {});
      }
      return analyser;
    }

    if (dspNodes?.limiterNode) {
      ensureMediaConnectedToDsp(target);
      return analyser;
    }

    if (isMediaDrmProtected(target)) {
      drmBlocked = true;
      return null;
    }

    if (!streamSources.has(target)) {
      try {
        const captureFn = target.captureStream || target.mozCaptureStream;
        if (typeof captureFn === 'function') {
          const ms = captureFn.call(target);
          if (ms && ms.getAudioTracks().length > 0) {
            const src = audioCtx.createMediaStreamSource(ms);
            src.connect(analyser);
            streamSources.set(target, src);
          }
        }
      } catch {
        // Fallback when captureStream is unavailable
      }
    }
    if (audioCtx && audioCtx.state === 'suspended' && !target.paused) {
      audioCtx.resume().catch(() => {});
    }
    return analyser;
  }

  function releaseVisualizerContextIfIdle() {
    // Critical invariant: NEVER suspend AudioContext when a MediaElementAudioSourceNode
    // owns element output routing, otherwise audio playback goes completely silent.
    if (hasBoundMediaElement || hasActiveDsp(state)) {
      return false;
    }
    if (audioCtx && audioCtx.state === 'running') {
      audioCtx.suspend().catch(() => {});
      return true;
    }
    return false;
  }

  function notify(source = 'unknown') {
    const snapshot = cloneState();
    const status = getMediaStatus();
    for (const fn of listeners) {
      try {
        fn(snapshot, { source, ...status });
      } catch {
        // ignore subscriber errors
      }
    }
  }

  function getMediaStatus() {
    const media = queryPrimaryMedia();
    return {
      ok: true,
      hasMediaElement: Boolean(media),
      attached: Boolean(media && mediaSources.has(media)),
      hasBoundSource: hasBoundMediaElement,
      drmBlocked,
      error: lastError,
      contextState: audioCtx ? audioCtx.state : 'uninitialized',
      hasActiveDsp: hasActiveDsp(state),
      hasActiveFidelity: hasActiveFidelity(state),
      maxChannelCount: audioCtx?.destination?.maxChannelCount || 2,
      sampleRate: audioCtx?.sampleRate || 48000,
      fidelity: (() => {
        const resolved = resolveActiveFidelityModel();
        const model = resolved.model;
        const ab = Boolean(state.bypass || state.fidelity?.abBypass);
        const effMode = drmBlocked
          ? 'blocked-drm'
          : state.fidelity?.mode === 'disabled'
            ? 'disabled'
            : ab
              ? 'bypassed'
              : fidelityTelemetry.autoFallbackTriggered
                ? 'budget-fallback'
                : fidelityTelemetry.cspFallback
                  ? 'csp-node-fallback'
                  : (state.fidelity?.mode || 'disabled');
        return {
          mode: state.fidelity?.mode || 'disabled',
          effectiveMode: effMode,
          restorationStage: state.fidelity?.restorationStage || 'off',
          spatialEnabled: Boolean(state.fidelity?.spatialEnabled),
          spatialPresetId: state.fidelity?.spatialPresetId || 'cinema',
          outputMode: state.fidelity?.outputMode || 'headphones',
          abBypass: Boolean(state.fidelity?.abBypass),
          modelId: resolved.id,
          modelVersion: model?.version || null,
          modelSha256: model?.sha256 ? String(model.sha256).slice(0, 12) : null,
          modelVerified: Boolean(model?.sha256 || model?.weights),
          modelLoaded: Boolean(model),
          processorInitialized: Boolean(fidelityWorkletNode),
          neuralInferenceActive: Boolean(fidelityTelemetry.activeStages?.neural),
          contextLatencyMs: Number(((audioCtx?.baseLatency || 0) * 1000).toFixed(2)),
          drmBlocked,
          ...fidelityTelemetry
        };
      })()
    };
  }

  function applyState(patch = {}, opts = {}) {
    const source = opts.source || 'unknown';
    const next = normalizeState(patch, opts.replace ? DEFAULT_STATE : state);
    state = next;
    hydrated = true;
    if (opts.markUserModified !== false) {
      userModified = true;
    }
    const media = opts.media || queryPrimaryMedia();
    if (media) bindMediaElement(media);
    applySpeedAndPitch(media);
    applyDspParameters(media);
    if (!opts.silent) {
      notify(source);
    }
    if (opts.syncToShell !== false && window.retuneApp && typeof window.retuneApp.syncAudioState === 'function') {
      if (source !== 'retune-shell' && source !== 'bootstrap') {
        try {
          window.retuneApp.syncAudioState(cloneState());
        } catch {
          // ignore sync errors
        }
      }
    }
    return {
      ...getMediaStatus(),
      state: cloneState()
    };
  }

  function hydrateInitial(patch = {}, opts = {}) {
    const source = opts.source || 'bootstrap';
    if (hydrated && (userModified || source === 'bootstrap')) {
      // Do not clobber already-hydrated or user-adjusted audio state during layout/theme updates
      return { ...getMediaStatus(), state: cloneState(), skipped: true };
    }
    return applyState(patch, {
      ...opts,
      source,
      markUserModified: false,
      syncToShell: false
    });
  }

  function reset(opts = {}) {
    return applyState(DEFAULT_STATE, {
      replace: true,
      source: opts.source || 'reset',
      syncToShell: opts.syncToShell !== false
    });
  }

  function getDiagnostics() {
    const media = queryPrimaryMedia();
    return {
      ...getMediaStatus(),
      state: cloneState(),
      mediaPlaybackRate: media ? media.playbackRate : null,
      mediaPreservesPitch: media ? media.preservesPitch : null,
      dsp: dspNodes
        ? {
            bassGainDb: dspNodes.bassFilter.gain.value,
            eq250GainDb: dspNodes.eq250Filter.gain.value,
            eq1kGainDb: dspNodes.eq1kFilter.gain.value,
            eq4kGainDb: dspNodes.eq4kFilter.gain.value,
            trebleGainDb: dspNodes.trebleFilter.gain.value,
            lowpassFreqHz: dspNodes.lowpassFilter.frequency.value,
            pan: dspNodes.panner.pan.value,
            dryGain: dspNodes.dryGain.gain.value,
            reverbWetGain: dspNodes.reverbWetGain.gain.value,
            echoWetGain: dspNodes.echoWetGain.gain.value,
            limiterRatio: dspNodes.limiterNode.ratio.value
          }
        : null
    };
  }

  function applyResonanceConfig(nextRes) {
    if (!nextRes || typeof nextRes !== 'object') return getResonanceDiagnostics();
    const prevKey = `${resonanceConfig.enabled}|${resonanceConfig.processingMode}|${resonanceConfig.selectedStemModelId || ''}|${resonanceConfig.selectedVocalStemModelId || ''}|${resonanceConfig.selectedFourStemModelId || ''}`;
    resonanceConfig = {
      ...resonanceConfig,
      ...nextRes
    };
    const nextKey = `${resonanceConfig.enabled}|${resonanceConfig.processingMode}|${resonanceConfig.selectedStemModelId || ''}|${resonanceConfig.selectedVocalStemModelId || ''}|${resonanceConfig.selectedFourStemModelId || ''}`;
    if (prevKey !== nextKey || nextRes.enabled === false) {
      bumpResonanceEpoch();
    }
    const media = queryPrimaryMedia();
    if (isMediaDrmProtected(media)) {
      drmBlocked = true;
      window.retuneApp?.resonanceReportProtectedMedia?.(true);
    }
    if (media) bindMediaElement(media);
    applyDspParameters(media);
    if (fidelityWorkletNode) syncFidelityWorkletParams();
    if (!resonanceConfig.enabled) {
      window.__retuneSceneEngine?.setStemTelemetry?.({ active: false, vocals: 0, drums: 0, bass: 0, other: 0 });
    }
    notify('resonance-config');
    return getResonanceDiagnostics();
  }

  function setSyllableCaptureEnabled(flag) {
    const next = Boolean(flag);
    if (syllableCaptureEnabled === next) return next;
    syllableCaptureEnabled = next;
    if (!next) {
      resetSyllableBuffer();
    }
    const media = queryPrimaryMedia();
    if (media) bindMediaElement(media);
    applyDspParameters(media);
    if (fidelityWorkletNode) syncFidelityWorkletParams();
    return syllableCaptureEnabled;
  }

  // Ensure lazily created YouTube Music <video>/<audio> elements bind immediately when Resonance or Syllable Capture is active
  let mediaBindRetryTimer = null;
  function onDocumentMediaActivity(ev) {
    if (!resonanceConfig?.enabled && !syllableCaptureEnabled && !hasActiveDsp(state)) return;
    const target = ev?.target;
    if (isUsableMediaElement(target)) {
      bindMediaElement(target);
      applyDspParameters(target);
      if (audioCtx && audioCtx.state === 'suspended' && !target.paused) {
        audioCtx.resume().catch(() => {});
      }
    }
  }
  try {
    document.addEventListener('play', onDocumentMediaActivity, true);
    document.addEventListener('playing', onDocumentMediaActivity, true);
    document.addEventListener('loadedmetadata', onDocumentMediaActivity, true);
    mediaBindRetryTimer = setInterval(() => {
      if (!resonanceConfig?.enabled && !syllableCaptureEnabled) return;
      const m = queryPrimaryMedia();
      if (m && !mediaSources.has(m) && !isMediaDrmProtected(m)) {
        bindMediaElement(m);
        applyDspParameters(m);
      }
      if (audioCtx && audioCtx.state === 'suspended' && m && !m.paused) {
        audioCtx.resume().catch(() => {});
      }
    }, 1500);
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => {
        if (mediaBindRetryTimer) clearInterval(mediaBindRetryTimer);
      });
    }
  } catch {}

  function getSignalPathDiagnostics() {
    const media = queryPrimaryMedia();
    const ctxState = audioCtx ? audioCtx.state : 'uninitialized';
    const realWetActive = Boolean(signalPath.ipcProcessedBlocks > 0 && resonanceClock.wetMix > 0.05);
    let stage = 'initialized';
    if (!media) stage = 'no-media';
    else if (drmBlocked) stage = 'drm-blocked';
    else if (ctxState === 'suspended') stage = 'context-suspended';
    else if (fidelityTelemetry.workletError) stage = 'worklet-failed';
    else if (!fidelityWorkletNode) stage = 'worklet-uninitialized';
    else if (signalPath.workletPcmBlocks === 0) stage = 'waiting-worklet-pcm';
    else if (signalPath.workletNonSilentBlocks === 0) stage = 'receiving-silence';
    else if (resonanceConfig?.enabled && signalPath.ipcProcessedBlocks === 0) stage = 'forwarding-bypassed';
    else if (realWetActive) stage = 'processing-neural';
    else stage = 'receiving-valid-pcm';
    return {
      ...signalPath,
      stage,
      realWetActive,
      clientEpoch: resonanceStreamEpoch,
      streamId: resonanceStreamId,
      syllableCaptureEnabled,
      adShowing: isOfficialAdShowing(),
      syllableDurationMs: Math.round((syllableTotalSamples / SYLLABLE_SR) * 1000)
    };
  }

  function getResonanceDiagnostics() {
    const sp = getSignalPathDiagnostics();
    return {
      ...resonanceConfig,
      drmBlocked,
      workletReady: Boolean(fidelityWorkletNode),
      signalPath: sp,
      clock: {
        ...resonanceClock,
        wetMix: sp.realWetActive ? resonanceClock.wetMix : 0
      }
    };
  }

  function getPipelineLatencyMs() {
    const media = queryPrimaryMedia();
    if (!media || drmBlocked) return 0;
    const baseMs = Number(state?.fidelity?.neuralActive ? 12 : 0);
    const rawCtxOut = ((Number(audioCtx?.outputLatency) || 0) + (Number(audioCtx?.baseLatency) || 0)) * 1000;
    const ctxOutMs = Number.isFinite(rawCtxOut) && rawCtxOut > 0 ? Math.min(150, rawCtxOut) : 0;
    if (!resonanceConfig.enabled || !fidelityWorkletNode) {
      return Math.round(baseMs + ctxOutMs);
    }
    const workletDelayMs = Number(resonanceClock?.pipelineDelayMs) || Number(resonanceClock?.bufferedProcessingDelayMs) || 0;
    // Keep reporting dry-matched worklet delay during Instant Bypass so lyrics never jump by ~469 ms
    if (workletDelayMs > 0) {
      return Math.round(baseMs + workletDelayMs + ctxOutMs);
    }
    if (resonanceConfig.abBypass || resonanceConfig.mixMode === 'original') {
      return Math.round(baseMs + ctxOutMs);
    }
    const resMs = Number(resonanceClock?.algoLatencyMs) || ((4096 / (audioCtx?.sampleRate || 48000)) * 1000);
    return Math.round(baseMs + resMs + ctxOutMs);
  }

  function getVideoAvSyncStatus() {
    const media = queryPrimaryMedia();
    const hasActiveVideo = Boolean(media && media.tagName === 'VIDEO' && (media.videoWidth > 0 || media.readyState >= 1));
    const isLiveStream = Boolean(media && media.duration === Infinity);
    const delayMs = hasActiveVideo ? getPipelineLatencyMs() : 0;
    if (!hasActiveVideo || !resonanceConfig?.enabled || resonanceConfig.abBypass || resonanceConfig.mixMode === 'original') {
      return {
        hasActiveVideo,
        isLiveStream,
        pipelineDelayMs: delayMs,
        syncStatus: 'locked',
        message: 'Direct or DSP-only audio keeps video and sound tightly locked (<15 ms).'
      };
    }
    if (delayMs > 1500) {
      return {
        hasActiveVideo,
        isLiveStream,
        pipelineDelayMs: delayMs,
        syncStatus: 'buffered-av-drift-warning',
        message: `Neural buffering (${Math.round(delayMs)} ms) exceeds comfortable video lip-sync. Switch to Live (~341 ms) for video.`
      };
    }
    return {
      hasActiveVideo,
      isLiveStream,
      pipelineDelayMs: delayMs,
      syncStatus: 'live-latency-advisory',
      message: `Live neural separation active (~${Math.round(delayMs)} ms audio delay).`
    };
  }

  function getSyllableMonoWindow(maxSeconds = 20) {
    const win = getSyllableAudioWindow?.();
    if (!win?.mono || win.mono.length === 0) return null;
    const sr = win.sampleRate || SYLLABLE_SR || 16000;
    const maxLen = Math.max(sr, Math.round(sr * Math.max(2, Math.min(30, Number(maxSeconds) || 20))));
    const slice = win.mono.length > maxLen ? win.mono.subarray(win.mono.length - maxLen) : win.mono;
    return { mono: slice, sampleRate: sr, durationSec: slice.length / sr };
  }

  const INLINE_VIDEO_PRESETS = {
    clean: { presetId: 'clean', speed: 1, preservesPitch: true, eq: { band60: 0, band250: 0, band1k: 0, band4k: 0, band12k: 0 }, bass: 0, treble: 0, reverb: 0, echo: 0, lowpass: 20000, orbit8d: false, balance: 0 },
    'dialogue-clarity': { presetId: 'dialogue-clarity', eq: { band60: -5, band250: -2, band1k: 4, band4k: 6, band12k: 2 }, bass: -4, treble: 2, reverb: 0, echo: 0, lowpass: 14000, limiterEnabled: true },
    'podcast-studio': { presetId: 'podcast-studio', eq: { band60: -3, band250: 1, band1k: 3, band4k: 4, band12k: 1 }, bass: -1, treble: 1, reverb: 0, echo: 0, lowpass: 13000, limiterEnabled: true },
    'cinema-video': { presetId: 'cinema-video', eq: { band60: 3, band250: 0, band1k: 2, band4k: 3, band12k: 2 }, bass: 3, treble: 2, reverb: 0, echo: 0, lowpass: 20000, limiterEnabled: true },
    'late-night': { presetId: 'late-night', eq: { band60: -4, band250: 1, band1k: 2, band4k: 1, band12k: -3 }, bass: -3, treble: -2, reverb: 0, echo: 0, lowpass: 11000, limiterEnabled: true }
  };

  function applyPreset(presetId) {
    const patch = INLINE_VIDEO_PRESETS[presetId];
    if (!patch) return false;
    applyState(patch, { source: 'retune-preset' });
    return true;
  }

  window.__retuneAudioEngine = {
    version: 1,
    getState: () => cloneState(),
    getMediaStatus,
    getDiagnostics,
    getPipelineLatencyMs,
    getVideoAvSyncStatus,
    getSyllableMonoWindow,
    applyPreset,
    getAudioContext: () => audioCtx,
    getAnalyserNode: () => analyserNode,
    ensureAudioContext: ensureContext,
    ensureAnalyserForMedia,
    releaseVisualizerContextIfIdle,
    bindMediaElement,
    hydrateInitial,
    applyState,
    applyResonanceConfig,
    getResourceBudget: () => resonanceConfig?.resourceBudget || 'balanced',
    getResonanceDiagnostics,
    setSyllableCaptureEnabled,
    resetSyllableBuffer,
    getSyllableAudioWindow,
    getSyllableAudioSlice,
    reset,
    hasActiveDsp: () => hasActiveDsp(state),
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
})();
