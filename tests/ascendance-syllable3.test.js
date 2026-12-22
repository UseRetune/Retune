'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RecordingCadenceLearner,
  predictLineWordTimings,
  shouldAcceptAcousticRefinement,
  mergeAcousticRefinement
} = require('../src/core/syllable-predictor');

test('ASCENDANCE SYLLABLE 3.0 quality gate rejects degenerate, drifted, and low-confidence refinements', () => {
  const pred = predictLineWordTimings({ id: 'l1', startMs: 1000, endMs: 4000, text: 'one two three four five' });

  // Low confidence rejected
  assert.equal(shouldAcceptAcousticRefinement(pred, {
    ...pred,
    confidence: 0.25,
    provenance: 'verified-neural-ctc',
    words: pred.words.map((w) => ({ ...w }))
  }), false);

  // High anchor drift rejected
  assert.equal(shouldAcceptAcousticRefinement(pred, {
    ...pred,
    confidence: 0.72,
    anchorDriftMs: 520,
    provenance: 'verified-neural-ctc',
    words: pred.words.map((w) => ({ ...w }))
  }), false);

  // Collapsed word durations rejected (>40% < 35ms)
  assert.equal(shouldAcceptAcousticRefinement(pred, {
    ...pred,
    confidence: 0.75,
    provenance: 'verified-neural-ctc',
    words: pred.words.map((w, i) => ({ ...w, startMs: 1000 + i * 20, endMs: 1000 + i * 20 + 18 }))
  }), false);

  // Valid clean CTC alignment accepted
  const good = {
    ...pred,
    confidence: 0.78,
    anchorDriftMs: 45,
    provenance: 'verified-neural-ctc',
    words: [
      { text: 'one', startMs: 1020, endMs: 1500, confidence: 0.8 },
      { text: 'two', startMs: 1520, endMs: 2020, confidence: 0.8 },
      { text: 'three', startMs: 2040, endMs: 2620, confidence: 0.8 },
      { text: 'four', startMs: 2640, endMs: 3200, confidence: 0.8 },
      { text: 'five', startMs: 3220, endMs: 3860, confidence: 0.8 }
    ]
  };
  assert.equal(shouldAcceptAcousticRefinement(pred, good), true);

  // mergeAcousticRefinement keeps predicted line when incoming fails quality gate
  const badRes = mergeAcousticRefinement([pred], [{ ...pred, confidence: 0.18, provenance: 'verified-neural-ctc' }]);
  assert.equal(badRes.updatedCount, 0);
  assert.equal(badRes.lines[0].timingState, 'predicted');

  // mergeAcousticRefinement accepts clean alignment and updates state honestly
  const goodRes = mergeAcousticRefinement([pred], [good]);
  assert.equal(goodRes.updatedCount, 1);
  assert.equal(goodRes.lines[0].timingState, 'verified');
});

test('ASCENDANCE RecordingCadenceLearner ignores low-confidence or drifted lines', () => {
  const learner = new RecordingCadenceLearner();
  const lowConf = {
    startMs: 1000,
    endMs: 4000,
    text: 'hello world tonight',
    confidence: 0.35,
    provenance: 'verified-neural-ctc',
    words: [
      { text: 'hello', startMs: 1500, endMs: 2000 },
      { text: 'world', startMs: 2000, endMs: 2500 },
      { text: 'tonight', startMs: 2500, endMs: 3200 }
    ]
  };
  assert.equal(learner.observeLine(lowConf, 4000), false);
  assert.equal(learner.observedCount, 0);

  const highDrift = { ...lowConf, confidence: 0.88, anchorDriftMs: 360 };
  assert.equal(learner.observeLine(highDrift, 4000), false);
  assert.equal(learner.observedCount, 0);

  const trusted = { ...lowConf, confidence: 0.82, anchorDriftMs: 40 };
  assert.equal(learner.observeLine(trusted, 4000), true);
  assert.equal(learner.observedCount, 1);
});
