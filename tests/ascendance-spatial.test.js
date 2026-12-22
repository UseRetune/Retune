'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  SPATIAL_MODES,
  makeDefaultResonanceConfig,
  normalizeResonanceConfig,
  applySpatialStemPreset,
  toRustWorkerParams
} = require('../src/core/resonance-mixer-schema');
const { CURATED_SOTA_CATALOG, ResonanceModelManager } = require('../src/core/resonance-model-manager');
const { ResonanceRuntime } = require('../src/core/resonance-runtime');

const ROOT = path.resolve(__dirname, '..');

test('spatial schema defaults, normalization, presets, and Rust worker payload', () => {
  assert.deepEqual(SPATIAL_MODES, ['off', 'classical', 'binaural-hrtf', 'neural-spatial']);
  const def = makeDefaultResonanceConfig();
  assert.equal(def.spatialMixer.mode, 'off');
  assert.equal(def.spatialMixer.width, 1.0);
  assert.equal(def.spatialMixer.centerFocus, 0.5);
  assert.equal(def.spatialMixer.depth, 0.35);
  assert.equal(def.spatialMixer.roomCharacter, 0.25);

  const clamped = normalizeResonanceConfig({
    enabled: true,
    mixMode: 'neural',
    spatialMixer: { enabled: true, mode: 'neural-spatial', width: 99, centerFocus: -2, depth: 0.7, roomCharacter: 0.4 }
  });
  assert.equal(clamped.spatialMixer.width, 2.0);
  assert.equal(clamped.spatialMixer.centerFocus, 0);
  assert.equal(clamped.spatialMixer.roomSize, 0.4);

  const p = toRustWorkerParams(clamped);
  assert.equal(p.spatial.mode, 'neural-spatial');
  assert.equal(p.spatial.width, 2.0);
  assert.equal(p.spatial.depth, 0.7);
  assert.equal(p.spatial.roomCharacter, 0.4);

  const wide = applySpatialStemPreset(def, 'wide-stage');
  assert.equal(wide.spatialMixer.enabled, true);
  assert.equal(wide.spatialMixer.mode, 'neural-spatial');
  const backNeutral = applySpatialStemPreset(wide, 'neutral');
  assert.equal(backNeutral.spatialMixer.enabled, false);
  assert.equal(backNeutral.spatialMixer.mode, 'off');
});

test('bundled retune-spatial-scene-v1 ONNX model is registered and present', () => {
  const entry = CURATED_SOTA_CATALOG.find((m) => m.id === 'retune-spatial-scene-v1');
  assert.ok(entry, 'catalog should contain retune-spatial-scene-v1');
  assert.equal(entry.role, 'spatial-scene');
  assert.equal(entry.bundled, true);
  const fullPath = path.join(ROOT, 'models', 'resonance', entry.filename);
  assert.ok(fs.existsSync(fullPath), `expected ${fullPath} to exist`);
  assert.ok(fs.statSync(fullPath).size > 1000);
});

test('live RTNP worker executes neural-spatial and preserves off passthrough', async () => {
  const userDataDir = path.join(process.env.APPDATA || '', 'retune');
  const modelPath = path.join(userDataDir, 'resonance-models', 'UVR-MDX-NET-Inst_HQ_5.onnx');
  if (!fs.existsSync(modelPath)) return;

  const mm = new ResonanceModelManager(ROOT, userDataDir);
  const rt = new ResonanceRuntime({ repoRoot: ROOT, modelManager: mm });
  try {
    const baseCfg = {
      enabled: true,
      mixMode: 'neural',
      processingMode: 'live',
      selectedStemModelId: 'uvr-mdx-inst-hq5',
      abBypass: false,
      spatialMixer: { enabled: true, mode: 'neural-spatial', width: 1.15, centerFocus: 0.6, depth: 0.4, roomCharacter: 0.25 }
    };
    await rt.applyConfig(baseCfg);
    await rt.resetBuffers(0, 'spatial-test-1');

    const sr = 48000;
    const blk = 2048;
    let lastTel = null;
    for (let i = 0; i < 16; i++) {
      const left = new Float32Array(blk);
      const right = new Float32Array(blk);
      for (let j = 0; j < blk; j++) {
        const t = (i * blk + j) / sr;
        left[j] = 0.22 * Math.sin(2 * Math.PI * 220 * t) + 0.14 * Math.sin(2 * Math.PI * 660 * t);
        right[j] = 0.22 * Math.sin(2 * Math.PI * 220 * t + 0.12) + 0.14 * Math.cos(2 * Math.PI * 660 * t);
      }
      const res = await rt.processPcmBlock({ left, right, sampleRate: sr, startSampleIdx: i * blk, mediaTimeMs: Math.round((i * blk / sr) * 1000), epoch: 0, streamId: 'spatial-test-1' });
      assert.ok(res.ok);
      for (let j = 0; j < res.left.length; j++) {
        assert.ok(Number.isFinite(res.left[j]) && Number.isFinite(res.right[j]));
      }
      if (res.spatialTelemetry) lastTel = res.spatialTelemetry;
    }
    assert.ok(lastTel, 'expected spatialTelemetry from neural-spatial worker');
    assert.equal(lastTel.mode, 'neural-spatial');
    assert.equal(lastTel.neuralSceneActive, true);
    assert.ok(lastTel.monoLossDb <= 1.55, `monoLossDb=${lastTel.monoLossDb}`);

    // Switch to off -> no spatial telemetry
    await rt.applyConfig({ ...baseCfg, spatialMixer: { ...baseCfg.spatialMixer, enabled: false, mode: 'off' } });
    const l2 = new Float32Array(blk).fill(0.1);
    const r2 = new Float32Array(blk).fill(0.1);
    const resOff = await rt.processPcmBlock({ left: l2, right: r2, sampleRate: sr, startSampleIdx: 16 * blk, mediaTimeMs: 700, epoch: 0, streamId: 'spatial-test-1' });
    assert.ok(resOff.ok);
    assert.equal(resOff.spatialTelemetry, null);
  } finally {
    await rt.shutdown('disabled');
  }
});
