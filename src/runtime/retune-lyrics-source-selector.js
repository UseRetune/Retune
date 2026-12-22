/**
 * Retune First-Class Lyrics Source Selector (src/runtime/retune-lyrics-source-selector.js)
 *
 * Compact, portal-mounted overlay dialog usable directly from every lyric surface:
 *   - Cinematic Stage
 *   - Fullscreen Lyrics Overlay
 *   - Side Lyrics Panel
 *   - YouTube Video Studio
 *
 * Features:
 *   - View current source, sync type (Word / Line / Plain / Captions), provenance & recording info
 *   - Search, preview, compare (diff summary), and immediately switch LRCLIB results
 *   - Paste or import Plain / LRC / Enhanced LRC / Lyricsfile YAML / TTML / AudioMap v2 / Timing v1
 *   - Restore Original / Restore Previous from persistent LyricsVersionStore
 *   - Open Lyrics Studio, trigger opt-in Local AI Sync, or Contribute / Publish
 *
 * Zero neural dependencies required for browsing, importing, comparing, or displaying word-synced lyrics.
 */
((root) => {
  'use strict';

  if (root.__retuneLyricsSourceSelector && root.__retuneLyricsSourceSelector.version >= 1) {
    return;
  }

  const OVERLAY_ID = 'retune-lyrics-source-overlay';
  let activeState = null;

  function fmtSec(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (!s) return '0:00';
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function syncBadgeLabel(syncType) {
    if (syncType === 'word') return 'WORD SYNC';
    if (syncType === 'line') return 'LINE SYNC';
    if (syncType === 'plain') return 'PLAIN';
    if (syncType === 'captions') return 'CAPTIONS';
    if (syncType === 'instrumental') return 'INSTRUMENTAL';
    return 'NONE';
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function close() {
    const existing = document.getElementById(OVERLAY_ID);
    if (existing) existing.remove();
    if (activeState?.keyHandler) {
      document.removeEventListener('keydown', activeState.keyHandler, true);
    }
    const prevFocus = activeState?.returnFocus;
    activeState = null;
    try { prevFocus?.focus?.(); } catch {}
  }

  function emitSourceChanged(detail) {
    try {
      window.dispatchEvent(new CustomEvent('retune:lyrics-source-changed', { detail }));
    } catch {}
    try {
      window.retuneApp?.lyricsSourceBroadcast?.({
        recordingKey: detail?.recordingKey || '',
        sourceLabel: detail?.sourceLabel || '',
        syncType: detail?.syncType || 'none',
        provenance: detail?.provenance || ''
      });
    } catch {}
  }

  function normalizeLinesForCompare(lines) {
    return (Array.isArray(lines) ? lines : []).map((l) => ({
      startMs: l.startMs != null ? Number(l.startMs) : Math.round((Number(l.time) || 0) * 1000),
      text: String(l.text || '')
    }));
  }

  function buildCandidateLinesForCompare(cand) {
    if (cand.syncedLyrics) {
      return cand.syncedLyrics.split(/\r?\n/).filter(Boolean).map((raw, idx) => {
        const m = raw.match(/^\[(\d+):(\d+)(?:[.:](\d+))?\]\s*(.*)$/);
        const s = m ? Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number((m[3] || '0').padEnd(3, '0').slice(0, 3)) : idx * 3000;
        const text = (m ? m[4] : raw).replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
        return { startMs: s, text };
      }).filter((l) => l.text);
    }
    return String(cand.plainLyrics || '').split(/\r?\n/).filter(Boolean).map((t, i) => ({
      startMs: i * 3000,
      text: t.trim()
    }));
  }

  function open(opts = {}) {
    close();
    const recording = opts.recording || {};
    const current = opts.currentSource || {};
    const callbacks = opts.callbacks || {};
    const api = window.retuneApp || {};
    const recordingKey = recording.recordingKey
      || `${recording.provider || 'youtube-music'}:${recording.trackId || `${recording.title || ''}-${recording.artist || ''}`}`;

    const state = {
      tab: opts.initialTab || 'search',
      query: `${recording.title || ''} ${recording.artist || ''}`.trim(),
      searching: false,
      results: Array.isArray(opts.initialResults) ? opts.initialResults : [],
      expandedPreviewId: null,
      compareById: {},
      pasteText: '',
      pastePreview: null,
      history: [],
      canRestoreOriginal: Boolean(current.canRestoreOriginal),
      canRestorePrevious: Boolean(current.canRestorePrevious),
      status: '',
      error: '',
      returnFocus: opts.anchorEl || document.activeElement || null,
      keyHandler: null
    };
    activeState = state;

    const overlay = el('div', 'rt-lss-backdrop');
    overlay.id = OVERLAY_ID;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Lyrics Source Selector');
    overlay.addEventListener('pointerdown', (e) => {
      if (e.target === overlay) close();
    });

    const panel = el('div', 'rt-lss-panel');
    overlay.appendChild(panel);

    state.keyHandler = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('keydown', state.keyHandler, true);

    async function loadVersionHistory() {
      if (!api.lyricsVersionGet) return;
      try {
        const res = await api.lyricsVersionGet(recordingKey);
        if (activeState !== state) return;
        state.history = Array.isArray(res?.versions) ? res.versions : [];
        state.canRestoreOriginal = Boolean(res?.canRestoreOriginal);
        state.canRestorePrevious = Boolean(res?.canRestorePrevious);
        if (state.tab === 'versions') render();
      } catch {}
    }

    async function runSearch(queryText) {
      const q = String(queryText || state.query || '').trim();
      state.query = q;
      if (!q) {
        state.error = 'Enter a song title or artist to search LRCLIB.';
        render();
        return;
      }
      state.searching = true;
      state.error = '';
      state.status = `Searching LRCLIB for "${q}"…`;
      render();
      try {
        let rows = [];
        if (api.lyricsSearchLrclib) {
          const res = await api.lyricsSearchLrclib({
            query: q,
            title: recording.title || '',
            artist: recording.artist || '',
            durationSec: Math.round(Number(recording.durationSec) || 0)
          });
          if (!res?.ok) throw new Error(res?.error || 'LRCLIB search failed.');
          rows = Array.isArray(res.results) ? res.results : [];
        } else if (api.hostedInShell) {
          throw new Error('LRCLIB search IPC bridge is unavailable.');
        } else {
          const r = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
            headers: { Accept: 'application/json', 'Lrclib-Client': 'Retune v0.0.1 (https://github.com/UseRetune/Retune)' }
          });
          if (!r.ok) throw new Error(`LRCLIB HTTP ${r.status}`);
          const arr = await r.json();
          rows = (Array.isArray(arr) ? arr : []).map((item) => {
            const hasWord = Boolean(item.hasWordSync || (item.syncedLyrics && /<\d{1,3}:\d{2}/.test(item.syncedLyrics)) || (item.lyricsfile && /\bwords:\s*$/m.test(item.lyricsfile)));
            const hasSync = Boolean(item.syncedLyrics && item.syncedLyrics.trim());
            return {
              ...item,
              hasWordSync: hasWord,
              hasSynced: hasSync,
              hasPlain: Boolean(item.plainLyrics && item.plainLyrics.trim()),
              syncType: hasWord ? 'word' : hasSync ? 'line' : item.plainLyrics ? 'plain' : 'none',
              lineCount: (item.syncedLyrics || item.plainLyrics || '').split(/\r?\n/).filter(Boolean).length,
              durationDeltaSec: recording.durationSec && item.duration ? Number(Math.abs(item.duration - recording.durationSec).toFixed(1)) : null,
              previewLines: (item.syncedLyrics || item.plainLyrics || '').split(/\r?\n/).filter(Boolean).slice(0, 4).map((l) => l.replace(/^\[[^\]]+\]\s*/, '').replace(/<[^>]+>/g, ''))
            };
          });
        }
        if (activeState !== state) return;
        state.results = rows;
        state.status = rows.length > 0 ? `Found ${rows.length} candidate(s).` : 'No matching records found on LRCLIB.';
      } catch (err) {
        if (activeState !== state) return;
        state.error = err?.message || 'LRCLIB search failed.';
        state.status = '';
      } finally {
        if (activeState === state) {
          state.searching = false;
          render();
        }
      }
    }

    async function selectCandidate(cand) {
      state.status = `Applying ${cand.trackName || 'candidate'}…`;
      state.error = '';
      render();
      let parsed = null;
      try {
        if (api.lyricsParseImport) {
          parsed = await api.lyricsParseImport(cand, {
            durationSec: Number(recording.durationSec) || Number(cand.duration) || 0,
            title: recording.title || cand.trackName || '',
            artist: recording.artist || cand.artistName || ''
          });
        }
      } catch {}
      const effectiveSyncType = parsed?.syncType || cand.syncType || (cand.hasWordSync ? 'word' : cand.hasSynced ? 'line' : 'plain');
      const payload = {
        ...cand,
        source: 'lrclib',
        lrclibId: cand.id || null,
        format: parsed?.format || (cand.hasWordSync ? 'lyricsfile-yaml' : cand.hasSynced ? 'lrc' : 'plain'),
        provenance: parsed?.provenance || (cand.hasWordSync ? 'lrclib-lyricsfile' : 'lrclib'),
        syncType: effectiveSyncType,
        hasWordSync: effectiveSyncType === 'word',
        externalWordSync: effectiveSyncType === 'word',
        lines: parsed?.lines || [],
        lyricRevisionHash: parsed?.lyricRevisionHash || ''
      };
      if (api.lyricsVersionSave) {
        try {
          await api.lyricsVersionSave(recordingKey, {
            source: 'lrclib',
            format: payload.format,
            provenance: payload.provenance,
            syncType: payload.syncType,
            lyricRevisionHash: payload.lyricRevisionHash,
            lrclibId: payload.lrclibId,
            label: `LRCLIB #${payload.lrclibId || 'match'} (${syncBadgeLabel(payload.syncType)})`,
            pinned: true,
            trackName: payload.trackName || recording.title || '',
            artistName: payload.artistName || recording.artist || '',
            durationSec: payload.duration || recording.durationSec || 0,
            plainLyrics: payload.plainLyrics || '',
            syncedLyrics: payload.syncedLyrics || '',
            lyricsfile: payload.lyricsfile || '',
            lines: payload.lines
          }, { userExplicit: true });
        } catch {}
      }
      if (typeof callbacks.onSelectSource === 'function') {
        await callbacks.onSelectSource(payload);
      }
      emitSourceChanged({
        recordingKey,
        sourceLabel: `LRCLIB #${payload.lrclibId || ''}`.trim(),
        syncType: payload.syncType,
        provenance: payload.provenance
      });
      close();
    }

    async function validatePaste() {
      const raw = String(state.pasteText || '').trim();
      if (!raw) {
        state.error = 'Paste lyrics or import a file first.';
        render();
        return;
      }
      state.error = '';
      try {
        if (api.lyricsParseImport) {
          const res = await api.lyricsParseImport(raw, {
            durationSec: Number(recording.durationSec) || 0,
            title: recording.title || '',
            artist: recording.artist || ''
          });
          state.pastePreview = res;
        } else {
          const hasWord = /<\d{1,3}:\d{2}/.test(raw);
          const hasLine = /\[\d{1,3}:\d{2}/.test(raw);
          state.pastePreview = {
            ok: true,
            valid: true,
            format: hasWord ? 'elrc' : hasLine ? 'lrc' : 'plain',
            syncType: hasWord ? 'word' : hasLine ? 'line' : 'plain',
            hasWordSync: hasWord,
            errors: [],
            warnings: [],
            stats: { lineCount: raw.split(/\r?\n/).filter(Boolean).length, wordCount: 0 },
            raw
          };
        }
      } catch (err) {
        state.error = err?.message || 'Could not parse input.';
      }
      render();
    }

    async function applyParsedImport(parsed, label = 'Custom Import', rawText = '') {
      if (!parsed || !parsed.valid) {
        state.error = (parsed?.errors || ['Invalid lyrics payload.']).join(' ');
        render();
        return;
      }
      const payload = {
        source: parsed.format === 'plain' ? 'pasted' : 'imported-file',
        format: parsed.format,
        provenance: parsed.provenance || 'imported',
        syncType: parsed.syncType,
        hasWordSync: Boolean(parsed.hasWordSync),
        externalWordSync: Boolean(parsed.hasWordSync),
        lyricRevisionHash: parsed.lyricRevisionHash || '',
        label,
        lines: parsed.lines || [],
        plainLyrics: parsed.format === 'plain' ? (rawText || (parsed.lines || []).map((l) => l.text).join('\n')) : '',
        syncedLyrics: (parsed.format === 'lrc' || parsed.format === 'elrc') ? rawText : '',
        lyricsfile: parsed.format === 'lyricsfile-yaml' ? rawText : '',
        trackName: recording.title || '',
        artistName: recording.artist || '',
        durationSec: Number(recording.durationSec) || 0
      };
      if (api.lyricsVersionSave) {
        try {
          await api.lyricsVersionSave(recordingKey, { ...payload, pinned: true }, { userExplicit: true });
        } catch {}
      }
      if (typeof callbacks.onSelectSource === 'function') {
        await callbacks.onSelectSource(payload);
      }
      emitSourceChanged({ recordingKey, sourceLabel: label, syncType: payload.syncType, provenance: payload.provenance });
      close();
    }

    function render() {
      panel.textContent = '';

      // Header with recording identity and current provenance
      const head = el('div', 'rt-lss-head');
      const idCol = el('div', 'rt-lss-id-col');
      const titleRow = el('div', 'rt-lss-title-row');
      titleRow.append(
        el('strong', 'rt-lss-title', recording.title || 'Lyrics Source'),
        el('span', `rt-lss-badge is-${current.syncType || 'none'}`, syncBadgeLabel(current.syncType || 'none'))
      );
      const subParts = [
        recording.artist || '',
        recording.durationSec ? fmtSec(recording.durationSec) : '',
        current.sourceLabel ? `Active: ${current.sourceLabel}` : '',
        current.provenance ? `(${current.provenance})` : ''
      ].filter(Boolean);
      idCol.append(titleRow, el('div', 'rt-lss-sub', subParts.join(' · ') || 'Select, compare, or import lyrics'));
      const closeBtn = el('button', 'rt-lss-close', '✕');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Close Lyrics Source Selector');
      closeBtn.addEventListener('click', close);
      head.append(idCol, closeBtn);
      panel.appendChild(head);

      // Tabs
      const tabs = el('div', 'rt-lss-tabs');
      [
        ['search', 'Search LRCLIB'],
        ['import', 'Paste / Import'],
        ['versions', 'Versions & Actions']
      ].forEach(([id, lbl]) => {
        const tb = el('button', `rt-lss-tab${state.tab === id ? ' is-active' : ''}`, lbl);
        tb.type = 'button';
        tb.addEventListener('click', () => {
          state.tab = id;
          if (id === 'versions') loadVersionHistory();
          render();
        });
        tabs.appendChild(tb);
      });
      panel.appendChild(tabs);

      const body = el('div', 'rt-lss-body');

      if (state.error) body.appendChild(el('div', 'rt-lss-msg is-error', state.error));
      else if (state.status) body.appendChild(el('div', 'rt-lss-msg', state.status));

      if (state.tab === 'search') {
        const sRow = el('div', 'rt-lss-search-row');
        const inp = el('input', 'rt-lss-input');
        inp.type = 'text';
        inp.placeholder = 'Track title and artist…';
        inp.value = state.query;
        inp.addEventListener('input', () => { state.query = inp.value; });
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            runSearch(inp.value);
          }
        });
        const sBtn = el('button', 'rt-lss-btn is-primary', state.searching ? 'Searching…' : 'Search');
        sBtn.type = 'button';
        sBtn.disabled = state.searching;
        sBtn.addEventListener('click', () => runSearch(inp.value));
        sRow.append(inp, sBtn);
        body.appendChild(sRow);

        const list = el('div', 'rt-lss-list');
        state.results.slice(0, 15).forEach((cand) => {
          const card = el('div', 'rt-lss-card');
          const top = el('div', 'rt-lss-card-top');
          const meta = el('div', 'rt-lss-card-meta');
          meta.append(
            el('div', 'rt-lss-card-title', cand.trackName || cand.name || 'Untitled'),
            el('div', 'rt-lss-card-sub', [
              cand.artistName || 'Unknown Artist',
              cand.albumName || '',
              cand.duration ? fmtSec(cand.duration) : '',
              cand.durationDeltaSec != null ? `Δ${cand.durationDeltaSec}s` : '',
              cand.lineCount ? `${cand.lineCount} lines` : ''
            ].filter(Boolean).join(' · '))
          );
          const badges = el('div', 'rt-lss-card-badges');
          const sType = cand.hasWordSync ? 'word' : cand.hasSynced ? 'line' : cand.instrumental ? 'instrumental' : 'plain';
          badges.appendChild(el('span', `rt-lss-badge is-${sType}`, syncBadgeLabel(sType)));
          if (cand.id) badges.appendChild(el('span', 'rt-lss-badge is-id', `#${cand.id}`));
          top.append(meta, badges);
          card.appendChild(top);

          const actions = el('div', 'rt-lss-card-actions');
          const previewBtn = el('button', 'rt-lss-btn', state.expandedPreviewId === cand.id ? 'Hide Preview' : 'Preview & Compare');
          previewBtn.type = 'button';
          previewBtn.addEventListener('click', async () => {
            if (state.expandedPreviewId === cand.id) {
              state.expandedPreviewId = null;
              render();
              return;
            }
            state.expandedPreviewId = cand.id;
            if (api.lyricsCompare && Array.isArray(current.lines) && current.lines.length > 0 && !state.compareById[cand.id]) {
              try {
                state.compareById[cand.id] = await api.lyricsCompare(
                  normalizeLinesForCompare(current.lines),
                  buildCandidateLinesForCompare(cand)
                );
              } catch {}
            }
            render();
          });
          const useBtn = el('button', 'rt-lss-btn is-primary', 'Use Version');
          useBtn.type = 'button';
          useBtn.addEventListener('click', () => selectCandidate(cand));
          actions.append(previewBtn, useBtn);
          card.appendChild(actions);

          if (state.expandedPreviewId === cand.id) {
            const pv = el('div', 'rt-lss-preview');
            const diff = state.compareById[cand.id];
            if (diff) {
              pv.appendChild(el('div', 'rt-lss-diff-line', `Similarity: ${Math.round(diff.textSimilarity * 100)}% · Lines Δ${diff.lineCountDelta} · Mean timing Δ${diff.meanTimingDeltaMs} ms`));
            }
            (cand.previewLines || []).slice(0, 6).forEach((ln) => {
              pv.appendChild(el('div', 'rt-lss-preview-ln', ln));
            });
            card.appendChild(pv);
          }

          list.appendChild(card);
        });
        body.appendChild(list);
      } else if (state.tab === 'import') {
        const hint = el('div', 'rt-lss-hint', 'Supports Plain Text, Standard LRC, Enhanced LRC (<mm:ss.xx>), LRCLIB Lyricsfile YAML, W3C TTML, retune.lyrics-timing.v1, and retune.audiomap.v2. Word-synced imports render instantly with zero AI models.');
        const ta = el('textarea', 'rt-lss-textarea');
        ta.placeholder = 'Paste lyrics or timing file content here…';
        ta.value = state.pasteText;
        ta.addEventListener('input', () => { state.pasteText = ta.value; });

        const actRow = el('div', 'rt-lss-actions-row');
        const valBtn = el('button', 'rt-lss-btn', 'Detect & Validate');
        valBtn.type = 'button';
        valBtn.addEventListener('click', validatePaste);

        const applyBtn = el('button', 'rt-lss-btn is-primary', 'Apply Pasted Lyrics');
        applyBtn.type = 'button';
        applyBtn.addEventListener('click', async () => {
          if (!state.pastePreview) await validatePaste();
          if (state.pastePreview?.valid) {
            await applyParsedImport(state.pastePreview, `Pasted (${state.pastePreview.format})`, state.pasteText);
          }
        });

        const fileBtn = el('button', 'rt-lss-btn', 'Import File…');
        fileBtn.type = 'button';
        fileBtn.addEventListener('click', async () => {
          if (!api.lyricsImportFileDialog) {
            state.error = 'File import dialog unavailable in this view.';
            render();
            return;
          }
          const imp = await api.lyricsImportFileDialog({
            durationSec: Number(recording.durationSec) || 0,
            title: recording.title || '',
            artist: recording.artist || ''
          });
          if (imp?.canceled) return;
          if (!imp?.ok) {
            state.error = (imp?.errors || [imp?.error || 'Import failed.']).join(' ');
            render();
            return;
          }
          await applyParsedImport(imp, imp.filename || `Imported (${imp.format})`, imp.raw || '');
        });

        actRow.append(valBtn, fileBtn, applyBtn);
        body.append(hint, ta, actRow);

        if (state.pastePreview) {
          const pv = el('div', 'rt-lss-preview');
          pv.appendChild(el('div', 'rt-lss-diff-line', `Detected: ${state.pastePreview.format.toUpperCase()} · ${syncBadgeLabel(state.pastePreview.syncType)} · ${state.pastePreview.stats?.lineCount || 0} lines · ${state.pastePreview.stats?.wordCount || 0} words${state.pastePreview.hasWordSync ? ' (Zero AI Required)' : ''}`));
          (state.pastePreview.warnings || []).forEach((w) => pv.appendChild(el('div', 'rt-lss-warn-line', `Warning: ${w}`)));
          (state.pastePreview.errors || []).forEach((er) => pv.appendChild(el('div', 'rt-lss-err-line', `Error: ${er}`)));
          body.appendChild(pv);
        }
      } else {
        const quick = el('div', 'rt-lss-actions-grid');

        if (state.canRestoreOriginal || callbacks.onRestoreOriginal) {
          const bOrig = el('button', 'rt-lss-btn', 'Restore Original Version');
          bOrig.type = 'button';
          bOrig.disabled = !state.canRestoreOriginal && !current.canRestoreOriginal;
          bOrig.addEventListener('click', async () => {
            const res = api.lyricsVersionRestore ? await api.lyricsVersionRestore(recordingKey, 'original') : null;
            if (res?.ok && res.selected && callbacks.onSelectSource) {
              await callbacks.onSelectSource(res.selected);
              emitSourceChanged({ recordingKey, sourceLabel: res.selected.label, syncType: res.selected.syncType, provenance: res.selected.provenance });
              close();
            } else if (callbacks.onRestoreOriginal) {
              await callbacks.onRestoreOriginal();
              close();
            }
          });
          quick.appendChild(bOrig);
        }

        if (state.canRestorePrevious || callbacks.onRestorePrevious) {
          const bPrev = el('button', 'rt-lss-btn', 'Restore Previous Version');
          bPrev.type = 'button';
          bPrev.disabled = !state.canRestorePrevious && !current.canRestorePrevious;
          bPrev.addEventListener('click', async () => {
            const res = api.lyricsVersionRestore ? await api.lyricsVersionRestore(recordingKey, 'previous') : null;
            if (res?.ok && res.selected && callbacks.onSelectSource) {
              await callbacks.onSelectSource(res.selected);
              emitSourceChanged({ recordingKey, sourceLabel: res.selected.label, syncType: res.selected.syncType, provenance: res.selected.provenance });
              close();
            } else if (callbacks.onRestorePrevious) {
              await callbacks.onRestorePrevious();
              close();
            }
          });
          quick.appendChild(bPrev);
        }

        const bStudio = el('button', 'rt-lss-btn is-primary', 'Edit in Lyrics Studio');
        bStudio.type = 'button';
        bStudio.addEventListener('click', () => {
          close();
          if (typeof callbacks.onOpenStudio === 'function') {
            callbacks.onOpenStudio();
          } else {
            api.openLyricsStudio?.({
              recording,
              lines: current.lines || [],
              title: recording.title || 'Lyrics Draft'
            });
          }
        });
        quick.appendChild(bStudio);

        const bAi = el('button', 'rt-lss-btn', 'Generate AI Word Sync (Opt-In)');
        bAi.type = 'button';
        bAi.addEventListener('click', () => {
          close();
          if (typeof callbacks.onGenerateAiSync === 'function') {
            callbacks.onGenerateAiSync();
          } else {
            window.__retuneSyllableControl?.alignNow?.();
          }
        });
        quick.appendChild(bAi);

        const bContrib = el('button', 'rt-lss-btn', 'Contribute / Publish');
        bContrib.type = 'button';
        bContrib.addEventListener('click', () => {
          close();
          if (typeof callbacks.onContribute === 'function') {
            callbacks.onContribute();
          } else {
            api.openLyricsStudio?.({
              recording,
              lines: current.lines || [],
              initialTab: 'contribute',
              title: recording.title || 'Contribution Draft'
            });
          }
        });
        quick.appendChild(bContrib);

        body.appendChild(quick);

        if (state.history.length > 0) {
          body.appendChild(el('div', 'rt-lss-section-lbl', 'Saved Versions for This Recording'));
          const hList = el('div', 'rt-lss-list');
          state.history.slice(0, 8).forEach((ver) => {
            const row = el('div', 'rt-lss-card');
            const top = el('div', 'rt-lss-card-top');
            top.append(
              el('div', 'rt-lss-card-title', ver.label || ver.source),
              el('span', `rt-lss-badge is-${ver.syncType || 'plain'}`, syncBadgeLabel(ver.syncType || 'plain'))
            );
            const useB = el('button', 'rt-lss-btn', 'Switch');
            useB.type = 'button';
            useB.addEventListener('click', async () => {
              if (callbacks.onSelectSource) await callbacks.onSelectSource(ver);
              emitSourceChanged({ recordingKey, sourceLabel: ver.label, syncType: ver.syncType, provenance: ver.provenance });
              close();
            });
            row.append(top, el('div', 'rt-lss-card-sub', `${ver.provenance || ver.source} · ${(ver.lines || []).length} lines`), useB);
            hList.appendChild(row);
          });
          body.appendChild(hList);
        } else {
          body.appendChild(el('div', 'rt-lss-hint', 'No saved alternate versions for this recording yet.'));
        }
      }

      panel.appendChild(body);
    }

    document.body.appendChild(overlay);
    render();
    loadVersionHistory();
    if (state.tab === 'search' && state.results.length === 0 && state.query) {
      runSearch(state.query);
    }
  }

  root.__retuneLyricsSourceSelector = {
    version: 1,
    open,
    close,
    isOpen: () => Boolean(document.getElementById(OVERLAY_ID))
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
