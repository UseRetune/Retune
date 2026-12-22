'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const { findNeuralBinary } = require('./resonance-model-manager');
const { buildNeuralWorkerEnv } = require('./cuda-runtime-paths');
const { SharedAcousticAnalysisCache } = require('./shared-acoustic-cache');

const VOCAL_CAPABILITY_TIERS = {
  singerRecognition: {
    id: 'singer-recognition',
    label: 'Singer Recognition',
    maturity: 'verified',
    experimental: false,
    description: '256-D WeSpeaker embeddings with voiced-frame gating and cosine-margin unknown rejection.'
  },
  participantTimingAttribution: {
    id: 'participant-timing-attribution',
    label: 'Participant Timing Attribution',
    maturity: 'verified',
    experimental: false,
    description: 'Interval-level singer timeline proposals and verified Audio Map / Living Lyrics binding.'
  },
  sharedVocalStemControl: {
    id: 'shared-vocal-stem-control',
    label: 'Shared Vocal Stem Control',
    maturity: 'verified',
    experimental: false,
    description: 'Real-time gain, mute, solo, width, and spatial placement of the shared vocal stem.'
  },
  selectiveSingerExtraction: {
    id: 'selective-singer-extraction',
    label: 'Selective Singer Extraction',
    maturity: 'experimental',
    experimental: true,
    description: 'Target-conditioned vocal attenuation; lead/backing karaoke separation is strong, while simultaneous multi-lead duets remain partially coupled (safe Preserve default).'
  }
};

function cleanLabel(s, maxLen = 80) {
  return String(s || '').replace(/<[^>]*>/g, '').trim().slice(0, maxLen);
}

function l2Normalize(vec) {
  const arr = vec.map((v) => Number(v) || 0);
  const norm = Math.sqrt(arr.reduce((s, x) => s + x * x, 0));
  if (norm <= 1e-8) return arr;
  return arr.map((x) => x / norm);
}

function cosineSim(a, b) {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const d = Math.sqrt(na * nb);
  return d > 1e-8 ? dot / d : 0;
}

/**
 * Local-only Voice Identity & Enrollment manager.
 * Guarantees reference audio & voice embeddings remain strictly local (#23, #75).
 */
class VocalIdentityManager {
  constructor({ repoRoot, userDataDir, modelManager, sharedCache = null }) {
    this.repoRoot = repoRoot;
    this.userDataDir = userDataDir;
    this.modelManager = modelManager;
    this.sharedCache = sharedCache || (userDataDir ? new SharedAcousticAnalysisCache(userDataDir) : null);
    this.voicesDir = path.join(userDataDir, 'resonance-voices');
    this.profilesPath = path.join(this.voicesDir, 'profiles.json');
    fs.mkdirSync(this.voicesDir, { recursive: true });
    this.profiles = this._load();
  }

  getCapabilities() {
    return JSON.parse(JSON.stringify(VOCAL_CAPABILITY_TIERS));
  }

  resolveInputWavForAnalysis(wavPath, cacheKeyParams = null) {
    if (cacheKeyParams && this.sharedCache) {
      const hit = this.sharedCache.get(cacheKeyParams);
      if (hit?.vocalsWavPath && fs.existsSync(hit.vocalsWavPath)) {
        return { wavPath: hit.vocalsWavPath, reusedSharedVocals: true };
      }
    }
    return { wavPath, reusedSharedVocals: false };
  }

  _load() {
    const saved = safeReadJson(this.profilesPath);
    return Array.isArray(saved?.profiles) ? saved.profiles : [];
  }

  _save() {
    atomicWriteJson(this.profilesPath, {
      schema: 'retune.resonance.voice-profiles.v1',
      localOnly: true,
      neverAutoPublish: true,
      profiles: this.profiles
    });
  }

  _getEmbedModelPath() {
    const wespeaker = this.modelManager?.getModelById('wespeaker-voxceleb-resnet34-lm');
    if (wespeaker?.installed && wespeaker?.enabled && wespeaker?.installedPath && this.modelManager?.state?.selectedByRole?.['vocal-embed'] === wespeaker.id) {
      return wespeaker.installedPath;
    }
    const sel = this.modelManager?.state?.selectedByRole?.['vocal-embed'];
    if (sel) {
      const mSel = this.modelManager?.getModelById(sel);
      if (mSel?.installed && mSel?.installedPath) return mSel.installedPath;
    }
    const m = this.modelManager?.getModelById('retune-vocal-embed-v1');
    if (!m || !m.installed || !m.installedPath) {
      throw new Error('retune-vocal-embed-v1 model is not installed.');
    }
    return m.installedPath;
  }

  _buildExecEnv() {
    return buildNeuralWorkerEnv({
      repoRoot: this.repoRoot,
      userDataDir: this.userDataDir
    });
  }

  _getBinary() {
    const bin = findNeuralBinary(this.repoRoot);
    if (!bin) throw new Error('retune-neural binary not available.');
    return bin;
  }

  listProfiles() {
    return this.profiles.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      localOnly: true,
      referenceCount: (p.references || []).length,
      references: (p.references || []).map((r) => ({
        id: r.id,
        label: r.label,
        durationSec: r.durationSec,
        qualityGrade: r.qualityGrade,
        rmsDb: r.rmsDb,
        addedAt: r.addedAt
      })),
      adapted: Boolean(p.adapted),
      adaptationEval: p.adaptationEval || null,
      updatedAt: p.updatedAt
    }));
  }

  listRawProfilesForWorker() {
    return this.profiles
      .filter((p) => Array.isArray(p.centroidEmbedding) && p.centroidEmbedding.length > 0)
      .map((p) => ({
        id: p.id,
        displayName: p.displayName,
        embedding: p.centroidEmbedding
      }));
  }

  createProfile(displayName) {
    const clean = cleanLabel(displayName, 80);
    if (!clean) throw new Error('Participant display name is required.');
    const p = {
      id: `voice-${crypto.randomBytes(4).toString('hex')}`,
      displayName: clean,
      localOnly: true,
      references: [],
      centroidEmbedding: [],
      adapted: false,
      adaptationEval: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    this.profiles.push(p);
    this._save();
    return this.listProfiles().find((x) => x.id === p.id);
  }

  addReferenceWav(profileId, wavPath, label = '') {
    const p = this.profiles.find((x) => x.id === profileId);
    if (!p) throw new Error(`Voice profile '${profileId}' not found.`);
    if (!wavPath || !fs.existsSync(wavPath)) throw new Error('Reference WAV file does not exist.');

    const bin = this._getBinary();
    const modelPath = this._getEmbedModelPath();
    const out = execFileSync(bin, ['enroll-voice', '--model', modelPath, '--wav', wavPath], {
      encoding: 'utf8',
      timeout: 20000,
      windowsHide: true,
      env: this._buildExecEnv()
    });
    const parsed = JSON.parse(out.trim());
    if (!parsed.ok || !Array.isArray(parsed.embedding)) {
      throw new Error(parsed.error || 'Voice enrollment inference failed.');
    }

    p.references.push({
      id: `ref-${crypto.randomBytes(3).toString('hex')}`,
      label: cleanLabel(label || path.basename(wavPath), 80),
      durationSec: Number(parsed.durationSec?.toFixed(2)) || 0,
      rmsDb: Number(parsed.rmsDb?.toFixed(1)) || -120,
      peakDb: Number(parsed.peakDb?.toFixed(1)) || -120,
      activeRatio: Number(parsed.activeRatio?.toFixed(3)) || 0,
      qualityGrade: parsed.qualityGrade || 'fair',
      findings: parsed.findings || [],
      embedding: parsed.embedding,
      addedAt: new Date().toISOString()
    });
    this._recalibrateCentroid(p);
    this._save();
    return {
      profile: this.listProfiles().find((x) => x.id === p.id),
      enrollmentReport: {
        durationSec: parsed.durationSec,
        rmsDb: parsed.rmsDb,
        qualityGrade: parsed.qualityGrade,
        findings: parsed.findings
      }
    };
  }

  _recalibrateCentroid(p) {
    if (!p.references || p.references.length === 0) {
      p.centroidEmbedding = [];
      p.updatedAt = new Date().toISOString();
      return;
    }
    const dim = p.references[0].embedding.length;
    const acc = new Array(dim).fill(0);
    for (const r of p.references) {
      for (let i = 0; i < dim; i += 1) acc[i] += r.embedding[i] || 0;
    }
    p.centroidEmbedding = l2Normalize(acc);
    p.updatedAt = new Date().toISOString();
  }

  removeReference(profileId, refId) {
    const p = this.profiles.find((x) => x.id === profileId);
    if (!p) return false;
    p.references = p.references.filter((r) => r.id !== refId);
    this._recalibrateCentroid(p);
    this._save();
    return true;
  }

  deleteProfile(profileId) {
    const before = this.profiles.length;
    this.profiles = this.profiles.filter((x) => x.id !== profileId);
    this._save();
    return this.profiles.length !== before;
  }

  evaluateWavMatch(wavPath, threshold = null, minMargin = 0.08) {
    if (!wavPath || !fs.existsSync(wavPath)) throw new Error('Audio file does not exist.');
    const bin = this._getBinary();
    const modelPath = this._getEmbedModelPath();
    const effThreshold = threshold != null
      ? Number(threshold)
      : (path.basename(modelPath).toLowerCase().includes('voxceleb') ? 0.45 : 0.56);
    const out = execFileSync(bin, ['enroll-voice', '--model', modelPath, '--wav', wavPath], {
      encoding: 'utf8',
      timeout: 20000,
      windowsHide: true,
      env: this._buildExecEnv()
    });
    const parsed = JSON.parse(out.trim());
    if (!parsed.ok) throw new Error(parsed.error || 'Voice inference failed.');
    const scores = this.listRawProfilesForWorker()
      .map((p) => ({
        profileId: p.id,
        displayName: p.displayName,
        cosine: Number(cosineSim(parsed.embedding, p.embedding).toFixed(4))
      }))
      .sort((a, b) => b.cosine - a.cosine);
    const best = scores[0] || null;
    const second = scores[1] || null;
    const margin = best ? best.cosine - (second ? second.cosine : -1) : 0;
    const isUnknown = !best || best.cosine < effThreshold || (scores.length > 1 && margin < minMargin);
    return {
      ok: true,
      threshold: effThreshold,
      minMargin,
      margin: Number(margin.toFixed(4)),
      matchedProfileId: isUnknown ? null : best.profileId,
      matchedDisplayName: isUnknown ? 'Unknown Participant' : best.displayName,
      isUnknown,
      confidence: best ? best.cosine : 0,
      candidates: scores
    };
  }

  /**
   * Optional explicit local prototype adaptation (#24): weighted contrastive prototype refinement
   * with honest held-out leave-one-out cosine margin report (never auto-launched).
   */
  adaptLocalPrototype(profileId, { confirmExplicit = false } = {}) {
    if (!confirmExplicit) {
      throw new Error('Explicit user trigger required for optional local model adaptation.');
    }
    const p = this.profiles.find((x) => x.id === profileId);
    if (!p || p.references.length < 2) {
      throw new Error('At least 2 reference recordings are needed for leave-one-out adaptation & evaluation.');
    }
    const negatives = this.profiles.filter((x) => x.id !== profileId && x.centroidEmbedding?.length > 0);
    // Compute leave-one-out positive margin vs other enrolled speakers
    let posSum = 0;
    let negMax = 0;
    for (let i = 0; i < p.references.length; i += 1) {
      const heldOut = p.references[i].embedding;
      const others = p.references.filter((_, idx) => idx !== i);
      const dim = heldOut.length;
      const centroidOther = l2Normalize(others.reduce((acc, r) => acc.map((v, k) => v + r.embedding[k]), new Array(dim).fill(0)));
      posSum += cosineSim(heldOut, centroidOther);
      for (const neg of negatives) {
        negMax = Math.max(negMax, cosineSim(heldOut, neg.centroidEmbedding));
      }
    }
    const heldOutPosCos = posSum / p.references.length;
    // Slight negative push away from competing centroids while staying within unit sphere
    let adapted = p.centroidEmbedding.slice();
    if (negatives.length > 0) {
      for (const neg of negatives) {
        const sim = cosineSim(adapted, neg.centroidEmbedding);
        if (sim > 0.35) {
          adapted = adapted.map((v, idx) => v - 0.15 * neg.centroidEmbedding[idx]);
        }
      }
      adapted = l2Normalize(adapted);
    }
    p.centroidEmbedding = adapted;
    p.adapted = true;
    p.adaptationEval = {
      method: 'local-discriminative-centroid-push',
      heldOutPositiveCosine: Number(heldOutPosCos.toFixed(4)),
      maxNegativeCosine: Number(negMax.toFixed(4)),
      margin: Number((heldOutPosCos - negMax).toFixed(4)),
      evaluatedAt: new Date().toISOString()
    };
    this._save();
    return p.adaptationEval;
  }

  generateProposedAudioMap(wavPath, trackMeta = {}) {
    const bin = this._getBinary();
    const modelPath = this._getEmbedModelPath();
    const profFile = path.join(this.voicesDir, 'tmp-profiles.json');
    fs.writeFileSync(profFile, JSON.stringify(this.listRawProfilesForWorker()), 'utf8');
    try {
      const out = execFileSync(bin, ['analyze-audio', '--model', modelPath, '--wav', wavPath, '--profiles', profFile], {
        encoding: 'utf8',
        timeout: 30000,
        windowsHide: true,
        env: this._buildExecEnv()
      });
      const rep = JSON.parse(out.trim());
      if (!rep.ok) throw new Error(rep.error || 'Neural audio analysis failed.');

      const participantsMap = new Map();
      for (const pr of rep.proposals || []) {
        if (!participantsMap.has(pr.participantId)) {
          participantsMap.set(pr.participantId, {
            id: pr.participantId,
            displayName: pr.participantName,
            notes: pr.isUnknown ? 'Detected unknown vocalist (needs human labeling)' : 'Matched from local Voice Profile'
          });
        }
      }
      const annotations = (rep.proposals || []).map((pr, idx) => ({
        id: `neural-prop-${idx + 1}`,
        kind: 'vocal',
        participantId: pr.participantId,
        startMs: pr.startMs,
        endMs: pr.endMs,
        roles: ['unknown'],
        provenance: {
          kind: 'neural',
          verifiedByHuman: false,
          confidence: pr.confidence,
          modelId: rep.modelId || 'retune-vocal-embed-v1',
          modelVersion: '1.0.0'
        },
        notes: 'AI proposal — review and confirm in Vocal Timeline.'
      }));

      return {
        ok: true,
        waveform: {
          bucketMs: rep.bucketMs,
          peaks: rep.waveformPeaks
        },
        proposedMap: {
          schema: 'retune.audiomap.v1',
          schemaVersion: 1,
          title: `${trackMeta.title || 'Analyzed Track'} (Neural Proposal)`,
          license: 'CC0-1.0',
          recording: {
            provider: trackMeta.provider || 'local',
            providerId: trackMeta.providerId || path.basename(wavPath),
            title: trackMeta.title || path.basename(wavPath),
            artist: trackMeta.artist || 'Unknown Artist',
            durationMs: rep.durationMs,
            versionKind: trackMeta.versionKind || 'original',
            offsetMs: 0
          },
          participants: Array.from(participantsMap.values()),
          annotations
        }
      };
    } finally {
      if (fs.existsSync(profFile)) try { fs.rmSync(profFile, { force: true }); } catch {}
    }
  }
}

module.exports = {
  VocalIdentityManager,
  VOCAL_CAPABILITY_TIERS,
  cosineSim,
  l2Normalize
};
