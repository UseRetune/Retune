'use strict';

const fs = require('fs');
const path = require('path');

function resolveUnpackedAsarPath(p) {
  return String(p || '').replace(/([\\/])app\.asar(?=[\\/]|$)/i, '$1app.asar.unpacked');
}

function discoverCudaBinDirs() {
  const found = [];
  const seen = new Set();
  const pushIfExists = (dir) => {
    if (!dir) return;
    const norm = path.normalize(dir);
    if (seen.has(norm)) return;
    if (fs.existsSync(norm)) {
      seen.add(norm);
      found.push(norm);
    }
  };

  for (const [k, v] of Object.entries(process.env)) {
    if ((k === 'CUDA_PATH' || k.startsWith('CUDA_PATH_V')) && v && String(v).trim()) {
      const base = String(v).trim();
      pushIfExists(path.join(base, 'bin', 'x64'));
      pushIfExists(path.join(base, 'bin'));
    }
  }

  for (const pfKey of ['ProgramFiles', 'ProgramW6432']) {
    const pf = process.env[pfKey];
    if (!pf) continue;
    const cudaRoot = path.join(pf, 'NVIDIA GPU Computing Toolkit', 'CUDA');
    if (!fs.existsSync(cudaRoot)) continue;
    try {
      const entries = fs.readdirSync(cudaRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const ver of entries) {
        pushIfExists(path.join(cudaRoot, ver, 'bin', 'x64'));
        pushIfExists(path.join(cudaRoot, ver, 'bin'));
      }
    } catch {}
  }
  return found;
}

function findProviderRuntimeDir(provider, repoRoot, userDataDir = null) {
  const cleanProvider = provider === 'directml' ? 'directml' : 'cuda';
  const markerDll = cleanProvider === 'cuda' ? 'onnxruntime_providers_cuda.dll' : 'DirectML.dll';
  const envKey = cleanProvider === 'cuda' ? 'RETUNE_ORT_CUDA_DIR' : 'RETUNE_ORT_DIRECTML_DIR';
  const candidates = [];

  if (process.env[envKey] && String(process.env[envKey]).trim()) {
    candidates.push(String(process.env[envKey]).trim());
  }
  if (process.env.RETUNE_GPU_RUNTIME_DIR && String(process.env.RETUNE_GPU_RUNTIME_DIR).trim()) {
    candidates.push(path.join(String(process.env.RETUNE_GPU_RUNTIME_DIR).trim(), cleanProvider));
  }
  if (userDataDir) {
    candidates.push(path.join(userDataDir, 'resonance-runtime', cleanProvider));
  }
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, 'retune', 'resonance-runtime', cleanProvider));
  }
  if (repoRoot) {
    candidates.push(resolveUnpackedAsarPath(path.join(repoRoot, 'native', 'retune-neural', 'runtime-gpu', cleanProvider)));
    candidates.push(path.join(repoRoot, 'native', 'retune-neural', 'runtime-gpu', cleanProvider));
  }
  candidates.push(path.join(process.cwd(), 'native', 'retune-neural', 'runtime-gpu', cleanProvider));

  const seen = new Set();
  for (const raw of candidates) {
    if (!raw) continue;
    const norm = path.normalize(raw);
    if (seen.has(norm)) continue;
    seen.add(norm);
    if (fs.existsSync(path.join(norm, markerDll))) {
      return norm;
    }
  }
  return '';
}

function findGpuRuntimeRoot(repoRoot, userDataDir = null) {
  const cudaDir = findProviderRuntimeDir('cuda', repoRoot, userDataDir);
  if (cudaDir) return path.dirname(cudaDir);
  const dmlDir = findProviderRuntimeDir('directml', repoRoot, userDataDir);
  if (dmlDir) return path.dirname(dmlDir);
  const candidates = [];
  if (process.env.RETUNE_GPU_RUNTIME_DIR) {
    candidates.push(process.env.RETUNE_GPU_RUNTIME_DIR);
  }
  if (userDataDir) {
    candidates.push(path.join(userDataDir, 'resonance-runtime'));
  }
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, 'retune', 'resonance-runtime'));
  }
  if (repoRoot) {
    candidates.push(resolveUnpackedAsarPath(path.join(repoRoot, 'native', 'retune-neural', 'runtime-gpu')));
    candidates.push(path.join(repoRoot, 'native', 'retune-neural', 'runtime-gpu'));
  }
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return repoRoot ? resolveUnpackedAsarPath(path.join(repoRoot, 'native', 'retune-neural', 'runtime-gpu')) : '';
}

function installLocalCudaRuntimeDir(sourceDir, userDataDir) {
  if (!sourceDir || !fs.existsSync(sourceDir)) {
    throw new Error('Selected CUDA runtime folder does not exist.');
  }
  if (!userDataDir) {
    throw new Error('User data directory unavailable for CUDA runtime installation.');
  }
  const hasProvider = fs.existsSync(path.join(sourceDir, 'onnxruntime_providers_cuda.dll'));
  const hasOrt = fs.existsSync(path.join(sourceDir, 'onnxruntime.dll'));
  if (!hasProvider || !hasOrt) {
    throw new Error('Folder must contain onnxruntime.dll and onnxruntime_providers_cuda.dll.');
  }
  const destDir = path.join(userDataDir, 'resonance-runtime', 'cuda');
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
  let filesCount = 0;
  let hasCudnn = false;
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    const lower = ent.name.toLowerCase();
    if (!lower.endsWith('.dll')) continue;
    if (lower.startsWith('cudnn')) hasCudnn = true;
    fs.copyFileSync(path.join(sourceDir, ent.name), path.join(destDir, ent.name));
    filesCount += 1;
  }
  return { ok: true, destDir, filesCount, hasCudnn };
}

function installLocalDirectMlRuntimeDir(sourceDir, userDataDir) {
  if (!sourceDir || !fs.existsSync(sourceDir)) {
    throw new Error('Selected DirectML runtime folder does not exist.');
  }
  if (!userDataDir) {
    throw new Error('User data directory unavailable for DirectML runtime installation.');
  }
  const hasDml = fs.existsSync(path.join(sourceDir, 'DirectML.dll'));
  const hasOrt = fs.existsSync(path.join(sourceDir, 'onnxruntime.dll'));
  if (!hasDml || !hasOrt) {
    throw new Error('Folder must contain onnxruntime.dll and DirectML.dll.');
  }
  const destDir = path.join(userDataDir, 'resonance-runtime', 'directml');
  fs.mkdirSync(destDir, { recursive: true });
  let filesCount = 0;
  for (const ent of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    if (!ent.isFile() || !ent.name.toLowerCase().endsWith('.dll')) continue;
    fs.copyFileSync(path.join(sourceDir, ent.name), path.join(destDir, ent.name));
    filesCount += 1;
  }
  return { ok: true, destDir, filesCount };
}

function buildNeuralWorkerEnv({ repoRoot, userDataDir = null, preferredBackend = 'auto', baseEnv = process.env } = {}) {
  const env = { ...baseEnv };
  const cleanPref = String(preferredBackend || 'auto').replace(/^onnxruntime-/, '').toLowerCase();
  if (cleanPref && cleanPref !== 'auto') {
    env.RETUNE_ORT_BACKEND = cleanPref;
  }
  const cudaDir = findProviderRuntimeDir('cuda', repoRoot, userDataDir);
  const directmlDir = findProviderRuntimeDir('directml', repoRoot, userDataDir);
  const extraPaths = [];

  if (cudaDir) {
    env.RETUNE_ORT_CUDA_DIR = cudaDir;
  }
  if (directmlDir) {
    env.RETUNE_ORT_DIRECTML_DIR = directmlDir;
  }
  if (cleanPref === 'directml') {
    if (directmlDir) extraPaths.push(directmlDir);
    if (cudaDir) extraPaths.push(cudaDir);
  } else {
    if (cudaDir) extraPaths.push(cudaDir);
    if (directmlDir) extraPaths.push(directmlDir);
  }
  const rtRoot = findGpuRuntimeRoot(repoRoot, userDataDir);
  if (rtRoot && !env.RETUNE_GPU_RUNTIME_DIR) {
    env.RETUNE_GPU_RUNTIME_DIR = rtRoot;
  }
  if (!env.RETUNE_SPATIAL_MODEL_PATH && repoRoot) {
    const spCandidates = [
      resolveUnpackedAsarPath(path.join(repoRoot, 'models', 'resonance', 'retune-spatial-scene-v1.onnx')),
      path.join(repoRoot, 'models', 'resonance', 'retune-spatial-scene-v1.onnx')
    ];
    for (const c of spCandidates) {
      if (fs.existsSync(c)) {
        env.RETUNE_SPATIAL_MODEL_PATH = c;
        break;
      }
    }
  }
  extraPaths.push(...discoverCudaBinDirs());
  if (extraPaths.length > 0) {
    env.PATH = `${extraPaths.join(path.delimiter)}${path.delimiter}${env.PATH || ''}`;
  }
  return env;
}

module.exports = {
  resolveUnpackedAsarPath,
  discoverCudaBinDirs,
  findProviderRuntimeDir,
  findGpuRuntimeRoot,
  installLocalCudaRuntimeDir,
  installLocalDirectMlRuntimeDir,
  buildNeuralWorkerEnv
};
