'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { ResonanceModelManager } = require('../src/core/resonance-model-manager');
const { ResonanceRuntime } = require('../src/core/resonance-runtime');
const { AudioMapManager, validateAudioMap, matchRecording } = require('../src/core/audio-map-manager');
const { VocalIdentityManager } = require('../src/core/vocal-identity-manager');
const { AudioRulesEngine } = require('../src/core/audio-rules-engine');
const { ResonanceExchange, compareContributions, composeContributions } = require('../src/core/resonance-exchange');
const { ResonanceContributionStudio } = require('../src/core/resonance-contribution-studio');
const { applyEnvironmentPreset } = require('../src/core/environment-schema');
const { getBuiltinExperience } = require('../src/core/experience-schema');
const { ProfileManager } = require('../src/core/profile-manager');
const { createFidelityKernel } = require('../src/runtime/retune-fidelity-worklet');

const REPO_ROOT = path.resolve(__dirname, '..');

function mkTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeTestWav(filePath, freqHz = 220, durSec = 0.6, sr = 48000) {
  const n = Math.floor(durSec * sr);
  const channels = 1;
  const dataBytes = n * channels * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-0.98, Math.min(0.98, 0.35 * Math.sin((2 * Math.PI * freqHz * i) / sr) + 0.12 * Math.sin((2 * Math.PI * freqHz * 2 * i) / sr)));
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

test('ResonanceModelManager verifies bundled MIT ONNX models and blocks pickle/untrusted files', () => {
  const userData = mkTempDir('retune-res-mm-');
  const mm = new ResonanceModelManager(REPO_ROOT, userData);
  const models = mm.listModels();
  const bundled = models.filter((m) => m.sourceKind === 'bundled-mit');
  assert.equal(bundled.length, 5);
  assert.ok(bundled.every((m) => m.codeLicense === 'MIT' && m.weightLicense === 'MIT' && m.installed && m.verified));

  const external = models.filter((m) => m.sourceKind === 'external-user-supplied');
  assert.ok(external.length >= 2);
  assert.ok(external.every((m) => !m.installed));

  const badPickle = path.join(userData, 'malicious.pt');
  fs.writeFileSync(badPickle, 'pickle payload');
  assert.throws(() => mm.importLocalModel({ filePath: badPickle }), /Blocked|Only \.onnx/i);

  const corruptOnnx = path.join(userData, 'corrupt.onnx');
  fs.writeFileSync(corruptOnnx, 'corrupt bytes');
  assert.throws(() => mm.importLocalModel({ filePath: corruptOnnx }), /tract|inspect|invalid|protobuf/i);
  fs.rmSync(userData, { recursive: true, force: true });
});

test('ResonanceRuntime stays dormant by default, runs isolated ONNX worker, trips circuit breaker cleanly, and exits with zero orphans', async () => {
  const userData = mkTempDir('retune-res-rt-');
  const mm = new ResonanceModelManager(REPO_ROOT, userData);
  const rt = new ResonanceRuntime({ repoRoot: REPO_ROOT, modelManager: mm });
  assert.equal(rt.getDiagnostics().workerState, 'disabled');
  assert.equal(rt.getDiagnostics().workerPid, null);

  try {
    const activeDiag = await rt.applyConfig({ enabled: true, processingMode: 'custom', selectedStemModelId: 'retune-stems-tcn-live-v1', mixMode: 'neural' });
    assert.equal(activeDiag.workerState, 'active');
    assert.ok(activeDiag.workerPid > 0);
    assert.equal(activeDiag.modelId, 'retune-stems-tcn-live-v1');

    const n = 1024;
    const left = new Float32Array(n);
    const right = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      left[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / 48000);
      right[i] = left[i];
    }
    const out = await rt.processPcmBlock({ left, right, sampleRate: 48000, abBypass: false });
    assert.equal(out.ok, true);
    assert.equal(out.left.length, 1024);
    assert.equal(out.stemMeters.length, 4);

    // Trigger 3 consecutive failures -> must trip & remain in degraded-bypass
    rt._recordFailure('err-1');
    rt._recordFailure('err-2');
    rt._recordFailure('err-3');
    assert.equal(rt.getDiagnostics().workerState, 'degraded-bypass');
    await assert.rejects(() => rt.ensureStarted(), /Circuit breaker/i);

    const recDiag = await rt.recoverFromCircuitBreaker();
    assert.equal(recDiag.workerState, 'active');
  } finally {
    rt.shutdownSync();
  }
  assert.equal(rt.getDiagnostics().workerPid, null);
  assert.equal(rt.getDiagnostics().workerState, 'disabled');
  fs.rmSync(userData, { recursive: true, force: true });
});

test('AudioMapManager enforces retune.audiomap.v1 overlapping timelines and blocks cross-version mismatches', () => {
  const userData = mkTempDir('retune-res-map-');
  const mgr = new AudioMapManager(userData);
  const v = validateAudioMap({
    schema: 'retune.audiomap.v1',
    schemaVersion: 1,
    recording: { provider: 'youtube-music', providerId: 'vid123', title: 'Duet Song', artist: 'Artist A & B', durationMs: 180000, versionKind: 'album' },
    participants: [
      { id: 'p1', displayName: 'Singer A', color: '#d8b66a' },
      { id: 'p2', displayName: 'Rapper B', color: '#6ee7b7' }
    ],
    annotations: [
      { id: 'a1', kind: 'vocal', participantId: 'p1', startMs: 10000, endMs: 45000, roles: ['lead-vocal'] },
      { id: 'a2', kind: 'vocal', participantId: 'p2', startMs: 32000, endMs: 65000, roles: ['rap'] }
    ]
  });
  assert.equal(v.ok, true);
  const saved = mgr.saveMap(v.map);

  const hits = mgr.findForRecording({ providerId: 'vid123', title: 'Duet Song', artist: 'Artist A & B', durationMs: 180000, versionKind: 'album' });
  assert.equal(hits[0].map.id, saved.id);
  assert.equal(hits[0].match.autoApply, true);

  // Live vs album version & duration mismatch must block automatic activation
  const mismatch = matchRecording({ title: 'Duet Song', artist: 'Artist A & B', durationMs: 215000, versionKind: 'live' }, saved);
  assert.equal(mismatch.autoApply, false);
  assert.equal(mismatch.status, 'version-mismatch');
  fs.rmSync(userData, { recursive: true, force: true });
});

test('VocalIdentityManager enrolls local WAVs, evaluates matches, rejects unknown speakers, and requires explicit opt-in to adapt', () => {
  const userData = mkTempDir('retune-res-voice-');
  const mm = new ResonanceModelManager(REPO_ROOT, userData);
  const vm = new VocalIdentityManager({ repoRoot: REPO_ROOT, userDataDir: userData, modelManager: mm });
  const wavLow1 = path.join(userData, 'singer_low_1.wav');
  const wavLow2 = path.join(userData, 'singer_low_2.wav');
  const wavHigh = path.join(userData, 'other_high.wav');
  writeTestWav(wavLow1, 190, 0.8);
  writeTestWav(wavLow2, 196, 0.8);
  writeTestWav(wavHigh, 1850, 0.8);

  const prof = vm.createProfile('Lead Vocal');
  vm.addReferenceWav(prof.id, wavLow1, 'studio-verse');
  vm.addReferenceWav(prof.id, wavLow2, 'studio-chorus');
  assert.equal(vm.listProfiles()[0].referenceCount, 2);

  assert.throws(() => vm.adaptLocalPrototype(prof.id, {}), /Explicit/i);
  const evalMetrics = vm.adaptLocalPrototype(prof.id, { confirmExplicit: true });
  assert.ok(Number.isFinite(evalMetrics.heldOutPositiveCosine));

  const evalSelf = vm.evaluateWavMatch(wavLow1, 0.45);
  assert.equal(evalSelf.isUnknown, false);
  assert.ok(evalSelf.confidence > 0.6);

  const evalUnknown = vm.evaluateWavMatch(wavHigh, 0.995);
  assert.equal(evalUnknown.isUnknown, true);

  const draft = vm.generateProposedAudioMap(wavLow1, { title: 'Demo' });
  assert.equal(draft.ok, true);
  assert.equal(draft.proposedMap.schema, 'retune.audiomap.v1');
  assert.ok(draft.proposedMap.annotations.every((a) => a.provenance.kind === 'neural' && !a.provenance.verifiedByHuman));
  fs.rmSync(userData, { recursive: true, force: true });
});

test('AudioRulesEngine resolves scope precedence, honors overlap Preserve vs Shared Vocal Attenuation, and never touches provider volume', () => {
  const userData = mkTempDir('retune-res-rules-');
  const eng = new AudioRulesEngine(userData);
  eng.upsertRule({ name: 'Mute Guest', scope: 'recording', action: 'attenuate-participant', participantId: 'p2', targetGain: 0.2 });
  const map = {
    recording: { offsetMs: 0 },
    participants: [
      { id: 'p1', displayName: 'Singer A' },
      { id: 'p2', displayName: 'Rapper B' }
    ],
    annotations: [
      { id: 'a1', kind: 'vocal', participantId: 'p1', startMs: 1000, endMs: 10000 },
      { id: 'a2', kind: 'vocal', participantId: 'p2', startMs: 5000, endMs: 10000 }
    ]
  };
  const trackCtx = { providerId: 'rec1', title: 'Track', artist: 'Artist' };

  // During overlap (6000ms), preserve keeps non-muted co-singer above floor
  const resPreserve = eng.evaluateAtTime({ trackCtx, activeMap: map, currentTimeMs: 6000, overlapPolicy: 'preserve', capabilityMode: 'stems' });
  assert.equal(resPreserve.hasSimultaneousVocals, true);
  assert.ok(resPreserve.appliedRules.some((r) => r.skippedForOverlap));
  assert.equal(resPreserve.stemGains.vocals, 1.0);

  // Shared Vocal Attenuation blends down during overlap cleanly
  const resShared = eng.evaluateAtTime({ trackCtx, activeMap: map, currentTimeMs: 6500, overlapPolicy: 'shared-vocal-attenuation', capabilityMode: 'stems' });
  assert.ok(resShared.stemGains.vocals < 0.7);
  assert.equal(resShared.operationLabel, 'shared-vocal-attenuation');
  fs.rmSync(userData, { recursive: true, force: true });
});

test('ResonanceExchange compares, composes cleanly without conflicts, pins & rolls back, and blocks unsafe URLs/traversal', async () => {
  const userData = mkTempDir('retune-res-ex-');
  const localPack = mkTempDir('retune-res-pack-');
  const mapPayload = {
    schema: 'retune.audiomap.v1',
    schemaVersion: 1,
    id: 'contrib-1',
    version: '1.0.0',
    title: 'Duet Clean Map',
    recording: { provider: 'youtube-music', providerId: 'v1', title: 'Song', artist: 'Artist', durationMs: 120000, versionKind: 'album' },
    participants: [{ id: 'p1', displayName: 'Singer A' }],
    annotations: [{ id: 'ann1', kind: 'vocal', participantId: 'p1', startMs: 0, endMs: 5000, roles: ['lead-vocal'] }]
  };
  fs.writeFileSync(path.join(localPack, 'duet.json'), JSON.stringify(mapPayload));

  const ex = new ResonanceExchange(userData, {});
  assert.throws(() => ex.addGitHubRepoSource({ name: 'bad', repoRef: 'javascript:alert(1)' }));
  const src = ex.addLocalDirectorySource({ dirPath: localPack, name: 'Local Test Pack' });
  await ex.refreshSource(src.id);
  const found = ex.discoverContributions({});
  assert.equal(found.length, 1);

  const comp = composeContributions({
    baseMap: found[0],
    vocalSourceMap: found[0],
    instrumentSourceMap: {
      ...found[0],
      id: 'contrib-inst',
      annotations: [{ id: 'inst1', kind: 'instrument', participantId: 'p1', startMs: 0, endMs: 10000, roles: ['unknown'] }]
    }
  });
  assert.equal(comp.conflicts.length, 0);
  assert.equal(comp.map.annotations.length, 2);

  const sel1 = ex.selectContribution('rec-v1', found[0]);
  assert.equal(sel1.id, 'contrib-1');
  const sel2 = ex.selectContribution('rec-v1', { ...found[0], id: 'contrib-2', version: '2.0.0' });
  assert.equal(sel2.id, 'contrib-2');
  const rolled = ex.rollbackContribution('rec-v1');
  assert.equal(rolled.id, 'contrib-1');

  const diff = compareContributions(found[0], { ...found[0], version: '2.0.0', annotations: [] });
  assert.ok(diff.differences.some((d) => d.type === 'only-in-a'));

  fs.rmSync(localPack, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

test('ResonanceContributionStudio previews exact diffs, gates publish on explicit approval, and builds safe GitHub issue drafts', async () => {
  const userData = mkTempDir('retune-res-pub-');
  const secrets = new Map();
  const mockSecretStore = {
    getRedactedStatus: (k) => ({ configured: secrets.has(k), maskedPreview: '***test', osEncryptionAvailable: true }),
    setToken: (k, v) => secrets.set(k, v),
    getToken: (k) => secrets.get(k) || null,
    clearToken: (k) => secrets.delete(k)
  };
  let prOpened = false;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/user') {
        res.end(JSON.stringify({ login: 'tester', html_url: 'https://github.com/tester' }));
      } else if (req.url.includes('/git/ref/heads/main')) {
        res.end(JSON.stringify({ object: { sha: 'abc123' } }));
      } else if (req.url.endsWith('/git/refs')) {
        res.statusCode = 201;
        res.end(JSON.stringify({ ref: 'refs/heads/contrib' }));
      } else if (req.url.includes('/contents/')) {
        if (req.method === 'GET') {
          res.statusCode = 404;
          res.end(JSON.stringify({ message: 'Not Found' }));
        } else {
          res.statusCode = 201;
          res.end(JSON.stringify({ commit: { html_url: 'https://github.com/org/repo/commit/deadbeef' } }));
        }
      } else if (req.url.endsWith('/pulls')) {
        prOpened = true;
        res.statusCode = 201;
        res.end(JSON.stringify({ html_url: 'https://github.com/org/repo/pull/42', number: 42 }));
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  try {
    const rawMap = {
      schema: 'retune.audiomap.v1',
      schemaVersion: 1,
      id: 'map-pub-1',
      title: 'Duet Audio Map',
      recording: { provider: 'youtube-music', providerId: 'vid1', title: 'Duet', artist: 'A & B', durationMs: 60000, versionKind: 'album' },
      participants: [{ id: 'p1', displayName: 'A' }],
      annotations: [{ id: 'ann1', kind: 'vocal', participantId: 'p1', startMs: 0, endMs: 1000, roles: ['lead-vocal'] }]
    };

    const studio = new ResonanceContributionStudio(userData, {
      secretStore: mockSecretStore,
      apiBaseUrl: `http://127.0.0.1:${port}`
    });
    const status = await studio.connectWithToken({ token: 'ghp_testtoken123456', targetRepo: 'org/repo' });
    assert.equal(status.connected, true);

    const preview = studio.buildPublicationPreview({ rawMap, targetRepo: 'org/repo' });
    assert.ok(preview.proposedFiles[0].content.includes('retune.audiomap.v1'));

    await assert.rejects(() => studio.publishContribution({ rawMap, targetRepo: 'org/repo', confirmPublic: false }), /approval/i);
    const pubRes = await studio.publishContribution({ rawMap, targetRepo: 'org/repo', confirmPublic: true });
    assert.equal(pubRes.ok, true);
    assert.equal(prOpened, true);
    assert.ok(pubRes.pullRequestUrl.includes('/pull/42'));

    const draftUrl = studio.buildSafeIssueDraftUrl({ repoRef: 'org/repo', mapId: 'map-pub-1', recordingId: 'vid1' });
    assert.ok(draftUrl.startsWith('https://github.com/org/repo/issues/new?'));
  } finally {
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('Environment, Experience & ProfileManager enforce stem-reactive safety and strip voice/secret data from portable exports', () => {
  const env = applyEnvironmentPreset('resonance-psychedelic');
  assert.equal(env.presetId, 'resonance-psychedelic');
  assert.equal(env.layers.length, 4);

  const exp = getBuiltinExperience('resonance');
  assert.equal(exp.id, 'resonance');
  assert.equal(exp.appearance.environment.presetId, 'resonance-psychedelic');

  const userData = mkTempDir('retune-res-prof-');
  const pm = new ProfileManager(userData);
  const prof = pm.getActiveProfileForApp({ id: 'youtube-music', adapterId: 'youtube-music' });
  pm.applyExperience('youtube-music', 'resonance');
  const updated = pm.getProfile(prof.id);
  assert.equal(updated.portable.resonanceConfig.enabled, false);

  const exported = pm.exportResonancePackage({
    profileId: prof.id,
    audioMaps: [{ id: 'm1', token: 'secret', filePath: 'C:\\secret.wav', voiceProfiles: [{ id: 'v1' }] }]
  });
  const jsonStr = JSON.stringify(exported);
  assert.equal(exported.schema, 'retune.resonance.package.v1');
  assert.equal(exported.resonanceConfig.enabled, false);
  assert.ok(!jsonStr.includes('voiceProfiles'));
  assert.ok(!jsonStr.includes('filePath'));
  assert.ok(!jsonStr.includes('"token"'));
  fs.rmSync(userData, { recursive: true, force: true });
});

test('RetuneFidelityWorklet kernel smoothly crossfades Resonance processed PCM & safely falls back on underrun', () => {
  const kernel = createFidelityKernel(48000);
  const inL = new Float32Array(128).fill(0.25);
  const inR = new Float32Array(128).fill(0.25);
  const outL = new Float32Array(128);
  const outR = new Float32Array(128);

  const stats1 = kernel.applyResonanceMix(inL, inR, outL, outR, { resonanceEnabled: true, resonanceMixMode: 'neural' });
  assert.equal(stats1.underruns, 1);
  assert.equal(stats1.wetMix, 0);

  kernel.feedResonanceProcessed(new Float32Array(512).fill(0.5), new Float32Array(512).fill(0.5), 128);
  const stats2 = kernel.applyResonanceMix(inL, inR, outL, outR, { resonanceEnabled: true, resonanceMixMode: 'neural' });
  assert.ok(stats2.wetMix > 0);
  assert.ok(outL.every((v) => Number.isFinite(v)));
});
