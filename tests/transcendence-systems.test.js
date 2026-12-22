'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ResonanceRuntime, encodeRtnpRequest, RTNP_MAGIC } = require('../src/core/resonance-runtime');
const { BUILTIN_EXPERIENCES, validateExperiencePackage } = require('../src/core/experience-schema');
const { normalizeStageConfig } = require('../src/core/layout-schema');
const { ProfileManager } = require('../src/core/profile-manager');

const ROOT = path.resolve(__dirname, '..');

test('TRANSCENDENCE mode ownership prevents stale selectedStemModelId from hijacking named modes', () => {
  const models = new Map([
    ['uvr-mdx-inst-hq5', { id: 'uvr-mdx-inst-hq5', installed: true, installedPath: 'mdx.onnx' }],
    ['bs-roformer-resurrection', { id: 'bs-roformer-resurrection', installed: true, installedPath: 'res.onnx' }],
    ['bs-roformer-1297', { id: 'bs-roformer-1297', installed: true, installedPath: '1297.onnx' }],
    ['scnet-large-4stem', { id: 'scnet-large-4stem', installed: true, installedPath: 'scnet.onnx' }],
    ['melband-roformer-vocals', { id: 'melband-roformer-vocals', installed: true, installedPath: 'mel.onnx' }]
  ]);
  const rt = new ResonanceRuntime({
    repoRoot: ROOT,
    modelManager: { getModelById: (id) => models.get(id) || null, listModels: () => [...models.values()] }
  });

  const polluted = {
    selectedStemModelId: 'scnet-large-4stem',
    selectedVocalStemModelId: 'bs-roformer-1297',
    selectedFourStemModelId: 'htdemucs-v4-hoststft'
  };

  assert.equal(rt._resolveModelForConfig({ ...polluted, processingMode: 'live' }).id, 'uvr-mdx-inst-hq5');
  assert.equal(rt.modelOverrideActive, false);
  assert.equal(rt._resolveModelForConfig({ ...polluted, processingMode: 'balanced' }).id, 'bs-roformer-resurrection');
  assert.equal(rt.modelOverrideActive, false);
  assert.equal(rt._resolveModelForConfig({ ...polluted, processingMode: 'high' }).id, 'bs-roformer-1297');
  assert.equal(rt.modelOverrideActive, false);
  assert.equal(rt._resolveModelForConfig({ ...polluted, processingMode: 'studio' }).id, 'scnet-large-4stem');
  assert.equal(rt.modelOverrideActive, false);

  assert.equal(rt._resolveModelForConfig({ ...polluted, processingMode: 'custom' }).id, 'bs-roformer-1297');
  assert.equal(rt.modelOverrideActive, true);
});

test('TRANSCENDENCE binary RTNP request framing encodes header and float32 L/R losslessly', () => {
  const left = new Float32Array([0.125, -0.5, 0.75, 0.0]);
  const right = new Float32Array([-0.25, 0.25, -0.875, 0.5]);
  const pkt = encodeRtnpRequest({
    seq: 42,
    abBypass: true,
    startSampleIdx: 4096,
    mediaTimeMs: 12345,
    sampleRate: 48000,
    left,
    right
  });
  assert.deepEqual(pkt.subarray(0, 4), RTNP_MAGIC);
  assert.equal(pkt.readUInt8(4), 1);
  assert.equal(pkt.readUInt8(5), 1);
  assert.equal(pkt.readBigUInt64LE(8), 42n);
  assert.equal(pkt.readBigUInt64LE(16), 4096n);
  assert.equal(pkt.readBigUInt64LE(24), 12345n);
  assert.equal(pkt.readUInt32LE(32), 48000);
  assert.equal(pkt.readUInt32LE(36), 4);
  assert.equal(pkt.length, 40 + 4 * 4 * 2);
  assert.equal(pkt.readFloatLE(40), 0.125);
  assert.equal(pkt.readFloatLE(40 + 16), -0.25);
});

test('TRANSCENDENCE surface integrity keeps rail toggle above Stage and Word Sync bar sticky', () => {
  const presCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation.css'), 'utf8');
  const lyrCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-living-lyrics.css'), 'utf8');
  assert.match(presCss, /#retune-canvas-rail\s*\{[\s\S]*?z-index:\s*575\s*!important;[\s\S]*?overflow:\s*visible\s*!important;/);
  assert.match(presCss, /\.rt-rail-edge-toggle\s*\{[\s\S]*?pointer-events:\s*auto;[\s\S]*?z-index:\s*580;/);
  assert.match(presCss, /\.rt-stage-sec-body\s*\{[\s\S]*?scroll-padding-top:\s*52px;/);
  assert.match(lyrCss, /\.rt-neural-lyrics-bar\s*\{[\s\S]*?position:\s*sticky;[\s\S]*?top:\s*0;/);
});

test('TRANSCENDENCE experiences, Stage composition schema, and multi-step Undo/Redo work cleanly', () => {
  // Preserve approved baselines & verify 4 new signature experiences
  for (const id of ['champagne-noir', 'absolute-oled', 'obsidian-zen', 'spatial-cinema', 'chromatic-pulse', 'mastering-console']) {
    const exp = BUILTIN_EXPERIENCES[id];
    assert.ok(exp, `Missing built-in experience ${id}`);
    const check = validateExperiencePackage({ schema: 'retune.experience.v1', experience: exp });
    assert.equal(check.ok, true, `Experience ${id} failed validation: ${check.error}`);
  }

  // Stage composition clamping & defaults
  const def = normalizeStageConfig({});
  assert.equal(def.composition, 'balanced');
  assert.equal(def.surfaceOpacity, 0.95);
  assert.equal(def.typographyScale, 1.0);
  assert.equal(def.paletteFromArtwork, false);
  assert.equal(def.modules.neuralDock, false);

  const clamped = normalizeStageConfig({
    composition: 'asymmetric-gallery',
    surfaceOpacity: 0.1,
    typographyScale: 9.0,
    paletteFromArtwork: true,
    modules: { neuralDock: true }
  });
  assert.equal(clamped.composition, 'asymmetric-gallery');
  assert.equal(clamped.surfaceOpacity, 0.55);
  assert.equal(clamped.typographyScale, 1.35);
  assert.equal(clamped.paletteFromArtwork, true);
  assert.equal(clamped.modules.neuralDock, true);

  // Multi-step Undo + Redo on ProfileManager
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-tx-exp-'));
  try {
    const pm = new ProfileManager(dir);
    pm.ensureDefaultProfile({ id: 'youtube-music', name: 'YouTube Music' });
    pm.applyExperience('youtube-music', 'spatial-cinema');
    pm.applyExperience('youtube-music', 'mastering-console');
    let st = pm.getExperienceStateForApp('youtube-music');
    assert.equal(st.activeExperienceId, 'mastering-console');
    assert.equal(st.canUndo, true);
    assert.equal(st.canRedo, false);

    const u1 = pm.undoLastExperience('youtube-music');
    assert.equal(u1.ok, true);
    assert.equal(u1.activeExperienceId, 'spatial-cinema');
    assert.equal(u1.canRedo, true);

    const u2 = pm.undoLastExperience('youtube-music');
    assert.equal(u2.ok, true);
    assert.equal(u2.activeExperienceId, 'champagne-noir');

    const r1 = pm.redoLastExperience('youtube-music');
    assert.equal(r1.ok, true);
    assert.equal(r1.activeExperienceId, 'spatial-cinema');

    // Applying a new experience clears the redo stack
    pm.applyExperience('youtube-music', 'obsidian-zen');
    st = pm.getExperienceStateForApp('youtube-music');
    assert.equal(st.activeExperienceId, 'obsidian-zen');
    assert.equal(st.canRedo, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
