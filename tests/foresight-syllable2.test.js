'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { RetuneMediaClock } = require('../src/runtime/retune-media-clock');
const {
  estimateSyllableWeight,
  RecordingCadenceLearner,
  predictLineWordTimings,
  predictTrackWordTimings,
  mergeAcousticRefinement
} = require('../src/core/syllable-predictor');
const {
  SYLLABLE_CACHE_SCHEMA,
  SyllableAlignerManager
} = require('../src/core/syllable-aligner-manager');

test('FORESIGHT RetuneMediaClock scales pipeline delay for Nightcore/Daycore and supports seek pre-roll', () => {
  let nowMs = 0;
  let latMs = 469;
  const clk = new RetuneMediaClock({ nowFn: () => nowMs, latencyFn: () => latMs });

  // Normal 1.0x
  clk.syncSnapshot({ trackKey: 't1', status: 'playing', positionMs: 10000, durationMs: 180000, playbackRate: 1.0, explicitSeek: true });
  assert.equal(Math.round(clk.nowAudibleMs()), 10000 - 469);

  // Nightcore 1.25x scales wall-clock latency to recording-relative delay
  clk.syncSnapshot({ trackKey: 't1', status: 'playing', positionMs: 10000, durationMs: 180000, playbackRate: 1.25, explicitSeek: true });
  assert.equal(Math.round(clk.getState().effectiveDelayMs), Math.round(469 * 1.25));
  assert.equal(Math.round(clk.nowAudibleMs()), Math.round(10000 - 469 * 1.25));

  // Daycore 0.80x
  clk.syncSnapshot({ trackKey: 't1', status: 'playing', positionMs: 10000, durationMs: 180000, playbackRate: 0.8, explicitSeek: true });
  assert.equal(Math.round(clk.getState().effectiveDelayMs), Math.round(469 * 0.8));

  // Word click-to-seek pre-roll + exactAudibleTarget avoids backward snap
  clk.setWordSeekPreRollMs(120);
  const tgt = clk.computeSeekTargetMs(15500);
  assert.equal(tgt, 15380);
  assert.equal(clk.seekReset(tgt, { exactAudibleTarget: true }), 15380);
});

test('FORESIGHT SyllablePredictor distinguishes syllable weights, stays strictly inside authoritative bounds, and learns repeated choruses', () => {
  const shortFn = estimateSyllableWeight('the');
  const longWord = estimateSyllableWeight('extraordinary', { isPhraseFinal: true });
  assert.ok(longWord.weight > shortFn.weight * 4, `expected heavy word > 4x function word (${longWord.weight} vs ${shortFn.weight})`);

  const heWeight = estimateSyllableWeight('שָׁלוֹם');
  assert.ok(heWeight.syllables >= 2);

  const learner = new RecordingCadenceLearner();
  const coldLine = predictLineWordTimings({ id: 'l1', startMs: 10000, endMs: 14000, text: 'I remember every moment of love' }, 14000, learner);
  assert.equal(coldLine.predicted, true);
  assert.equal(coldLine.verified, false);
  assert.equal(coldLine.timingState, 'predicted');
  assert.equal(coldLine.provenance, 'predictive-cadence');
  assert.ok(coldLine.words[0].startMs >= 10000);
  assert.ok(coldLine.words[coldLine.words.length - 1].endMs <= 14000);
  for (let i = 1; i < coldLine.words.length; i += 1) {
    assert.ok(coldLine.words[i].startMs >= coldLine.words[i - 1].endMs, 'words must remain strictly monotonic');
  }

  // Observe a verified chorus line with a distinct fast pickup & held final word
  const chorusVerified = {
    id: 'c1',
    startMs: 20000,
    endMs: 24000,
    text: 'I remember every moment of love',
    provenance: 'verified-neural-ctc',
    timingState: 'verified',
    verified: true,
    fallbackToLine: false,
    words: [
      { text: 'I', startMs: 20040, endMs: 20200 },
      { text: 'remember', startMs: 20200, endMs: 20800 },
      { text: 'every', startMs: 20800, endMs: 21200 },
      { text: 'moment', startMs: 21200, endMs: 21700 },
      { text: 'of', startMs: 21700, endMs: 21880 },
      { text: 'love', startMs: 21880, endMs: 23400 }
    ]
  };
  assert.equal(learner.observeLine(chorusVerified, 24000), true);

  // Predict repeated chorus at 40s — must use learned chorus prior!
  const chorusPred = predictLineWordTimings({ id: 'c2', startMs: 40000, endMs: 44000, text: 'I remember every moment of love!' }, 44000, learner);
  assert.equal(chorusPred.provenance, 'predictive-chorus-prior');
  assert.equal(chorusPred.verified, false);
  assert.ok(chorusPred.words[chorusPred.words.length - 1].endMs <= 44000);
});

test('FORESIGHT mergeAcousticRefinement prevents backward highlight jumps and preserves manual lines', () => {
  const learner = new RecordingCadenceLearner();
  const base = predictTrackWordTimings([
    { id: 'l1', startMs: 1000, endMs: 4000, text: 'one two three four' },
    { id: 'l2', startMs: 5000, endMs: 8000, text: 'five six seven eight' },
    { id: 'l3', startMs: 9000, endMs: 12000, text: 'one two three four' }
  ], learner);
  base[1].verifiedByHuman = true;
  base[1].timingState = 'manual';
  const manualWordsBefore = JSON.stringify(base[1].words);

  const incoming = [
    {
      id: 'l1', startMs: 1000, endMs: 4000, text: 'wrong text ignored',
      confidence: 0.72, fallbackToLine: false, provenance: 'verified-neural-ctc',
      words: [
        { text: 'one', startMs: 1050, endMs: 1500 },
        { text: 'two', startMs: 2400, endMs: 2800 }, // later than audibleMs=2100 -> must NOT yank backward!
        { text: 'three', startMs: 2800, endMs: 3200 },
        { text: 'four', startMs: 3200, endMs: 3800 }
      ]
    },
    { id: 'l2', startMs: 5000, endMs: 8000, text: 'overwrite attempt', confidence: 0.99, fallbackToLine: false, words: [{ text: 'bad', startMs: 5000, endMs: 5500 }] },
    null
  ];
  const prevW2Start = base[0].words[1].startMs;
  const merged = mergeAcousticRefinement(base, incoming, { audibleMs: Math.max(2100, prevW2Start + 50), learner });
  assert.equal(merged.updatedCount, 1);
  assert.equal(merged.lines[0].text, 'one two three four'); // Authoritative text preserved!
  assert.equal(merged.lines[0].timingState, 'verified');
  assert.ok(merged.lines[0].words[1].startMs <= prevW2Start, 'anti-jump guard must prevent pulling active word later/backward');
  assert.equal(JSON.stringify(merged.lines[1].words), manualWordsBefore); // Manual line untouched!
  assert.equal(merged.lines[2].provenance, 'predictive-chorus-prior'); // Upcoming repeat updated!
});

test('FORESIGHT SyllableAlignerManager v2 never persists predictions as verified and preserves analyzedRegions', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-syl2-'));
  try {
    const mgr = new SyllableAlignerManager(tmp, null);
    const kp = { recordingId: 'rec-1', lines: [{ startMs: 0, endMs: 4000, text: 'hello world' }, { startMs: 5000, endMs: 9000, text: 'future line' }] };
    const saved = mgr.saveCachedAlignment(kp, {
      modelId: 'wav2vec2-base-960h',
      analysisMode: 'buffered',
      audioDurationMs: 10000,
      coveragePct: 50,
      meanConfidence: 0.65,
      lines: [
        {
          id: 'line-1', startMs: 0, endMs: 4000, text: 'hello world', confidence: 0.65,
          fallbackToLine: false, provenance: 'verified-neural-ctc', timingState: 'verified',
          words: [{ text: 'hello', startMs: 100, endMs: 600, confidence: 0.68 }, { text: 'world', startMs: 620, endMs: 1200, confidence: 0.62 }]
        },
        {
          id: 'line-2', startMs: 5000, endMs: 9000, text: 'future line', confidence: 0.25,
          predicted: true, timingState: 'predicted', fallbackToLine: false,
          words: [{ text: 'future', startMs: 5100, endMs: 6000 }, { text: 'line', startMs: 6020, endMs: 7000 }]
        }
      ]
    });
    assert.equal(saved.schema, SYLLABLE_CACHE_SCHEMA);
    assert.equal(saved.lines[0].analyzed, true);
    assert.equal(saved.lines[0].timingState, 'verified');
    assert.equal(saved.lines[1].analyzed, false);
    assert.equal(saved.lines[1].words.length, 0); // Prediction NEVER cached as verified!
    assert.equal(saved.analyzedRegions.length, 1);

    const hit = mgr.getCachedAlignment(kp);
    assert.equal(hit.cacheHit, true);
    assert.equal(hit.schema, SYLLABLE_CACHE_SCHEMA);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
