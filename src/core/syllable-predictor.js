/**
 * Retune SYLLABLE 2.0 — Hybrid Predictive Forced Alignment & Cadence Learner
 * (src/core/syllable-predictor.js)
 *
 * UMD module usable in Node (main/tests/benchmarks) and browser/renderer.
 * Generates evidence-informed provisional word timings strictly bounded inside
 * authoritative line-level timestamps BEFORE words are sung, then progressively
 * refines predictions as acoustic CTC evidence arrives without backward jumps
 * or silently replacing human-edited or authoritative line text.
 *
 * Honesty contract:
 *  - Predicted timings are ALWAYS marked `timingState: 'predicted'`,
 *    `predicted: true`, `verified: false`, `provenance: 'predictive-cadence'`
 *    or `'predictive-chorus-prior'`.
 *  - Never masquerades as `verified-neural-ctc`.
 */
((root) => {
  'use strict';

  const FUNCTION_WORDS = new Set([
    'a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'for', 'and', 'or', 'but',
    'is', 'it', 'by', 'as', 'be', 'my', 'me', 'so', 'no', 'if', 'up', 'we',
    'he', 'she', 'us', 'am', 'are', 'was', 'has', 'had', 'its', 'nor', 'per'
  ]);

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function stripPunct(word) {
    return String(word || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}'’-]/gu, '')
      .replace(/^['’-]+|['’-]+$/g, '');
  }

  function normalizePhraseKey(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokenJaccard(aStr, bStr) {
    const a = new Set(aStr.split(' ').filter(Boolean));
    const b = new Set(bStr.split(' ').filter(Boolean));
    if (a.size === 0 || b.size === 0) return 0;
    let inter = 0;
    for (const tok of a) {
      if (b.has(tok)) inter += 1;
    }
    return inter / (a.size + b.size - inter);
  }

  function countWordSyllables(rawWord) {
    const clean = stripPunct(rawWord);
    if (!clean) return 1;
    // Hebrew script: approximate syllabic nuclei via letters + niqqud vowel marks
    if (/[\u0590-\u05FF]/.test(clean)) {
      const niqqudVowels = clean.match(/[\u05B0-\u05BC\u05C7]/g);
      if (niqqudVowels && niqqudVowels.length > 0) {
        return Math.max(1, Math.min(8, niqqudVowels.length));
      }
      const letters = clean.replace(/[^\u05D0-\u05EA]/g, '');
      return Math.max(1, Math.min(8, Math.ceil(letters.length / 2.2)));
    }
    // Arabic script fallback
    if (/[\u0600-\u06FF]/.test(clean)) {
      const letters = clean.replace(/[^\u0621-\u064A]/g, '');
      return Math.max(1, Math.min(8, Math.ceil(letters.length / 2.3)));
    }
    // Latin / English vowel-nucleus counter with silent-e & diphthong handling
    const parts = clean.split('-').filter(Boolean);
    let total = 0;
    for (const part of parts) {
      if (part.length <= 2) {
        total += 1;
        continue;
      }
      let groups = part.match(/[aeiouyàáâãäåèéêëìíîïòóôõöùúûü]+/gi) || [];
      let count = groups.length;
      if (count > 1 && /[bcdfghjklmnpqrstvwxz]e$/i.test(part) && !/le$/i.test(part)) {
        count -= 1;
      }
      if (count <= 0) count = 1;
      total += count;
    }
    return Math.max(1, Math.min(10, total));
  }

  /**
   * Estimate relative singing duration weight & trailing micro-pause for a word.
   * Distinct from equal-duration interpolation: accounts for syllable nuclei,
   * consonant-cluster onsets, unstressed function words, phrase-final elongation,
   * and punctuation breathing gaps.
   */
  function estimateSyllableWeight(word, { isPhraseFinal = false } = {}) {
    const raw = String(word || '').trim();
    const clean = stripPunct(raw);
    const syllables = countWordSyllables(raw);
    // Sublinear syllable weight matches singing duration compression on polysyllabic words
    let weight = Math.pow(syllables, 0.78);

    // Consonant cluster onset weight (e.g. "str", "spl", "thr")
    if (/^[^aeiouy\s]{3,}/i.test(clean)) weight += 0.08;
    else if (/^[^aeiouy\s]{2}/i.test(clean)) weight += 0.04;

    // Slight length adjustment for elongated diphthongs/codas
    if (clean.length >= 7) weight += 0.06 * Math.min(3, (clean.length - 6) / 3);

    // Unstressed short function words move slightly faster than content words
    if (FUNCTION_WORDS.has(clean) && !isPhraseFinal) {
      weight *= 0.80;
    }

    const hasCommaPause = /[,;:—–]$/.test(raw);
    const hasEndPause = /[.!?…]$/.test(raw);
    if (isPhraseFinal) {
      weight *= 1.18;
    } else if (hasCommaPause || hasEndPause) {
      weight *= 1.10;
    }

    const pauseAfterMs = isPhraseFinal
      ? 0
      : hasEndPause
        ? 140
        : hasCommaPause
          ? 85
          : 0;

    return {
      syllables,
      weight: Math.max(0.32, weight),
      pauseAfterMs
    };
  }

  class RecordingCadenceLearner {
    constructor(snapshot = null) {
      this.reset();
      if (snapshot && typeof snapshot === 'object') {
        this.loadSnapshot(snapshot);
      }
    }

    reset() {
      this.observedCount = 0;
      this.syllablesPerSec = 4.2;
      this.onsetOffsetRatio = 0.03;
      this.phraseFillRatio = 0.78;
      this.phraseMap = new Map(); // normPhrase -> { norm, count, relOnsets, relDurs, sungMs, onsetLagMs }
    }

    observeLine(line, nextLineStartMs = null) {
      if (!line || !Array.isArray(line.words) || line.words.length === 0) return false;
      const prov = String(line.provenance || '');
      const state = String(line.timingState || '');
      const isTrusted =
        line.verifiedByHuman === true ||
        state === 'manual' ||
        state === 'verified' ||
        state === 'cached' ||
        prov === 'verified-neural-ctc' ||
        prov === 'manual-timeline';
      if (!isTrusted || line.fallbackToLine) return false;
      // Quality gate: reject low-confidence or high-drift alignments so adaptive predictor never degrades vs cold
      const lineConf = Number(line.confidence);
      if (Number.isFinite(lineConf) && lineConf < 0.52 && line.verifiedByHuman !== true) return false;
      if (Number.isFinite(Number(line.anchorDriftMs)) && Math.abs(Number(line.anchorDriftMs)) > 250 && line.verifiedByHuman !== true) return false;

      const lineStart = Number(line.startMs) || 0;
      const firstW = line.words[0];
      const lastW = line.words[line.words.length - 1];
      const ws0 = Number(firstW.startMs);
      const weLast = Number(lastW.endMs);
      if (!Number.isFinite(ws0) || !Number.isFinite(weLast) || weLast <= ws0 + 120) return false;

      const sungMs = weLast - ws0;
      const spanEnd = Number.isFinite(Number(nextLineStartMs)) && Number(nextLineStartMs) > lineStart + 200
        ? Number(nextLineStartMs)
        : (Number(line.endMs) > lineStart + 200 ? Number(line.endMs) : weLast + 250);
      const intervalMs = Math.max(sungMs, spanEnd - lineStart);
      const onsetLagMs = clamp(ws0 - lineStart, 0, Math.min(800, intervalMs * 0.35));

      const totalSyll = line.words.reduce((s, w) => s + countWordSyllables(w.text), 0);
      const sps = clamp(totalSyll / (sungMs / 1000), 1.8, 9.5);
      const fill = clamp(sungMs / Math.max(200, intervalMs - onsetLagMs), 0.35, 0.98);
      const onsetRatio = clamp(onsetLagMs / Math.max(200, intervalMs), 0, 0.08);

      const alpha = this.observedCount === 0 ? 0.35 : 0.20;
      this.syllablesPerSec = clamp(this.syllablesPerSec * (1 - alpha) + sps * alpha, 1.8, 9.5);
      this.phraseFillRatio = clamp(this.phraseFillRatio * (1 - alpha) + fill * alpha, 0.55, 0.98);
      this.onsetOffsetRatio = clamp(this.onsetOffsetRatio * (1 - alpha) + onsetRatio * alpha, 0, 0.05);
      this.observedCount += 1;

      const norm = normalizePhraseKey(line.text || line.words.map((w) => w.text).join(' '));
      if (norm && line.words.length >= 2) {
        const relOnsets = line.words.map((w) => clamp(((Number(w.startMs) || ws0) - ws0) / sungMs, 0, 0.99));
        const relDurs = line.words.map((w) => clamp(((Number(w.endMs) || ws0) - (Number(w.startMs) || ws0)) / sungMs, 0.02, 1.0));
        const prev = this.phraseMap.get(norm);
        if (prev && prev.relOnsets.length === relOnsets.length) {
          const w = 0.4;
          prev.count += 1;
          prev.sungMs = prev.sungMs * (1 - w) + sungMs * w;
          prev.onsetLagMs = prev.onsetLagMs * (1 - w) + onsetLagMs * w;
          prev.relOnsets = prev.relOnsets.map((x, idx) => x * (1 - w) + relOnsets[idx] * w);
          prev.relDurs = prev.relDurs.map((x, idx) => x * (1 - w) + relDurs[idx] * w);
        } else if (this.phraseMap.size < 64) {
          this.phraseMap.set(norm, { norm, count: 1, relOnsets, relDurs, sungMs, onsetLagMs });
        }
      }
      return true;
    }

    findChorusPrior(lineText, wordCount) {
      const norm = normalizePhraseKey(lineText);
      if (!norm || wordCount < 2 || this.phraseMap.size === 0) return null;
      const exact = this.phraseMap.get(norm);
      if (exact && exact.relOnsets.length === wordCount) return exact;
      let best = null;
      let bestScore = 0.78;
      for (const entry of this.phraseMap.values()) {
        if (entry.relOnsets.length !== wordCount) continue;
        const score = tokenJaccard(norm, entry.norm);
        if (score >= bestScore) {
          bestScore = score;
          best = entry;
        }
      }
      return best;
    }

    toSnapshot() {
      return {
        observedCount: this.observedCount,
        syllablesPerSec: Number(this.syllablesPerSec.toFixed(3)),
        onsetOffsetRatio: Number(this.onsetOffsetRatio.toFixed(4)),
        phraseFillRatio: Number(this.phraseFillRatio.toFixed(4)),
        phrases: Array.from(this.phraseMap.values()).slice(0, 32)
      };
    }

    loadSnapshot(snap) {
      if (!snap || typeof snap !== 'object') return;
      if (Number.isFinite(Number(snap.observedCount))) this.observedCount = Math.max(0, Math.round(Number(snap.observedCount)));
      if (Number.isFinite(Number(snap.syllablesPerSec))) this.syllablesPerSec = clamp(Number(snap.syllablesPerSec), 1.8, 9.5);
      if (Number.isFinite(Number(snap.onsetOffsetRatio))) this.onsetOffsetRatio = clamp(Number(snap.onsetOffsetRatio), 0, 0.18);
      if (Number.isFinite(Number(snap.phraseFillRatio))) this.phraseFillRatio = clamp(Number(snap.phraseFillRatio), 0.35, 0.96);
      if (Array.isArray(snap.phrases)) {
        for (const p of snap.phrases) {
          if (p?.norm && Array.isArray(p.relOnsets) && Array.isArray(p.relDurs)) {
            this.phraseMap.set(p.norm, p);
          }
        }
      }
    }
  }

  /**
   * Predict provisional word timings for a line strictly inside authoritative [startMs, endMs].
   * Always preserves line.text verbatim and labels output honestly as `predicted`.
   */
  function predictLineWordTimings(line, nextLineStartMs = null, learner = null) {
    const startMs = Math.max(0, Math.round(Number(line?.startMs ?? (line?.time != null ? line.time * 1000 : 0)) || 0));
    const rawEnd = Number(line?.endMs);
    const nextMs = Number(nextLineStartMs);
    let endMs = Number.isFinite(rawEnd) && rawEnd > startMs + 180
      ? Math.round(rawEnd)
      : (Number.isFinite(nextMs) && nextMs > startMs + 180 ? Math.round(nextMs) : startMs + 3600);
    // Do not spill into next authoritative line anchor
    if (Number.isFinite(nextMs) && nextMs > startMs + 180) {
      endMs = Math.min(endMs, Math.round(nextMs));
    }
    const lineIntervalMs = Math.max(180, endMs - startMs);
    const lineId = String(line?.id || `line-${startMs}`);
    const tokens = String(line?.text || '').trim().split(/\s+/).filter(Boolean);

    if (tokens.length === 0) {
      return {
        ...line,
        id: lineId,
        startMs,
        endMs,
        timingState: 'predicted',
        predicted: true,
        verified: false,
        verifiedByHuman: false,
        fallbackToLine: false,
        provenance: 'predictive-cadence',
        confidence: 0.2,
        words: []
      };
    }

    const activeLearner = learner instanceof RecordingCadenceLearner ? learner : null;
    const feats = tokens.map((tok, i) => estimateSyllableWeight(tok, { isPhraseFinal: i === tokens.length - 1 }));
    const totalWeight = feats.reduce((s, f) => s + f.weight, 0);
    const totalSyll = feats.reduce((s, f) => s + f.syllables, 0);
    const totalPauseMs = Math.min(lineIntervalMs * 0.22, feats.reduce((s, f) => s + f.pauseAfterMs, 0));
    const pauseScale = feats.reduce((s, f) => s + f.pauseAfterMs, 0) > 0
      ? totalPauseMs / feats.reduce((s, f) => s + f.pauseAfterMs, 0)
      : 0;

    const chorusPrior = activeLearner ? activeLearner.findChorusPrior(line.text, tokens.length) : null;
    const usedChorusPrior = Boolean(chorusPrior);

    const hasTightEnd = (Number.isFinite(rawEnd) && rawEnd > startMs + 180 && lineIntervalMs <= 7500) || lineIntervalMs <= 6500;
    let onsetLagMs = 0;
    let targetSungMs = lineIntervalMs * (activeLearner ? activeLearner.phraseFillRatio : 0.95);

    if (usedChorusPrior) {
      onsetLagMs = clamp(chorusPrior.onsetLagMs, 0, Math.min(350, lineIntervalMs * 0.10));
      targetSungMs = hasTightEnd
        ? clamp(chorusPrior.sungMs, lineIntervalMs * 0.82, lineIntervalMs - onsetLagMs)
        : clamp(chorusPrior.sungMs, Math.min(lineIntervalMs * 0.45, 600), lineIntervalMs - onsetLagMs);
    } else if (hasTightEnd) {
      // Authoritative tight phrase boundaries: keep cold zero-lag onset so adaptive learner cannot introduce late bias
      onsetLagMs = 0;
      const fillRatio = activeLearner && activeLearner.observedCount > 0
        ? clamp(activeLearner.phraseFillRatio, 0.90, 0.98)
        : 0.95;
      targetSungMs = clamp(lineIntervalMs * fillRatio, lineIntervalMs * 0.88, lineIntervalMs);
    } else if (activeLearner && activeLearner.observedCount > 0) {
      onsetLagMs = clamp(lineIntervalMs * activeLearner.onsetOffsetRatio, 0, Math.min(320, lineIntervalMs * 0.08));
      const cadenceEstMs = (totalSyll / activeLearner.syllablesPerSec) * 1000 + totalPauseMs;
      const fillEstMs = (lineIntervalMs - onsetLagMs) * activeLearner.phraseFillRatio;
      targetSungMs = clamp(cadenceEstMs * 0.55 + fillEstMs * 0.45, Math.min(lineIntervalMs * 0.45, 500), lineIntervalMs - onsetLagMs);
    } else {
      // Open instrumental gap (>6.5–7.5s): estimate natural phrase span without dragging into silence
      onsetLagMs = 0;
      const estNaturalMs = (totalSyll / 3.8) * 1000 + totalPauseMs;
      targetSungMs = clamp(estNaturalMs, Math.min(lineIntervalMs * 0.55, 480), lineIntervalMs * 0.92);
    }

    const usableSpeechMs = Math.max(tokens.length * 40, targetSungMs - totalPauseMs);
    const lingOnsets = [];
    const lingDurs = [];
    let curRelMs = 0;
    for (let i = 0; i < tokens.length; i += 1) {
      const dur = (feats[i].weight / Math.max(0.01, totalWeight)) * usableSpeechMs;
      lingOnsets.push(curRelMs / Math.max(1, targetSungMs));
      lingDurs.push(dur / Math.max(1, targetSungMs));
      curRelMs += dur + feats[i].pauseAfterMs * pauseScale;
    }

    // Blend chorus prior conservatively (0.65 observed + 0.35 linguistic) so performance variance stays smooth
    const wordStartBase = startMs + onsetLagMs;
    const maxEndMs = endMs;
    const words = [];
    let prevEnd = startMs;
    for (let i = 0; i < tokens.length; i += 1) {
      const rOn = usedChorusPrior ? (chorusPrior.relOnsets[i] * 0.65 + lingOnsets[i] * 0.35) : lingOnsets[i];
      const rDur = usedChorusPrior ? (chorusPrior.relDurs[i] * 0.65 + lingDurs[i] * 0.35) : lingDurs[i];
      const rawWs = Math.round(wordStartBase + rOn * targetSungMs);
      const ws = clamp(Math.max(prevEnd, rawWs), startMs, Math.max(startMs, maxEndMs - (tokens.length - i) * 30));
      const rawWe = Math.round(ws + Math.max(40, rDur * targetSungMs));
      const we = i === tokens.length - 1
        ? clamp(rawWe, ws + 40, maxEndMs)
        : clamp(rawWe, ws + 40, Math.max(ws + 40, maxEndMs - (tokens.length - 1 - i) * 30));
      prevEnd = we;
      words.push({
        wordId: `${lineId}:w${i}`,
        text: tokens[i],
        startMs: ws,
        endMs: we,
        confidence: usedChorusPrior ? 0.42 : 0.25,
        predicted: true,
        verified: false,
        verifiedByHuman: false,
        timingState: 'predicted',
        lineIdx: Number.isFinite(Number(line?.lineIdx)) ? Number(line.lineIdx) : undefined,
        syllables: []
      });
    }

    return {
      ...line,
      id: lineId,
      startMs,
      endMs,
      timingState: 'predicted',
      predicted: true,
      verified: false,
      verifiedByHuman: false,
      fallbackToLine: false,
      provenance: usedChorusPrior ? 'predictive-chorus-prior' : 'predictive-cadence',
      confidence: usedChorusPrior ? 0.42 : 0.25,
      words
    };
  }

  function predictTrackWordTimings(lines = [], learner = null) {
    const out = [];
    for (let i = 0; i < lines.length; i += 1) {
      const ln = lines[i];
      if (!ln) continue;
      const next = lines[i + 1];
      const nextStart = next ? (next.startMs ?? (next.time != null ? next.time * 1000 : null)) : null;
      if (ln.verifiedByHuman || ln.timingState === 'manual' || ln.timingState === 'verified' || ln.timingState === 'cached') {
        out.push(ln);
        continue;
      }
      out.push(predictLineWordTimings({ ...ln, lineIdx: i }, nextStart, learner));
    }
    return out;
  }

  /**
   * Quality-aware refinement gate: reject noisy CTC alignments likely to worsen existing predictions.
   */
  function shouldAcceptAcousticRefinement(predictedLine, incomingLine) {
    if (!incomingLine || incomingLine.fallbackToLine) return false;
    if (!Array.isArray(incomingLine.words) || incomingLine.words.length === 0) return false;
    if (incomingLine.verifiedByHuman === true || incomingLine.timingState === 'manual' || incomingLine.timingState === 'cached') {
      return true;
    }
    const conf = Number(incomingLine.confidence);
    if (!Number.isFinite(conf) || conf < 0.30) return false;
    if (Number.isFinite(Number(incomingLine.anchorDriftMs)) && Math.abs(Number(incomingLine.anchorDriftMs)) > 450) {
      return false;
    }
    // Reject degenerate collapses (e.g. >40% of words squeezed below 35 ms or non-monotonic jumps)
    let collapsed = 0;
    let prevStart = -1;
    for (const w of incomingLine.words) {
      const ws = Number(w.startMs) || 0;
      const we = Number(w.endMs) || 0;
      if (we - ws < 35) collapsed += 1;
      if (prevStart >= 0 && ws < prevStart - 10) return false;
      prevStart = ws;
    }
    if (incomingLine.words.length >= 3 && (collapsed / incomingLine.words.length) > 0.40) return false;
    if (predictedLine && Array.isArray(predictedLine.words) && predictedLine.words.length === incomingLine.words.length) {
      const pSpan = Math.max(200, (Number(predictedLine.endMs) || 0) - (Number(predictedLine.startMs) || 0));
      const firstShift = Math.abs((Number(incomingLine.words[0].startMs) || 0) - (Number(predictedLine.words[0].startMs) || 0));
      if (firstShift > Math.min(750, pSpan * 0.65) && conf < 0.60) return false;
    }
    return true;
  }

  /**
   * Merge newly aligned acoustic lines into current timeline:
   * - Never overwrites human-verified / manual lines
   * - Applies quality-aware gate so noisy alignments never worsen existing predictions
   * - Feeds verified lines back into `learner` and re-predicts upcoming unverified lines
   * - Prevents visible backward highlighting jumps if refining the currently playing line
   */
  function mergeAcousticRefinement(currentLines = [], incomingLines = [], { audibleMs = 0, learner = null } = {}) {
    const activeLearner = learner instanceof RecordingCadenceLearner ? learner : null;
    const merged = currentLines.slice();
    let updatedCount = 0;

    for (let i = 0; i < merged.length; i += 1) {
      const prev = merged[i];
      const inc = incomingLines[i];
      if (!inc) continue;
      if (prev?.verifiedByHuman || prev?.timingState === 'manual') continue;

      const incTrusted = !inc.fallbackToLine && Array.isArray(inc.words) && inc.words.length > 0 && inc.provenance !== 'predictive-cadence' && inc.provenance !== 'predictive-chorus-prior';
      if (!incTrusted || !shouldAcceptAcousticRefinement(prev, inc)) {
        // Keep existing prediction if incoming acoustic pass failed quality gate
        continue;
      }

      const nextLine = {
        ...prev,
        ...inc,
        id: prev?.id || inc.id || `line-${i + 1}`,
        text: prev?.text || inc.text || '', // Preserve user's authoritative lyric text
        timingState: inc.cacheHit ? 'cached' : 'verified',
        predicted: false,
        verified: true,
        fallbackToLine: false,
        words: inc.words.map((w, wIdx) => {
          const prevW = prev?.words?.[wIdx];
          let ws = Math.round(Number(w.startMs) || 0);
          let we = Math.max(ws + 20, Math.round(Number(w.endMs) || ws + 60));
          // Anti-jump guard: never yank the currently highlighted word backward while audible playhead is on it
          if (
            prevW &&
            Number.isFinite(audibleMs) &&
            audibleMs >= (Number(prev?.startMs) || 0) &&
            audibleMs <= (Number(prev?.endMs) || 0) &&
            audibleMs >= Number(prevW.startMs) &&
            ws > audibleMs
          ) {
            ws = Math.round(Math.min(audibleMs, prevW.startMs));
            if (we < ws + 20) we = ws + 20;
          }
          return {
            ...w,
            wordId: prevW?.wordId || `${prev?.id || inc.id || `line-${i + 1}`}:w${wIdx}`,
            text: prevW?.text || w.text,
            startMs: ws,
            endMs: we,
            predicted: false,
            verified: true,
            timingState: inc.cacheHit ? 'cached' : 'verified'
          };
        })
      };

      merged[i] = nextLine;
      updatedCount += 1;

      if (activeLearner) {
        const nxt = merged[i + 1];
        activeLearner.observeLine(nextLine, nxt?.startMs ?? null);
      }
    }

    // Re-predict upcoming still-predicted lines using newly learned cadence/chorus priors
    if (updatedCount > 0 && activeLearner) {
      for (let i = 0; i < merged.length; i += 1) {
        const ln = merged[i];
        if (!ln || ln.verified || ln.verifiedByHuman || ln.timingState === 'manual' || ln.timingState === 'verified' || ln.timingState === 'cached') {
          continue;
        }
        if (Number.isFinite(audibleMs) && (Number(ln.endMs) || 0) < audibleMs - 200) continue;
        const nxt = merged[i + 1];
        merged[i] = predictLineWordTimings({ ...ln, lineIdx: i }, nxt?.startMs ?? null, activeLearner);
      }
    }

    return { lines: merged, updatedCount };
  }

  const api = {
    estimateSyllableWeight,
    countWordSyllables,
    normalizePhraseKey,
    RecordingCadenceLearner,
    predictLineWordTimings,
    predictTrackWordTimings,
    shouldAcceptAcousticRefinement,
    mergeAcousticRefinement
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.__retuneSyllablePredictor = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
