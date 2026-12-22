/**
 * Retune Shared Word Sync Offset Control (src/runtime/retune-lyrics-offset.js)
 *
 * Non-destructive presentation-layer timing offset (-5000..+5000 ms) persisted
 * per recording + lyric revision. Never modifies source timestamps, timing caches,
 * audio playback latency, community contributions, or canonical click-to-seek.
 *
 * Sign convention:
 *   Negative (-ms, Earlier): lyrics highlight earlier.
 *   Positive (+ms, Later):   lyrics highlight later.
 *   Zero (0 ms):             original synchronization.
 */
(() => {
  'use strict';
  if (window.__retuneLyricsOffset && window.__retuneLyricsOffset.version >= 1) return;

  const MIN_MS = -5000;
  const MAX_MS = 5000;
  const clamp = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(MIN_MS, Math.min(MAX_MS, Math.round(n)));
  };

  let state = { recordingKey: '', revisionHash: '', offsetMs: 0 };
  let loadSeq = 0;

  function formatLabel(ms, compact = false) {
    const v = clamp(ms);
    if (v === 0) return '0ms';
    if (compact) return `${v > 0 ? '+' : ''}${v}ms`;
    return v < 0 ? `Earlier ${v}ms` : `Later +${v}ms`;
  }

  function syncAllControls() {
    document.querySelectorAll('.rt-lyrics-offset-group').forEach((grp) => {
      const compact = grp.dataset.compact === '1';
      const readout = grp.querySelector('[data-offset-readout]');
      const resetBtn = grp.querySelector('[data-offset-reset]');
      const input = grp.querySelector('.rt-lyrics-offset-input');
      if (readout) {
        readout.textContent = formatLabel(state.offsetMs, compact);
        readout.classList.toggle('is-shifted', state.offsetMs !== 0);
      }
      if (resetBtn) {
        resetBtn.disabled = state.offsetMs === 0;
      }
      if (input && document.activeElement !== input) {
        input.value = String(state.offsetMs);
      }
    });
  }

  function applyOffset(ms, { persist = true } = {}) {
    const clamped = clamp(ms);
    state.offsetMs = clamped;
    window.__retuneMediaClock?.setLyricOffsetMs?.(clamped);
    syncAllControls();
    window.dispatchEvent(new CustomEvent('retune-lyrics-offset-changed', {
      detail: { recordingKey: state.recordingKey, revisionHash: state.revisionHash, offsetMs: clamped }
    }));
    if (persist && state.recordingKey && window.retuneApp?.lyricsOffsetSet) {
      window.retuneApp.lyricsOffsetSet(state.recordingKey, state.revisionHash, clamped).catch(() => {});
    }
    return clamped;
  }

  async function setContext({ recordingKey = '', revisionHash = '' } = {}) {
    const rk = String(recordingKey || '');
    const rh = String(revisionHash || '');
    if (rk === state.recordingKey && rh === state.revisionHash) return state.offsetMs;
    state.recordingKey = rk;
    state.revisionHash = rh;
    const seq = ++loadSeq;
    let loaded = 0;
    if (rk && window.retuneApp?.lyricsOffsetGet) {
      try {
        const res = await window.retuneApp.lyricsOffsetGet(rk, rh);
        if (res && res.ok && Number.isFinite(Number(res.offsetMs))) {
          loaded = clamp(res.offsetMs);
        }
      } catch {}
    }
    if (seq !== loadSeq) return state.offsetMs;
    return applyOffset(loaded, { persist: false });
  }

  function mkBtn(label, title, attrs = {}) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rt-lyrics-offset-btn';
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    Object.entries(attrs).forEach(([k, v]) => b.setAttribute(k, v));
    return b;
  }

  function createOffsetControl({ compact = false } = {}) {
    const grp = document.createElement('div');
    grp.className = `rt-lyrics-offset-group${compact ? ' is-compact' : ''}`;
    grp.dataset.compact = compact ? '1' : '0';
    grp.setAttribute('role', 'group');
    grp.setAttribute('aria-label', 'Lyric sync timing offset');

    const bBack100 = mkBtn('«', 'Show lyrics 100 ms earlier (−100 ms)', { 'data-offset-delta': '-100' });
    const bBack25 = mkBtn('−', 'Show lyrics 25 ms earlier (−25 ms)', { 'data-offset-delta': '-25' });
    const readout = document.createElement('button');
    readout.type = 'button';
    readout.className = 'rt-lyrics-offset-readout';
    readout.setAttribute('data-offset-readout', '1');
    readout.title = 'Lyric timing offset (negative = Earlier, positive = Later). Click to type exact ms (−5000 to +5000).';
    readout.textContent = formatLabel(state.offsetMs, compact);
    readout.classList.toggle('is-shifted', state.offsetMs !== 0);

    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'rt-lyrics-offset-input hidden';
    input.min = String(MIN_MS);
    input.max = String(MAX_MS);
    input.step = '25';
    input.value = String(state.offsetMs);
    input.setAttribute('aria-label', 'Lyric sync offset in milliseconds');

    const bFwd25 = mkBtn('+', 'Show lyrics 25 ms later (+25 ms)', { 'data-offset-delta': '25' });
    const bFwd100 = mkBtn('»', 'Show lyrics 100 ms later (+100 ms)', { 'data-offset-delta': '100' });
    const bReset = mkBtn('↺', 'Reset lyric timing offset to 0 ms', { 'data-offset-reset': '1' });
    bReset.disabled = state.offsetMs === 0;

    const commitInput = () => {
      if (input.classList.contains('hidden')) return;
      input.classList.add('hidden');
      readout.classList.remove('hidden');
      applyOffset(input.value, { persist: true });
    };
    const cancelInput = () => {
      input.classList.add('hidden');
      readout.classList.remove('hidden');
      input.value = String(state.offsetMs);
    };

    readout.addEventListener('click', (e) => {
      e.stopPropagation();
      readout.classList.add('hidden');
      input.classList.remove('hidden');
      input.value = String(state.offsetMs);
      input.focus();
      input.select();
    });
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); commitInput(); }
      else if (e.key === 'Escape') { e.preventDefault(); cancelInput(); }
    });
    input.addEventListener('blur', commitInput);

    [bBack100, bBack25, bFwd25, bFwd100].forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        applyOffset(state.offsetMs + Number(btn.getAttribute('data-offset-delta')), { persist: true });
      });
    });
    bReset.addEventListener('click', (e) => {
      e.stopPropagation();
      applyOffset(0, { persist: true });
    });

    if (compact) {
      grp.append(bBack25, readout, input, bFwd25, bReset);
    } else {
      grp.append(bBack100, bBack25, readout, input, bFwd25, bFwd100, bReset);
    }
    return grp;
  }

  window.__retuneLyricsOffset = {
    version: 1,
    MIN_MS,
    MAX_MS,
    getOffset: () => state.offsetMs,
    getContext: () => ({ ...state }),
    setContext,
    setOffset: (ms, opts) => applyOffset(ms, opts),
    stepOffset: (deltaMs) => applyOffset(state.offsetMs + (Number(deltaMs) || 0), { persist: true }),
    createOffsetControl,
    formatLabel
  };
})();
