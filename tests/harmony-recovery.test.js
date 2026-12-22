'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  findProviderRuntimeDir,
  buildNeuralWorkerEnv,
  installLocalCudaRuntimeDir
} = require('../src/core/cuda-runtime-paths');
const { ResonanceModelManager } = require('../src/core/resonance-model-manager');
const { ResonanceRuntime } = require('../src/core/resonance-runtime');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('cuda-runtime-paths resolves userData CUDA independently of app DirectML', () => {
  const tmpRepo = makeTempDir('retune-repo-');
  const tmpUser = makeTempDir('retune-user-');
  const oldCudaEnv = process.env.RETUNE_ORT_CUDA_DIR;
  const oldDmlEnv = process.env.RETUNE_ORT_DIRECTML_DIR;
  const oldGpuEnv = process.env.RETUNE_GPU_RUNTIME_DIR;
  const oldAppData = process.env.APPDATA;
  try {
    delete process.env.RETUNE_ORT_CUDA_DIR;
    delete process.env.RETUNE_ORT_DIRECTML_DIR;
    delete process.env.RETUNE_GPU_RUNTIME_DIR;
    process.env.APPDATA = tmpUser;

    // Packaged repo has DirectML only
    const repoDml = path.join(tmpRepo, 'native', 'retune-neural', 'runtime-gpu', 'directml');
    fs.mkdirSync(repoDml, { recursive: true });
    fs.writeFileSync(path.join(repoDml, 'DirectML.dll'), 'dml');

    // UserData has CUDA DLLs installed via installLocalCudaRuntimeDir
    const fakeCudaSrc = makeTempDir('retune-cuda-src-');
    fs.writeFileSync(path.join(fakeCudaSrc, 'onnxruntime.dll'), 'ort');
    fs.writeFileSync(path.join(fakeCudaSrc, 'onnxruntime_providers_cuda.dll'), 'cuda');
    fs.writeFileSync(path.join(fakeCudaSrc, 'cudnn64_9.dll'), 'cudnn');
    const inst = installLocalCudaRuntimeDir(fakeCudaSrc, tmpUser);
    assert.equal(inst.ok, true);
    assert.equal(inst.filesCount, 3);
    assert.equal(inst.hasCudnn, true);

    const cudaDir = findProviderRuntimeDir('cuda', tmpRepo, tmpUser);
    const dmlDir = findProviderRuntimeDir('directml', tmpRepo, tmpUser);
    assert.equal(cudaDir, path.join(tmpUser, 'resonance-runtime', 'cuda'));
    assert.equal(dmlDir, repoDml);

    const env = buildNeuralWorkerEnv({ repoRoot: tmpRepo, userDataDir: tmpUser, preferredBackend: 'auto' });
    assert.equal(env.RETUNE_ORT_CUDA_DIR, cudaDir);
    assert.equal(env.RETUNE_ORT_DIRECTML_DIR, dmlDir);
    assert.ok(env.PATH.indexOf(cudaDir) < env.PATH.indexOf(dmlDir), 'CUDA dir must precede DirectML in PATH');

    fs.rmSync(fakeCudaSrc, { recursive: true, force: true });
  } finally {
    if (oldCudaEnv === undefined) delete process.env.RETUNE_ORT_CUDA_DIR; else process.env.RETUNE_ORT_CUDA_DIR = oldCudaEnv;
    if (oldDmlEnv === undefined) delete process.env.RETUNE_ORT_DIRECTML_DIR; else process.env.RETUNE_ORT_DIRECTML_DIR = oldDmlEnv;
    if (oldGpuEnv === undefined) delete process.env.RETUNE_GPU_RUNTIME_DIR; else process.env.RETUNE_GPU_RUNTIME_DIR = oldGpuEnv;
    if (oldAppData === undefined) delete process.env.APPDATA; else process.env.APPDATA = oldAppData;
    fs.rmSync(tmpRepo, { recursive: true, force: true });
    fs.rmSync(tmpUser, { recursive: true, force: true });
  }
});

test('getGuidedSetupRecommendation flags missing CUDA runtime when RTX GPU is detected', () => {
  const tmpRepo = makeTempDir('retune-setup-repo-');
  const tmpUser = makeTempDir('retune-setup-user-');
  try {
    const mm = new ResonanceModelManager(tmpRepo, tmpUser);
    const rec = mm.getGuidedSetupRecommendation({
      ok: true,
      defaultBackend: 'onnxruntime-directml',
      gpus: [{ name: 'NVIDIA GeForce RTX 5090', vramTotalMb: 32607 }],
      backends: [{ id: 'onnxruntime-directml', runnable: true }]
    });
    assert.equal(rec.nvidiaGpuDetected, true);
    assert.equal(rec.hasCuda, false);
    assert.equal(rec.cudaRuntimeMissing, true);
    assert.match(rec.headline, /RTX 5090/);
    assert.match(rec.headline, /Link CUDA Runtime/i);
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
    fs.rmSync(tmpUser, { recursive: true, force: true });
  }
});

test('ResonanceRuntime._resolveModelForConfig prefers installed SOTA models over legacy starter ID', () => {
  const fakeModels = new Map([
    ['retune-stems-tcn-live-v1', { id: 'retune-stems-tcn-live-v1', installed: true, installedPath: 'starter.onnx' }],
    ['bs-roformer-resurrection', { id: 'bs-roformer-resurrection', installed: true, installedPath: 'res.onnx' }],
    ['melband-roformer-vocals', { id: 'melband-roformer-vocals', installed: true, installedPath: 'mel.onnx' }],
    ['bs-roformer-1297', { id: 'bs-roformer-1297', installed: true, installedPath: '1297.onnx' }],
    ['scnet-large-4stem', { id: 'scnet-large-4stem', installed: true, installedPath: 'scnet.onnx' }]
  ]);
  const rt = new ResonanceRuntime({
    repoRoot: process.cwd(),
    modelManager: { getModelById: (id) => fakeModels.get(id) || null, listModels: () => [...fakeModels.values()] }
  });

  const migrated = { selectedStemModelId: 'retune-stems-tcn-live-v1', selectedVocalStemModelId: '', selectedFourStemModelId: '' };
  assert.equal(rt._resolveModelForConfig({ ...migrated, processingMode: 'live' }).id, 'bs-roformer-resurrection');
  assert.equal(rt._resolveModelForConfig({ ...migrated, processingMode: 'balanced' }).id, 'bs-roformer-resurrection');
  assert.equal(rt._resolveModelForConfig({ ...migrated, processingMode: 'high' }).id, 'bs-roformer-1297');
  assert.equal(rt._resolveModelForConfig({ ...migrated, processingMode: 'studio' }).id, 'scnet-large-4stem');
  assert.equal(rt._resolveModelForConfig({ ...migrated, processingMode: 'custom' }).id, 'retune-stems-tcn-live-v1');
});

test('ResonanceRuntime.processPcmBlock syncs forward client epoch and new streamId instead of deadlocking stale', async () => {
  const rt = new ResonanceRuntime({
    repoRoot: process.cwd(),
    modelManager: { getModelById: () => null, listModels: () => [] }
  });
  rt.config = { enabled: true, abBypass: false, mixMode: 'neural' };
  rt.state = 'active';
  const sentCmds = [];
  rt.child = {
    killed: false,
    exitCode: null,
    stdin: { writable: true, destroyed: false, writableEnded: false, writableNeedDrain: false, writableLength: 0 }
  };
  rt._send = async (cmd) => {
    sentCmds.push(cmd.cmd);
    if (cmd.cmd === 'reset_buffers') return { ok: true };
    if (cmd.cmd === 'process_pcm') {
      return {
        ok: true,
        backend: 'onnxruntime-cuda',
        inferenceMs: 12.5,
        rtf: 0.12,
        left: [0.1, 0.2, 0.3, 0.4],
        right: [0.1, 0.2, 0.3, 0.4],
        stemMeters: [{ name: 'vocals', rmsDb: -18, peakDb: -9 }]
      };
    }
    return { ok: true };
  };

  const pcm = new Float32Array(256);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.25 * Math.sin(i * 0.1);

  // Client starts at epoch=1 while server is at epoch=0 (the exact HARMONY live deadlock!)
  const r1 = await rt.processPcmBlock({ left: pcm, right: pcm, sampleRate: 48000, epoch: 1, streamId: 'tab-a' });
  assert.equal(r1.ok, true);
  assert.equal(r1.stale, undefined);
  assert.equal(r1.bypassed, false);
  assert.equal(r1.processed, true);
  assert.equal(rt.streamEpoch, 1);
  assert.equal(rt.metrics.processedBlocks, 1);
  assert.equal(rt.metrics.staleDrops, 0);
  assert.ok(rt.metrics.lastSignalRmsDb > -30);

  // Truly older epoch (< serverEpoch) MUST still be dropped as stale with processed: false
  const rOld = await rt.processPcmBlock({ left: pcm, right: pcm, sampleRate: 48000, epoch: 0, streamId: 'tab-a' });
  assert.equal(rOld.stale, true);
  assert.equal(rOld.bypassed, true);
  assert.equal(rOld.processed, false);
  assert.equal(rt.metrics.staleDrops, 1);
  assert.equal(rt.metrics.processedBlocks, 1);

  // Client advances epoch ahead (e.g. model switch race) -> auto-syncs cleanly
  const rFwd = await rt.processPcmBlock({ left: pcm, right: pcm, sampleRate: 48000, epoch: 3, streamId: 'tab-a' });
  assert.equal(rFwd.processed, true);
  assert.equal(rt.streamEpoch, 3);
  assert.equal(rt.metrics.processedBlocks, 2);

  // New streamId (e.g. tab reload resets client epoch to 0) -> adopts cleanly
  const rNew = await rt.processPcmBlock({ left: pcm, right: pcm, sampleRate: 48000, epoch: 0, streamId: 'tab-b' });
  assert.equal(rNew.processed, true);
  assert.equal(rt.activeStreamId, 'tab-b');
  assert.equal(rt.streamEpoch, 0);
  assert.equal(rt.metrics.processedBlocks, 3);
  assert.ok(sentCmds.includes('reset_buffers'));
});

test('createFidelityKernel drops stale epoch chunks and ramps wetMix only after resetResonance sync', () => {
  const { createFidelityKernel } = require('../src/runtime/retune-fidelity-worklet');
  const kernel = createFidelityKernel(48000);
  const block = 128;
  const inL = new Float32Array(block).fill(0.25);
  const inR = new Float32Array(block).fill(0.25);
  const outL = new Float32Array(block);
  const outR = new Float32Array(block);
  const procL = new Float32Array(2048).fill(0.1);
  const procR = new Float32Array(2048).fill(0.1);
  const params = { abBypass: false, resonanceMixMode: 'neural' };

  // Worklet starts at epoch=0; chunks tagged epoch=1 MUST be dropped (reproduces HARMONY wetMix=0 bug)
  kernel.feedResonanceProcessed(procL, procR, 0, 0, 1);
  const before = kernel.applyResonanceMix(inL, inR, outL, outR, params);
  assert.equal(before.wetMix, 0);
  assert.equal(before.bufferedFrames, 0);

  // Syncing worklet epoch via resetResonance(1) allows epoch=1 chunks to enter the ring and ramp wetMix > 0
  kernel.resetResonance(1);
  for (let start = 0; start < 24576; start += 2048) {
    kernel.feedResonanceProcessed(procL, procR, 0, start, 1);
  }
  let stats = null;
  for (let i = 0; i < 140; i++) {
    stats = kernel.applyResonanceMix(inL, inR, outL, outR, params);
  }
  assert.ok(stats.wetMix > 0.5, `expected wetMix > 0.5 after epoch sync, got ${stats.wetMix}`);
  assert.ok(stats.bufferedFrames > 0, `expected bufferedFrames > 0 after epoch sync, got ${stats.bufferedFrames}`);
});

test('ResonanceRuntime handles stdin EPIPE, backpressure, loadingModel bypass, and shutdownSync with zero uncaught exceptions', async () => {
  const { EventEmitter } = require('node:events');
  const uncaught = [];
  const onUncaught = (err) => uncaught.push(err);
  process.on('uncaughtException', onUncaught);

  try {
    const rt = new ResonanceRuntime({
      repoRoot: process.cwd(),
      modelManager: { getModelById: () => null, listModels: () => [] }
    });
    const pcm = new Float32Array(256).fill(0.2);

    // Build a fake child whose stdin fails with async EPIPE on write callback and emits 'error'
    const makeFakeChild = (mode = 'epipe') => {
      const proc = new EventEmitter();
      proc.pid = Math.floor(10000 + Math.random() * 50000);
      proc.killed = false;
      proc.exitCode = null;
      proc.writeCalls = 0;
      proc.stdin = new EventEmitter();
      proc.stdin.writable = true;
      proc.stdin.destroyed = false;
      proc.stdin.writableEnded = false;
      proc.stdin.writableNeedDrain = mode === 'backpressure';
      proc.stdin.writableLength = mode === 'backpressure' ? 512000 : 0;
      proc.stdin.write = (_data, _enc, cb) => {
        proc.writeCalls += 1;
        if (mode === 'epipe') {
          const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
          process.nextTick(() => {
            if (typeof cb === 'function') cb(epipe);
            proc.stdin.emit('error', epipe);
          });
          return false;
        }
        if (typeof cb === 'function') cb(null);
        return true;
      };
      proc.stdin.end = () => { proc.stdin.writableEnded = true; };
      proc.stdin.destroy = () => { proc.stdin.destroyed = true; };
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      proc.kill = () => { proc.killed = true; proc.exitCode = 1; };
      return proc;
    };

    // 1. Backpressure and _loadingModel bypass cleanly without calling stdin.write
    const bpChild = makeFakeChild('backpressure');
    rt.child = bpChild;
    rt.workerGen = 1;
    rt.config = { enabled: true, abBypass: false, mixMode: 'neural' };
    rt.state = 'active';
    rt._attachWorkerStreams(bpChild, 'neural', 1);

    const rBp = await rt.processPcmBlock({ left: pcm, right: pcm, sampleRate: 48000, epoch: 0, streamId: 'bp' });
    assert.equal(rBp.bypassed, true);
    assert.equal(rBp.backpressure, true);
    assert.equal(rBp.processed, false);
    assert.equal(bpChild.writeCalls, 0);
    assert.equal(rt.metrics.backpressureDrops, 1);

    bpChild.stdin.writableNeedDrain = false;
    bpChild.stdin.writableLength = 0;
    rt._loadingModel = true;
    const rLoad = await rt.processPcmBlock({ left: pcm, right: pcm, sampleRate: 48000, epoch: 0, streamId: 'bp' });
    assert.equal(rLoad.bypassed, true);
    assert.equal(rLoad.initializing, true);
    assert.equal(bpChild.writeCalls, 0);
    rt._loadingModel = false;

    // 2. Async stdin EPIPE during write never becomes uncaught; fences dead worker & enters recovering
    const epipeChild = makeFakeChild('epipe');
    rt.child = epipeChild;
    rt.workerGen = 2;
    rt.state = 'active';
    rt.consecutiveFails = 0;
    rt._attachWorkerStreams(epipeChild, 'neural', 2);
    // Stub auto-recovery so test controls lifecycle deterministically
    let scheduledRecover = false;
    rt._scheduleAutoRecovery = () => { scheduledRecover = true; };

    const rFail = await rt.processPcmBlock({ left: pcm, right: pcm, sampleRate: 48000, epoch: 0, streamId: 'ep' });
    assert.equal(rFail.bypassed, true);
    assert.equal(rFail.processed, false);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(epipeChild.writeCalls, 1, 'dead/EPIPE worker must not receive additional writes');
    assert.ok(rt.metrics.writeErrors >= 1);
    assert.equal(rt.state, 'recovering');
    assert.equal(scheduledRecover, true);

    // Further PCM while recovering bypasses safely with zero writes
    const rRec = await rt.processPcmBlock({ left: pcm, right: pcm, sampleRate: 48000, epoch: 0, streamId: 'ep' });
    assert.equal(rRec.bypassed, true);
    assert.equal(rRec.recovering, true);
    assert.equal(epipeChild.writeCalls, 1);

    // 3. shutdownSync NEVER writes to stdin before killing
    const quitChild = makeFakeChild('ok');
    rt.child = quitChild;
    rt.workerGen = 3;
    rt.state = 'active';
    rt._attachWorkerStreams(quitChild, 'neural', 3);
    rt.shutdownSync();
    assert.equal(quitChild.writeCalls, 0, 'shutdownSync must destroy stdin without writing before SIGKILL');
    assert.equal(quitChild.stdin.destroyed, true);
    assert.equal(quitChild.killed, true);

    // 4. MAX_CONSECUTIVE_FAILS transitions cleanly to degraded-bypass
    rt.config.enabled = true;
    rt.consecutiveFails = 2;
    const thirdChild = makeFakeChild('epipe');
    rt.child = thirdChild;
    rt.workerGen = 4;
    rt.state = 'active';
    rt._attachWorkerStreams(thirdChild, 'neural', 4);
    await rt.processPcmBlock({ left: pcm, right: pcm, sampleRate: 48000, epoch: 0, streamId: 'cb' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(rt.state, 'degraded-bypass');

    // 5. alignPcm respawns once on transient EPIPE/exit failure
    let alignAttempt = 0;
    rt._resolveAlignerPath = () => 'fake-aligner.onnx';
    rt._ensureAlignerStarted = async () => true;
    rt._sendAligner = async (cmd) => {
      if (cmd.cmd === 'load_aligner') return { ok: true };
      alignAttempt += 1;
      if (alignAttempt === 1) throw Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
      return { ok: true, alignment: { ok: true, coveragePct: 50, lines: [] } };
    };
    const aligned = await rt.alignPcm({ mono: pcm, sampleRate: 16000, lines: [] });
    assert.equal(aligned.ok, true);
    assert.equal(alignAttempt, 2);
    assert.equal(rt.metrics.alignerRestarts, 1);

    assert.equal(uncaught.length, 0, `unexpected uncaught exceptions: ${uncaught.map((e) => e.message).join('; ')}`);
  } finally {
    process.removeListener('uncaughtException', onUncaught);
  }
});

test('DiscordPresenceRouter handles socket EPIPE on write and destroy with zero uncaught exceptions', async () => {
  const { EventEmitter } = require('node:events');
  const { DiscordPresenceRouter } = require('../src/core/discord-presence-router');
  const uncaught = [];
  const onUncaught = (err) => uncaught.push(err);
  process.on('uncaughtException', onUncaught);

  try {
    const tmpDir = makeTempDir('retune-discord-epipe-');
    const router = new DiscordPresenceRouter(tmpDir);
    const sock = new EventEmitter();
    sock.writable = true;
    sock.destroyed = false;
    sock.writableEnded = false;
    sock.writeCalls = 0;
    sock.write = (_data, cb) => {
      sock.writeCalls += 1;
      const err = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
      process.nextTick(() => {
        if (typeof cb === 'function') cb(err);
        sock.emit('error', err);
      });
      return false;
    };
    sock.destroy = () => { sock.destroyed = true; };

    const entry = {
      id: 'stable:ipc-0',
      pipeId: 0,
      channel: 'stable',
      label: 'Discord Stable',
      socket: sock,
      connected: true,
      disconnectCount: 0,
      lastError: null
    };
    router.clients.set(entry.id, entry);
    router._attachClientHandlers(entry);

    router.publishActivity({ appId: 'youtube-music', title: 'Test Song', artist: 'Test Artist' }, true);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(entry.connected, false);
    assert.match(String(entry.lastError || ''), /EPIPE/);

    router.destroy();
    assert.equal(sock.destroyed, true);
    assert.equal(uncaught.length, 0, `unexpected uncaught exceptions: ${uncaught.map((e) => e.message).join('; ')}`);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } finally {
    process.removeListener('uncaughtException', onUncaught);
  }
});
