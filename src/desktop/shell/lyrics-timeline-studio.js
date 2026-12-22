'use strict';

/**
 * Retune Lyrics Studio 2.0 (src/desktop/shell/lyrics-timeline-studio.js)
 * Cohesive multi-tab lyric intelligence, creation & editing workspace:
 *  - Timeline: Waveform/activity envelope, participant lanes, draggable line/word bounds,
 *    confidence heat, Tap-to-Sync, Snap, Loop, Zoom, Undo/Redo, Verified Locks
 *  - Sources & LRCLIB: Search, rank, compare diff, select & persist, restore original,
 *    Import/Export LRC, eLRC, TTML, and retune.audiomap.v2
 *  - Text & Words: Non-destructive plain text / line / word editing (auto-marks manual lock)
 *  - AI & Repair: Local Whisper CUDA transcription, plain-lyrics CTC sync, drift/health check
 *  - Contribute & Export: Opt-in Autonomous Contribution controls, rights confirmation,
 *    sanitized preview, review queue, withdraw, and official LRCLIB PoW publishing
 */
(() => {
  function createHistory(initial) {
    return { undo: [], redo: [], current: JSON.parse(JSON.stringify(initial)) };
  }

  function makeDemoMapIfEmpty(existing) {
    if (existing && existing.lyricTiming?.lanes?.length) return existing;
    const baseParticipants = existing?.participants?.length
      ? existing.participants
      : [{ id: 'lead', displayName: 'Lead Vocal', color: '#d8b66a' }];
    return {
      schema: 'retune.audiomap.v2',
      schemaVersion: 2,
      id: existing?.id || `syllable-map-${Date.now().toString(36)}`,
      version: '1.0.0',
      title: existing?.title || 'Lyrics Studio Draft',
      license: 'CC-BY-4.0',
      recording: existing?.recording || {
        provider: 'youtube-music',
        providerId: 'draft-track',
        title: 'Current Track',
        artist: 'Artist',
        durationMs: 180000,
        versionKind: 'album',
        offsetMs: 0
      },
      participants: baseParticipants,
      annotations: existing?.annotations || [],
      lyricTiming: {
        version: 2,
        lanes: [
          {
            id: 'lane-lead',
            participantId: baseParticipants[0].id,
            laneKind: 'lead',
            label: baseParticipants[0].displayName,
            lines: [
              {
                id: 'line-1',
                startMs: 1200,
                endMs: 4200,
                text: 'Every word every voice every moment',
                confidence: 0.92,
                timingState: 'verified',
                verifiedByHuman: false,
                source: 'neural-ctc',
                words: [
                  { text: 'Every', startMs: 1200, endMs: 1640, confidence: 0.94, syllables: [] },
                  { text: 'word', startMs: 1660, endMs: 2140, confidence: 0.92, syllables: [] },
                  { text: 'every', startMs: 2180, endMs: 2560, confidence: 0.91, syllables: [] },
                  { text: 'voice', startMs: 2580, endMs: 3180, confidence: 0.93, syllables: [] },
                  { text: 'every', startMs: 3220, endMs: 3600, confidence: 0.9, syllables: [] },
                  { text: 'moment', startMs: 3620, endMs: 4200, confidence: 0.94, syllables: [] }
                ]
              }
            ]
          }
        ]
      }
    };
  }

  function confColor(conf, locked) {
    if (locked) return 'var(--rt-accent, #d8b66a)';
    if (conf >= 0.65) return '#22c55e';
    if (conf >= 0.35) return '#f59e0b';
    return '#ef4444';
  }

  function openLyricsTimelineStudio({ modalEl, api, initialMap = null, initialTab = 'timeline', recordingKey = '', lyricRevisionHash = '', presentationOffsetMs = 0, onSaved = null, onClose = null, UI }) {
    if (!modalEl || !api) return;
    const hist = createHistory(makeDemoMapIfEmpty(initialMap));
    let activeTab = ['timeline', 'sources', 'text', 'ai', 'contribute'].includes(initialTab) ? initialTab : 'timeline';
    let pendingOffsetMs = Math.max(-5000, Math.min(5000, Math.round(Number(presentationOffsetMs) || 0)));
    let bakedOffsetApplied = false;
    let zoomPxPerSec = 110;
    let snapMs = 20;
    let playheadMs = 1200;
    let loopEnabled = false;
    let loopStartMs = 1000;
    let loopEndMs = 4500;
    let tapMode = false;
    let tapCursor = { laneIdx: 0, lineIdx: 0, wordIdx: 0 };
    let selectedWordRef = { laneIdx: 0, lineIdx: 0, wordIdx: 0 };
    let playTimer = null;

    // Cross-tab working state
    let searchResults = [];
    let comparePreview = null;
    let healthReport = null;
    let contribState = null;
    let busyMsg = '';
    let rightsBoxChecked = false;

    const getRecKey = () => {
      const r = hist.current.recording || {};
      return `${r.provider || 'ytm'}:${r.providerId || hist.current.id}`;
    };
    const getPrimaryLines = () => hist.current.lyricTiming?.lanes?.[0]?.lines || [];

    const pushState = (next) => {
      hist.undo.push(JSON.parse(JSON.stringify(hist.current)));
      if (hist.undo.length > 40) hist.undo.shift();
      hist.redo = [];
      hist.current = next;
      render();
    };

    const doUndo = () => {
      if (hist.undo.length === 0) return;
      hist.redo.push(JSON.parse(JSON.stringify(hist.current)));
      hist.current = hist.undo.pop();
      render();
    };

    const doRedo = () => {
      if (hist.redo.length === 0) return;
      hist.undo.push(JSON.parse(JSON.stringify(hist.current)));
      hist.current = hist.redo.pop();
      render();
    };

    const snapVal = (ms) => (snapMs > 0 ? Math.round(ms / snapMs) * snapMs : Math.round(ms));

    const closeModal = () => {
      if (playTimer) clearInterval(playTimer);
      playTimer = null;
      document.removeEventListener('keydown', keyHandler);
      modalEl.classList.add('hidden');
      modalEl.innerHTML = '';
      if (typeof onClose === 'function') onClose();
    };

    const stampTap = () => {
      const m = JSON.parse(JSON.stringify(hist.current));
      const ln = m.lyricTiming?.lanes?.[tapCursor.laneIdx];
      const line = ln?.lines?.[tapCursor.lineIdx];
      const wd = line?.words?.[tapCursor.wordIdx];
      if (!wd) return;
      const dur = Math.max(80, (wd.endMs || 400) - (wd.startMs || 0));
      wd.startMs = snapVal(playheadMs);
      wd.endMs = snapVal(wd.startMs + dur);
      line.verifiedByHuman = true;
      line.timingState = 'manual';
      line.source = 'human-synced';
      line.startMs = Math.min(line.startMs ?? wd.startMs, wd.startMs);
      line.endMs = Math.max(line.endMs ?? wd.endMs, wd.endMs);
      if (tapCursor.wordIdx + 1 < line.words.length) {
        tapCursor.wordIdx += 1;
      } else if (tapCursor.lineIdx + 1 < ln.lines.length) {
        tapCursor.lineIdx += 1;
        tapCursor.wordIdx = 0;
      }
      pushState(m);
    };

    const keyHandler = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && activeTab === 'timeline') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      } else if (e.code === 'Space' && tapMode && activeTab === 'timeline') {
        e.preventDefault();
        stampTap();
      }
    };
    document.addEventListener('keydown', keyHandler);

    const mkBtn = (lbl, cls, fn, disabled = false) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `res-pill ${cls || ''}`;
      b.textContent = lbl;
      b.disabled = disabled;
      b.addEventListener('click', fn);
      return b;
    };

    const refreshContrib = async () => {
      if (api.lyricsContribState) {
        contribState = await api.lyricsContribState().catch(() => null);
      }
    };

    const renderTimeline = (container, map) => {
      const lanes = map.lyricTiming?.lanes || [];
      const durMs = Math.max(12000, Number(map.recording?.durationMs) || 60000);
      const totalPx = Math.max(860, Math.round((durMs / 1000) * zoomPxPerSec));

      const bar = document.createElement('div');
      bar.className = 'res-pill-row ls2-subbar';
      bar.append(
        mkBtn(playTimer ? 'Pause Clock' : 'Play Clock', playTimer ? 'is-active' : '', () => {
          if (playTimer) {
            clearInterval(playTimer);
            playTimer = null;
            render();
          } else {
            playTimer = setInterval(() => {
              playheadMs += 40;
              if (loopEnabled && playheadMs >= loopEndMs) playheadMs = loopStartMs;
              const ph = container.querySelector('.syl-playhead');
              if (ph) ph.style.left = `${(playheadMs / 1000) * zoomPxPerSec}px`;
            }, 40);
            render();
          }
        }),
        mkBtn(tapMode ? 'Tap-to-Sync: ARMED (Space)' : 'Tap-to-Sync', tapMode ? 'is-active' : '', () => {
          tapMode = !tapMode;
          render();
        }),
        mkBtn('Stamp Word', '', stampTap, !tapMode),
        mkBtn(`Snap: ${snapMs ? snapMs + 'ms' : 'Off'}`, snapMs ? 'is-active' : '', () => {
          snapMs = snapMs === 20 ? 50 : snapMs === 50 ? 0 : 20;
          render();
        }),
        mkBtn(loopEnabled ? 'Loop: On' : 'Loop', loopEnabled ? 'is-active' : '', () => {
          loopEnabled = !loopEnabled;
          render();
        }),
        mkBtn('Zoom -', '', () => { zoomPxPerSec = Math.max(45, zoomPxPerSec - 25); render(); }),
        mkBtn('Zoom +', '', () => { zoomPxPerSec = Math.min(360, zoomPxPerSec + 25); render(); }),
        mkBtn('Split Lines → Words (No AI)', '', () => {
          const next = JSON.parse(JSON.stringify(map));
          const ln = next.lyricTiming?.lanes?.[0];
          if (!ln) return;
          for (const line of ln.lines || []) {
            if (Array.isArray(line.words) && line.words.length > 0) continue;
            const toks = String(line.text || '').trim().split(/\s+/).filter(Boolean);
            const ls = Number(line.startMs) || 0;
            const le = Math.max(ls + 400, Number(line.endMs) || ls + 3000);
            const step = (le - ls) / Math.max(1, toks.length);
            line.words = toks.map((t, i) => ({
              text: t,
              startMs: Math.round(ls + i * step),
              endMs: Math.round(ls + (i + 1) * step),
              confidence: 1
            }));
            line.fallbackToLine = false;
            line.verifiedByHuman = true;
            line.timingState = 'manual';
          }
          pushState(next);
          UI?.showToast?.('Split lines into manual word tokens (zero AI required — use Tap-to-Sync or drag handles)', 'info');
        }),
        mkBtn(pendingOffsetMs !== 0 ? `Apply Offset Permanently (${pendingOffsetMs > 0 ? '+' : ''}${pendingOffsetMs}ms)` : 'Apply Offset Permanently', pendingOffsetMs !== 0 ? 'is-active' : '', () => {
          let shift = pendingOffsetMs;
          if (shift === 0) {
            const raw = window.prompt?.('Shift all timestamps permanently (ms, −5000 to +5000; negative = Earlier, positive = Later):', '0');
            if (raw == null) return;
            const n = Number(raw);
            if (!Number.isFinite(n) || n === 0) return;
            shift = Math.max(-5000, Math.min(5000, Math.round(n)));
          }
          const next = JSON.parse(JSON.stringify(map));
          for (const ln of next.lyricTiming?.lanes || []) {
            for (const line of ln.lines || []) {
              const ls = Math.max(0, Math.round((Number(line.startMs) || 0) + shift));
              line.startMs = ls;
              line.endMs = Math.max(ls + 40, Math.round((Number(line.endMs) || ls + 3000) + shift));
              line.verifiedByHuman = true;
              line.timingState = 'manual';
              for (const wd of line.words || []) {
                const ws = Math.max(0, Math.round((Number(wd.startMs) || ls) + shift));
                wd.startMs = ws;
                wd.endMs = Math.max(ws + 40, Math.round((Number(wd.endMs) || ws + 200) + shift));
                for (const sy of wd.syllables || []) {
                  const ss = Math.max(0, Math.round((Number(sy.startMs) || ws) + shift));
                  sy.startMs = ss;
                  sy.endMs = Math.max(ss + 20, Math.round((Number(sy.endMs) || ss + 80) + shift));
                }
              }
            }
          }
          pendingOffsetMs = 0;
          bakedOffsetApplied = true;
          pushState(next);
          UI?.showToast?.(`Shifted timings by ${shift > 0 ? '+' : ''}${shift}ms (Undoable). Save Map v2 to commit & reset presentation offset to 0ms.`, 'info');
        }),
        mkBtn('+ Harmony Lane', '', () => {
          const next = JSON.parse(JSON.stringify(map));
          const n = (next.lyricTiming.lanes?.length || 0) + 1;
          const pid = `harmony-${n}`;
          next.participants.push({ id: pid, displayName: `Harmony ${n - 1}`, color: '#5eead4' });
          next.lyricTiming.lanes.push({ id: `lane-${pid}`, participantId: pid, laneKind: 'harmony', label: `Harmony ${n - 1}`, lines: [] });
          pushState(next);
        })
      );
      container.appendChild(bar);

      const scroll = document.createElement('div');
      scroll.className = 'syl-studio-scroll';
      const trackCanvas = document.createElement('div');
      trackCanvas.className = 'syl-track-area';
      trackCanvas.style.width = `${totalPx}px`;

      const ruler = document.createElement('div');
      ruler.className = 'syl-ruler';
      for (let sec = 0; sec * 1000 <= durMs; sec += 2) {
        const tick = document.createElement('span');
        tick.className = 'syl-ruler-tick';
        tick.style.left = `${sec * zoomPxPerSec}px`;
        tick.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
        ruler.appendChild(tick);
      }
      ruler.addEventListener('click', (ev) => {
        const r = ruler.getBoundingClientRect();
        playheadMs = snapVal(((ev.clientX - r.left) / zoomPxPerSec) * 1000);
        render();
      });
      trackCanvas.appendChild(ruler);

      // Vocal-activity envelope strip derived from line/word spans + confidence
      const env = document.createElement('canvas');
      env.className = 'ls2-activity-canvas';
      env.width = Math.min(4096, totalPx);
      env.height = 36;
      const ectx = env.getContext('2d');
      if (ectx) {
        ectx.fillStyle = 'rgba(255,255,255,0.03)';
        ectx.fillRect(0, 0, env.width, env.height);
        const scale = env.width / totalPx;
        for (const ln of lanes) {
          for (const line of ln.lines || []) {
            const x0 = ((Number(line.startMs) || 0) / 1000) * zoomPxPerSec * scale;
            const x1 = ((Number(line.endMs) || 0) / 1000) * zoomPxPerSec * scale;
            ectx.fillStyle = line.verifiedByHuman ? 'rgba(216,182,106,0.32)' : line.fallbackToLine ? 'rgba(239,68,68,0.28)' : 'rgba(34,197,94,0.28)';
            ectx.fillRect(x0, 4, Math.max(2, x1 - x0), env.height - 8);
          }
        }
      }
      trackCanvas.appendChild(env);

      const playhead = document.createElement('div');
      playhead.className = 'syl-playhead';
      playhead.style.left = `${(playheadMs / 1000) * zoomPxPerSec}px`;
      trackCanvas.appendChild(playhead);

      lanes.forEach((ln, laneIdx) => {
        const laneRow = document.createElement('div');
        laneRow.className = 'syl-lane-row';
        const laneHdr = document.createElement('div');
        laneHdr.className = 'syl-lane-label';
        laneHdr.textContent = `${ln.label || ln.participantId} (${ln.laneKind || 'lead'})`;
        laneRow.appendChild(laneHdr);

        const laneTrack = document.createElement('div');
        laneTrack.className = 'syl-lane-track';
        (ln.lines || []).forEach((line, lineIdx) => {
          const lineBox = document.createElement('div');
          lineBox.className = `syl-line-block${line.verifiedByHuman ? ' is-locked' : ''}${line.anchorWarning ? ' is-warn' : ''}`;
          const ls = Number(line.startMs) || 0;
          const le = Math.max(ls + 200, Number(line.endMs) || ls + 1000);
          lineBox.style.left = `${(ls / 1000) * zoomPxPerSec}px`;
          lineBox.style.width = `${Math.max(40, ((le - ls) / 1000) * zoomPxPerSec)}px`;
          lineBox.style.borderTopColor = confColor(line.confidence || 0, line.verifiedByHuman);

          const lockBadge = mkBtn(
            line.verifiedByHuman ? 'Locked' : line.predicted ? 'Pred' : `${Math.round((line.confidence || 0) * 100)}%`,
            'syl-lock-pill',
            (ev) => {
              ev.stopPropagation();
              const next = JSON.parse(JSON.stringify(map));
              const tgt = next.lyricTiming.lanes[laneIdx].lines[lineIdx];
              tgt.verifiedByHuman = !tgt.verifiedByHuman;
              tgt.timingState = tgt.verifiedByHuman ? 'manual' : 'verified';
              pushState(next);
            }
          );
          lineBox.appendChild(lockBadge);

          (line.words || []).forEach((wd, wordIdx) => {
            const wChip = document.createElement('div');
            const isSel = selectedWordRef.laneIdx === laneIdx && selectedWordRef.lineIdx === lineIdx && selectedWordRef.wordIdx === wordIdx;
            wChip.className = `syl-word-block${isSel ? ' is-selected' : ''}`;
            const ws = Number(wd.startMs) || ls;
            const we = Math.max(ws + 60, Number(wd.endMs) || ws + 180);
            wChip.style.left = `${((ws - ls) / 1000) * zoomPxPerSec}px`;
            wChip.style.width = `${Math.max(24, ((we - ws) / 1000) * zoomPxPerSec)}px`;
            wChip.textContent = wd.text;
            wChip.title = `${wd.text}: ${ws}ms–${we}ms`;

            // Right draggable boundary handle
            const rHandle = document.createElement('span');
            rHandle.className = 'syl-word-resize-handle';
            rHandle.addEventListener('pointerdown', (ev) => {
              ev.stopPropagation();
              ev.preventDefault();
              const startX = ev.clientX;
              const origEnd = we;
              const onMove = (me) => {
                const dMs = ((me.clientX - startX) / zoomPxPerSec) * 1000;
                const newEnd = Math.max(ws + 60, snapVal(origEnd + dMs));
                wChip.style.width = `${Math.max(24, ((newEnd - ws) / 1000) * zoomPxPerSec)}px`;
              };
              const onUp = (ue) => {
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onUp);
                const dMs = ((ue.clientX - startX) / zoomPxPerSec) * 1000;
                const next = JSON.parse(JSON.stringify(map));
                const tgtLine = next.lyricTiming.lanes[laneIdx].lines[lineIdx];
                tgtLine.words[wordIdx].endMs = Math.max(ws + 60, snapVal(origEnd + dMs));
                tgtLine.verifiedByHuman = true;
                tgtLine.timingState = 'manual';
                tgtLine.endMs = Math.max(tgtLine.endMs, tgtLine.words[wordIdx].endMs);
                pushState(next);
              };
              document.addEventListener('pointermove', onMove);
              document.addEventListener('pointerup', onUp);
            });

            wChip.addEventListener('click', (ev) => {
              ev.stopPropagation();
              selectedWordRef = { laneIdx, lineIdx, wordIdx };
              tapCursor = { laneIdx, lineIdx, wordIdx };
              playheadMs = ws;
              render();
            });
            wChip.appendChild(rHandle);
            lineBox.appendChild(wChip);
          });

          laneTrack.appendChild(lineBox);
        });
        laneRow.appendChild(laneTrack);
        trackCanvas.appendChild(laneRow);
      });
      scroll.appendChild(trackCanvas);
      container.appendChild(scroll);
    };

    const renderSources = (container, map) => {
      const wrap = document.createElement('div');
      wrap.className = 'ls2-pane';

      const rec = map.recording || {};
      const row = document.createElement('div');
      row.className = 'ls2-row';
      const qIn = document.createElement('input');
      qIn.className = 'ls2-input';
      qIn.placeholder = 'Search LRCLIB (song artist)';
      qIn.value = `${rec.title || ''} ${rec.artist || ''}`.trim();
      row.append(
        qIn,
        mkBtn('Search LRCLIB', 'is-active', async () => {
          busyMsg = 'Searching LRCLIB...';
          render();
          const res = await api.lyricsSearchLrclib?.({ query: qIn.value, title: rec.title, artist: rec.artist, durationSec: Math.round((rec.durationMs || 0) / 1000) });
          busyMsg = '';
          searchResults = res?.results || [];
          render();
        }),
        mkBtn('Import File...', '', async () => {
          const imp = await api.lyricsImportFile?.();
          if (imp?.ok && Array.isArray(imp.lines)) {
            const next = JSON.parse(JSON.stringify(map));
            next.lyricTiming.lanes[0].lines = imp.lines;
            await api.lyricsVersionSave?.(getRecKey(), { source: 'imported-file', label: imp.filename, lines: imp.lines, pinned: true }, { userExplicit: true });
            pushState(next);
            UI?.showToast?.(`Imported ${imp.lines.length} lines (${imp.format})`, 'info');
          }
        }),
        mkBtn('Restore Original', '', async () => {
          const res = await api.lyricsVersionRestore?.(getRecKey());
          if (res?.ok && res.selected?.lines) {
            const next = JSON.parse(JSON.stringify(map));
            next.lyricTiming.lanes[0].lines = res.selected.lines;
            pushState(next);
            UI?.showToast?.('Restored original lyrics version', 'info');
          }
        })
      );
      wrap.appendChild(row);

      if (searchResults.length > 0) {
        const list = document.createElement('div');
        list.className = 'ls2-list';
        for (const cand of searchResults.slice(0, 12)) {
          const card = document.createElement('div');
          card.className = 'ls2-card';
          const dStr = cand.durationDeltaSec != null ? ` · Δ${cand.durationDeltaSec}s` : '';
          card.innerHTML = `<div><strong>${cand.trackName}</strong> <span class="res-muted">${cand.artistName}${dStr} · ${cand.lineCount} lines · ${cand.hasSynced ? 'Synced' : 'Plain'}</span></div>`;
          const act = document.createElement('div');
          act.className = 'res-pill-row';
          act.append(
            mkBtn('Compare', '', async () => {
              const candLines = (cand.hasSynced ? cand.syncedLyrics : cand.plainLyrics)
                .split(/\r?\n/).filter(Boolean).map((t, i) => ({ startMs: i * 3000, text: t.replace(/^\[[^\]]+\]\s*/, '') }));
              comparePreview = { cand, diff: await api.lyricsCompare?.(getPrimaryLines(), candLines) };
              render();
            }),
            mkBtn('Use Version', 'is-active', async () => {
              const rawLines = (cand.hasSynced ? cand.syncedLyrics : cand.plainLyrics)
                .split(/\r?\n/).filter(Boolean).map((ln, i) => {
                  const m = ln.match(/^\[(\d+):(\d+)(?:\.(\d+))?\]\s*(.*)$/);
                  const s = m ? (Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number((m[3] || '0').padEnd(3, '0').slice(0, 3))) : i * 3000;
                  return { id: `line-${i + 1}`, startMs: s, endMs: s + 3500, text: m ? m[4] : ln, participantId: 'lead', fallbackToLine: true, words: [] };
                });
              const next = JSON.parse(JSON.stringify(map));
              next.lyricTiming.lanes[0].lines = rawLines;
              await api.lyricsVersionSave?.(getRecKey(), { source: 'lrclib', lrclibId: cand.id, label: `LRCLIB #${cand.id}`, trackName: cand.trackName, artistName: cand.artistName, durationSec: cand.duration, syncedLyrics: cand.syncedLyrics, plainLyrics: cand.plainLyrics, lines: rawLines, pinned: true }, { userExplicit: true });
              pushState(next);
              UI?.showToast?.(`Selected LRCLIB #${cand.id} (pinned)`, 'info');
            })
          );
          card.appendChild(act);
          list.appendChild(card);
        }
        wrap.appendChild(list);
      }
      if (comparePreview?.diff) {
        const d = comparePreview.diff;
        const box = document.createElement('div');
        box.className = 'ls2-diff';
        box.textContent = `Compare vs #${comparePreview.cand.id}: ${Math.round(d.textSimilarity * 100)}% text similarity · Δ${d.lineCountDelta} lines · mean timing Δ${d.meanTimingDeltaMs}ms · ${d.changedLineCount} changed lines`;
        wrap.appendChild(box);
      }

      const expRow = document.createElement('div');
      expRow.className = 'res-pill-row';
      for (const [fmt, lbl] of [['lrc', 'Export LRC'], ['elrc', 'Export Enhanced LRC'], ['lyricsfile', 'Export Lyricsfile YAML'], ['ttml', 'Export TTML'], ['retune-timing-v1', 'Export Timing v1'], ['audiomap-v2', 'Export AudioMap v2']]) {
        expRow.appendChild(mkBtn(lbl, '', async () => {
          const res = await api.lyricsExportFile?.({ format: fmt, lines: getPrimaryLines(), meta: map.recording, existingMap: map });
          if (res?.ok) UI?.showToast?.(`Exported ${res.format.toUpperCase()} (${res.bytes} B)`, 'info');
        }));
      }
      wrap.appendChild(expRow);
      container.appendChild(wrap);
    };

    const renderTextEditor = (container, map) => {
      const wrap = document.createElement('div');
      wrap.className = 'ls2-pane';
      const lines = map.lyricTiming?.lanes?.[0]?.lines || [];
      const ta = document.createElement('textarea');
      ta.className = 'ls2-textarea';
      ta.value = lines.map((l) => l.text || '').join('\n');
      ta.placeholder = 'Paste or edit plain lyrics (one line per row)...';
      wrap.appendChild(ta);

      const act = document.createElement('div');
      act.className = 'res-pill-row';
      act.append(
        mkBtn('Apply Text (Preserve Locks)', 'is-active', () => {
          const rows = ta.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          const next = JSON.parse(JSON.stringify(map));
          const cur = next.lyricTiming.lanes[0].lines || [];
          next.lyricTiming.lanes[0].lines = rows.map((text, i) => {
            const old = cur[i];
            if (old && old.text === text) return old;
            return {
              id: old?.id || `line-${i + 1}`,
              startMs: old?.startMs ?? i * 3500,
              endMs: old?.endMs ?? (i + 1) * 3500,
              text,
              participantId: old?.participantId || 'lead',
              verifiedByHuman: true,
              timingState: 'manual',
              fallbackToLine: true,
              words: []
            };
          });
          pushState(next);
          UI?.showToast?.('Updated lyrics text (manual lines protected)', 'info');
        })
      );
      wrap.appendChild(act);
      container.appendChild(wrap);
    };

    const renderAiRepair = (container, map) => {
      const wrap = document.createElement('div');
      wrap.className = 'ls2-pane';
      const row = document.createElement('div');
      row.className = 'res-pill-row';
      row.append(
        mkBtn('Transcribe Live Audio (Whisper)', 'is-active', async () => {
          busyMsg = 'Transcribing pre-fader vocal buffer with local Whisper Base...';
          render();
          const res = await api.lyricsTranscribeCurrent?.({ language: 'auto' });
          busyMsg = '';
          if (res?.ok && Array.isArray(res.lines) && res.lines.length > 0) {
            const next = JSON.parse(JSON.stringify(map));
            next.lyricTiming.lanes[0].lines = res.lines;
            pushState(next);
            UI?.showToast?.(`Whisper (${res.language}) transcribed ${res.lines.length} segments`, 'info');
          } else {
            UI?.showToast?.(res?.error || 'No transcript produced', 'error');
            render();
          }
        }),
        mkBtn('Transcribe Local WAV (Whisper)', '', async () => {
          busyMsg = 'Running Whisper Base on local WAV...';
          render();
          const res = await api.lyricsTranscribeWav?.({ language: 'auto' });
          busyMsg = '';
          if (res?.ok && Array.isArray(res.lines)) {
            const next = JSON.parse(JSON.stringify(map));
            next.lyricTiming.lanes[0].lines = res.lines;
            pushState(next);
            UI?.showToast?.(`Transcribed ${res.lines.length} segments (${res.language})`, 'info');
          } else {
            if (!res?.canceled) UI?.showToast?.(res?.error || 'Transcription failed', 'error');
            render();
          }
        }),
        mkBtn('Align Plain Lyrics (CTC)', '', async () => {
          busyMsg = 'Running monotonic CTC plain-lyrics alignment...';
          render();
          const res = await api.lyricsAlignPlain?.({ lines: getPrimaryLines() });
          busyMsg = '';
          if (res?.ok && Array.isArray(res.lines)) {
            const next = JSON.parse(JSON.stringify(map));
            next.lyricTiming.lanes[0].lines = res.lines;
            pushState(next);
            UI?.showToast?.(`Aligned plain lyrics (${res.coveragePct ?? 0}% coverage)`, 'info');
          } else {
            if (!res?.canceled) UI?.showToast?.(res?.error || 'Alignment failed', 'error');
            render();
          }
        }),
        mkBtn('Check Health & Drift', '', async () => {
          healthReport = await api.lyricsHealthCheck?.(getPrimaryLines(), {});
          render();
        })
      );
      wrap.appendChild(row);
      if (healthReport) {
        const box = document.createElement('div');
        box.className = 'ls2-diff';
        box.textContent = `Health Check: ${healthReport.errorCount} errors · ${healthReport.warningCount} warnings · ${healthReport.issueCount} total findings`;
        wrap.appendChild(box);
      }
      container.appendChild(wrap);
    };

    const renderContribute = (container, map) => {
      const wrap = document.createElement('div');
      wrap.className = 'ls2-pane';
      const cfg = contribState?.config || { enabled: false, mode: 'review-before-publish', rightsAttestation: false };
      const top = document.createElement('div');
      top.className = 'res-pill-row';
      top.append(
        mkBtn(cfg.enabled ? 'Auto-Contrib: OPTED IN' : 'Auto-Contrib: Off (Local Only)', cfg.enabled ? 'is-active' : '', async () => {
          contribState = await api.lyricsContribConfig?.({ enabled: !cfg.enabled });
          render();
        }),
        mkBtn(`Mode: ${cfg.mode}`, '', async () => {
          const nextMode = cfg.mode === 'review-before-publish' ? 'auto-publish' : 'review-before-publish';
          contribState = await api.lyricsContribConfig?.({ mode: nextMode });
          render();
        }),
        mkBtn('Queue Current Map', '', async () => {
          const lines = getPrimaryLines();
          const res = await api.lyricsContribQueue?.({
            trackName: map.recording?.title || map.title,
            artistName: map.recording?.artist || 'Unknown',
            durationSec: Math.round((map.recording?.durationMs || 0) / 1000),
            coveragePct: 100,
            meanConfidence: lines.reduce((s, l) => s + (l.confidence || 0), 0) / Math.max(1, lines.length),
            lines,
            rightsConfirmed: rightsBoxChecked
          });
          if (res?.ok) {
            await refreshContrib();
            UI?.showToast?.('Queued privacy-safe contribution for review', 'info');
            render();
          } else {
            UI?.showToast?.((res?.reasons || ['Rejected by quality gate']).join(' '), 'error');
          }
        })
      );
      wrap.appendChild(top);

      const rightsLabel = document.createElement('label');
      rightsLabel.className = 'ls2-rights';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = rightsBoxChecked || Boolean(cfg.rightsAttestation);
      cb.addEventListener('change', async () => {
        rightsBoxChecked = cb.checked;
        contribState = await api.lyricsContribConfig?.({ rightsAttestation: cb.checked });
      });
      rightsLabel.append(cb, document.createTextNode(' I confirm I have rights to share these lyric timings (no raw audio or private history is ever uploaded).'));
      wrap.appendChild(rightsLabel);

      const pubLines = getPrimaryLines();
      const hasWordContrib = pubLines.some((l) => !l.fallbackToLine && Array.isArray(l.words) && l.words.length > 0 && (!l.predicted || l.verified || l.verifiedByHuman));
      const modeInfo = document.createElement('div');
      modeInfo.className = 'ls2-diff';
      modeInfo.textContent = hasWordContrib
        ? 'Publish Format: LRCLIB Lyricsfile v1.0 YAML (sets hasWordSync: true; LRCLIB derives line-synced fallback).'
        : 'Publish Format: LRCLIB Standard LRC (line-synced) or Plain lyrics.';
      wrap.appendChild(modeInfo);
      const pubRow = document.createElement('div');
      pubRow.className = 'res-pill-row';
      pubRow.append(
        mkBtn('Dry-Run LRCLIB Payload', '', async () => {
          const res = await api.lyricsContribPublishLrclib?.({
            trackName: map.recording?.title || map.title,
            artistName: map.recording?.artist || '',
            duration: Math.round((map.recording?.durationMs || 0) / 1000),
            lines: pubLines,
            includeWordSync: hasWordContrib,
            rightsConfirmed: rightsBoxChecked || Boolean(cfg.rightsAttestation),
            dryRun: true
          });
          UI?.showToast?.(res?.ok ? `Dry-run valid (${res.format}, ${JSON.stringify(res.payload).length} bytes)` : (res?.error || 'Invalid'), res?.ok ? 'info' : 'error');
        }),
        mkBtn('Publish to LRCLIB (PoW)', 'is-active', async () => {
          const res = await api.lyricsContribPublishLrclib?.({
            trackName: map.recording?.title || map.title,
            artistName: map.recording?.artist || '',
            duration: Math.round((map.recording?.durationMs || 0) / 1000),
            lines: pubLines,
            includeWordSync: hasWordContrib,
            rightsConfirmed: rightsBoxChecked || Boolean(cfg.rightsAttestation),
            dryRun: false
          });
          UI?.showToast?.(res?.ok ? `Published (${res.format}, PoW ${res.powIterations} iters)` : (res?.error || 'Publish failed'), res?.ok ? 'info' : 'error');
        })
      );
      wrap.appendChild(pubRow);

      const queueCount = contribState?.queue?.length || 0;
      const pubCount = contribState?.published?.length || 0;
      const stats = document.createElement('div');
      stats.className = 'ls2-diff';
      stats.textContent = `Review queue: ${queueCount} · Published: ${pubCount} · Withdrawn: ${contribState?.withdrawn?.length || 0}`;
      wrap.appendChild(stats);
      container.appendChild(wrap);
    };

    const render = () => {
      const map = hist.current;
      modalEl.innerHTML = '';
      modalEl.classList.remove('hidden');

      const panel = document.createElement('div');
      panel.className = 'syl-studio-shell';

      const topbar = document.createElement('div');
      topbar.className = 'syl-studio-topbar';
      const titleBox = document.createElement('div');
      titleBox.innerHTML = `<strong>Lyrics Studio 2.0</strong> <span class="res-muted">(${map.schema} · ${map.title})${busyMsg ? ' · ' + busyMsg : ''}</span>`;
      const actions = document.createElement('div');
      actions.className = 'res-pill-row';
      actions.append(
        mkBtn('Undo', '', doUndo, hist.undo.length === 0),
        mkBtn('Redo', '', doRedo, hist.redo.length === 0),
        mkBtn('Save Map v2', 'is-active', async () => {
          await api.resonanceSaveMap(map);
          if (bakedOffsetApplied && api.lyricsOffsetSet) {
            await api.lyricsOffsetSet(recordingKey || getRecKey(), lyricRevisionHash || '', 0).catch(() => {});
            bakedOffsetApplied = false;
          }
          if (typeof onSaved === 'function') onSaved(map);
          UI?.showToast?.('Saved polyphonic v2 map locally', 'info');
        }),
        mkBtn('Close (Esc)', 'is-danger', closeModal)
      );
      topbar.append(titleBox, actions);
      panel.appendChild(topbar);

      const tabs = document.createElement('div');
      tabs.className = 'res-pill-row ls2-tabs';
      for (const [id, lbl] of [
        ['timeline', 'Timeline'],
        ['sources', 'Sources & LRCLIB'],
        ['text', 'Text & Words'],
        ['ai', 'AI & Repair'],
        ['contribute', 'Contribute & Export']
      ]) {
        tabs.appendChild(mkBtn(lbl, activeTab === id ? 'is-active' : '', async () => {
          activeTab = id;
          if (id === 'contribute') await refreshContrib();
          render();
        }));
      }
      panel.appendChild(tabs);

      const body = document.createElement('div');
      body.className = 'ls2-body';
      if (activeTab === 'timeline') renderTimeline(body, map);
      else if (activeTab === 'sources') renderSources(body, map);
      else if (activeTab === 'text') renderTextEditor(body, map);
      else if (activeTab === 'ai') renderAiRepair(body, map);
      else renderContribute(body, map);

      panel.appendChild(body);
      modalEl.appendChild(panel);
    };

    render();
  }

  window.RetuneLyricsTimelineStudio = { open: openLyricsTimelineStudio };
})();
