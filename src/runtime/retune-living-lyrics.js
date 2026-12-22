/**
 * Retune Living Lyrics Renderer (src/runtime/retune-living-lyrics.js)
 *
 * Drives 6 clock-locked Living Lyrics styles from Unified Media Clock 2.0 (`audibleTimeMs`)
 * with honest confidence-aware line-sync fallback, polyphonic duet lanes, click-to-seek,
 * BiDi `dir="auto"`, zero ellipsis truncation, and minimal-motion compliance.
 */
((root) => {
  'use strict';

  const VALID_LIVING_LYRICS_STYLES = new Set([
    'liquid-fill',
    'kinetic-typography',
    'vocal-bloom',
    'spectral-ink',
    'phonetic-flow',
    'polyphonic-duet'
  ]);

  function normalizeStyle(style) {
    const s = String(style || '').trim();
    return VALID_LIVING_LYRICS_STYLES.has(s) ? s : 'liquid-fill';
  }

  /**
   * Flatten multi-lane or single-lane lines into a sorted timeline,
   * preserving participant lane alignment without merging simultaneous voices.
   */
  function normalizeLyricsInput(input) {
    if (!input) return [];
    if (Array.isArray(input.lanes) && input.lanes.length > 0) {
      const merged = [];
      input.lanes.forEach((ln, laneIdx) => {
        const lines = Array.isArray(ln.lines) ? ln.lines : [];
        lines.forEach((li, i) => {
          merged.push({
            ...li,
            id: li.id || `${ln.id || 'lane'}-${i}`,
            participantId: li.participantId || ln.participantId || `lane-${laneIdx + 1}`,
            participantLabel: ln.label || ln.participantId || '',
            laneIdx,
            laneKind: ln.laneKind || 'lead'
          });
        });
      });
      merged.sort((a, b) => (a.startMs || 0) - (b.startMs || 0) || (a.laneIdx || 0) - (b.laneIdx || 0));
      return merged;
    }
    if (Array.isArray(input.lines)) return input.lines;
    if (Array.isArray(input)) return input;
    return [];
  }

  function resolveActiveLyricFrame(lines, audibleTimeMs) {
    const t = Math.max(0, Number(audibleTimeMs) || 0);
    const activeLineIndices = [];
    const activeWords = [];

    for (let i = 0; i < lines.length; i += 1) {
      const ln = lines[i];
      const ls = Number(ln.startMs ?? (ln.timeSec != null ? ln.timeSec * 1000 : 0)) || 0;
      const nextLn = lines[i + 1];
      const fallbackEnd = nextLn ? Number(nextLn.startMs ?? (nextLn.timeSec != null ? nextLn.timeSec * 1000 : ls + 4000)) : ls + 5000;
      const le = Number(ln.endMs) > ls ? Number(ln.endMs) : Math.max(ls + 400, fallbackEnd);

      const isActive = t >= ls && t < le;
      if (isActive) {
        activeLineIndices.push(i);
      }

      if (!ln.fallbackToLine && Array.isArray(ln.words) && ln.words.length > 0 && (isActive || (t >= ls - 150 && t <= le + 150))) {
        for (let w = 0; w < ln.words.length; w += 1) {
          const wd = ln.words[w];
          const ws = Number(wd.startMs) || 0;
          const we = Math.max(ws + 10, Number(wd.endMs) || ws + 60);
          if (t >= ws && t <= we) {
            const prog = Math.max(0, Math.min(1, (t - ws) / (we - ws)));
            activeWords.push({ lineIdx: i, wordIdx: w, progress: prog, word: wd });
          }
        }
      }
    }

    return {
      audibleTimeMs: t,
      activeLineIndices,
      primaryLineIdx: activeLineIndices.length > 0 ? activeLineIndices[0] : -1,
      activeWords
    };
  }

  class LivingLyricsController {
    constructor(container, opts = {}) {
      this.container = container;
      this.style = normalizeStyle(opts.style || 'liquid-fill');
      this.onSeekMs = typeof opts.onSeekMs === 'function' ? opts.onSeekMs : null;
      this.lineClassName = String(opts.lineClassName || '').trim();
      this.wordClassName = String(opts.wordClassName || '').trim();
      this.lines = [];
      this.lineNodes = [];
      this.sig = '';
      this.lastPrimaryIdx = -1;
      this._lastTimeMs = -1;
      this._activeLineIndices = [];
      this._perf = { ticks: 0, domMutations: 0, skippedFrames: 0 };
      this._rafId = null;
      this._clockFn = null;
      this._clockOpts = {};
      this._lastTickTs = 0;
      this._wakeListeners = [];
      if (this.container) {
        this.container.classList.add('rt-living-lyrics');
        this.container.dataset.livingStyle = this.style;
      }
    }

    setStyle(style) {
      this.style = normalizeStyle(style);
      if (this.container) {
        this.container.dataset.livingStyle = this.style;
      }
      this.sig = '';
      this.setLines(this.lines);
    }

    setLines(input) {
      const normalized = normalizeLyricsInput(input);
      const nextSig = normalized.map((l) => `${l.id || ''}:${l.startMs}:${l.text}:${(l.words || []).length}:${l.fallbackToLine}`).join('|');
      this.lines = normalized;
      if (!this.container || nextSig === this.sig) return;
      this.sig = nextSig;
      this.container.replaceChildren();
      this.lineNodes = [];
      this.lastPrimaryIdx = -1;
      this._lastTimeMs = -1;
      this._activeLineIndices = [];

      const doc = this.container.ownerDocument;
      const showParticipants = new Set(normalized.map((l) => l.participantId).filter(Boolean)).size > 1;

      normalized.forEach((ln, idx) => {
        const lineEl = doc.createElement('div');
        const ls = Math.max(0, Math.round(Number(ln.startMs ?? (ln.timeSec != null ? ln.timeSec * 1000 : 0)) || 0));
        const hasRtlScript = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(String(ln.text || ''));
        lineEl.className = this.lineClassName ? `rt-living-line ${this.lineClassName}` : 'rt-living-line';
        lineEl.setAttribute('dir', hasRtlScript ? 'rtl' : 'auto');
        lineEl.style.unicodeBidi = 'plaintext';
        lineEl.dataset.rtl = hasRtlScript ? '1' : '0';
        lineEl.dataset.index = String(idx);
        lineEl.dataset.lineIdx = String(idx);
        lineEl.dataset.time = String(ls / 1000);
        lineEl.dataset.seekMs = String(ls);
        lineEl.dataset.timingState = String(ln.timingState || (ln.predicted ? 'predicted' : (ln.verifiedByHuman ? 'manual' : (ln.fallbackToLine ? 'line-fallback' : 'verified'))));

        if (this.style === 'polyphonic-duet' && showParticipants) {
          lineEl.classList.add((ln.laneIdx || 0) % 2 === 1 ? 'is-duet-right' : 'is-duet-left');
        }

        if (showParticipants && ln.participantLabel) {
          const badge = doc.createElement('span');
          badge.className = 'rt-living-part-badge';
          badge.textContent = ln.participantLabel;
          lineEl.appendChild(badge);
        }

        const wordsWrap = doc.createElement('div');
        wordsWrap.className = 'rt-living-words';
        wordsWrap.setAttribute('dir', hasRtlScript ? 'rtl' : 'auto');
        wordsWrap.style.unicodeBidi = 'plaintext';

        const wordEntries = [];
        // Honest fallback: never fabricate word nodes if confidence is missing or line-sync fallback applies
        if (!ln.fallbackToLine && Array.isArray(ln.words) && ln.words.length > 0) {
          ln.words.forEach((w, wIdx) => {
            const wEl = doc.createElement('span');
            wEl.className = this.wordClassName ? `rt-living-word ${this.wordClassName}` : 'rt-living-word';
            wEl.setAttribute('dir', hasRtlScript ? 'rtl' : 'auto');
            wEl.dataset.wordIdx = String(wIdx);
            wEl.dataset.wordId = String(w.wordId || `${ln.id || `line-${idx + 1}`}:w${wIdx}`);
            wEl.dataset.timingState = String(w.timingState || ln.timingState || (w.predicted ? 'predicted' : 'verified'));
            wEl.dataset.seekMs = String(Math.max(0, Math.round(Number(w.startMs) || ls)));

            const syllEntries = [];
            if (this.style === 'phonetic-flow' && Array.isArray(w.syllables) && w.syllables.length > 0) {
              w.syllables.forEach((sy) => {
                const sEl = doc.createElement('span');
                sEl.className = 'rt-living-syll';
                sEl.textContent = sy.text || '';
                wEl.appendChild(sEl);
                syllEntries.push({
                  el: sEl,
                  startMs: Number(sy.startMs) || Number(w.startMs) || ls,
                  endMs: Number(sy.endMs) || Number(w.endMs) || ls + 80,
                  _st: 0
                });
              });
            } else {
              wEl.textContent = w.text || '';
            }

            wEl.addEventListener('click', (ev) => {
              ev.stopPropagation();
              if (this.onSeekMs) this.onSeekMs(Number(wEl.dataset.seekMs) || ls);
            });
            wordsWrap.appendChild(wEl);
            wordEntries.push({
              el: wEl,
              startMs: Number(w.startMs) || ls,
              endMs: Math.max((Number(w.startMs) || ls) + 10, Number(w.endMs) || ls + 80),
              syllables: syllEntries,
              _st: 0,
              _pct: 0
            });
          });
        } else {
          const lineSpan = doc.createElement('span');
          lineSpan.textContent = ln.text || '';
          wordsWrap.appendChild(lineSpan);
        }

        lineEl.addEventListener('click', () => {
          if (this.onSeekMs) this.onSeekMs(ls);
        });
        lineEl.appendChild(wordsWrap);
        this.container.appendChild(lineEl);

        const nextLn = normalized[idx + 1];
        const nextLs = nextLn ? Number(nextLn.startMs ?? (nextLn.timeSec != null ? nextLn.timeSec * 1000 : ls + 4000)) : ls + 5000;
        const le = Number(ln.endMs) > ls ? Number(ln.endMs) : Math.max(ls + 400, nextLs);
        this.lineNodes.push({ el: lineEl, startMs: ls, endMs: le, words: wordEntries, _mask: 0 });
      });
    }

    _syncLineNode(ln, t, isActive, isPast) {
      let muts = 0;
      const baseMask = (isActive ? 1 : 0) | (isPast ? 2 : 0);
      const prevBase = ln._mask & 3;
      if (prevBase !== baseMask) {
        if ((prevBase & 1) !== (baseMask & 1)) { ln.el.classList.toggle('is-active', isActive); muts += 1; }
        if ((prevBase & 2) !== (baseMask & 2)) { ln.el.classList.toggle('is-past', isPast); muts += 1; }
        ln._mask = (ln._mask & ~3) | baseMask;
      }

      // Past/future lines only need word updates if they aren't already fully settled at sung(2)/future(0).
      const words = ln.words;
      for (let w = 0; w < words.length; w += 1) {
        const wd = words[w];
        const nextSt = t >= wd.endMs ? 2 : (t >= wd.startMs ? 1 : 0);
        const nextPct = nextSt === 2 ? 100 : nextSt === 1 ? Math.round(((t - wd.startMs) / Math.max(1, wd.endMs - wd.startMs)) * 100) : 0;
        if (wd._st !== nextSt) {
          const wasSung = wd._st === 2;
          const wasCur = wd._st === 1;
          const isSung = nextSt === 2;
          const isCur = nextSt === 1;
          if (wasSung !== isSung) { wd.el.classList.toggle('is-sung', isSung); muts += 1; }
          if (wasCur !== isCur) { wd.el.classList.toggle('is-current', isCur); muts += 1; }
          wd._st = nextSt;
        }
        if (wd._pct !== nextPct) {
          wd.el.style.setProperty('--rt-word-progress', `${nextPct}%`);
          wd._pct = nextPct;
          muts += 1;
        }
        const sylls = wd.syllables;
        for (let s = 0; s < sylls.length; s += 1) {
          const sy = sylls[s];
          const sSt = t >= sy.endMs ? 2 : (t >= sy.startMs ? 1 : 0);
          if (sy._st !== sSt) {
            if ((sy._st === 2) !== (sSt === 2)) { sy.el.classList.toggle('is-sung', sSt === 2); muts += 1; }
            if ((sy._st === 1) !== (sSt === 1)) { sy.el.classList.toggle('is-current', sSt === 1); muts += 1; }
            sy._st = sSt;
          }
        }
      }
      return muts;
    }

    _setOverlapClass(ln, on) {
      const has = (ln._mask & 4) !== 0;
      if (has === on) return 0;
      ln.el.classList.toggle('is-overlap-active', on);
      ln._mask = on ? (ln._mask | 4) : (ln._mask & ~4);
      return 1;
    }

    updateAtTime(audibleTimeMs, { autoScroll = false, manualBrowse = false } = {}) {
      const t = Math.max(0, Number(audibleTimeMs) || 0);
      const nodes = this.lineNodes;
      const n = nodes.length;
      if (n === 0) return { firstActiveIdx: -1, activeCount: 0 };
      this._perf.ticks += 1;
      let muts = 0;

      const prevT = this._lastTimeMs;
      const monotonicSmallStep = prevT >= 0 && t >= prevT && (t - prevT) <= 600;
      const nextActive = [];
      let firstActiveIdx = -1;

      if (monotonicSmallStep) {
        // Fast O(active) path: only re-check previously active lines and lines intersecting (prevT..t].
        const visited = new Set();
        const prevActive = this._activeLineIndices;
        let scanFrom = 0;
        if (prevActive.length > 0) {
          scanFrom = Math.max(0, prevActive[0]);
          for (let k = 0; k < prevActive.length; k += 1) {
            const idx = prevActive[k];
            if (idx < 0 || idx >= n) continue;
            visited.add(idx);
            const ln = nodes[idx];
            const isActive = t >= ln.startMs && t < ln.endMs;
            const isPast = t >= ln.endMs;
            if (isActive) {
              nextActive.push(idx);
              if (firstActiveIdx < 0) firstActiveIdx = idx;
            }
            muts += this._syncLineNode(ln, t, isActive, isPast);
          }
        }
        // Check adjacent lines starting before or during t (catches intros, gaps, and overlaps cleanly).
        for (let i = scanFrom; i < n; i += 1) {
          const ln = nodes[i];
          if (ln.startMs > t) break;
          if (visited.has(i)) continue;
          const isActive = t >= ln.startMs && t < ln.endMs;
          const isPast = t >= ln.endMs;
          if (isActive) {
            nextActive.push(i);
            if (firstActiveIdx < 0) firstActiveIdx = i;
            muts += this._syncLineNode(ln, t, true, false);
          } else if (isPast && (ln._mask & 2) === 0) {
            // Line just transitioned past without having been in prevActive.
            muts += this._syncLineNode(ln, t, false, true);
          }
        }
        for (let k = 0; k < prevActive.length; k += 1) {
          const idx = prevActive[k];
          if (idx >= 0 && idx < n && !nextActive.includes(idx)) {
            muts += this._setOverlapClass(nodes[idx], false);
          }
        }
      } else {
        // Initial sync or seek/jump: dirty-checked sweep across all lines (zero redundant writes).
        for (let i = 0; i < n; i += 1) {
          const ln = nodes[i];
          const isActive = t >= ln.startMs && t < ln.endMs;
          const isPast = t >= ln.endMs;
          if (isActive) {
            nextActive.push(i);
            if (firstActiveIdx < 0) firstActiveIdx = i;
          }
          const wantState = isPast ? 2 : (isActive ? 1 : 0);
          const curBase = ln._mask & 3;
          // Skip untouched future/past lines whose words are already settled to the target state.
          const needWordSync = isActive
            || curBase !== ((isActive ? 1 : 0) | (isPast ? 2 : 0))
            || prevT < 0
            || (ln.words.length > 0 && ((wantState === 2 && ln.words[ln.words.length - 1]._st !== 2) || (wantState === 0 && ln.words[0]._st !== 0)));
          if (needWordSync) {
            muts += this._syncLineNode(ln, t, isActive, isPast);
          }
          if (!isActive && (ln._mask & 4) !== 0) {
            muts += this._setOverlapClass(ln, false);
          }
        }
      }

      const activeCount = nextActive.length;
      if (activeCount > 1) {
        for (let k = 0; k < activeCount; k += 1) muts += this._setOverlapClass(nodes[nextActive[k]], true);
      } else if (activeCount === 1) {
        muts += this._setOverlapClass(nodes[nextActive[0]], false);
      }

      this._activeLineIndices = nextActive;
      this._lastTimeMs = t;
      this._perf.domMutations += muts;

      if (autoScroll && !manualBrowse && firstActiveIdx >= 0 && firstActiveIdx !== this.lastPrimaryIdx) {
        this.lastPrimaryIdx = firstActiveIdx;
        try {
          nodes[firstActiveIdx].el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        } catch {
          // ignore
        }
      }
      return { firstActiveIdx, activeCount };
    }

    /**
     * Update timing anchors & state tags in-place after acoustic refinement
     * without destroying DOM nodes, scroll position, or active highlight.
     */
    updateLineTimingsInPlace(input) {
      const normalized = normalizeLyricsInput(input);
      if (normalized.length !== this.lineNodes.length) {
        this.setLines(input);
        return false;
      }
      for (let i = 0; i < normalized.length; i += 1) {
        const ln = normalized[i];
        const node = this.lineNodes[i];
        if (!ln || !node) continue;
        const ls = Math.max(0, Math.round(Number(ln.startMs ?? (ln.timeSec != null ? ln.timeSec * 1000 : 0)) || 0));
        const nextLn = normalized[i + 1];
        const nextLs = nextLn ? Number(nextLn.startMs ?? (nextLn.timeSec != null ? nextLn.timeSec * 1000 : ls + 4000)) : ls + 5000;
        const le = Number(ln.endMs) > ls ? Number(ln.endMs) : Math.max(ls + 400, nextLs);
        node.startMs = ls;
        node.endMs = le;
        node.el.dataset.seekMs = String(ls);
        node.el.dataset.timingState = String(ln.timingState || (ln.predicted ? 'predicted' : (ln.verifiedByHuman ? 'manual' : (ln.fallbackToLine ? 'line-fallback' : 'verified'))));
        if (Array.isArray(ln.words) && ln.words.length === node.words.length) {
          for (let w = 0; w < node.words.length; w += 1) {
            const nw = ln.words[w];
            const weNode = node.words[w];
            const ws = Math.max(0, Math.round(Number(nw.startMs) || ls));
            const we = Math.max(ws + 10, Math.round(Number(nw.endMs) || ws + 80));
            weNode.startMs = ws;
            weNode.endMs = we;
            weNode.el.dataset.seekMs = String(ws);
            weNode.el.dataset.timingState = String(nw.timingState || node.el.dataset.timingState);
          }
        }
      }
      this.lines = normalized;
      this._lastTimeMs = -1;
      return true;
    }

    _detachWakeListeners() {
      for (const [target, ev, fn] of this._wakeListeners) {
        try { target.removeEventListener(ev, fn); } catch {}
      }
      this._wakeListeners = [];
    }

    _scheduleNextRaf() {
      if (this._rafId != null || typeof requestAnimationFrame === 'undefined' || !this._clockFn) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const minIntervalMs = Number(this._clockOpts.minIntervalMs) || 14;
      const tick = (ts) => {
        this._rafId = null;
        if (!this.container || !this.container.isConnected || !this._clockFn) return;
        if (typeof document !== 'undefined' && document.hidden) return;
        const playing = typeof this._clockOpts.isPlaying === 'function' ? this._clockOpts.isPlaying() : true;
        if (!playing) return;
        const now = typeof ts === 'number' ? ts : (typeof performance !== 'undefined' ? performance.now() : Date.now());
        if (this._lastTickTs > 0 && (now - this._lastTickTs) < minIntervalMs) {
          this._perf.skippedFrames += 1;
        } else {
          this._lastTickTs = now;
          this.updateAtTime(this._clockFn(), {
            autoScroll: Boolean(this._clockOpts.autoScroll),
            manualBrowse: Boolean(this._clockOpts.manualBrowse)
          });
        }
        this._rafId = requestAnimationFrame(tick);
      };
      this._rafId = requestAnimationFrame(tick);
    }

    startClockLoop(getAudibleMsFn, opts = {}) {
      this._clockFn = typeof getAudibleMsFn === 'function' ? getAudibleMsFn : null;
      this._clockOpts = opts || {};
      this._lastTickTs = 0;
      this._detachWakeListeners();
      if (!this._clockFn) return;

      const wake = () => {
        if (!this.container || !this.container.isConnected || !this._clockFn) {
          this.stopClockLoop();
          return;
        }
        if (typeof document !== 'undefined' && document.hidden) {
          if (this._rafId != null && typeof cancelAnimationFrame !== 'undefined') {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
          }
          return;
        }
        const playing = typeof this._clockOpts.isPlaying === 'function' ? this._clockOpts.isPlaying() : true;
        if (playing) {
          this._lastTickTs = 0;
          this.updateAtTime(this._clockFn(), {
            autoScroll: Boolean(this._clockOpts.autoScroll),
            manualBrowse: Boolean(this._clockOpts.manualBrowse)
          });
          this._scheduleNextRaf();
        }
      };

      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', wake, { passive: true });
        this._wakeListeners.push([document, 'visibilitychange', wake]);
      }
      const media = typeof this._clockOpts.getMedia === 'function'
        ? this._clockOpts.getMedia()
        : (this._clockOpts.media || (typeof document !== 'undefined' && document.querySelector
          ? document.querySelector('#movie_player video, ytmusic-player video, video, audio')
          : null));
      if (media && media.addEventListener) {
        for (const ev of ['play', 'playing', 'seeked']) {
          media.addEventListener(ev, wake, { passive: true });
          this._wakeListeners.push([media, ev, wake]);
        }
      }
      if (!this._clockOpts.media && typeof window !== 'undefined' && window.__retuneMediaSession?.subscribe) {
        let wasPaused = true;
        const unsub = window.__retuneMediaSession.subscribe((snap) => {
          const isNowPlaying = Boolean(snap && snap.playing === true);
          if (isNowPlaying && wasPaused) wake();
          wasPaused = !isNowPlaying;
        });
        if (typeof unsub === 'function') {
          this._wakeListeners.push([{ removeEventListener: () => unsub() }, 'unsub', wake]);
        }
      }

      const playing = typeof this._clockOpts.isPlaying === 'function' ? this._clockOpts.isPlaying() : true;
      if (playing && !(typeof document !== 'undefined' && document.hidden)) {
        this._scheduleNextRaf();
      }
    }

    stopClockLoop() {
      this._detachWakeListeners();
      if (this._rafId != null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(this._rafId);
      }
      this._rafId = null;
      this._clockFn = null;
    }

    dispose() {
      this.stopClockLoop();
      this.lineNodes = [];
      this.lines = [];
      this._activeLineIndices = [];
      this.sig = '';
      this.lastPrimaryIdx = -1;
      this._lastTimeMs = -1;
      this.container = null;
    }

    getPerfStats() {
      return { ...this._perf, rafActive: this._rafId != null };
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      VALID_LIVING_LYRICS_STYLES,
      normalizeStyle,
      normalizeLyricsInput,
      resolveActiveLyricFrame,
      LivingLyricsController
    };
  }
  if (typeof window !== 'undefined') {
    window.__retuneLivingLyrics = {
      version: 2,
      VALID_LIVING_LYRICS_STYLES: Array.from(VALID_LIVING_LYRICS_STYLES),
      normalizeStyle,
      normalizeLyricsInput,
      resolveActiveLyricFrame,
      LivingLyricsController
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
