/**
 * Retune Unified Media Clock 2.0 (src/runtime/retune-media-clock.js)
 *
 * Single authoritative audible timebase shared across:
 *   - Playback Deck timeline & clock
 *   - Live Synchronized & Word/Syllable Living Lyrics
 *   - Stage, Fullscreen, Side Panel, and Mini Player
 *
 * Compensates for real active DSP + neural worker pipeline latency so
 * visual highlights lock cleanly to what the listener actually hears.
 */
((root) => {
  'use strict';

  class RetuneMediaClock {
    constructor(opts = {}) {
      this._nowFn = typeof opts.nowFn === 'function' ? opts.nowFn : () => performance.now();
      this._latencyFn = typeof opts.latencyFn === 'function' ? opts.latencyFn : () => 0;
      this.listeners = new Set();
      this.trackKey = '';
      this.status = 'idle'; // 'idle' | 'playing' | 'paused'
      this.playbackRate = 1.0;
      this.rawPositionMs = 0;
      this.durationMs = 0;
      this.pipelineLatencyMs = 0;
      this.lyricOffsetMs = 0;
      this.wordSeekPreRollMs = 0;
      this._holdExactAudibleMs = null;
      this._holdExactUntilPerfMs = 0;
      this.anchorPerfMs = this._nowFn();
      this.lastAudibleMs = 0;
    }

    setLatencyProvider(fn) {
      if (typeof fn === 'function') this._latencyFn = fn;
    }

    setLyricOffsetMs(offsetMs) {
      const n = Number(offsetMs);
      this.lyricOffsetMs = Number.isFinite(n) ? Math.max(-10000, Math.min(10000, Math.round(n))) : 0;
      this._holdExactAudibleMs = null;
      this.lastAudibleMs = Math.max(0, this.nowRawMs() - this._effectiveDelayMs() - this.lyricOffsetMs);
      this._emit();
    }

    setWordSeekPreRollMs(ms) {
      const n = Number(ms);
      this.wordSeekPreRollMs = Number.isFinite(n) ? Math.max(0, Math.min(500, Math.round(n))) : 0;
      this._emit();
    }

    computeSeekTargetMs(wordStartMs) {
      const ws = Math.max(0, Number(wordStartMs) || 0);
      return Math.max(0, Math.round(ws - this.wordSeekPreRollMs));
    }

    _effectiveDelayMs() {
      return this.pipelineLatencyMs * this.playbackRate;
    }

    _readLatencyMs() {
      try {
        const v = Number(this._latencyFn());
        return Number.isFinite(v) && v > 0 ? Math.min(4000, v) : 0;
      } catch {
        return 0;
      }
    }

    /**
     * Synchronize authoritative media snapshot from provider <video>/<audio> + DSP state.
     * Snaps immediately on track changes, pause transitions, or seeks (|delta| > 240ms);
     * applies monotonic smoothing during steady continuous playback.
     */
    syncSnapshot({ trackKey = '', status = 'paused', positionMs = 0, durationMs = 0, playbackRate = 1.0, explicitSeek = false } = {}) {
      const now = this._nowFn();
      const prevTrack = this.trackKey;
      const prevStatus = this.status;
      const extrapolatedRaw = this.status === 'playing'
        ? this.rawPositionMs + Math.max(0, now - this.anchorPerfMs) * this.playbackRate
        : this.rawPositionMs;

      const cleanPos = Math.max(0, Number(positionMs) || 0);
      const cleanDur = Math.max(0, Number(durationMs) || 0);
      const cleanRate = Math.max(0.25, Math.min(4.0, Number(playbackRate) || 1.0));
      const cleanStatus = status === 'playing' ? 'playing' : status === 'idle' ? 'idle' : 'paused';
      const isTrackSwitch = Boolean(trackKey && prevTrack && trackKey !== prevTrack);
      const deltaMs = cleanPos - extrapolatedRaw;
      const isSeek = explicitSeek || isTrackSwitch || Math.abs(deltaMs) > 240;

      this.trackKey = String(trackKey || '');
      this.durationMs = cleanDur > 0 ? cleanDur : this.durationMs;
      this.playbackRate = cleanRate;
      this.pipelineLatencyMs = this._readLatencyMs();

      if (isSeek || prevStatus !== cleanStatus || cleanStatus !== 'playing') {
        this.rawPositionMs = cleanPos;
        this.anchorPerfMs = now;
        this.status = cleanStatus;
        this._holdExactAudibleMs = null;
        this.lastAudibleMs = Math.max(0, cleanPos - this._effectiveDelayMs() - this.lyricOffsetMs);
      } else {
        // Gentle monotonic blend during smooth playback to avoid jittering lyrics backward by 2-15ms
        const blended = extrapolatedRaw + deltaMs * 0.35;
        this.rawPositionMs = Math.max(0, cleanDur > 0 ? Math.min(cleanDur, blended) : blended);
        this.anchorPerfMs = now;
        this.status = cleanStatus;
      }

      if (isTrackSwitch || prevStatus !== cleanStatus || isSeek) {
        this._emit();
      }
      return this.getState();
    }

    seekReset(targetMs, { exactAudibleTarget = false } = {}) {
      const now = this._nowFn();
      const pos = Math.max(0, Number(targetMs) || 0);
      this.rawPositionMs = pos;
      this.anchorPerfMs = now;
      this.pipelineLatencyMs = this._readLatencyMs();
      if (exactAudibleTarget) {
        this._holdExactAudibleMs = pos;
        this._holdExactUntilPerfMs = now + Math.max(200, this._effectiveDelayMs() + 120);
        this.lastAudibleMs = pos;
      } else {
        this._holdExactAudibleMs = null;
        this.lastAudibleMs = Math.max(0, pos - this._effectiveDelayMs() - this.lyricOffsetMs);
      }
      this._emit();
      return this.lastAudibleMs;
    }

    nowRawMs() {
      const now = this._nowFn();
      const elapsed = this.status === 'playing' ? Math.max(0, now - this.anchorPerfMs) * this.playbackRate : 0;
      const raw = this.rawPositionMs + elapsed;
      return this.durationMs > 0 ? Math.min(this.durationMs, Math.max(0, raw)) : Math.max(0, raw);
    }

    nowAudibleMs() {
      this.pipelineLatencyMs = this._readLatencyMs();
      const raw = this.nowRawMs();
      let audible = Math.max(0, raw - this._effectiveDelayMs() - this.lyricOffsetMs);
      if (this._holdExactAudibleMs != null) {
        if (this._nowFn() <= this._holdExactUntilPerfMs && audible < this._holdExactAudibleMs) {
          audible = this._holdExactAudibleMs;
        } else {
          this._holdExactAudibleMs = null;
        }
      }
      if (this.status === 'playing' && audible < this.lastAudibleMs && (this.lastAudibleMs - audible) < 60) {
        audible = this.lastAudibleMs;
      }
      this.lastAudibleMs = audible;
      return audible;
    }

    getState() {
      const rawMs = this.nowRawMs();
      const audibleMs = this.nowAudibleMs();
      const effectiveDelayMs = this._effectiveDelayMs();
      return {
        version: 2,
        trackKey: this.trackKey,
        status: this.status,
        playbackRate: this.playbackRate,
        rawTimeMs: Math.round(rawMs),
        audibleTimeMs: Math.round(audibleMs),
        durationMs: Math.round(this.durationMs),
        pipelineLatencyMs: Math.round(this.pipelineLatencyMs),
        effectiveDelayMs: Math.round(effectiveDelayMs),
        lyricOffsetMs: Math.round(this.lyricOffsetMs),
        wordSeekPreRollMs: this.wordSeekPreRollMs,
        updatedAtPerfMs: Math.round(this._nowFn())
      };
    }

    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    unsubscribe(fn) {
      this.listeners.delete(fn);
    }

    _emit() {
      const st = this.getState();
      for (const fn of this.listeners) {
        try {
          fn(st);
        } catch {
          // isolate subscriber failures
        }
      }
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { RetuneMediaClock };
  }
  if (typeof window !== 'undefined' && (!window.__retuneMediaClock || (window.__retuneMediaClock.version || 0) < 2)) {
    const singleton = new RetuneMediaClock({
      latencyFn: () => {
        try {
          return Number(window.__retuneAudioEngine?.getPipelineLatencyMs?.()) || 0;
        } catch {
          return 0;
        }
      }
    });
    singleton.version = 2;
    window.__retuneMediaClock = singleton;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
