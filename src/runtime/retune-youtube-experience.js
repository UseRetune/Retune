/**
 * Retune YouTube Video Experience & Multimedia Studio (src/runtime/retune-youtube-experience.js)
 *
 * Strictly scoped to regular YouTube (`adapterId === 'youtube'`).
 * Zero impact on YouTube Music. Zero background rAF when panel is closed/hidden/paused.
 * Respects Safe Mode and Original Experience cleanly.
 */
(() => {
  'use strict';

  if (window.__retuneYouTubeExperience && window.__retuneYouTubeExperience.version >= 1) {
    return;
  }

  const PILL_ID = 'retune-yt-action-pill';
  const PANEL_ID = 'retune-yt-studio-panel';
  const LAYOUT_OPTIONS = [
    { id: 'signature-video', label: 'Signature' },
    { id: 'cinema', label: 'Cinema' },
    { id: 'focus', label: 'Focus' },
    { id: 'studio', label: 'Studio' },
    { id: 'gallery', label: 'Gallery' },
    { id: 'original', label: 'Original' }
  ];
  const AUDIO_PRESET_OPTIONS = [
    { id: 'clean', label: 'Clean' },
    { id: 'dialogue-clarity', label: 'Dialogue' },
    { id: 'podcast-studio', label: 'Podcast' },
    { id: 'cinema-video', label: 'Cinema' },
    { id: 'late-night', label: 'Late Night' }
  ];
  const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

  let cfg = { adapterId: 'youtube', layoutPreset: 'signature-video', safeMode: false };
  let panelOpen = false;
  let activeTab = 'transcript'; // 'transcript' | 'audio' | 'visual'
  let transcriptQuery = '';
  let transcriptState = { kind: 'captions', provenance: 'none', sourceLabel: 'None', lines: [] };
  let lrclibCandidates = [];
  let statusMsg = '';
  let busyTranscribe = false;
  let transcribeCancelFlag = false;
  let lastVideoKey = '';
  let highlightTimer = null;
  let visRaf = null;
  let visFreq = null;
  let visLastTs = 0;
  let unsubMedia = null;
  let unsubCaps = null;

  function isActive() {
    const adapter = document.documentElement?.getAttribute('data-retune-adapter') || cfg.adapterId;
    const layout = document.documentElement?.getAttribute('data-retune-layout') || cfg.layoutPreset;
    const safe = document.documentElement?.getAttribute('data-retune-safe-mode') === 'true' || Boolean(cfg.safeMode);
    return adapter === 'youtube' && !safe && layout !== 'original';
  }

  function currentLayout() {
    return document.documentElement?.getAttribute('data-retune-layout') || cfg.layoutPreset || 'signature-video';
  }

  function fmtMs(ms) {
    const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function detectDir(text) {
    return /[\u0590-\u08FF]/.test(String(text || '')) ? 'rtl' : 'ltr';
  }

  function parseCleanMusicTitle(rawTitle, channelName) {
    const clean = String(rawTitle || '')
      .replace(/\s*[\(\[]\s*(official\s*(music\s*)?video|official\s*audio|lyric\s*video|lyrics|4k|hd|visualizer|mv)\s*[\)\]]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    const dash = clean.match(/^(.{1,60}?)\s+[-–—]\s+(.{1,100})$/);
    const artistFallback = String(channelName || '').replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').trim();
    return dash ? { artist: dash[1].trim(), title: dash[2].trim() } : { artist: artistFallback, title: clean || rawTitle };
  }

  function stopVisualizer() {
    if (visRaf !== null) {
      cancelAnimationFrame(visRaf);
      visRaf = null;
    }
  }

  function stopHighlightLoop() {
    if (highlightTimer) {
      clearInterval(highlightTimer);
      highlightTimer = null;
    }
  }

  function refreshYtHighlightOnce() {
    const body = document.getElementById('rt-yt-lines-list');
    if (!body || transcriptState.lines.length === 0) return;
    const snap = window.__retuneUniversalMedia?.getSnapshot?.();
    const nowMs = window.__retuneMediaClock?.nowAudibleMs?.() ?? snap?.audibleTimeMs ?? snap?.positionMs ?? 0;
    const rows = body.querySelectorAll('.rt-yt-line');
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const s = Number(r.dataset.startMs) || 0;
      const e = Number(r.dataset.endMs) || (s + 3000);
      const on = nowMs >= s && nowMs < e;
      if (r.classList.contains('is-active') !== on) {
        r.classList.toggle('is-active', on);
      }
      if (on) {
        const wNodes = r.querySelectorAll('.rt-yt-word');
        for (let w = 0; w < wNodes.length; w += 1) {
          const wn = wNodes[w];
          const ws = Number(wn.dataset.startMs) || s;
          const we = Number(wn.dataset.endMs) || (ws + 220);
          wn.classList.toggle('is-word-past', nowMs >= we);
          wn.classList.toggle('is-word-active', nowMs >= ws && nowMs < we);
        }
      }
    }
  }

  function startHighlightLoop() {
    stopHighlightLoop();
    if (!panelOpen || activeTab !== 'transcript') return;
    highlightTimer = setInterval(() => {
      if (document.hidden || !panelOpen || activeTab !== 'transcript') return;
      const snap = window.__retuneUniversalMedia?.getSnapshot?.();
      if (!snap || snap.paused) return;
      refreshYtHighlightOnce();
    }, 120);
  }

  function startVisualizer() {
    stopVisualizer();
    if (!panelOpen || activeTab !== 'visual' || document.hidden) return;
    const canvas = document.getElementById('retune-yt-vis-canvas');
    if (!canvas) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;
    const budget = window.__retuneAudioEngine?.getResourceBudget?.() || 'balanced';
    const minInterval = budget === 'gaming' ? 42 : budget === 'full' ? 16 : 22;

    const tick = (ts) => {
      visRaf = null;
      if (!panelOpen || activeTab !== 'visual' || document.hidden || !canvas.isConnected) return;
      const snap = window.__retuneUniversalMedia?.getSnapshot?.();
      if (snap?.paused) return;
      if (ts - visLastTs >= minInterval) {
        visLastTs = ts;
        const w = canvas.width;
        const h = canvas.height;
        ctx2d.clearRect(0, 0, w, h);
        const analyser = window.__retuneAudioEngine?.ensureAnalyserForMedia?.();
        if (analyser) {
          if (!visFreq || visFreq.length !== analyser.frequencyBinCount) {
            visFreq = new Uint8Array(analyser.frequencyBinCount);
          }
          analyser.getByteFrequencyData(visFreq);
          const bars = 40;
          const bw = w / bars;
          for (let i = 0; i < bars; i += 1) {
            const v = visFreq[Math.floor((i * visFreq.length * 0.65) / bars)] / 255;
            const bh = Math.max(2, v * (h - 12));
            ctx2d.fillStyle = v > 0.62 ? '#e8cb84' : 'rgba(216,182,106,0.55)';
            ctx2d.fillRect(i * bw + 1.5, h - bh - 4, Math.max(2, bw - 3), bh);
          }
        }
      }
      visRaf = requestAnimationFrame(tick);
    };
    visRaf = requestAnimationFrame(tick);
  }

  function applyLayoutChoice(layoutId) {
    window.__retuneRuntime?.setLayoutPreset?.(layoutId);
    if (layoutId === 'studio') panelOpen = true;
    else if (layoutId === 'original') {
      panelOpen = false;
      unmount();
      setTimeout(() => window.dispatchEvent(new Event('resize')), 80);
      return;
    }
    render();
    setTimeout(() => window.dispatchEvent(new Event('resize')), 80);
  }

  function getAvSyncBadge() {
    const av = window.__retuneAudioEngine?.getVideoAvSyncStatus?.();
    if (!av) return { cls: 'is-ok', label: 'A/V Locked' };
    if (av.syncStatus === 'buffered-av-drift-warning') return { cls: 'is-warn', label: `Drift Risk · ${Math.round(av.pipelineDelayMs)} ms` };
    if (av.syncStatus === 'live-latency-advisory') return { cls: 'is-accent', label: `Live · ${Math.round(av.pipelineDelayMs)} ms` };
    return { cls: 'is-ok', label: 'A/V Locked (<15 ms)' };
  }

  async function loadCachedTranscriptIfPresent(snap) {
    if (!snap?.trackId || snap.semanticTrackKey === lastVideoKey) return;
    lastVideoKey = snap.semanticTrackKey;
    lrclibCandidates = [];
    statusMsg = '';
    transcriptState = { kind: 'captions', provenance: 'none', sourceLabel: 'None', lines: snap.captionLines || [] };
    if (snap.captionLines?.length > 0) {
      transcriptState.provenance = 'provider-captions';
      transcriptState.sourceLabel = 'Provider Captions';
    }
    try {
      const cached = await window.retuneApp?.transcriptCacheGet?.(`yt:${snap.trackId}`);
      if (cached && Array.isArray(cached.lines) && cached.lines.length > 0) {
        transcriptState = cached;
        statusMsg = `Loaded cached ${cached.sourceLabel || cached.kind}.`;
      }
    } catch {}
    if (snap?.trackId) {
      window.__retuneLyricsOffset?.setContext?.({ recordingKey: `youtube:${snap.trackId}`, revisionHash: '' });
    }
    if (panelOpen) render();
  }

  async function searchLrclib() {
    const snap = window.__retuneUniversalMedia?.getSnapshot?.();
    if (!snap) return;
    const parsed = parseCleanMusicTitle(snap.title, snap.artist);
    statusMsg = `Searching LRCLIB for "${parsed.artist} — ${parsed.title}"…`;
    render();
    try {
      const res = await window.retuneApp?.lyricsSearchLrclib?.({
        trackName: parsed.title,
        artistName: parsed.artist,
        duration: Math.round(snap.durationSec || 0)
      });
      lrclibCandidates = Array.isArray(res?.results) ? res.results.slice(0, 6) : [];
      statusMsg = lrclibCandidates.length > 0
        ? `Found ${lrclibCandidates.length} LRCLIB match(es). Select one below.`
        : 'No LRCLIB match found. Try Provider Captions or Local Whisper.';
    } catch (e) {
      statusMsg = e?.message || 'LRCLIB search failed.';
    }
    render();
  }

  function applyLrclibCandidate(cand) {
    const snap = window.__retuneUniversalMedia?.getSnapshot?.();
    const raw = String(cand?.syncedLyrics || cand?.plainLyrics || '');
    const lines = [];
    raw.split(/\r?\n/).forEach((row, i) => {
      const m = row.match(/^\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/);
      if (m && m[4].trim()) {
        const ms = Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number((m[3] || '0').padEnd(3, '0'));
        lines.push({ id: `lrc-${i}`, startMs: ms, endMs: ms + 3200, text: m[4].trim(), dir: detectDir(m[4]), timingState: 'verified' });
      } else if (!m && row.trim()) {
        lines.push({ id: `lrc-${i}`, startMs: i * 3000, endMs: (i + 1) * 3000, text: row.trim(), dir: detectDir(row), timingState: 'line-fallback' });
      }
    });
    for (let i = 0; i < lines.length - 1; i += 1) {
      if (lines[i + 1].startMs > lines[i].startMs) lines[i].endMs = lines[i + 1].startMs;
    }
    transcriptState = {
      kind: 'lyrics',
      provenance: 'lrclib',
      sourceLabel: cand?.syncedLyrics ? 'LRCLIB Lyrics' : 'LRCLIB (Plain)',
      lines
    };
    lrclibCandidates = [];
    statusMsg = `Loaded ${lines.length} lyric lines from LRCLIB.`;
    if (snap?.trackId && lines.length > 0) {
      window.retuneApp?.transcriptCacheSave?.(`yt:${snap.trackId}`, transcriptState)?.catch?.(() => {});
      window.__retuneLyricsOffset?.setContext?.({ recordingKey: `youtube:${snap.trackId}`, revisionHash: String(cand?.id || `lines-${lines.length}`) });
    }
    render();
  }

  async function runOptInWhisperTranscribe() {
    if (busyTranscribe) {
      transcribeCancelFlag = true;
      return;
    }
    const snap = window.__retuneUniversalMedia?.getSnapshot?.();
    if (!snap || snap.videoProtected) {
      statusMsg = 'Protected media blocks local PCM transcription.';
      render();
      return;
    }
    const win = window.__retuneAudioEngine?.getSyllableMonoWindow?.(20);
    if (!win?.mono || win.mono.length < (win.sampleRate || 16000)) {
      statusMsg = 'Play at least 2s of audio first (ensure Audio Tap is active via Dialogue/Clean DSP or Neural).';
      render();
      return;
    }
    busyTranscribe = true;
    transcribeCancelFlag = false;
    statusMsg = `Transcribing last ${Math.round(win.durationSec || 0)}s locally with Whisper…`;
    render();
    try {
      const res = await window.retuneApp?.syllableTranscribePcm?.({
        mono: win.mono,
        sampleRate: win.sampleRate || 16000,
        startOffsetMs: Math.max(0, Math.round((snap.positionMs || 0) - (win.durationSec || 0) * 1000))
      });
      if (transcribeCancelFlag) {
        statusMsg = 'Transcription canceled.';
      } else if (res?.ok && Array.isArray(res.lines) && res.lines.length > 0) {
        transcriptState = {
          kind: 'transcript',
          provenance: 'whisper-local-asr',
          sourceLabel: 'Local Whisper AI',
          lines: res.lines.map((l) => ({ ...l, dir: detectDir(l.text) }))
        };
        statusMsg = `Transcribed ${res.lines.length} segment(s) locally.`;
        if (snap?.trackId) {
          window.retuneApp?.transcriptCacheSave?.(`yt:${snap.trackId}`, transcriptState)?.catch?.(() => {});
        }
      } else {
        statusMsg = res?.error || 'No speech detected in buffered audio.';
      }
    } catch (e) {
      statusMsg = e?.message || 'Transcription failed.';
    } finally {
      busyTranscribe = false;
      render();
    }
  }

  function makeBtn(label, active, onClick, extraCls = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `rt-yt-btn${active ? ' is-active' : ''}${extraCls ? ` ${extraCls}` : ''}`;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function ensurePill() {
    let pill = document.getElementById(PILL_ID);
    if (!pill) {
      pill = document.createElement('div');
      pill.id = PILL_ID;
      document.body.appendChild(pill);
    }
    pill.textContent = '';
    const bStudio = document.createElement('button');
    bStudio.type = 'button';
    bStudio.textContent = panelOpen ? 'Hide Studio' : 'Retune Studio';
    bStudio.className = panelOpen ? 'is-active' : '';
    bStudio.addEventListener('click', () => {
      panelOpen = !panelOpen;
      render();
    });
    const bMini = document.createElement('button');
    bMini.type = 'button';
    bMini.textContent = 'Mini';
    bMini.addEventListener('click', () => window.retuneApp?.toggleMiniPlayer?.());
    const bPip = document.createElement('button');
    bPip.type = 'button';
    bPip.textContent = 'PiP';
    bPip.addEventListener('click', () => window.__retuneUniversalMedia?.dispatchCommand?.('pip'));
    const bCin = document.createElement('button');
    bCin.type = 'button';
    bCin.textContent = currentLayout() === 'cinema' ? 'Signature' : 'Cinema';
    bCin.addEventListener('click', () => applyLayoutChoice(currentLayout() === 'cinema' ? 'signature-video' : 'cinema'));
    pill.append(bStudio, bCin, bMini, bPip);
  }

  function renderPanel() {
    let panel = document.getElementById(PANEL_ID);
    if (!panel) {
      panel = document.createElement('aside');
      panel.id = PANEL_ID;
      document.body.appendChild(panel);
    }
    panel.classList.toggle('is-hidden', !panelOpen);
    if (!panelOpen) {
      stopVisualizer();
      stopHighlightLoop();
      return;
    }

    const snap = window.__retuneUniversalMedia?.getSnapshot?.() || {};
    const layout = currentLayout();
    panel.textContent = '';

    // Header
    const head = document.createElement('div');
    head.className = 'rt-yt-sp-head';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'rt-yt-sp-title';
    const tLabel = document.createElement('span');
    tLabel.textContent = 'Video Studio';
    const kindChip = document.createElement('span');
    kindChip.className = 'rt-yt-chip is-accent';
    kindChip.textContent = snap.contentKind || 'video';
    titleWrap.append(tLabel, kindChip);
    const closeBtn = makeBtn('✕', false, () => { panelOpen = false; render(); });
    head.append(titleWrap, closeBtn);
    panel.appendChild(head);

    // Quick layout switcher
    const layoutBar = document.createElement('div');
    layoutBar.className = 'rt-yt-sp-layouts';
    for (const opt of LAYOUT_OPTIONS) {
      layoutBar.appendChild(makeBtn(opt.label, layout === opt.id, () => applyLayoutChoice(opt.id)));
    }
    panel.appendChild(layoutBar);

    // Studio tabs
    const tabs = document.createElement('div');
    tabs.className = 'rt-yt-sp-tabs';
    for (const [id, label] of [['transcript', 'Transcript / Lyrics'], ['audio', 'Audio & Neural'], ['visual', 'Visualizer & Info']]) {
      tabs.appendChild(makeBtn(label, activeTab === id, () => { activeTab = id; render(); }));
    }
    panel.appendChild(tabs);

    const body = document.createElement('div');
    body.className = 'rt-yt-sp-body';

    if (activeTab === 'transcript') {
      const topRow = document.createElement('div');
      topRow.className = 'rt-yt-row';
      const provChip = document.createElement('span');
      provChip.className = 'rt-yt-chip';
      provChip.textContent = transcriptState.sourceLabel || 'None';
      topRow.appendChild(provChip);
      const btns = document.createElement('div');
      btns.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;';
      const openYtSourceSelector = (anchor) => {
        const sel = window.__retuneLyricsSourceSelector;
        if (!sel?.open) { searchLrclib(); return; }
        const parsed = parseCleanMusicTitle(snap.title, snap.artist);
        sel.open({
          anchorEl: anchor,
          recording: {
            provider: 'youtube',
            trackId: snap.trackId || '',
            recordingKey: `youtube:${snap.trackId || parsed.title}`,
            title: parsed.title || snap.title || '',
            artist: parsed.artist || snap.artist || '',
            durationSec: Math.round(snap.durationSec || 0)
          },
          currentSource: {
            sourceLabel: transcriptState.sourceLabel || 'None',
            syncType: transcriptState.lines?.some((l) => l.words?.length > 0) ? 'word' : transcriptState.kind === 'captions' ? 'captions' : transcriptState.lines?.length ? 'line' : 'none',
            provenance: transcriptState.provenance || 'none',
            lines: transcriptState.lines || []
          },
          callbacks: {
            onSelectSource: async (payload) => {
              if (Array.isArray(payload.lines) && payload.lines.length > 0) {
                transcriptState = {
                  kind: 'lyrics',
                  provenance: payload.provenance || 'lrclib',
                  sourceLabel: payload.label || (payload.hasWordSync ? 'LRCLIB Word Sync' : 'LRCLIB Lyrics'),
                  lines: payload.lines.map((l) => ({
                    id: l.id || '',
                    startMs: Number(l.startMs) || 0,
                    endMs: Number(l.endMs) || ((Number(l.startMs) || 0) + 3200),
                    text: String(l.text || ''),
                    dir: detectDir(l.text),
                    words: Array.isArray(l.words) ? l.words : []
                  }))
                };
                statusMsg = `Loaded ${transcriptState.lines.length} line(s) (${payload.hasWordSync ? 'Word Sync · No AI' : payload.syncType || 'synced'}).`;
                if (snap.trackId) {
                  window.retuneApp?.transcriptCacheSave?.(`yt:${snap.trackId}`, transcriptState)?.catch?.(() => {});
                }
                render();
              } else {
                applyLrclibCandidate(payload);
              }
            },
            onGenerateAiSync: runOptInWhisperTranscribe
          }
        });
      };
      const srcBtn = makeBtn('Source ▾', false, () => openYtSourceSelector(srcBtn), 'rt-lyrics-source-btn');
      btns.appendChild(srcBtn);
      const ytOffCtrl = window.__retuneLyricsOffset?.createOffsetControl?.({ compact: true });
      if (ytOffCtrl) btns.appendChild(ytOffCtrl);
      if (snap.captionsAvailable) {
        btns.appendChild(makeBtn(snap.captionsEnabled ? 'CC On' : 'CC', snap.captionsEnabled, () => window.__retuneUniversalMedia?.dispatchCommand?.('captions')));
      }
      btns.appendChild(makeBtn(busyTranscribe ? 'Cancel' : 'Whisper AI', busyTranscribe, runOptInWhisperTranscribe));
      topRow.appendChild(btns);
      body.appendChild(topRow);

      if (statusMsg) {
        const msg = document.createElement('div');
        msg.style.cssText = 'font-size:11px;color:rgba(242,244,248,0.68);';
        msg.textContent = statusMsg;
        body.appendChild(msg);
      }

      if (lrclibCandidates.length > 0) {
        const box = document.createElement('div');
        box.className = 'rt-yt-card';
        for (const c of lrclibCandidates) {
          const row = document.createElement('div');
          row.className = 'rt-yt-row';
          const lbl = document.createElement('span');
          lbl.textContent = `${c.trackName || c.name} — ${c.artistName || ''}`;
          row.append(lbl, makeBtn(c.syncedLyrics ? 'Use Synced' : 'Use Plain', false, () => applyLrclibCandidate(c)));
          box.appendChild(row);
        }
        body.appendChild(box);
      }

      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'rt-yt-search';
      search.placeholder = 'Search transcript or lyrics…';
      search.value = transcriptQuery;
      search.addEventListener('input', () => {
        transcriptQuery = search.value;
        renderLinesList();
      });
      body.appendChild(search);

      const list = document.createElement('div');
      list.id = 'rt-yt-lines-list';
      body.appendChild(list);

      const renderLinesList = () => {
        list.textContent = '';
        const q = transcriptQuery.trim().toLowerCase();
        const filtered = (transcriptState.lines || []).filter((l) => !q || String(l.text || '').toLowerCase().includes(q));
        if (filtered.length === 0) {
          const empty = document.createElement('div');
          empty.style.cssText = 'font-size:12px;color:rgba(242,244,248,0.5);padding:12px 2px;line-height:1.5;';
          empty.textContent = snap.captionsAvailable
            ? 'Enable CC to collect official captions, click LRCLIB for music videos, or click Whisper AI for opt-in local transcription.'
            : 'Click LRCLIB for music videos, or click Whisper AI for opt-in local transcription of buffered audio.';
          list.appendChild(empty);
          return;
        }
        for (const l of filtered) {
          const row = document.createElement('div');
          row.className = 'rt-yt-line';
          row.dataset.startMs = String(l.startMs);
          row.dataset.endMs = String(l.endMs);
          const ts = document.createElement('span');
          ts.className = 'rt-yt-ts';
          ts.textContent = fmtMs(l.startMs);
          const txt = document.createElement('span');
          txt.className = 'rt-yt-line-text';
          txt.dir = l.dir || detectDir(l.text);
          if (Array.isArray(l.words) && l.words.length > 0) {
            l.words.forEach((w) => {
              const ws = document.createElement('span');
              ws.className = 'rt-yt-word';
              ws.dataset.startMs = String(Number(w.startMs) || l.startMs);
              ws.dataset.endMs = String(Number(w.endMs) || (Number(w.startMs) || l.startMs) + 220);
              ws.textContent = `${w.text} `;
              ws.addEventListener('click', (ev) => {
                ev.stopPropagation();
                window.__retuneUniversalMedia?.dispatchCommand?.('seek', (Number(w.startMs) || l.startMs) / 1000);
              });
              txt.appendChild(ws);
            });
          } else {
            txt.textContent = l.text;
          }
          row.append(ts, txt);
          row.addEventListener('click', () => window.__retuneUniversalMedia?.dispatchCommand?.('seek', l.startMs / 1000));
          list.appendChild(row);
        }
      };
      renderLinesList();
      startHighlightLoop();
    } else if (activeTab === 'audio') {
      stopHighlightLoop();
      const syncCard = document.createElement('div');
      syncCard.className = 'rt-yt-card';
      const av = getAvSyncBadge();
      const sRow = document.createElement('div');
      sRow.className = 'rt-yt-row';
      const sLbl = document.createElement('span');
      sLbl.textContent = 'A/V Sync Status';
      const sChip = document.createElement('span');
      sChip.className = `rt-yt-chip ${av.cls}`;
      sChip.textContent = av.label;
      sRow.append(sLbl, sChip);
      syncCard.appendChild(sRow);
      body.appendChild(syncCard);

      const dspCard = document.createElement('div');
      dspCard.className = 'rt-yt-card';
      const curAudio = window.__retuneAudioEngine?.getState?.() || {};
      const hdr = document.createElement('div');
      hdr.className = 'rt-yt-row';
      hdr.textContent = 'Dialogue & Video Audio Presets (0 ms GPU cost)';
      dspCard.appendChild(hdr);
      const grid = document.createElement('div');
      grid.className = 'rt-yt-grid';
      for (const p of AUDIO_PRESET_OPTIONS) {
        grid.appendChild(makeBtn(p.label, curAudio.presetId === p.id, () => {
          window.__retuneAudioEngine?.applyPreset?.(p.id);
          render();
        }));
      }
      dspCard.appendChild(grid);
      const spdRow = document.createElement('div');
      spdRow.className = 'rt-yt-grid';
      for (const sp of SPEED_OPTIONS) {
        spdRow.appendChild(makeBtn(`${sp}x`, Math.abs((curAudio.speed || 1) - sp) < 0.02, () => {
          window.__retuneAudioEngine?.applyState?.({ speed: sp }, { source: 'yt-studio' });
          render();
        }));
      }
      dspCard.appendChild(spdRow);
      body.appendChild(dspCard);

      const resCard = document.createElement('div');
      resCard.className = 'rt-yt-card';
      const rHead = document.createElement('div');
      rHead.className = 'rt-yt-row';
      rHead.textContent = 'Resonance Neural Stems (Opt-in)';
      const openBtn = makeBtn('Open Mixer', false, () => window.retuneApp?.openResonanceStudio?.());
      rHead.appendChild(openBtn);
      resCard.appendChild(rHead);
      const note = document.createElement('div');
      note.style.cssText = 'font-size:11px;color:rgba(242,244,248,0.62);line-height:1.45;';
      note.textContent = snap.isLive
        ? 'Neural separation is disabled on live streams to preserve low latency. Dialogue DSP remains available.'
        : 'Ordinary video spawns 0 workers. Open Mixer to enable Live (~341 ms) vocal/instrumental separation with A/V sync guidance.';
      resCard.appendChild(note);
      body.appendChild(resCard);
    } else {
      stopHighlightLoop();
      const canvas = document.createElement('canvas');
      canvas.id = 'retune-yt-vis-canvas';
      canvas.width = 360;
      canvas.height = 110;
      body.appendChild(canvas);

      const info = document.createElement('div');
      info.className = 'rt-yt-card';
      const rows = [
        ['Resolution', snap.videoWidth > 0 ? `${snap.videoWidth}×${snap.videoHeight}` : 'Audio / Pending'],
        ['Content Kind', snap.contentKind || 'mixed'],
        ['Protection', snap.videoProtected ? 'Protected (DRM)' : 'Clear'],
        ['Audio Engine', window.__retuneAudioEngine?.getMediaStatus?.()?.fidelity?.effectiveMode || 'Direct'],
        ['Provider', snap.providerName || 'YouTube']
      ];
      for (const [k, v] of rows) {
        const r = document.createElement('div');
        r.className = 'rt-yt-row';
        const kl = document.createElement('span');
        kl.style.color = 'rgba(242,244,248,0.58)';
        kl.textContent = k;
        const vl = document.createElement('span');
        vl.textContent = String(v);
        r.append(kl, vl);
        info.appendChild(r);
      }
      body.appendChild(info);
      setTimeout(startVisualizer, 20);
    }

    panel.appendChild(body);
  }

  function unmount() {
    stopVisualizer();
    stopHighlightLoop();
    document.getElementById(PILL_ID)?.remove();
    document.getElementById(PANEL_ID)?.remove();
  }

  function render() {
    if (!isActive() || !document.body) {
      unmount();
      return;
    }
    ensurePill();
    renderPanel();
  }

  function bindObservers() {
    if (!unsubMedia && window.__retuneUniversalMedia?.subscribe) {
      unsubMedia = window.__retuneUniversalMedia.subscribe((snap) => {
        if (!isActive()) return;
        loadCachedTranscriptIfPresent(snap);
        if (snap.captionLines?.length > 0 && transcriptState.provenance !== 'lrclib' && transcriptState.provenance !== 'whisper-local-asr') {
          transcriptState = { kind: 'captions', provenance: 'provider-captions', sourceLabel: 'Provider Captions', lines: snap.captionLines };
        }
        if (panelOpen && activeTab === 'visual' && !snap.paused) startVisualizer();
      });
    }
    if (!unsubCaps && window.__retuneUniversalMedia?.subscribeCaptions) {
      unsubCaps = window.__retuneUniversalMedia.subscribeCaptions((cues) => {
        if (transcriptState.provenance === 'lrclib' || transcriptState.provenance === 'whisper-local-asr') return;
        transcriptState = { kind: 'captions', provenance: 'provider-captions', sourceLabel: 'Provider Captions', lines: cues.slice() };
        if (panelOpen && activeTab === 'transcript') render();
      });
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { stopVisualizer(); stopHighlightLoop(); }
      else if (panelOpen) { if (activeTab === 'visual') startVisualizer(); if (activeTab === 'transcript') startHighlightLoop(); }
    }, { passive: true });
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement) { stopVisualizer(); stopHighlightLoop(); }
      else if (panelOpen) render();
    }, { passive: true });
    window.addEventListener('retune-lyrics-offset-changed', () => {
      if (panelOpen && activeTab === 'transcript') refreshYtHighlightOnce();
    });
  }

  window.__retuneYouTubeExperience = {
    version: 1,
    applyConfig(next = {}) {
      const prevLayout = cfg.layoutPreset;
      cfg = { ...cfg, ...next };
      if (cfg.layoutPreset === 'studio') panelOpen = true;
      else if (cfg.layoutPreset === 'original' || cfg.safeMode) panelOpen = false;
      bindObservers();
      render();
      if (cfg.layoutPreset !== prevLayout) {
        setTimeout(() => window.dispatchEvent(new Event('resize')), 80);
      }
    },
    setPanelOpen(open) {
      panelOpen = Boolean(open);
      render();
      return panelOpen;
    },
    setTab(tabId) {
      if (['transcript', 'audio', 'visual'].includes(tabId)) {
        activeTab = tabId;
        panelOpen = true;
        render();
      }
    },
    unmount
  };

  setTimeout(() => {
    bindObservers();
    if (isActive()) render();
  }, 500);
})();
