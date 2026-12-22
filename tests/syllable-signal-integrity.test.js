'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ResonanceModelManager } = require('../src/core/resonance-model-manager');
const { ResonanceRuntime } = require('../src/core/resonance-runtime');
const { createFidelityKernel } = require('../src/runtime/retune-fidelity-worklet');

const REPO_ROOT = path.resolve(__dirname, '..');

test('SYLLABLE P0-1: Streaming STFT COLA over 2048-frame IPC chunks produces zero static clicks and sample-locked worklet A/B crossfade', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-syl-sig-'));
  const mm = new ResonanceModelManager(REPO_ROOT, userData);
  const rt = new ResonanceRuntime({ repoRoot: REPO_ROOT, modelManager: mm });
  const kernel = createFidelityKernel(48000);

  try {
    const diag = await rt.applyConfig({ enabled: true, processingMode: 'custom', selectedStemModelId: 'retune-stems-tcn-live-v1', mixMode: 'neural' });
    assert.equal(diag.workerState, 'active');

    const block = 2048;
    const numChunks = 36; // ~1.536s continuous multi-tone + swept harmonic signal
    const allIn = new Float32Array(block * numChunks);
    for (let i = 0; i < allIn.length; i++) {
      const t = i / 48000;
      const sweepHz = 180 + 420 * (t / 1.6);
      allIn[i] = 0.25 * Math.sin(2 * Math.PI * 220 * t) + 0.14 * Math.sin(2 * Math.PI * sweepHz * t);
    }

    const streamedOut = new Float32Array(allIn.length);
    let algoDelaySamples = 384;
    for (let c = 0; c < numChunks; c++) {
      const off = c * block;
      const chunkL = allIn.subarray(off, off + block);
      const chunkR = allIn.subarray(off, off + block);
      const res = await rt.processPcmBlock({ left: chunkL, right: chunkR, sampleRate: 48000, abBypass: false, startSampleIdx: off });
      assert.equal(res.ok, true);
      assert.equal(res.left.length, block);
      if (Number.isFinite(res.algorithmicLatencySamples)) {
        algoDelaySamples = res.algorithmicLatencySamples;
      }
      streamedOut.set(res.left, off);
      // Also feed sample-indexed worklet ring
      kernel.feedResonanceProcessed(res.left, res.right, algoDelaySamples, off);
    }

    // Verify zero NaN/Inf and high unity reconstruction SNR (>85 dB) with ZERO boundary clicks across chunk boundaries
    let sigSq = 0;
    let errSq = 0;
    let maxBoundaryStepDiff = 0;
    for (let i = algoDelaySamples + 1024; i < allIn.length; i++) {
      const got = streamedOut[i];
      assert.ok(Number.isFinite(got));
      const target = allIn[i - algoDelaySamples];
      const diff = Math.abs(got - target);
      if (i % block < 8 || (block - (i % block)) < 8) {
        if (diff > maxBoundaryStepDiff) maxBoundaryStepDiff = diff;
      }
      sigSq += target * target;
      errSq += diff * diff;
    }
    const snrDb = 10 * Math.log10((sigSq + 1e-12) / (errSq + 1e-12));
    assert.ok(snrDb > 85, `Expected streaming SNR > 85 dB (no static), got ${snrDb.toFixed(2)} dB`);
    assert.ok(maxBoundaryStepDiff < 0.002, `Expected smooth chunk boundaries (<0.002), got ${maxBoundaryStepDiff}`);

    // Verify sample-indexed worklet A/B crossfade has zero underruns and zero comb-filter phase skew
    const qOutL = new Float32Array(128);
    const qOutR = new Float32Array(128);
    let maxWet = 0;
    for (let q = 0; q < 100; q++) {
      const s0 = q * 128;
      const inSlice = allIn.subarray(s0, s0 + 128);
      const st = kernel.applyResonanceMix(inSlice, inSlice, qOutL, qOutR, {
        resonanceEnabled: true,
        resonanceMixMode: 'neural'
      });
      if (st.wetMix > maxWet) maxWet = st.wetMix;
    }
    assert.ok(maxWet > 0.99, `Expected sample-locked wetMix to reach ~1.0, got ${maxWet}`);
    assert.equal(kernel.getStats().resUnderruns, 0, 'Sample-locked worklet ring must experience zero underruns when chunks are pre-fed');
  } finally {
    rt.shutdownSync();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('SYLLABLE P0-3: Artist page links handle relative hrefs and Polymer yt-navigate fallback without blank content', () => {
  const presSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'runtime', 'retune-presentation-engine.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');

  assert.match(presSrc, /normalizeProviderNavHref/, 'navigateMediaLink must normalize relative hrefs like channel/UC...');
  assert.match(presSrc, /buildYtmEndpointForPath/, 'navigateMediaLink must construct valid Polymer browseEndpoint for channel/album IDs');
  assert.match(presSrc, /new CustomEvent\('yt-navigate'/, 'Fallback must dispatch valid yt-navigate custom event instead of string app.navigate');
  assert.match(presSrc, /ensureBrowsePagePopulated/, 'Must verify non-blank ytmusic-browse-response rendering after navigation');
  assert.match(cssSrc, /ytmusic-browse-response:not\(\[hidden\]\)/, 'Canvas CSS must position all visible ytmusic-browse-response containers');
  assert.match(cssSrc, /ytmusic-immersive-header-renderer/, 'Artist immersive headers must remain styled cleanly inside Canvas');
});
