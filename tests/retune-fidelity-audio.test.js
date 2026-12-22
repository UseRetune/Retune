'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { DEFAULT_AUDIO_STATE, normalizeAudioState } = require('../src/core/audio-presets');
const { FidelityModelManager } = require('../src/core/fidelity-models');
const { createFidelityKernel } = require('../src/runtime/retune-fidelity-worklet');

const REPO_ROOT = path.resolve(__dirname, '..');

test('Retune Fidelity defaults to disabled with safe normalized parameters', () => {
  assert.equal(DEFAULT_AUDIO_STATE.fidelity.mode, 'disabled');
  assert.equal(DEFAULT_AUDIO_STATE.fidelity.abBypass, false);
  const norm = normalizeAudioState({ fidelity: { mode: 'neural-lite', width: 99, monoBassHz: 10 } });
  assert.equal(norm.fidelity.mode, 'neural-lite');
  assert.equal(norm.fidelity.width, 2.0);
  assert.equal(norm.fidelity.monoBassHz, 60);
});

test('FidelityModelManager verifies SHA-256 on retune-bwe-lite-v1 and rejects tampered files', () => {
  const mgr = new FidelityModelManager(REPO_ROOT, null);
  const models = mgr.listModels();
  const lite = models.find((m) => m.id === 'retune-bwe-lite-v1');
  const plan = models.find((m) => m.id === 'neural-high-research');

  assert.ok(lite && lite.installed && lite.verified && lite.functional);
  assert.ok(plan && !plan.functional && plan.status === 'research-plan');

  const weights = mgr.getModelWeights('retune-bwe-lite-v1');
  assert.ok(weights?.weights?.hiddenW?.length > 0);

  // Tamper test
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-fid-tamper-'));
  try {
    const tamperedPath = path.join(tmpDir, 'bad-model.json');
    const tampered = { ...weights, weights: { ...weights.weights, outB: 99.9 } };
    fs.writeFileSync(tamperedPath, JSON.stringify(tampered));
    const tmpMgr = new FidelityModelManager(REPO_ROOT, tmpDir);
    assert.throws(() => tmpMgr.installFromFile(tamperedPath), /SHA-256/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createFidelityKernel runs spatial mono-bass, instant A/B bypass, and finite neural-lite inference', () => {
  const sr = 48000;
  const n = 2048;
  const inL = new Float32Array(n);
  const inR = new Float32Array(n);
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    // 80 Hz out-of-phase bass + 2 kHz + 9 kHz stereo tone
    const bass = 0.25 * Math.sin(2 * Math.PI * 80 * (i / sr));
    const mid = 0.25 * Math.sin(2 * Math.PI * 2000 * (i / sr));
    const hf = 0.12 * Math.sin(2 * Math.PI * 9500 * (i / sr));
    inL[i] = bass + mid + hf;
    inR[i] = -bass + 0.5 * mid + hf;
  }

  const kernel = createFidelityKernel(sr);

  // 1. A/B Bypass is strictly bit-identical
  kernel.processStereo(inL, inR, outL, outR, { mode: 'spatial', abBypass: true }, null);
  assert.equal(outL[512], inL[512]);
  assert.equal(outR[512], inR[512]);

  // 2. Spatial mode outputs finite bounded stereo without clipping
  kernel.reset();
  const spaStats = kernel.processStereo(
    inL,
    inR,
    outL,
    outR,
    { mode: 'spatial', outputMode: 'headphones', width: 1.2, roomSize: 0.3, monoBassHz: 140 },
    null
  );
  assert.equal(spaStats.activeStages.spatial, true);
  for (let i = 0; i < n; i++) {
    assert.ok(Number.isFinite(outL[i]) && Math.abs(outL[i]) <= 1.0);
    assert.ok(Number.isFinite(outR[i]) && Math.abs(outR[i]) <= 1.0);
  }

  // 3. Neural Lite executes with local verified model & low RTF
  const mgr = new FidelityModelManager(REPO_ROOT, null);
  const weights = mgr.getModelWeights('retune-bwe-lite-v1');
  kernel.reset();
  const nnStats = kernel.processStereo(
    inL,
    inR,
    outL,
    outR,
    { mode: 'neural-lite', restorationAmount: 0.65, computeBudgetRtf: 0.65 },
    weights
  );
  assert.equal(nnStats.activeStages.neural, true);
  assert.ok(nnStats.rtf < 0.5, `Expected neural-lite RTF < 0.5, got ${nnStats.rtf}`);
});
