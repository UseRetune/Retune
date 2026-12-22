'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ResonanceRuntime } = require('../src/core/resonance-runtime');
const { ResonanceModelManager } = require('../src/core/resonance-model-manager');

const ROOT = path.resolve(__dirname, '..');

test('resource budget maps to expected CUDA memory limits', () => {
  const rt = new ResonanceRuntime({ repoRoot: ROOT });
  assert.equal(rt._cudaMemLimitMbForBudget('gaming'), 1536);
  assert.equal(rt._cudaMemLimitMbForBudget('balanced'), 3072);
  assert.equal(rt._cudaMemLimitMbForBudget('full'), 0);
  const envGaming = rt._buildWorkerEnv('cuda');
  assert.equal(envGaming.RETUNE_CUDA_MEM_LIMIT_MB, '3072'); // default balanced
  rt.config.resourceBudget = 'gaming';
  assert.equal(rt._buildWorkerEnv('cuda').RETUNE_CUDA_MEM_LIMIT_MB, '1536');
  rt.config.resourceBudget = 'full';
  assert.equal(rt._buildWorkerEnv('cuda').RETUNE_CUDA_MEM_LIMIT_MB, undefined);
});

test('disabling neural engine shuts down worker cleanly within 2s and unload commands succeed', async () => {
  const userDataDir = path.join(process.env.APPDATA || '', 'retune');
  const mdx = path.join(userDataDir, 'resonance-models', 'UVR-MDX-NET-Inst_HQ_5.onnx');
  if (!fs.existsSync(mdx)) return;

  const mm = new ResonanceModelManager(ROOT, userDataDir);
  const rt = new ResonanceRuntime({ repoRoot: ROOT, modelManager: mm });
  try {
    await rt.applyConfig({
      enabled: true,
      mixMode: 'neural',
      processingMode: 'live',
      resourceBudget: 'gaming',
      selectedStemModelId: 'uvr-mdx-inst-hq5'
    });
    const d1 = rt.getDiagnostics();
    assert.ok(d1.workerPid > 0, 'worker should be spawned');

    // Aligner unload command smoke test
    const alignerPath = path.join(userDataDir, 'resonance-models', 'wav2vec2-base-960h.onnx');
    if (fs.existsSync(alignerPath)) {
      await rt._ensureAlignerStarted();
      const ur = await rt._sendAligner({ cmd: 'unload_aligner' }, 5000);
      assert.equal(ur.ok, true);
      assert.equal(ur.cmd, 'unload_aligner');
      const ut = await rt._sendAligner({ cmd: 'unload_transcriber' }, 5000);
      assert.equal(ut.ok, true);
      assert.equal(ut.cmd, 'unload_transcriber');
    }

    const t0 = Date.now();
    await rt.applyConfig({ enabled: false, mixMode: 'original' });
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 2000, `disable shutdown took ${elapsed}ms`);
    const d2 = rt.getDiagnostics();
    assert.equal(d2.workerPid, null);
    assert.equal(d2.alignerWorkerPid, null);
    assert.equal(d2.workerState, 'disabled');
  } finally {
    await rt.shutdown('disabled');
  }
});
