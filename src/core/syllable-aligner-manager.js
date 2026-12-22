'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const SYLLABLE_CACHE_SCHEMA = 'retune.syllable.cache.v2';
const LEGACY_CACHE_SCHEMA = 'retune.syllable.cache.v1';
const VALID_TIMING_STATES = new Set(['predicted', 'refining', 'verified', 'cached', 'manual', 'community', 'line-fallback', 'unbuffered']);
const VALID_VOCAL_SOURCES = new Set(['original-mix', 'separated-vocals', 'authorized-local']);
const VALID_ANALYSIS_MODES = new Set(['cached', 'buffered', 'pre-analyzed', 'regional-reanalyze']);

function sha256Text(s) {
  return crypto.createHash('sha256').update(String(s || ''), 'utf8').digest('hex');
}

function normalizeLyricsForHash(lines) {
  if (typeof lines === 'string') return lines.trim();
  if (!Array.isArray(lines)) return '';
  return lines
    .map((l) => `${l.startMs ?? ''}:${l.endMs ?? ''}:${String(l.text || '').trim()}`)
    .join('\n');
}

function sanitizeLineResult(l, idx, mode = 'pre-analyzed', maxAudibleMs = Infinity) {
  const sMs = Math.max(0, Math.round(Number(l.startMs) || 0));
  const eMs = Math.max(sMs, Math.round(Number(l.endMs) || sMs));
  const conf = Math.max(0, Math.min(1, Number(l.confidence) || 0));
  const verifiedByHuman = Boolean(l.verifiedByHuman);
  const wordsIn = Array.isArray(l.words) ? l.words : [];

  // Never claim future unbuffered audio has been aligned in buffered/live mode
  const exceedsBuffered = Number.isFinite(maxAudibleMs) && sMs > maxAudibleMs;
  if (exceedsBuffered && !verifiedByHuman) {
    return {
      lineIdx: Number.isFinite(Number(l.lineIdx)) ? Number(l.lineIdx) : idx,
      id: String(l.id || `line-${idx + 1}`),
      participantId: String(l.participantId || 'lead'),
      text: String(l.text || ''),
      startMs: sMs,
      endMs: eMs,
      confidence: 0,
      fallbackToLine: true,
      analyzed: false,
      verifiedByHuman: false,
      source: 'unbuffered-line-sync',
      words: []
    };
  }

  const words = wordsIn
    .filter((w) => w && typeof w === 'object' && String(w.text || '').trim())
    .map((w) => {
      const ws = Math.max(0, Math.round(Number(w.startMs) || 0));
      const we = Math.max(ws + 10, Math.round(Number(w.endMs) || ws + 40));
      const sylls = Array.isArray(w.syllables)
        ? w.syllables.map((sy) => ({
            text: String(sy.text || w.text || ''),
            startMs: Math.max(ws, Math.round(Number(sy.startMs) || ws)),
            endMs: Math.min(we, Math.max(ws + 10, Math.round(Number(sy.endMs) || we))),
            confidence: Math.max(0, Math.min(1, Number(sy.confidence ?? w.confidence ?? conf)))
          }))
        : [];
      return {
        text: String(w.text).trim(),
        startMs: ws,
        endMs: we,
        confidence: Math.max(0, Math.min(1, Number(w.confidence ?? conf))),
        lineIdx: Number.isFinite(Number(w.lineIdx)) ? Number(w.lineIdx) : idx,
        verifiedByHuman: Boolean(w.verifiedByHuman),
        syllables: sylls
      };
    });

  // Never persist provisional predictions as verified acoustic cache entries
  if (l.predicted && !verifiedByHuman && l.timingState !== 'manual' && l.timingState !== 'community') {
    return {
      lineIdx: Number.isFinite(Number(l.lineIdx)) ? Number(l.lineIdx) : idx,
      id: String(l.id || `line-${idx + 1}`),
      participantId: String(l.participantId || 'lead'),
      text: String(l.text || ''),
      startMs: sMs,
      endMs: eMs,
      confidence: 0,
      fallbackToLine: true,
      analyzed: false,
      verifiedByHuman: false,
      predicted: false,
      timingState: 'unbuffered',
      provenance: 'line-sync-fallback',
      source: 'unbuffered-line-sync',
      words: []
    };
  }

  const fallback = Boolean(l.fallbackToLine) || (!verifiedByHuman && (words.length === 0 || conf < 0.24));
  const timingState = verifiedByHuman
    ? 'manual'
    : (l.timingState === 'community'
      ? 'community'
      : (fallback ? 'line-fallback' : (VALID_TIMING_STATES.has(l.timingState) && l.timingState !== 'predicted' ? l.timingState : 'verified')));
  const anchorDriftMs = l.anchorDriftMs != null && Number.isFinite(Number(l.anchorDriftMs)) ? Math.round(Number(l.anchorDriftMs)) : null;
  return {
    lineIdx: Number.isFinite(Number(l.lineIdx)) ? Number(l.lineIdx) : idx,
    id: String(l.id || `line-${idx + 1}`),
    participantId: String(l.participantId || 'lead'),
    text: String(l.text || ''),
    startMs: sMs,
    endMs: eMs,
    confidence: Number(conf.toFixed(3)),
    fallbackToLine: fallback,
    analyzed: words.length > 0 || verifiedByHuman,
    verifiedByHuman,
    predicted: false,
    timingState,
    anchorDriftMs,
    anchorWarning: Boolean(l.anchorWarning || (anchorDriftMs != null && Math.abs(anchorDriftMs) > 400)),
    provenance: verifiedByHuman ? 'manual-timeline' : (l.provenance === 'community-exchange' ? 'community-exchange' : (fallback ? 'line-sync-fallback' : 'verified-neural-ctc')),
    source: verifiedByHuman ? 'human-synced' : fallback ? 'line-fallback' : mode === 'buffered' ? 'neural-ctc-buffered' : 'neural-ctc',
    words: fallback && !verifiedByHuman ? [] : words
  };
}

class SyllableAlignerManager {
  constructor(userDataDir, resonanceRuntime = null) {
    this.userDataDir = userDataDir;
    this.runtime = resonanceRuntime;
    this.cacheDir = userDataDir ? path.join(userDataDir, 'syllable-cache') : null;
    if (this.cacheDir) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    }
  }

  computeCacheKey({
    recordingId = '',
    recordingVersion = 'album',
    lyricText = '',
    lines = null,
    modelId = 'wav2vec2-base-960h',
    modelVersion = '1.0.0',
    alignerModelSha256 = '',
    vocalModelSha256 = '',
    vocalSource = 'original-mix'
  } = {}) {
    const cleanSource = VALID_VOCAL_SOURCES.has(vocalSource) ? vocalSource : 'original-mix';
    const lyricBody = lyricText || normalizeLyricsForHash(lines);
    const lyricSha = sha256Text(lyricBody);
    const payload = [
      String(recordingId || 'unknown').trim(),
      String(recordingVersion || 'album').trim(),
      lyricSha,
      String(modelId || 'wav2vec2-base-960h').trim(),
      String(modelVersion || '1.0.0').trim(),
      String(alignerModelSha256 || '').trim(),
      String(vocalModelSha256 || '').trim(),
      cleanSource
    ].join('|');
    return {
      key: sha256Text(payload),
      lyricTextSha256: lyricSha,
      alignerModelSha256: String(alignerModelSha256 || '').trim(),
      vocalModelSha256: String(vocalModelSha256 || '').trim(),
      vocalSource: cleanSource
    };
  }

  _cachePath(key) {
    if (!this.cacheDir) return null;
    const safe = String(key || '').replace(/[^a-f0-9]/gi, '').slice(0, 64);
    if (!safe) return null;
    return path.join(this.cacheDir, `${safe}.json`);
  }

  getCachedAlignment(keyParams = {}) {
    const meta = this.computeCacheKey(keyParams);
    const p = this._cachePath(meta.key);
    if (!p || !fs.existsSync(p)) return null;
    const saved = safeReadJson(p);
    if (!saved || (saved.schema !== SYLLABLE_CACHE_SCHEMA && saved.schema !== LEGACY_CACHE_SCHEMA) || saved.cacheKey !== meta.key) {
      return null;
    }
    if (keyParams.vocalModelSha256 && saved.vocalModelSha256 && saved.vocalModelSha256 !== keyParams.vocalModelSha256) {
      return null;
    }
    if (keyParams.alignerModelSha256 && saved.alignerModelSha256 && saved.alignerModelSha256 !== keyParams.alignerModelSha256) {
      return null;
    }
    if (
      Number(keyParams.expectedDurationMs) > 0 &&
      Number(saved.audioDurationMs) > 0 &&
      Math.abs(Number(saved.audioDurationMs) - Number(keyParams.expectedDurationMs)) > 1500
    ) {
      return null;
    }
    return {
      ...saved,
      cacheHit: true
    };
  }

  saveCachedAlignment(keyParams = {}, alignmentResult = {}) {
    const meta = this.computeCacheKey(keyParams);
    const p = this._cachePath(meta.key);
    const cleanLines = Array.isArray(alignmentResult.lines)
      ? alignmentResult.lines.map((l, i) =>
          sanitizeLineResult(
            l,
            i,
            alignmentResult.analysisMode || 'pre-analyzed',
            alignmentResult.analyzedUpToMs != null ? Number(alignmentResult.analyzedUpToMs) : Infinity
          )
        )
      : [];
    const analyzedRegions = [];
    for (const ln of cleanLines) {
      if (!ln.analyzed || ln.fallbackToLine) continue;
      const last = analyzedRegions[analyzedRegions.length - 1];
      if (last && ln.startMs <= last.endMs + 1500) {
        last.endMs = Math.max(last.endMs, ln.endMs);
      } else {
        analyzedRegions.push({ startMs: ln.startMs, endMs: ln.endMs });
      }
    }
    const record = {
      schema: SYLLABLE_CACHE_SCHEMA,
      cacheKey: meta.key,
      recordingId: String(keyParams.recordingId || ''),
      recordingVersion: String(keyParams.recordingVersion || 'album'),
      lyricTextSha256: meta.lyricTextSha256,
      modelId: String(alignmentResult.modelId || keyParams.modelId || 'wav2vec2-base-960h'),
      modelVersion: String(keyParams.modelVersion || '1.0.0'),
      alignerModelSha256: meta.alignerModelSha256,
      vocalModelSha256: meta.vocalModelSha256,
      vocalSource: meta.vocalSource,
      analysisMode: VALID_ANALYSIS_MODES.has(alignmentResult.analysisMode) ? alignmentResult.analysisMode : 'pre-analyzed',
      audioDurationMs: Math.round(Number(alignmentResult.audioDurationMs) || 0),
      analyzedUpToMs: alignmentResult.analyzedUpToMs != null ? Math.round(Number(alignmentResult.analyzedUpToMs) || 0) : null,
      analyzedRegions,
      cadenceState: alignmentResult.cadenceState && typeof alignmentResult.cadenceState === 'object' ? alignmentResult.cadenceState : null,
      coveragePct: Number(alignmentResult.coveragePct) || 0,
      meanConfidence: Number(alignmentResult.meanConfidence) || 0,
      lines: cleanLines,
      updatedAt: new Date().toISOString()
    };
    if (p) atomicWriteJson(p, record);
    return { ...record, cacheHit: false };
  }

  invalidateRecording(recordingId) {
    if (!this.cacheDir || !recordingId || !fs.existsSync(this.cacheDir)) return 0;
    let removed = 0;
    for (const ent of fs.readdirSync(this.cacheDir)) {
      if (!ent.endsWith('.json')) continue;
      const full = path.join(this.cacheDir, ent);
      const data = safeReadJson(full);
      if (data?.recordingId === recordingId) {
        fs.rmSync(full, { force: true });
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * Align lines honestly using CTC worker/CLI or cached entries:
   * - Never generates equal-duration word interpolation as neural output
   * - Never claims unbuffered future timestamps in `buffered` mode
   * - Preserves `verifiedByHuman` edits during `regional-reanalyze`
   */
  async align({
    keyParams = {},
    lines = [],
    mode = 'pre-analyzed',
    wavPath = '',
    pcmMono = null,
    sampleRate = 48000,
    analyzedUpToMs = null,
    regionStartMs = null,
    regionEndMs = null,
    existingLines = null,
    forceOverwriteVerified = false,
    modelPath = '',
    backend = 'auto',
    alignFn = null
  } = {}) {
    const cleanMode = VALID_ANALYSIS_MODES.has(mode) ? mode : 'pre-analyzed';
    const cached = this.getCachedAlignment({ ...keyParams, lines });
    if (cached && (cleanMode === 'cached' || (cleanMode === 'pre-analyzed' && regionStartMs == null))) {
      return cached;
    }
    if (cleanMode === 'cached') {
      return {
        ok: true,
        cacheHit: false,
        analysisMode: 'cached',
        modelId: keyParams.modelId || 'wav2vec2-base-960h',
        analyzedUpToMs: 0,
        coveragePct: 0,
        meanConfidence: 0,
        lines: lines.map((l, i) =>
          sanitizeLineResult({ ...l, fallbackToLine: true, confidence: 0, words: [] }, i, 'cached', -1)
        )
      };
    }

    const rStart = regionStartMs != null ? Math.max(0, Math.round(Number(regionStartMs) || 0)) : null;
    const rEnd = regionEndMs != null ? Math.max(rStart ?? 0, Math.round(Number(regionEndMs) || 0)) : null;
    const targetLines = Array.isArray(lines) ? lines : [];

    let rawResult = null;
    if (typeof alignFn === 'function') {
      rawResult = await alignFn({ lines: targetLines, wavPath, pcmMono, sampleRate, modelPath, backend, mode: cleanMode, analyzedUpToMs });
    } else if (this.runtime) {
      if (pcmMono && pcmMono.length > 0 && typeof this.runtime.alignPcm === 'function') {
        rawResult = await this.runtime.alignPcm({ mono: pcmMono, sampleRate, lines: targetLines, modelPath, backend });
      } else if (wavPath && typeof this.runtime.alignWavFile === 'function') {
        let alignWav = wavPath;
        if (this.runtime?.sharedCache && keyParams.vocalModelSha256) {
          const hit = this.runtime.sharedCache.get({
            trackKey: keyParams.recordingId || '',
            vocalModelSha256: keyParams.vocalModelSha256,
            sampleRate: keyParams.sampleRate || 48000
          });
          if (hit?.vocalsWavPath && fs.existsSync(hit.vocalsWavPath)) {
            alignWav = hit.vocalsWavPath;
          }
        }
        rawResult = await this.runtime.alignWavFile({ wavPath: alignWav, lines: targetLines, modelPath, backend });
      }
    }

    if (!rawResult || !rawResult.ok || !Array.isArray(rawResult.lines)) {
      throw new Error(rawResult?.error || 'CTC aligner runtime unavailable.');
    }

    const maxBufferedMs = cleanMode === 'buffered' && analyzedUpToMs != null ? Number(analyzedUpToMs) : Infinity;
    const existingArr = Array.isArray(existingLines) ? existingLines : cached?.lines || [];

    const mergedLines = targetLines.map((srcLine, idx) => {
      const prevLine = existingArr[idx];
      const newRaw = rawResult.lines[idx] || srcLine;
      const lStart = Math.round(Number(newRaw.startMs ?? srcLine.startMs) || 0);
      const lEnd = Math.round(Number(newRaw.endMs ?? srcLine.endMs) || lStart + 500);

      // Regional preservation: keep lines outside requested region OR human-verified lines intact
      if (cleanMode === 'regional-reanalyze' && prevLine) {
        const overlapsRegion = rStart == null || rEnd == null || (lEnd >= rStart && lStart <= rEnd);
        if (!overlapsRegion || (prevLine.verifiedByHuman && !forceOverwriteVerified)) {
          return sanitizeLineResult(prevLine, idx, 'regional-reanalyze', Infinity);
        }
      }
      if (prevLine?.verifiedByHuman && !forceOverwriteVerified) {
        return sanitizeLineResult(prevLine, idx, cleanMode, Infinity);
      }
      return sanitizeLineResult(newRaw, idx, cleanMode, maxBufferedMs);
    });

    const analyzedLines = mergedLines.filter((l) => l.analyzed && !l.fallbackToLine);
    const totalWords = mergedLines.reduce((s, l) => s + (Array.isArray(l.words) && l.words.length ? l.words.length : String(l.text || '').trim().split(/\s+/).filter(Boolean).length), 0);
    const alignedWords = mergedLines.reduce((s, l) => s + (l.fallbackToLine ? 0 : (l.words || []).length), 0);
    const coveragePct = totalWords > 0 ? Number(((alignedWords / totalWords) * 100).toFixed(1)) : 0;
    const meanConfidence = analyzedLines.length > 0
      ? Number((analyzedLines.reduce((s, l) => s + l.confidence, 0) / analyzedLines.length).toFixed(3))
      : 0;

    return this.saveCachedAlignment(
      { ...keyParams, lines: targetLines },
      {
        modelId: rawResult.modelId || keyParams.modelId || 'wav2vec2-base-960h',
        analysisMode: cleanMode,
        audioDurationMs: rawResult.audioDurationMs || 0,
        analyzedUpToMs: cleanMode === 'buffered' ? (analyzedUpToMs ?? 0) : (rawResult.audioDurationMs || null),
        coveragePct,
        meanConfidence,
        lines: mergedLines
      }
    );
  }
}

module.exports = {
  SYLLABLE_CACHE_SCHEMA,
  SyllableAlignerManager,
  sanitizeLineResult
};
