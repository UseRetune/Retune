'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const { getActiveAnnotationsAtTime } = require('./audio-map-manager');
const { STEM_KEYS } = require('./resonance-mixer-schema');

const RULE_SCOPES = ['recording-version', 'recording', 'artist', 'experience', 'application', 'global'];
const RULE_ACTIONS = [
  'attenuate-participant',
  'preserve-participant',
  'stem-gain',
  'audio-preset',
  'mute-interval',
  'skip-segment',
  'restore-on-overlap'
];

function clampNum(v, lo, hi, fb) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb;
}

function normalizeRule(raw = {}) {
  const scope = RULE_SCOPES.includes(raw.scope) ? raw.scope : 'recording';
  const action = RULE_ACTIONS.includes(raw.action) ? raw.action : 'attenuate-participant';
  return {
    id: String(raw.id || `rule-${crypto.randomBytes(4).toString('hex')}`).slice(0, 64),
    enabled: raw.enabled !== false,
    name: String(raw.name || action).slice(0, 80),
    scope,
    matchValue: String(raw.matchValue || '').slice(0, 120),
    action,
    participantId: String(raw.participantId || '').slice(0, 64),
    stem: STEM_KEYS.includes(raw.stem) ? raw.stem : 'vocals',
    targetGain: clampNum(raw.targetGain, 0, 1.5, action === 'mute-interval' ? 0 : 0.25),
    startMs: Number.isFinite(Number(raw.startMs)) ? Math.max(0, Math.round(Number(raw.startMs))) : null,
    endMs: Number.isFinite(Number(raw.endMs)) ? Math.max(0, Math.round(Number(raw.endMs))) : null,
    audioPresetId: String(raw.audioPresetId || 'clean').slice(0, 48),
    rampMs: clampNum(raw.rampMs, 5, 250, 35)
  };
}

function scopePriority(scope) {
  return RULE_SCOPES.indexOf(scope); // 0 highest ('recording-version'), 5 lowest ('global')
}

function ruleMatchesTrack(rule, ctx = {}) {
  if (!rule.enabled) return false;
  if (rule.scope === 'global') return true;
  const mv = (rule.matchValue || '').toLowerCase();
  if (!mv) return true;
  if (rule.scope === 'recording-version') {
    const curVer = `${ctx.providerId || ''}:${ctx.versionKind || ''}`.toLowerCase();
    return curVer.includes(mv) || mv === String(ctx.providerId || '').toLowerCase();
  }
  if (rule.scope === 'recording') {
    return mv === String(ctx.providerId || '').toLowerCase() || String(ctx.title || '').toLowerCase().includes(mv);
  }
  if (rule.scope === 'artist') {
    return String(ctx.artist || '').toLowerCase().includes(mv);
  }
  if (rule.scope === 'experience') {
    return mv === String(ctx.experienceId || '').toLowerCase();
  }
  if (rule.scope === 'application') {
    return mv === String(ctx.appId || 'youtube-music').toLowerCase();
  }
  return false;
}

/**
 * Evaluate declarative Audio Rules at playback time tMs with smooth gain ramp envelopes
 * and honest overlap handling (never touches authoritative provider volume).
 */
class AudioRulesEngine {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.statePath = path.join(userDataDir, 'resonance-audio-rules.json');
    this.rules = this._load();
    this.currentSmoothedGains = { vocals: 1, drums: 1, bass: 1, other: 1 };
    this.lastTrackId = '';
    this.lastEvalTimeMs = 0;
  }

  _load() {
    const saved = safeReadJson(this.statePath);
    if (Array.isArray(saved?.rules)) {
      return saved.rules.map(normalizeRule);
    }
    return [];
  }

  _save() {
    atomicWriteJson(this.statePath, {
      schema: 'retune.resonance.rules.v1',
      rules: this.rules
    });
  }

  listRules() {
    return this.rules.slice();
  }

  upsertRule(raw) {
    const r = normalizeRule(raw);
    const idx = this.rules.findIndex((x) => x.id === r.id);
    if (idx >= 0) this.rules[idx] = r;
    else this.rules.push(r);
    this._save();
    return r;
  }

  deleteRule(ruleId) {
    const before = this.rules.length;
    this.rules = this.rules.filter((x) => x.id !== ruleId);
    if (this.rules.length !== before) {
      this._save();
      return true;
    }
    return false;
  }

  resetForTrack(trackId = '') {
    this.lastTrackId = String(trackId || '');
    this.currentSmoothedGains = { vocals: 1, drums: 1, bass: 1, other: 1 };
  }

  evaluateAtTime({ trackCtx = {}, activeMap = null, currentTimeMs = 0, overlapPolicy = 'preserve', capabilityMode = 'metadata-only' }) {
    const tid = String(trackCtx.providerId || trackCtx.trackId || '');
    if (tid !== this.lastTrackId) {
      this.resetForTrack(tid);
    }

    const activeAnns = activeMap ? getActiveAnnotationsAtTime(activeMap, currentTimeMs) : [];
    const activeVocalIds = [...new Set(activeAnns.filter((a) => a.kind === 'vocal').map((a) => a.participantId))];
    const hasSimultaneousVocals = activeVocalIds.length > 1;

    const matchingRules = this.rules
      .filter((r) => ruleMatchesTrack(r, trackCtx))
      .sort((a, b) => scopePriority(a.scope) - scopePriority(b.scope));

    const targetStemGains = { vocals: 1.0, drums: 1.0, bass: 1.0, other: 1.0 };
    const participantGains = {};
    const appliedRules = [];
    let seekSkipToMs = null;
    let operationLabel = capabilityMode === 'tse'
      ? 'selective-target-extraction'
      : capabilityMode === 'stems'
        ? 'shared-vocal-attenuation'
        : 'whole-mix-attenuation';

    for (const rule of matchingRules) {
      if (rule.startMs !== null && rule.endMs !== null && rule.endMs > rule.startMs) {
        if (currentTimeMs < rule.startMs || currentTimeMs >= rule.endMs) continue;
      }

      if (rule.action === 'skip-segment' && rule.endMs !== null && currentTimeMs >= (rule.startMs ?? 0) && currentTimeMs < rule.endMs) {
        seekSkipToMs = rule.endMs;
        appliedRules.push({ id: rule.id, action: rule.action, reason: 'Active skip segment' });
        continue;
      }

      if (rule.action === 'mute-interval') {
        if (capabilityMode === 'stems' || capabilityMode === 'tse') {
          targetStemGains.vocals = 0;
        } else {
          for (const k of STEM_KEYS) targetStemGains[k] = 0;
        }
        appliedRules.push({ id: rule.id, action: rule.action, operationLabel });
        continue;
      }

      if (rule.action === 'stem-gain' && STEM_KEYS.includes(rule.stem)) {
        targetStemGains[rule.stem] = rule.targetGain;
        appliedRules.push({ id: rule.id, action: rule.action, stem: rule.stem, targetGain: rule.targetGain });
        continue;
      }

      if (rule.action === 'attenuate-participant' && rule.participantId) {
        const present = activeVocalIds.includes(rule.participantId);
        if (!present) continue;

        if (hasSimultaneousVocals && overlapPolicy === 'preserve') {
          appliedRules.push({
            id: rule.id,
            action: rule.action,
            skippedForOverlap: true,
            reason: 'Overlap Policy = Preserve (multiple simultaneous vocalists active)'
          });
          continue;
        }

        if (capabilityMode === 'tse') {
          participantGains[rule.participantId] = rule.targetGain;
        } else if (capabilityMode === 'stems' && overlapPolicy === 'shared-vocal-attenuation') {
          targetStemGains.vocals = Math.min(targetStemGains.vocals, rule.targetGain);
          operationLabel = 'shared-vocal-attenuation';
        } else if (capabilityMode === 'metadata-only') {
          // Honest fallback label — never mislabeled as isolated singer extraction!
          targetStemGains.vocals = Math.min(targetStemGains.vocals, rule.targetGain);
          operationLabel = 'whole-mix-attenuation';
        } else {
          appliedRules.push({
            id: rule.id,
            action: rule.action,
            skippedForCapability: true,
            reason: 'Participant attenuation requires TSE model or Shared Vocal Attenuation policy.'
          });
          continue;
        }
        appliedRules.push({ id: rule.id, action: rule.action, participantId: rule.participantId, targetGain: rule.targetGain, operationLabel });
      }
    }

    // Smooth boundary ramp convergence on seek / step (~35ms click-free convergence)
    const dtMs = Math.max(8, Math.abs(currentTimeMs - this.lastEvalTimeMs));
    this.lastEvalTimeMs = currentTimeMs;
    const isSeekJump = dtMs > 1200;
    const alpha = isSeekJump ? 0.85 : Math.min(1.0, dtMs / 45);
    for (const k of STEM_KEYS) {
      this.currentSmoothedGains[k] += (targetStemGains[k] - this.currentSmoothedGains[k]) * alpha;
    }

    return {
      stemGains: { ...this.currentSmoothedGains },
      participantGains,
      activeAnnotations: activeAnns,
      activeVocalIds,
      hasSimultaneousVocals,
      seekSkipToMs,
      operationLabel,
      appliedRules
    };
  }
}

module.exports = {
  RULE_SCOPES,
  RULE_ACTIONS,
  normalizeRule,
  ruleMatchesTrack,
  AudioRulesEngine
};
