/**
 * Retune Universal Media Runtime (src/runtime/retune-universal-media.js)
 *
 * Provider-independent media integration layer for non-YTM origins:
 *   - youtube (first-class video, Shorts, live streams, playlists, official captions)
 *   - soundcloud (HTML5 audio stream, controls, artwork)
 *   - twitch (live stream player, Watching RPC, no seeking/neural stems by default)
 *   - spotify-web / apple-music (metadata + honest DRM/EME detection)
 *   - generic-web (fallback HTML5 media + MediaSession API discovery)
 *
 * Leaves YouTube Music untouched on src/runtime/retune-media-session.js.
 * Exposes both `window.__retuneUniversalMedia` and compatible `window.__retuneMediaSession`.
 */
(() => {
  'use strict';

  if (window.__retuneUniversalMedia && window.__retuneUniversalMedia.version >= 1) {
    return;
  }

  function detectProviderId() {
    const attr = document.documentElement?.getAttribute('data-retune-adapter');
    if (attr && attr !== 'generic-web') return attr;
    const h = (location.hostname || '').toLowerCase();
    if (h === 'www.youtube.com' || h === 'youtube.com' || h === 'm.youtube.com') return 'youtube';
    if (h === 'soundcloud.com' || h.endsWith('.soundcloud.com')) return 'soundcloud';
    if (h === 'www.twitch.tv' || h === 'twitch.tv' || h === 'm.twitch.tv') return 'twitch';
    if (h === 'open.spotify.com') return 'spotify-web';
    if (h === 'music.apple.com') return 'apple-music';
    return attr || 'generic-web';
  }

  const PROVIDER_NAMES = {
    youtube: 'YouTube',
    soundcloud: 'SoundCloud',
    twitch: 'Twitch',
    'spotify-web': 'Spotify Web',
    'apple-music': 'Apple Music',
    'generic-web': 'Web Media'
  };

  const listeners = new Set();
  const captionListeners = new Set();
  let lastSnapshot = null;
  let lastPushSig = '';
  let lastTelemetrySig = '';
  let lastTelemetryAt = 0;
  let observedMedia = null;
  let captionObserver = null;
  let pollTimer = null;
  let reconcileTimer = null;
  let liveCaptionCues = [];
  let lastCaptionText = '';
  let captionTrackKey = '';
  let metadataRevision = 0;
  let lastSemanticSig = '';

  function cleanStr(val, maxLen = 240) {
    return String(val || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }

  function sanitizeArtUrl(raw) {
    const s = String(raw || '').trim();
    if (!s || /^data:image\/gif/i.test(s)) return '';
    if (/^https?:\/\//i.test(s)) return s;
    return '';
  }

  function pickLargestArt(list) {
    if (!Array.isArray(list) || list.length === 0) return '';
    let best = '';
    let bestArea = -1;
    for (const item of list) {
      const src = sanitizeArtUrl(item?.src);
      if (!src) continue;
      let area = 0;
      const m = String(item?.sizes || '').match(/(\d+)x(\d+)/);
      if (m) area = Number(m[1]) * Number(m[2]);
      if (area > bestArea) {
        bestArea = area;
        best = src;
      }
    }
    return best;
  }

  function isRetuneOwnMedia(el) {
    return Boolean(
      !el ||
      el.id === 'rt-stage-video' ||
      el.id === 'rt-scene-video' ||
      el.closest?.('#retune-aether-scene-root, #retune-cinematic-stage, #retune-yt-studio-panel')
    );
  }

  function findActiveMedia(providerId) {
    if (providerId === 'youtube') {
      const p = location.pathname || '/';
      if (p.startsWith('/shorts/')) {
        const shortVid = document.querySelector('ytd-reel-video-renderer[is-active] video');
        if (shortVid && !isRetuneOwnMedia(shortVid)) return shortVid;
      }
      const mainVid = document.querySelector('#movie_player video.html5-main-video, #movie_player video');
      if (mainVid && !isRetuneOwnMedia(mainVid)) return mainVid;
      const candidates = Array.from(document.querySelectorAll('video, audio')).filter(
        (el) => !isRetuneOwnMedia(el) && !el.closest('#inline-preview-player, ytd-video-preview')
      );
      if (candidates.length === 0) return null;
      return candidates.find((el) => !el.paused && !el.ended && el.readyState >= 2) ||
        candidates.find((el) => el.tagName === 'VIDEO' && el.videoWidth > 0) ||
        candidates[0];
    }
    if (providerId === 'twitch') {
      const tv = document.querySelector('.video-player video, [data-a-target="video-player"] video');
      if (tv && !isRetuneOwnMedia(tv)) return tv;
    }
    const all = Array.from(document.querySelectorAll('video, audio')).filter((el) => !isRetuneOwnMedia(el));
    if (all.length === 0) return null;
    const playing = all.filter((el) => !el.paused && !el.ended);
    const pool = playing.length > 0 ? playing : all;
    pool.sort((a, b) => {
      const aa = (Number(a.videoWidth) || 0) * (Number(a.videoHeight) || 0);
      const bb = (Number(b.videoWidth) || 0) * (Number(b.videoHeight) || 0);
      return bb - aa;
    });
    return pool[0];
  }

  function detectYouTubeRoute() {
    const p = location.pathname || '/';
    if (p.startsWith('/watch')) return 'watch';
    if (p.startsWith('/shorts')) return 'shorts';
    if (p.startsWith('/results')) return 'search';
    if (p.startsWith('/feed/subscriptions')) return 'subscriptions';
    if (p.startsWith('/feed/history')) return 'history';
    if (p.startsWith('/feed/you') || p.startsWith('/feed/library')) return 'library';
    if (p.startsWith('/playlist')) return 'playlist';
    if (p.startsWith('/live')) return 'live';
    if (p.startsWith('/feed/')) return 'explore';
    if (p.startsWith('/@') || p.startsWith('/channel/') || p.startsWith('/c/') || p.startsWith('/user/')) return 'channel';
    return 'home';
  }

  function classifyYouTubeContentKind({ route, isLive, title, channel, durationSec }) {
    if (route === 'shorts') return 'short';
    if (isLive) return 'live';
    const t = String(title || '').toLowerCase();
    const c = String(channel || '').toLowerCase();
    const hasMusicSignals =
      /\s-\s*topic$/i.test(c) ||
      /vevo$/i.test(c) ||
      /\b(official\s+(music\s+)?video|official\s+audio|lyric\s*video|lyrics|music\s+video|visualizer|acoustic\s+version)\b/i.test(t) ||
      Boolean(document.querySelector('ytd-metadata-row-container-renderer yt-formatted-string[has-link-only_] a[href*="/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ"], ytd-watch-metadata #microformat'));
    if (hasMusicSignals) return 'music';
    const hasSpeechSignals = /\b(podcast|interview|lecture|talk|keynote|debate|ep\.?\s*\d+|episode\s*\d+|audiobook|q&a|commentary|documentary|review|tutorial)\b/i.test(t);
    if (hasSpeechSignals || (durationSec >= 1080 && !hasMusicSignals)) return 'speech';
    if (/^.{2,45}\s+[-–—]\s+.{2,80}$/.test(title || '') && durationSec >= 60 && durationSec <= 600) return 'music';
    return 'mixed';
  }

  function readYouTubeQueue() {
    const rows = document.querySelectorAll('ytd-playlist-panel-renderer ytd-playlist-panel-video-renderer');
    if (!rows || rows.length === 0) return { queueItems: [], activeQueueIndex: -1, queueStatus: 'unavailable', queueHash: 'unavailable:0' };
    const items = [];
    let activeIdx = -1;
    for (let i = 0; i < rows.length && i < 40; i += 1) {
      const r = rows[i];
      const title = cleanStr(r.querySelector('#video-title')?.textContent, 140);
      if (!title) continue;
      const artist = cleanStr(r.querySelector('#byline')?.textContent, 100);
      const duration = cleanStr(r.querySelector('#text.ytd-thumbnail-overlay-time-status-renderer')?.textContent, 20);
      const img = r.querySelector('img');
      const artworkUrl = img ? sanitizeArtUrl(img.currentSrc || img.src) : '';
      const selected = r.hasAttribute('selected');
      if (selected && activeIdx < 0) activeIdx = items.length;
      items.push({ index: items.length, itemKey: `${items.length}:${title}`, title, artist, duration, artworkUrl, selected, playing: selected });
    }
    return {
      queueItems: items,
      activeQueueIndex: activeIdx,
      queueStatus: items.length > 0 ? 'ready' : 'empty',
      queueHash: `ready:${items.length}:${activeIdx}`
    };
  }

  function readOfficialYouTubeCaptions(moviePlayer, media, trackKey) {
    if (trackKey !== captionTrackKey) {
      captionTrackKey = trackKey;
      liveCaptionCues = [];
      lastCaptionText = '';
    }
    let tracklist = [];
    try {
      const opt = moviePlayer?.getOption?.('captions', 'tracklist');
      if (Array.isArray(opt)) {
        tracklist = opt.map((t) => ({
          languageCode: String(t.languageCode || ''),
          name: cleanStr(t.displayName || t.name?.simpleText || t.languageCode || 'Captions', 60),
          isAuto: t.kind === 'asr'
        }));
      }
    } catch {}
    // Also read native HTMLTextTrack cues if exposed directly by provider
    const nativeCues = [];
    try {
      const tracks = media?.textTracks;
      if (tracks && tracks.length > 0) {
        for (let i = 0; i < tracks.length; i += 1) {
          const tt = tracks[i];
          if (tt.mode === 'disabled' || !tt.cues) continue;
          for (let j = 0; j < Math.min(tt.cues.length, 400); j += 1) {
            const c = tt.cues[j];
            const txt = cleanStr(c.text, 240);
            if (!txt) continue;
            nativeCues.push({
              id: `cap-tt-${j}`,
              startMs: Math.round((Number(c.startTime) || 0) * 1000),
              endMs: Math.round((Number(c.endTime) || ((Number(c.startTime) || 0) + 2)) * 1000),
              text: txt,
              timingState: 'caption-live'
            });
          }
          if (nativeCues.length > 0) break;
        }
      }
    } catch {}
    const subBtn = document.querySelector('#movie_player .ytp-subtitles-button');
    const available = tracklist.length > 0 || Boolean(subBtn && subBtn.style.display !== 'none' && subBtn.getAttribute('aria-pressed') !== null);
    const enabled = subBtn?.getAttribute('aria-pressed') === 'true' || nativeCues.length > 0;
    return {
      available,
      enabled,
      tracklist,
      lines: nativeCues.length > 0 ? nativeCues : liveCaptionCues.slice(-300)
    };
  }

  function observeYouTubeLiveCaptions(moviePlayer, media) {
    if (captionObserver) return;
    const target = moviePlayer || document.getElementById('movie_player');
    if (!target || typeof MutationObserver === 'undefined') return;
    captionObserver = new MutationObserver(() => {
      if (target.classList.contains('ad-showing') || target.classList.contains('ad-interrupting')) return;
      const segs = target.querySelectorAll('.ytp-caption-segment');
      if (!segs || segs.length === 0) return;
      const text = Array.from(segs).map((s) => s.textContent || '').join(' ').replace(/\s+/g, ' ').trim();
      if (!text || text === lastCaptionText) return;
      lastCaptionText = text;
      const nowMs = Math.max(0, Math.round((Number(media?.currentTime) || 0) * 1000));
      const prev = liveCaptionCues[liveCaptionCues.length - 1];
      if (prev && text.startsWith(prev.text) && nowMs - prev.startMs < 8000) {
        prev.text = text;
        prev.endMs = Math.max(prev.endMs, nowMs + 2200);
      } else {
        liveCaptionCues.push({
          id: `cap-${liveCaptionCues.length + 1}`,
          startMs: nowMs,
          endMs: nowMs + 2600,
          text,
          timingState: 'caption-live'
        });
        if (liveCaptionCues.length > 400) liveCaptionCues.shift();
      }
      for (const cb of captionListeners) {
        try { cb(liveCaptionCues); } catch {}
      }
    });
    captionObserver.observe(target, { childList: true, subtree: true, characterData: true });
  }

  function buildSnapshot() {
    const providerId = detectProviderId();
    const providerName = PROVIDER_NAMES[providerId] || providerId;
    const media = findActiveMedia(providerId);
    const msMeta = navigator?.mediaSession?.metadata || null;

    let route = 'home';
    let trackId = '';
    let title = '';
    let artist = '';
    let album = '';
    let artworkUrl = pickLargestArt(msMeta?.artwork);
    let isAd = false;
    let isLive = false;
    let contentKind = 'mixed';
    let queue = { queueItems: [], activeQueueIndex: -1, queueStatus: 'unavailable', queueHash: 'unavailable:0' };
    let captions = { available: false, enabled: false, tracklist: [], lines: [] };
    let currentTimeSec = media && Number.isFinite(media.currentTime) ? media.currentTime : 0;
    let durationSec = media && Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
    let listenUrl = location.href;
    let liked = false;
    let canLike = false;
    let canPrev = false;
    let canNext = false;
    let canTheater = false;
    let canFullscreen = false;
    let canCaptions = false;
    let canNeuralStems = providerId === 'youtube' || providerId === 'soundcloud';

    if (providerId === 'youtube') {
      route = detectYouTubeRoute();
      const moviePlayer = document.getElementById('movie_player');
      isAd = Boolean(moviePlayer?.classList?.contains('ad-showing') || moviePlayer?.classList?.contains('ad-interrupting'));
      const liveBadge = document.querySelector('#movie_player .ytp-live-badge');
      isLive = Boolean(
        (liveBadge && liveBadge.offsetParent !== null && !liveBadge.hasAttribute('disabled') && !document.querySelector('#movie_player .ytp-live-badge[aria-disabled="true"]')) ||
        (media && media.duration === Infinity && !media.paused)
      );
      try {
        const sp = new URLSearchParams(location.search || '');
        if (sp.get('v')) trackId = sp.get('v');
        else if (route === 'shorts') {
          const m = location.pathname.match(/\/shorts\/([a-zA-Z0-9_-]{8,16})/);
          if (m) trackId = m[1];
        }
      } catch {}
      let vd = null;
      try { vd = moviePlayer?.getVideoData?.() || null; } catch {}
      if (!trackId && vd?.video_id) trackId = String(vd.video_id);
      if (vd?.title && !isAd) title = cleanStr(vd.title, 200);
      if (!title) {
        const h1 = document.querySelector('ytd-watch-metadata h1 yt-formatted-string, ytd-watch-metadata h1, #title h1 yt-formatted-string');
        title = cleanStr(h1?.textContent || msMeta?.title || '', 200);
      }
      if (!title && route === 'watch') {
        title = cleanStr(document.title.replace(/\s*-\s*YouTube$/i, ''), 200);
      }
      artist = cleanStr(
        vd?.author ||
        document.querySelector('ytd-watch-metadata #channel-name a, #owner #channel-name a, ytd-channel-name a')?.textContent ||
        msMeta?.artist ||
        '',
        140
      );
      if (!artworkUrl && /^[a-zA-Z0-9_-]{8,16}$/.test(trackId)) {
        artworkUrl = `https://i.ytimg.com/vi/${trackId}/hqdefault.jpg`;
      }
      try {
        const c = Number(moviePlayer?.getCurrentTime?.());
        if (Number.isFinite(c) && c >= 0) currentTimeSec = c;
        const d = Number(moviePlayer?.getDuration?.());
        if (Number.isFinite(d) && d > 0) durationSec = d;
      } catch {}
      contentKind = classifyYouTubeContentKind({ route, isLive, title, channel: artist, durationSec });
      if (trackId) listenUrl = `https://www.youtube.com/watch?v=${trackId}`;
      queue = readYouTubeQueue();
      if (moviePlayer && media && route === 'watch') {
        observeYouTubeLiveCaptions(moviePlayer, media);
        captions = readOfficialYouTubeCaptions(moviePlayer, media, `${trackId}|${title}`);
      }
      const likeBtn = document.querySelector('like-button-view-model button, ytd-segmented-like-dislike-button-renderer button[aria-label*="like" i]');
      canLike = Boolean(likeBtn);
      liked = likeBtn?.getAttribute('aria-pressed') === 'true';
      canPrev = Boolean(document.querySelector('#movie_player .ytp-prev-button'));
      canNext = Boolean(document.querySelector('#movie_player .ytp-next-button'));
      canTheater = Boolean(document.querySelector('#movie_player .ytp-size-button'));
      canFullscreen = Boolean(document.querySelector('#movie_player .ytp-fullscreen-button'));
      canCaptions = captions.available;
    } else if (providerId === 'soundcloud') {
      title = cleanStr(document.querySelector('.playbackSoundBadge__titleLink')?.getAttribute('title') || document.querySelector('.playbackSoundBadge__titleLink')?.textContent || msMeta?.title || '', 200);
      artist = cleanStr(document.querySelector('.playbackSoundBadge__lightLink')?.textContent || msMeta?.artist || '', 140);
      const artSpan = document.querySelector('.playbackSoundBadge__avatar span[style]');
      if (!artworkUrl && artSpan) {
        const m = String(artSpan.getAttribute('style') || '').match(/url\((['"]?)(.*?)\1\)/i);
        if (m) artworkUrl = sanitizeArtUrl(m[2]);
      }
      canPrev = Boolean(document.querySelector('.skipControl__previous'));
      canNext = Boolean(document.querySelector('.skipControl__next'));
      contentKind = 'music';
      route = location.pathname === '/' ? 'home' : 'watch';
    } else if (providerId === 'twitch') {
      isLive = true;
      contentKind = 'live';
      const channelName = cleanStr(document.querySelector('h1.tw-title, [data-a-target="user-channel-header-item"] h1')?.textContent || '', 100);
      title = cleanStr(document.querySelector('[data-a-target="stream-title"]')?.textContent || msMeta?.title || channelName || document.title, 200);
      artist = cleanStr(channelName || msMeta?.artist || '', 140);
      album = cleanStr(document.querySelector('[data-a-target="stream-game-link"]')?.textContent || '', 100);
      canFullscreen = Boolean(document.querySelector('[data-a-target="player-fullscreen-button"]'));
      canTheater = Boolean(document.querySelector('[data-a-target="player-theatre-mode-button"]'));
      canNeuralStems = false;
      route = location.pathname === '/' ? 'home' : 'live';
    } else if (providerId === 'spotify-web' || providerId === 'apple-music') {
      title = cleanStr(msMeta?.title || '', 200);
      artist = cleanStr(msMeta?.artist || '', 140);
      album = cleanStr(msMeta?.album || '', 140);
      contentKind = 'music';
      canNeuralStems = false;
    } else {
      title = cleanStr(msMeta?.title || (media ? document.title : ''), 200);
      artist = cleanStr(msMeta?.artist || location.hostname || '', 140);
      if (!artworkUrl) {
        const og = document.querySelector('meta[property="og:image"]')?.getAttribute('content');
        artworkUrl = sanitizeArtUrl(og);
      }
      canNeuralStems = false;
    }

    const vw = Number(media?.videoWidth) || 0;
    const vh = Number(media?.videoHeight) || 0;
    const hasDrm = Boolean(media?.mediaKeys) || providerId === 'spotify-web' || providerId === 'apple-music';
    const paused = media ? Boolean(media.paused || media.ended) : true;
    const buffering = media ? Boolean(media.readyState < 3 && !paused) : false;
    const hasTrack = Boolean(title && (media || durationSec > 0 || isLive));
    const status = !hasTrack ? 'idle' : buffering ? 'buffering' : paused ? 'paused' : 'playing';
    const mediaType = (providerId === 'youtube' || providerId === 'twitch' || (vw > 0 && vh > 0)) ? 'video' : 'audio';
    const semanticTrackKey = `${providerId}:${trackId || ''}|${title.toLowerCase()}|${artist.toLowerCase()}`;
    const curSig = `${isAd ? 1 : 0}|${semanticTrackKey}|${artworkUrl}|${mediaType}`;
    if (curSig !== lastSemanticSig) {
      metadataRevision += 1;
      lastSemanticSig = curSig;
    }

    const rate = Math.max(0.25, Math.min(4.0, Number(media?.playbackRate) || 1.0));
    const clkState = window.__retuneMediaClock?.syncSnapshot?.({
      trackKey: semanticTrackKey,
      status,
      positionMs: currentTimeSec * 1000,
      durationMs: durationSec * 1000,
      playbackRate: rate
    });

    const volume = media && Number.isFinite(media.volume) ? Math.round(media.volume * 100) : 100;
    const muted = media ? Boolean(media.muted) : false;

    return {
      providerId,
      providerName,
      route,
      isAd,
      isLive,
      contentKind,
      mediaType,
      isVideo: mediaType === 'video',
      mediaVariant: mediaType,
      trackId,
      metadataRevision,
      semanticTrackKey,
      hasTrack,
      title: title || 'Ready to Play',
      artist: artist || providerName,
      album,
      artworkUrl,
      listenUrl,
      trackUrl: listenUrl,
      durationSec,
      durationMs: Math.round(durationSec * 1000),
      currentTimeSec,
      positionMs: Math.round(currentTimeSec * 1000),
      audibleTimeMs: clkState?.audibleTimeMs ?? Math.round(currentTimeSec * 1000),
      pipelineLatencyMs: clkState?.pipelineLatencyMs ?? 0,
      playbackRate: rate,
      status,
      paused,
      buffering,
      volume,
      muted,
      liked,
      videoAvailable: Boolean(vw > 0 && vh > 0),
      videoWidth: vw,
      videoHeight: vh,
      videoProtected: hasDrm,
      captionsAvailable: captions.available,
      captionsEnabled: captions.enabled,
      captionTracklist: captions.tracklist,
      captionLines: captions.lines,
      queueStatus: queue.queueStatus,
      queueHash: queue.queueHash,
      activeQueueIndex: queue.activeQueueIndex,
      queueItems: queue.queueItems,
      audioDiag: window.__retuneAudioEngine?.getDiagnostics?.() || null,
      capabilities: {
        canPlayPause: Boolean(media),
        canPrev,
        canNext,
        canSeek: Boolean(media && !isLive && durationSec > 0),
        canVolume: Boolean(media),
        canRepeat: providerId === 'soundcloud',
        canShuffle: providerId === 'soundcloud',
        canLike,
        canTheater,
        canFullscreen,
        canCaptions,
        canPip: Boolean(media && media.tagName === 'VIDEO' && !hasDrm && document.pictureInPictureEnabled),
        canAudioProcess: !hasDrm,
        canNeuralStems: Boolean(canNeuralStems && !hasDrm && !isLive),
        canQueueSelect: queue.queueItems.length > 0
      },
      lastConfirmedAt: Date.now()
    };
  }

  function pushTelemetry(snap) {
    if (!window.retuneApp?.emitPlaybackState) return;
    if (!snap.hasTrack || snap.status === 'idle') {
      if (lastTelemetrySig !== '') {
        lastTelemetrySig = '';
        window.retuneApp.clearPlaybackState?.();
      }
      return;
    }
    const now = Date.now();
    const sig = `${snap.providerId}|${snap.trackId}|${snap.title}|${snap.artist}|${snap.status}|${snap.isLive ? 1 : 0}|${snap.mediaType}|${snap.artworkUrl}`;
    const timeMoved = Math.floor(snap.currentTimeSec) !== Math.floor(lastPushSig.split('|')[5] || -1);
    if (sig === lastTelemetrySig && (!timeMoved || now - lastTelemetryAt < 1000)) {
      return;
    }
    lastTelemetrySig = sig;
    lastTelemetryAt = now;
    window.retuneApp.emitPlaybackState({
      providerId: snap.providerId,
      providerName: snap.providerName,
      trackId: snap.trackId,
      title: snap.title,
      artist: snap.artist,
      album: snap.album,
      artworkUrl: snap.artworkUrl,
      listenUrl: snap.listenUrl,
      status: snap.status,
      mediaType: snap.mediaType,
      isVideo: snap.isVideo,
      isLive: snap.isLive,
      contentKind: snap.contentKind,
      durationMs: snap.durationMs,
      positionMs: snap.positionMs,
      isPlaying: snap.status === 'playing'
    });
  }

  function notify(force = false) {
    const snap = buildSnapshot();
    const sig = [
      snap.route, snap.metadataRevision, snap.status, snap.isLive ? 1 : 0, snap.isAd ? 1 : 0,
      Math.floor(snap.currentTimeSec), Math.round(snap.durationSec), snap.volume, snap.muted ? 1 : 0,
      snap.videoWidth, snap.videoHeight, snap.captionsEnabled ? 1 : 0, snap.queueHash
    ].join('|');
    lastSnapshot = snap;
    if (force || sig !== lastPushSig) {
      pushTelemetry(snap);
      lastPushSig = sig;
      for (const cb of listeners) {
        try { cb(snap); } catch {}
      }
      try {
        window.dispatchEvent(new CustomEvent('retune:media-session-changed', { detail: snap }));
      } catch {}
    }
    return snap;
  }

  function scheduleNotify(force = false) {
    if (reconcileTimer) {
      if (!force) return;
      clearTimeout(reconcileTimer);
    }
    reconcileTimer = setTimeout(() => {
      reconcileTimer = null;
      bindMediaEvents();
      notify(force);
    }, force ? 20 : 120);
  }

  function bindMediaEvents() {
    const pid = detectProviderId();
    const media = findActiveMedia(pid);
    if (!media || media === observedMedia) return;
    observedMedia = media;
    ['play', 'pause', 'ended', 'seeked', 'ratechange', 'volumechange', 'loadedmetadata', 'loadeddata', 'playing', 'error'].forEach((ev) => {
      media.addEventListener(ev, () => scheduleNotify(true), { passive: true });
    });
  }

  async function dispatchCommand(action, value) {
    const pid = detectProviderId();
    const media = findActiveMedia(pid);
    const mp = pid === 'youtube' ? document.getElementById('movie_player') : null;
    if (action === 'playPause') {
      if (media) {
        if (media.paused) await media.play().catch(() => {});
        else media.pause();
        notify(true);
        return { ok: true, confirmed: true };
      }
      return { ok: false, confirmed: false };
    }
    if (action === 'seek' && media && Number.isFinite(Number(value))) {
      const dur = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : Infinity;
      const clamped = Math.max(0, Math.min(dur, Number(value)));
      try { mp?.seekTo?.(clamped, true); } catch {}
      media.currentTime = clamped;
      window.__retuneMediaClock?.seekReset?.(clamped * 1000);
      notify(true);
      return { ok: true, confirmed: true, currentTimeSec: media.currentTime };
    }
    if (action === 'volume' && media && Number.isFinite(Number(value))) {
      const norm = Math.max(0, Math.min(1, Number(value)));
      try { mp?.setVolume?.(Math.round(norm * 100)); } catch {}
      media.volume = norm;
      if (norm > 0 && media.muted) media.muted = false;
      notify(true);
      return { ok: true, confirmed: true, volume: Math.round(norm * 100) };
    }
    if (action === 'mute' && media) {
      const next = typeof value === 'boolean' ? value : !media.muted;
      try { if (next) mp?.mute?.(); else mp?.unMute?.(); } catch {}
      media.muted = next;
      notify(true);
      return { ok: true, confirmed: true, muted: next };
    }
    if (action === 'next') {
      const btn = pid === 'youtube'
        ? document.querySelector('#movie_player .ytp-next-button')
        : document.querySelector('.skipControl__next');
      if (btn) { btn.click(); setTimeout(() => scheduleNotify(true), 200); return { ok: true, confirmed: true }; }
      return { ok: false, confirmed: false };
    }
    if (action === 'prev') {
      const btn = pid === 'youtube'
        ? document.querySelector('#movie_player .ytp-prev-button')
        : document.querySelector('.skipControl__previous');
      if (btn) { btn.click(); setTimeout(() => scheduleNotify(true), 200); return { ok: true, confirmed: true }; }
      if (media && media.currentTime > 3) { media.currentTime = 0; return { ok: true, confirmed: true }; }
      return { ok: false, confirmed: false };
    }
    if (action === 'like' && pid === 'youtube') {
      const btn = document.querySelector('like-button-view-model button, ytd-segmented-like-dislike-button-renderer button[aria-label*="like" i]');
      if (btn) { btn.click(); setTimeout(() => scheduleNotify(true), 150); return { ok: true, confirmed: true }; }
      return { ok: false, confirmed: false };
    }
    if (action === 'theater') {
      const sel = pid === 'youtube' ? '#movie_player .ytp-size-button' : '[data-a-target="player-theatre-mode-button"]';
      const btn = document.querySelector(sel);
      if (btn) { btn.click(); return { ok: true, confirmed: true }; }
      return { ok: false, confirmed: false };
    }
    if (action === 'fullscreen') {
      const sel = pid === 'youtube' ? '#movie_player .ytp-fullscreen-button' : '[data-a-target="player-fullscreen-button"]';
      const btn = document.querySelector(sel);
      if (btn) { btn.click(); return { ok: true, confirmed: true }; }
      return { ok: false, confirmed: false };
    }
    if (action === 'captions' && pid === 'youtube') {
      const btn = document.querySelector('#movie_player .ytp-subtitles-button');
      if (btn) { btn.click(); setTimeout(() => scheduleNotify(true), 150); return { ok: true, confirmed: true }; }
      return { ok: false, confirmed: false };
    }
    if (action === 'pip' && media && media.tagName === 'VIDEO' && document.pictureInPictureEnabled) {
      if (document.pictureInPictureElement) await document.exitPictureInPicture().catch(() => {});
      else await media.requestPictureInPicture().catch(() => {});
      return { ok: true, confirmed: true };
    }
    if (action === 'queueSelect' && pid === 'youtube' && Number.isFinite(Number(value))) {
      const rows = document.querySelectorAll('ytd-playlist-panel-renderer ytd-playlist-panel-video-renderer a#wc-endpoint');
      const target = rows[Number(value)];
      if (target) { target.click(); setTimeout(() => scheduleNotify(true), 250); return { ok: true, confirmed: true }; }
      return { ok: false, confirmed: false };
    }
    return { ok: false, confirmed: false, unavailableReason: `Unsupported command: ${action}` };
  }

  function start() {
    bindMediaEvents();
    notify(true);
    ['yt-navigate-finish', 'yt-page-data-updated', 'popstate', 'visibilitychange'].forEach((ev) => {
      window.addEventListener(ev, () => {
        if (ev === 'yt-navigate-finish') {
          if (captionObserver) { captionObserver.disconnect(); captionObserver = null; }
          liveCaptionCues = [];
          lastCaptionText = '';
          observedMedia = null;
        }
        scheduleNotify(true);
      }, { passive: true });
    });
    window.addEventListener('beforeunload', () => {
      try { window.retuneApp?.clearPlaybackState?.(); } catch {}
    });
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      // Keep polling lightweight; skip entirely when hidden and paused
      const m = observedMedia;
      if (document.hidden && (!m || m.paused)) return;
      bindMediaEvents();
      notify(false);
    }, 1000);
    if (pollTimer.unref) pollTimer.unref();
  }

  const api = {
    version: 2,
    getProviderId: detectProviderId,
    getSnapshot: () => lastSnapshot || buildSnapshot(),
    refresh: () => { bindMediaEvents(); return notify(true); },
    getCapabilities: () => (lastSnapshot || buildSnapshot()).capabilities,
    getCaptionsState: () => {
      const s = lastSnapshot || buildSnapshot();
      return {
        available: s.captionsAvailable,
        enabled: s.captionsEnabled,
        tracklist: s.captionTracklist,
        lines: s.captionLines
      };
    },
    subscribe(cb) {
      if (typeof cb !== 'function') return () => {};
      listeners.add(cb);
      try { cb(lastSnapshot || buildSnapshot()); } catch {}
      return () => listeners.delete(cb);
    },
    subscribeCaptions(cb) {
      if (typeof cb !== 'function') return () => {};
      captionListeners.add(cb);
      return () => captionListeners.delete(cb);
    },
    dispatchCommand
  };

  window.__retuneUniversalMedia = api;
  window.__retuneMediaSession = api;
  start();
})();
