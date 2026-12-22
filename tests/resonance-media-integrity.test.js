'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadMediaSessionInDom(domConfig = {}) {
  const code = fs.readFileSync(path.join(ROOT, 'src/runtime/retune-media-session.js'), 'utf8');
  const titleText = domConfig.title ?? 'new way out';
  const bylineText = domConfig.byline ?? 'Poppy • Zig';
  const hasVideoModeAttr = Boolean(domConfig.videoModeAttr);
  const offersSwitchToSong = Boolean(domConfig.offersSwitchToSong);
  const videoWidth = Number(domConfig.videoWidth ?? 0);
  const videoHeight = Number(domConfig.videoHeight ?? 0);
  const readyState = Number(domConfig.readyState ?? 2);
  const hasMediaKeys = Boolean(domConfig.hasMediaKeys);
  const trackId = domConfig.trackId ?? 'abc123def45';

  const mkEl = (tagName, opts = {}) => ({
    tagName: String(tagName || 'DIV').toUpperCase(),
    id: opts.id || '',
    className: opts.className || '',
    textContent: opts.textContent || '',
    paused: opts.paused ?? false,
    ended: false,
    volume: 1,
    muted: false,
    currentTime: opts.currentTime ?? 12,
    duration: opts.duration ?? 215,
    videoWidth: opts.videoWidth ?? 0,
    videoHeight: opts.videoHeight ?? 0,
    readyState: opts.readyState ?? 0,
    mediaKeys: opts.mediaKeys || null,
    error: null,
    dataset: {},
    classList: { contains: () => false, add: () => {}, remove: () => {}, toggle: () => {} },
    hasAttribute: (k) => Boolean(opts.attrs && k in opts.attrs),
    getAttribute: (k) => (opts.attrs && k in opts.attrs ? opts.attrs[k] : null),
    setAttribute: (k, v) => { if (!opts.attrs) opts.attrs = {}; opts.attrs[k] = String(v); },
    querySelector: opts.querySelector || (() => null),
    querySelectorAll: opts.querySelectorAll || (() => []),
    addEventListener: () => {},
    closest: () => null
  });

  const videoEl = mkEl('video', {
    videoWidth,
    videoHeight,
    readyState,
    mediaKeys: hasMediaKeys ? { keySystem: 'com.widevine.alpha' } : null
  });
  const stageFakeVideoEl = mkEl('video', { id: 'rt-stage-video', videoWidth: 0, videoHeight: 0, readyState: 0 });
  const titleNode = mkEl('yt-formatted-string', { className: 'title ytmusic-player-bar', textContent: titleText });
  const subNode = mkEl('yt-formatted-string', { className: 'byline ytmusic-player-bar', textContent: bylineText });
  const pbBar = mkEl('ytmusic-player-bar', {
    querySelector: (sel) => {
      if (sel.includes('title')) return titleNode;
      if (sel.includes('byline')) return subNode;
      return null;
    }
  });
  const ytmPlayer = mkEl('ytmusic-player', {
    attrs: hasVideoModeAttr ? { 'video-mode': '' } : {},
    querySelector: () => videoEl
  });
  const avToggle = mkEl('ytmusic-av-toggle', {
    textContent: offersSwitchToSong ? 'Switch to Song' : 'Song Video',
    querySelector: (sel) => {
      if (offersSwitchToSong && sel.includes('.video-button')) {
        return mkEl('button', { attrs: { selected: '', 'aria-pressed': 'true' } });
      }
      if (!offersSwitchToSong && sel.includes('.song-button')) {
        return mkEl('button', { attrs: { selected: '', 'aria-pressed': 'true' } });
      }
      return null;
    }
  });
  const moviePlayer = mkEl('div', {
    id: 'movie_player',
    querySelector: () => videoEl
  });
  moviePlayer.getVideoData = () => ({ video_id: trackId });
  moviePlayer.getVolume = () => 85;
  moviePlayer.isMuted = () => false;
  moviePlayer.getCurrentTime = () => videoEl.currentTime;
  moviePlayer.getDuration = () => 215;

  const doc = {
    hidden: false,
    visibilityState: 'visible',
    documentElement: {
      getAttribute: () => null,
      setAttribute: () => {}
    },
    getElementById: (id) => (id === 'movie_player' ? moviePlayer : null),
    querySelector: (sel) => {
      if (sel === 'ytmusic-player-bar') return pbBar;
      if (sel === 'ytmusic-player[video-mode]') return hasVideoModeAttr ? ytmPlayer : null;
      if (sel.includes('ytmusic-av-toggle') || sel.includes('#av-id')) return avToggle;
      if (sel === '#movie_player video.html5-main-video' || sel === '#movie_player video' || sel === 'ytmusic-player video') return videoEl;
      if (sel === 'ytmusic-player') return ytmPlayer;
      return null;
    },
    querySelectorAll: (sel) => (sel === 'video, audio' ? [stageFakeVideoEl, videoEl] : [])
  };

  const sandbox = {
    window: {},
    document: doc,
    navigator: { mediaSession: null },
    location: { href: `https://music.youtube.com/watch?v=${trackId}`, pathname: '/watch', search: `?v=${trackId}`, origin: 'https://music.youtube.com' },
    URLSearchParams,
    URL,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    MouseEvent: class {},
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => ({ unref: () => {} }),
    clearInterval: () => {},
    requestAnimationFrame: () => 0
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.window.dispatchEvent = () => {};

  vm.runInNewContext(code, sandbox);
  return {
    api: sandbox.window.__retuneMediaSession,
    videoEl,
    titleNode,
    subNode
  };
}

test('RES-P0-001: Music Video with video-mode + Switch to Song is never misclassified as audio-only when videoWidth=0', () => {
  const { api, videoEl } = loadMediaSessionInDom({
    title: 'new way out',
    byline: 'Poppy',
    videoModeAttr: true,
    offersSwitchToSong: true,
    videoWidth: 0,
    videoHeight: 0,
    readyState: 1
  });
  const snapLoading = api.getSnapshot();
  assert.equal(snapLoading.mediaVariant, 'video');
  assert.equal(snapLoading.videoCapable, true);
  assert.notEqual(snapLoading.videoState, 'audio-only');
  assert.equal(snapLoading.videoState, 'video-loading');

  // Once Chromium exposes real decoded dimensions, it promotes cleanly to video-available
  videoEl.videoWidth = 1280;
  videoEl.videoHeight = 720;
  videoEl.readyState = 4;
  const snapReady = api.refresh();
  assert.equal(snapReady.videoState, 'video-available');
  assert.equal(snapReady.videoAvailable, true);
  assert.equal(snapReady.videoWidth, 1280);
  assert.equal(snapReady.videoHeight, 720);
});

test('RES-P0-001: DRM video sets video-protected without claiming audio-only', () => {
  const { api } = loadMediaSessionInDom({
    title: 'Protected Video',
    byline: 'Artist',
    videoModeAttr: true,
    offersSwitchToSong: true,
    videoWidth: 0,
    hasMediaKeys: true
  });
  const snap = api.getSnapshot();
  assert.equal(snap.videoState, 'video-protected');
  assert.equal(snap.videoProtected, true);
});

test('RES-P0-002: Telemetry ticks keep metadataRevision constant while genuine track changes increment it', () => {
  const { api, videoEl, titleNode, subNode } = loadMediaSessionInDom({
    title: 'new way out',
    byline: 'Poppy',
    videoModeAttr: true,
    videoWidth: 1280,
    videoHeight: 720,
    readyState: 4
  });

  const firstSnap = api.getSnapshot();
  const initialRev = firstSnap.metadataRevision;
  assert.ok(initialRev >= 1);

  for (let sec = 1; sec <= 240; sec += 1) {
    videoEl.currentTime = sec;
    const tickSnap = api.refresh();
    assert.equal(tickSnap.metadataRevision, initialRev, `metadataRevision changed at t=${sec}s`);
    assert.equal(tickSnap.semanticTrackKey, firstSnap.semanticTrackKey);
  }

  // Genuine track change increments metadataRevision exactly once
  titleNode.textContent = 'Concrete';
  subNode.textContent = 'Poppy • I Disagree';
  const nextSnap = api.refresh();
  assert.equal(nextSnap.metadataRevision, initialRev + 1);
  assert.notEqual(nextSnap.semanticTrackKey, firstSnap.semanticTrackKey);
});

test('RES-P0-002: retune-presentation-engine caches layout signature in applyDeckModuleLayout and clears rt-meta-swap on animationend', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/runtime/retune-presentation-engine.js'), 'utf8');
  assert.match(src, /deck\.dataset\.rtLayoutSig\s*===\s*layoutSig/);
  assert.match(src, /addEventListener\('animationend',\s*clearSwap/);
  assert.match(src, /hadInitializedTrack\s*&&\s*semanticChanged/);
});
