'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  parseLrc,
  exportLrc,
  parseEnhancedLrc,
  exportEnhancedLrc,
  parseTtml,
  exportTtml,
  audioMapV2ToLyricsLines,
  lyricsLinesToAudioMapV2,
  compareLyricVersions,
  solveLrclibPowChallenge,
  publishToLrclib,
  analyzeTimingAndTextHealth,
  LyricsVersionStore,
  AutonomousContributionManager,
  sanitizeContributionPayload
} = require('../src/core/lyrics-intelligence');

test('FORESIGHT LRC, Enhanced LRC, TTML, and AudioMap v2 round-trip including Hebrew RTL & XML escaping', () => {
  const lines = [
    {
      id: 'l1',
      startMs: 1200,
      endMs: 3600,
      text: 'Hello & "world"',
      participantId: 'lead',
      fallbackToLine: false,
      words: [
        { text: 'Hello', startMs: 1200, endMs: 1900 },
        { text: '&', startMs: 1900, endMs: 2200 },
        { text: '"world"', startMs: 2200, endMs: 3600 }
      ]
    },
    {
      id: 'l2',
      startMs: 4000,
      endMs: 6500,
      text: 'שלום עולם',
      participantId: 'harmony',
      fallbackToLine: true,
      words: []
    }
  ];

  // LRC
  const lrc = exportLrc(lines);
  const pLrc = parseLrc(lrc);
  assert.equal(pLrc.length, 2);
  assert.equal(pLrc[0].text, 'Hello & "world"');
  assert.equal(pLrc[1].text, 'שלום עולם');

  // Enhanced LRC
  const elrc = exportEnhancedLrc(lines);
  const pElrc = parseEnhancedLrc(elrc);
  assert.equal(pElrc.length, 2);
  assert.equal(pElrc[0].words.length, 3);
  assert.equal(pElrc[0].words[0].startMs, 1200);

  // TTML (XML escaping & agent metadata)
  const ttml = exportTtml(lines, { title: 'Test <Song>', artist: 'A & B', language: 'he' });
  const pTtml = parseTtml(ttml);
  assert.equal(pTtml.length, 2);
  assert.equal(pTtml[0].text, 'Hello & "world"');
  assert.equal(pTtml[0].words.length, 3);
  assert.equal(pTtml[1].participantId, 'harmony');
  assert.equal(pTtml[1].text, 'שלום עולם');

  // AudioMap v2
  const map = lyricsLinesToAudioMapV2(lines, { title: 'Test', artist: 'Artist', durationMs: 9000 });
  assert.equal(map.schema, 'retune.audiomap.v2');
  assert.equal(map.lyricTiming.lanes.length, 2);
  const round = audioMapV2ToLyricsLines(map);
  assert.equal(round.length, 2);
  assert.equal(round[1].text, 'שלום עולם');
});

test('FORESIGHT official LRCLIB PoW solver produces valid SHA-256 token and publish enforces rights check', async () => {
  const prefix = 'RetuneTestPrefix';
  const target = '000FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF';
  const res = solveLrclibPowChallenge(prefix, target);
  const verify = crypto.createHash('sha256').update(`${prefix}${res.nonce}`, 'utf8').digest('hex');
  assert.equal(res.token, `${prefix}:${res.nonce}`);
  assert.equal(res.hashHex, verify);
  assert.ok(verify <= target.toLowerCase());

  await assert.rejects(
    () => publishToLrclib({ trackName: 'Song', artistName: 'Artist', duration: 180, plainLyrics: 'hi', rightsConfirmed: false }),
    /rights/i
  );
  const dry = await publishToLrclib({ trackName: 'Song', artistName: 'Artist', duration: 180, plainLyrics: 'hi', rightsConfirmed: true, dryRun: true });
  assert.equal(dry.ok, true);
  assert.equal(dry.dryRun, true);
});

test('FORESIGHT LyricsVersionStore protects user-pinned versions and supports restoreOriginalVersion', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-lvs-'));
  try {
    const store = new LyricsVersionStore(tmp);
    const orig = store.saveSelectedVersion('ytm:abc', { source: 'lrclib', label: 'Orig', lines: [{ startMs: 0, text: 'orig line' }] });
    assert.equal(orig.ok, true);

    const pinned = store.saveSelectedVersion('ytm:abc', { source: 'manual-studio', label: 'Manual', lines: [{ startMs: 0, text: 'edited line' }] }, { userExplicit: true });
    assert.equal(pinned.ok, true);

    // Non-explicit auto overwrite must be blocked!
    const blocked = store.saveSelectedVersion('ytm:abc', { source: 'lrclib', label: 'Overwrite', lines: [{ startMs: 0, text: 'auto' }] }, { userExplicit: false });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.protected, true);
    assert.equal(store.getSelectedVersion('ytm:abc').label, 'Manual');

    const restored = store.restoreOriginalVersion('ytm:abc');
    assert.equal(restored.label, 'Orig');

    const cmp = compareLyricVersions([{ startMs: 0, text: 'hello world' }], [{ startMs: 250, text: 'hello Retune world' }]);
    assert.equal(cmp.meanTimingDeltaMs, 250);
    assert.ok(cmp.textSimilarity > 0.5 && cmp.textSimilarity < 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('FORESIGHT AutonomousContributionManager enforces opt-in, quality gates, hallucination rejection, dedup, withdrawal, and privacy sanitization', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-acm-'));
  try {
    const mgr = new AutonomousContributionManager(tmp);
    assert.equal(mgr.getState().config.enabled, false);

    const goodLines = [
      { id: '1', startMs: 1000, endMs: 3000, text: 'verse one line', confidence: 0.8, verified: true, words: [{ text: 'verse', startMs: 1000, endMs: 1500 }] },
      { id: '2', startMs: 3500, endMs: 5500, text: 'verse two line', confidence: 0.78, verified: true, words: [{ text: 'verse', startMs: 3500, endMs: 4000 }] }
    ];

    // Disabled by default -> refused
    assert.equal(mgr.queueForReview({ trackName: 'S', artistName: 'A', durationSec: 180, coveragePct: 90, meanConfidence: 0.8, lines: goodLines }).ok, false);

    mgr.updateConfig({ enabled: true, mode: 'review-before-publish', rightsAttestation: true });

    // Predicted-only -> refused
    const predLines = [{ id: '1', startMs: 0, endMs: 2000, text: 'guess', predicted: true, verified: false }];
    assert.equal(mgr.queueForReview({ trackName: 'S', artistName: 'A', durationSec: 180, coveragePct: 90, meanConfidence: 0.8, lines: predLines }).ok, false);

    // Repetitive hallucination -> refused
    const hallLines = Array.from({ length: 6 }, (_, i) => ({ id: `${i}`, startMs: i * 1000, endMs: i * 1000 + 800, text: 'Thank you for watching', verified: true }));
    assert.equal(mgr.queueForReview({ trackName: 'S', artistName: 'A', durationSec: 180, coveragePct: 90, meanConfidence: 0.8, lines: hallLines }).ok, false);

    // Valid contribution queues cleanly and strips forbidden private keys
    const q = mgr.queueForReview({
      trackName: 'Song',
      artistName: 'Artist',
      durationSec: 180,
      coveragePct: 90,
      meanConfidence: 0.8,
      lines: goodLines,
      mono: [1, 2, 3],
      accessToken: 'secret-tok',
      wavPath: 'C:\\secret\\song.wav'
    });
    assert.equal(q.ok, true);
    assert.equal(q.item.mono, undefined);
    assert.equal(q.item.accessToken, undefined);
    assert.equal(q.item.wavPath, undefined);

    const pub = mgr.markPublished(q.item, { status: 201 });
    assert.equal(pub.status, 'published');
    // Duplicate rejected after publish
    assert.equal(mgr.queueForReview({ trackName: 'Song', artistName: 'Artist', durationSec: 180, coveragePct: 90, meanConfidence: 0.8, lines: goodLines }).ok, false);

    const wd = mgr.withdrawContribution(pub.id, 'Testing withdraw');
    assert.equal(wd.ok, true);
    assert.equal(mgr.getState().withdrawn.length, 1);

    const health = analyzeTimingAndTextHealth(
      [{ startMs: 1000, endMs: 800, text: 'bad order', anchorDriftMs: 650, anchorWarning: true }],
      { transcribedLines: [{ startMs: 1200, text: 'completely different lyrics here' }] }
    );
    assert.ok(health.errorCount >= 1 && health.warningCount >= 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
