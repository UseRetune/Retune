'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CAPABILITY_SCHEMA_VERSION, MEDIA_CAPABILITIES, hasCapability } = require('../src/core/capabilities');
const { getAdapter, listAdapters, getCapabilityMatrix } = require('../src/adapters/registry');
const { BUILTIN_APPS, inferAdapterForUrl } = require('../src/core/app-registry');
const {
  detectTextDirection,
  normalizeTranscriptSource,
  parseYouTubeMusicTitle,
  searchTranscriptLines,
  TranscriptCacheStore
} = require('../src/core/transcript-manager');

test('OMNIVERSE capability v2 & provider registry cover YouTube v2, Twitch, SoundCloud, DRM honesty', () => {
  assert.equal(CAPABILITY_SCHEMA_VERSION, 'retune.capability.v2');
  for (const cap of ['resonanceAudio', 'captions', 'transcription', 'videoPlayback', 'liveStream', 'pictureInPicture', 'miniPlayer', 'protectedMediaExpected']) {
    assert.ok(MEDIA_CAPABILITIES.includes(cap), `Missing capability ${cap}`);
  }

  const yt = getAdapter('youtube');
  assert.equal(yt.version, '2.0.0');
  assert.equal(hasCapability(yt, 'media', 'captions'), true);
  assert.equal(hasCapability(yt, 'media', 'transcription'), true);
  assert.equal(hasCapability(yt, 'media', 'resonanceAudio'), true);
  assert.deepEqual(
    yt.layoutPresets.map((p) => p.id),
    ['signature-video', 'cinema', 'focus', 'studio', 'gallery', 'original', 'custom']
  );

  const tw = getAdapter('twitch');
  assert.equal(tw.id, 'twitch');
  assert.equal(hasCapability(tw, 'media', 'liveStream'), true);
  assert.equal(hasCapability(tw, 'media', 'resonanceAudio'), false);
  assert.equal(BUILTIN_APPS.some((a) => a.id === 'twitch'), true);

  assert.equal(hasCapability(getAdapter('spotify-web'), 'media', 'protectedMediaExpected'), true);
  assert.equal(hasCapability(getAdapter('apple-music'), 'media', 'protectedMediaExpected'), true);
  assert.equal(hasCapability(getAdapter('soundcloud'), 'media', 'resonanceAudio'), true);

  assert.equal(inferAdapterForUrl('https://youtu.be/dQw4w9WgXcQ'), 'youtube');
  assert.equal(inferAdapterForUrl('https://m.youtube.com/watch?v=abc'), 'youtube');
  assert.equal(inferAdapterForUrl('https://www.twitch.tv/shroud'), 'twitch');
  assert.equal(listAdapters().length >= 9, true);
  assert.equal(getCapabilityMatrix().length >= 9, true);
});

test('OMNIVERSE TranscriptManager separates provenance, detects Hebrew RTL, and persists LRU cache', () => {
  assert.equal(detectTextDirection('Hello world'), 'ltr');
  assert.equal(detectTextDirection('שלום עולם'), 'rtl');

  const mv = parseYouTubeMusicTitle('Rick Astley - Never Gonna Give You Up (Official Music Video) [4K]', 'Rick Astley');
  assert.equal(mv.artist, 'Rick Astley');
  assert.equal(mv.title, 'Never Gonna Give You Up');
  assert.equal(mv.isLikelyMusic, true);

  const pod = parseYouTubeMusicTitle('Episode 42 - AI Architecture Deep Dive', 'Tech Podcast');
  assert.equal(pod.isLikelyMusic, false);

  const norm = normalizeTranscriptSource({
    kind: 'captions',
    provenance: 'provider-captions',
    timingState: 'caption-live',
    lines: [
      { startMs: 5000, endMs: 7000, text: 'Second line' },
      { startMs: 1000, endMs: 3000, text: 'שורה ראשונה' }
    ]
  });
  assert.equal(norm.kind, 'captions');
  assert.equal(norm.provenance, 'provider-captions');
  assert.equal(norm.lines[0].dir, 'rtl');
  assert.equal(norm.lines[1].dir, 'ltr');
  assert.equal(searchTranscriptLines(norm.lines, 'second').length, 1);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-tr-cache-'));
  try {
    const store = new TranscriptCacheStore(dir, { maxEntries: 2 });
    store.save('vid1', { kind: 'transcript', provenance: 'whisper-local-asr', lines: [{ startMs: 0, endMs: 1000, text: 'One' }] });
    store.save('vid2', { kind: 'lyrics', provenance: 'lrclib', lines: [{ startMs: 0, endMs: 1000, text: 'Two' }] });
    store.save('vid3', { kind: 'captions', provenance: 'provider-captions', lines: [{ startMs: 0, endMs: 1000, text: 'Three' }] });
    assert.equal(store.count(), 2);
    assert.equal(store.get('vid1'), null);
    assert.equal(store.get('vid3')?.provenance, 'provider-captions');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
