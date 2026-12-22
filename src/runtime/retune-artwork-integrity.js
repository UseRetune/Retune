/**
 * Retune Persistent Artwork Integrity Controller (src/runtime/retune-artwork-integrity.js)
 *
 * Prevents cover artwork disappearance across transient empty metadata updates,
 * failed/expired CDN loads, async track-skip races, Video->Album transitions,
 * layout changes, and Stage remounting.
 *
 * Guarantees:
 *  - Recording-scoped bounded LRU cache (default 48 tracks) storing last-known-good URLs
 *  - Never erases valid artwork of the current recording on transient empty metadata
 *  - Never displays previous recording's artwork as current on track change
 *  - Off-screen preload + decode before swapping visible <img> src/opacity
 *  - Monotonic request generation canceling stale async loads on rapid track skipping
 *  - Bounded fallback chain (primary artwork -> ytimg hqdefault/sddefault) + retries
 */
((root) => {
  'use strict';

  function normalizeTrackKey({ trackId = '', videoId = '', title = '', artist = '' } = {}) {
    const id = String(trackId || videoId || '').trim();
    if (id) return `id:${id}`;
    const t = String(title || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const a = String(artist || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (t || a) return `meta:${t}|${a}`;
    return '';
  }

  function extractVideoId(obs = {}) {
    const direct = String(obs.videoId || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(direct)) return direct;
    const tid = String(obs.trackId || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(tid)) return tid;
    const urlStr = String(obs.artworkUrl || '').trim();
    const m = urlStr.match(/\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//);
    return m ? m[1] : '';
  }

  function buildCandidateUrls(artworkUrl, videoId) {
    const out = [];
    const push = (u) => {
      const clean = String(u || '').trim();
      if (!clean) return;
      if (!/^https?:\/\//i.test(clean) && !/^data:image\//i.test(clean)) return;
      if (!out.includes(clean)) out.push(clean);
    };
    push(artworkUrl);
    if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      push(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
      push(`https://i.ytimg.com/vi/${videoId}/sddefault.jpg`);
    }
    return out;
  }

  class ArtworkIntegrityController {
    constructor(opts = {}) {
      this.maxEntries = Math.max(8, Number(opts.maxEntries) || 48);
      this.maxRetries = Math.max(0, Number(opts.maxRetries ?? 2));
      this.retryDelaysMs = Array.isArray(opts.retryDelaysMs) ? opts.retryDelaysMs : [400, 1200];
      this.createImage = typeof opts.createImage === 'function'
        ? opts.createImage
        : (() => (typeof Image !== 'undefined' ? new Image() : null));
      this.cache = new Map(); // trackKey -> { goodUrl, failedUrls: Set<string>, lastGoodAt, videoId }
      this.activeTrackKey = '';
      this.activeGoodUrl = '';
      this.activeVideoId = '';
      this.activeLoadingUrl = '';
      this.requestGen = 0;
      this.pendingTimers = new Set();
    }

    _touch(trackKey, entry) {
      if (this.cache.has(trackKey)) this.cache.delete(trackKey);
      this.cache.set(trackKey, entry);
      while (this.cache.size > this.maxEntries) {
        const oldest = this.cache.keys().next().value;
        this.cache.delete(oldest);
      }
    }

    _clearPendingTimers() {
      for (const tid of this.pendingTimers) {
        clearTimeout(tid);
      }
      this.pendingTimers.clear();
    }

    getLastKnownGood(trackKey) {
      const k = String(trackKey || '').trim();
      if (!k) return '';
      const entry = this.cache.get(k);
      return entry?.goodUrl || '';
    }

    /**
     * Synchronous decision for the current observation.
     * Returns:
     *  - { mode: 'keep-good', url, trackKey }
     *  - { mode: 'load', url, candidates, trackKey, keepCurrentUrl }
     *  - { mode: 'placeholder', trackKey }
     */
    resolveForTrack(obs = {}) {
      const rawKey = normalizeTrackKey(obs);
      const vid = extractVideoId(obs);
      const rawUrl = String(obs.artworkUrl || '').trim();
      const validRawUrl = (/^https?:\/\//i.test(rawUrl) || /^data:image\//i.test(rawUrl)) ? rawUrl : '';

      // Transient empty identity while playing/updating: preserve active recording's good artwork
      if (!rawKey && this.activeTrackKey && this.activeGoodUrl) {
        return { mode: 'keep-good', url: this.activeGoodUrl, trackKey: this.activeTrackKey };
      }

      const trackKey = rawKey;
      const trackChanged = Boolean(trackKey && this.activeTrackKey && trackKey !== this.activeTrackKey);
      if (trackChanged) {
        this._clearPendingTimers();
        this.requestGen += 1;
        this.activeLoadingUrl = '';
        this.activeGoodUrl = '';
      }
      if (trackKey) {
        this.activeTrackKey = trackKey;
        if (vid) this.activeVideoId = vid;
      }

      const entry = trackKey ? (this.cache.get(trackKey) || { goodUrl: '', failedUrls: new Set(), lastGoodAt: 0, videoId: vid }) : null;
      if (entry && vid && !entry.videoId) entry.videoId = vid;
      if (entry && entry.goodUrl) {
        this.activeGoodUrl = entry.goodUrl;
      }

      // Transient empty artworkUrl for SAME recording -> NEVER erase valid artwork!
      if (!validRawUrl) {
        if (entry?.goodUrl) {
          return { mode: 'keep-good', url: entry.goodUrl, trackKey };
        }
        const fallbacks = buildCandidateUrls('', vid || entry?.videoId || '').filter((u) => !entry?.failedUrls?.has(u));
        if (fallbacks.length > 0) {
          return { mode: 'load', url: fallbacks[0], candidates: fallbacks, trackKey, keepCurrentUrl: '' };
        }
        return { mode: 'placeholder', trackKey };
      }

      // Same URL already confirmed good for this track
      if (entry?.goodUrl && entry.goodUrl === validRawUrl) {
        this._touch(trackKey, entry);
        return { mode: 'keep-good', url: entry.goodUrl, trackKey };
      }

      const candidates = buildCandidateUrls(validRawUrl, vid || entry?.videoId || '').filter((u) => !entry?.failedUrls?.has(u));
      if (candidates.length === 0) {
        return entry?.goodUrl
          ? { mode: 'keep-good', url: entry.goodUrl, trackKey }
          : { mode: 'placeholder', trackKey };
      }

      return {
        mode: 'load',
        url: candidates[0],
        candidates,
        trackKey,
        keepCurrentUrl: entry?.goodUrl || ''
      };
    }

    /**
     * Off-screen preload & decode with stale-response cancellation and bounded retries.
     * Invokes `onCommit(url, trackKey)` ONLY if the request is still current for `trackKey`.
     */
    loadWithPreload(resolution, { onCommit, onPlaceholder } = {}) {
      if (!resolution) return;
      if (resolution.mode === 'keep-good') {
        if (typeof onCommit === 'function') onCommit(resolution.url, resolution.trackKey);
        return;
      }
      if (resolution.mode === 'placeholder') {
        if (typeof onPlaceholder === 'function') onPlaceholder(resolution.trackKey);
        return;
      }
      const { trackKey, candidates } = resolution;
      if (!trackKey || !Array.isArray(candidates) || candidates.length === 0) {
        if (typeof onPlaceholder === 'function') onPlaceholder(trackKey);
        return;
      }
      if (this.activeLoadingUrl === `${trackKey}|${candidates[0]}`) {
        return;
      }

      this._clearPendingTimers();
      const myGen = ++this.requestGen;
      this.activeLoadingUrl = `${trackKey}|${candidates[0]}`;

      const attemptCandidate = (candIdx, retryIdx) => {
        if (myGen !== this.requestGen || trackKey !== this.activeTrackKey) return;
        if (candIdx >= candidates.length) {
          this.activeLoadingUrl = '';
          const fallbackGood = this.getLastKnownGood(trackKey);
          if (fallbackGood) {
            if (typeof onCommit === 'function') onCommit(fallbackGood, trackKey);
          } else if (typeof onPlaceholder === 'function') {
            onPlaceholder(trackKey);
          }
          return;
        }
        const url = candidates[candIdx];
        const loader = this.createImage();
        if (!loader) {
          this.activeLoadingUrl = '';
          if (typeof onCommit === 'function') onCommit(url, trackKey);
          return;
        }

        let settled = false;
        const finishOk = () => {
          if (settled) return;
          settled = true;
          loader.onload = null;
          loader.onerror = null;
          if (myGen !== this.requestGen || trackKey !== this.activeTrackKey) {
            try { loader.src = ''; } catch {}
            return;
          }
          try { loader.src = ''; } catch {}
          this.activeLoadingUrl = '';
          this.activeGoodUrl = url;
          const prev = this.cache.get(trackKey) || { goodUrl: '', failedUrls: new Set(), lastGoodAt: 0, videoId: this.activeVideoId };
          prev.goodUrl = url;
          prev.lastGoodAt = Date.now();
          prev.failedUrls.delete(url);
          this._touch(trackKey, prev);
          if (typeof onCommit === 'function') onCommit(url, trackKey);
        };

        const finishFail = () => {
          if (settled) return;
          settled = true;
          loader.onload = null;
          loader.onerror = null;
          try { loader.src = ''; } catch {}
          if (myGen !== this.requestGen || trackKey !== this.activeTrackKey) return;
          if (retryIdx < this.maxRetries) {
            const delay = this.retryDelaysMs[retryIdx] ?? 1000;
            const tid = setTimeout(() => {
              this.pendingTimers.delete(tid);
              attemptCandidate(candIdx, retryIdx + 1);
            }, delay);
            this.pendingTimers.add(tid);
            return;
          }
          const prev = this.cache.get(trackKey) || { goodUrl: '', failedUrls: new Set(), lastGoodAt: 0, videoId: this.activeVideoId };
          prev.failedUrls.add(url);
          this._touch(trackKey, prev);
          attemptCandidate(candIdx + 1, 0);
        };

        loader.onload = () => {
          if (typeof loader.decode === 'function') {
            Promise.resolve(loader.decode()).then(finishOk, () => {
              // If naturalWidth > 0, accept even if decode() throws on certain data URLs
              if ((loader.naturalWidth || 0) > 0) finishOk();
              else finishFail();
            });
          } else {
            finishOk();
          }
        };
        loader.onerror = finishFail;
        loader.src = url;
        if (loader.complete && (loader.naturalWidth || 0) > 0) {
          finishOk();
        }
      };

      attemptCandidate(0, 0);
    }

    reset() {
      this._clearPendingTimers();
      this.requestGen += 1;
      this.activeTrackKey = '';
      this.activeGoodUrl = '';
      this.activeVideoId = '';
      this.activeLoadingUrl = '';
    }
  }

  const api = {
    ArtworkIntegrityController,
    normalizeTrackKey,
    extractVideoId,
    buildCandidateUrls
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.__retuneArtworkIntegrity = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
