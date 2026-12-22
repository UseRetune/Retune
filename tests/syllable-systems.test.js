'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { SyllableAlignerManager } = require('../src/core/syllable-aligner-manager');
const { AudioMapManager, AUDIO_MAP_SCHEMA, AUDIO_MAP_SCHEMA_V2, validateAudioMap, exportExchangeSafeMap } = require('../src/core/audio-map-manager');
const { ResonanceModelManager, MAX_MODEL_DOWNLOAD_BYTES } = require('../src/core/resonance-model-manager');
const { RetuneMediaClock } = require('../src/runtime/retune-media-clock');
const { VALID_LIVING_LYRICS_STYLES, normalizeStyle, normalizeLyricsInput, resolveActiveLyricFrame } = require('../src/runtime/retune-living-lyrics');
const { BUILTIN_EXPERIENCES, listBuiltinExperiences } = require('../src/core/experience-schema');
const { ENVIRONMENT_PRESETS, applyEnvironmentPreset } = require('../src/core/environment-schema');
const { makeDefaultLyricsAppearance, normalizeLyricsAppearance } = require('../src/core/layout-schema');

const REPO_ROOT = path.resolve(__dirname, '..');

function mkTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('SyllableAlignerManager: key isolation, cached read, buffered honesty & regional preservation', async () => {
  const userData = mkTmp('retune-syl-al-');
  try {
    const mgr = new SyllableAlignerManager(userData);
    const lines = [
      { id: 'l1', startMs: 1000, endMs: 3000, text: 'hello world' },
      { id: 'l2', startMs: 12000, endMs: 14000, text: 'future line not played yet' }
    ];

    const k1 = mgr.computeCacheKey({ recordingId: 'rec-1', recordingVersion: 'album', lines, vocalSource: 'separated-vocals' });
    const k2 = mgr.computeCacheKey({ recordingId: 'rec-1', recordingVersion: 'live', lines, vocalSource: 'separated-vocals' });
    const k3 = mgr.computeCacheKey({ recordingId: 'rec-1', recordingVersion: 'album', lines, vocalSource: 'original-mix' });
    assert.notEqual(k1.key, k2.key);
    assert.notEqual(k1.key, k3.key);

    // Buffered mode up to 5000ms must NEVER mark 12000ms future line as aligned
    const buffered = await mgr.align({
      keyParams: { recordingId: 'rec-1', recordingVersion: 'album', vocalSource: 'separated-vocals' },
      lines,
      mode: 'buffered',
      analyzedUpToMs: 5000,
      alignFn: async ({ lines: inLines }) => ({
        ok: true,
        modelId: 'wav2vec2-base-960h',
        audioDurationMs: 15000,
        lines: inLines.map((l) => ({
          ...l,
          confidence: 0.91,
          fallbackToLine: false,
          words: [
            { text: 'hello', startMs: l.startMs, endMs: l.startMs + 400, confidence: 0.9 },
            { text: 'world', startMs: l.startMs + 450, endMs: l.endMs, confidence: 0.92 }
          ]
        }))
      })
    });
    assert.equal(buffered.lines[0].analyzed, true);
    assert.equal(buffered.lines[0].words.length, 2);
    assert.equal(buffered.lines[1].analyzed, false);
    assert.equal(buffered.lines[1].fallbackToLine, true);
    assert.equal(buffered.lines[1].words.length, 0);

    // Human verification on line 0 must survive regional-reanalyze covering [0, 15000]
    buffered.lines[0].verifiedByHuman = true;
    buffered.lines[0].words[0].startMs = 1111;
    const reg = await mgr.align({
      keyParams: { recordingId: 'rec-1', recordingVersion: 'album', vocalSource: 'separated-vocals' },
      lines,
      mode: 'regional-reanalyze',
      regionStartMs: 0,
      regionEndMs: 15000,
      existingLines: buffered.lines,
      alignFn: async ({ lines: inLines }) => ({
        ok: true,
        modelId: 'wav2vec2-base-960h',
        audioDurationMs: 15000,
        lines: inLines.map((l) => ({
          ...l,
          confidence: 0.88,
          fallbackToLine: false,
          words: [{ text: 'realigned', startMs: l.startMs + 50, endMs: l.endMs - 50, confidence: 0.88 }]
        }))
      })
    });
    assert.equal(reg.lines[0].verifiedByHuman, true);
    assert.equal(reg.lines[0].words[0].startMs, 1111);
    assert.equal(reg.lines[1].analyzed, true);
    assert.equal(reg.lines[1].words[0].text, 'realigned');

    // Cache hit retrieval
    const hit = mgr.getCachedAlignment({ recordingId: 'rec-1', recordingVersion: 'album', lines, vocalSource: 'separated-vocals' });
    assert.equal(hit?.cacheHit, true);
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('AudioMap v2: backward compatibility with v1, polyphonic lyricTiming lanes, and privacy-safe exchange export', () => {
  const userData = mkTmp('retune-syl-am-');
  try {
    const mgr = new AudioMapManager(userData);
    const v1Map = {
      schema: AUDIO_MAP_SCHEMA,
      schemaVersion: 1,
      id: 'legacy-v1',
      recording: { providerId: 'ytm-1', title: 'Track', artist: 'Singer', durationMs: 180000, versionKind: 'album' },
      participants: [{ id: 'p1', displayName: 'Singer' }],
      annotations: [{ id: 'a1', kind: 'vocal', participantId: 'p1', startMs: 0, endMs: 5000, roles: ['lead-vocal'] }]
    };
    const savedV1 = mgr.saveMap(v1Map);
    assert.equal(savedV1.schema, 'retune.audiomap.v1');

    const v2Map = {
      schema: AUDIO_MAP_SCHEMA_V2,
      schemaVersion: 2,
      id: 'poly-duet-v2',
      recording: { providerId: 'ytm-2', title: 'Duet Track', artist: 'A & B', durationMs: 200000, versionKind: 'album' },
      participants: [
        { id: 'singer-a', displayName: 'Singer A' },
        { id: 'singer-b', displayName: 'Singer B' }
      ],
      annotations: [],
      lyricTiming: {
        version: 2,
        lanes: [
          {
            id: 'lane-a',
            participantId: 'singer-a',
            laneKind: 'lead',
            label: 'Singer A',
            lines: [
              {
                id: 'ln-1',
                startMs: 1000,
                endMs: 4000,
                text: 'Singing together now',
                confidence: 0.91,
                verifiedByHuman: true,
                words: [
                  { text: 'Singing', startMs: 1000, endMs: 1800, confidence: 0.93, syllables: [{ text: 'Sing', startMs: 1000, endMs: 1350 }, { text: 'ing', startMs: 1350, endMs: 1800 }] }
                ]
              }
            ]
          },
          {
            id: 'lane-b',
            participantId: 'singer-b',
            laneKind: 'harmony',
            label: 'Singer B',
            lines: [
              { id: 'ln-2', startMs: 1200, endMs: 3900, text: 'Harmony beneath', confidence: 0.84, words: [] }
            ]
          }
        ]
      }
    };
    const resV2 = validateAudioMap(v2Map);
    assert.equal(resV2.ok, true);
    assert.equal(resV2.map.schema, 'retune.audiomap.v2');
    assert.equal(resV2.map.lyricTiming.lanes.length, 2);

    const safeTimingOnly = exportExchangeSafeMap(resV2.map, { includeLyricText: false });
    assert.equal(safeTimingOnly.lyricTiming.timingOnly, true);
    assert.equal(safeTimingOnly.lyricTiming.lanes[0].lines[0].text, '');
    assert.ok(safeTimingOnly.lyricTiming.lanes[0].lines[0].textHash.length > 8);
    assert.equal(safeTimingOnly.lyricTiming.lanes[0].lines[0].words[0].startMs, 1000);
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('RetuneMediaClock 2.0: subtracts active neural pipeline latency + lyric offset and snaps on seek', () => {
  let fakePerf = 1000;
  let fakeLatency = 85;
  const clk = new RetuneMediaClock({
    nowFn: () => fakePerf,
    latencyFn: () => fakeLatency
  });
  clk.setLyricOffsetMs(50);
  clk.syncSnapshot({ trackKey: 't1', status: 'playing', positionMs: 10000, durationMs: 200000, playbackRate: 1.0 });
  assert.equal(clk.nowAudibleMs(), 10000 - 85 - 50);

  fakePerf += 500;
  assert.equal(clk.nowAudibleMs(), 10500 - 85 - 50);

  // Instant bypass removes neural delay cleanly
  fakeLatency = 0;
  assert.equal(clk.nowAudibleMs(), 10500 - 50);

  // Seek snaps cleanly
  clk.seekReset(45000);
  assert.equal(clk.nowAudibleMs(), 45000 - 50);
});

test('LivingLyrics & Syllable Experience/Environment validate cleanly across all 6 styles', () => {
  assert.equal(VALID_LIVING_LYRICS_STYLES.size, 6);
  for (const s of ['liquid-fill', 'kinetic-typography', 'vocal-bloom', 'spectral-ink', 'phonetic-flow', 'polyphonic-duet']) {
    assert.equal(normalizeStyle(s), s);
  }
  const merged = normalizeLyricsInput({
    lanes: [
      { id: 'l1', participantId: 'a', label: 'A', lines: [{ startMs: 1000, endMs: 3000, text: 'one', words: [{ text: 'one', startMs: 1000, endMs: 2000 }] }] },
      { id: 'l2', participantId: 'b', label: 'B', lines: [{ startMs: 1500, endMs: 3500, text: 'two', fallbackToLine: true, words: [] }] }
    ]
  });
  assert.equal(merged.length, 2);
  const frame = resolveActiveLyricFrame(merged, 1600);
  assert.deepEqual(frame.activeLineIndices, [0, 1]); // Both polyphonic lines active simultaneously!
  assert.equal(frame.activeWords.length, 1);
  assert.equal(frame.activeWords[0].word.text, 'one');

  // Lyrics appearance schema includes livingStyle safely
  const defLyr = makeDefaultLyricsAppearance();
  assert.equal(VALID_LIVING_LYRICS_STYLES.has(defLyr.livingStyle), true);
  assert.equal(normalizeLyricsAppearance({ livingStyle: 'phonetic-flow' }).livingStyle, 'phonetic-flow');

  // 12 built-in Experiences (including 4 Transcendence signature experiences) & Environment
  const exps = listBuiltinExperiences();
  assert.equal(exps.length, 12);
  assert.ok(BUILTIN_EXPERIENCES.syllable);
  assert.ok(ENVIRONMENT_PRESETS['syllable-aurora']);
  assert.equal(applyEnvironmentPreset('syllable-aurora').presetId, 'syllable-aurora');
});

test('ResonanceModelManager supports 1 GiB safe cap and preserves 5 bundled MIT models', () => {
  assert.equal(MAX_MODEL_DOWNLOAD_BYTES, 1024 * 1024 * 1024);
  const userData = mkTmp('retune-syl-mm-');
  try {
    const mm = new ResonanceModelManager(REPO_ROOT, userData);
    const list = mm.listModels();
    assert.equal(list.filter((m) => m.sourceKind === 'bundled-mit').length, 5);
    const sota = list.filter((m) => m.sourceKind === 'curated-sota');
    assert.ok(sota.length >= 5, `expected at least 5 curated-sota models, got ${sota.length}`);
    assert.ok(sota.every((m) => m.codeLicense && m.weightLicense && m.qualityTier));
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
