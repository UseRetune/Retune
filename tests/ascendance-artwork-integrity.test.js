'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ArtworkIntegrityController,
  buildCandidateUrls
} = require('../src/runtime/retune-artwork-integrity');

function makeFakeImageFactory(behavior) {
  const instances = [];
  const createImage = () => {
    const img = {
      src: '',
      complete: false,
      naturalWidth: 0,
      onload: null,
      onerror: null,
      decode: null
    };
    Object.defineProperty(img, '_triggerLoad', {
      value: (w = 544) => {
        img.complete = true;
        img.naturalWidth = w;
        if (img.onload) img.onload();
      }
    });
    Object.defineProperty(img, '_triggerError', {
      value: () => {
        img.complete = true;
        img.naturalWidth = 0;
        if (img.onerror) img.onerror();
      }
    });
    instances.push(img);
    if (behavior) behavior(img, instances.length - 1);
    return img;
  };
  return { createImage, instances };
}

test('ASCENDANCE artwork integrity preserves LKG on transient empty metadata and clears on track switch', () => {
  const { createImage, instances } = makeFakeImageFactory();
  const ctrl = new ArtworkIntegrityController({ createImage, maxRetries: 0 });

  const r1 = ctrl.resolveForTrack({ trackId: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up', artworkUrl: 'https://lh3.googleusercontent.com/art-a' });
  assert.equal(r1.mode, 'load');
  let committed = '';
  ctrl.loadWithPreload(r1, { onCommit: (u) => { committed = u; } });
  instances[0]._triggerLoad(544);
  assert.equal(committed, 'https://lh3.googleusercontent.com/art-a');

  // Transient empty metadata for SAME track must keep good artwork
  const rEmpty = ctrl.resolveForTrack({ trackId: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up', artworkUrl: '' });
  assert.equal(rEmpty.mode, 'keep-good');
  assert.equal(rEmpty.url, 'https://lh3.googleusercontent.com/art-a');

  // Transient completely empty identity while active keeps active LKG
  const rBlank = ctrl.resolveForTrack({ trackId: '', title: '', artworkUrl: '' });
  assert.equal(rBlank.mode, 'keep-good');
  assert.equal(rBlank.url, 'https://lh3.googleusercontent.com/art-a');

  // Genuine track change MUST NOT reuse previous track's artwork
  const rNext = ctrl.resolveForTrack({ trackId: 'abcdefghijk', title: 'Different Song', artworkUrl: '' });
  assert.equal(rNext.mode, 'load');
  assert.ok(rNext.url.includes('abcdefghijk'), 'should use fallback for new track, never old track URL');
});

test('ASCENDANCE artwork integrity falls back on failed CDN load and rejects stale async responses', async () => {
  const { createImage, instances } = makeFakeImageFactory();
  const ctrl = new ArtworkIntegrityController({ createImage, maxRetries: 0 });

  const cands = buildCandidateUrls('https://broken.example/a.jpg', 'dQw4w9WgXcQ');
  assert.equal(cands[0], 'https://broken.example/a.jpg');
  assert.ok(cands.includes('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'));

  // Track A starts loading slow CDN image
  const rA = ctrl.resolveForTrack({ trackId: 'dQw4w9WgXcQ', artworkUrl: 'https://slow.example/a.jpg' });
  const commits = [];
  ctrl.loadWithPreload(rA, { onCommit: (u, tk) => commits.push({ u, tk }) });

  // User skips rapidly to Track B before Track A resolves
  const rB = ctrl.resolveForTrack({ trackId: '9bZkp7q19f0', artworkUrl: 'https://broken.example/b.jpg' });
  ctrl.loadWithPreload(rB, { onCommit: (u, tk) => commits.push({ u, tk }) });

  // Stale Track A load resolves late -> MUST BE IGNORED
  instances[0]._triggerLoad(544);
  assert.equal(commits.length, 0, 'stale Track A response must not commit');

  // Track B primary fails -> falls back to ytimg hqdefault -> succeeds!
  instances[1]._triggerError();
  assert.ok(instances[2].src.includes('9bZkp7q19f0/hqdefault.jpg'));
  instances[2]._triggerLoad(480);
  assert.equal(commits.length, 1);
  assert.equal(commits[0].tk, 'id:9bZkp7q19f0');
  assert.ok(commits[0].u.includes('9bZkp7q19f0/hqdefault.jpg'));
});

test('ASCENDANCE artwork integrity caps LRU cache size cleanly', () => {
  const { createImage, instances } = makeFakeImageFactory();
  const ctrl = new ArtworkIntegrityController({ createImage, maxEntries: 8, maxRetries: 0 });
  for (let i = 0; i < 12; i++) {
    const res = ctrl.resolveForTrack({ trackId: `track00000${i}`, artworkUrl: `https://example.com/${i}.jpg` });
    ctrl.loadWithPreload(res, {});
    instances[instances.length - 1]._triggerLoad(300);
  }
  assert.ok(ctrl.cache.size <= 8);
});
