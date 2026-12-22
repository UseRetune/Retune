(function initPlaybackMetadataModule(rootFactory) {
  const api = rootFactory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  }
  if (typeof globalThis === 'object' && globalThis) {
    globalThis.__YTMPlaybackMetadata = api;
  }
})(function createPlaybackMetadataApi() {
  'use strict';

  function cleanMetaText(value, maxLen = 180) {
    if (typeof value !== 'string') return '';
    return value
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function normalizeKeySegment(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/\s*\((?:official|lyric|audio|video|visualizer|remaster|feat|ft)[^)]*\)/gi, '')
      .replace(/\s*\[(?:official|lyric|audio|video|visualizer|remaster|feat|ft)[^\]]*\]/gi, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '');
  }

  function titlesMatch(a, b) {
    const na = normalizeKeySegment(a);
    const nb = normalizeKeySegment(b);
    if (!na || !nb) return false;
    return na === nb || na.includes(nb) || nb.includes(na);
  }

  function extractVideoIdFromArtworkUrl(url) {
    if (typeof url !== 'string' || !url) return '';
    const match = url.match(/\/vi(?:_webp)?\/([a-zA-Z0-9_-]{11})\//);
    return match?.[1] ? match[1].trim() : '';
  }

  function upgradeArtworkResolution(url) {
    if (!url || typeof url !== 'string') return '';
    if (url.startsWith('data:') || url.startsWith('blob:')) return '';
    return url.replace(/=w\d+-h\d+[^&?]*/g, '=w1200-h1200-l90-rj');
  }

  function isStatOrLabelPart(part) {
    const text = cleanMetaText(part, 140);
    if (!text) return true;
    if (/\b[\d.,]+\s*[KMBT]?\s*(?:views?|likes?|dislikes?|subscribers?|watching(?:\s+now)?|plays?|streams?)\b/i.test(text)) {
      return true;
    }
    if (/^(?:live|premiere|premiering\s+now|music\s+video|official\s+(?:music\s+)?video|official\s+audio|video)$/i.test(text)) {
      return true;
    }
    return false;
  }

  function isYearPart(part) {
    return /^(?:19|20)\d{2}$/.test(cleanMetaText(part, 16));
  }

  function isAlbumBrowseHref(href = '') {
    const clean = String(href || '');
    return /browse\/(?:MPREb_|OLAK5uy_)/i.test(clean);
  }

  function isArtistBrowseHref(href = '') {
    const clean = String(href || '');
    return /channel\/|browse\/UC/i.test(clean);
  }

  /**
   * Parses YouTube Music player-bar byline text and structured anchor links.
   * Ensures stats ("1.4M views", "50K likes") and standalone release years are never misclassified as albums,
   * and video mode never fabricates or retains unrelated album names.
   */
  function parseBylineMetadata({ rawByline = '', links = [], mediaType = 'song' } = {}) {
    const cleanByline = cleanMetaText(rawByline, 300);
    const safeLinks = Array.isArray(links) ? links : [];

    const artistLinks = [];
    let linkedAlbum = '';
    for (const link of safeLinks) {
      const text = cleanMetaText(link?.text, 140);
      const href = String(link?.href || '');
      if (!text) continue;
      if (isAlbumBrowseHref(href) && !linkedAlbum) {
        linkedAlbum = text;
      } else if (isArtistBrowseHref(href)) {
        artistLinks.push(text);
      }
    }

    const parts = cleanByline
      .split('•')
      .map((p) => cleanMetaText(p, 140))
      .filter(Boolean);

    const hasStatParts = parts.some((p) => isStatOrLabelPart(p));
    const artist = artistLinks.length > 0
      ? artistLinks.join(', ')
      : parts[0] && !isStatOrLabelPart(parts[0])
        ? parts[0]
        : cleanByline && !isStatOrLabelPart(cleanByline)
          ? cleanByline
          : '';

    let album = '';
    if (linkedAlbum) {
      album = linkedAlbum;
    } else if (mediaType !== 'video' && parts.length >= 2) {
      const candidate = parts[1];
      const hasTrailingYear = parts.length >= 3 && isYearPart(parts[2]);
      if (!isStatOrLabelPart(candidate) && (!isYearPart(candidate) || hasTrailingYear)) {
        album = candidate;
      }
    }

    return {
      artist,
      album,
      hasStatParts,
      hasLinkedAlbum: Boolean(linkedAlbum)
    };
  }

  /**
   * Generation-scoped atomic metadata reconciler.
   * Invalidates stale fields on every track or song/video mode transition and
   * prevents cross-track leakage of album, artwork, duration, or artist.
   */
  function createMetadataTracker() {
    let generation = 0;
    let lastSnapshot = null;
    let previousArtwork = '';
    let previousAlbum = '';
    let previousArtist = '';
    let previousDuration = 0;
    let transitionedAtMs = 0;

    function reset(nowMs = Date.now()) {
      if (lastSnapshot !== null) {
        generation += 1;
      }
      lastSnapshot = null;
      previousArtwork = '';
      previousAlbum = '';
      previousArtist = '';
      previousDuration = 0;
      transitionedAtMs = nowMs;
      return generation;
    }

    function reconcile(sources = {}, nowMs = Date.now()) {
      if (sources.isAd) {
        reset(nowMs);
        return { isAd: true, generation, changed: true, snapshot: null };
      }

      const playerBar = sources.playerBar || {};
      const queueItem = sources.queueItem || {};
      const moviePlayer = sources.moviePlayer || {};
      const mediaSession = sources.mediaSession || {};
      const videoElement = sources.videoElement || {};
      const mediaType = sources.mediaType === 'video' ? 'video' : 'song';

      const pbTitle = cleanMetaText(playerBar.title, 180);
      const qTitle = cleanMetaText(queueItem.title, 180);
      const mpTitle = cleanMetaText(moviePlayer.title, 180);
      const msTitle = cleanMetaText(mediaSession.title, 180);

      const title = pbTitle || qTitle || mpTitle || msTitle || '';
      if (!title || /video will play after ad/i.test(cleanMetaText(playerBar.byline, 180))) {
        const hadSnap = lastSnapshot !== null;
        reset(nowMs);
        return { isAd: false, generation, changed: hadSnap, snapshot: null };
      }

      const mpMatchesTitle = !mpTitle || titlesMatch(mpTitle, title);
      const msMatchesTitle = Boolean(msTitle && titlesMatch(msTitle, title));

      // Authoritative trackId resolution tied to the current title
      const pbVideoId = cleanMetaText(playerBar.titleVideoId, 32);
      const thumbVideoId = extractVideoIdFromArtworkUrl(playerBar.thumbUrl || '');
      const mpVideoId = cleanMetaText(moviePlayer.videoId, 32);
      const urlVideoId = cleanMetaText(sources.urlVideoId, 32);

      let trackId = '';
      if (pbVideoId) {
        trackId = pbVideoId;
      } else if (thumbVideoId && (!mpVideoId || mpMatchesTitle || thumbVideoId === mpVideoId)) {
        trackId = thumbVideoId;
      } else if (mpVideoId && (!pbTitle || mpMatchesTitle)) {
        trackId = mpVideoId;
      } else if (urlVideoId && !pbTitle) {
        trackId = urlVideoId;
      }

      const normTitle = normalizeKeySegment(title) || title.toLowerCase();
      const prevNormTitle = lastSnapshot ? normalizeKeySegment(lastSnapshot.title) || lastSnapshot.title.toLowerCase() : '';
      const trackIdChanged = Boolean(
        lastSnapshot &&
          trackId &&
          lastSnapshot.trackId &&
          trackId !== lastSnapshot.trackId
      );
      const titleChanged = Boolean(lastSnapshot && normTitle !== prevNormTitle);
      const mediaTypeChanged = Boolean(lastSnapshot && mediaType !== lastSnapshot.mediaType);
      const isNewGeneration = !lastSnapshot || trackIdChanged || titleChanged || mediaTypeChanged;

      if (isNewGeneration) {
        previousArtwork = lastSnapshot?.artwork || '';
        previousAlbum = lastSnapshot?.album || '';
        previousArtist = lastSnapshot?.artist || '';
        previousDuration = lastSnapshot?.duration || 0;
        transitionedAtMs = nowMs;
        generation += 1;
      }

      const effectiveByline = cleanMetaText(playerBar.byline || queueItem.byline || '', 300);
      const effectiveLinks = Array.isArray(playerBar.links) && playerBar.links.length > 0
        ? playerBar.links
        : queueItem.links || [];

      // Guard against stale DOM byline still displaying previous track's artist/album right after title changes
      const staleBylineAfterTransition = Boolean(
        lastSnapshot &&
          (trackIdChanged || titleChanged) &&
          effectiveByline &&
          effectiveByline === lastSnapshot.rawByline &&
          mpMatchesTitle &&
          moviePlayer.author &&
          normalizeKeySegment(moviePlayer.author) !== normalizeKeySegment(lastSnapshot.artist)
      );

      const parsedByline = staleBylineAfterTransition
        ? { artist: '', album: '', hasStatParts: false, hasLinkedAlbum: false }
        : parseBylineMetadata({
            rawByline: effectiveByline,
            links: effectiveLinks,
            mediaType
          });

      const msArtist = msMatchesTitle ? cleanMetaText(mediaSession.artist, 140) : '';
      const mpAuthor = mpMatchesTitle ? cleanMetaText(moviePlayer.author, 140).replace(/\s*-\s*Topic$/i, '').trim() : '';
      const artist = parsedByline.artist || msArtist || mpAuthor || 'YouTube Music';

      // Critical fix: NEVER leak mediaSession.album when mediaType === 'video' or when mediaSession doesn't match title
      let album = parsedByline.album || '';
      if (!album && mediaType === 'song' && msMatchesTitle && !parsedByline.hasStatParts && !staleBylineAfterTransition) {
        album = cleanMetaText(mediaSession.album, 140);
      }

      // Artwork resolution with cross-generation staleness guard
      let rawThumb = cleanMetaText(playerBar.thumbUrl || '', 2048);
      if (rawThumb.startsWith('data:') || rawThumb.startsWith('blob:')) {
        rawThumb = '';
      }
      if (rawThumb && thumbVideoId && trackId && thumbVideoId !== trackId) {
        rawThumb = '';
      }
      if (!rawThumb && msMatchesTitle && mediaSession.artworkUrl) {
        const msArt = cleanMetaText(mediaSession.artworkUrl, 2048);
        const msArtVid = extractVideoIdFromArtworkUrl(msArt);
        if (!msArtVid || !trackId || msArtVid === trackId) {
          rawThumb = msArt;
        }
      }

      let artwork = upgradeArtworkResolution(rawThumb);
      const withinSettleWindow = nowMs - transitionedAtMs < 2000;
      const sameAlbumRelease = Boolean(
        album &&
          previousAlbum &&
          normalizeKeySegment(album) === normalizeKeySegment(previousAlbum) &&
          normalizeKeySegment(artist) === normalizeKeySegment(previousArtist)
      );
      if (
        artwork &&
        previousArtwork &&
        artwork === previousArtwork &&
        !sameAlbumRelease &&
        (withinSettleWindow || (trackIdChanged && !thumbVideoId))
      ) {
        // Hold off stale image from previous track until DOM swaps to the new artwork
        artwork = '';
      }

      // Duration resolution with transition guard
      const pbDur = Number(playerBar.duration) > 0 ? Math.round(Number(playerBar.duration)) : 0;
      const mpDur = mpMatchesTitle && Number(moviePlayer.duration) > 0 ? Math.round(Number(moviePlayer.duration)) : 0;
      const vidDur = Number(videoElement.duration) > 0 ? Math.round(Number(videoElement.duration)) : 0;
      let duration = pbDur || mpDur || vidDur || 0;
      if (
        duration > 0 &&
        pbDur === 0 &&
        previousDuration > 0 &&
        duration === previousDuration &&
        withinSettleWindow &&
        (trackIdChanged || titleChanged)
      ) {
        duration = 0;
      }

      const snapshot = {
        generation,
        trackId,
        title,
        artist,
        album,
        duration,
        mediaType,
        artwork,
        rawByline: effectiveByline
      };

      lastSnapshot = snapshot;
      return {
        isAd: false,
        generation,
        changed: isNewGeneration,
        snapshot
      };
    }

    return {
      getGeneration: () => generation,
      getLastSnapshot: () => (lastSnapshot ? { ...lastSnapshot } : null),
      isCurrentGeneration: (gen) => gen === generation,
      reset,
      reconcile
    };
  }

  return {
    cleanMetaText,
    normalizeKeySegment,
    titlesMatch,
    extractVideoIdFromArtworkUrl,
    upgradeArtworkResolution,
    isStatOrLabelPart,
    isYearPart,
    parseBylineMetadata,
    createMetadataTracker
  };
});
