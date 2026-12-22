'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const { findNeuralBinary } = require('./resonance-model-manager');
const { buildNeuralWorkerEnv } = require('./cuda-runtime-paths');
const {
  toRustWorkerParams,
  normalizeResonanceConfig,
  getExposedQualityModes
} = require('./resonance-mixer-schema');
const { SharedAcousticAnalysisCache } = require('./shared-acoustic-cache');

const MAX_IN_FLIGHT = 32;
const MAX_STDIN_BUFFER_BYTES = 1048576; // 1 MiB bounded pipe budget for binary RTNP frames
const ALIGNER_CMDS = new Set([
  'load_aligner',
  'align_pcm',
  'reset_aligner',
  'unload_aligner',
  'align_plain_lines',
  'load_transcriber',
  'unload_transcriber',
  'transcribe_pcm',
  'transcribe_wav'
]);
const STDERR_TAIL_MAX = 4096;
const AUTO_RECOVER_DELAY_MS = 500;
const CMD_TIMEOUT_MS = 10000;
const MAX_CONSECUTIVE_FAILS = 3;
const STARTER_MODEL_IDS = new Set(['retune-stems-tcn-live-v1', 'retune-stems-tfnet-studio-v1']);
const RTNP_MAGIC = Buffer.from([0x00, 0x52, 0x54, 0x4e]); // \0RTN
const RTNP_VERSION = 1;
const RTNP_FLAG_AB_BYPASS = 1;
const U64_NONE = BigInt('0xffffffffffffffff');

function toFloat32Exact(input) {
  if (!input) return new Float32Array(0);
  if (input instanceof Float32Array) return input;
  if (ArrayBuffer.isView(input)) {
    return new Float32Array(input.buffer, input.byteOffset, Math.floor(input.byteLength / 4));
  }
  return Float32Array.from(input);
}

function encodeRtnpRequest({ seq, abBypass = false, startSampleIdx = null, mediaTimeMs = null, sampleRate = 48000, left, right }) {
  const fL = toFloat32Exact(left);
  const fR = right ? toFloat32Exact(right) : fL;
  const nFrames = Math.min(fL.length, fR.length);
  const chBytes = nFrames * 4;
  const pkt = Buffer.allocUnsafe(40 + chBytes * 2);
  RTNP_MAGIC.copy(pkt, 0);
  pkt.writeUInt8(RTNP_VERSION, 4);
  pkt.writeUInt8(abBypass ? RTNP_FLAG_AB_BYPASS : 0, 5);
  pkt.writeUInt16LE(0, 6);
  pkt.writeBigUInt64LE(BigInt(Math.max(0, Math.floor(Number(seq) || 0))), 8);
  pkt.writeBigUInt64LE(typeof startSampleIdx === 'number' && Number.isFinite(startSampleIdx) && startSampleIdx >= 0 ? BigInt(Math.floor(startSampleIdx)) : U64_NONE, 16);
  pkt.writeBigUInt64LE(typeof mediaTimeMs === 'number' && Number.isFinite(mediaTimeMs) && mediaTimeMs >= 0 ? BigInt(Math.floor(mediaTimeMs)) : U64_NONE, 24);
  pkt.writeUInt32LE(Math.max(8000, Math.floor(Number(sampleRate) || 48000)), 32);
  pkt.writeUInt32LE(nFrames, 36);
  if (chBytes > 0) {
    Buffer.from(fL.buffer, fL.byteOffset, chBytes).copy(pkt, 40);
    Buffer.from(fR.buffer, fR.byteOffset, chBytes).copy(pkt, 40 + chBytes);
  }
  return pkt;
}

function encodeF32B64(input) {
  if (!input) return '';
  if (input instanceof Float32Array) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength).toString('base64');
  }
  if (ArrayBuffer.isView(input)) {
    const f32 = new Float32Array(input.buffer, input.byteOffset, Math.floor(input.byteLength / 4));
    return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength).toString('base64');
  }
  const f32 = Float32Array.from(input);
  return Buffer.from(f32.buffer).toString('base64');
}

function decodeB64F32(b64) {
  if (!b64) return null;
  const buf = Buffer.from(b64, 'base64');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(ab);
}

class ResonanceRuntime {
  constructor({ repoRoot, modelManager }) {
    this.repoRoot = repoRoot;
    this.modelManager = modelManager;
    this.child = null;
    this.lineBuf = '';
    this._stdoutBuf = Buffer.alloc(0);
    this._binaryTransportSupported = false;
    this.pending = [];
    this.alignerChild = null;
    this.alignerLineBuf = '';
    this.alignerPending = [];
    this.workerGen = 0;
    this.alignerGen = 0;
    this._configMutex = Promise.resolve();
    this._loadingModel = false;
    this._alignerStartPromise = null;
    this._recoverTimer = null;
    this._workerStderrTail = '';
    this._alignerStderrTail = '';
    this.seq = 0;
    this.activeModelId = null;
    this.activeLatencyMode = null;
    this.modelOverrideActive = false;
    this.activeAlignerPath = null;
    this.activeBackendPref = 'auto';
    this.config = normalizeResonanceConfig({});
    this.state = 'disabled'; // disabled | starting | active | degraded-bypass | error
    this.fallbackReason = '';
    this.consecutiveFails = 0;
    this.lastHardware = null;
    this.activeStreamId = null;
    this.streamEpoch = 0;
    this.sharedCache = new SharedAcousticAnalysisCache(modelManager?.userDataDir || null);
    this._alignerIdleTimer = null;
    this._transcriberIdleTimer = null;
    this._activeCudaLimitMb = null;
    this.activeTranscriberDir = null;
    this.deferredAnalysisCount = 0;
    this._contentionCooldownUntil = 0;
    this.metrics = {
      backend: 'unavailable',
      requestedBackend: 'auto',
      effectiveBackend: 'unavailable',
      modelId: null,
      modelName: null,
      modelVersion: null,
      architecture: null,
      supportedStems: [],
      codeLicense: null,
      weightLicense: null,
      sampleRate: 48000,
      channels: 2,
      avgInferenceMs: null,
      p95InferenceMs: null,
      lastInferenceMs: null,
      recentInferenceMs: [],
      rtf: null,
      algorithmicLatencyMs: null,
      endToEndLatencyMs: null,
      modelContextMs: null,
      lookaheadMs: null,
      transportQueueMs: null,
      maxOutputStep: 0,
      gapResyncs: 0,
      nonFiniteClamped: 0,
      binaryTransport: false,
      bufferOccupancy: 0,
      receivedBlocks: 0,
      processedBlocks: 0,
      inferenceRuns: 0,
      staleDrops: 0,
      bypassedDrops: 0,
      lastSignalRmsDb: -120,
      lastSignalPeak: 0,
      lastProcessedAtMs: 0,
      lastError: null,
      lastAlignerError: null,
      lastExitCode: null,
      lastExitSignal: null,
      lastStderrTail: '',
      workerRestarts: 0,
      alignerRestarts: 0,
      writeErrors: 0,
      backpressureDrops: 0,
      activeInference: false,
      underruns: 0,
      overruns: 0,
      activeStemCount: 0,
      stemMeters: [
        { name: 'vocals', rmsDb: -120, peakDb: -120 },
        { name: 'drums', rmsDb: -120, peakDb: -120 },
        { name: 'bass', rmsDb: -120, peakDb: -120 },
        { name: 'other', rmsDb: -120, peakDb: -120 }
      ],
      outputRmsDb: -120,
      outputPeakDb: -120,
      protectedMedia: false,
      gpuMemoryInfo: 'Detecting hardware...'
    };
  }

  _canWriteToWorker(proc) {
    return Boolean(
      proc &&
      !proc.killed &&
      (proc.exitCode === null || proc.exitCode === undefined) &&
      !proc._retuneClosed &&
      proc.stdin &&
      !proc.stdin.destroyed &&
      proc.stdin.writable &&
      !proc.stdin.writableEnded
    );
  }

  _appendStderrTail(kind, chunk) {
    const txt = chunk ? chunk.toString('utf8') : '';
    if (!txt) return;
    if (kind === 'aligner') {
      this._alignerStderrTail = (this._alignerStderrTail + txt).slice(-STDERR_TAIL_MAX);
    } else {
      this._workerStderrTail = (this._workerStderrTail + txt).slice(-STDERR_TAIL_MAX);
      this.metrics.lastStderrTail = this._workerStderrTail;
    }
  }

  _rejectPendingList(list, err, isNeural = false) {
    while (list.length > 0) {
      const req = list.shift();
      clearTimeout(req.timer);
      try { req.reject(err); } catch {}
    }
    if (isNeural) this.metrics.bufferOccupancy = 0;
  }

  _attachWorkerStreams(proc, kind, gen) {
    proc._retuneClosed = false;
    proc._retuneGen = gen;
    const onStreamError = (streamName) => (err) => {
      if (streamName === 'stdin') {
        proc._retuneClosed = true;
        this.metrics.writeErrors += 1;
      }
      this._handleWorkerDeath(proc, kind, gen, err || new Error(`${kind} ${streamName} error`));
    };
    if (proc.stdin) {
      proc.stdin.on('error', onStreamError('stdin'));
      proc.stdin.on('close', () => { proc._retuneClosed = true; });
    }
    if (proc.stdout) {
      proc.stdout.on('error', onStreamError('stdout'));
    }
    if (proc.stderr) {
      proc.stderr.on('error', () => {});
      proc.stderr.on('data', (chunk) => this._appendStderrTail(kind, chunk));
    }
  }

  _handleWorkerDeath(proc, kind, gen, err, meta = {}) {
    const isNeural = kind === 'neural';
    if (isNeural) {
      if (this.child !== proc || this.workerGen !== gen) return;
      this.child = null;
      this.activeModelId = null;
      this.activeAlignerPath = null;
      this.activeTranscriberDir = null;
      this._loadingModel = false;
      this._rejectPendingList(this.pending, err || new Error('retune-neural worker exited.'), true);
      this._rejectPendingList(this.alignerPending, err || new Error('retune-neural worker exited.'), false);
      if (meta.code !== undefined) this.metrics.lastExitCode = meta.code;
      if (meta.signal !== undefined) this.metrics.lastExitSignal = meta.signal;
      this.metrics.lastStderrTail = this._workerStderrTail;
      this.metrics.lastError = err?.message || `Neural worker exited (code ${meta.code ?? 'unknown'})`;
      this.metrics.activeInference = false;
      this.metrics.activeStemCount = 0;
      this.metrics.stemMeters = [
        { name: 'vocals', rmsDb: -120, peakDb: -120 },
        { name: 'drums', rmsDb: -120, peakDb: -120 },
        { name: 'bass', rmsDb: -120, peakDb: -120 },
        { name: 'other', rmsDb: -120, peakDb: -120 }
      ];
      const shouldRecover = this.config.enabled && (this.state === 'active' || this.state === 'starting' || this.state === 'recovering');
      if (shouldRecover) {
        const detail = meta.code !== undefined && meta.code !== null
          ? `Neural worker exited unexpectedly (code ${meta.code}${meta.signal ? `, signal ${meta.signal}` : ''}).`
          : `Neural worker stream closed (${err?.code || err?.message || 'EPIPE'}).`;
        this._recordFailure(detail);
        if (this.state !== 'degraded-bypass' && this.consecutiveFails < MAX_CONSECUTIVE_FAILS) {
          this.state = 'recovering';
          this._scheduleAutoRecovery();
        }
      }
      return;
    }

    if (this.alignerChild !== proc || this.alignerGen !== gen) return;
    this.alignerChild = null;
    this.activeAlignerPath = null;
    this.metrics.lastAlignerError = err?.message || `Aligner worker exited (code ${meta.code ?? 'unknown'})`;
    this._rejectPendingList(this.alignerPending, err || new Error('Aligner worker exited.'), false);
  }

  _scheduleAutoRecovery() {
    if (this._recoverTimer || !this.config.enabled || this.state === 'degraded-bypass') return;
    this._recoverTimer = setTimeout(() => {
      this._recoverTimer = null;
      if (!this.config.enabled || this.state !== 'recovering') return;
      this.applyConfig(this.config).catch((err) => {
        if (this.state === 'recovering') {
          this._recordFailure(`Neural worker auto-recovery failed: ${err?.message || err}`);
        }
      });
    }, AUTO_RECOVER_DELAY_MS);
    this._recoverTimer.unref?.();
  }

  _send(cmdObj, timeoutMs = CMD_TIMEOUT_MS) {
    const proc = this.child;
    const gen = this.workerGen;
    if (!this._canWriteToWorker(proc)) {
      return Promise.reject(new Error('Resonance neural worker not running.'));
    }
    if (cmdObj?.cmd === 'process_pcm' && (proc.stdin.writableNeedDrain || (proc.stdin.writableLength || 0) > MAX_STDIN_BUFFER_BYTES)) {
      this.metrics.backpressureDrops += 1;
      const bpErr = new Error('Neural worker stdin backpressure; safe bypass active.');
      bpErr.code = 'RETUNE_BACKPRESSURE';
      return Promise.reject(bpErr);
    }
    if (this.pending.length >= MAX_IN_FLIGHT) {
      this.metrics.overruns += 1;
      return Promise.reject(new Error('Bounded neural queue overrun; safe bypass active.'));
    }
    return new Promise((resolve, reject) => {
      let entry = null;
      const timer = setTimeout(() => {
        const idx = this.pending.indexOf(entry);
        if (idx >= 0) this.pending.splice(idx, 1);
        this.metrics.bufferOccupancy = this.pending.length;
        this.metrics.underruns += 1;
        this._recordFailure('Neural worker inference deadline exceeded.');
        reject(new Error('Neural worker deadline exceeded.'));
      }, timeoutMs);
      entry = { resolve, reject, timer, gen };
      this.pending.push(entry);
      this.metrics.bufferOccupancy = this.pending.length;
      try {
        proc.stdin.write(`${JSON.stringify(cmdObj)}\n`, 'utf8', (writeErr) => {
          if (!writeErr) return;
          proc._retuneClosed = true;
          this.metrics.writeErrors += 1;
          const idx = this.pending.indexOf(entry);
          if (idx >= 0) {
            this.pending.splice(idx, 1);
            clearTimeout(timer);
            this.metrics.bufferOccupancy = this.pending.length;
            reject(writeErr);
          }
          this._handleWorkerDeath(proc, 'neural', gen, writeErr);
        });
      } catch (err) {
        proc._retuneClosed = true;
        this.metrics.writeErrors += 1;
        clearTimeout(timer);
        const idx = this.pending.indexOf(entry);
        if (idx >= 0) this.pending.splice(idx, 1);
        this.metrics.bufferOccupancy = this.pending.length;
        reject(err);
        this._handleWorkerDeath(proc, 'neural', gen, err);
      }
    });
  }

  _recordFailure(reason) {
    this.consecutiveFails += 1;
    this.fallbackReason = String(reason || 'Neural worker error');
    if (this.consecutiveFails >= MAX_CONSECUTIVE_FAILS) {
      this.shutdown('degraded-bypass');
    }
  }

  _cudaMemLimitMbForBudget(budget = this.config?.resourceBudget) {
    if (budget === 'gaming') return 1536;
    if (budget === 'balanced') return 3072;
    return 0;
  }

  _buildWorkerEnv(preferredBackend = this.activeBackendPref) {
    const capMb = this._cudaMemLimitMbForBudget(this.config?.resourceBudget);
    const baseEnv = { ...process.env };
    if (capMb > 0) {
      baseEnv.RETUNE_CUDA_MEM_LIMIT_MB = String(capMb);
    } else {
      delete baseEnv.RETUNE_CUDA_MEM_LIMIT_MB;
    }
    return buildNeuralWorkerEnv({
      repoRoot: this.repoRoot,
      userDataDir: this.modelManager?.userDataDir || null,
      preferredBackend,
      baseEnv
    });
  }

  _clearIdleTimers() {
    if (this._alignerIdleTimer) {
      clearTimeout(this._alignerIdleTimer);
      this._alignerIdleTimer = null;
    }
    if (this._transcriberIdleTimer) {
      clearTimeout(this._transcriberIdleTimer);
      this._transcriberIdleTimer = null;
    }
  }

  _scheduleAlignerIdleUnload() {
    if (this._alignerIdleTimer) clearTimeout(this._alignerIdleTimer);
    const b = this.config?.resourceBudget || 'balanced';
    const delayMs = b === 'gaming' ? 10000 : b === 'full' ? 60000 : 30000;
    this._alignerIdleTimer = setTimeout(() => {
      this._alignerIdleTimer = null;
      this.unloadAligner().catch(() => {});
    }, delayMs);
    this._alignerIdleTimer.unref?.();
  }

  _scheduleTranscriberIdleUnload() {
    if (this._transcriberIdleTimer) clearTimeout(this._transcriberIdleTimer);
    const b = this.config?.resourceBudget || 'balanced';
    const delayMs = b === 'gaming' ? 10000 : b === 'full' ? 30000 : 15000;
    this._transcriberIdleTimer = setTimeout(() => {
      this._transcriberIdleTimer = null;
      this.unloadTranscriber().catch(() => {});
    }, delayMs);
    this._transcriberIdleTimer.unref?.();
  }

  _shutdownAlignerIfBothUnloaded() {
    if (this.activeAlignerPath || this.activeTranscriberDir) return false;
    // In unified single-worker mode, only shut down the shared child when stems are also disabled.
    if (this.config.enabled || this.activeModelId) return false;
    const ch = this.child;
    if (!ch || ch.killed) {
      this.child = null;
      return false;
    }
    this.workerGen += 1;
    this.child = null;
    if (this._canWriteToWorker(ch)) {
      ch._retuneClosed = true;
      try {
        ch.stdin.write(`${JSON.stringify({ cmd: 'shutdown' })}\n`, 'utf8', () => {});
        ch.stdin.end();
      } catch {}
    } else {
      ch._retuneClosed = true;
      try { ch.stdin?.destroy?.(); } catch {}
    }
    setTimeout(() => {
      try { if (!ch.killed) ch.kill(); } catch {}
    }, 250).unref?.();
    this._rejectPendingList(this.alignerPending, new Error('Worker unloaded while idle.'), false);
    this._rejectPendingList(this.pending, new Error('Worker unloaded while idle.'), true);
    this.state = 'disabled';
    return true;
  }

  async unloadAligner() {
    if (!this.activeAlignerPath || !this._canWriteToWorker(this.child)) {
      this.activeAlignerPath = null;
      this._shutdownAlignerIfBothUnloaded();
      return false;
    }
    this.activeAlignerPath = null;
    try {
      await this._sendAligner({ cmd: 'unload_aligner' }, 5000);
      return true;
    } catch {
      return false;
    } finally {
      this._shutdownAlignerIfBothUnloaded();
    }
  }

  async unloadTranscriber() {
    if (!this.activeTranscriberDir || !this._canWriteToWorker(this.child)) {
      this.activeTranscriberDir = null;
      this._shutdownAlignerIfBothUnloaded();
      return false;
    }
    this.activeTranscriberDir = null;
    try {
      await this._sendAligner({ cmd: 'unload_transcriber' }, 5000);
      return true;
    } catch {
      return false;
    } finally {
      this._shutdownAlignerIfBothUnloaded();
    }
  }

  setPreferredBackend(backend = 'auto') {
    const clean = ['auto', 'cuda', 'directml', 'cpu', 'onnxruntime-cuda', 'onnxruntime-directml', 'onnxruntime-cpu'].includes(String(backend || ''))
      ? String(backend)
      : 'auto';
    const changed = this.activeBackendPref !== clean;
    this.activeBackendPref = clean;
    this.metrics.requestedBackend = clean;
    this.activeModelId = null;
    if (changed && this.child && !this.child.killed) {
      this.shutdownSync();
    }
    return clean;
  }

  async _runHardwareHandshake(child, gen, wasRecovering = false) {
    const hwRes = await this._send({ cmd: 'detect_hardware' }, 12000);
    if (this.child !== child || this.workerGen !== gen) {
      throw new Error('Neural worker replaced during startup.');
    }
    if (hwRes?.hardware) {
      this.lastHardware = hwRes.hardware;
      const detectedBe = hwRes.hardware.defaultBackend || 'tract-cpu';
      this.metrics.backend = detectedBe;
      this.metrics.effectiveBackend = detectedBe;
      const gpu = hwRes.hardware.gpus?.[0];
      this.metrics.gpuMemoryInfo = gpu
        ? `${gpu.name} (${gpu.vramFreeMb ?? '?'} / ${gpu.vramTotalMb ?? '?'} MB VRAM · used ${gpu.vramUsedMb ?? '?'} MB · ${detectedBe})`
        : 'unavailable (CPU-only execution)';
    }
    if (hwRes?.binaryTransport) {
      this._binaryTransportSupported = true;
      this.metrics.binaryTransport = true;
    }
    this.state = wasRecovering ? 'recovering' : 'active';
    this.fallbackReason = wasRecovering ? this.fallbackReason : '';
  }

  async ensureStarted() {
    if (this.state === 'degraded-bypass') {
      throw new Error(`Circuit breaker open (${this.fallbackReason}); reset bypass to retry.`);
    }
    const wasRecovering = this.state === 'recovering';
    if (this._canWriteToWorker(this.child)) {
      if (!this.lastHardware || !this._binaryTransportSupported) {
        await this._runHardwareHandshake(this.child, this.workerGen, wasRecovering);
      }
      return true;
    }
    const bin = findNeuralBinary(this.repoRoot);
    if (!bin) {
      this.state = 'error';
      this.fallbackReason = 'retune-neural native worker binary not built.';
      throw new Error(this.fallbackReason);
    }
    if (!wasRecovering) this.state = 'starting';
    const { child, gen } = this._spawnWorkerProcess();
    await this._runHardwareHandshake(child, gen, wasRecovering);
    return true;
  }

  _compactStdoutBuf() {
    if (this._stdoutBuf.length === 0) {
      this._stdoutBuf = Buffer.alloc(0);
    } else if (this._stdoutBuf.buffer.byteLength > this._stdoutBuf.length * 4 && this._stdoutBuf.buffer.byteLength > 65536) {
      this._stdoutBuf = Buffer.from(this._stdoutBuf);
    }
  }

  _drainStdoutBuf() {
    while (this._stdoutBuf.length > 0) {
      if (this._stdoutBuf[0] === 0x00) {
        // Binary RTNP frame: [4B magic][4B metaLen][4B pcmLen][metaJson][pcmL+pcmR f32 LE]
        if (this._stdoutBuf.length < 12) return;
        if (
          this._stdoutBuf[1] !== 0x52 ||
          this._stdoutBuf[2] !== 0x54 ||
          this._stdoutBuf[3] !== 0x4e
        ) {
          // Resync to next newline if corrupted
          const nl = this._stdoutBuf.indexOf(0x0a);
          this._stdoutBuf = nl >= 0 ? this._stdoutBuf.subarray(nl + 1) : Buffer.alloc(0);
          this._compactStdoutBuf();
          continue;
        }
        const metaLen = this._stdoutBuf.readUInt32LE(4);
        const pcmLen = this._stdoutBuf.readUInt32LE(8);
        const totalFrame = 12 + metaLen + pcmLen;
        if (this._stdoutBuf.length < totalFrame) return;
        const metaSlice = this._stdoutBuf.subarray(12, 12 + metaLen);
        const pcmSlice = this._stdoutBuf.subarray(12 + metaLen, totalFrame);
        this._stdoutBuf = this._stdoutBuf.subarray(totalFrame);
        const nextReq = this.pending.shift();
        this.metrics.bufferOccupancy = this.pending.length;
        if (!nextReq) {
          this._compactStdoutBuf();
          continue;
        }
        clearTimeout(nextReq.timer);
        try {
          const parsed = JSON.parse(metaSlice.toString('utf8'));
          if (pcmLen >= 8) {
            const chBytes = Math.floor(pcmLen / 2);
            const copy = Buffer.from(pcmSlice);
            parsed.left = new Float32Array(copy.buffer, copy.byteOffset, Math.floor(chBytes / 4));
            parsed.right = new Float32Array(copy.buffer, copy.byteOffset + chBytes, Math.floor(chBytes / 4));
          } else {
            parsed.left = new Float32Array(0);
            parsed.right = new Float32Array(0);
          }
          nextReq.resolve(parsed);
        } catch (err) {
          nextReq.reject(err);
        }
        this._compactStdoutBuf();
        continue;
      }

      const nl = this._stdoutBuf.indexOf(0x0a);
      if (nl < 0) return;
      const rawLine = this._stdoutBuf.subarray(0, nl).toString('utf8').trim();
      this._stdoutBuf = this._stdoutBuf.subarray(nl + 1);
      this._compactStdoutBuf();
      if (!rawLine) continue;
      let parsed = null;
      let parseErr = null;
      try {
        parsed = JSON.parse(rawLine);
      } catch (err) {
        parseErr = err;
      }
      const isAlignerReply = parsed && ALIGNER_CMDS.has(parsed.cmd);
      const nextReq = isAlignerReply ? this.alignerPending.shift() : this.pending.shift();
      if (!isAlignerReply) this.metrics.bufferOccupancy = this.pending.length;
      if (!nextReq) continue;
      clearTimeout(nextReq.timer);
      if (parseErr) nextReq.reject(parseErr);
      else nextReq.resolve(parsed);
    }
  }

  _sendBinaryProcessPcm(opts, timeoutMs = CMD_TIMEOUT_MS) {
    const proc = this.child;
    const gen = this.workerGen;
    if (!this._canWriteToWorker(proc)) {
      return Promise.reject(new Error('Resonance neural worker not running.'));
    }
    if (proc.stdin.writableNeedDrain || (proc.stdin.writableLength || 0) > MAX_STDIN_BUFFER_BYTES) {
      this.metrics.backpressureDrops += 1;
      const bpErr = new Error('Neural worker stdin backpressure; safe bypass active.');
      bpErr.code = 'RETUNE_BACKPRESSURE';
      return Promise.reject(bpErr);
    }
    if (this.pending.length >= MAX_IN_FLIGHT) {
      this.metrics.overruns += 1;
      return Promise.reject(new Error('Bounded neural queue overrun; safe bypass active.'));
    }
    const pkt = encodeRtnpRequest(opts);
    return new Promise((resolve, reject) => {
      let entry = null;
      const timer = setTimeout(() => {
        const idx = this.pending.indexOf(entry);
        if (idx >= 0) this.pending.splice(idx, 1);
        this.metrics.bufferOccupancy = this.pending.length;
        this.metrics.underruns += 1;
        this._recordFailure('Neural worker inference deadline exceeded.');
        reject(new Error('Neural worker deadline exceeded.'));
      }, timeoutMs);
      entry = { resolve, reject, timer, gen };
      this.pending.push(entry);
      this.metrics.bufferOccupancy = this.pending.length;
      try {
        proc.stdin.write(pkt, (writeErr) => {
          if (!writeErr) return;
          proc._retuneClosed = true;
          this.metrics.writeErrors += 1;
          const idx = this.pending.indexOf(entry);
          if (idx >= 0) {
            this.pending.splice(idx, 1);
            clearTimeout(timer);
            this.metrics.bufferOccupancy = this.pending.length;
            reject(writeErr);
          }
          this._handleWorkerDeath(proc, 'neural', gen, writeErr);
        });
      } catch (err) {
        proc._retuneClosed = true;
        this.metrics.writeErrors += 1;
        clearTimeout(timer);
        const idx = this.pending.indexOf(entry);
        if (idx >= 0) this.pending.splice(idx, 1);
        this.metrics.bufferOccupancy = this.pending.length;
        reject(err);
        this._handleWorkerDeath(proc, 'neural', gen, err);
      }
    });
  }

  _resolveModelForConfig(cfg) {
    const installedReady = (id) => {
      if (!id) return null;
      const m = this.modelManager?.getModelById?.(id);
      return m && m.installed && m.installedPath ? m : null;
    };
    const mode = cfg.processingMode || 'live';
    if (mode === 'custom') {
      this.modelOverrideActive = true;
      return (
        installedReady(cfg.selectedVocalStemModelId) ||
        installedReady(cfg.selectedFourStemModelId) ||
        installedReady(cfg.selectedStemModelId) ||
        installedReady('bs-roformer-1297') ||
        installedReady('retune-stems-tcn-live-v1')
      );
    }
    this.modelOverrideActive = false;
    // Named quality modes strictly OWN their canonical model list (never hijacked by stale overrides!).
    const modePrefs = {
      live: [
        'uvr-mdx-inst-hq5',
        'uvr-mdx-voc-ft',
        'bs-roformer-resurrection',
        'melband-roformer-vocals',
        'bs-roformer-1297'
      ],
      balanced: [
        'bs-roformer-resurrection',
        'melband-roformer-vocals',
        'uvr-mdx-voc-ft',
        'uvr-mdx-inst-hq5',
        'bs-roformer-1297'
      ],
      high: [
        'bs-roformer-1297',
        'melband-roformer-vocals',
        'bs-roformer-resurrection',
        'scnet-large-4stem'
      ],
      studio: [
        'scnet-large-4stem',
        'htdemucs-v4-hoststft',
        'bs-roformer-1297',
        'melband-roformer-vocals'
      ]
    };
    const candidates = modePrefs[mode] || modePrefs.live;
    for (const id of candidates) {
      const hit = installedReady(id);
      if (hit) return hit;
    }
    // Starter fallback only when zero SOTA models are installed
    return installedReady(cfg.selectedStemModelId) || installedReady('retune-stems-tcn-live-v1');
  }

  applyConfig(nextCfg) {
    const run = this._configMutex.then(() => this._applyConfigLocked(nextCfg));
    this._configMutex = run.catch(() => {});
    return run;
  }

  async _applyConfigLocked(nextCfg) {
    const wasRecovering = this.state === 'recovering';
    this.config = normalizeResonanceConfig(nextCfg);
    if (!this.config.enabled) {
      await this.shutdown();
      return this.getDiagnostics();
    }
    const targetCapMb = this._cudaMemLimitMbForBudget(this.config.resourceBudget);
    if (this._activeCudaLimitMb !== null && this._activeCudaLimitMb !== targetCapMb && this.child && !this.child.killed) {
      // Restart worker cleanly when CUDA memory budget tier changes so ORT arena cap takes effect.
      this.shutdownSync();
    }
    this._activeCudaLimitMb = targetCapMb;
    this._loadingModel = true;
    try {
      await this.ensureStarted();

      const modelEntry = this._resolveModelForConfig(this.config);
      if (!modelEntry || !modelEntry.installed || !modelEntry.installedPath) {
        this.state = 'degraded-bypass';
        this.fallbackReason = `No compatible neural separation model installed for mode '${this.config.processingMode}'. Open Models & Diag to import models.`;
        throw new Error(this.fallbackReason);
      }

      const isStarterFallback = STARTER_MODEL_IDS.has(modelEntry.id) && this.config.processingMode !== 'custom';
      const targetLatencyMode = ['live', 'balanced', 'high', 'studio'].includes(this.config.processingMode)
        ? this.config.processingMode
        : 'balanced';
      if (this.activeModelId !== modelEntry.id || this.activeLatencyMode !== targetLatencyMode) {
        let requestedBackend = this.config.processingMode === 'custom'
          ? (this.config.customQualityConfig?.preferredBackend || this.activeBackendPref)
          : this.activeBackendPref;
        this.metrics.requestedBackend = requestedBackend;
        if (
          requestedBackend === 'directml' &&
          Array.isArray(modelEntry.backendCompatibility) &&
          !modelEntry.backendCompatibility.includes('onnxruntime-directml')
        ) {
          requestedBackend = 'cuda';
        }

        let loadRes = await this._send({
          cmd: 'load_model',
          modelPath: modelEntry.installedPath,
          expectedSha256: modelEntry.sha256 || null,
          backend: requestedBackend !== 'auto' ? requestedBackend : undefined,
          latencyMode: targetLatencyMode
        }, 45000).catch((err) => ({ ok: false, error: err?.message || 'Worker load timeout' }));

        let loadFallbackReason = '';
        // Safe GPU OOM / timeout fallback to CPU FP32 instead of audio dropout
        if (!loadRes?.ok && requestedBackend !== 'cpu' && this._canWriteToWorker(this.child)) {
          const gpuErr = loadRes?.error || 'GPU load failed';
          loadRes = await this._send({
            cmd: 'load_model',
            modelPath: modelEntry.installedPath,
            expectedSha256: modelEntry.sha256 || null,
            backend: 'cpu',
            latencyMode: targetLatencyMode
          }, 45000).catch((err) => ({ ok: false, error: err?.message || 'CPU fallback failed' }));
          if (loadRes?.ok) {
            loadFallbackReason = `GPU EP unavailable or OOM (${gpuErr}); safely running on CPU fallback.`;
          }
        }

        if (!loadRes || !loadRes.ok) {
          this._recordFailure(loadRes?.error || 'Model load failed.');
          throw new Error(this.fallbackReason);
        }
        this.activeModelId = modelEntry.id;
        this.activeLatencyMode = loadRes.latencyMode || targetLatencyMode;
        if (loadRes.binaryTransport) {
          this._binaryTransportSupported = true;
          this.metrics.binaryTransport = true;
        }
        const effBe = loadRes.backend || this.metrics.backend;
        this.metrics.backend = effBe;
        this.metrics.effectiveBackend = effBe;
        this.metrics.modelId = modelEntry.id;
        this.metrics.modelName = modelEntry.name || modelEntry.id;
        this.metrics.modelVersion = modelEntry.version;
        this.metrics.architecture = modelEntry.architecture;
        this.metrics.supportedStems = Array.isArray(loadRes.supportedStems) && loadRes.supportedStems.length > 0
          ? loadRes.supportedStems
          : (Array.isArray(modelEntry.stems) ? modelEntry.stems : ['vocals', 'other']);
        this.metrics.codeLicense = modelEntry.codeLicense;
        this.metrics.weightLicense = modelEntry.weightLicense;
        this.metrics.algorithmicLatencyMs = loadRes.algorithmicLatencyMs ?? modelEntry.algorithmicLatencyMs ?? 10.67;
        this.metrics.modelContextMs = loadRes.modelContextMs ?? null;
        this.metrics.lookaheadMs = loadRes.lookaheadMs ?? null;
        this.metrics.activeStemCount = this.metrics.supportedStems.length;
        if (loadFallbackReason) {
          this.fallbackReason = loadFallbackReason;
        } else if (isStarterFallback) {
          this.fallbackReason = `No SOTA neural model installed for mode '${this.config.processingMode}'; using lightweight CPU starter model. Install/import models in Models & Diag.`;
        } else {
          this.fallbackReason = '';
        }
      }

      await this._send({ cmd: 'set_params', params: toRustWorkerParams(this.config) });
      this.state = 'active';
      this.consecutiveFails = 0;
      if (wasRecovering) {
        this.metrics.workerRestarts += 1;
      }
      return this.getDiagnostics();
    } finally {
      this._loadingModel = false;
    }
  }

  async processPcmBlock({ left, right, sampleRate = 48000, abBypass = false, startSampleIdx = null, mediaTimeMs = null, currentTimeMs = null, epoch = null, streamId = null }) {
    this.metrics.receivedBlocks += 1;
    // Fast bounded input signal measurement (stride 4 keeps CPU overhead negligible)
    if (left && left.length > 0) {
      let sq = 0;
      let peak = 0;
      let cnt = 0;
      for (let i = 0; i < left.length; i += 4) {
        const s = Number(left[i]) || 0;
        const a = s < 0 ? -s : s;
        if (a > peak) peak = a;
        sq += s * s;
        cnt += 1;
      }
      const meanSq = sq / Math.max(1, cnt);
      this.metrics.lastSignalRmsDb = meanSq <= 1e-12 ? -120 : Number((10 * Math.log10(meanSq)).toFixed(2));
      this.metrics.lastSignalPeak = Number(peak.toFixed(4));
    }

    if (!this.config.enabled || this._loadingModel || this.state !== 'active' || !this._canWriteToWorker(this.child)) {
      this.metrics.bypassedDrops += 1;
      return {
        ok: true,
        bypassed: true,
        initializing: Boolean(this._loadingModel || this.state === 'starting' || this.state === 'recovering'),
        recovering: this.state === 'recovering',
        processed: false,
        serverEpoch: this.streamEpoch,
        left,
        right,
        startSampleIdx
      };
    }

    if (this.child.stdin.writableNeedDrain || (this.child.stdin.writableLength || 0) > MAX_STDIN_BUFFER_BYTES) {
      this.metrics.backpressureDrops += 1;
      return {
        ok: true,
        bypassed: true,
        backpressure: true,
        processed: false,
        serverEpoch: this.streamEpoch,
        left,
        right,
        startSampleIdx
      };
    }

    // Adopt new streamId (e.g. tab reload or switched active tab) and keep epochs synchronized
    if (streamId && streamId !== this.activeStreamId) {
      this.activeStreamId = streamId;
      this.streamEpoch = typeof epoch === 'number' && Number.isFinite(epoch) ? epoch : 0;
      if (this._canWriteToWorker(this.child)) {
        try { await this._send({ cmd: 'reset_buffers' }, 1500); } catch {}
      }
    } else if (typeof epoch === 'number' && Number.isFinite(epoch)) {
      if (epoch < this.streamEpoch) {
        this.metrics.staleDrops += 1;
        return { ok: true, bypassed: true, stale: true, processed: false, serverEpoch: this.streamEpoch, left, right, startSampleIdx };
      }
      if (epoch > this.streamEpoch) {
        // Client advanced epoch (e.g. model/config switch) ahead of reset IPC — sync cleanly instead of deadlocking
        this.streamEpoch = epoch;
        if (this._canWriteToWorker(this.child)) {
          try { await this._send({ cmd: 'reset_buffers' }, 1500); } catch {}
        }
      }
    }

    const expectedEpoch = this.streamEpoch;
    const isBypass = Boolean(abBypass || this.config.abBypass || this.config.mixMode === 'original');
    const effMediaMs = typeof mediaTimeMs === 'number' && Number.isFinite(mediaTimeMs)
      ? mediaTimeMs
      : (typeof currentTimeMs === 'number' && Number.isFinite(currentTimeMs) ? currentTimeMs : null);
    const startMs = Date.now();
    try {
      const seqNow = ++this.seq;
      const res = this._binaryTransportSupported
        ? await this._sendBinaryProcessPcm({
            seq: seqNow,
            abBypass: isBypass,
            startSampleIdx: typeof startSampleIdx === 'number' ? startSampleIdx : null,
            mediaTimeMs: effMediaMs,
            sampleRate,
            left,
            right: right || left
          })
        : await this._send({
            cmd: 'process_pcm',
            seq: seqNow,
            startSampleIdx: typeof startSampleIdx === 'number' ? startSampleIdx : undefined,
            mediaTimeMs: effMediaMs != null ? effMediaMs : undefined,
            sampleRate,
            abBypass: isBypass,
            returnB64: true,
            pcmB64L: encodeF32B64(left),
            pcmB64R: encodeF32B64(right || left)
          });
      if (expectedEpoch !== this.streamEpoch) {
        this.metrics.staleDrops += 1;
        return { ok: true, bypassed: true, stale: true, processed: false, serverEpoch: this.streamEpoch, left, right, startSampleIdx };
      }
      if (!res.ok) {
        this.metrics.lastError = res.error || 'worker-error';
        this._recordFailure(res.error);
        return { ok: false, bypassed: true, processed: false, serverEpoch: this.streamEpoch, error: res.error, left, right, startSampleIdx };
      }
      this.consecutiveFails = 0;
      this.metrics.lastError = null;
      const nowMs = Date.now();
      this.metrics.processedBlocks += 1;
      this.metrics.lastProcessedAtMs = nowMs;
      if (res.backend) {
        this.metrics.backend = res.backend;
        this.metrics.effectiveBackend = res.backend;
      }
      const infMs = Number(res.inferenceMs) || 0;
      const rtfVal = Number(res.rtf);
      const hasRealInf = res.inferenceRan !== false && Number.isFinite(rtfVal) && rtfVal > 0;
      if (hasRealInf || this.metrics.avgInferenceMs == null) {
        this.metrics.lastInferenceMs = infMs;
        if (hasRealInf) {
          this.metrics.inferenceRuns += 1;
          const arr = this.metrics.recentInferenceMs;
          arr.push(infMs);
          if (arr.length > 40) arr.shift();
          const sorted = [...arr].sort((a, b) => a - b);
          this.metrics.avgInferenceMs = Number((arr.reduce((s, x) => s + x, 0) / arr.length).toFixed(3));
          this.metrics.p95InferenceMs = Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || infMs).toFixed(3));
          this.metrics.rtf = Number(rtfVal.toFixed(4));
        }
      }
      this.metrics.sampleRate = sampleRate;
      const roundTripMs = nowMs - startMs;
      const algo = Number(res.algorithmicLatencyMs || this.metrics.algorithmicLatencyMs || 8.0);
      const algoSamples = Math.round((algo / 1000) * Math.max(8000, sampleRate));
      const headroomSamples = algoSamples <= 12000
        ? 7168
        : algoSamples <= 24000
          ? 10240
          : algoSamples <= 64000
            ? 12288
            : 24576;
      const workletHeadroomMs = (headroomSamples / Math.max(8000, sampleRate)) * 1000;
      this.metrics.algorithmicLatencyMs = algo;
      this.metrics.workletHeadroomMs = Number(workletHeadroomMs.toFixed(2));
      this.metrics.transportQueueMs = Number(Math.max(0, roundTripMs - infMs).toFixed(2));
      this.metrics.endToEndLatencyMs = Number((algo + workletHeadroomMs).toFixed(2));
      if (res.modelContextMs != null) this.metrics.modelContextMs = res.modelContextMs;
      if (res.lookaheadMs != null) this.metrics.lookaheadMs = res.lookaheadMs;
      if (res.maxOutputStep != null) this.metrics.maxOutputStep = res.maxOutputStep;
      if (res.gapResyncs != null) this.metrics.gapResyncs = res.gapResyncs;
      if (res.nonFiniteClamped != null) this.metrics.nonFiniteClamped = res.nonFiniteClamped;
      if (Array.isArray(res.stemMeters) && res.stemMeters.length > 0) {
        this.metrics.stemMeters = res.stemMeters;
      }
      if (res.outputRmsDb != null) this.metrics.outputRmsDb = res.outputRmsDb;
      if (res.outputPeakDb != null) this.metrics.outputPeakDb = res.outputPeakDb;
      if (res.spatialTelemetry !== undefined) {
        this.metrics.spatialTelemetry = res.spatialTelemetry || null;
      }
      const outL = res.pcmB64L ? decodeB64F32(res.pcmB64L) : (res.left instanceof Float32Array ? res.left : (res.left ? Float32Array.from(res.left) : left));
      const outR = res.pcmB64R ? decodeB64F32(res.pcmB64R) : (res.right instanceof Float32Array ? res.right : (res.right ? Float32Array.from(res.right) : right));
      return {
        ok: true,
        bypassed: isBypass,
        processed: !isBypass,
        resynced: Boolean(res.resynced),
        serverEpoch: this.streamEpoch,
        left: outL,
        right: outR,
        startSampleIdx: typeof res.startSampleIdx === 'number' ? res.startSampleIdx : startSampleIdx,
        algorithmicLatencyMs: algo,
        algorithmicLatencySamples: res.algorithmicLatencySamples ?? null,
        stemMeters: res.stemMeters,
        spatialTelemetry: res.spatialTelemetry || null,
        inferenceMs: infMs,
        rtf: this.metrics.rtf,
        backend: this.metrics.effectiveBackend
      };
    } catch (err) {
      if (err?.code === 'RETUNE_BACKPRESSURE') {
        return { ok: true, bypassed: true, backpressure: true, processed: false, serverEpoch: this.streamEpoch, left, right, startSampleIdx };
      }
      this.metrics.lastError = err.message;
      return { ok: false, bypassed: true, processed: false, serverEpoch: this.streamEpoch, error: err.message, left, right, startSampleIdx };
    }
  }

  async resetBuffers(nextEpoch = null, streamId = null) {
    if (nextEpoch && typeof nextEpoch === 'object') {
      if (nextEpoch.streamId) this.activeStreamId = nextEpoch.streamId;
      this.streamEpoch = Number.isFinite(Number(nextEpoch.epoch))
        ? Number(nextEpoch.epoch)
        : this.streamEpoch + 1;
    } else {
      if (streamId) this.activeStreamId = streamId;
      this.streamEpoch = typeof nextEpoch === 'number' && Number.isFinite(nextEpoch)
        ? nextEpoch
        : this.streamEpoch + 1;
    }
    if (this._canWriteToWorker(this.child)) {
      try { await this._send({ cmd: 'reset_buffers' }, 1500); } catch {}
    }
    return this.streamEpoch;
  }

  async getIsolatedVocalWindow({ startMs = null, endMs = null } = {}) {
    if (this.state !== 'active' || this._loadingModel || !this._canWriteToWorker(this.child)) {
      return null;
    }
    try {
      const cmd = { cmd: 'get_vocal_window' };
      if (typeof startMs === 'number' && Number.isFinite(startMs) && startMs >= 0) cmd.startMs = Math.round(startMs);
      if (typeof endMs === 'number' && Number.isFinite(endMs) && endMs >= 0) cmd.endMs = Math.round(endMs);
      const res = await this._send(cmd, 2500);
      if (!res?.ok || !res.pcmB64Mono) return null;
      const mono = decodeB64F32(res.pcmB64Mono);
      if (!mono || mono.length < 1600) return null;
      return {
        ok: true,
        sampleRate: 16000,
        startMs: Number(res.startMs) || 0,
        endMs: Number(res.endMs) || 0,
        durationMs: Number(res.durationMs) || Math.round((mono.length / 16000) * 1000),
        rmsDb: Number(res.rmsDb ?? -120),
        peak: Number(res.peak ?? 0),
        mono
      };
    } catch {
      return null;
    }
  }

  _resolveAlignerPath(explicitPath = '') {
    if (explicitPath && fs.existsSync(explicitPath)) return explicitPath;
    const m = this.modelManager?.getModelById?.('wav2vec2-base-960h');
    if (m?.installed && m?.installedPath) return m.installedPath;
    return null;
  }

  _spawnWorkerProcess() {
    const bin = findNeuralBinary(this.repoRoot);
    if (!bin) throw new Error('retune-neural native worker binary not built.');
    const gen = ++this.workerGen;
    this._workerStderrTail = '';
    const child = spawn(bin, ['worker'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: this._buildWorkerEnv(this.activeBackendPref)
    });
    this.child = child;
    this.lineBuf = '';
    this._stdoutBuf = Buffer.alloc(0);
    this._binaryTransportSupported = false;
    this._attachWorkerStreams(child, 'neural', gen);
    child.stdout.on('data', (chunk) => {
      if (this.child !== child || this.workerGen !== gen) return;
      const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      this._stdoutBuf = this._stdoutBuf.length > 0 ? Buffer.concat([this._stdoutBuf, incoming]) : incoming;
      this._drainStdoutBuf();
    });
    child.on('error', (err) => {
      this._handleWorkerDeath(child, 'neural', gen, new Error(`Failed to spawn retune-neural worker: ${err.message}`));
    });
    child.on('exit', (code, signal) => {
      this._handleWorkerDeath(child, 'neural', gen, new Error(`retune-neural worker exited (${code})`), { code, signal });
    });
    return { child, gen };
  }

  async _ensureAlignerStarted() {
    if (this._canWriteToWorker(this.child)) return true;
    if (this._alignerStartPromise) return this._alignerStartPromise;
    this._alignerStartPromise = (async () => {
      this._spawnWorkerProcess();
      // Leave `this.state` disabled when stems are off so audio stays bypassed while aligner runs.
      return true;
    })();
    try {
      return await this._alignerStartPromise;
    } finally {
      this._alignerStartPromise = null;
    }
  }

  async _waitForAudioHeadroom(maxWaitMs = 1500) {
    if (this.state !== 'active' || !this.config?.enabled) return;
    const now = Date.now();
    const isContended = () => (this.metrics.rtf || 0) > 0.72 || this.pending.length >= 6 || now < this._contentionCooldownUntil;
    if (!isContended()) return;
    this.deferredAnalysisCount += 1;
    // Hysteresis cooldown prevents oscillating back-to-back align calls during GPU spikes.
    if ((this.metrics.rtf || 0) > 0.85) {
      this._contentionCooldownUntil = Date.now() + 2000;
    }
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline && ((this.metrics.rtf || 0) > 0.72 || this.pending.length >= 6)) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  _resolveAlignerBackend(explicitBackend = 'auto') {
    const envBe = process.env.RETUNE_ALIGNER_BACKEND;
    if (envBe && ['cpu', 'cuda', 'auto'].includes(envBe.toLowerCase())) return envBe.toLowerCase();
    if (explicitBackend && explicitBackend !== 'auto') return explicitBackend;
    return this.config?.resourceBudget === 'gaming' ? 'cpu' : 'auto';
  }

  _sendAligner(cmdObj, timeoutMs = 30000) {
    const proc = this.child;
    const gen = this.workerGen;
    if (!this._canWriteToWorker(proc)) {
      return Promise.reject(new Error('Unified neural worker not running.'));
    }
    if (this.alignerPending.length >= 4) {
      return Promise.reject(new Error('Aligner queue full; retry shortly.'));
    }
    return new Promise((resolve, reject) => {
      let entry = null;
      const timer = setTimeout(() => {
        const idx = this.alignerPending.indexOf(entry);
        if (idx >= 0) this.alignerPending.splice(idx, 1);
        reject(new Error('Aligner worker deadline exceeded.'));
      }, timeoutMs);
      entry = { resolve, reject, timer, gen };
      this.alignerPending.push(entry);
      try {
        proc.stdin.write(`${JSON.stringify(cmdObj)}\n`, 'utf8', (writeErr) => {
          if (!writeErr) return;
          proc._retuneClosed = true;
          this.metrics.writeErrors += 1;
          const idx = this.alignerPending.indexOf(entry);
          if (idx >= 0) {
            this.alignerPending.splice(idx, 1);
            clearTimeout(timer);
            reject(writeErr);
          }
          this._handleWorkerDeath(proc, 'neural', gen, writeErr);
        });
      } catch (err) {
        proc._retuneClosed = true;
        this.metrics.writeErrors += 1;
        clearTimeout(timer);
        const idx = this.alignerPending.indexOf(entry);
        if (idx >= 0) this.alignerPending.splice(idx, 1);
        reject(err);
        this._handleWorkerDeath(proc, 'neural', gen, err);
      }
    });
  }

  async alignPcm({ mono, sampleRate = 48000, lines = [], modelPath = '', backend = 'auto' } = {}) {
    const resolved = this._resolveAlignerPath(modelPath);
    if (!resolved) throw new Error('CTC aligner model (wav2vec2-base-960h.onnx) is not installed.');
    await this._waitForAudioHeadroom(1500);
    const effBe = this._resolveAlignerBackend(backend);
    const isTransientDeath = (err) => {
      const code = err?.code || '';
      const msg = String(err?.message || '');
      return code === 'EPIPE' || code === 'ERR_STREAM_DESTROYED' || /exited|not running|EPIPE|destroyed/i.test(msg);
    };
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await this._ensureAlignerStarted();
        if (this.activeAlignerPath !== `${resolved}|${effBe}`) {
          const lres = await this._sendAligner({
            cmd: 'load_aligner',
            modelPath: resolved,
            backend: effBe && effBe !== 'auto' ? effBe : undefined
          }, 30000);
          if (!lres?.ok) throw new Error(lres?.error || 'Failed loading CTC aligner.');
          this.activeAlignerPath = `${resolved}|${effBe}`;
        }
        const res = await this._sendAligner({
          cmd: 'align_pcm',
          seq: ++this.seq,
          sampleRate,
          pcmB64Mono: encodeF32B64(mono),
          lines
        }, 30000);
        if (!res?.ok || !res.alignment) {
          throw new Error(res?.error || 'CTC alignment failed.');
        }
        this._scheduleAlignerIdleUnload();
        return res.alignment;
      } catch (err) {
        lastErr = err;
        if (attempt === 0 && isTransientDeath(err)) {
          this.metrics.alignerRestarts += 1;
          this.activeAlignerPath = null;
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error('CTC alignment failed.');
  }

  _resolveTranscriberDir(modelDir = '') {
    const hasWhisperPair = (d) => Boolean(
      d && (
        fs.existsSync(path.join(d, 'whisper-small-encoder.onnx')) ||
        fs.existsSync(path.join(d, 'whisper-base-encoder.onnx')) ||
        fs.existsSync(path.join(d, 'encoder.onnx'))
      )
    );
    if (hasWhisperPair(modelDir)) return modelDir;
    const m = this.modelManager?.getModelById?.('whisper-base-onnx');
    if (m?.installed && m?.installedPath) return m.installedPath;
    const fallback = path.join(this.modelManager?.userDir || '', 'whisper-base-onnx');
    if (hasWhisperPair(fallback)) return fallback;
    return null;
  }

  async alignPlainLines({ mono, sampleRate = 16000, plainLines = [], modelPath = '', backend = 'auto' } = {}) {
    const resolved = this._resolveAlignerPath(modelPath);
    if (!resolved) throw new Error('CTC aligner model (wav2vec2-base-960h.onnx) is not installed.');
    await this._waitForAudioHeadroom(1500);
    const effBe = this._resolveAlignerBackend(backend);
    await this._ensureAlignerStarted();
    if (this.activeAlignerPath !== `${resolved}|${effBe}`) {
      const lres = await this._sendAligner({
        cmd: 'load_aligner',
        modelPath: resolved,
        backend: effBe && effBe !== 'auto' ? effBe : undefined
      }, 30000);
      if (!lres?.ok) throw new Error(lres?.error || 'Failed loading CTC aligner.');
      this.activeAlignerPath = `${resolved}|${effBe}`;
    }
    const res = await this._sendAligner({
      cmd: 'align_plain_lines',
      seq: ++this.seq,
      sampleRate,
      pcmB64Mono: encodeF32B64(mono),
      lines: plainLines
    }, 60000);
    if (!res?.ok || !res.alignment) {
      throw new Error(res?.error || 'Plain-line alignment failed.');
    }
    this._scheduleAlignerIdleUnload();
    return res.alignment;
  }

  async transcribePcm({ mono, sampleRate = 16000, language = 'auto', modelDir = '', backend = 'auto' } = {}) {
    const dir = this._resolveTranscriberDir(modelDir);
    if (!dir) throw new Error('Whisper transcriber model (whisper-base-onnx) is not installed.');
    await this._waitForAudioHeadroom(1500);
    const effBe = this._resolveAlignerBackend(backend);
    await this._ensureAlignerStarted();
    if (this.activeTranscriberDir !== `${dir}|${effBe}`) {
      const lres = await this._sendAligner({
        cmd: 'load_transcriber',
        modelDir: dir,
        backend: effBe && effBe !== 'auto' ? effBe : undefined
      }, 45000);
      if (!lres?.ok) throw new Error(lres?.error || 'Failed loading Whisper transcriber.');
      this.activeTranscriberDir = `${dir}|${effBe}`;
    }
    const res = await this._sendAligner({
      cmd: 'transcribe_pcm',
      seq: ++this.seq,
      sampleRate,
      pcmB64Mono: encodeF32B64(mono),
      language: language && language !== 'auto' ? language : undefined
    }, 120000);
    if (!res?.ok || !res.transcription) {
      throw new Error(res?.error || 'Whisper transcription failed.');
    }
    this._scheduleTranscriberIdleUnload();
    return res.transcription;
  }

  async transcribeWav({ wavPath, language = 'auto', modelDir = '', backend = 'auto' } = {}) {
    const dir = this._resolveTranscriberDir(modelDir);
    if (!dir) throw new Error('Whisper transcriber model (whisper-base-onnx) is not installed.');
    await this._waitForAudioHeadroom(1500);
    const effBe = this._resolveAlignerBackend(backend);
    await this._ensureAlignerStarted();
    if (this.activeTranscriberDir !== `${dir}|${effBe}`) {
      const lres = await this._sendAligner({
        cmd: 'load_transcriber',
        modelDir: dir,
        backend: effBe && effBe !== 'auto' ? effBe : undefined
      }, 45000);
      if (!lres?.ok) throw new Error(lres?.error || 'Failed loading Whisper transcriber.');
      this.activeTranscriberDir = `${dir}|${effBe}`;
    }
    const res = await this._sendAligner({
      cmd: 'transcribe_wav',
      seq: ++this.seq,
      wavPath,
      language: language && language !== 'auto' ? language : undefined
    }, 120000);
    if (!res?.ok || !res.transcription) {
      throw new Error(res?.error || 'Whisper WAV transcription failed.');
    }
    this._scheduleTranscriberIdleUnload();
    return res.transcription;
  }

  async alignWavFile({ wavPath, lines = [], modelPath = '', backend = 'auto' } = {}) {
    const bin = findNeuralBinary(this.repoRoot);
    if (!bin) throw new Error('retune-neural binary not found.');
    const resolved = this._resolveAlignerPath(modelPath);
    if (!resolved) throw new Error('CTC aligner model (wav2vec2-base-960h.onnx) is not installed.');
    const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'retune-align-'));
    const lyrPath = path.join(tmpDir, 'lines.json');
    fs.writeFileSync(lyrPath, JSON.stringify(lines), 'utf8');
    try {
      const args = ['align-lyrics', '--model', resolved, '--wav', wavPath, '--lyrics', lyrPath];
      if (backend && backend !== 'auto') args.push('--backend', String(backend));
      const { stdout } = await execFileAsync(bin, args, {
        encoding: 'utf8',
        timeout: 60000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
        env: this._buildWorkerEnv(backend)
      });
      return JSON.parse(stdout.trim());
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }

  async separateFile({ wavPath, outDir, modelPath = '', backend = 'auto' } = {}) {
    const bin = findNeuralBinary(this.repoRoot);
    if (!bin) throw new Error('retune-neural binary not found.');
    const resolved = modelPath && fs.existsSync(modelPath)
      ? modelPath
      : (this.modelManager?.getModelById?.('uvr-mdx-inst-hq5')?.installedPath || this.modelManager?.getModelById?.('retune-stems-tfnet-studio-v1')?.installedPath);
    if (!resolved) throw new Error('No separation model installed.');
    const args = ['separate-file', '--model', resolved, '--wav', wavPath, '--out-dir', outDir];
    if (backend && backend !== 'auto') args.push('--backend', String(backend));
    const { stdout } = await execFileAsync(bin, args, {
      encoding: 'utf8',
      timeout: 90000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      env: this._buildWorkerEnv(backend)
    });
    return JSON.parse(stdout.trim());
  }

  async safeBypass(reason = 'User triggered safe bypass') {
    this.config.abBypass = true;
    this.config.mixMode = 'original';
    this.fallbackReason = reason;
    if (this.child && !this.child.killed) {
      try { await this._send({ cmd: 'set_params', params: toRustWorkerParams(this.config) }); } catch {}
    }
    return this.getDiagnostics();
  }

  async recoverFromCircuitBreaker() {
    this.consecutiveFails = 0;
    this.fallbackReason = '';
    if (this.state === 'degraded-bypass') {
      this.state = 'disabled';
    }
    return this.applyConfig(this.config);
  }

  async shutdown(nextState = 'disabled') {
    this._clearIdleTimers();
    if (this._recoverTimer) {
      clearTimeout(this._recoverTimer);
      this._recoverTimer = null;
    }
    this.workerGen += 1;
    this.alignerGen += 1;
    const ch = this.child;
    this.child = null;
    const ach = this.alignerChild;
    this.alignerChild = null;
    this.activeModelId = null;
    this.activeAlignerPath = null;
    this.activeTranscriberDir = null;
    this._loadingModel = false;
    for (const proc of [ch, ach]) {
      if (proc && !proc.killed) {
        if (this._canWriteToWorker(proc)) {
          proc._retuneClosed = true;
          try {
            proc.stdin.write(`${JSON.stringify({ cmd: 'shutdown' })}\n`, 'utf8', () => {});
            proc.stdin.end();
          } catch {}
        } else {
          proc._retuneClosed = true;
          try { proc.stdin?.destroy?.(); } catch {}
        }
        setTimeout(() => {
          try { if (!proc.killed) proc.kill(); } catch {}
        }, 250).unref?.();
      }
    }
    this._rejectPendingList(this.pending, new Error('Worker shut down cleanly.'), true);
    this._rejectPendingList(this.alignerPending, new Error('Aligner worker shut down cleanly.'), false);
    this.state = nextState;
    this.metrics.activeStemCount = 0;
    this.metrics.activeInference = false;
    this.metrics.stemMeters = [
      { name: 'vocals', rmsDb: -120, peakDb: -120 },
      { name: 'drums', rmsDb: -120, peakDb: -120 },
      { name: 'bass', rmsDb: -120, peakDb: -120 },
      { name: 'other', rmsDb: -120, peakDb: -120 }
    ];
    return true;
  }

  shutdownSync() {
    this._clearIdleTimers();
    if (this._recoverTimer) {
      clearTimeout(this._recoverTimer);
      this._recoverTimer = null;
    }
    this.workerGen += 1;
    this.alignerGen += 1;
    const ch = this.child;
    this.child = null;
    const ach = this.alignerChild;
    this.alignerChild = null;
    this.activeModelId = null;
    this.activeAlignerPath = null;
    this.activeTranscriberDir = null;
    this._loadingModel = false;
    for (const proc of [ch, ach]) {
      if (proc && !proc.killed) {
        proc._retuneClosed = true;
        // Never write to stdin right before SIGKILL — causes async EPIPE on Windows pipes
        try { proc.stdin?.destroy?.(); } catch {}
        try { proc.kill('SIGKILL'); } catch { try { proc.kill(); } catch {} }
      }
    }
    this._rejectPendingList(this.pending, new Error('Worker terminated on app quit.'), true);
    this._rejectPendingList(this.alignerPending, new Error('Aligner worker terminated on app quit.'), false);
    this.state = 'disabled';
    this.metrics.activeInference = false;
  }

  setProtectedMedia(flag) {
    this.metrics.protectedMedia = Boolean(flag);
    if (this.metrics.protectedMedia) {
      this.fallbackReason = 'Protected DRM media blocks authorized PCM capture; playback preserved without neural separation.';
    }
  }

  getDiagnostics() {
    const models = this.modelManager?.listModels?.() || [];
    const exposedModes = getExposedQualityModes(this.lastHardware || {}, models);
    const activeInference = Boolean(
      this.state === 'active' &&
      this.metrics.lastProcessedAtMs > 0 &&
      Date.now() - this.metrics.lastProcessedAtMs < 3000
    );
    return {
      workerState: this.state,
      recovering: this.state === 'recovering',
      loadingModel: this._loadingModel,
      activeLatencyMode: this.activeLatencyMode,
      resourceBudget: this.config?.resourceBudget || 'balanced',
      modelOverrideActive: this.modelOverrideActive,
      workerPid: this.child && !this.child.killed ? this.child.pid : null,
      alignerWorkerPid: this.child && !this.child.killed && (this.activeAlignerPath || this.activeTranscriberDir) ? this.child.pid : null,
      unifiedWorker: true,
      deferredAnalysisCount: this.deferredAnalysisCount,
      effectivePolicy: {
        budget: this.config?.resourceBudget || 'balanced',
        cudaMemLimitMb: this._cudaMemLimitMbForBudget(this.config?.resourceBudget),
        alignerBackend: this._resolveAlignerBackend('auto'),
        alignerIdleUnloadMs: (this.config?.resourceBudget === 'gaming' ? 10000 : this.config?.resourceBudget === 'full' ? 60000 : 30000),
        visualFpsCap: (this.config?.resourceBudget === 'gaming' ? 24 : this.config?.resourceBudget === 'full' ? 60 : 45),
        priorityOrder: ['audio-output', 'cached-lyric-render', 'ui-input', 'live-stems', 'acoustic-aligner', 'asr-contrib', 'decorative-effects']
      },
      fallbackReason: this.fallbackReason || null,
      streamEpoch: this.streamEpoch,
      activeStreamId: this.activeStreamId,
      latencyBreakdown: {
        modelContextMs: this.metrics.modelContextMs,
        lookaheadMs: this.metrics.lookaheadMs,
        inferenceMs: this.metrics.avgInferenceMs,
        transportQueueMs: this.metrics.transportQueueMs,
        workletHeadroomMs: this.metrics.workletHeadroomMs || 0,
        algoLatencyMs: this.metrics.algorithmicLatencyMs,
        endToEndLatencyMs: this.metrics.endToEndLatencyMs
      },
      exposedModes,
      sharedCacheStats: this.sharedCache?.getStats?.() || null,
      ...this.metrics,
      activeInference,
      hardware: this.lastHardware
    };
  }
}

module.exports = {
  ResonanceRuntime,
  encodeRtnpRequest,
  RTNP_MAGIC
};
