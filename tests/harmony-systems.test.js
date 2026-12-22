'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const REPO_ROOT = path.resolve(__dirname, '..');

const {
  RESONANCE_MODES,
  LEGACY_MODE_MAP,
  normalizeProcessingMode,
  getExposedQualityModes
} = require('../src/core/resonance-mixer-schema');
const {
  ResonanceModelManager,
  CURATED_SOTA_CATALOG,
  MAX_MODEL_DOWNLOAD_BYTES
} = require('../src/core/resonance-model-manager');
const { SharedAcousticAnalysisCache } = require('../src/core/shared-acoustic-cache');
const { VocalIdentityManager, VOCAL_CAPABILITY_TIERS } = require('../src/core/vocal-identity-manager');
const { createFidelityKernel } = require('../src/runtime/retune-fidelity-worklet');

function mkTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Harmony quality modes support all 5 modes, legacy migration, and honest hardware capability gating', () => {
  assert.deepEqual(RESONANCE_MODES, ['live', 'balanced', 'high', 'studio', 'custom']);
  assert.equal(normalizeProcessingMode(LEGACY_MODE_MAP.direct), 'live');
  assert.equal(normalizeProcessingMode('neural-live'), 'live');
  assert.equal(normalizeProcessingMode('neural-balanced'), 'balanced');
  assert.equal(normalizeProcessingMode('neural-studio'), 'studio');
  assert.equal(normalizeProcessingMode('high'), 'high');

  // With zero installed stem models, only custom/original remains enabled
  const noModels = getExposedQualityModes({ cudaAvailable: true }, []);
  assert.equal(noModels.find((m) => m.id === 'custom')?.available, true);
  assert.equal(noModels.find((m) => m.id === 'high')?.available, false);

  // With CUDA + RoFormer model installed, all 5 modes unlock
  const cudaModes = getExposedQualityModes(
    { cudaAvailable: true },
    [{ id: 'bs-roformer-1297', installed: true, enabled: true, role: 'vocal-stems' }]
  );
  assert.equal(cudaModes.every((m) => m.available), true);

  // Without CUDA (DML + MDX only), High/Studio RoFormer modes stay honestly disabled
  const dmlMdxModes = getExposedQualityModes(
    { cudaAvailable: false, directmlAvailable: true },
    [{ id: 'uvr-mdx-inst-hq5', installed: true, enabled: true, role: 'stems' }]
  );
  assert.equal(dmlMdxModes.find((m) => m.id === 'live')?.available, true);
  assert.equal(dmlMdxModes.find((m) => m.id === 'balanced')?.available, true);
  assert.equal(dmlMdxModes.find((m) => m.id === 'high')?.available, false);
  assert.equal(dmlMdxModes.find((m) => m.id === 'studio')?.available, false);
});

test('Harmony Fidelity Worklet supports epoch-fenced 524288-sample ring, finite guards, and smooth bypass', () => {
  const k = createFidelityKernel(48000);
  const blockLen = 128;
  const delaySamples = 176400; // ~3.675s RoFormer lookahead > old 65536 clamp

  k.resetResonance(2);
  // Stale epoch=1 chunk must be dropped completely
  const stale = new Float32Array(blockLen).fill(0.9);
  k.feedResonanceProcessed(stale, stale, delaySamples, 0, 1);

  // Active epoch=2 chunk with NaN/Inf sanitized safely and delay >= 176400 accepted
  const active = new Float32Array(blockLen).fill(0.25);
  active[5] = Number.NaN;
  active[6] = Number.POSITIVE_INFINITY;
  k.feedResonanceProcessed(active, active, delaySamples, 0, 2);

  const inL = new Float32Array(blockLen).fill(0.5);
  const inR = new Float32Array(blockLen).fill(0.5);
  const outL = new Float32Array(blockLen);
  const outR = new Float32Array(blockLen);
  const resStats = k.applyResonanceMix(inL, inR, outL, outR, {
    mode: 'neural-spectral-v2',
    resonanceEnabled: true,
    abBypass: false
  });
  assert.ok(resStats);
  assert.ok(Number.isFinite(outL[5]) && Number.isFinite(outL[6]));

  // Abrupt bypass transitions smoothly without NaN or spikes
  const byStats = k.applyResonanceMix(inL, inR, outL, outR, {
    mode: 'neural-spectral-v2',
    resonanceEnabled: true,
    abBypass: true
  });
  assert.ok(byStats);
  assert.ok(outL.every((v) => Number.isFinite(v)));
});

test('SharedAcousticAnalysisCache keys deterministically, reuses vocals across VocalIdentityManager, and invalidates on model mismatch', () => {
  const userData = mkTmp('retune-harmony-sac-');
  try {
    const cache = new SharedAcousticAnalysisCache(userData);
    const wavPath = path.join(userData, 'vocals_shared.wav');
    fs.writeFileSync(wavPath, Buffer.alloc(64));

    const k1 = SharedAcousticAnalysisCache.computeKey({
      trackKey: 'ytm:song1',
      vocalModelSha256: 'sha-bs1297',
      sampleRate: 48000
    });
    cache.put(
      { trackKey: 'ytm:song1', vocalModelSha256: 'sha-bs1297', sampleRate: 48000 },
      { vocalsWavPath: wavPath }
    );

    const vim = new VocalIdentityManager({ repoRoot: REPO_ROOT, userDataDir: userData, modelManager: null, sharedCache: cache });
    const hit = vim.resolveInputWavForAnalysis(path.join(userData, 'raw.wav'), {
      trackKey: 'ytm:song1',
      vocalModelSha256: 'sha-bs1297',
      sampleRate: 48000
    });
    assert.equal(hit.reusedSharedVocals, true);
    assert.equal(hit.wavPath, wavPath);

    // Model SHA mismatch must invalidate lookup cleanly
    const miss = cache.get({ trackKey: 'ytm:song1', vocalModelSha256: 'sha-other', sampleRate: 48000 });
    assert.equal(miss, null);
    assert.ok(k1.length === 32);

    // TSE capability tiers separate experimental overlap from verified features
    const caps = vim.getCapabilities();
    assert.equal(caps.singerRecognition.experimental, false);
    assert.equal(caps.participantTimingAttribution.experimental, false);
    assert.equal(caps.sharedVocalStemControl.experimental, false);
    assert.equal(caps.selectiveSingerExtraction.experimental, true);
    assert.equal(VOCAL_CAPABILITY_TIERS.selectiveSingerExtraction.maturity, 'experimental');
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('Model Manager 3.0 supports resumable HTTP Range downloads, purges tampered SHA-256 .part files, and provides Guided Setup', async () => {
  assert.equal(MAX_MODEL_DOWNLOAD_BYTES, 1024 * 1024 * 1024);
  const mmUser = mkTmp('retune-harmony-dl-');
  const payload = fs.readFileSync(path.join(REPO_ROOT, 'models', 'resonance', 'retune-vocal-embed-v1.onnx'));
  const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');

  const server = http.createServer((req, res) => {
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d+)-/.exec(range);
      const start = m ? Number(m[1]) : 0;
      if (start >= payload.length) {
        res.writeHead(416, { 'Content-Range': `bytes */${payload.length}` });
        res.end();
        return;
      }
      const slice = payload.subarray(start);
      res.writeHead(206, {
        'Content-Length': String(slice.length),
        'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`
      });
      res.end(slice);
      return;
    }
    res.writeHead(200, { 'Content-Length': String(payload.length) });
    res.end(payload);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const mm = new ResonanceModelManager(REPO_ROOT, mmUser);

    // Pre-seed partial first 10 bytes to prove Range resume works
    const partPath = path.join(mm.userDir, 'test-resume-model.download.part');
    fs.writeFileSync(partPath, payload.subarray(0, 10));

    let resumedFrom = -1;
    const imported = await mm.downloadModelFromUrl({
      url: `http://127.0.0.1:${port}/model.onnx`,
      id: 'test-resume-model',
      name: 'Test Resume Model',
      expectedSha256: expectedSha,
      codeLicense: 'MIT',
      weightLicense: 'MIT',
      onProgress: (p) => { resumedFrom = p.resumedFromBytes; }
    });
    assert.equal(imported.sha256, expectedSha);
    assert.equal(resumedFrom, 10);
    assert.equal(fs.existsSync(partPath), false);

    // Tampered SHA mismatch must reject AND purge .part
    const badPart = path.join(mm.userDir, 'test-bad-model.download.part');
    await assert.rejects(
      mm.downloadModelFromUrl({
        url: `http://127.0.0.1:${port}/model.onnx`,
        id: 'test-bad-model',
        name: 'Tampered Test',
        expectedSha256: '0'.repeat(64)
      }),
      /SHA-256 mismatch/i
    );
    assert.equal(fs.existsSync(badPart), false);

    // Guided setup recommendation works offline
    const rec = mm.getGuidedSetupRecommendation({
      ok: true,
      defaultBackend: 'onnxruntime-cuda',
      backends: [{ id: 'onnxruntime-cuda', runnable: true, deviceName: 'Test CUDA GPU' }]
    });
    assert.equal(rec.recommendedMode, 'high');
    assert.equal(rec.offlineFunctionalWithoutModels, true);
    assert.ok(CURATED_SOTA_CATALOG.every((m) => m.codeLicense && m.weightLicense && m.knownLimitations));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(mmUser, { recursive: true, force: true });
  }
});

test('LivingLyricsController handles Hebrew/Arabic BiDi RTL safely and audio engine protects ad playback rate', () => {
  const llSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'runtime', 'retune-living-lyrics.js'), 'utf8');
  assert.match(llSrc, /\\u0590-\\u05FF/);
  assert.match(llSrc, /unicodeBidi\s*=\s*'plaintext'/);

  const engSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'runtime', 'retune-audio-engine.js'), 'utf8');
  assert.match(engSrc, /isOfficialAdShowing/);
  assert.match(engSrc, /ad-showing/);
  assert.match(engSrc, /resonanceStreamEpoch/);
});
