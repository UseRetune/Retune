'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createMetadataTracker,
  parseBylineMetadata
} = require('../src/plugins/playback-metadata');
const { normalizePlaybackSnapshot } = require('../src/plugins/playback-types');

test('parseBylineMetadata extracts albums accurately and rejects video view/like stats', () => {
  const song = parseBylineMetadata({
    rawByline: 'A$AP Rocky • Tailor Swif • 2024',
    links: [
      { text: 'A$AP Rocky', href: 'channel/UC001' },
      { text: 'Tailor Swif', href: 'browse/MPREb_tailor' }
    ],
    mediaType: 'song'
  });
  assert.equal(song.artist, 'A$AP Rocky');
  assert.equal(song.album, 'Tailor Swif');

  const linkedNumericAlbum = parseBylineMetadata({
    rawByline: 'Taylor Swift • 1989 • 2014',
    links: [
      { text: 'Taylor Swift', href: 'channel/UC002' },
      { text: '1989', href: 'browse/MPREb_1989' }
    ],
    mediaType: 'song'
  });
  assert.equal(linkedNumericAlbum.album, '1989');

  const video = parseBylineMetadata({
    rawByline: 'Miguel • 145M views • 1.2M likes',
    links: [{ text: 'Miguel', href: 'channel/UCmiguel' }],
    mediaType: 'video'
  });
  assert.equal(video.artist, 'Miguel');
  assert.equal(video.album, '');
  assert.equal(video.hasStatParts, true);

  const singleYearOnly = parseBylineMetadata({
    rawByline: 'Some Artist • 2024',
    links: [{ text: 'Some Artist', href: 'channel/UCsome' }],
    mediaType: 'song'
  });
  assert.equal(singleYearOnly.album, '');
});

test('Founder defect regression: Tailor Swif (song) -> Sure Thing (music video) never leaks stale album', () => {
  const tracker = createMetadataTracker();

  // 1. Play ordinary song: A$AP Rocky — Tailor Swif
  const r1 = tracker.reconcile(
    {
      mediaType: 'song',
      playerBar: {
        title: 'Tailor Swif',
        byline: 'A$AP Rocky • Tailor Swif • 2024',
        links: [
          { text: 'A$AP Rocky', href: 'channel/UCasap' },
          { text: 'Tailor Swif', href: 'browse/MPREb_tailor' }
        ],
        titleVideoId: 'tailor11111',
        thumbUrl: 'https://lh3.googleusercontent.com/tailor-cover=w120-h120-l90-rj',
        duration: 159
      },
      mediaSession: {
        title: 'Tailor Swif',
        artist: 'A$AP Rocky',
        album: 'Tailor Swif',
        artworkUrl: 'https://lh3.googleusercontent.com/tailor-cover=w544-h544-l90-rj'
      }
    },
    1000
  );
  assert.equal(r1.snapshot.title, 'Tailor Swif');
  assert.equal(r1.snapshot.artist, 'A$AP Rocky');
  assert.equal(r1.snapshot.album, 'Tailor Swif');
  assert.equal(r1.snapshot.mediaType, 'song');
  const gen1 = r1.generation;

  // 2. Switch to Miguel — Sure Thing (Music Video) while navigator.mediaSession STILL holds Tailor Swif!
  const r2 = tracker.reconcile(
    {
      mediaType: 'video',
      playerBar: {
        title: 'Sure Thing',
        byline: 'Miguel • 210M views • 1.8M likes',
        links: [{ text: 'Miguel', href: 'channel/UCmiguel' }],
        titleVideoId: 'surething22',
        thumbUrl: 'https://i.ytimg.com/vi/surething22/sddefault.jpg',
        duration: 200
      },
      mediaSession: {
        // Stale MediaSession from previous track!
        title: 'Tailor Swif',
        artist: 'A$AP Rocky',
        album: 'Tailor Swif',
        artworkUrl: 'https://lh3.googleusercontent.com/tailor-cover=w544-h544-l90-rj'
      }
    },
    1500
  );
  assert.notEqual(r2.generation, gen1);
  assert.equal(tracker.isCurrentGeneration(gen1), false);
  assert.equal(r2.snapshot.title, 'Sure Thing');
  assert.equal(r2.snapshot.artist, 'Miguel');
  assert.equal(r2.snapshot.album, '');
  assert.equal(r2.snapshot.mediaType, 'video');

  // Even if MediaSession updates title to Sure Thing but retains stale album:
  const r3 = tracker.reconcile(
    {
      mediaType: 'video',
      playerBar: {
        title: 'Sure Thing',
        byline: 'Miguel • 210M views',
        links: [{ text: 'Miguel', href: 'channel/UCmiguel' }],
        titleVideoId: 'surething22',
        thumbUrl: 'https://i.ytimg.com/vi/surething22/sddefault.jpg',
        duration: 200
      },
      mediaSession: {
        title: 'Sure Thing',
        artist: 'Miguel',
        album: 'Tailor Swif'
      }
    },
    1800
  );
  assert.equal(r3.snapshot.album, '');

  const normalized = normalizePlaybackSnapshot({
    ...r3.snapshot,
    status: 'playing',
    durationMs: 200000,
    positionMs: 1000
  });
  assert.equal('album' in normalized, false);
  assert.equal(normalized.mediaType, 'video');
});

test('Atomic generation tracker handles Song/Video mode switch, rapid A->B->C->A, stale artwork, and ads', () => {
  const tracker = createMetadataTracker();

  // Track A (Song)
  const aSong = tracker.reconcile(
    {
      mediaType: 'song',
      playerBar: {
        title: 'Midnight City',
        byline: "M83 • Hurry Up, We're Dreaming • 2011",
        titleVideoId: 'dX3k_QDnzHE',
        thumbUrl: 'https://lh3.googleusercontent.com/m83_art=w120-h120',
        duration: 243
      }
    },
    1000
  );
  assert.equal(aSong.snapshot.album, "Hurry Up, We're Dreaming");

  // Mode switch on same song: Song -> Video
  const aVideo = tracker.reconcile(
    {
      mediaType: 'video',
      playerBar: {
        title: 'Midnight City',
        byline: 'M83 • 400M views • 2.1M likes',
        titleVideoId: 'dX3k_QDnzHE_v',
        thumbUrl: 'https://i.ytimg.com/vi/dX3k_QDnzHE/hqdefault.jpg', // stale vid in thumb!
        duration: 245
      }
    },
    1200
  );
  assert.notEqual(aVideo.generation, aSong.generation);
  assert.equal(aVideo.snapshot.mediaType, 'video');
  assert.equal(aVideo.snapshot.album, '');
  // Thumb with mismatched /vi/<id>/ is rejected
  assert.equal(aVideo.snapshot.artwork, '');

  // Rapid A -> B -> C while DOM thumbnail is still stuck on B's lh3 URL
  const b = tracker.reconcile(
    {
      mediaType: 'song',
      playerBar: {
        title: 'Resonance',
        byline: 'HOME • Odyssey • 2014',
        titleVideoId: '8GW6sLrK40k',
        thumbUrl: 'https://lh3.googleusercontent.com/home_art=w120-h120',
        duration: 213
      }
    },
    2000
  );
  assert.equal(b.snapshot.artwork, 'https://lh3.googleusercontent.com/home_art=w1200-h1200-l90-rj');

  const c = tracker.reconcile(
    {
      mediaType: 'song',
      playerBar: {
        title: 'Smalltown Boy',
        byline: 'Bronski Beat • The Age of Consent • 1984',
        titleVideoId: '88sARuFu-tc',
        thumbUrl: 'https://lh3.googleusercontent.com/home_art=w120-h120', // stale image!
        duration: 302
      }
    },
    2400
  );
  assert.notEqual(c.generation, b.generation);
  assert.equal(c.snapshot.title, 'Smalltown Boy');
  assert.equal(c.snapshot.artwork, ''); // Held off stale cover from Track B!

  // Back to A (A -> B -> A)
  const backToA = tracker.reconcile(
    {
      mediaType: 'song',
      playerBar: {
        title: 'Midnight City',
        byline: "M83 • Hurry Up, We're Dreaming • 2011",
        titleVideoId: 'dX3k_QDnzHE',
        thumbUrl: 'https://lh3.googleusercontent.com/m83_art=w120-h120',
        duration: 243
      }
    },
    3000
  );
  assert.ok(backToA.generation > c.generation);
  assert.equal(backToA.snapshot.title, 'Midnight City');

  // Advertisement interrupts playback -> must clear snapshot cleanly
  const ad = tracker.reconcile(
    {
      isAd: true,
      mediaType: 'video',
      playerBar: {
        title: 'Buy Widgets Now',
        byline: 'Video will play after ad',
        duration: 15
      }
    },
    4000
  );
  assert.equal(ad.isAd, true);
  assert.equal(ad.snapshot, null);
  assert.ok(ad.generation > backToA.generation);
});
