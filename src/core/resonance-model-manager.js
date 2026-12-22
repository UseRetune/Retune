'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const { resolveUnpackedAsarPath, findProviderRuntimeDir, findGpuRuntimeRoot, buildNeuralWorkerEnv } = require('./cuda-runtime-paths');

const MAX_MODEL_DOWNLOAD_BYTES = 1024 * 1024 * 1024; // 1 GiB safe cap for validated ONNX models

const CURATED_SOTA_CATALOG = [
  {
    id: 'bs-roformer-resurrection',
    filename: 'bs_roformer_resurrection_vocals_hoststft_fp32.onnx',
    name: 'BS-RoFormer Resurrection Vocals (Live Fast)',
    purpose: 'Low-latency RTX CUDA neural vocal isolation and karaoke mute.',
    role: 'vocal-stems',
    qualityTier: 'live-roformer',
    recommendedModes: ['live', 'balanced'],
    version: 'resurrection-fp32',
    architecture: 'Band-Split RoFormer (Host-STFT FP32, ORT CUDA / CPU)',
    stems: ['vocals', 'instrumental'],
    codeLicense: 'MIT (lucidrains / python-audio-separator)',
    weightLicense: 'MIT (Unwa Resurrection Checkpoint)',
    sourceUrl: 'https://huggingface.co/ZFTurbo/BandSplit-Roformer-Resurrection',
    sizeBytes: 205135559,
    storageRequiredBytes: 225000000,
    expectedVramMb: 1200,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-cpu'],
    measuredQuality: { voxSuppressionDb: 11.29, voxSiSdrDb: 11.17, instSiSdrDb: 15.02, rtfCuda: 0.1328, dataset: 'MUSDB18-test-18' },
    knownLimitations: 'Requires CUDA GPU for real-time playback; DirectML disabled due to attention precision corruption.'
  },
  {
    id: 'melband-roformer-vocals',
    filename: 'melband_roformer_hoststft_fp32.onnx',
    name: 'Mel-Band RoFormer Vocals (Balanced / High)',
    purpose: 'Smooth balanced vocal isolation preserving stereo width and percussion transients.',
    role: 'vocal-stems',
    qualityTier: 'balanced-roformer',
    recommendedModes: ['balanced', 'high', 'studio'],
    version: '1.0.0-fp32',
    architecture: 'Mel-Band Rotary Transformer (Host-STFT FP32, ORT CUDA / CPU)',
    stems: ['vocals', 'instrumental'],
    codeLicense: 'MIT (lucidrains / Kim-Mel-Band)',
    weightLicense: 'MIT (KimberleyJensen Checkpoint)',
    sourceUrl: 'https://huggingface.co/KimberleyJSN/melbandroformer',
    sizeBytes: 918796521,
    storageRequiredBytes: 960000000,
    expectedVramMb: 2800,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-cpu'],
    measuredQuality: { voxSuppressionDb: 11.51, voxSiSdrDb: 11.44, instSiSdrDb: 15.26, rtfCuda: 0.1357, dataset: 'MUSDB18-test-18' },
    knownLimitations: '~918 MB FP32 graph; requires CUDA GPU for real-time streaming (DirectML disabled for numerical parity).'
  },
  {
    id: 'bs-roformer-1297',
    filename: 'bs_roformer_1297_hoststft_fp32.onnx',
    name: 'BS-RoFormer 1297 (High / Studio Flagship)',
    purpose: 'High-purity vocal extraction & suppression for complex mixes and Vocal Purity ensembles.',
    role: 'vocal-stems',
    qualityTier: 'studio-roformer',
    recommendedModes: ['high', 'studio'],
    version: 'ep317-sdr12.97-fp32',
    architecture: 'Band-Split Rotary Transformer (Host-STFT FP32, ORT CUDA / CPU)',
    stems: ['vocals', 'instrumental'],
    codeLicense: 'MIT (lucidrains / ZFTurbo)',
    weightLicense: 'MIT (Viperx EP-317 SDR 12.97)',
    sourceUrl: 'https://huggingface.co/ZFTurbo/BS-RoFormer-Viperx-1297',
    sizeBytes: 640007236,
    storageRequiredBytes: 680000000,
    expectedVramMb: 2400,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-cpu'],
    measuredQuality: { voxSuppressionDb: 11.69, voxSiSdrDb: 11.64, instSiSdrDb: 15.45, rtfCuda: 0.2588, dataset: 'MUSDB18-test-18' },
    knownLimitations: 'Recommended for CUDA GPU >= 4 GB VRAM; DirectML disabled for numerical accuracy.'
  },
  {
    id: 'melband-roformer-karaoke',
    filename: 'melband_roformer_karaoke_hoststft_fp32.onnx',
    name: 'Mel-Band RoFormer Karaoke (Lead vs Backing)',
    purpose: 'Separates lead vocals from backing harmonies/ad-libs inside isolated vocal stems.',
    role: 'karaoke-stems',
    qualityTier: 'karaoke-lead',
    recommendedModes: ['studio', 'custom'],
    version: 'aufr33-viperx-10.19-fp32',
    architecture: 'Mel-Band RoFormer Karaoke (Host-STFT FP32, ORT CUDA / CPU)',
    stems: ['lead-vocals', 'backing-vocals'],
    codeLicense: 'MIT (lucidrains / ZFTurbo)',
    weightLicense: 'MIT (aufr33 / viperx SDR 10.19)',
    sourceUrl: 'https://huggingface.co/ZFTurbo/MelBandRoformer-Karaoke',
    sizeBytes: 920228295,
    storageRequiredBytes: 960000000,
    expectedVramMb: 2800,
    realTimeSuitable: false,
    experimental: true,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-cpu'],
    knownLimitations: 'Designed for lead vs backing harmonies rather than separating two equal-level duetting lead singers.'
  },
  {
    id: 'scnet-large-4stem',
    filename: 'scnet_large_4stem_hoststft_fp32.onnx',
    name: 'SCNet-Large (Studio 4-Stem GPU Primary)',
    purpose: 'Fast full-band 4-stem separation (Vocals, Drums, Bass, Other) with clean sub-band sparsity.',
    role: '4stem',
    qualityTier: 'studio-4stem',
    recommendedModes: ['high', 'studio'],
    version: 'starrytong-fp32',
    architecture: 'Sparse Compression Net Large (Host-STFT FP32, ORT CUDA / CPU)',
    stems: ['vocals', 'drums', 'bass', 'other'],
    codeLicense: 'MIT (starrytong / SCNet)',
    weightLicense: 'MIT (Music-Source-Separation-Training)',
    sourceUrl: 'https://huggingface.co/ZFTurbo/SCNet-Large',
    sizeBytes: 177900000,
    storageRequiredBytes: 200000000,
    expectedVramMb: 1400,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-cpu'],
    measuredQuality: { voxSuppressionDb: 10.33, voxSiSdrDb: 9.84, instSiSdrDb: 14.84, rtfCuda: 0.1723, dataset: 'MUSDB18-tuning-12' },
    knownLimitations: 'DirectML blocked due to feature-conversion numerical divergence; use CUDA or CPU.'
  },
  {
    id: 'htdemucs-v4-hoststft',
    filename: 'htdemucs_hoststft_fp32.onnx',
    name: 'HTDemucs v4 Host-STFT (4-Stem Classic)',
    purpose: 'Hybrid waveform/spectrogram 4-stem separator unlocked for Blackwell CUDA FP32.',
    role: '4stem',
    qualityTier: 'studio-4stem-alt',
    recommendedModes: ['studio', 'custom'],
    version: '4.0.0-hoststft-fp32',
    architecture: 'Hybrid Transformer Demucs v4 (Host-STFT FP32, ORT CUDA / CPU)',
    stems: ['vocals', 'drums', 'bass', 'other'],
    codeLicense: 'MIT (Meta Demucs)',
    weightLicense: 'MIT (Meta Demucs v4)',
    sourceUrl: 'https://github.com/facebookresearch/demucs',
    sizeBytes: 168860000,
    storageRequiredBytes: 190000000,
    expectedVramMb: 1500,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-cpu'],
    measuredQuality: { voxSuppressionDb: 8.69, voxSiSdrDb: 8.09, instSiSdrDb: 12.30, rtfCuda: 0.0733, dataset: 'MUSDB18-test-18' },
    knownLimitations: 'Uses ~7.8s sliding context; DirectML blocked.'
  },
  {
    id: 'uvr-mdx-voc-ft',
    filename: 'UVR-MDX-NET-Voc_FT.onnx',
    name: 'UVR MDX-NET Voc FT (Cross-Platform GPU)',
    purpose: 'Lightweight vocal separator compatible with CUDA, DirectML, and CPU.',
    role: 'stems',
    qualityTier: 'cross-platform-gpu',
    recommendedModes: ['live', 'balanced'],
    version: 'voc-ft',
    architecture: 'MDX-Net TDF-UNet (n_fft=7680, ORT CUDA / DirectML / CPU)',
    stems: ['vocals', 'other'],
    codeLicense: 'MIT (Anjok07 / UVR)',
    weightLicense: 'MIT (UVR Weights)',
    sourceUrl: 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx',
    downloadUrl: 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx',
    expectedSha256: '534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111',
    sizeBytes: 66762490,
    storageRequiredBytes: 75000000,
    expectedVramMb: 450,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-directml', 'onnxruntime-cpu'],
    measuredQuality: { voxSuppressionDb: 10.39, voxSiSdrDb: 9.89, instSiSdrDb: 14.87, rtfCuda: 0.0770, dataset: 'MUSDB18-tuning-12' },
    knownLimitations: '2-stem extraction (vocals + instrumental); Drums/Bass remain grouped under Other.'
  },
  {
    id: 'uvr-mdx-inst-hq5',
    filename: 'UVR-MDX-NET-Inst_HQ_5.onnx',
    name: 'UVR MDX-NET Inst HQ 5 (Live Cross-Platform)',
    purpose: 'Fast instrumental-first MDX separator across CUDA, DirectML, and CPU.',
    role: 'stems',
    qualityTier: 'live-fast',
    recommendedModes: ['live', 'balanced'],
    version: 'hq5',
    architecture: 'MDX-Net TDF-UNet (n_fft=5120, ORT CUDA / DirectML / CPU)',
    stems: ['vocals', 'other'],
    codeLicense: 'MIT (Anjok07 / UVR)',
    weightLicense: 'MIT (UVR Weights)',
    sourceUrl: 'https://github.com/TRvlvr/model_repo/releases/tag/all_public_uvr_models',
    sizeBytes: 59074342,
    storageRequiredBytes: 72000000,
    expectedVramMb: 420,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-directml', 'onnxruntime-cpu'],
    measuredQuality: { voxSuppressionDb: 10.30, voxSiSdrDb: 10.01, instSiSdrDb: 14.00, rtfCuda: 0.0517, dataset: 'MUSDB18-test-18' },
    knownLimitations: '2-stem extraction (vocals + instrumental); lower vocal suppression than RoFormer models.'
  },
  {
    id: 'kim-vocal-2',
    filename: 'Kim_Vocal_2.onnx',
    name: 'Kim Vocal 2 (MDX Cross-Platform Vocal)',
    purpose: 'General vocal extraction compatible with DirectML, CUDA, and CPU.',
    role: 'vocal-stems',
    qualityTier: 'cross-platform-gpu',
    recommendedModes: ['balanced', 'custom'],
    version: 'v2',
    architecture: 'MDX-Net TDF-UNet (n_fft=7680, ORT CUDA / DirectML / CPU)',
    stems: ['vocals', 'other'],
    codeLicense: 'MIT (Anjok07 / UVR)',
    weightLicense: 'MIT (KimberleyJensen)',
    sourceUrl: 'https://huggingface.co/spaces/KimberleyJensen/Kim-Vocal-2',
    sizeBytes: 70000000,
    storageRequiredBytes: 75000000,
    expectedVramMb: 450,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-directml', 'onnxruntime-cpu'],
    knownLimitations: '2-stem extraction (vocals + instrumental).'
  },
  {
    id: 'wespeaker-voxceleb-campplus',
    filename: 'voxceleb_CAM++.onnx',
    name: 'WeSpeaker CAM++ (Singer Recognition 3.0 Recommended)',
    purpose: 'Context-aware multi-scale singer embedding extraction with 0% FAR/FRR on held-out human singing.',
    role: 'vocal-embed',
    qualityTier: 'speaker-id-3-sota',
    recommendedModes: ['live', 'balanced', 'high', 'studio', 'custom'],
    version: '1.0.0',
    architecture: 'WeSpeaker CAM++ Cosine (80-bin Kaldi Fbank + Voiced-Frame Gate)',
    stems: [],
    codeLicense: 'Apache-2.0 (WeSpeaker)',
    weightLicense: 'CC-BY-4.0 (VoxCeleb2 Checkpoint)',
    sourceUrl: 'https://huggingface.co/Wespeaker/wespeaker-voxceleb-campplus',
    sizeBytes: 29292449,
    storageRequiredBytes: 34000000,
    expectedVramMb: 140,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-cpu'],
    measuredQuality: { meanSameSingerCosine: 0.6725, maxUnknownCosine: 0.3009, falseAcceptanceRate: 0.0, falseRejectionRate: 0.0, dataset: 'MUSDB18-real-singing-heldout' },
    knownLimitations: 'Reliable for singer recognition and timeline attribution; simultaneous unison duets default safely to Preserve.'
  },
  {
    id: 'wespeaker-voxceleb-resnet34-lm',
    filename: 'voxceleb_resnet34_LM.onnx',
    name: 'WeSpeaker ResNet34-LM (Singer Recognition Legacy)',
    purpose: '256-D speaker/singer embedding extraction with voiced-frame gating & unknown rejection.',
    role: 'vocal-embed',
    qualityTier: 'speaker-id-3',
    recommendedModes: ['live', 'balanced', 'high', 'studio', 'custom'],
    version: '1.0.0',
    architecture: 'WeSpeaker 256-D Cosine ResNet34-LM (80-bin Kaldi Fbank + CMN)',
    stems: [],
    codeLicense: 'Apache-2.0 (WeSpeaker)',
    weightLicense: 'CC-BY-4.0 (VoxCeleb2 Checkpoint)',
    sourceUrl: 'https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM',
    sizeBytes: 27800000,
    storageRequiredBytes: 32000000,
    expectedVramMb: 120,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-cpu'],
    measuredQuality: { meanSameSingerCosine: 0.5554, maxUnknownCosine: 0.2007, falseAcceptanceRate: 0.0, falseRejectionRate: 0.333, dataset: 'MUSDB18-real-singing-heldout' },
    knownLimitations: 'Reliable for recognition and timeline attribution on isolated vocals; simultaneous unison duets stay spectrally coupled.'
  },
  {
    id: 'wav2vec2-base-960h',
    filename: 'wav2vec2-base-960h.onnx',
    name: 'Wav2Vec 2.0 Base 960h (SYLLABLE Phonetic Aligner)',
    purpose: '20ms CTC forced alignment for Living Lyrics word & syllable timing.',
    role: 'lyric-aligner',
    qualityTier: 'ctc-aligner',
    recommendedModes: ['live', 'balanced', 'high', 'studio', 'custom'],
    version: '960h',
    architecture: 'CTC 20ms Frame Transformer Acoustic Aligner',
    stems: [],
    codeLicense: 'MIT (fairseq / Meta)',
    weightLicense: 'Apache-2.0 (HuggingFace / LibriSpeech)',
    sourceUrl: 'https://huggingface.co/facebook/wav2vec2-base-960h',
    sizeBytes: 396000000,
    storageRequiredBytes: 420000000,
    expectedVramMb: 750,
    realTimeSuitable: true,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-directml', 'onnxruntime-cpu'],
    measuredQuality: { medianOnsetErrorMs: 46.0, p90OnsetErrorMs: 231.0, meanConfidence: 0.568, dataset: 'JamendoLyrics-EN-12' },
    knownLimitations: 'English acoustic CTC lexicon (A-Z + apostrophe); Hebrew/non-Latin tracks use normalized BiDi line sync unless a language CTC lexicon is configured.'
  },
  {
    id: 'whisper-base-onnx',
    filename: 'whisper-base-onnx',
    isDirectory: true,
    requiredFile: 'whisper-base-encoder.onnx',
    name: 'Whisper Base Multilingual (SYLLABLE Local ASR)',
    purpose: 'Local-first multilingual lyric transcription for audio without lyrics & discrepancy checks.',
    role: 'lyric-transcriber',
    qualityTier: 'whisper-asr',
    recommendedModes: ['live', 'balanced', 'high', 'studio', 'custom'],
    version: 'base',
    architecture: 'Whisper Base Encoder-Decoder ONNX (80-mel, 25+ languages incl. Hebrew)',
    stems: [],
    codeLicense: 'MIT (OpenAI / transformers)',
    weightLicense: 'MIT (OpenAI Whisper)',
    sourceUrl: 'https://huggingface.co/openai/whisper-base',
    sizeBytes: 397000000,
    storageRequiredBytes: 420000000,
    expectedVramMb: 900,
    realTimeSuitable: false,
    experimental: false,
    backendCompatibility: ['onnxruntime-cuda', 'onnxruntime-cpu'],
    measuredQuality: { dataset: 'JamendoLyrics-EN-3' },
    knownLimitations: 'Autoregressive decoding without KV-cache runs offline/background; singing distortion can increase WER vs isolated vocals.'
  },
  {
    id: 'hebrew-wav2vec2',
    filename: 'hebrew-wav2vec2',
    isDirectory: true,
    requiredFile: 'model_int8.onnx',
    name: 'Hebrew Wav2Vec 2.0 (Optional RTL CTC Aligner)',
    purpose: 'Optional Hebrew CTC forced alignment with niqqud stripping.',
    role: 'lyric-aligner-he',
    qualityTier: 'ctc-aligner',
    recommendedModes: ['custom'],
    version: 'int8',
    architecture: 'Wav2Vec 2.0 Hebrew INT8 CTC',
    stems: [],
    codeLicense: 'MIT / Apache-2.0',
    weightLicense: 'CC-BY-4.0 / verify upstream license',
    sourceUrl: 'https://huggingface.co/',
    sizeBytes: 355000000,
    storageRequiredBytes: 380000000,
    expectedVramMb: 600,
    realTimeSuitable: false,
    experimental: true,
    backendCompatibility: ['onnxruntime-cpu', 'onnxruntime-cuda'],
    knownLimitations: 'Experimental Hebrew singing alignment; evaluate locally before publishing.'
  },
  {
    id: 'retune-spatial-scene-v1',
    filename: 'retune-spatial-scene-v1.onnx',
    name: 'Retune Spatial Scene Analyzer v1 (Neural Spatial)',
    purpose: 'Predicts 10 adaptive spatial placement, width, depth, room, and bass-anchor parameters from real-time acoustic features of shared separated stems.',
    role: 'spatial-scene',
    qualityTier: 'spatial-scene-mlp',
    recommendedModes: ['live', 'balanced', 'high', 'studio', 'custom'],
    version: '1.0.0',
    architecture: 'Compact MLP (16->32->32->10, IR v8 / Opset 17, tract-onnx CPU)',
    stems: [],
    codeLicense: 'MIT (Retune)',
    weightLicense: 'MIT (Trained on deterministic synthetic acoustic scenes)',
    sourceUrl: 'local://models/resonance/retune-spatial-scene-v1.onnx',
    sizeBytes: 8604,
    storageRequiredBytes: 16384,
    expectedVramMb: 0,
    realTimeSuitable: true,
    experimental: false,
    bundled: true,
    backendCompatibility: ['tract-cpu'],
    measuredQuality: { valMse: 0.000755, valMae: 0.01921, dataset: 'synthetic-4stem-8archetypes-1600w (80/20 split)' },
    knownLimitations: 'Analyzes acoustic scene parameters only — does not synthesize audio directly; audio rendering uses Woodworth ITD/ILD + 4-ch Hadamard FDN.'
  }
];

function findNeuralBinary(repoRoot) {
  const root = repoRoot || path.resolve(__dirname, '../..');
  const binName = process.platform === 'win32' ? 'retune-neural.exe' : 'retune-neural';
  const candidates = [
    resolveUnpackedAsarPath(path.join(root, 'native', 'retune-neural', 'target', 'release', binName)),
    path.join(root, 'native', 'retune-neural', 'target', 'release', binName),
    path.join(root, 'native', 'retune-neural', 'target', 'debug', binName)
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

class ResonanceModelManager {
  constructor(repoRoot, userDataDir) {
    this.repoRoot = repoRoot || path.resolve(__dirname, '../..');
    this.userDataDir = userDataDir;
    this.bundledDir = path.join(this.repoRoot, 'models', 'resonance');
    this.userDir = userDataDir ? path.join(userDataDir, 'resonance-models') : null;
    this.statePath = userDataDir ? path.join(userDataDir, 'retune-resonance-models.json') : null;
    if (this.userDir) fs.mkdirSync(this.userDir, { recursive: true });
    this.state = this._loadState();
    this._activeDownloads = new Map();
    this._hwCache = null;
    this._hwCacheAt = 0;
  }

  _loadState() {
    if (!this.statePath) return { removedIds: [], disabledIds: [], pinnedVersions: {}, userModels: [], selectedByRole: {}, verifiedCurated: {} };
    const saved = safeReadJson(this.statePath);
    if (saved && typeof saved === 'object') {
      return {
        removedIds: Array.isArray(saved.removedIds) ? saved.removedIds : [],
        disabledIds: Array.isArray(saved.disabledIds) ? saved.disabledIds : [],
        pinnedVersions: saved.pinnedVersions && typeof saved.pinnedVersions === 'object' ? saved.pinnedVersions : {},
        userModels: Array.isArray(saved.userModels) ? saved.userModels : [],
        selectedByRole: saved.selectedByRole && typeof saved.selectedByRole === 'object' ? saved.selectedByRole : {},
        verifiedCurated: saved.verifiedCurated && typeof saved.verifiedCurated === 'object' ? saved.verifiedCurated : {}
      };
    }
    return { removedIds: [], disabledIds: [], pinnedVersions: {}, userModels: [], selectedByRole: {}, verifiedCurated: {} };
  }

  _saveState() {
    if (!this.statePath) return;
    atomicWriteJson(this.statePath, {
      schema: 'retune.resonance.model-state.v1',
      ...this.state
    });
  }

  _inspectWithRust(filePath, expectedSha256 = '') {
    const bin = findNeuralBinary(this.repoRoot);
    if (!bin) {
      const ext = path.extname(filePath).toLowerCase();
      if (ext !== '.onnx') {
        return { ok: false, findings: [`Unsupported/unsafe model extension '${ext}'. Only .onnx allowed.`], tractRunnable: false };
      }
      const computed = sha256File(filePath);
      if (expectedSha256 && computed.toLowerCase() !== expectedSha256.toLowerCase()) {
        return { ok: false, findings: ['SHA-256 mismatch.'], sha256: computed, tractRunnable: false };
      }
      return { ok: true, sha256: computed, findings: [], tractRunnable: false, fallbackNodeOnly: true };
    }
    try {
      const args = ['inspect-model', filePath];
      if (expectedSha256) args.push('--sha256', expectedSha256);
      const out = execFileSync(bin, args, { encoding: 'utf8', timeout: 12000, windowsHide: true });
      return JSON.parse(out.trim());
    } catch (err) {
      if (err?.stdout && String(err.stdout).trim().startsWith('{')) {
        try { return JSON.parse(String(err.stdout).trim()); } catch {}
      }
      return { ok: false, findings: [err?.message || 'retune-neural inspection failed.'], tractRunnable: false };
    }
  }

  listModels() {
    const manifest = safeReadJson(path.join(this.bundledDir, 'manifest.json'));
    const bundledList = Array.isArray(manifest?.models) ? manifest.models : [];
    const results = [];

    for (const m of bundledList) {
      if (this.state.removedIds.includes(m.id)) continue;
      const userOverride = this.userDir ? path.join(this.userDir, m.filename) : '';
      const rawBundledFile = path.join(this.bundledDir, m.filename);
      const unpackedBundledFile = resolveUnpackedAsarPath(rawBundledFile);
      const filePath = (userOverride && fs.existsSync(userOverride))
        ? userOverride
        : (fs.existsSync(unpackedBundledFile) ? unpackedBundledFile : rawBundledFile);
      const exists = fs.existsSync(filePath);
      let verified = false;
      let sizeBytes = m.sizeBytes || 0;
      let actualSha = '';
      if (exists) {
        sizeBytes = fs.statSync(filePath).size;
        actualSha = sha256File(filePath);
        verified = Boolean(!m.sha256 || actualSha.toLowerCase() === m.sha256.toLowerCase());
      }
      results.push({
        ...m,
        sourceKind: 'bundled-mit',
        installed: exists && verified,
        enabled: !this.state.disabledIds.includes(m.id),
        pinnedVersion: this.state.pinnedVersions[m.id] || null,
        verified,
        sizeBytes,
        sha256: actualSha || m.sha256,
        installedPath: exists ? filePath : null,
        backendCompatibility: ['tract-cpu'],
        resourceRequirements: m.role === 'stems'
          ? (m.nFft >= 1024 ? 'CPU >= 2 cores, ~18 MB RAM' : 'CPU >= 2 cores, ~12 MB RAM')
          : 'CPU >= 1 core, ~8 MB RAM'
      });
    }

    // Curated SOTA models (separate code vs weight licensing, GPU ORT compatible, 1 GiB safe cap)
    const devSotaDir = path.join(this.repoRoot, 'scripts', 'neural', 'eval-cache', 'models-sota');
    for (const sota of CURATED_SOTA_CATALOG) {
      if (this.state.removedIds.includes(sota.id) || this.state.userModels.some((u) => u.id === sota.id)) continue;
      const inUser = this.userDir ? path.join(this.userDir, sota.filename) : '';
      const inDev = path.join(devSotaDir, sota.filename);
      const existsValid = (p) => {
        if (!p || !fs.existsSync(p)) return false;
        if (sota.isDirectory && sota.requiredFile) {
          return fs.existsSync(path.join(p, sota.requiredFile));
        }
        return true;
      };
      const installedPath = existsValid(inUser) ? inUser : existsValid(inDev) ? inDev : null;
      const verMeta = this.state.verifiedCurated?.[sota.id] || null;
      let computedSize = sota.sizeBytes;
      if (installedPath) {
        try {
          const st = fs.statSync(installedPath);
          if (st.isDirectory()) {
            computedSize = fs.readdirSync(installedPath).reduce((acc, f) => {
              try {
                const fst = fs.statSync(path.join(installedPath, f));
                return fst.isFile() ? acc + fst.size : acc;
              } catch {
                return acc;
              }
            }, 0);
          } else {
            computedSize = st.size;
          }
        } catch {}
      }
      results.push({
        id: sota.id,
        name: sota.name,
        purpose: sota.purpose || '',
        role: sota.role,
        qualityTier: sota.qualityTier,
        recommendedModes: sota.recommendedModes || ['custom'],
        version: sota.version,
        architecture: sota.architecture,
        stems: sota.stems,
        codeLicense: sota.codeLicense,
        weightLicense: sota.weightLicense,
        sourceUrl: sota.sourceUrl || '',
        downloadUrl: sota.downloadUrl || '',
        expectedSha256: sota.expectedSha256 || '',
        sourceKind: 'curated-sota',
        installed: Boolean(installedPath),
        enabled: !this.state.disabledIds.includes(sota.id),
        pinnedVersion: this.state.pinnedVersions[sota.id] || null,
        verified: Boolean(installedPath),
        sha256: verMeta?.sha256 || null,
        sizeBytes: computedSize,
        storageRequiredBytes: sota.storageRequiredBytes || sota.sizeBytes,
        expectedVramMb: sota.expectedVramMb || 0,
        realTimeSuitable: Boolean(sota.realTimeSuitable),
        experimental: Boolean(sota.experimental),
        measuredQuality: sota.measuredQuality || null,
        installedPath,
        backendCompatibility: sota.backendCompatibility,
        knownLimitations: sota.knownLimitations
      });
    }

    for (const um of this.state.userModels) {
      if (!um?.installedPath || !fs.existsSync(um.installedPath)) continue;
      const actualSha = sha256File(um.installedPath);
      results.push({
        ...um,
        sourceKind: 'user-imported',
        installed: true,
        enabled: !this.state.disabledIds.includes(um.id),
        pinnedVersion: this.state.pinnedVersions[um.id] || null,
        verified: um.sha256 ? actualSha.toLowerCase() === um.sha256.toLowerCase() : true,
        sha256: actualSha
      });
    }

    // Also include external ecosystem catalog entries transparently labeled as "User-Imported External"
    results.push(
      {
        id: 'external-htdemucs-user',
        name: 'HTDemucs (External User ONNX Import)',
        role: 'stems',
        version: 'external',
        architecture: 'Hybrid Transformer Demucs (external ONNX)',
        stems: ['vocals', 'drums', 'bass', 'other'],
        codeLicense: 'MIT',
        weightLicense: 'MUSDB18-HQ Research / Non-Commercial Notice (Never bundled)',
        sourceKind: 'external-user-supplied',
        installed: false,
        enabled: false,
        verified: false,
        sizeBytes: 0,
        installedPath: null,
        backendCompatibility: ['onnx-external'],
        knownLimitations: 'Weights not redistributed by Retune due to non-commercial training corpus restrictions; import your own validated ONNX file.'
      },
      {
        id: 'external-melband-roformer-user',
        name: 'Mel-Band RoFormer Vocal (External User ONNX Import)',
        role: 'vocal-stems',
        version: 'external',
        architecture: 'Mel-Band Rotary Transformer',
        stems: ['vocals', 'instrumental'],
        codeLicense: 'MIT',
        weightLicense: 'MIT (Community Checkpoint — External Download Only)',
        sourceKind: 'external-user-supplied',
        installed: false,
        enabled: false,
        verified: false,
        sizeBytes: 0,
        installedPath: null,
        backendCompatibility: ['onnx-external'],
        knownLimitations: 'Multi-second context window (~220 MB); recommended for Studio / offline evaluation rather than ultra-low-latency streaming.'
      }
    );

    return results;
  }

  inspectLocalFile(filePath, expectedSha256 = '') {
    if (!filePath || !fs.existsSync(filePath)) {
      return { ok: false, findings: ['Model file not found.'] };
    }
    const ext = path.extname(filePath).toLowerCase();
    if (['.pt', '.pth', '.pkl', '.pickle', '.py', '.pyc', '.exe', '.dll'].includes(ext)) {
      return {
        ok: false,
        findings: [`Blocked unsafe/executable artifact '${ext}'. Pickle and Python weights are never executed by Retune Resonance; provide a verified ONNX graph.`]
      };
    }
    return this._inspectWithRust(filePath, expectedSha256);
  }

  _matchCuratedCatalog(filePath, id = '') {
    const baseLower = path.basename(String(filePath || '')).toLowerCase();
    const idLower = String(id || '').trim().toLowerCase();
    return CURATED_SOTA_CATALOG.find((c) => (
      (idLower && c.id.toLowerCase() === idLower) ||
      (baseLower && c.filename.toLowerCase() === baseLower)
    )) || null;
  }

  _copyCompanionSidecars(srcFilePath, destDir) {
    const srcDir = path.dirname(srcFilePath);
    const stem = path.basename(srcFilePath, path.extname(srcFilePath));
    const candidates = [
      `${stem}.json`,
      `${stem}-vocab.json`,
      `${stem}-config.json`
    ];
    if (stem.toLowerCase().includes('wav2vec2')) {
      candidates.push('wav2vec2-vocab.json', 'wav2vec2-config.json', 'vocab.json');
    }
    for (const name of candidates) {
      const s = path.join(srcDir, name);
      if (fs.existsSync(s)) {
        try {
          const d = path.join(destDir, name);
          if (path.resolve(s) !== path.resolve(d)) {
            fs.copyFileSync(s, d);
          }
        } catch {}
      }
    }
  }

  importLocalModel({ filePath, id, name, role = 'stems', version = '1.0.0', codeLicense = 'Unknown', weightLicense = 'Unknown', expectedSha256 = '', stems = ['vocals', 'drums', 'bass', 'other'] }) {
    if (!this.userDir) throw new Error('User data directory unavailable for model import.');
    const insp = this.inspectLocalFile(filePath, expectedSha256);
    if (!insp.ok) {
      throw new Error(`Model security inspection failed: ${(insp.findings || []).join(' ')}`);
    }
    const curated = this._matchCuratedCatalog(filePath, id);
    if (curated) {
      const destPath = path.join(this.userDir, curated.filename);
      if (path.resolve(filePath) !== path.resolve(destPath)) {
        fs.copyFileSync(filePath, destPath);
      }
      this._copyCompanionSidecars(filePath, this.userDir);
      const sizeBytes = fs.statSync(destPath).size;
      const sha = insp.sha256 || sha256File(destPath);
      if (!this.state.verifiedCurated || typeof this.state.verifiedCurated !== 'object') {
        this.state.verifiedCurated = {};
      }
      this.state.verifiedCurated[curated.id] = {
        sha256: sha,
        sizeBytes,
        importedAt: new Date().toISOString()
      };
      this.state.userModels = this.state.userModels.filter((u) => u.id !== curated.id);
      this.state.removedIds = this.state.removedIds.filter((x) => x !== curated.id);
      this.state.disabledIds = this.state.disabledIds.filter((x) => x !== curated.id);
      this._saveState();
      return {
        ...curated,
        sourceKind: 'curated-sota',
        installed: true,
        enabled: true,
        verified: true,
        sizeBytes,
        sha256: sha,
        installedPath: destPath
      };
    }

    const cleanId = String(id || path.basename(filePath, '.onnx')).replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 64);
    const destPath = path.join(this.userDir, `${cleanId}.onnx`);
    if (path.resolve(filePath) !== path.resolve(destPath)) {
      fs.copyFileSync(filePath, destPath);
    }
    this._copyCompanionSidecars(filePath, this.userDir);
    const entry = {
      id: cleanId,
      name: String(name || cleanId).slice(0, 100),
      role: String(role || 'stems'),
      version: String(version || '1.0.0'),
      architecture: `User Imported ONNX (${(insp.operators || []).slice(0, 4).join(', ') || 'validated'})`,
      stems: Array.isArray(stems) ? stems : ['vocals', 'other'],
      sampleRateHz: 48000,
      codeLicense: String(codeLicense),
      weightLicense: String(weightLicense),
      knownLimitations: 'User-imported ONNX model; verify separation quality and latency via Resonance Benchmark.',
      filename: `${cleanId}.onnx`,
      installedPath: destPath,
      sizeBytes: fs.statSync(destPath).size,
      sha256: insp.sha256 || sha256File(destPath),
      previousVersions: []
    };
    const existing = this.state.userModels.find((u) => u.id === cleanId);
    if (existing && existing.sha256 !== entry.sha256) {
      entry.previousVersions = [{ version: existing.version, sha256: existing.sha256, savedAt: new Date().toISOString() }, ...(existing.previousVersions || [])].slice(0, 3);
    }
    this.state.userModels = this.state.userModels.filter((u) => u.id !== cleanId);
    this.state.userModels.push(entry);
    this.state.removedIds = this.state.removedIds.filter((x) => x !== cleanId);
    this._saveState();
    return entry;
  }

  importModelsFromDirectory(dirPath, { curatedOnly = true } = {}) {
    if (!dirPath || !fs.existsSync(dirPath)) {
      throw new Error('Selected models directory does not exist.');
    }
    const imported = [];
    const skipped = [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || path.extname(ent.name).toLowerCase() !== '.onnx') continue;
      const fullPath = path.join(dirPath, ent.name);
      const curated = this._matchCuratedCatalog(fullPath);
      if (curatedOnly && !curated) {
        skipped.push({ file: ent.name, reason: 'Not in curated HARMONY catalog' });
        continue;
      }
      try {
        const res = this.importLocalModel({ filePath: fullPath });
        imported.push({ id: res.id, name: res.name, sizeBytes: res.sizeBytes });
      } catch (err) {
        skipped.push({ file: ent.name, reason: err?.message || 'Validation failed' });
      }
    }
    return { ok: true, imported, skipped };
  }

  getModelById(modelId) {
    return this.listModels().find((m) => m.id === modelId) || null;
  }

  selectForRole(role, modelId) {
    const m = this.getModelById(modelId);
    if (!m || !m.installed) throw new Error(`Model '${modelId}' is not installed.`);
    this.state.selectedByRole[role] = modelId;
    this._saveState();
    return this.state.selectedByRole;
  }

  setEnabled(modelId, enabled) {
    if (enabled) {
      this.state.disabledIds = this.state.disabledIds.filter((x) => x !== modelId);
    } else if (!this.state.disabledIds.includes(modelId)) {
      this.state.disabledIds.push(modelId);
    }
    this._saveState();
    return this.getModelById(modelId);
  }

  pinVersion(modelId, version) {
    if (!version) delete this.state.pinnedVersions[modelId];
    else this.state.pinnedVersions[modelId] = String(version).slice(0, 32);
    this._saveState();
    return this.state.pinnedVersions;
  }

  removeModel(modelId) {
    const um = this.state.userModels.find((u) => u.id === modelId);
    if (um?.installedPath && fs.existsSync(um.installedPath) && this.userDir) {
      const resolvedRoot = path.resolve(this.userDir);
      const resolvedTarget = path.resolve(um.installedPath);
      if (resolvedTarget.startsWith(resolvedRoot + path.sep)) {
        fs.rmSync(resolvedTarget, { force: true });
      }
    }
    const curated = CURATED_SOTA_CATALOG.find((c) => c.id === modelId);
    if (curated && this.userDir) {
      const curatedUserPath = path.resolve(this.userDir, curated.filename);
      if (curatedUserPath.startsWith(path.resolve(this.userDir) + path.sep) && fs.existsSync(curatedUserPath)) {
        fs.rmSync(curatedUserPath, { recursive: true, force: true });
      }
      if (this.state.verifiedCurated) delete this.state.verifiedCurated[modelId];
    }
    this.state.userModels = this.state.userModels.filter((u) => u.id !== modelId);
    if (!this.state.removedIds.includes(modelId)) {
      this.state.removedIds.push(modelId);
    }
    this._saveState();
    return true;
  }

  async downloadModelFromUrl({
    url,
    id,
    name,
    expectedSha256,
    role = 'stems',
    codeLicense = 'Unknown',
    weightLicense = 'Unknown',
    resume = true,
    onProgress = null
  }) {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
      throw new Error('Model downloads require HTTPS or loopback test endpoint.');
    }
    if (!expectedSha256 || !/^[a-f0-9]{64}$/i.test(expectedSha256)) {
      throw new Error('Remote model download requires an explicit SHA-256 checksum for integrity verification.');
    }
    const rawId = String(id || `dl-${Date.now()}`);
    if (/[/\\]|\.\./.test(rawId)) {
      throw new Error('Invalid model download identifier.');
    }
    const dlId = rawId.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 64) || `dl-${Date.now()}`;
    const ctrl = new AbortController();
    this._activeDownloads.set(dlId, ctrl);
    const baseDir = this.userDir || this.userDataDir;
    fs.mkdirSync(baseDir, { recursive: true });
    const resolvedBase = path.resolve(baseDir);
    const partPath = path.resolve(baseDir, `${dlId}.download.part`);
    const stagedPath = path.resolve(baseDir, `${dlId}.staged.onnx`);
    if (!partPath.startsWith(resolvedBase + path.sep) || !stagedPath.startsWith(resolvedBase + path.sep)) {
      this._activeDownloads.delete(dlId);
      throw new Error('Download destination escapes models directory.');
    }
    let keepPartOnError = false;
    let outStream = null;
    try {
      let existingBytes = resume && fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
      const headers = {};
      if (existingBytes > 0) {
        headers.Range = `bytes=${existingBytes}-`;
      }
      const res = await fetch(u.toString(), { signal: ctrl.signal, headers });
      if (res.status === 416 && existingBytes > 0) {
        // Already completely downloaded on disk; stage as .onnx and verify SHA-256 directly
        fs.renameSync(partPath, stagedPath);
        const imported = this.importLocalModel({
          filePath: stagedPath,
          id: dlId,
          name: name || dlId,
          role,
          codeLicense,
          weightLicense,
          expectedSha256
        });
        try { fs.rmSync(stagedPath, { force: true }); } catch {}
        return imported;
      }
      if (!res.ok && res.status !== 206) {
        throw new Error(`Download failed: HTTP ${res.status}`);
      }
      const isPartial = res.status === 206;
      if (!isPartial) {
        existingBytes = 0;
      }
      const contentLen = Number(res.headers.get('content-length') || 0);
      const totalBytes = isPartial && contentLen > 0 ? existingBytes + contentLen : contentLen;
      if (totalBytes > MAX_MODEL_DOWNLOAD_BYTES) {
        throw new Error(`Remote model size (${totalBytes} bytes) exceeds 1 GiB cap.`);
      }

      outStream = fs.createWriteStream(partPath, { flags: isPartial ? 'a' : 'w' });
      const reader = res.body.getReader();
      let received = existingBytes;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        received += buf.byteLength;
        if (received > MAX_MODEL_DOWNLOAD_BYTES) {
          ctrl.abort();
          throw new Error('Download aborted: exceeded 1 GiB cap.');
        }
        await new Promise((resolve, reject) => {
          const ok = outStream.write(buf, (err) => (err ? reject(err) : resolve()));
          if (!ok) outStream.once('drain', resolve);
        });
        if (typeof onProgress === 'function') {
          onProgress({
            id: dlId,
            receivedBytes: received,
            totalBytes,
            resumedFromBytes: existingBytes,
            percent: totalBytes > 0 ? Math.min(100, Number(((received / totalBytes) * 100).toFixed(1))) : 0,
            stage: 'downloading'
          });
        }
      }
      await new Promise((resolve, reject) => {
        outStream.end((err) => (err ? reject(err) : resolve()));
      });
      outStream = null;
      fs.renameSync(partPath, stagedPath);
      const imported = this.importLocalModel({
        filePath: stagedPath,
        id: dlId,
        name: name || dlId,
        role,
        codeLicense,
        weightLicense,
        expectedSha256
      });
      if (fs.existsSync(stagedPath)) {
        try { fs.rmSync(stagedPath, { force: true }); } catch {}
      }
      return imported;
    } catch (err) {
      if (outStream) {
        try { outStream.destroy(); } catch {}
      }
      // Preserve valid .part file across cancellation / network drops so user can resume later;
      // only purge on explicit SHA-256 tamper mismatch!
      const msg = String(err?.message || '');
      keepPartOnError = !/SHA-256 mismatch|tampered|exceeded/i.test(msg);
      throw err;
    } finally {
      this._activeDownloads.delete(dlId);
      if (fs.existsSync(stagedPath)) {
        try { fs.rmSync(stagedPath, { force: true }); } catch {}
      }
      if (!keepPartOnError && fs.existsSync(partPath)) {
        try { fs.rmSync(partPath, { force: true }); } catch {}
      }
    }
  }

  getCacheSummary() {
    const baseDir = this.userDir || this.userDataDir;
    let modelBytes = 0;
    let partialBytes = 0;
    let partialFiles = 0;
    if (baseDir && fs.existsSync(baseDir)) {
      for (const f of fs.readdirSync(baseDir)) {
        try {
          const st = fs.statSync(path.join(baseDir, f));
          if (!st.isFile()) continue;
          if (f.endsWith('.part') || f.endsWith('.tmp')) {
            partialBytes += st.size;
            partialFiles += 1;
          } else if (f.endsWith('.onnx')) {
            modelBytes += st.size;
          }
        } catch {}
      }
    }
    return {
      modelsDir: baseDir,
      installedModelBytes: modelBytes,
      incompleteDownloadBytes: partialBytes,
      incompleteDownloads: partialFiles
    };
  }

  clearIncompleteCache() {
    const baseDir = this.userDir || this.userDataDir;
    let freedBytes = 0;
    let removedFiles = 0;
    if (baseDir && fs.existsSync(baseDir)) {
      for (const f of fs.readdirSync(baseDir)) {
        if (f.endsWith('.part') || f.endsWith('.tmp')) {
          const fp = path.join(baseDir, f);
          try {
            freedBytes += fs.statSync(fp).size;
            fs.rmSync(fp, { force: true });
            removedFiles += 1;
          } catch {}
        }
      }
    }
    return { ok: true, freedBytes, removedFiles };
  }

  getGuidedSetupRecommendation(hardwareCaps = null) {
    const hw = hardwareCaps || this.detectHardware();
    const models = this.listModels();
    const hasCuda = Boolean(hw?.backends?.some((b) => b.id === 'onnxruntime-cuda' && b.runnable));
    const hasDml = Boolean(hw?.backends?.some((b) => b.id === 'onnxruntime-directml' && b.runnable));
    const detectedGpu = hw?.gpus?.[0]?.name || null;
    const gpuDevice = hw?.backends?.find((b) => b.deviceName)?.deviceName || detectedGpu || null;
    const nvidiaGpuDetected = Boolean(detectedGpu && /nvidia|rtx|gtx|quadro|tesla|geforce/i.test(detectedGpu));
    const cudaRuntimeMissing = Boolean(nvidiaGpuDetected && !hasCuda);
    const isInstalled = (id) => Boolean(models.find((m) => m.id === id && m.installed));
    const rtStatus = this.detectGpuRuntimeStatus();

    let recommendedMode = 'live';
    let recommendedModelIds = ['uvr-mdx-inst-hq5'];
    let headline = 'CPU / Lightweight Mode';
    if (hasCuda) {
      recommendedMode = 'high';
      recommendedModelIds = ['bs-roformer-1297', 'melband-roformer-vocals', 'bs-roformer-resurrection'];
      headline = `NVIDIA CUDA Ready (${gpuDevice || 'GPU'})`;
    } else if (cudaRuntimeMissing) {
      recommendedMode = 'balanced';
      recommendedModelIds = ['bs-roformer-1297', 'melband-roformer-vocals', 'bs-roformer-resurrection'];
      headline = `RTX/NVIDIA GPU Detected (${detectedGpu}) — Link CUDA Runtime`;
    } else if (hasDml) {
      recommendedMode = 'balanced';
      recommendedModelIds = ['uvr-mdx-voc-ft', 'uvr-mdx-inst-hq5'];
      headline = 'DirectML GPU Ready (MDX Accelerated)';
    }

    return {
      ok: true,
      hardwareReady: Boolean(hw?.ok),
      defaultBackend: hw?.defaultBackend || 'cpu',
      gpuDevice,
      nvidiaGpuDetected,
      hasCuda,
      hasDml,
      cudaRuntimeMissing,
      cudaRuntimeDir: rtStatus.cudaRuntimeDir || null,
      directmlRuntimeDir: rtStatus.directmlRuntimeDir || null,
      headline,
      recommendedMode,
      recommendedModelIds,
      installedRecommendedCount: recommendedModelIds.filter(isInstalled).length,
      alignerInstalled: isInstalled('wav2vec2-base-960h'),
      cpuThreads: hw?.cpuThreads || require('os').cpus().length,
      offlineFunctionalWithoutModels: true
    };
  }

  cancelDownload(dlId) {
    const ctrl = this._activeDownloads.get(dlId);
    if (ctrl) {
      ctrl.abort();
      this._activeDownloads.delete(dlId);
      return true;
    }
    return false;
  }

  detectGpuRuntimeStatus() {
    const cudaRuntimeDir = findProviderRuntimeDir('cuda', this.repoRoot, this.userDataDir);
    const directmlRuntimeDir = findProviderRuntimeDir('directml', this.repoRoot, this.userDataDir);
    const gpuRoot = findGpuRuntimeRoot(this.repoRoot, this.userDataDir);
    return {
      cudaRuntimePresent: Boolean(cudaRuntimeDir),
      directmlRuntimePresent: Boolean(directmlRuntimeDir),
      cudaRuntimeDir: cudaRuntimeDir || null,
      directmlRuntimeDir: directmlRuntimeDir || null,
      runtimeRoot: gpuRoot
    };
  }

  detectHardware({ force = false } = {}) {
    if (!force && this._hwCache && Date.now() - this._hwCacheAt < 30000) {
      return this._hwCache;
    }
    const bin = findNeuralBinary(this.repoRoot);
    if (!bin) {
      const res = {
        ok: false,
        defaultBackend: 'unavailable',
        error: 'retune-neural binary not compiled yet.',
        backends: []
      };
      this._hwCache = res;
      this._hwCacheAt = Date.now();
      return res;
    }
    try {
      const env = buildNeuralWorkerEnv({
        repoRoot: this.repoRoot,
        userDataDir: this.userDataDir
      });
      const out = execFileSync(bin, ['detect-hardware'], { encoding: 'utf8', timeout: 12000, windowsHide: true, env });
      const parsed = JSON.parse(out.trim());
      this._hwCache = parsed;
      this._hwCacheAt = Date.now();
      return parsed;
    } catch (err) {
      return { ok: false, defaultBackend: 'unavailable', error: err?.message || 'Hardware detection failed.', backends: [] };
    }
  }
}

module.exports = {
  ResonanceModelManager,
  CURATED_SOTA_CATALOG,
  findNeuralBinary,
  sha256File,
  MAX_MODEL_DOWNLOAD_BYTES
};
