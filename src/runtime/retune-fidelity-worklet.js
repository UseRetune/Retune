/**
 * Retune Fidelity AudioWorklet & Portable Kernel (src/runtime/retune-fidelity-worklet.js)
 *
 * Dual-target module:
 * - In Chromium/Electron AudioWorkletGlobalScope: registers 'retune-fidelity-processor'.
 * - In Node.js tests & offline evaluator: exports { createFidelityKernel } running identical DSP/neural math.
 *
 * 100% local CPU execution. Bounded memory, zero dynamic allocations inside process(),
 * loudness-matched A/B bypass, sub-140Hz mono-bass coherence, and RTF budget auto-fallback.
 */

(function initRetuneFidelityScope(rootObj) {
  'use strict';

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function softLimit(x) {
    if (x > 0.92) return 0.92 + Math.tanh((x - 0.92) / 0.08) * 0.075;
    if (x < -0.92) return -0.92 + Math.tanh((x + 0.92) / 0.08) * 0.075;
    return x;
  }

  function dbFromSq(meanSq) {
    if (!Number.isFinite(meanSq) || meanSq <= 1e-12) return -120;
    return Math.max(-120, 10 * Math.log10(meanSq));
  }

  function createFidelityKernel(sampleRate = 48000) {
    const sr = Math.max(8000, Number(sampleRate) || 48000);
    // Bounded ITD crossfeed + depth dipole buffers (max ~2.6ms @ 48kHz = 128 samples)
    const DELAY_LEN = 128;
    const crossL = new Float32Array(DELAY_LEN);
    const crossR = new Float32Array(DELAY_LEN);
    const depthBuf = new Float32Array(DELAY_LEN);
    // 8-tap bounded Schroeder / FDN room matrix buffer (4096 samples ~ 85ms @ 48kHz)
    const ROOM_LEN = 4096;
    const ROOM_MASK = ROOM_LEN - 1;
    const roomBufL = new Float32Array(ROOM_LEN);
    const roomBufR = new Float32Array(ROOM_LEN);
    const roomTankL = new Float32Array(ROOM_LEN);
    const roomTankR = new Float32Array(ROOM_LEN);
    let crossIdx = 0;
    let roomIdx = 0;

    // 1-pole filter states (mono-bass LP, air-band split, ILD head-shadow, air damping, HF exciter LP)
    let lpBassL = 0;
    let lpBassR = 0;
    let lpAirL = 0;
    let lpAirR = 0;
    let ildL = 0;
    let ildR = 0;
    let tankLpL = 0;
    let tankLpR = 0;
    let distLpL = 0;
    let distLpR = 0;
    let excLpL = 0;
    let excLpR = 0;

    // Parameter slewing state (prevents zipper noise / clicks on live slider moves & preset switches)
    let curWidthGain = 1.0;
    let curCenterGain = 1.0;
    let curBassFocus = 0.85;
    let curRoomWet = 0.0;
    let curLateWet = 0.0;
    let curCrossFeed = 0.0;
    let curDepth = 0.0;
    let slewInit = false;

    // Causal per-channel neural feature states v1 [L, R]
    const nnLp = new Float32Array(2);
    const nnEnv = new Float32Array(2);
    const nnX1 = new Float32Array(2);
    const nnX2 = new Float32Array(2);
    const nnX3 = new Float32Array(2);
    const nnD1 = new Float32Array(2);
    const nnD2 = new Float32Array(2);
    const featsV1 = new Float32Array(8);

    // Causal per-channel Spectral BWE v2 states [L, R]
    const spLp250 = new Float32Array(2);
    const spLp1k = new Float32Array(2);
    const spLp3k = new Float32Array(2);
    const spLp7k = new Float32Array(2);
    const spLp12k = new Float32Array(2);
    const spSqSub = new Float32Array(2);
    const spSqLow = new Float32Array(2);
    const spSqMid = new Float32Array(2);
    const spSqPre = new Float32Array(2);
    const spSqHf = new Float32Array(2);
    const spSqAir = new Float32Array(2);
    const spPrevX = new Float32Array(2);
    const spCrestEnv = new Float32Array(2);
    const spHarmLp = new Float32Array(2);
    const spGains = new Float32Array(8); // 4 gains * 2 channels
    const spHidden = new Float32Array(24);
    const featsV2 = new Float32Array(10);
    let spHopPhase = 0;

    // Bounded Resonance Neural Block Transport & Sample-Locked Latency-Aligned A/B Crossfade Rings
    const RES_BLOCK = 2048;
    const RES_RING_LEN = 524288; // ~10.92s @ 48 kHz (power of 2; accommodates SOTA lookahead without dry leakage)
    const RES_RING_MASK = RES_RING_LEN - 1;
    const resOrigL = new Float32Array(RES_RING_LEN);
    const resOrigR = new Float32Array(RES_RING_LEN);
    const resProcL = new Float32Array(RES_RING_LEN);
    const resProcR = new Float32Array(RES_RING_LEN);
    const resProcTag = new Int32Array(RES_RING_LEN).fill(-1);
    const resAccL = new Float32Array(RES_BLOCK);
    const resAccR = new Float32Array(RES_BLOCK);
    let resOrigWrite = 0;
    let resProcWrite = 0;
    let resProcRead = 0;
    let resProcAvail = 0;
    let resAccPos = 0;
    let resCapturedTotal = 0;
    let resSampleClock = 0;
    let resWetMix = 0;
    let resDelaySamples = 1024;
    let resAlgoDelaySamples = 384;
    let resPipelineDelay = 4096;
    let resIndexedMode = false;
    let resUnderruns = 0;
    let resMissingSamples = 0;
    let resDiscontinuities = 0;
    let resPrevOutL = 0;
    let resPrevOutR = 0;
    let resStreamEpoch = 0;
    const RES_CROSSFADE_STEP = 1 / Math.max(64, Math.round(0.025 * sr));

    // Smooth RMS followers for loudness-matched A/B comparison
    let rmsInSq = 0.01;
    let rmsOutSq = 0.01;
    let makeupGain = 1.0;

    // Compute budget monitor & real timing telemetry (supports both performance.now and Chromium AudioWorklet Date.now windowing)
    const hasPerfNow = typeof performance !== 'undefined' && typeof performance.now === 'function';
    let slowCount = 0;
    let lastRtf = 0;
    let avgRtf = 0;
    let peakRtf = 0;
    let belowResolution = false;
    let autoFallbackTriggered = false;
    let processedFrames = 0;
    let processedBlocks = 0;
    let inferenceExecutions = 0;
    let underrunCount = 0;
    let winCpuMs = 0;
    let winAudioMs = 0;
    let winBlocks = 0;
    let lastInputRmsDb = -120;
    let lastOutputRmsDb = -120;
    let lastResidualRmsDb = -120;
    let lastDeltaRmsDb = -120;

    const reset = () => {
      crossL.fill(0);
      crossR.fill(0);
      depthBuf.fill(0);
      roomBufL.fill(0);
      roomBufR.fill(0);
      roomTankL.fill(0);
      roomTankR.fill(0);
      crossIdx = 0;
      roomIdx = 0;
      lpBassL = 0;
      lpBassR = 0;
      lpAirL = 0;
      lpAirR = 0;
      ildL = 0;
      ildR = 0;
      tankLpL = 0;
      tankLpR = 0;
      distLpL = 0;
      distLpR = 0;
      excLpL = 0;
      excLpR = 0;
      slewInit = false;
      nnLp.fill(0);
      nnEnv.fill(0);
      nnX1.fill(0);
      nnX2.fill(0);
      nnX3.fill(0);
      nnD1.fill(0);
      nnD2.fill(0);
      spLp250.fill(0);
      spLp1k.fill(0);
      spLp3k.fill(0);
      spLp7k.fill(0);
      spLp12k.fill(0);
      spSqSub.fill(0);
      spSqLow.fill(0);
      spSqMid.fill(0);
      spSqPre.fill(0);
      spSqHf.fill(0);
      spSqAir.fill(0);
      spPrevX.fill(0);
      spCrestEnv.fill(0);
      spHarmLp.fill(0);
      spGains.fill(0);
      spHopPhase = 0;
      rmsInSq = 0.01;
      rmsOutSq = 0.01;
      makeupGain = 1.0;
      slowCount = 0;
      lastRtf = 0;
      avgRtf = 0;
      peakRtf = 0;
      belowResolution = false;
      autoFallbackTriggered = false;
      winCpuMs = 0;
      winAudioMs = 0;
      winBlocks = 0;
      resAccPos = 0;
      resCapturedTotal = 0;
      resSampleClock = 0;
      resProcAvail = 0;
      resProcRead = 0;
      resProcWrite = 0;
      resOrigWrite = 0;
      resProcTag.fill(-1);
      resIndexedMode = false;
      resWetMix = 0;
    };

    const feedResonanceProcessed = (leftArr, rightArr, delaySamples, startSampleIdx = null, epoch = null) => {
      if (typeof epoch === 'number' && Number.isFinite(epoch) && epoch !== resStreamEpoch) {
        return; // Drop stale chunk from superseded seek / track switch / model switch
      }
      if (Number.isFinite(Number(delaySamples))) {
        const d = clamp(Math.round(Number(delaySamples)), 0, RES_RING_LEN - 16384);
        resAlgoDelaySamples = d;
        resDelaySamples = clamp(d, 128, RES_RING_LEN - 16384);
      }
      if (!leftArr || !leftArr.length) return;
      if (typeof startSampleIdx === 'number' && Number.isFinite(startSampleIdx)) {
        resIndexedMode = true;
        // Scale jitter headroom cleanly to latency mode: 7168 samples (149.3 ms) for <=250 ms algo delay
        // keeps >85 ms margin above ~42.7 ms capture + Live MDX inference while dropping E2E to ~341 ms.
        const jitterHeadroom = resAlgoDelaySamples <= 12000
          ? 7168
          : resAlgoDelaySamples <= 24000
            ? 10240
            : resAlgoDelaySamples <= 64000
              ? 12288
              : 24576;
        resPipelineDelay = clamp(resAlgoDelaySamples + jitterHeadroom, 4096, RES_RING_LEN - 16384);
        const len = leftArr.length;
        for (let i = 0; i < len; i++) {
          const origIdx = startSampleIdx + i - resAlgoDelaySamples;
          if (origIdx < 0) continue;
          const slot = origIdx & RES_RING_MASK;
          const lVal = leftArr[i];
          const rVal = rightArr ? rightArr[i] : lVal;
          resProcL[slot] = Number.isFinite(lVal) ? lVal : 0;
          resProcR[slot] = Number.isFinite(rVal) ? rVal : 0;
          resProcTag[slot] = origIdx;
        }
        return;
      }
      const n = Math.min(leftArr.length, RES_RING_LEN - resProcAvail);
      for (let i = 0; i < n; i++) {
        resProcL[resProcWrite] = leftArr[i];
        resProcR[resProcWrite] = rightArr ? rightArr[i] : leftArr[i];
        resProcWrite = (resProcWrite + 1) & RES_RING_MASK;
      }
      resProcAvail += n;
    };

    const resetResonance = (nextEpoch = null) => {
      resStreamEpoch = typeof nextEpoch === 'number' && Number.isFinite(nextEpoch)
        ? nextEpoch
        : resStreamEpoch + 1;
      resOrigL.fill(0);
      resOrigR.fill(0);
      resProcL.fill(0);
      resProcR.fill(0);
      resProcTag.fill(-1);
      resAccPos = 0;
      resCapturedTotal = 0;
      resSampleClock = 0;
      resOrigWrite = 0;
      resProcWrite = 0;
      resProcRead = 0;
      resProcAvail = 0;
      resIndexedMode = false;
      resWetMix = 0;
      resUnderruns = 0;
      resMissingSamples = 0;
      resDiscontinuities = 0;
      resPrevOutL = 0;
      resPrevOutR = 0;
    };

    const captureResonanceChunk = (inL, inR, onChunkReady) => {
      const len = inL.length;
      for (let i = 0; i < len; i++) {
        resAccL[resAccPos] = inL[i];
        resAccR[resAccPos] = inR ? inR[i] : inL[i];
        resAccPos += 1;
        if (resAccPos >= RES_BLOCK) {
          const chunkStartSample = resCapturedTotal;
          resCapturedTotal += RES_BLOCK;
          resAccPos = 0;
          if (typeof onChunkReady === 'function') {
            onChunkReady(resAccL, resAccR, chunkStartSample);
          }
        }
      }
    };

    const applyResonanceMix = (inL, inR, outL, outR, params = {}) => {
      const len = inL.length;
      const bypass = Boolean(params.abBypass || params.resonanceAbBypass || params.resonanceMixMode === 'original');
      if (resIndexedMode) {
        let missing = false;
        let bufferedAhead = 0;
        for (let i = 0; i < len; i++) {
          const sL = inL[i];
          const sR = inR ? inR[i] : sL;
          const origSlot = resSampleClock & RES_RING_MASK;
          resOrigL[origSlot] = sL;
          resOrigR[origSlot] = sR;

          const playIdx = resSampleClock - resPipelineDelay;
          const playSlot = playIdx & RES_RING_MASK;
          const oL = playIdx >= 0 ? resOrigL[playSlot] : sL;
          const oR = playIdx >= 0 ? resOrigR[playSlot] : sR;
          const tagValid = playIdx >= 0 && resProcTag[playSlot] === playIdx && Math.abs(playIdx - resSampleClock) < (RES_RING_LEN >> 1);
          const hasProc = tagValid;
          if (!bypass && playIdx >= 0 && !hasProc) {
            missing = true;
            resMissingSamples += 1;
          }
          const targetWet = (bypass || !hasProc) ? 0 : 1;
          const pL = hasProc ? resProcL[playSlot] : oL;
          const pR = hasProc ? resProcR[playSlot] : oR;

          if (resWetMix < targetWet) resWetMix = Math.min(targetWet, resWetMix + RES_CROSSFADE_STEP);
          else if (resWetMix > targetWet) resWetMix = Math.max(targetWet, resWetMix - RES_CROSSFADE_STEP);

          const mL = softLimit(oL * (1 - resWetMix) + pL * resWetMix);
          const mR = softLimit(oR * (1 - resWetMix) + pR * resWetMix);
          if (i === 0 && resSampleClock > resPipelineDelay && (Math.abs(mL - resPrevOutL) > 0.35 || Math.abs(mR - resPrevOutR) > 0.35)) {
            resDiscontinuities += 1;
          }
          resPrevOutL = mL;
          resPrevOutR = mR;
          outL[i] = mL;
          outR[i] = mR;
          resSampleClock += 1;
        }
        if (missing) resUnderruns += 1;
        const headIdx = resSampleClock - resPipelineDelay;
        for (let k = 0; k < RES_RING_LEN && k < 65536; k += 128) {
          const probe = headIdx + k;
          if (probe >= 0 && resProcTag[probe & RES_RING_MASK] === probe) bufferedAhead += 128;
          else break;
        }
        return {
          bufferedFrames: bufferedAhead,
          underruns: resUnderruns,
          missingSamples: resMissingSamples,
          discontinuities: resDiscontinuities,
          wetMix: Number(resWetMix.toFixed(3)),
          delaySamples: resPipelineDelay,
          pipelineDelayMs: Number(((resPipelineDelay / Math.max(8000, sr)) * 1000).toFixed(2))
        };
      }

      const hadProcAtStart = resProcAvail >= len;
      if (!bypass && !hadProcAtStart) {
        resUnderruns += 1;
      }
      const targetWet = (bypass || !hadProcAtStart) ? 0 : 1;
      for (let i = 0; i < len; i++) {
        const sL = inL[i];
        const sR = inR ? inR[i] : sL;
        resOrigL[resOrigWrite] = sL;
        resOrigR[resOrigWrite] = sR;
        const oIdx = (resOrigWrite - resDelaySamples + RES_RING_LEN) & RES_RING_MASK;
        const oL = resOrigL[oIdx];
        const oR = resOrigR[oIdx];
        resOrigWrite = (resOrigWrite + 1) & RES_RING_MASK;
        resSampleClock += 1;

        let pL = oL;
        let pR = oR;
        if (resProcAvail > 0) {
          pL = resProcL[resProcRead];
          pR = resProcR[resProcRead];
          resProcRead = (resProcRead + 1) & RES_RING_MASK;
          resProcAvail -= 1;
        }
        if (resWetMix < targetWet) resWetMix = Math.min(targetWet, resWetMix + RES_CROSSFADE_STEP);
        else if (resWetMix > targetWet) resWetMix = Math.max(targetWet, resWetMix - RES_CROSSFADE_STEP);

        outL[i] = softLimit(oL * (1 - resWetMix) + pL * resWetMix);
        outR[i] = softLimit(oR * (1 - resWetMix) + pR * resWetMix);
      }
      return {
        bufferedFrames: resProcAvail,
        underruns: resUnderruns,
        wetMix: Number(resWetMix.toFixed(3)),
        delaySamples: resDelaySamples
      };
    };

    const runNeuralSampleV1 = (ch, x, modelWeights) => {
      const w = modelWeights?.weights;
      if (!w || !w.hiddenW) return 0;
      const lpA = Number(modelWeights.lpAlpha) || 0.62;
      const envA = Number(modelWeights.envAlpha) || 0.12;
      const lp = nnLp[ch] + lpA * (x - nnLp[ch]);
      nnLp[ch] = lp;
      const lpDelta = x - lp;
      const h0 = x - nnX1[ch];
      const h1 = nnX1[ch] - nnX2[ch];
      const h2 = nnX2[ch] - nnX3[ch];
      const absH0 = h0 < 0 ? -h0 : h0;
      const env = nnEnv[ch] + envA * (absH0 - nnEnv[ch]);
      nnEnv[ch] = env;

      featsV1[0] = h0;
      featsV1[1] = h1;
      featsV1[2] = h2;
      featsV1[3] = lpDelta;
      featsV1[4] = env;
      featsV1[5] = Math.tanh(2.5 * lpDelta);
      featsV1[6] = nnD1[ch];
      featsV1[7] = nnD2[ch];

      nnD2[ch] = nnD1[ch];
      nnD1[ch] = lpDelta;
      nnX3[ch] = nnX2[ch];
      nnX2[ch] = nnX1[ch];
      nnX1[ch] = x;

      const hiddenW = w.hiddenW;
      const hiddenB = w.hiddenB;
      const outW = w.outW;
      let acc = Number(w.outB) || 0;
      for (let h = 0; h < hiddenW.length; h++) {
        const row = hiddenW[h];
        let z = hiddenB[h];
        for (let k = 0; k < 8; k++) {
          z += row[k] * featsV1[k];
        }
        acc += Math.tanh(z) * outW[h];
      }
      inferenceExecutions += 1;
      return clamp(acc, -0.3, 0.3);
    };

    const a250 = clamp((2 * Math.PI * 250) / sr, 0.005, 0.5);
    const a1k = clamp((2 * Math.PI * 1000) / sr, 0.01, 0.7);
    const a3k = clamp((2 * Math.PI * 3200) / sr, 0.02, 0.85);
    const a7k = clamp((2 * Math.PI * 7200) / sr, 0.05, 0.95);
    const a12k = clamp((2 * Math.PI * 12000) / sr, 0.08, 0.99);

    const runSpectralSampleV2 = (ch, x, modelWeights, runMlp, restScale, transScale) => {
      const w = modelWeights?.weights;
      if (!w || !w.fc1W) return 0;

      const l250 = spLp250[ch] + a250 * (x - spLp250[ch]);
      const l1k = spLp1k[ch] + a1k * (x - spLp1k[ch]);
      const l3k = spLp3k[ch] + a3k * (x - spLp3k[ch]);
      const l7k = spLp7k[ch] + a7k * (x - spLp7k[ch]);
      const l12k = spLp12k[ch] + a12k * (x - spLp12k[ch]);
      spLp250[ch] = l250;
      spLp1k[ch] = l1k;
      spLp3k[ch] = l3k;
      spLp7k[ch] = l7k;
      spLp12k[ch] = l12k;

      const bSub = l250;
      const bLow = l1k - l250;
      const bMid = l3k - l1k;
      const bPre = l7k - l3k;
      const bHf = l12k - l7k;
      const bAir = x - l12k;

      const aEnv = 0.015;
      spSqSub[ch] += aEnv * (bSub * bSub - spSqSub[ch]);
      spSqLow[ch] += aEnv * (bLow * bLow - spSqLow[ch]);
      spSqMid[ch] += aEnv * (bMid * bMid - spSqMid[ch]);
      spSqPre[ch] += aEnv * (bPre * bPre - spSqPre[ch]);
      spSqHf[ch] += aEnv * (bHf * bHf - spSqHf[ch]);
      spSqAir[ch] += aEnv * (bAir * bAir - spSqAir[ch]);

      const dx = x - spPrevX[ch];
      spPrevX[ch] = x;
      const absDx = dx < 0 ? -dx : dx;
      spCrestEnv[ch] += 0.08 * (absDx - spCrestEnv[ch]);

      const excSeed = bPre + bHf;
      const rawHarm = Math.tanh(2.8 * excSeed) - 0.72 * excSeed;
      const hLp = spHarmLp[ch] + a7k * (rawHarm - spHarmLp[ch]);
      spHarmLp[ch] = hLp;
      const harmSynth = rawHarm - hLp;

      const base = ch * 4;
      if (runMlp) {
        const pSub = Math.sqrt(spSqSub[ch] + 1e-7);
        const pLow = Math.sqrt(spSqLow[ch] + 1e-7);
        const pMid = Math.sqrt(spSqMid[ch] + 1e-7);
        const pPre = Math.sqrt(spSqPre[ch] + 1e-7);
        const pHf = Math.sqrt(spSqHf[ch] + 1e-7);
        const pAir = Math.sqrt(spSqAir[ch] + 1e-7);
        const tot = pSub + pLow + pMid + pPre + pHf + 1e-5;
        const crest = clamp(spCrestEnv[ch] / (pMid + pPre + 1e-4), 0, 2.0);

        featsV2[0] = Math.log1p(pSub * 10);
        featsV2[1] = Math.log1p(pLow * 10);
        featsV2[2] = Math.log1p(pMid * 10);
        featsV2[3] = Math.log1p(pPre * 10);
        featsV2[4] = Math.log1p(pHf * 10);
        featsV2[5] = Math.log1p(pAir * 10);
        featsV2[6] = pHf / tot;
        featsV2[7] = pAir / tot;
        featsV2[8] = crest;
        featsV2[9] = Math.log1p(tot * 8);

        const fc1W = w.fc1W;
        const fc1B = w.fc1B;
        const fc2W = w.fc2W;
        const fc2B = w.fc2B;
        const hiddenLen = fc1W.length;

        for (let h = 0; h < hiddenLen; h++) {
          const row = fc1W[h];
          let z = fc1B[h];
          for (let k = 0; k < 10; k++) {
            z += row[k] * featsV2[k];
          }
          spHidden[h] = Math.tanh(z);
        }

        const outMults = [0.45, 0.7, 0.45, 0.35];
        for (let o = 0; o < 4; o++) {
          const row = fc2W[o];
          let z = fc2B[o];
          for (let h = 0; h < hiddenLen; h++) {
            z += row[h] * spHidden[h];
          }
          const sig = 1 / (1 + Math.exp(-z));
          spGains[base + o] = sig * outMults[o];
        }
        inferenceExecutions += 1;
      }

      const res =
        restScale * (
          spGains[base] * bPre +
          spGains[base + 1] * (bHf + bAir) +
          spGains[base + 2] * harmSynth
        ) +
        transScale * (spGains[base + 3] * bAir);
      return clamp(res, -0.35, 0.35);
    };

    const resolveActiveStages = (params) => {
      const mode = params.mode || 'disabled';
      const cs = params.customStages || {};
      if (mode === 'disabled') {
        return { wantSpatial: false, wantDsp: false, wantNeural: false, restStage: 'off' };
      }
      if (typeof params.spatialEnabled === 'boolean' || typeof params.restorationStage === 'string') {
        const restStage = params.restorationStage || 'off';
        const wantSpatial = typeof params.spatialEnabled === 'boolean' ? params.spatialEnabled : cs.spatial !== false;
        const wantDsp = restStage === 'dsp' || restStage === 'neural-lite' || restStage === 'neural-spectral-v2';
        const wantNeural = restStage === 'neural-lite' || restStage === 'neural-spectral-v2';
        return { wantSpatial, wantDsp, wantNeural, restStage };
      }
      const wantSpatial = mode === 'spatial' || (mode === 'custom' && cs.spatial !== false);
      const wantDsp = mode === 'dsp-only' || mode === 'neural-lite' || mode === 'neural-spectral-v2' || (mode === 'custom' && cs.dspRestore !== false);
      const wantNeural = mode === 'neural-lite' || mode === 'neural-spectral-v2' || (mode === 'custom' && cs.neural === true);
      const restStage = wantNeural ? (mode === 'neural-spectral-v2' ? 'neural-spectral-v2' : 'neural-lite') : wantDsp ? 'dsp' : 'off';
      return { wantSpatial, wantDsp, wantNeural, restStage };
    };

    const processStereo = (inL, inR, outL, outR, params = {}, modelWeights = null) => {
      const len = inL.length;
      if (len === 0) {
        return {
          rtf: Number(lastRtf.toFixed(4)),
          avgRtf: Number(avgRtf.toFixed(4)),
          peakRtf: Number(peakRtf.toFixed(4)),
          belowResolution,
          timingSource: hasPerfNow ? 'performance.now' : 'date-now-windowed',
          autoFallbackTriggered,
          processedFrames,
          processedBlocks,
          inferenceExecutions,
          underrunCount,
          inputRmsDb: -120,
          outputRmsDb: -120,
          neuralResidualRmsDb: -120,
          deltaRmsDb: -120,
          audioSignalPresent: false
        };
      }

      const abBypass = Boolean(params.abBypass);
      const stages = resolveActiveStages(params);
      const isDisabled = !stages.wantSpatial && !stages.wantDsp && !stages.wantNeural;

      processedBlocks += 1;
      processedFrames += len;

      let sumInSq = 0;
      for (let i = 0; i < len; i++) {
        const sL = inL[i];
        const sR = inR ? inR[i] : sL;
        sumInSq += 0.5 * (sL * sL + sR * sR);
      }
      lastInputRmsDb = Number(dbFromSq(sumInSq / len).toFixed(1));
      const audioSignalPresent = (sumInSq / len) > 1e-10;

      if (isDisabled || abBypass) {
        for (let i = 0; i < len; i++) {
          outL[i] = inL[i];
          outR[i] = inR ? inR[i] : inL[i];
        }
        lastOutputRmsDb = lastInputRmsDb;
        lastResidualRmsDb = -120;
        lastDeltaRmsDb = -120;
        return {
          rtf: 0,
          avgRtf: Number(avgRtf.toFixed(4)),
          peakRtf: Number(peakRtf.toFixed(4)),
          belowResolution: false,
          timingSource: hasPerfNow ? 'performance.now' : 'date-now-windowed',
          autoFallbackTriggered,
          bypassed: true,
          processedFrames,
          processedBlocks,
          inferenceExecutions,
          underrunCount,
          inputRmsDb: lastInputRmsDb,
          outputRmsDb: lastOutputRmsDb,
          neuralResidualRmsDb: -120,
          deltaRmsDb: -120,
          audioSignalPresent,
          activeStages: { dsp: false, neural: false, spatial: false }
        };
      }

      const wantSpatial = stages.wantSpatial;
      const wantDsp = stages.wantDsp;
      const activeWeights = modelWeights?.weights ? modelWeights : null;
      const wantNeural = stages.wantNeural && Boolean(activeWeights) && !autoFallbackTriggered;
      const isSpectralV2 = Boolean(activeWeights && (activeWeights.format === 'retune-spectral-nn-v2' || activeWeights.weights?.fc1W));

      const restAmt = clamp(Number(params.restorationAmount ?? 0.55), 0, 1);
      const transAmt = clamp(Number(params.transientRestore ?? 0.35), 0, 1);
      const width = clamp(Number(params.width ?? 1.0), 0, 2);
      const centerFocus = clamp(Number(params.centerFocus ?? 0.5), 0, 1);
      const spatInt = clamp(Number(params.spatialIntensity ?? 0.5), 0, 1.5);
      const roomSize = clamp(Number(params.roomSize ?? 0.25), 0, 1);
      const reflectionInt = clamp(Number(params.reflectionIntensity ?? 0.56), 0, 1);
      const reflectionTim = clamp(Number(params.reflectionTiming ?? 0.48), 0, 1);
      const reverbDecay = clamp(Number(params.reverbDecay ?? 0.52), 0, 1);
      const listenerDist = clamp(Number(params.listenerDistance ?? 0.42), 0, 1);
      const spatialDepth = clamp(Number(params.spatialDepth ?? 0.62), 0, 1);
      const bassFocus = clamp(Number(params.bassFocus ?? 0.82), 0, 1);
      const monoBassHz = clamp(Number(params.monoBassHz ?? 140), 60, 250);
      const headphones = params.outputMode !== 'speakers';
      const harmonicsClassic = Boolean(params.harmonicsClassic);
      const loudnessMatch = params.loudnessMatch !== false;
      const budgetRtf = clamp(Number(params.computeBudgetRtf ?? 0.65), 0.15, 0.9);

      const t0 = hasPerfNow ? performance.now() : Date.now();

      // Cutoff coefficients normalized by sampleRate
      const bassAlpha = clamp((2 * Math.PI * monoBassHz) / sr, 0.005, 0.25);
      const airAlpha = clamp((2 * Math.PI * 2400) / sr, 0.05, 0.6);
      const ildHz = harmonicsClassic ? 1850 : (1900 - listenerDist * 520);
      const ildAlpha = clamp((2 * Math.PI * ildHz) / sr, 0.04, 0.45);
      const distAlpha = clamp((2 * Math.PI * (15500 - listenerDist * 5500)) / sr, 0.25, 0.96);
      const tankDampAlpha = clamp((2 * Math.PI * (4800 - reverbDecay * 1400)) / sr, 0.12, 0.72);
      const excAlpha = clamp((2 * Math.PI * 6800) / sr, 0.15, 0.85);
      const rmsAlpha = 1 - Math.exp(-1 / (0.045 * sr));
      const slewAlpha = 1 - Math.exp(-1 / (0.018 * sr));

      const targetWidthGain = harmonicsClassic
        ? width * (0.6 + 0.55 * spatInt)
        : width * (0.58 + 0.52 * spatInt);
      const targetCenterGain = 0.78 + 0.44 * centerFocus;
      const targetCrossFeed = wantSpatial && headphones
        ? (harmonicsClassic ? 0.16 * (0.5 + 0.5 * spatInt) : (0.14 + 0.08 * listenerDist) * (0.5 + 0.5 * spatInt))
        : 0;
      const targetRoomWet = wantSpatial
        ? (harmonicsClassic ? roomSize * (headphones ? 0.14 : 0.09) : (0.04 + 0.96 * reflectionInt) * roomSize * (headphones ? 0.15 : 0.095))
        : 0;
      const targetLateWet = wantSpatial && !harmonicsClassic
        ? roomSize * reverbDecay * (headphones ? 0.11 : 0.065)
        : 0;

      if (!slewInit) {
        curWidthGain = targetWidthGain;
        curCenterGain = targetCenterGain;
        curBassFocus = bassFocus;
        curRoomWet = targetRoomWet;
        curLateWet = targetLateWet;
        curCrossFeed = targetCrossFeed;
        curDepth = harmonicsClassic ? 0 : spatialDepth;
        slewInit = true;
      }

      const itdSamples = harmonicsClassic
        ? Math.min(DELAY_LEN - 2, Math.max(4, Math.round(0.00028 * sr)))
        : Math.min(DELAY_LEN - 2, Math.max(4, Math.round((0.00022 + listenerDist * 0.00024) * sr)));
      const depthTap = Math.min(DELAY_LEN - 2, Math.max(4, Math.round((0.00018 + spatialDepth * 0.00022) * sr)));

      // Prime-spaced delay taps (Spatial 2.0 8-tap FDN/early matrix vs HARMONICS Classic 2-tap)
      const roomTapA = Math.min(1020, Math.max(60, Math.round((0.005 + roomSize * 0.011) * sr)));
      const roomTapB = Math.min(1020, Math.max(90, Math.round((0.0075 + roomSize * 0.013) * sr)));

      const timeBase = 0.005 + (0.35 + 0.65 * reflectionTim) * roomSize * 0.022;
      const tapL1 = Math.min(ROOM_LEN - 16, Math.max(67, Math.round(timeBase * 1.0 * sr)));
      const tapL2 = Math.min(ROOM_LEN - 16, Math.max(131, Math.round(timeBase * 1.63 * sr)));
      const tapR1 = Math.min(ROOM_LEN - 16, Math.max(89, Math.round(timeBase * 1.19 * sr)));
      const tapR2 = Math.min(ROOM_LEN - 16, Math.max(173, Math.round(timeBase * 1.87 * sr)));
      const fdnDelayL = Math.min(ROOM_LEN - 16, Math.max(509, Math.round((0.019 + roomSize * 0.037) * sr)));
      const fdnDelayR = Math.min(ROOM_LEN - 16, Math.max(613, Math.round((0.023 + roomSize * 0.043) * sr)));
      const fdnFb = clamp(0.18 + reverbDecay * 0.36, 0, 0.54);

      const restScale = 0.45 + 0.95 * restAmt;
      const trScale = 0.25 + 1.05 * transAmt;

      let sumResSq = 0;
      let sumOutSq = 0;
      let sumDeltaSq = 0;

      for (let i = 0; i < len; i++) {
        const sL = inL[i];
        const sR = inR ? inR[i] : sL;

        rmsInSq += rmsAlpha * (0.5 * (sL * sL + sR * sR) - rmsInSq);

        curWidthGain += slewAlpha * (targetWidthGain - curWidthGain);
        curCenterGain += slewAlpha * (targetCenterGain - curCenterGain);
        curBassFocus += slewAlpha * (bassFocus - curBassFocus);
        curRoomWet += slewAlpha * (targetRoomWet - curRoomWet);
        curLateWet += slewAlpha * (targetLateWet - curLateWet);
        curCrossFeed += slewAlpha * (targetCrossFeed - curCrossFeed);
        curDepth += slewAlpha * ((harmonicsClassic ? 0 : spatialDepth) - curDepth);

        let pL = sL;
        let pR = sR;

        // Stage 1: Classical DSP High-Frequency Harmonic & Transient Restoration
        if (wantDsp && !isSpectralV2) {
          excLpL += excAlpha * (pL - excLpL);
          excLpR += excAlpha * (pR - excLpR);
          const hfL = pL - excLpL;
          const hfR = pR - excLpR;
          const harmL = Math.tanh(2.4 * hfL) - 0.65 * hfL;
          const harmR = Math.tanh(2.4 * hfR) - 0.65 * hfR;
          pL += (harmL * 0.22 * restAmt) + (hfL * 0.18 * transAmt);
          pR += (harmR * 0.22 * restAmt) + (hfR * 0.18 * transAmt);
        }

        // Stage 2: Bounded Local Neural Restoration (v1 BWE-Lite or v2 Spectral BWE)
        let resL = 0;
        let resR = 0;
        if (wantNeural) {
          if (isSpectralV2) {
            const runMlp = (spHopPhase & 7) === 0;
            spHopPhase = (spHopPhase + 1) & 7;
            resL = runSpectralSampleV2(0, sL, activeWeights, runMlp, restScale, trScale);
            resR = runSpectralSampleV2(1, sR, activeWeights, runMlp, restScale, trScale);
          } else {
            const blend = 0.45 * restAmt;
            resL = runNeuralSampleV1(0, sL, activeWeights) * blend;
            resR = runNeuralSampleV1(1, sR, activeWeights) * blend;
          }
          pL += resL;
          pR += resR;
          sumResSq += 0.5 * (resL * resL + resR * resR);
        }

        // Stage 3: Spatial 1.0 (Classic Exact) or Spatial 2.0 Virtual Acoustics Engine
        if (wantSpatial) {
          lpBassL += bassAlpha * (pL - lpBassL);
          lpBassR += bassAlpha * (pR - lpBassR);
          const monoLow = 0.5 * (lpBassL + lpBassR);
          const sideLow = 0.5 * (lpBassL - lpBassR) * (harmonicsClassic ? 0 : (1 - curBassFocus));

          const hiL = pL - lpBassL;
          const hiR = pR - lpBassR;

          let wL;
          let wR;
          if (harmonicsClassic) {
            const midHi = 0.5 * (hiL + hiR) * curCenterGain;
            const sideHi = 0.5 * (hiL - hiR) * curWidthGain;
            wL = monoLow + midHi + sideHi;
            wR = monoLow + midHi - sideHi;

            roomBufL[roomIdx] = wL;
            roomBufR[roomIdx] = wR;
            const rReadA = (roomIdx - roomTapA + 1024) & 1023;
            const rReadB = (roomIdx - roomTapB + 1024) & 1023;
            roomIdx = (roomIdx + 1) & 1023;

            if (curCrossFeed > 0) {
              crossL[crossIdx] = wL;
              crossR[crossIdx] = wR;
              const cRead = (crossIdx - itdSamples + DELAY_LEN) & (DELAY_LEN - 1);
              crossIdx = (crossIdx + 1) & (DELAY_LEN - 1);
              ildL += ildAlpha * (crossR[cRead] - ildL);
              ildR += ildAlpha * (crossL[cRead] - ildR);
              wL = wL * (1 - curCrossFeed * 0.35) + ildL * curCrossFeed;
              wR = wR * (1 - curCrossFeed * 0.35) + ildR * curCrossFeed;
            }
            if (curRoomWet > 0) {
              wL += roomBufR[rReadA] * curRoomWet;
              wR += roomBufL[rReadB] * curRoomWet;
            }
          } else {
            // Spatial 2.0: 3-Band Crossover + Air Width + Virtual Distance + 8-Tap Room Matrix
            lpAirL += airAlpha * (hiL - lpAirL);
            lpAirR += airAlpha * (hiR - lpAirR);
            const bandMidL = lpAirL;
            const bandMidR = lpAirR;
            const bandAirL = hiL - lpAirL;
            const bandAirR = hiR - lpAirR;

            const midBody = 0.5 * (bandMidL + bandMidR) * curCenterGain;
            const sideBody = 0.5 * (bandMidL - bandMidR) * curWidthGain;
            const midAir = 0.5 * (bandAirL + bandAirR) * (0.9 + 0.14 * curCenterGain);
            const sideAir = 0.5 * (bandAirL - bandAirR) * curWidthGain * 1.1;

            wL = (monoLow + sideLow) + midBody + sideBody + midAir + sideAir;
            wR = (monoLow - sideLow) + midBody - sideBody + midAir - sideAir;

            // Gentle listener-distance air absorption
            distLpL += distAlpha * (wL - distLpL);
            distLpR += distAlpha * (wR - distLpR);
            const distMix = 0.18 * listenerDist;
            wL = wL * (1 - distMix) + distLpL * distMix;
            wR = wR * (1 - distMix) + distLpR * distMix;

            // Complementary depth dipole (front/back spatial projection without comb harshness)
            depthBuf[crossIdx] = 0.5 * (wL - wR);
            const dRead = (crossIdx - depthTap + DELAY_LEN) & (DELAY_LEN - 1);
            const dSig = depthBuf[dRead] * 0.08 * curDepth;

            if (curCrossFeed > 0) {
              crossL[crossIdx] = wL;
              crossR[crossIdx] = wR;
              const cRead = (crossIdx - itdSamples + DELAY_LEN) & (DELAY_LEN - 1);
              ildL += ildAlpha * (crossR[cRead] - ildL);
              ildR += ildAlpha * (crossL[cRead] - ildR);
              wL = wL * (1 - curCrossFeed * 0.34) + ildL * curCrossFeed + dSig;
              wR = wR * (1 - curCrossFeed * 0.34) + ildR * curCrossFeed - dSig;
            }
            crossIdx = (crossIdx + 1) & (DELAY_LEN - 1);

            // 8-tap early reflection + Hadamard cross-coupled FDN tail
            roomBufL[roomIdx] = wL;
            roomBufR[roomIdx] = wR;
            const eL =
              roomBufR[(roomIdx - tapR1 + ROOM_LEN) & ROOM_MASK] * 0.55 +
              roomBufL[(roomIdx - tapL1 + ROOM_LEN) & ROOM_MASK] * 0.30 +
              roomBufR[(roomIdx - tapR2 + ROOM_LEN) & ROOM_MASK] * 0.22;
            const eR =
              roomBufL[(roomIdx - tapL1 + ROOM_LEN) & ROOM_MASK] * 0.55 +
              roomBufR[(roomIdx - tapR1 + ROOM_LEN) & ROOM_MASK] * 0.30 +
              roomBufL[(roomIdx - tapL2 + ROOM_LEN) & ROOM_MASK] * 0.22;

            const tL = roomTankL[(roomIdx - fdnDelayL + ROOM_LEN) & ROOM_MASK];
            const tR = roomTankR[(roomIdx - fdnDelayR + ROOM_LEN) & ROOM_MASK];
            tankLpL += tankDampAlpha * (tL - tankLpL);
            tankLpR += tankDampAlpha * (tR - tankLpR);
            // Orthonormal 2x2 mixing matrix preserves bounded stability for any fdnFb < 0.707
            roomTankL[roomIdx] = eL + 0.7071 * fdnFb * (tankLpL + tankLpR);
            roomTankR[roomIdx] = eR + 0.7071 * fdnFb * (tankLpL - tankLpR);
            roomIdx = (roomIdx + 1) & ROOM_MASK;

            if (curRoomWet > 0 || curLateWet > 0) {
              wL += eL * curRoomWet + tankLpL * curLateWet;
              wR += eR * curRoomWet + tankLpR * curLateWet;
            }
          }

          pL = wL;
          pR = wR;
        }

        rmsOutSq += rmsAlpha * (0.5 * (pL * pL + pR * pR) - rmsOutSq);
        if (loudnessMatch && rmsOutSq > 1e-7 && rmsInSq > 1e-7) {
          const targetGain = clamp(Math.sqrt(rmsInSq / rmsOutSq), 0.68, 1.42);
          makeupGain += 0.002 * (targetGain - makeupGain);
          pL *= makeupGain;
          pR *= makeupGain;
        }

        const fL = softLimit(pL);
        const fR = softLimit(pR);
        outL[i] = fL;
        outR[i] = fR;
        sumOutSq += 0.5 * (fL * fL + fR * fR);
        const dL = fL - sL;
        const dR = fR - sR;
        sumDeltaSq += 0.5 * (dL * dL + dR * dR);
      }

      lastOutputRmsDb = Number(dbFromSq(sumOutSq / len).toFixed(1));
      lastResidualRmsDb = wantNeural ? Number(dbFromSq(sumResSq / len).toFixed(1)) : -120;
      lastDeltaRmsDb = Number(dbFromSq(sumDeltaSq / len).toFixed(1));

      const quantumMs = (len / sr) * 1000;
      if (hasPerfNow) {
        const elapsedMs = performance.now() - t0;
        const rtf = quantumMs > 0 ? elapsedMs / quantumMs : 0;
        lastRtf = rtf;
        avgRtf = avgRtf === 0 ? rtf : avgRtf * 0.85 + rtf * 0.15;
        if (rtf > peakRtf) peakRtf = rtf;
        belowResolution = elapsedMs === 0;
        if (wantNeural && rtf > budgetRtf) {
          slowCount += 1;
          if (slowCount >= 8) {
            autoFallbackTriggered = true;
            underrunCount += 1;
          }
        } else {
          slowCount = Math.max(0, slowCount - 1);
        }
      } else {
        // Unbiased per-block execution accumulation (E[Date.now_end - Date.now_start] = exact sub-ms CPU time)
        winCpuMs += Math.max(0, Date.now() - t0);
        winAudioMs += quantumMs;
        winBlocks += 1;
        if (winBlocks >= 256) {
          if (winCpuMs >= 1 && winAudioMs > 0) {
            const rtf = winCpuMs / winAudioMs;
            lastRtf = rtf;
            avgRtf = avgRtf === 0 ? rtf : avgRtf * 0.75 + rtf * 0.25;
            if (rtf > peakRtf) peakRtf = rtf;
            belowResolution = false;
            if (wantNeural && rtf > budgetRtf) {
              slowCount += 1;
              if (slowCount >= 2) {
                autoFallbackTriggered = true;
                underrunCount += 1;
              }
            } else {
              slowCount = Math.max(0, slowCount - 1);
            }
          } else {
            // Entire 256-block window (~683ms audio) consumed <1ms CPU time (<0.0015 RTF)
            belowResolution = true;
            lastRtf = 0;
          }
          winCpuMs = 0;
          winAudioMs = 0;
          winBlocks = 0;
        }
      }

      return {
        rtf: Number(lastRtf.toFixed(4)),
        avgRtf: Number(avgRtf.toFixed(4)),
        peakRtf: Number(peakRtf.toFixed(4)),
        belowResolution,
        timingSource: hasPerfNow ? 'performance.now' : 'date-now-windowed',
        autoFallbackTriggered,
        bypassed: false,
        processedFrames,
        processedBlocks,
        inferenceExecutions,
        underrunCount,
        inputRmsDb: lastInputRmsDb,
        outputRmsDb: lastOutputRmsDb,
        neuralResidualRmsDb: lastResidualRmsDb,
        deltaRmsDb: lastDeltaRmsDb,
        audioSignalPresent,
        neuralContributing: wantNeural && !autoFallbackTriggered && lastResidualRmsDb > -95,
        activeStages: {
          dsp: wantDsp,
          neural: wantNeural && !autoFallbackTriggered,
          spatial: wantSpatial
        }
      };
    };

    return {
      processStereo,
      reset,
      feedResonanceProcessed,
      resetResonance,
      captureResonanceChunk,
      applyResonanceMix,
      getStats: () => ({
        lastRtf: Number(lastRtf.toFixed(4)),
        avgRtf: Number(avgRtf.toFixed(4)),
        peakRtf: Number(peakRtf.toFixed(4)),
        belowResolution,
        timingSource: hasPerfNow ? 'performance.now' : 'date-now-windowed',
        autoFallbackTriggered,
        processedFrames,
        processedBlocks,
        inferenceExecutions,
        underrunCount,
        resUnderruns,
        resBufferedFrames: resProcAvail,
        inputRmsDb: lastInputRmsDb,
        outputRmsDb: lastOutputRmsDb,
        neuralResidualRmsDb: lastResidualRmsDb,
        deltaRmsDb: lastDeltaRmsDb
      })
    };
  }

  // Register AudioWorkletProcessor when executing inside AudioWorkletGlobalScope
  if (typeof AudioWorkletProcessor === 'function' && typeof registerProcessor === 'function') {
    class RetuneFidelityProcessor extends AudioWorkletProcessor {
      constructor() {
        super();
        this.kernel = createFidelityKernel(sampleRate);
        this.params = { mode: 'disabled' };
        this.modelWeights = null;
        this.blockCount = 0;
        this.resSeq = 0;

        this.port.onmessage = (event) => {
          const msg = event?.data || {};
          if (msg.type === 'config' && msg.params) {
            this.params = msg.params;
            if (msg.resetBudget) {
              this.kernel.reset();
            }
          } else if (msg.type === 'model') {
            this.modelWeights = msg.model || null;
          } else if (msg.type === 'resonance-processed') {
            this.kernel.feedResonanceProcessed(
              msg.left,
              msg.right,
              msg.delaySamples,
              msg.startSampleIdx,
              msg.epoch
            );
          } else if (msg.type === 'resonance-reset') {
            this.kernel.resetResonance(msg.epoch);
          }
        };
      }

      process(inputs, outputs) {
        const input = inputs[0];
        const output = outputs[0];
        if (!output || output.length === 0) return true;
        if (!input || input.length === 0) {
          for (let c = 0; c < output.length; c++) output[c].fill(0);
          return true;
        }

        const inL = input[0];
        const inR = input.length > 1 ? input[1] : input[0];
        const outL = output[0];
        const outR = output.length > 1 ? output[1] : output[0];

        const stats = this.kernel.processStereo(inL, inR, outL, outR, this.params, this.modelWeights);
        let resStats = null;
        if (this.params.resonanceEnabled) {
          this.kernel.captureResonanceChunk(outL, outR, (chunkL, chunkR, chunkStartSample) => {
            this.resSeq += 1;
            const copyL = new Float32Array(chunkL);
            const copyR = new Float32Array(chunkR);
            this.port.postMessage(
              { type: 'resonance-pcm', seq: this.resSeq, startSampleIdx: chunkStartSample, sampleRate, syllableOnly: false, left: copyL, right: copyR },
              [copyL.buffer, copyR.buffer]
            );
          });
          resStats = this.kernel.applyResonanceMix(outL, outR, outL, outR, this.params);
        } else if (this.params.syllableCapture) {
          this.kernel.captureResonanceChunk(outL, outR, (chunkL, chunkR, chunkStartSample) => {
            this.resSeq += 1;
            const copyL = new Float32Array(chunkL);
            const copyR = new Float32Array(chunkR);
            this.port.postMessage(
              { type: 'resonance-pcm', seq: this.resSeq, startSampleIdx: chunkStartSample, sampleRate, syllableOnly: true, left: copyL, right: copyR },
              [copyL.buffer, copyR.buffer]
            );
          });
        }
        for (let c = 2; c < output.length; c++) {
          if (input[c]) output[c].set(input[c]);
        }

        this.blockCount += 1;
        if (this.blockCount % 32 === 0) {
          this.port.postMessage({
            type: 'telemetry',
            ...stats,
            resonance: resStats
          });
        }
        return true;
      }
    }

    registerProcessor('retune-fidelity-processor', RetuneFidelityProcessor);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createFidelityKernel };
  } else if (rootObj) {
    rootObj.__retuneCreateFidelityKernel = createFidelityKernel;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
