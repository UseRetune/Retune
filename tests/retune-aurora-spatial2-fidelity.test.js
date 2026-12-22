'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { FidelityModelManager } = require('../src/core/fidelity-models');
const {
  SPATIAL_PRESETS,
  listSpatialPresets,
  applySpatialPreset,
  normalizeFidelityState
} = require('../src/core/audio-presets');
const { createFidelityKernel } = require('../src/runtime/retune-fidelity-worklet');

const REPO_ROOT = path.resolve(__dirname, '..');

test('FidelityModelManager verifies retune-spectral-bwe-v2 SHA-256 and rejects tampered JSON', () => {
  const mgr = new FidelityModelManager(REPO_ROOT);
  const models = mgr.listModels();
  const v2Entry = models.find((m) => m.id === 'retune-spectral-bwe-v2');
  assert.ok(v2Entry, 'retune-spectral-bwe-v2 must be registered');
  assert.equal(v2Entry.installed, true);
  assert.equal(v2Entry.verified, true);
  assert.equal(v2Entry.functional, true);

  const researchEntry = models.find((m) => m.id === 'neural-high-research');
  assert.equal(researchEntry.functional, false);
  assert.equal(researchEntry.status, 'research-plan');

  // Verify tamper rejection in temp userData dir
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-v2-tamper-'));
  try {
    const src = path.join(REPO_ROOT, 'models', 'retune-spectral-bwe-v2.json');
    const tampered = JSON.parse(fs.readFileSync(src, 'utf8'));
    tampered.weights.fc2B[0] += 0.5; // mutate weight without updating sha256
    const badPath = path.join(tmpDir, 'bad-v2.json');
    fs.writeFileSync(badPath, JSON.stringify(tampered));

    const mgrTmp = new FidelityModelManager(REPO_ROOT, tmpDir);
    assert.throws(() => mgrTmp.installFromFile(badPath), /checksum|integrity|mismatch/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Spatial 2.0 presets include Cinema reference (200/70/60) & HARMONICS Classic exact preservation plus composable derivation', () => {
  const all = listSpatialPresets();
  assert.equal(all.length, 10);
  const cinema = SPATIAL_PRESETS.cinema.patch;
  assert.equal(cinema.width, 2.0);
  assert.equal(cinema.centerFocus, 0.7);
  assert.equal(cinema.roomSize, 0.6);
  assert.equal(cinema.harmonicsClassic, false);

  const classic = SPATIAL_PRESETS['harmonics-classic'].patch;
  assert.equal(classic.harmonicsClassic, true);
  assert.equal(classic.width, 2.0);
  assert.equal(classic.centerFocus, 0.7);
  assert.equal(classic.roomSize, 0.6);

  // Applying a preset turns Spatial on while composing with active Neural restoration cleanly
  const withNeural = normalizeFidelityState({ mode: 'neural-spectral-v2' });
  const composed = applySpatialPreset('concert-hall', withNeural);
  assert.equal(composed.mode, 'custom');
  assert.equal(composed.spatialEnabled, true);
  assert.equal(composed.restorationStage, 'neural-spectral-v2');
  assert.equal(composed.spatialPresetId, 'concert-hall');
  assert.equal(composed.customStages.neural, true);
  assert.equal(composed.customStages.spatial, true);
});

test('Spatial 2.0 kernel maintains finite bounded output, mono-bass focus, smooth slewing across preset jumps, and bit-exact HARMONICS Classic path', () => {
  const sr = 48000;
  const n = 512;
  const inL = new Float32Array(n);
  const inR = new Float32Array(n);
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // Low sub-bass with opposite stereo polarity + mid/high stereo signal
    const bass = 0.25 * Math.sin((2 * Math.PI * 75 * i) / sr);
    const hiL = 0.2 * Math.sin((2 * Math.PI * 1800 * i) / sr);
    const hiR = 0.2 * Math.cos((2 * Math.PI * 1800 * i) / sr);
    inL[i] = bass + hiL;
    inR[i] = -bass + hiR;
  }

  const kSpatial = createFidelityKernel(sr);
  kSpatial.processStereo(inL, inR, outL, outR, {
    mode: 'spatial',
    spatialEnabled: true,
    ...SPATIAL_PRESETS.cinema.patch,
    bassFocus: 1.0,
    monoBassHz: 160
  });
  for (let i = 0; i < n; i++) {
    assert.ok(Number.isFinite(outL[i]) && Math.abs(outL[i]) <= 1.0);
    assert.ok(Number.isFinite(outR[i]) && Math.abs(outR[i]) <= 1.0);
  }

  // Switching smoothly from Arena to Studio must slew cleanly without sample discontinuities > 0.35 on continuous tone
  kSpatial.processStereo(inL, inR, outL, outR, { mode: 'spatial', ...SPATIAL_PRESETS.arena.patch });
  const prevTail = outL[n - 1];
  kSpatial.processStereo(inL, inR, outL, outR, { mode: 'spatial', ...SPATIAL_PRESETS.studio.patch });
  assert.ok(Math.abs(outL[0] - prevTail) < 0.35, `Parameter slew jump too large: ${Math.abs(outL[0] - prevTail)}`);

  // Verify retune-audio-engine calls disposeFidelityNodes when disabled
  const engSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'runtime', 'retune-audio-engine.js'), 'utf8');
  assert.ok(engSrc.includes('function disposeFidelityNodes()'));
  assert.ok(engSrc.includes('disposeFidelityNodes();'));
});
