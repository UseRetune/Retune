/**
 * Retune Single Authoritative Media Session (src/runtime/retune-media-session.js)
 *
 * Provider Adapter + Normalized Media Session Layer:
 * - Reads authoritative provider state from official YouTube Music DOM/APIs.
 * - Normalizes playback, repeatMode ('off' | 'all' | 'one'), shuffle, liked,
 *   variant ('audio' | 'video'), route, playerPageOpen, and canonical queueItems.
 * - Dispatches real commands against provider interactive targets and confirms
 *   resulting state transitions instead of mutating fake local UI toggles.
 * - Publishes diffed snapshots to all local Retune surfaces (Playback Deck,
 *   Persistent Panel, Telemetry / Mini Player bridge) with zero duplicate polling.
 */
(() => {
  'use strict';

  if (window.__retuneMediaSession && window.__retuneMediaSession.version >= 1) {
    return;
  }

  const MAX_QUEUE_ITEMS = 40;
  const MAX_PROVENANCE_ENTRIES = 200;
  const USER_INTENT_GUARD_MS = 650;
  const listeners = new Set();
  const pendingCommands = new Map();
  let lastSnapshot = null;
  let lastPushSig = '';
  let lastObservedArtUrl = '';
  let lastNonZeroConfiguredVolume = 100;
  let volumeCmdSeq = 0;
  let lastUserVolumeCmd = null;
  let provenanceEnabled = false;
  let provenanceSessionId = `vol-${Date.now().toString(36)}`;
  const provenanceBuffer = [];
  let lastLoggedVolKey = '';
  let lastLoggedRawPct = null;
  let barObserver = null;
  let queueObserver = null;
  let observedBarNode = null;
  let observedQueueNode = null;
  let observedMediaNode = null;
  let safetyTimer = null;
  let reconcileScheduled = false;
  let metadataRevision = 0;
  let lastSemanticMetaSig = '';
  let lastSemanticTrackKey = '';
  let lastVideoLoadingKey = '';
  let videoLoadingSince = 0;
  let externalVideoStatus = { stageActive: false, transportFailed: false, transportReason: '' };

  function findAuthoritativeProviderMedia(doc = (typeof document !== 'undefined' ? document : null)) {
    if (!doc) return null;
    const isRetuneOwn = (el) => Boolean(
      !el ||
      el.id === 'rt-stage-video' ||
      el.id === 'rt-scene-video' ||
      el.closest?.('#retune-aether-scene-root, #retune-cinematic-stage')
    );
    const preferred = [
      doc.querySelector('#movie_player video.html5-main-video'),
      doc.querySelector('#movie_player video'),
      doc.querySelector('ytmusic-player video')
    ].filter((el) => el && !isRetuneOwn(el));
    if (preferred.length > 0) {
      return preferred.find((el) => el.videoWidth > 0 && el.videoHeight > 0 && !el.ended) || preferred[0];
    }
    const all = Array.from(doc.querySelectorAll('video, audio')).filter((el) => !isRetuneOwn(el));
    if (all.length === 0) return null;
    return all.find((el) => el.tagName === 'VIDEO' && el.videoWidth > 0 && !el.ended) || all[0];
  }

  function inferVersionHint(title, mediaVariant, doc = (typeof document !== 'undefined' ? document : null)) {
    const raw = String(title || '').toLowerCase();
    if (/\b(official\s+(?:music\s+)?video|music\s+video|mv)\b/i.test(raw) || mediaVariant === 'video') return 'music-video';
    if (/\b(live(?:\s+at|\s+from|\s+session|\s+version)?)\b/i.test(raw)) return 'live';
    if (/\b(acoustic)\b/i.test(raw)) return 'acoustic';
    if (/\b(remix)\b/i.test(raw)) return 'remix';
    if (/\b(radio\s*edit)\b/i.test(raw)) return 'radio-edit';
    if (/\b(remaster(?:ed)?)\b/i.test(raw)) return 'remaster';
    if (/\b(extended)\b/i.test(raw)) return 'extended';
    if (/\b(clean)\b/i.test(raw)) return 'clean';
    if (/\b(explicit)\b/i.test(raw) || Boolean(doc?.querySelector?.('ytmusic-player-bar [icon*="EXPLICIT"], ytmusic-player-bar yt-icon[aria-label*="Explicit" i]'))) return 'explicit';
    return 'album';
  }

  function detectProviderVideoSignals(media, trackKey = '', doc = (typeof document !== 'undefined' ? document : null)) {
    const ytmPlayer = doc?.querySelector?.('ytmusic-player');
    const avToggle = doc?.querySelector?.('ytmusic-player-page #av-id, ytmusic-av-toggle');
    const songBtn = avToggle?.querySelector?.('.song-button, tp-yt-paper-button:first-child, button:first-child');
    const vidBtn = avToggle?.querySelector?.('.video-button, tp-yt-paper-button:last-child, button:last-child');

    const hasVideoModeAttr = Boolean(ytmPlayer?.hasAttribute?.('video-mode'));
    const avAttrs = `${avToggle?.getAttribute?.('playback-mode') || ''} ${avToggle?.getAttribute?.('selected-item') || ''} ${avToggle?.className || ''}`.toLowerCase();
    const vidSelected = Boolean(
      vidBtn &&
      (vidBtn.hasAttribute?.('selected') || vidBtn.getAttribute?.('aria-pressed') === 'true' || /active|selected|checked/.test(String(vidBtn.className || '')))
    );
    const songSelected = Boolean(
      songBtn &&
      (songBtn.hasAttribute?.('selected') || songBtn.getAttribute?.('aria-pressed') === 'true' || /active|selected|checked/.test(String(songBtn.className || '')))
    );
    const avOffersSwitchToSong = Boolean(avToggle && /switch to song/i.test(avToggle.textContent || ''));

    const vw = Number(media?.videoWidth) || 0;
    const vh = Number(media?.videoHeight) || 0;
    const readyState = Number(media?.readyState) || 0;
    const hasDrm = Boolean(media?.mediaKeys);
    const paused = media ? Boolean(media.paused || media.ended) : true;
    const hasMediaError = Boolean(media?.error);

    const providerSaysVideo = Boolean(
      hasVideoModeAttr ||
      vidSelected ||
      avOffersSwitchToSong ||
      /video/.test(avAttrs) ||
      (vw > 0 && vh > 0)
    );
    const providerSaysAudioOnly = Boolean(!providerSaysVideo && (songSelected || avToggle) && vw === 0);
    const mediaVariant = providerSaysVideo ? 'video' : 'audio';

    let videoState = 'unknown';
    let videoStateDetail = 'No active media stream.';

    if (!media) {
      videoState = providerSaysVideo ? 'video-presentation-unavailable' : 'audio-only';
      videoStateDetail = providerSaysVideo
        ? 'Provider indicates Video mode, but no live media surface is mounted.'
        : 'Audio-only track.';
    } else if (hasDrm && externalVideoStatus.transportFailed) {
      videoState = 'video-protected';
      videoStateDetail = 'Protected DRM media cannot be captured directly. Use Native Player or Picture-in-Picture.';
    } else if (hasDrm && vw === 0) {
      videoState = 'video-protected';
      videoStateDetail = 'Protected DRM video stream. Use Native Player.';
    } else if (hasMediaError) {
      videoState = 'video-interrupted';
      videoStateDetail = 'Provider media playback reported an interruption.';
    } else if (vw > 0 && vh > 0 && readyState >= 2) {
      if (externalVideoStatus.transportFailed && !externalVideoStatus.stageActive) {
        videoState = 'video-transport-failed';
        videoStateDetail = externalVideoStatus.transportReason || 'Video capture transport failed; canvas fallback or Native Player available.';
      } else if (externalVideoStatus.stageActive) {
        videoState = 'video-active';
        videoStateDetail = hasDrm
          ? `DRM protected (${vw}x${vh})`
          : `Streaming ${vw}x${vh}`;
      } else {
        videoState = 'video-available';
        videoStateDetail = `Video stream ready (${vw}x${vh})`;
      }
    } else if (providerSaysVideo) {
      if (lastVideoLoadingKey !== trackKey) {
        lastVideoLoadingKey = trackKey;
        videoLoadingSince = Date.now();
      }
      const elapsed = Date.now() - videoLoadingSince;
      if (readyState < 2 || (!paused && elapsed < 4000)) {
        videoState = 'video-loading';
        videoStateDetail = 'Video track detected; waiting for decoder frames…';
      } else {
        videoState = 'video-presentation-unavailable';
        videoStateDetail = 'Provider is in Video mode, but decoded frame dimensions are not currently exposed (0x0).';
      }
    } else if (providerSaysAudioOnly || media.tagName === 'AUDIO' || (readyState >= 1 && vw === 0)) {
      lastVideoLoadingKey = '';
      videoState = 'audio-only';
      videoStateDetail = 'Audio-only track.';
    }

    return {
      mediaVariant,
      videoAvailable: Boolean(vw > 0 && vh > 0),
      videoCapable: providerSaysVideo,
      videoState,
      videoStateDetail,
      videoWidth: vw,
      videoHeight: vh,
      videoReadyState: readyState,
      videoProtected: hasDrm
    };
  }

  function clampPct(v, fallback = 100) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
  }

  function sanitizeProvenanceSource(src) {
    const allowed = new Set([
      'deck-popover',
      'deck-inline',
      'mini-player',
      'stage',
      'keyboard',
      'mute-toggle',
      'provider-loudness-normalization',
      'provider-native',
      'profile-restore',
      'unknown'
    ]);
    const s = String(src || '').trim();
    return allowed.has(s) ? s : 'unknown';
  }

  function recordVolumeProvenance(entry) {
    if (!provenanceEnabled) return;
    provenanceBuffer.push({
      ts: new Date().toISOString(),
      sessionId: provenanceSessionId,
      prevVolume: entry.prevVolume ?? null,
      nextVolume: entry.nextVolume ?? null,
      prevMuted: Boolean(entry.prevMuted),
      nextMuted: Boolean(entry.nextMuted),
      rawMediaVolumePct: entry.rawMediaVolumePct ?? null,
      providerVolumePct: entry.providerVolumePct ?? null,
      cmdId: entry.cmdId || null,
      source: sanitizeProvenanceSource(entry.source),
      confirmed: entry.confirmed !== false,
      focused: typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() : false,
      visibilityState: typeof document !== 'undefined' ? (document.visibilityState || 'visible') : 'visible'
    });
    if (provenanceBuffer.length > MAX_PROVENANCE_ENTRIES) {
      provenanceBuffer.splice(0, provenanceBuffer.length - MAX_PROVENANCE_ENTRIES);
    }
  }

  function readAuthoritativeVolume(media, pbBar, moviePlayer, opts = {}) {
    const hasMpGetVol = Boolean(moviePlayer && typeof moviePlayer.getVolume === 'function');
    const hasMpIsMuted = Boolean(moviePlayer && typeof moviePlayer.isMuted === 'function');
    let providerVolumePct = null;
    let providerMuted = null;

    if (hasMpGetVol) {
      try {
        const v = Number(moviePlayer.getVolume());
        if (Number.isFinite(v) && v >= 0 && v <= 100) providerVolumePct = clampPct(v);
      } catch {}
    }
    if (hasMpIsMuted) {
      try {
        providerMuted = Boolean(moviePlayer.isMuted());
      } catch {}
    }

    if (providerVolumePct === null && pbBar) {
      try {
        const slider = pbBar.querySelector('#volume-slider, tp-yt-paper-slider.volume-slider');
        const rawAttr = slider?.value ?? slider?.getAttribute?.('value') ?? slider?.getAttribute?.('aria-valuenow');
        if (rawAttr !== undefined && rawAttr !== null && rawAttr !== '') {
          const sv = Number(rawAttr);
          if (Number.isFinite(sv) && sv >= 0 && sv <= 100) providerVolumePct = clampPct(sv);
        }
      } catch {}
    }

    const rawMediaVolumePct = media && Number.isFinite(media.volume) ? clampPct(media.volume * 100) : null;
    const rawMediaMuted = media ? Boolean(media.muted) : false;

    let volume = providerVolumePct !== null ? providerVolumePct : (rawMediaVolumePct !== null ? rawMediaVolumePct : 100);
    let muted = providerMuted !== null ? providerMuted : rawMediaMuted;

    const guard = opts.intentGuard !== undefined ? opts.intentGuard : lastUserVolumeCmd;
    if (guard && (Date.now() - guard.ts) < USER_INTENT_GUARD_MS) {
      if (Number.isFinite(guard.targetPct)) volume = clampPct(guard.targetPct, volume);
      if (typeof guard.targetMuted === 'boolean') muted = guard.targetMuted;
    }

    return {
      volume,
      muted,
      providerVolumePct,
      rawMediaVolumePct,
      sourceKind: providerVolumePct !== null ? 'movie_player' : 'media_fallback'
    };
  }

  function queryDeepFirst(selector, root = document) {
    try {
      const direct = root.querySelector?.(selector);
      if (direct) return direct;
    } catch {}
    const stack = [root];
    let visited = 0;
    while (stack.length > 0 && visited < 400) {
      const cur = stack.pop();
      visited += 1;
      if (!cur) continue;
      if (cur.shadowRoot) {
        try {
          const hit = cur.shadowRoot.querySelector(selector);
          if (hit) return hit;
        } catch {}
        stack.push(cur.shadowRoot);
      }
      const children = cur.children || [];
      for (let i = children.length - 1; i >= 0; i--) {
        if (children[i].shadowRoot || children[i].tagName?.includes('-')) {
          stack.push(children[i]);
        }
      }
    }
    return null;
  }

  function resolveInteractiveTarget(hostEl) {
    if (!hostEl) return null;
    const inner =
      hostEl.querySelector?.('button:not([disabled]), [role="button"]:not([aria-disabled="true"]), tp-yt-paper-icon-button') ||
      hostEl.shadowRoot?.querySelector?.('button:not([disabled]), #button:not([disabled]), [role="button"]') ||
      null;
    const candidate = inner || hostEl;
    if (
      candidate.hasAttribute?.('disabled') ||
      candidate.getAttribute?.('aria-disabled') === 'true' ||
      hostEl.hasAttribute?.('disabled')
    ) {
      return null;
    }
    return { primary: candidate, host: hostEl };
  }

  function clickResolved(target) {
    if (!target) return false;
    const el = target.primary || target.host;
    if (typeof el?.click === 'function') {
      el.click();
      return true;
    }
    try {
      el?.dispatchEvent?.(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
      return true;
    } catch {
      return false;
    }
  }

  function detectProviderRoute() {
    const p = location.pathname || '/';
    if (p.startsWith('/watch')) return 'watch';
    if (p.startsWith('/search')) return 'search';
    if (p.startsWith('/explore')) return 'explore';
    if (p.startsWith('/library')) return 'library';
    if (p.startsWith('/channel/')) return 'artist';
    if (p.startsWith('/browse/MPRE') || p.startsWith('/browse/OLAK')) return 'album';
    if (p.startsWith('/playlist') || p.startsWith('/browse/VL')) return 'playlist';
    return 'home';
  }

  function normalizeArtworkUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s || s === location.href || /^data:image\/gif/i.test(s)) return '';
    return s;
  }

  function pickLargestMediaSessionArt(artworkList) {
    if (!Array.isArray(artworkList) || artworkList.length === 0) return '';
    let bestUrl = '';
    let bestArea = -1;
    for (const item of artworkList) {
      const candidate = normalizeArtworkUrl(item?.src);
      if (!candidate) continue;
      let area = 0;
      const m = String(item?.sizes || '').match(/(\d+)x(\d+)/);
      if (m) area = Number(m[1]) * Number(m[2]);
      if (area > bestArea) {
        bestArea = area;
        bestUrl = candidate;
      }
    }
    return bestUrl;
  }

  function resolveGenuineArtwork(opts = {}) {
    const {
      pbBar,
      moviePlayer,
      lyrMeta,
      isAd,
      title,
      trackId,
      onAsyncLoad,
      doc = (typeof document !== 'undefined' ? document : null),
      nav = (typeof navigator !== 'undefined' ? navigator : null)
    } = opts;
    if (isAd) {
      const msAd = pickLargestMediaSessionArt(nav?.mediaSession?.metadata?.artwork);
      return msAd || '';
    }

    const msArt = pickLargestMediaSessionArt(nav?.mediaSession?.metadata?.artwork);
    if (msArt) {
      lastObservedArtUrl = msArt;
      return msArt;
    }

    const barImgs = pbBar?.querySelectorAll?.('img.image, .thumbnail-image-wrapper img, img') || [];
    for (const imgEl of barImgs) {
      const src = normalizeArtworkUrl(imgEl.currentSrc || imgEl.src);
      if (!src) continue;
      if (imgEl.complete && imgEl.naturalWidth > 1) {
        lastObservedArtUrl = src;
        return src;
      }
      if (!imgEl.__rtArtLoadBound && typeof imgEl.addEventListener === 'function' && typeof onAsyncLoad === 'function') {
        imgEl.__rtArtLoadBound = true;
        imgEl.addEventListener('load', () => onAsyncLoad(), { passive: true });
        imgEl.addEventListener('error', () => onAsyncLoad(), { passive: true });
      }
      // Valid HTTPS image URL currently decoding — prefer showing genuine image over placeholder
      if (/^https?:\/\//i.test(src)) {
        return src;
      }
    }

    const selectedQueueImg = doc?.querySelector?.('ytmusic-player-queue-item[selected] img, ytmusic-player img.image, ytmusic-player img');
    if (selectedQueueImg) {
      const qSrc = normalizeArtworkUrl(selectedQueueImg.currentSrc || selectedQueueImg.src);
      if (qSrc && ((selectedQueueImg.complete && selectedQueueImg.naturalWidth > 1) || /^https?:\/\//i.test(qSrc))) {
        return qSrc;
      }
    }

    // Use lyrics metadata artwork ONLY when title matches active track cleanly (zero stale track leakage)
    const normTitle = String(title || '').trim().toLowerCase();
    const normLyrTitle = String(lyrMeta?.title || '').trim().toLowerCase();
    if (lyrMeta?.artwork && (!normTitle || !normLyrTitle || normLyrTitle === normTitle)) {
      const lyrArt = normalizeArtworkUrl(lyrMeta.artwork);
      if (lyrArt) return lyrArt;
    }

    const vid = String(trackId || moviePlayer?.getVideoData?.()?.video_id || '').trim();
    if (/^[a-zA-Z0-9_-]{8,16}$/.test(vid)) {
      return `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
    }
    return '';
  }

  function sanitizeProviderHref(rawHref) {
    const s = String(rawHref || '').trim();
    if (!s || /^javascript:|^data:|^vbscript:/i.test(s)) return '';
    if (s.startsWith('/')) return s;
    try {
      const origin = typeof location !== 'undefined' && location.origin && location.origin !== 'null'
        ? location.origin
        : 'https://music.youtube.com';
      const u = new URL(s, origin);
      if (u.origin === 'https://music.youtube.com' || u.hostname === 'music.youtube.com' || u.origin === origin) {
        return `${u.pathname}${u.search}${u.hash}`;
      }
    } catch {}
    return '';
  }

  function classifyHrefKind(href) {
    if (!href) return 'unknown';
    if (href.startsWith('/channel/') || href.includes('/channel/UC')) return 'artist';
    if (href.startsWith('/browse/MPRE') || href.includes('/browse/MPRE')) return 'album';
    if (href.startsWith('/playlist') || href.includes('list=')) return 'playlist';
    if (href.startsWith('/browse/')) return 'album';
    if (href.startsWith('/watch')) return 'track';
    return 'browse';
  }

  function extractMediaLinks(pbBar, fallbackQueueRoot = null, isAd = false) {
    const empty = { trackHref: '', artists: [], album: null, playlist: null };
    if (isAd || !pbBar) return empty;
    const subEl = pbBar.querySelector('.byline.ytmusic-player-bar, .subtitle .byline, yt-formatted-string.byline, .byline');
    const titleEl = pbBar.querySelector('.title.ytmusic-player-bar, yt-formatted-string.title, .title');

    const anchors = [];
    if (subEl) {
      subEl.querySelectorAll('a[href]').forEach((a) => {
        const href = sanitizeProviderHref(a.getAttribute('href'));
        const name = String(a.textContent || '').replace(/\s+/g, ' ').trim();
        if (href && name) anchors.push({ name, href, kind: classifyHrefKind(href) });
      });
    }
    if (anchors.length === 0 && fallbackQueueRoot) {
      const selQueue = fallbackQueueRoot.querySelector('ytmusic-player-queue-item[selected] .byline, ytmusic-player-queue-item[selected]');
      selQueue?.querySelectorAll?.('a[href]')?.forEach((a) => {
        const href = sanitizeProviderHref(a.getAttribute('href'));
        const name = String(a.textContent || '').replace(/\s+/g, ' ').trim();
        if (href && name) anchors.push({ name, href, kind: classifyHrefKind(href) });
      });
    }

    let trackHref = '';
    const titleAnchor = titleEl?.tagName === 'A' ? titleEl : titleEl?.querySelector?.('a[href]');
    if (titleAnchor) {
      trackHref = sanitizeProviderHref(titleAnchor.getAttribute('href'));
    }

    const artists = [];
    let album = null;
    let playlist = null;
    const seen = new Set();
    for (const item of anchors) {
      const dedup = `${item.kind}:${item.href}`;
      if (seen.has(dedup)) continue;
      seen.add(dedup);
      if (item.kind === 'artist') {
        artists.push({ name: item.name, href: item.href });
      } else if (item.kind === 'album' && !album) {
        album = { name: item.name, href: item.href };
      } else if (item.kind === 'playlist' && !playlist) {
        playlist = { name: item.name, href: item.href };
      }
    }
    for (const item of anchors) {
      if (item.kind === 'browse' && !album && !artists.some((a) => a.href === item.href)) {
        album = { name: item.name, href: item.href };
      }
    }

    return { trackHref, artists, album, playlist };
  }

  function readRepeatState(pbBar) {
    if (!pbBar) return { repeatMode: 'off', available: false, label: 'Repeat unavailable', element: null };
    const repeatEl = pbBar.querySelector('tp-yt-paper-icon-button.repeat, .repeat, button[aria-label*="Repeat" i]');
    const rawProp = String(pbBar.repeatMode ?? '').toUpperCase();
    const rawAttr = String(pbBar.getAttribute?.('repeat-mode_') || pbBar.getAttribute?.('repeat-mode') || '').toUpperCase();
    const raw = rawProp || rawAttr;
    let repeatMode = 'off';
    if (raw === 'ONE') repeatMode = 'one';
    else if (raw === 'ALL') repeatMode = 'all';
    else if (raw === 'NONE') repeatMode = 'off';
    else if (repeatEl) {
      const lbl = `${repeatEl.getAttribute?.('aria-label') || ''} ${repeatEl.getAttribute?.('title') || ''}`.toLowerCase();
      const iconName = (repeatEl.querySelector?.('yt-icon, tp-yt-iron-icon')?.getAttribute?.('icon') || '').toLowerCase();
      if (/repeat\s*(one|1)\b/.test(lbl) || iconName.includes('repeat_one')) repeatMode = 'one';
      else if (/repeat\s*all\b|repeat\s*on\b/.test(lbl) || iconName === 'yt-icons:repeat' || repeatEl.getAttribute?.('aria-pressed') === 'true') repeatMode = 'all';
    }
    const target = resolveInteractiveTarget(repeatEl);
    return {
      repeatMode,
      available: Boolean(target),
      label: repeatMode === 'one' ? 'Repeat One' : repeatMode === 'all' ? 'Repeat All' : 'Repeat Off',
      element: repeatEl,
      target
    };
  }

  function readShuffleState(pbBar) {
    if (!pbBar) return { shuffled: false, available: false, element: null };
    const shuffleEl = pbBar.querySelector('tp-yt-paper-icon-button.shuffle, .shuffle, button[aria-label*="Shuffle" i]');
    const target = resolveInteractiveTarget(shuffleEl);
    const pressed = shuffleEl?.getAttribute?.('aria-pressed') === 'true' || pbBar.hasAttribute?.('shuffle-active');
    return { shuffled: Boolean(pressed), available: Boolean(target), element: shuffleEl, target };
  }

  function readCanonicalQueue() {
    const queueRoot =
      document.querySelector('ytmusic-player-queue #contents') ||
      document.querySelector('#side-panel #contents') ||
      document.querySelector('ytmusic-player-queue');

    const nodeList = queueRoot
      ? queueRoot.querySelectorAll('ytmusic-player-queue-item, ytmusic-responsive-list-item-renderer')
      : document.querySelectorAll('ytmusic-player-queue-item');

    const items = [];
    let activeQueueIndex = -1;
    const seen = new Set();
    for (let i = 0; i < nodeList.length && items.length < MAX_QUEUE_ITEMS; i++) {
      const node = nodeList[i];
      if (!node || !node.isConnected) continue;
      const title =
        node.querySelector('.song-title, .title')?.textContent?.trim() || '';
      if (!title) continue;
      const artist = node.querySelector('.byline, .secondary-flex-columns')?.textContent?.trim() || '';
      const duration = node.querySelector('.duration')?.textContent?.trim() || '';
      const thumbEl = node.querySelector('img');
      const artworkUrl = thumbEl && thumbEl.complete && thumbEl.naturalWidth > 1
        ? normalizeArtworkUrl(thumbEl.currentSrc || thumbEl.src)
        : '';
      const playState = (node.getAttribute('play-button-state') || '').toLowerCase();
      const selected = node.hasAttribute('selected') || playState === 'playing' || playState === 'paused' || playState === 'loading';
      const playing = playState === 'playing';
      const itemKey = `${items.length}:${title.toLowerCase()}|${artist.toLowerCase()}`;
      if (seen.has(itemKey)) continue;
      seen.add(itemKey);
      if (selected && activeQueueIndex === -1) activeQueueIndex = items.length;
      items.push({
        index: items.length,
        itemKey,
        title,
        artist,
        duration,
        artworkUrl,
        selected,
        playing
      });
    }

    const queueStatus = items.length > 0
      ? 'ready'
      : queueRoot
        ? 'empty'
        : 'unavailable';
    const queueHash = `${queueStatus}:${items.length}:${activeQueueIndex}:${items.slice(0, 20).map((q) => `${q.title}|${q.selected ? 1 : 0}`).join('~')}`;

    return { queueItems: items, activeQueueIndex, queueStatus, queueHash };
  }

  function buildSnapshot() {
    const pbBar = document.querySelector('ytmusic-player-bar');
    const media = findAuthoritativeProviderMedia(document);
    const moviePlayer = document.getElementById('movie_player');
    const playerPage = document.querySelector('ytmusic-player-page');
    const route = detectProviderRoute();
    const playerPageOpen = Boolean(
      playerPage?.hasAttribute?.('player-page-open_') ||
      route === 'watch'
    );

    // Sync lightweight root route/player attributes for layout engine
    try {
      const root = document.documentElement;
      if (root.getAttribute('data-retune-route') !== route) root.setAttribute('data-retune-route', route);
      const openFlag = playerPageOpen ? 'true' : 'false';
      if (root.getAttribute('data-retune-player-open') !== openFlag) root.setAttribute('data-retune-player-open', openFlag);
    } catch {}

    const lyrMeta = window.__retuneLyricsState?.trackMeta || null;
    const isAd = Boolean(
      moviePlayer?.classList?.contains('ad-showing') ||
      moviePlayer?.classList?.contains('ad-interrupting')
    );

    let trackId = lyrMeta?.trackId || '';
    try {
      const sp = new URLSearchParams(location.search || '');
      if (sp.get('v')) trackId = sp.get('v');
    } catch {}
    if (!trackId && moviePlayer && typeof moviePlayer.getVideoData === 'function') {
      try {
        const vd = moviePlayer.getVideoData();
        if (vd?.video_id) trackId = vd.video_id;
      } catch {}
    }

    const titleEl = pbBar?.querySelector('.title.ytmusic-player-bar, yt-formatted-string.title');
    const subEl = pbBar?.querySelector('.byline.ytmusic-player-bar, .subtitle .byline');
    const title = titleEl?.textContent?.trim() || lyrMeta?.title || '';
    const subText = subEl?.textContent?.trim() || '';
    const parts = subText.split('•').map((s) => s.trim()).filter(Boolean);
    const artist = (!isAd && lyrMeta?.artist) ? lyrMeta.artist : (parts[0] || subText || '');
    const album = (!isAd && lyrMeta?.album) ? lyrMeta.album : (parts[1] || '');
    const artworkUrl = resolveGenuineArtwork({
      pbBar,
      moviePlayer,
      lyrMeta,
      isAd,
      title,
      trackId,
      onAsyncLoad: () => scheduleReconcile(true)
    });

    let currentTimeSec = media && Number.isFinite(media.currentTime) ? media.currentTime : 0;
    let durationSec = media && Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
    if (moviePlayer && typeof moviePlayer.getCurrentTime === 'function') {
      try {
        const c = Number(moviePlayer.getCurrentTime());
        if (Number.isFinite(c) && c >= 0) currentTimeSec = c;
      } catch {}
    }
    if (moviePlayer && typeof moviePlayer.getDuration === 'function') {
      try {
        const d = Number(moviePlayer.getDuration());
        if (Number.isFinite(d) && d > 0) durationSec = d;
      } catch {}
    }

    const paused = media ? Boolean(media.paused || media.ended) : true;
    const buffering = media ? Boolean(media.readyState < 3 && !paused) : false;
    const volInfo = readAuthoritativeVolume(media, pbBar, moviePlayer);
    const muted = volInfo.muted;
    const volume = volInfo.volume;
    if (!muted && volume > 0) {
      lastNonZeroConfiguredVolume = volume;
    }

    const volKey = `${volume}|${muted ? 1 : 0}`;
    if (provenanceEnabled && (volKey !== lastLoggedVolKey || (volInfo.rawMediaVolumePct !== null && volInfo.rawMediaVolumePct !== lastLoggedRawPct))) {
      const prevSnap = lastSnapshot;
      const withinUserCmd = Boolean(lastUserVolumeCmd && (Date.now() - lastUserVolumeCmd.ts) < USER_INTENT_GUARD_MS);
      if (!withinUserCmd && prevSnap) {
        if (volKey !== lastLoggedVolKey) {
          const focusedNow = typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() : false;
          recordVolumeProvenance({
            prevVolume: prevSnap.volume,
            nextVolume: volume,
            prevMuted: prevSnap.muted,
            nextMuted: muted,
            rawMediaVolumePct: volInfo.rawMediaVolumePct,
            providerVolumePct: volInfo.providerVolumePct,
            cmdId: null,
            source: (focusedNow && volInfo.providerVolumePct !== null) ? 'provider-native' : 'unknown',
            confirmed: true
          });
        } else if (volInfo.rawMediaVolumePct !== lastLoggedRawPct && volInfo.providerVolumePct !== null) {
          recordVolumeProvenance({
            prevVolume: prevSnap.volume,
            nextVolume: volume,
            prevMuted: prevSnap.muted,
            nextMuted: muted,
            rawMediaVolumePct: volInfo.rawMediaVolumePct,
            providerVolumePct: volInfo.providerVolumePct,
            cmdId: null,
            source: 'provider-loudness-normalization',
            confirmed: true
          });
        }
      }
      lastLoggedVolKey = volKey;
      lastLoggedRawPct = volInfo.rawMediaVolumePct;
    }

    const rep = readRepeatState(pbBar);
    const shuf = readShuffleState(pbBar);
    const likeEl = pbBar?.querySelector('ytmusic-like-button-renderer #button-shape-like button, ytmusic-like-button-renderer button[aria-label*="Like" i]');
    const avToggleEl = document.querySelector('ytmusic-player-page #av-id tp-yt-paper-button, ytmusic-av-toggle button, ytmusic-av-toggle .song-button, ytmusic-av-toggle .video-button');
    const playEl = pbBar?.querySelector('#play-pause-button, .play-pause-button');
    const prevEl = pbBar?.querySelector('.previous-button');
    const nextEl = pbBar?.querySelector('.next-button');
    const queue = readCanonicalQueue();
    const queueRootEl = document.querySelector('ytmusic-player-queue');
    const mediaLinks = extractMediaLinks(pbBar, queueRootEl, isAd);

    const hasTrack = Boolean(title || durationSec > 0 || (media && media.readyState > 0));
    const status = !hasTrack ? 'idle' : buffering ? 'buffering' : paused ? 'paused' : 'playing';

    const normTitle = (title || 'Ready to Play').replace(/\s+/g, ' ').trim();
    const normArtist = (artist || 'YouTube Music').replace(/\s+/g, ' ').trim();
    const normAlbum = (album || '').replace(/\s+/g, ' ').trim();
    const semanticTrackKey = `${trackId || ''}|${normTitle.toLowerCase()}|${normArtist.toLowerCase()}`;
    const vidSignals = detectProviderVideoSignals(media, semanticTrackKey, document);
    const versionHint = inferVersionHint(normTitle, vidSignals.mediaVariant, document);

    const linkSig = `${mediaLinks.trackHref || ''}|${(mediaLinks.artists || []).map((a) => `${a.name}:${a.href}`).join(',')}|${mediaLinks.album?.href || ''}|${mediaLinks.playlist?.href || ''}`;
    const curSemanticSig = `${isAd ? 1 : 0}|${normTitle}|${normArtist}|${normAlbum}|${artworkUrl}|${linkSig}`;
    const meaningfulTrackChange = semanticTrackKey !== lastSemanticTrackKey;
    if (curSemanticSig !== lastSemanticMetaSig) {
      // Only bump metadataRevision on genuine semantic change after initial population or when title/artist/art changed meaningfully
      if (!lastSemanticMetaSig || meaningfulTrackChange || (normTitle !== 'Ready to Play' && curSemanticSig !== lastSemanticMetaSig)) {
        metadataRevision += 1;
      }
      lastSemanticMetaSig = curSemanticSig;
      lastSemanticTrackKey = semanticTrackKey;
    }

    const alternateIds = [];
    if (mediaLinks.trackHref) {
      const m = mediaLinks.trackHref.match(/[?&]v=([a-zA-Z0-9_-]{8,16})/);
      if (m && m[1] && m[1] !== trackId) alternateIds.push(m[1]);
    }
    const recordingIdentity = {
      provider: 'youtube-music',
      providerId: trackId || '',
      alternateIds,
      title: normTitle,
      artist: normArtist,
      album: normAlbum,
      durationMs: Math.round((durationSec || 0) * 1000),
      versionKind: versionHint
    };

    const rate = Math.max(0.25, Math.min(4.0, Number(media?.playbackRate) || 1.0));
    const clkState = window.__retuneMediaClock?.syncSnapshot?.({
      trackKey: semanticTrackKey,
      status,
      positionMs: currentTimeSec * 1000,
      durationMs: durationSec * 1000,
      playbackRate: rate
    });

    return {
      providerId: 'youtube-music',
      providerName: 'YouTube Music',
      route,
      playerPageOpen,
      isAd,
      trackId,
      generation: Number(lyrMeta?.generation) || 0,
      metadataRevision,
      semanticTrackKey,
      recordingIdentity,
      hasTrack,
      title: normTitle,
      artist: normArtist,
      album: normAlbum,
      mediaLinks,
      artworkUrl,
      durationSec,
      currentTimeSec,
      audibleTimeMs: clkState?.audibleTimeMs ?? Math.round(currentTimeSec * 1000),
      pipelineLatencyMs: clkState?.pipelineLatencyMs ?? 0,
      status,
      paused,
      buffering,
      volume,
      muted,
      lastNonZeroVolume: lastNonZeroConfiguredVolume,
      rawMediaVolumePct: volInfo.rawMediaVolumePct,
      providerVolumePct: volInfo.providerVolumePct,
      repeatMode: rep.repeatMode,
      repeatLabel: rep.label,
      shuffle: shuf.shuffled,
      liked: likeEl?.getAttribute?.('aria-pressed') === 'true',
      mediaVariant: vidSignals.mediaVariant,
      videoAvailable: vidSignals.videoAvailable,
      videoCapable: vidSignals.videoCapable,
      videoState: vidSignals.videoState,
      videoStateDetail: vidSignals.videoStateDetail,
      videoWidth: vidSignals.videoWidth,
      videoHeight: vidSignals.videoHeight,
      videoReadyState: vidSignals.videoReadyState,
      videoProtected: vidSignals.videoProtected,
      queueStatus: queue.queueStatus,
      queueHash: queue.queueHash,
      activeQueueIndex: queue.activeQueueIndex,
      queueItems: queue.queueItems,
      audioDiag: window.__retuneAudioEngine?.getDiagnostics?.() || null,
      lyrics: window.__retuneLyricsState || null,
      capabilities: {
        canPlayPause: Boolean(playEl || media),
        canPrev: Boolean(resolveInteractiveTarget(prevEl)),
        canNext: Boolean(resolveInteractiveTarget(nextEl)),
        canSeek: Boolean(media && durationSec > 0),
        canVolume: Boolean(media),
        canRepeat: rep.available && !isAd,
        canShuffle: shuf.available && !isAd,
        canLike: Boolean(likeEl),
        canQueueSelect: queue.queueItems.length > 0,
        canToggleAudioVideo: Boolean(avToggleEl)
      },
      pendingCommands: Array.from(pendingCommands.keys()),
      lastConfirmedAt: Date.now()
    };
  }

  function snapshotSignature(s) {
    return [
      s.route,
      s.playerPageOpen ? 1 : 0,
      s.isAd ? 1 : 0,
      s.metadataRevision,
      s.videoState,
      s.videoWidth,
      s.videoHeight,
      s.mediaVariant,
      s.status,
      Math.floor(s.currentTimeSec),
      Math.round(s.durationSec),
      s.volume,
      s.muted ? 1 : 0,
      s.repeatMode,
      s.shuffle ? 1 : 0,
      s.liked ? 1 : 0,
      s.queueHash,
      s.lyrics?.mode || '',
      s.lyrics?.lines?.length || 0,
      s.lyrics?.statusMessage || ''
    ].join('|');
  }

  function notifySubscribers(force = false) {
    const snap = buildSnapshot();
    const sig = snapshotSignature(snap);
    lastSnapshot = snap;
    if (!force && sig === lastPushSig) return snap;
    lastPushSig = sig;
    for (const cb of listeners) {
      try { cb(snap); } catch {}
    }
    try {
      window.dispatchEvent(new CustomEvent('retune:media-session-changed', { detail: snap }));
    } catch {}
    return snap;
  }

  function scheduleReconcile(force = false) {
    if (reconcileScheduled && !force) return;
    reconcileScheduled = true;
    requestAnimationFrame(() => {
      reconcileScheduled = false;
      ensureObservers();
      notifySubscribers(force);
    });
  }

  async function waitForCondition(predicate, timeoutMs = 320, stepMs = 45) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const res = predicate();
      if (res) return res;
      await new Promise((r) => setTimeout(r, stepMs));
    }
    return null;
  }

  async function dispatchCommand(action, value, meta = {}) {
    const pbBar = document.querySelector('ytmusic-player-bar');
    const media = findAuthoritativeProviderMedia(document);
    const moviePlayer = document.getElementById('movie_player');
    pendingCommands.set(action, Date.now());
    try {
      if (action === 'playPause') {
        const wasPaused = media ? Boolean(media.paused) : null;
        const target = resolveInteractiveTarget(pbBar?.querySelector('#play-pause-button, .play-pause-button'));
        if (target) clickResolved(target);
        if (media && wasPaused !== null && media.paused === wasPaused) {
          if (wasPaused) await media.play?.().catch(() => {});
          else media.pause?.();
        }
        const snap = notifySubscribers(true);
        return { ok: true, confirmed: wasPaused === null ? true : snap.paused !== wasPaused, status: snap.status };
      }

      if (action === 'prev') {
        const target = resolveInteractiveTarget(pbBar?.querySelector('.previous-button'));
        if (!target) return { ok: false, confirmed: false, unavailableReason: 'Previous unavailable in current context.' };
        clickResolved(target);
        setTimeout(() => scheduleReconcile(true), 120);
        return { ok: true, confirmed: true };
      }

      if (action === 'next') {
        const target = resolveInteractiveTarget(pbBar?.querySelector('.next-button'));
        if (!target) return { ok: false, confirmed: false, unavailableReason: 'Next unavailable in current context.' };
        clickResolved(target);
        setTimeout(() => scheduleReconcile(true), 120);
        return { ok: true, confirmed: true };
      }

      if (action === 'repeat') {
        const before = readRepeatState(pbBar);
        if (!before.available || !before.target) {
          return { ok: false, confirmed: false, prevMode: before.repeatMode, nextMode: before.repeatMode, unavailableReason: 'Repeat control unavailable on current stream.' };
        }
        clickResolved(before.target);
        let transitioned = await waitForCondition(() => {
          const cur = readRepeatState(pbBar);
          return cur.repeatMode !== before.repeatMode ? cur : null;
        }, 280, 45);

        if (!transitioned && before.target.host && before.target.host !== before.target.primary) {
          before.target.host.click?.();
          transitioned = await waitForCondition(() => {
            const cur = readRepeatState(pbBar);
            return cur.repeatMode !== before.repeatMode ? cur : null;
          }, 260, 45);
        }

        // Fallback via provider method only if Polymer exposed a queue/store setter cleanly
        if (!transitioned && typeof pbBar?.onRepeatButtonTap === 'function') {
          try {
            pbBar.onRepeatButtonTap();
            transitioned = await waitForCondition(() => {
              const cur = readRepeatState(pbBar);
              return cur.repeatMode !== before.repeatMode ? cur : null;
            }, 220, 45);
          } catch {}
        }

        const after = readRepeatState(pbBar);
        notifySubscribers(true);
        return {
          ok: Boolean(transitioned),
          confirmed: Boolean(transitioned),
          prevMode: before.repeatMode,
          nextMode: after.repeatMode
        };
      }

      if (action === 'shuffle') {
        const before = readShuffleState(pbBar);
        if (!before.available || !before.target) {
          return { ok: false, confirmed: false, unavailableReason: 'Shuffle unavailable on current stream.' };
        }
        clickResolved(before.target);
        const transitioned = await waitForCondition(() => {
          const cur = readShuffleState(pbBar);
          return cur.shuffled !== before.shuffled ? cur : null;
        }, 260, 45);
        setTimeout(() => scheduleReconcile(true), 160);
        notifySubscribers(true);
        return { ok: true, confirmed: Boolean(transitioned), shuffled: readShuffleState(pbBar).shuffled };
      }

      if (action === 'like') {
        const likeBtn = pbBar?.querySelector('ytmusic-like-button-renderer #button-shape-like button, ytmusic-like-button-renderer button[aria-label*="Like" i]');
        const target = resolveInteractiveTarget(likeBtn);
        if (!target) return { ok: false, confirmed: false, unavailableReason: 'Like unavailable.' };
        clickResolved(target);
        setTimeout(() => scheduleReconcile(true), 120);
        return { ok: true, confirmed: true };
      }

      if (action === 'seek' && media && Number.isFinite(Number(value))) {
        const dur = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : Infinity;
        const clamped = Math.max(0, Math.min(dur, Number(value)));
        const mp = document.getElementById('movie_player');
        if (mp && typeof mp.seekTo === 'function') {
          try { mp.seekTo(clamped, true); } catch {}
        }
        media.currentTime = clamped;
        window.__retuneMediaClock?.seekReset?.(clamped * 1000);
        notifySubscribers(true);
        return { ok: true, confirmed: Math.abs(media.currentTime - clamped) < 2, currentTimeSec: media.currentTime };
      }

      if (action === 'mute' && (media || moviePlayer)) {
        const before = readAuthoritativeVolume(media, pbBar, moviePlayer, { intentGuard: null });
        const nextMuted = typeof value === 'boolean' ? value : !before.muted;
        const seq = ++volumeCmdSeq;
        const cmdId = `cmd-${seq}`;
        let targetVol = before.volume;
        if (!nextMuted && before.volume === 0) {
          targetVol = Math.max(5, clampPct(lastNonZeroConfiguredVolume, 100));
        }
        lastUserVolumeCmd = {
          seq,
          ts: Date.now(),
          targetPct: targetVol,
          targetMuted: nextMuted,
          source: meta?.source || 'mute-toggle',
          cmdId
        };
        if (moviePlayer && typeof moviePlayer.mute === 'function' && typeof moviePlayer.unMute === 'function') {
          try {
            if (nextMuted) moviePlayer.mute();
            else {
              moviePlayer.unMute();
              if (before.volume === 0 && typeof moviePlayer.setVolume === 'function') {
                moviePlayer.setVolume(targetVol);
              }
            }
          } catch {}
        } else if (media) {
          media.muted = nextMuted;
          if (!nextMuted && before.volume === 0) {
            media.volume = targetVol / 100;
          }
        }
        const after = readAuthoritativeVolume(media, pbBar, moviePlayer, { intentGuard: null });
        recordVolumeProvenance({
          prevVolume: before.volume,
          nextVolume: targetVol,
          prevMuted: before.muted,
          nextMuted,
          rawMediaVolumePct: after.rawMediaVolumePct,
          providerVolumePct: after.providerVolumePct,
          cmdId,
          source: meta?.source || 'mute-toggle',
          confirmed: true
        });
        lastLoggedVolKey = `${targetVol}|${nextMuted ? 1 : 0}`;
        notifySubscribers(true);
        return { ok: true, confirmed: true, muted: nextMuted, volume: targetVol };
      }

      if (action === 'volume' && (media || moviePlayer) && Number.isFinite(Number(value))) {
        const before = readAuthoritativeVolume(media, pbBar, moviePlayer, { intentGuard: null });
        const normalized01 = Math.max(0, Math.min(1, Number(value)));
        const pct = clampPct(normalized01 * 100);
        const seq = ++volumeCmdSeq;
        const cmdId = `cmd-${seq}`;
        if (pct > 0) lastNonZeroConfiguredVolume = pct;
        lastUserVolumeCmd = {
          seq,
          ts: Date.now(),
          targetPct: pct,
          targetMuted: false,
          source: meta?.source || 'deck-inline',
          cmdId
        };
        if (moviePlayer && typeof moviePlayer.setVolume === 'function') {
          try {
            moviePlayer.setVolume(pct);
            if (pct > 0 && moviePlayer.isMuted?.() && typeof moviePlayer.unMute === 'function') {
              moviePlayer.unMute();
            }
          } catch {}
        } else if (media) {
          media.volume = pct / 100;
          if (pct > 0 && media.muted) media.muted = false;
        }
        const after = readAuthoritativeVolume(media, pbBar, moviePlayer, { intentGuard: null });
        recordVolumeProvenance({
          prevVolume: before.volume,
          nextVolume: pct,
          prevMuted: before.muted,
          nextMuted: false,
          rawMediaVolumePct: after.rawMediaVolumePct,
          providerVolumePct: after.providerVolumePct,
          cmdId,
          source: meta?.source || 'deck-inline',
          confirmed: true
        });
        lastLoggedVolKey = `${pct}|0`;
        notifySubscribers(true);
        return { ok: true, confirmed: true, volume: pct, muted: false };
      }

      if (action === 'queueSelect' && Number.isFinite(Number(value))) {
        const snap = lastSnapshot || buildSnapshot();
        const item = snap.queueItems[Number(value)];
        const queueRoot = document.querySelector('ytmusic-player-queue #contents') || document;
        const rows = queueRoot.querySelectorAll('ytmusic-player-queue-item, ytmusic-responsive-list-item-renderer');
        const targetRow = rows[Number(value)];
        if (!targetRow) return { ok: false, confirmed: false, unavailableReason: 'Queue entry not present in DOM.' };
        const target = resolveInteractiveTarget(
          targetRow.querySelector('ytmusic-play-button-renderer, #play-button, .play-button') || targetRow
        );
        if (target) clickResolved(target);
        else targetRow.click?.();
        setTimeout(() => scheduleReconcile(true), 180);
        return { ok: true, confirmed: Boolean(item) };
      }

      if (action === 'togglePlayerPage') {
        const toggleBtn = pbBar?.querySelector('.toggle-player-page-button, tp-yt-paper-icon-button.toggle-player-page-button');
        const target = resolveInteractiveTarget(toggleBtn);
        if (target) {
          clickResolved(target);
          setTimeout(() => scheduleReconcile(true), 140);
          return { ok: true, confirmed: true };
        }
        return { ok: false, confirmed: false };
      }

      if (action === 'toggleAudioVideo') {
        const avRoot = document.querySelector('ytmusic-player-page #av-id, ytmusic-av-toggle');
        if (!avRoot) return { ok: false, confirmed: false, unavailableReason: 'Audio/Video toggle unavailable for this track.' };
        const desired = value === 'video' ? '.video-button' : value === 'song' ? '.song-button' : null;
        let btn = desired ? avRoot.querySelector(desired) : null;
        if (!btn) {
          const songBtn = avRoot.querySelector('.song-button');
          const vidBtn = avRoot.querySelector('.video-button');
          const isVideo = Boolean(document.querySelector('ytmusic-player[video-mode]') || (media && media.videoWidth > 0));
          btn = isVideo ? (songBtn || vidBtn) : (vidBtn || songBtn);
        }
        const target = resolveInteractiveTarget(btn || avRoot.querySelector('tp-yt-paper-button, button'));
        if (target) {
          clickResolved(target);
          setTimeout(() => scheduleReconcile(true), 180);
          return { ok: true, confirmed: true };
        }
        return { ok: false, confirmed: false, unavailableReason: 'Audio/Video toggle control disabled.' };
      }

      return { ok: false, confirmed: false, unavailableReason: `Unsupported command: ${action}` };
    } finally {
      pendingCommands.delete(action);
      scheduleReconcile(false);
    }
  }

  function ensureObservers() {
    const media = findAuthoritativeProviderMedia(document);
    if (media && media !== observedMediaNode) {
      observedMediaNode = media;
      ['play', 'pause', 'ended', 'seeked', 'ratechange', 'volumechange', 'loadedmetadata', 'loadeddata', 'canplay', 'playing', 'waiting', 'resize', 'emptied', 'error'].forEach((evName) => {
        media.addEventListener(evName, () => scheduleReconcile(evName !== 'timeupdate'), { passive: true });
      });
    }

    const pbBar = document.querySelector('ytmusic-player-bar');
    if (pbBar && pbBar !== observedBarNode) {
      if (barObserver) barObserver.disconnect();
      observedBarNode = pbBar;
      barObserver = new MutationObserver(() => scheduleReconcile(false));
      barObserver.observe(pbBar, {
        attributes: true,
        attributeFilter: ['repeat-mode', 'repeat-mode_', 'shuffle-active', 'src'],
        childList: true,
        subtree: true
      });
    }

    const qRoot = document.querySelector('ytmusic-player-queue #contents') || document.querySelector('ytmusic-player-queue');
    if (qRoot && qRoot !== observedQueueNode) {
      if (queueObserver) queueObserver.disconnect();
      observedQueueNode = qRoot;
      queueObserver = new MutationObserver(() => scheduleReconcile(false));
      queueObserver.observe(qRoot, {
        attributes: true,
        attributeFilter: ['selected', 'play-button-state'],
        childList: true,
        subtree: true
      });
    }
  }

  function startLifecycle() {
    ensureObservers();
    notifySubscribers(true);

    ['yt-navigate-finish', 'yt-page-data-updated', 'popstate', 'retune:lyrics-state-changed'].forEach((evName) => {
      window.addEventListener(evName, () => scheduleReconcile(true), { passive: true });
    });

    if (safetyTimer) clearInterval(safetyTimer);
    safetyTimer = setInterval(() => {
      if (document.hidden) return;
      ensureObservers();
      notifySubscribers(false);
    }, 1000);
    if (safetyTimer.unref) safetyTimer.unref();
  }

  startLifecycle();

  window.__retuneMediaSession = {
    version: 2,
    getSnapshot() {
      return lastSnapshot || buildSnapshot();
    },
    refresh() {
      ensureObservers();
      return notifySubscribers(true);
    },
    dispatchCommand,
    setVolumeProvenanceEnabled(flag) {
      provenanceEnabled = Boolean(flag);
      if (provenanceEnabled) {
        provenanceSessionId = `vol-${Date.now().toString(36)}`;
        const cur = lastSnapshot || buildSnapshot();
        lastLoggedVolKey = `${cur.volume}|${cur.muted ? 1 : 0}`;
        lastLoggedRawPct = cur.rawMediaVolumePct ?? null;
      }
      return provenanceEnabled;
    },
    isVolumeProvenanceEnabled() {
      return provenanceEnabled;
    },
    getVolumeProvenance() {
      return provenanceBuffer.slice();
    },
    clearVolumeProvenance() {
      provenanceBuffer.length = 0;
      return true;
    },
    exportVolumeProvenance() {
      return {
        schema: 'retune.volume-provenance.v1',
        exportedAt: new Date().toISOString(),
        sessionId: provenanceSessionId,
        enabled: provenanceEnabled,
        entryCount: provenanceBuffer.length,
        entries: provenanceBuffer.slice()
      };
    },
    subscribe(cb) {
      if (typeof cb !== 'function') return () => {};
      listeners.add(cb);
      try { cb(lastSnapshot || buildSnapshot()); } catch {}
      return () => listeners.delete(cb);
    },
    reportVideoTransportStatus(patch = {}) {
      externalVideoStatus = {
        ...externalVideoStatus,
        stageActive: typeof patch.stageActive === 'boolean' ? patch.stageActive : externalVideoStatus.stageActive,
        transportFailed: typeof patch.transportFailed === 'boolean' ? patch.transportFailed : externalVideoStatus.transportFailed,
        transportReason: typeof patch.transportReason === 'string' ? patch.transportReason : externalVideoStatus.transportReason
      };
      scheduleReconcile(true);
    },
    _debugHelpers: {
      findAuthoritativeProviderMedia,
      detectProviderVideoSignals,
      inferVersionHint,
      resolveInteractiveTarget,
      readRepeatState,
      readCanonicalQueue,
      detectProviderRoute,
      resolveGenuineArtwork,
      readAuthoritativeVolume,
      recordVolumeProvenance,
      sanitizeProviderHref,
      classifyHrefKind,
      extractMediaLinks
    }
  };
})();
