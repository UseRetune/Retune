'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  LRCLIB_USER_AGENT,
  TIMING_EXT_SCHEMA,
  parseLyricsfileYaml,
  exportLyricsfileYaml,
  parseRetuneTimingExtension,
  exportRetuneTimingExtension,
  validateTimingMap,
  autoDetectAndParseLyrics,
  resolveBestLyricsSource,
  searchLrclibCandidates,
  publishToLrclib,
  LyricsVersionStore,
  shiftLyricsTimings,
  sanitizeContributionPayload
} = require('../src/core/lyrics-intelligence');
const { RetuneMediaClock } = require('../src/runtime/retune-media-clock');
const { validateExternalUrl } = require('../src/plugins/playback-types');
const { ResonanceModelManager } = require('../src/core/resonance-model-manager');

const SAMPLE_LRCLIB_LYRICSFILE = `version: '1.0'
metadata:
  title: 'Never Gonna Give You Up'
  artist: 'Smash Mouth'
  album: 'Never Gonna Give You Up'
  duration_ms: 178000
  offset_ms: 100
  instrumental: false
  language: 'en'
lines:
- text: 'We''re no strangers to love'
  start_ms: 19220
  end_ms: 21504
  words:
  - text: 'We''re '
    start_ms: 19220
  - text: 'no '
    start_ms: 19485
  - text: 'strangers '
    start_ms: 19665
  - text: 'to '
    start_ms: 20295
  - text: love
    start_ms: 20510
- text: 'You know the rules'
  start_ms: 23240
  end_ms: 26000
  words:
  - text: 'You '
    start_ms: 23240
    end_ms: 23450
  - text: 'know '
    start_ms: 23457
    end_ms: 23780
  - text: 'the '
    start_ms: 23782
    end_ms: 23960
  - text: 'rules'
    start_ms: 23967
    end_ms: 24500
plain: |
  We're no strangers to love
  You know the rules
`;

test('parseLyricsfileYaml & exportLyricsfileYaml handle real LRCLIB v1.0 syntax and round-trip', () => {
  const parsed = parseLyricsfileYaml(SAMPLE_LRCLIB_LYRICSFILE);
  assert.equal(parsed.version, '1.0');
  assert.equal(parsed.metadata.title, 'Never Gonna Give You Up');
  assert.equal(parsed.hasWordSync, true);
  assert.equal(parsed.lines.length, 2);
  // offset_ms=100 applied cleanly
  assert.equal(parsed.lines[0].startMs, 19320);
  // escaped apostrophe '' decoded cleanly
  assert.equal(parsed.lines[0].text, "We're no strangers to love");
  assert.equal(parsed.lines[0].words[0].text, "We're");
  // missing word end_ms inferred monotonically from next word
  assert.equal(parsed.lines[0].words[0].startMs, 19320);
  assert.equal(parsed.lines[0].words[0].endMs, 19585);
  assert.equal(parsed.plain.includes("We're no strangers to love"), true);

  const exported = exportLyricsfileYaml(parsed.lines, {
    title: parsed.metadata.title,
    artist: parsed.metadata.artist,
    durationMs: 178000,
    language: 'en'
  });
  assert.match(exported, /^version: '1\.0'/m);
  assert.match(exported, /We''re no strangers to love/);
  assert.match(exported, /words:/);

  const reparsed = parseLyricsfileYaml(exported);
  assert.equal(reparsed.hasWordSync, true);
  assert.equal(reparsed.lines.length, 2);
  assert.equal(reparsed.lines[0].words.length, 5);
  assert.equal(reparsed.lines[0].startMs, 19320);
});

test('validateTimingMap enforces DoS limits, monotonicity, duration warnings, and timestamp bounds', () => {
  const normal = validateTimingMap([
    { id: 'l2', startMs: 5000, endMs: 7000, text: 'Second', words: [{ text: 'Sec', startMs: 5200, endMs: 5600 }, { text: 'ond', startMs: 5100, endMs: 5400 }] },
    { id: 'l1', startMs: 1000, endMs: 3000, text: 'First', words: [] }
  ], { expectedDurationMs: 4000 });
  assert.equal(normal.valid, true);
  assert.equal(normal.lines[0].text, 'First'); // sorted chronologically
  assert.equal(normal.lines[1].words[1].startMs >= normal.lines[1].words[0].startMs, true);
  assert.equal(normal.warnings.some((w) => /out-of-order/i.test(w)), true);
  assert.equal(normal.warnings.some((w) => /non-monotonic/i.test(w)), true);

  // Oversized duration warning (>15s past expected track duration)
  const overDur = validateTimingMap(
    [{ startMs: 10000, endMs: 60000, text: 'Late line', words: [] }],
    { expectedDurationMs: 20000 }
  );
  assert.equal(overDur.warnings.some((w) => /past track duration/i.test(w)), true);

  // Invalid negative / >6h timestamps rejected
  const badTs = validateTimingMap([
    { startMs: -100, endMs: 500, text: 'Neg', words: [] },
    { startMs: 25_000_000, endMs: 25_001_000, text: 'Huge', words: [] }
  ]);
  assert.equal(badTs.valid, false);
  assert.equal(badTs.errors.length >= 2, true);

  // Line count DoS cap (>4000 lines)
  const manyLines = Array.from({ length: 4005 }, (_, i) => ({ startMs: i * 100, endMs: i * 100 + 80, text: `L${i}`, words: [] }));
  const tooMany = validateTimingMap(manyLines);
  assert.equal(tooMany.valid, false);
  assert.equal(tooMany.errors.some((e) => /4000/.test(e)), true);

  // Oversized raw string (>2 MiB)
  const hugeYaml = 'a'.repeat(2 * 1024 * 1024 + 16);
  const hugeRes = autoDetectAndParseLyrics(hugeYaml);
  assert.equal(hugeRes.valid, false);
  assert.equal(hugeRes.errors.some((e) => /limit/i.test(e)), true);

  // Prototype pollution key rejection
  const polluted = JSON.parse('{"__proto__":{"polluted":true},"schema":"retune.lyrics-timing.v1","lines":[]}');
  const polRes = autoDetectAndParseLyrics(polluted);
  assert.equal(polRes.valid, false);
  assert.equal(polRes.format, 'invalid');
});

test('autoDetectAndParseLyrics detects all supported formats cleanly', () => {
  const lrclibRec = autoDetectAndParseLyrics({
    id: 3183699,
    hasWordSync: true,
    lyricsfile: SAMPLE_LRCLIB_LYRICSFILE,
    syncedLyrics: "[00:19.22] We're no strangers to love"
  });
  assert.equal(lrclibRec.format, 'lyricsfile-yaml');
  assert.equal(lrclibRec.syncType, 'word');
  assert.equal(lrclibRec.externalWordSync, true);

  const elrc = autoDetectAndParseLyrics('[00:01.00] <00:01.00>Hello <00:01.50>world');
  assert.equal(elrc.format, 'elrc');
  assert.equal(elrc.hasWordSync, true);

  const ttml = autoDetectAndParseLyrics(
    '<?xml version="1.0"?><tt><body><div><p begin="00:00:01.000" end="00:00:03.000"><span begin="00:00:01.000" end="00:00:01.600">Hello</span> <span begin="00:00:01.700" end="00:00:02.400">world</span></p></div></body></tt>'
  );
  assert.equal(ttml.format, 'ttml');
  assert.equal(ttml.hasWordSync, true);

  const lrc = autoDetectAndParseLyrics('[00:01.00] Hello world\n[00:04.00] Second line');
  assert.equal(lrc.format, 'lrc');
  assert.equal(lrc.syncType, 'line');

  const ext = exportRetuneTimingExtension(ttml.lines, { title: 'Test', artist: 'Artist', durationSec: 120, provenance: 'user-manual' });
  assert.equal(ext.schema, TIMING_EXT_SCHEMA);
  const parsedExt = parseRetuneTimingExtension(ext);
  assert.equal(parsedExt.lines[0].words.length, 2);
  const autoExt = autoDetectAndParseLyrics(JSON.stringify(ext));
  assert.equal(autoExt.format, 'retune-timing-v1');
  assert.equal(autoExt.hasWordSync, true);

  const audioMap = {
    schema: 'retune.audiomap.v2',
    lyricTiming: {
      lanes: [{
        id: 'lane-lead',
        participantId: 'lead',
        lines: [{ id: 'l1', startMs: 1000, endMs: 2500, text: 'Hi there', words: [{ text: 'Hi', startMs: 1000, endMs: 1500 }, { text: 'there', startMs: 1600, endMs: 2400 }] }]
      }]
    }
  };
  const amRes = autoDetectAndParseLyrics(JSON.stringify(audioMap));
  assert.equal(amRes.format, 'audiomap-v2');
  assert.equal(amRes.hasWordSync, true);

  const plain = autoDetectAndParseLyrics('Just plain lyric text\nSecond line');
  assert.equal(plain.format, 'plain');
  assert.equal(plain.syncType, 'plain');
  assert.equal(plain.hasWordSync, false);
});

test('resolveBestLyricsSource prioritizes manual > external word sync > cache > line sync and disables AI when external words exist', () => {
  const manual = { source: 'manual-studio', pinned: true, lines: [{ startMs: 0, endMs: 1000, text: 'Manual', words: [{ text: 'Manual', startMs: 0, endMs: 900 }] }] };
  const extWord = { id: 1, hasWordSync: true, lines: [{ startMs: 0, endMs: 1000, text: 'Ext', words: [{ text: 'Ext', startMs: 0, endMs: 900 }] }] };
  const cached = { coveragePct: 95, lines: [{ startMs: 0, endMs: 1000, text: 'Cache', words: [{ text: 'Cache', startMs: 0, endMs: 900 }] }] };
  const lineOnly = { id: 2, hasWordSync: false, lines: [{ startMs: 0, endMs: 1000, text: 'Line', fallbackToLine: true, words: [] }] };

  const r1 = resolveBestLyricsSource({ manualVersion: manual, externalCandidates: [extWord], cachedAlignment: cached, allowLocalAi: true });
  assert.equal(r1.sourceKind, 'manual-or-pinned');
  assert.equal(r1.shouldTriggerLocalAi, false);

  const r2 = resolveBestLyricsSource({ externalCandidates: [lineOnly, extWord], cachedAlignment: cached, allowLocalAi: true });
  assert.equal(r2.sourceKind, 'community-word-sync');
  assert.equal(r2.requiresLocalAi, false);
  assert.equal(r2.shouldTriggerLocalAi, false);

  const r3 = resolveBestLyricsSource({ externalCandidates: [lineOnly], cachedAlignment: cached, allowLocalAi: true });
  assert.equal(r3.sourceKind, 'cached-neural-alignment');
  assert.equal(r3.shouldTriggerLocalAi, false);

  const r4 = resolveBestLyricsSource({ externalCandidates: [lineOnly], allowLocalAi: true });
  assert.equal(r4.sourceKind, 'external-line-or-plain');
  assert.equal(r4.shouldTriggerLocalAi, true);
});

test('publishToLrclib & searchLrclibCandidates obey LRCLIB spec, PoW, Retry-After, and safety refusals (mocked only)', async () => {
  // Missing rightsConfirmed must throw
  await assert.rejects(() => publishToLrclib({
    trackName: 'Song',
    artistName: 'Artist',
    duration: 180,
    syncedLyrics: '[00:01.00] Hi',
    rightsConfirmed: false,
    fetchImpl: async () => { throw new Error('should not fetch'); }
  }), /rights confirmation/i);

  // Predicted-only lines must be refused
  await assert.rejects(() => publishToLrclib({
    trackName: 'Song',
    artistName: 'Artist',
    duration: 180,
    lines: [{ startMs: 1000, endMs: 2000, text: 'Pred', predicted: true, verified: false, verifiedByHuman: false, words: [{ text: 'Pred', startMs: 1000, endMs: 2000 }] }],
    rightsConfirmed: true,
    fetchImpl: async () => { throw new Error('should not fetch'); }
  }), /predicted-only/i);

  // Word-synced verified lines emit official lyricsfile YAML with X-Publish-Token & compliant UA
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/request-challenge')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ prefix: 'TESTPREFIX', target: 'ff'.repeat(32) })
      };
    }
    return { ok: true, status: 201, text: async () => '' };
  };
  const pubWord = await publishToLrclib({
    trackName: 'Song',
    artistName: 'Artist',
    duration: 180,
    lines: [{
      startMs: 1000,
      endMs: 2200,
      text: 'Hello world',
      verifiedByHuman: true,
      words: [{ text: 'Hello', startMs: 1000, endMs: 1500 }, { text: 'world', startMs: 1550, endMs: 2200 }]
    }],
    rightsConfirmed: true,
    fetchImpl: mockFetch
  });
  assert.equal(pubWord.ok, true);
  assert.equal(pubWord.format, 'lyricsfile-yaml');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.headers['User-Agent'], LRCLIB_USER_AGENT);
  assert.match(calls[1].init.headers['X-Publish-Token'], /^TESTPREFIX:\d+$/);
  const body = JSON.parse(calls[1].init.body);
  assert.match(body.lyricsfile, /^version: '1\.0'/m);
  assert.match(body.lyricsfile, /words:/);
  // Check PoW digest matches
  const [prefix, nonce] = calls[1].init.headers['X-Publish-Token'].split(':');
  const digest = crypto.createHash('sha256').update(`${prefix}${nonce}`, 'utf8').digest('hex');
  assert.equal(digest <= 'ff'.repeat(32), true);

  // Line-only publish omits lyricsfile and sends clean syncedLyrics
  const pubLine = await publishToLrclib({
    trackName: 'Song',
    artistName: 'Artist',
    duration: 180,
    syncedLyrics: '[00:01.00] Hello world',
    rightsConfirmed: true,
    dryRun: true
  });
  assert.equal(pubLine.format, 'lrc');
  assert.equal(pubLine.payload.lyricsfile, undefined);

  // searchLrclibCandidates surfaces Retry-After on 429
  await assert.rejects(() => searchLrclibCandidates({
    query: 'test',
    fetchImpl: async () => ({ ok: false, status: 429, headers: { get: (k) => (k === 'retry-after' ? '42' : null) } })
  }), /429.*42s/);
});

test('LyricsVersionStore persists, protects manual/pinned versions, and supports restore original & previous', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-fl-ver-'));
  try {
    const store = new LyricsVersionStore(dir);
    const key = 'youtube-music:abc123';
    const r1 = store.saveSelectedVersion(key, { source: 'lrclib', label: 'V1', lines: [{ startMs: 1000, endMs: 2000, text: 'V1' }] });
    assert.equal(r1.ok, true);

    const r2 = store.saveSelectedVersion(key, { source: 'manual-studio', label: 'Manual', pinned: true, lines: [{ startMs: 1000, endMs: 2000, text: 'Manual' }] }, { userExplicit: true });
    assert.equal(r2.ok, true);
    assert.equal(r2.canRestoreOriginal, true);
    assert.equal(r2.canRestorePrevious, true);

    // Non-explicit auto save must NOT overwrite pinned manual version
    const blocked = store.saveSelectedVersion(key, { source: 'lrclib', label: 'AutoOverwrite', lines: [{ startMs: 0, endMs: 1000, text: 'No' }] });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.protected, true);
    assert.equal(store.getSelectedVersion(key).label, 'Manual');

    const prev = store.restorePreviousVersion(key);
    assert.equal(prev.label, 'V1');
    const orig = store.restoreOriginalVersion(key);
    assert.equal(orig.label, 'V1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('validateExternalUrl & ResonanceModelManager block unsafe schemes and path traversal', async () => {
  assert.equal(validateExternalUrl('https://lrclib.net/docs'), 'https://lrclib.net/docs');
  assert.equal(validateExternalUrl('http://127.0.0.1:3000/test'), 'http://127.0.0.1:3000/test');
  assert.equal(validateExternalUrl('file:///C:/Windows/System32/cmd.exe'), null);
  assert.equal(validateExternalUrl('javascript:alert(1)'), null);
  assert.equal(validateExternalUrl('ms-msdt:/id PCWDiagnostic'), null);
  assert.equal(validateExternalUrl('https://user:pass@example.com/'), null);
  assert.equal(validateExternalUrl('https://example.com/\nfoo'), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-fl-mm-'));
  try {
    const mgr = new ResonanceModelManager(process.cwd(), dir);
    await assert.rejects(() => mgr.downloadModelFromUrl({
      url: 'https://example.com/model.onnx',
      id: '../evil',
      expectedSha256: 'a'.repeat(64)
    }), /Invalid model download identifier/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('RetuneMediaClock lyric offset: Earlier/Later semantics, +25ms step immunity, rate changes & canonical seek', () => {
  let fakeNow = 1000;
  let fakeLatency = 100;
  const clk = new RetuneMediaClock({ nowFn: () => fakeNow, latencyFn: () => fakeLatency });
  clk.syncSnapshot({ trackKey: 't1', status: 'playing', positionMs: 10000, durationMs: 180000, playbackRate: 1.0, explicitSeek: true });
  // Zero offset: audible = raw(10000) - latency(100) = 9900
  assert.equal(clk.nowAudibleMs(), 9900);

  // Negative offset (-125ms = Earlier): lyrics look ahead (+125ms)
  clk.setLyricOffsetMs(-125);
  assert.equal(clk.nowAudibleMs(), 10025);

  // Positive offset (+25ms = Later from 0): must NOT be swallowed by 60ms anti-jitter guard
  clk.setLyricOffsetMs(0);
  assert.equal(clk.nowAudibleMs(), 9900);
  clk.setLyricOffsetMs(25);
  assert.equal(clk.nowAudibleMs(), 9875);

  // Playback rate scaling keeps offset independent of pipeline delay
  clk.syncSnapshot({ trackKey: 't1', status: 'playing', positionMs: 10000, durationMs: 180000, playbackRate: 1.5, explicitSeek: true });
  assert.equal(clk.nowAudibleMs(), 9825); // 10000 - (100*1.5) - 25

  // Canonical click-to-seek ignores presentation offset
  clk.setLyricOffsetMs(-1500);
  assert.equal(clk.computeSeekTargetMs(10000), 10000);
  clk.setWordSeekPreRollMs(50);
  assert.equal(clk.computeSeekTargetMs(10000), 9950);
});

test('LyricsVersionStore persists offset per recording+revision, strips offsets from contributions & shifts cleanly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-fl-off-'));
  try {
    const store = new LyricsVersionStore(dir);
    const key = 'youtube-music:offset-test';
    const srcLines = [{ id: 'l1', startMs: 1000, endMs: 3000, text: 'Hello world', words: [{ text: 'Hello', startMs: 1000, endMs: 1500 }] }];
    store.saveSelectedVersion(key, { source: 'lrclib', lyricRevisionHash: 'revA', lines: srcLines }, { userExplicit: true });

    assert.equal(store.getPresentationOffset(key, 'revA'), 0);
    assert.equal(store.setPresentationOffset(key, 'revA', -9000), -5000); // clamped
    assert.equal(store.getPresentationOffset(key, 'revA'), -5000);
    assert.equal(store.getPresentationOffset(key, 'revB'), 0); // isolated per revision
    assert.equal(store.setPresentationOffset(key, 'revA', 250), 250);
    // Original source timestamps untouched
    assert.equal(store.getSelectedVersion(key).lines[0].startMs, 1000);
    // Reset to zero removes entry cleanly
    assert.equal(store.setPresentationOffset(key, 'revA', 0), 0);
    assert.equal(store.getPresentationOffset(key, 'revA'), 0);

    // Contribution sanitizer strips personal presentation offsets
    const sanitized = sanitizeContributionPayload({
      trackName: 'Song',
      presentationOffsetMs: -250,
      lyricOffsetMs: 150,
      lines: srcLines
    });
    assert.equal('presentationOffsetMs' in sanitized, false);
    assert.equal('lyricOffsetMs' in sanitized, false);

    // Non-destructive permanent bake helper
    const shifted = shiftLyricsTimings(srcLines, -1200);
    assert.equal(srcLines[0].startMs, 1000); // original unmutated
    assert.equal(shifted[0].startMs, 0); // clamped >= 0
    assert.equal(shifted[0].endMs, 1800);
    assert.equal(shifted[0].verifiedByHuman, true);
    assert.equal(shifted[0].timingState, 'manual');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Allowlist release manifest blocks unrelated root directories and preserves tracked nested SDK dist/', async () => {
  const { collectPublicSourceFiles, stageCleanDirectory } = await import('../scripts/release-manifest.mjs');
  const root = path.resolve(__dirname, '..');
  const fakeDir = path.join(root, '_retune_unrelated_pkg_test_');
  const tmpStage = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-allowlist-'));
  fs.mkdirSync(fakeDir, { recursive: true });
  fs.writeFileSync(path.join(fakeDir, 'leak.bin'), 'should-never-be-packaged');
  try {
    const manifest = collectPublicSourceFiles(root);
    assert.equal(manifest.files.some((f) => f.rel.includes('_retune_unrelated_pkg_test_')), false);
    assert.equal(manifest.topLevelSkipped.some((s) => s.name === '_retune_unrelated_pkg_test_'), true);
    assert.equal(manifest.files.some((f) => f.rel === 'plugins/dreamcod-connect/vendor/resonance-sdk/dist/index.js'), true);

    stageCleanDirectory(root, tmpStage);
    assert.equal(fs.existsSync(path.join(tmpStage, '_retune_unrelated_pkg_test_')), false);
    assert.equal(fs.existsSync(path.join(tmpStage, 'plugins', 'dreamcod-connect', 'vendor', 'resonance-sdk', 'dist', 'index.js')), true);
    assert.equal(manifest.files.some((f) => /^website\//i.test(f.rel)), false);
  } finally {
    fs.rmSync(fakeDir, { recursive: true, force: true });
    fs.rmSync(tmpStage, { recursive: true, force: true });
  }
});

test('package.json consolidates canonical allowlist build and enforces patched ws dependency', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(path.resolve(__dirname, '..'), 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.build, 'node scripts/package-first-light.mjs');
  assert.equal(pkg.scripts['package:windows'], 'node scripts/package-first-light.mjs');
  for (const [name, cmd] of Object.entries(pkg.scripts || {})) {
    assert.ok(!/^electron-packager\s+\./i.test(String(cmd)), `Script "${name}" must not invoke unsafe blacklist electron-packager .`);
  }
  const wsVer = String(pkg.dependencies?.ws || '').replace(/^\^|~/, '');
  const parts = wsVer.split('.').map(Number);
  assert.ok(parts[0] > 7 || (parts[0] === 7 && (parts[1] > 5 || (parts[1] === 5 && parts[2] >= 16))), `ws version must be >= 7.5.16, got ${wsVer}`);
});
