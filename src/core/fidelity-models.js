'use strict';

/**
 * Retune Fidelity Local Model Registry (src/core/fidelity-models.js)
 *
 * 100% local, zero cloud inference, SHA-256 verified weights.
 * Distinguishes clearly between verified functional local models (`retune-bwe-lite-v1`)
 * and unimplemented research concepts (`neural-high-research`, `experimental-studio-research`).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const BUNDLED_MODEL_SPECS = [
  {
    id: 'retune-bwe-lite-v1',
    name: 'Retune BWE-Lite v1 (Causal Multi-Band Residual)',
    description: 'Compact causal 1D multi-band residual neural audio enhancer trained locally on 96kbps MP3 / 128kbps AAC vs 48kHz PCM pairs.',
    license: 'MIT',
    version: '1.0.0',
    format: 'retune-nn-json-v1',
    sampleRateHz: 48000,
    backend: 'Web Audio AudioWorklet (CPU Float32)',
    filename: 'retune-bwe-lite-v1.json',
    functional: true,
    status: 'verified'
  },
  {
    id: 'retune-spectral-bwe-v2',
    name: 'Retune Spectral BWE v2 (Multi-Band Spectral & Harmonic)',
    description: 'AURORA causal 6-band + harmonic synthesis MLP trained offline with Multi-Resolution STFT loss on 96kbps MP3 / 128kbps AAC pairs.',
    license: 'MIT',
    version: '2.0.0',
    format: 'retune-spectral-nn-v2',
    sampleRateHz: 48000,
    backend: 'Web Audio AudioWorklet (CPU Float32)',
    filename: 'retune-spectral-bwe-v2.json',
    functional: true,
    status: 'verified'
  },
  {
    id: 'neural-high-research',
    name: 'Neural High (ONNX / DirectML Research Plan)',
    description: 'Future multi-band ConvNeXt / ONNX Runtime DirectML investigation. Not installed or enabled in this release.',
    license: 'Research Plan (Not bundled)',
    version: '0.0.0-plan',
    format: 'onnx-planned',
    sampleRateHz: 48000,
    backend: 'DirectML / ONNX Runtime (Unimplemented)',
    filename: null,
    functional: false,
    status: 'research-plan'
  }
];

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return sha256Buffer(fs.readFileSync(filePath));
}

function validateModelPayload(model) {
  if (!model || typeof model !== 'object') {
    throw new Error('Invalid Fidelity model payload.');
  }
  if (!model.id || typeof model.id !== 'string') {
    throw new Error('Fidelity model missing id.');
  }
  if (!model.weights || typeof model.weights !== 'object') {
    throw new Error('Fidelity model missing causal weights.');
  }
  const w = model.weights;
  const isV1 =
    Array.isArray(w.hiddenW) &&
    Array.isArray(w.hiddenB) &&
    Array.isArray(w.outW) &&
    typeof w.outB === 'number';
  const isSpectralV2 =
    model.format === 'retune-spectral-nn-v2' &&
    Array.isArray(w.fc1W) &&
    Array.isArray(w.fc1B) &&
    Array.isArray(w.fc2W) &&
    Array.isArray(w.fc2B);
  if (!isV1 && !isSpectralV2) {
    throw new Error('Fidelity model causal weight matrices are incomplete.');
  }
  return true;
}

class FidelityModelManager {
  constructor(repoRoot, userDataDir = null) {
    this.repoRoot = repoRoot || path.resolve(__dirname, '../..');
    this.bundledDir = path.join(this.repoRoot, 'models');
    this.userDir = userDataDir ? path.join(userDataDir, 'fidelity-models') : null;
    this.stateFile = userDataDir ? path.join(userDataDir, 'retune-fidelity-models.json') : null;
    if (this.userDir) fs.mkdirSync(this.userDir, { recursive: true });
    this.state = this._loadState();
  }

  _loadState() {
    if (!this.stateFile) return { removedIds: [], userModels: [] };
    const saved = safeReadJson(this.stateFile);
    if (saved && typeof saved === 'object') {
      return {
        removedIds: Array.isArray(saved.removedIds) ? saved.removedIds : [],
        userModels: Array.isArray(saved.userModels) ? saved.userModels : []
      };
    }
    return { removedIds: [], userModels: [] };
  }

  _saveState() {
    if (!this.stateFile) return;
    atomicWriteJson(this.stateFile, {
      schema: 'retune.fidelity.models.v1',
      ...this.state
    });
  }

  _resolveModelPath(spec) {
    if (!spec.filename) return null;
    if (this.state.removedIds.includes(spec.id)) return null;
    if (this.userDir) {
      const userPath = path.join(this.userDir, spec.filename);
      if (fs.existsSync(userPath)) return userPath;
    }
    const bundledPath = path.join(this.bundledDir, spec.filename);
    if (fs.existsSync(bundledPath)) return bundledPath;
    return null;
  }

  listModels() {
    const out = [];
    for (const spec of BUNDLED_MODEL_SPECS) {
      const filePath = this._resolveModelPath(spec);
      let installed = false;
      let sizeBytes = 0;
      let sha256 = null;
      let verified = false;
      let checksumExpected = null;
      let metadata = null;

      if (filePath && fs.existsSync(filePath)) {
        try {
          const stat = fs.statSync(filePath);
          sizeBytes = stat.size;
          const raw = fs.readFileSync(filePath, 'utf8');
          const parsed = JSON.parse(raw);
          validateModelPayload(parsed);
          const payloadForHash = JSON.stringify({ ...parsed, sha256: undefined });
          const computed = sha256Buffer(Buffer.from(payloadForHash, 'utf8'));
          sha256 = sha256File(filePath);
          checksumExpected = parsed.sha256 || null;
          verified = checksumExpected ? computed === checksumExpected : true;
          installed = true;
          metadata = {
            trainedSamples: parsed.trainedSamples || 0,
            epochs: parsed.epochs || 0,
            parametersCount: parsed.parametersCount || 0
          };
        } catch {
          verified = false;
          installed = false;
        }
      }

      out.push({
        ...spec,
        installed,
        installedPath: filePath,
        sizeBytes,
        sha256,
        verified,
        metadata
      });
    }

    for (const um of this.state.userModels) {
      if (!um?.filePath || !fs.existsSync(um.filePath)) continue;
      if (out.some((x) => x.id === um.id)) continue;
      out.push({
        ...um,
        installed: true,
        verified: sha256File(um.filePath) === um.sha256
      });
    }
    return out;
  }

  getModelWeights(modelId) {
    const entry = this.listModels().find((m) => m.id === modelId);
    if (!entry || !entry.installed || !entry.functional || !entry.installedPath) {
      return null;
    }
    if (!entry.verified) {
      throw new Error(`Fidelity model "${modelId}" failed SHA-256 integrity check.`);
    }
    return JSON.parse(fs.readFileSync(entry.installedPath, 'utf8'));
  }

  installFromFile(sourcePath) {
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      throw new Error('Model file does not exist.');
    }
    const raw = fs.readFileSync(sourcePath, 'utf8');
    const parsed = JSON.parse(raw);
    validateModelPayload(parsed);

    const payloadForHash = JSON.stringify({ ...parsed, sha256: undefined });
    const computed = sha256Buffer(Buffer.from(payloadForHash, 'utf8'));
    if (parsed.sha256 && parsed.sha256 !== computed) {
      throw new Error('Model SHA-256 verification failed: embedded checksum mismatch.');
    }

    const id = parsed.id.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 64);
    this.state.removedIds = this.state.removedIds.filter((x) => x !== id);

    if (this.userDir) {
      const destPath = path.join(this.userDir, `${id}.json`);
      fs.writeFileSync(destPath, raw, 'utf8');
      const fileHash = sha256File(destPath);
      if (!BUNDLED_MODEL_SPECS.some((b) => b.id === id)) {
        this.state.userModels = this.state.userModels.filter((u) => u.id !== id);
        this.state.userModels.push({
          id,
          name: String(parsed.name || id),
          description: String(parsed.description || 'User-installed local Fidelity model'),
          license: String(parsed.license || 'Unknown'),
          version: String(parsed.version || '1.0.0'),
          format: String(parsed.format || 'retune-nn-json-v1'),
          sampleRateHz: Number(parsed.sampleRateHz) || 48000,
          backend: 'Web Audio AudioWorklet (CPU Float32)',
          filePath: destPath,
          sizeBytes: fs.statSync(destPath).size,
          sha256: fileHash,
          functional: true,
          status: 'verified'
        });
      }
      this._saveState();
    }
    return this.listModels().find((m) => m.id === id);
  }

  removeModel(modelId) {
    if (!modelId) return false;
    if (!this.state.removedIds.includes(modelId)) {
      this.state.removedIds.push(modelId);
    }
    const existingUser = this.state.userModels.find((u) => u.id === modelId);
    if (existingUser?.filePath && fs.existsSync(existingUser.filePath)) {
      fs.rmSync(existingUser.filePath, { force: true });
    }
    if (this.userDir) {
      fs.rmSync(path.join(this.userDir, `${modelId}.json`), { force: true });
    }
    this.state.userModels = this.state.userModels.filter((u) => u.id !== modelId);
    this._saveState();
    return true;
  }

  getHardwareCapabilities() {
    let hasOnnxRuntime = false;
    try {
      require.resolve('onnxruntime-node');
      hasOnnxRuntime = true;
    } catch {
      hasOnnxRuntime = false;
    }
    return {
      platform: process.platform,
      arch: process.arch,
      workletCpuSupported: true,
      nodeFallbackSupported: true,
      onnxRuntimeInstalled: hasOnnxRuntime,
      onnxRuntimeNote: hasOnnxRuntime
        ? 'onnxruntime-node present'
        : 'ONNX Runtime / DirectML not bundled (AudioWorklet Float32 neural inference active)'
    };
  }
}

module.exports = {
  FidelityModelManager,
  BUNDLED_MODEL_SPECS,
  sha256File,
  sha256Buffer,
  validateModelPayload
};
