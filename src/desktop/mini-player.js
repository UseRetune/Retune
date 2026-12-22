'use strict';

/**
 * Retune Mini Player 2.0 Renderer (src/desktop/mini-player.js)
 * - Modular composition (Video, Artwork, Synchronized Lyrics, Visualizer, Volume, Queue)
 * - Zero duplicate AudioContext: video receiver uses muted video-only WebRTC track or canvas fallback
 * - Full wrapped click-to-seek Synchronized Lyrics with manual browse detection
 */
(() => {
  const api = window.retuneMini;
  if (!api) return;

  const $ = (id) => document.getElementById(id);

  const PRESETS = [
    { id: 'compact', label: 'Compact', tag: 'Header + Controls' },
    { id: 'artwork', label: 'Artwork', tag: 'Hero Cover' },
    { id: 'lyrics', label: 'Lyrics', tag: 'Synced' },
    { id: 'visualizer', label: 'Visualizer', tag: 'Audio' },
    { id: 'video', label: 'Video', tag: 'Live Stream' },
    { id: 'cinema', label: 'Cinema', tag: 'Video Focus' },
    { id: 'karaoke', label: 'Karaoke', tag: 'Art + Lyrics + Vis' },
    { id: 'video-lyrics', label: 'Video + Lyrics', tag: 'Dual' },
    { id: 'video-visualizer', label: 'Video + Vis', tag: 'Dual' },
    { id: 'artwork-lyrics', label: 'Artwork + Lyrics', tag: 'Dual' },
    { id: 'video-lyrics-visualizer', label: 'Video + Lyrics + Vis', tag: 'Studio' },
    { id: 'fit', label: 'Fit Recommended Size', tag: 'Action' }
  ];

  let state = null;
  let clockTimer = null;
  let visRaf = null;
  let isSeeking = false;
  let isAdjustingVolume = false;

  // Lyrics cache (stable DOM per trackKey + line count)
  let renderedLyricsSig = '';
  let renderedActiveIdx = -999;
  let manualBrowse = false;
  let programScrolling = false;
  let programScrollTimer = null;

  // Video receiver state
  let rxPc = null;
  let rxSessionId = '';
  let lastVideoTransport = '';

  function formatClock(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function currentPositionSec() {
    const pb = state?.playback;
    if (!pb) return 0;
    const baseMs = Number.isFinite(Number(pb.audibleTimeMs))
      ? Number(pb.audibleTimeMs)
      : Math.max(0, (pb.positionMs || 0) - (pb.pipelineLatencyMs || 0));
    const baseSec = baseMs / 1000;
    if (pb.status !== 'playing') return baseSec;
    const elapsed = Math.max(0, (Date.now() - (pb.updatedAt || Date.now())) / 1000);
    const durSec = pb.durationMs ? pb.durationMs / 1000 : Infinity;
    return Math.min(durSec, baseSec + elapsed);
  }

  function currentLyricsPositionSec() {
    const offMs = Number(state?.playback?.lyricsOffsetMs) || 0;
    return Math.max(0, currentPositionSec() - offMs / 1000);
  }

  function bindAndSyncMiniOffsetControls() {
    const offMs = Math.round(Number(state?.playback?.lyricsOffsetMs) || 0);
    const ro = $('mini-offset-readout');
    if (ro) {
      ro.textContent = offMs === 0 ? '0ms' : `${offMs > 0 ? '+' : ''}${offMs}ms`;
      ro.style.color = offMs === 0 ? 'rgba(232,238,246,0.85)' : '#f0cf8e';
    }
    const rs = $('mini-offset-reset');
    if (rs) {
      rs.disabled = offMs === 0;
      if (!rs.__bound) {
        rs.__bound = true;
        rs.addEventListener('click', () => api.control('lyrics-offset-set', { value: 0 }));
      }
    }
    const bm = $('mini-offset-minus');
    if (bm && !bm.__bound) {
      bm.__bound = true;
      bm.addEventListener('click', () => api.control('lyrics-offset-step', { value: -25 }));
    }
    const bp = $('mini-offset-plus');
    if (bp && !bp.__bound) {
      bp.__bound = true;
      bp.addEventListener('click', () => api.control('lyrics-offset-step', { value: 25 }));
    }
  }

  function renderArtworkInto(container, url, title) {
    if (!container) return;
    if (url) {
      let img = container.querySelector('img');
      if (!img) {
        container.innerHTML = '';
        img = document.createElement('img');
        img.alt = title || 'Album Artwork';
        container.appendChild(img);
      }
      if (img.getAttribute('src') !== url) {
        img.src = url;
      }
      img.onerror = () => {
        container.innerHTML = '';
        const fb = document.createElement('div');
        fb.className = 'mini-art-fallback';
        fb.textContent = (title || 'R').trim().slice(0, 1).toUpperCase();
        container.appendChild(fb);
      };
    } else {
      container.innerHTML = '';
      const fb = document.createElement('div');
      fb.className = 'mini-art-fallback';
      fb.textContent = (title || 'R').trim().slice(0, 1).toUpperCase();
      container.appendChild(fb);
    }
  }

  function cleanupVideoReceiver() {
    if (rxPc) {
      try {
        rxPc.close();
      } catch {
        // ignore
      }
      rxPc = null;
    }
    rxSessionId = '';
    const vEl = $('mini-video-el');
    if (vEl && vEl.srcObject) {
      try {
        vEl.srcObject.getTracks?.().forEach((t) => t.stop?.());
      } catch {
        // ignore
      }
      vEl.srcObject = null;
    }
    const fEl = $('mini-video-frame');
    if (fEl) {
      fEl.removeAttribute('src');
      fEl.classList.add('hidden');
    }
  }

  function isLocalHostCandidate(cand) {
    const line = String(cand?.candidate || cand || '');
    return Boolean(line && /\btyp host\b/i.test(line) && !/\btyp (srflx|prflx|relay)\b/i.test(line));
  }

  async function handleIncomingVideoSignal(signal) {
    if (!signal || typeof signal !== 'object' || !state?.modules?.video) return;
    const vEl = $('mini-video-el');
    const fEl = $('mini-video-frame');
    const pill = $('mini-video-pill');
    const statusBox = $('mini-video-status');

    if (signal.type === 'frame' && signal.dataUrl) {
      lastVideoTransport = 'FRAME';
      if (vEl) vEl.classList.add('hidden');
      if (fEl) {
        fEl.src = signal.dataUrl;
        fEl.classList.remove('hidden');
      }
      if (statusBox) statusBox.classList.add('hidden');
      if (pill) {
        pill.textContent = `LIVE · ${signal.width || ''}×${signal.height || ''}`;
        pill.classList.remove('hidden');
      }
      return;
    }

    if (signal.type === 'offer' && signal.sdp) {
      cleanupVideoReceiver();
      rxSessionId = String(signal.sessionId || '');
      try {
        rxPc = new RTCPeerConnection({ iceServers: [] });
        rxPc.ontrack = (ev) => {
          const stream = ev.streams?.[0] || new MediaStream([ev.track]);
          if (vEl) {
            vEl.muted = true; // Never emit duplicate audio in Mini Player
            vEl.srcObject = stream;
            vEl.classList.remove('hidden');
            vEl.play?.().catch(() => {});
          }
          if (fEl) fEl.classList.add('hidden');
          if (statusBox) statusBox.classList.add('hidden');
          lastVideoTransport = 'WEBRTC';
          if (pill) {
            pill.textContent = `LIVE · WEBRTC`;
            pill.classList.remove('hidden');
          }
        };
        rxPc.onicecandidate = (ev) => {
          if (ev.candidate) {
            const serialized = ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate;
            if (!isLocalHostCandidate(serialized)) return;
            api.sendVideoSignal({
              type: 'ice',
              sessionId: rxSessionId,
              candidate: serialized
            });
          }
        };
        await rxPc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
        const answer = await rxPc.createAnswer();
        await rxPc.setLocalDescription(answer);
        api.sendVideoSignal({
          type: 'answer',
          sessionId: rxSessionId,
          sdp: answer.sdp
        });
      } catch {
        cleanupVideoReceiver();
      }
      return;
    }

    if (signal.type === 'ice' && signal.candidate && rxPc && signal.sessionId === rxSessionId) {
      if (!isLocalHostCandidate(signal.candidate)) return;
      try {
        await rxPc.addIceCandidate(signal.candidate);
      } catch {
        // ignore late candidate
      }
    }
  }

  function renderVideoStatus() {
    const showVideo = Boolean(state?.modules?.video);
    const vPane = $('mini-video-pane');
    if (!vPane) return;
    if (!showVideo) {
      vPane.classList.add('hidden');
      cleanupVideoReceiver();
      return;
    }
    vPane.classList.remove('hidden');
    const st = state?.videoStatus || {};
    const statusBox = $('mini-video-status');
    const statusText = $('mini-video-status-text');
    const pill = $('mini-video-pill');
    const pipBtn = $('mini-video-pip-fallback');

    if (st.state === 'drm-protected' || st.state === 'audio-only' || st.state === 'unavailable') {
      cleanupVideoReceiver();
      if (statusBox) statusBox.classList.remove('hidden');
      if (statusText) {
        statusText.textContent = st.reason || (st.state === 'audio-only' ? 'Audio-only track' : 'Video unavailable');
      }
      if (pipBtn) {
        pipBtn.classList.toggle('hidden', st.state === 'audio-only' || st.state === 'unavailable');
      }
      if (pill) pill.classList.add('hidden');
    } else if (st.state === 'streaming') {
      if (statusBox) statusBox.classList.add('hidden');
      if (pill) {
        pill.textContent = st.transport === 'canvas' ? 'LIVE · FRAME' : 'LIVE · WEBRTC';
        pill.classList.remove('hidden');
      }
    }
  }

  function buildLyricsNodesIfNeeded() {
    const list = $('mini-lyrics-list');
    const viewport = $('mini-lyrics-viewport');
    if (!list || !viewport) return;

    const pb = state?.playback || {};
    const srcLbl = $('mini-lyrics-source-label');
    if (srcLbl) {
      const sType = pb.lyricsSyncType === 'word' ? 'Word Sync' : pb.lyricsSynced ? 'Line Sync' : pb.plainLyricsText ? 'Plain' : '';
      srcLbl.textContent = [pb.lyricsSourceLabel || 'Lyrics', sType].filter(Boolean).join(' · ');
    }
    const srcBtn = $('mini-lyrics-source-btn');
    if (srcBtn && !srcBtn.__bound) {
      srcBtn.__bound = true;
      srcBtn.addEventListener('click', () => {
        api.returnToApp?.();
        api.control('open-lyrics-source');
      });
    }
    const lines = Array.isArray(pb.lyricsLines) ? pb.lyricsLines : [];
    const plain = typeof pb.plainLyricsText === 'string' ? pb.plainLyricsText : '';
    const sig = `${pb.lyricsTrackKey || pb.title || ''}|${lines.length}|${plain.length}|${pb.lyricsSynced ? 'S' : 'P'}`;
    if (sig === renderedLyricsSig) return;

    renderedLyricsSig = sig;
    renderedActiveIdx = -999;
    manualBrowse = false;
    $('mini-lyrics-resync-btn')?.classList.add('hidden');
    list.__livingCtrl = null;
    list.innerHTML = '';

    if (lines.length === 0) {
      if (plain.trim()) {
        const plainLines = plain.split(/\r?\n/).filter((l) => l.trim().length > 0);
        for (const pLine of plainLines) {
          const div = document.createElement('div');
          div.className = 'mini-lyric-line is-plain';
          div.textContent = pLine;
          list.appendChild(div);
        }
      } else {
        const empty = document.createElement('div');
        empty.className = 'mini-lyric-line is-plain';
        empty.textContent = pb.title
          ? `${pb.title} — Waiting for synced lyrics...`
          : 'Waiting for synced lyrics...';
        list.appendChild(empty);
      }
      return;
    }

    const trackKey = pb.lyricsTrackKey || '';
    lines.forEach((entry, idx) => {
      const timeSec = Number(entry?.time ?? entry?.timeSec);
      const isSeekable = Boolean(pb.lyricsSynced && Number.isFinite(timeSec) && timeSec >= 0);

      const node = document.createElement(isSeekable ? 'button' : 'div');
      if (isSeekable) node.type = 'button';
      node.className = `mini-lyric-line${isSeekable ? ' is-seekable' : ' is-plain'}`;
      node.dataset.index = String(idx);
      if (isSeekable) {
        node.dataset.time = String(timeSec);
        node.setAttribute('aria-label', `Seek to ${formatClock(timeSec)}: ${entry.text || ''}`);
      }

      const textWrap = document.createElement('span');
      textWrap.className = 'mini-lyric-text';
      if (Array.isArray(entry.words) && entry.words.length > 0) {
        entry.words.forEach((w) => {
          const wSpan = document.createElement('span');
          wSpan.className = 'mini-lyric-word';
          wSpan.dataset.time = String(w.time);
          wSpan.textContent = `${w.text} `;
          textWrap.appendChild(wSpan);
        });
      } else {
        textWrap.textContent = entry?.text || '♪';
      }
      node.appendChild(textWrap);

      if (isSeekable) {
        const tsBadge = document.createElement('span');
        tsBadge.className = 'mini-lyric-ts';
        tsBadge.textContent = formatClock(timeSec);
        node.appendChild(tsBadge);

        node.addEventListener('click', () => {
          manualBrowse = false;
          $('mini-lyrics-resync-btn')?.classList.add('hidden');
          api.control('seek', { value: timeSec, trackKey });
        });
      }

      list.appendChild(node);
    });
  }

  function centerActiveLyric(force = false) {
    if (manualBrowse && !force) return;
    const viewport = $('mini-lyrics-viewport');
    const list = $('mini-lyrics-list');
    if (!viewport || !list || !state?.modules?.lyrics) return;
    const activeNode = list.querySelector('.mini-lyric-line.is-active');
    if (!activeNode) return;
    const vpH = viewport.clientHeight;
    if (vpH <= 0) return;
    const targetTop = Math.max(0, activeNode.offsetTop - vpH / 2 + activeNode.offsetHeight / 2);
    programScrolling = true;
    clearTimeout(programScrollTimer);
    programScrollTimer = setTimeout(() => { programScrolling = false; }, 380);
    viewport.scrollTo({
      top: targetTop,
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    });
  }

  function updateLyricsHighlight(forceScroll = false) {
    if (!state?.modules?.lyrics) return;
    buildLyricsNodesIfNeeded();
    const pb = state?.playback || {};
    const srcLbl = $('mini-lyrics-source-label');
    if (srcLbl) {
      const sType = pb.lyricsSyncType === 'word' ? 'Word Sync' : pb.lyricsSynced ? 'Line Sync' : pb.plainLyricsText ? 'Plain' : '';
      srcLbl.textContent = [pb.lyricsSourceLabel || 'Lyrics', sType].filter(Boolean).join(' · ');
    }
    const srcBtn = $('mini-lyrics-source-btn');
    if (srcBtn && !srcBtn.__bound) {
      srcBtn.__bound = true;
      srcBtn.addEventListener('click', () => {
        api.returnToApp?.();
        api.control('open-lyrics-source');
      });
    }
    bindAndSyncMiniOffsetControls();
    const lines = Array.isArray(pb.lyricsLines) ? pb.lyricsLines : [];
    const list = $('mini-lyrics-list');
    if (!list || lines.length === 0 || !pb.lyricsSynced) return;

    const posSec = currentLyricsPositionSec() + 0.12;
    const hasWordLevel = lines.some((l) => Array.isArray(l?.words) && l.words.length > 0 && !l.fallbackToLine);
    if (hasWordLevel && window.__retuneLivingLyrics?.LivingLyricsController) {
      if (!list.__livingCtrl) {
        list.innerHTML = '';
        list.__livingCtrl = new window.__retuneLivingLyrics.LivingLyricsController(list, {
          style: state?.livingStyle || 'liquid-fill',
          lineClassName: 'mini-lyric-line is-seekable',
          wordClassName: 'mini-lyric-word',
          onSeekMs: (seekMs) => {
            manualBrowse = false;
            $('mini-lyrics-resync-btn')?.classList.add('hidden');
            api.control('seek', { value: seekMs / 1000, trackKey: pb.lyricsTrackKey || '' });
          }
        });
      }
      if (list.__livingCtrl.style !== (state?.livingStyle || 'liquid-fill')) {
        list.__livingCtrl.setStyle(state?.livingStyle || 'liquid-fill');
      }
      list.__livingCtrl.setLines(lines.map((l, i) => ({
        id: `m-${i}`,
        startMs: Math.round((Number(l?.time ?? l?.timeSec) || 0) * 1000),
        endMs: Number(lines[i + 1]?.time ?? lines[i + 1]?.timeSec) > Number(l?.time ?? l?.timeSec)
          ? Math.round(Number(lines[i + 1]?.time ?? lines[i + 1]?.timeSec) * 1000)
          : Math.round((Number(l?.time ?? l?.timeSec) || 0) * 1000 + 4000),
        text: l?.text || '',
        fallbackToLine: Boolean(l?.fallbackToLine) || !Array.isArray(l?.words) || l.words.length === 0,
        words: (l?.words || []).map((w, wi) => ({
          text: w.text,
          startMs: Math.round((Number(w.time) || Number(l?.time ?? l?.timeSec) || 0) * 1000),
          endMs: Math.round((Number(l.words[wi + 1]?.time) || (Number(w.time) || 0) + 0.35) * 1000)
        }))
      })));
      list.__livingCtrl.updateAtTime(Math.round(posSec * 1000), { autoScroll: true, manualBrowse });
      return;
    }
    let activeIdx = 0;
    for (let i = 0; i < lines.length; i++) {
      const t = Number(lines[i]?.time ?? lines[i]?.timeSec ?? 0);
      if (t <= posSec) activeIdx = i;
      else break;
    }

    const lineChanged = activeIdx !== renderedActiveIdx;
    renderedActiveIdx = activeIdx;

    const nodes = list.querySelectorAll('.mini-lyric-line');
    nodes.forEach((node, idx) => {
      if (lineChanged || forceScroll) {
        node.classList.toggle('is-past', idx < activeIdx - 1);
        node.classList.toggle('is-prev', idx === activeIdx - 1);
        node.classList.toggle('is-active', idx === activeIdx);
        node.classList.toggle('is-next', idx === activeIdx + 1);
        node.classList.toggle('is-upcoming', idx > activeIdx + 1);
      }
      if (idx === activeIdx && Array.isArray(lines[idx]?.words) && lines[idx].words.length > 0) {
        const wSpans = node.querySelectorAll('.mini-lyric-word');
        let activeWordIdx = -1;
        for (let wi = 0; wi < wSpans.length; wi++) {
          const wt = Number(wSpans[wi].dataset.time);
          if (Number.isFinite(wt) && wt <= posSec) activeWordIdx = wi;
        }
        for (let wi = 0; wi < wSpans.length; wi++) {
          wSpans[wi].classList.toggle('is-word-past', wi < activeWordIdx);
          wSpans[wi].classList.toggle('is-word-active', wi === activeWordIdx);
        }
      }
    });

    if (lineChanged || forceScroll) {
      centerActiveLyric(forceScroll);
    }
  }

  function stopVisLoop() {
    if (visRaf !== null) {
      cancelAnimationFrame(visRaf);
      visRaf = null;
    }
  }

  function syncCanvasSize(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(120, Math.round(rect.width * dpr));
    const h = Math.max(40, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function startVisLoop() {
    if (visRaf !== null || !state?.modules?.visualizer || document.hidden) return;
    const canvas = $('mini-vis-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const draw = (ts) => {
      if (!state?.modules?.visualizer || document.hidden) {
        stopVisLoop();
        return;
      }
      syncCanvasSize(canvas);
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      const isPlaying = state?.playback?.status === 'playing';
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--rt-accent').trim() || '#d8b66a';
      const bars = Math.max(24, Math.min(56, Math.floor(w / 14)));
      const step = (w - 16) / bars;
      const barW = Math.max(3, step * 0.62);
      ctx.fillStyle = accent;
      for (let i = 0; i < bars; i++) {
        const norm = isPlaying
          ? 0.22 + 0.72 * Math.abs(Math.sin(ts * 0.0058 + i * 0.41) * Math.cos(ts * 0.0029 - i * 0.21))
          : 0.14 + 0.10 * Math.abs(Math.sin(ts * 0.002 + i * 0.35));
        const bh = Math.max(4, Math.round(norm * (h - 10)));
        ctx.fillRect(Math.round(8 + i * step), h - bh - 4, barW, bh);
      }
      visRaf = requestAnimationFrame(draw);
    };
    visRaf = requestAnimationFrame(draw);
  }

  function renderQueue() {
    const pane = $('mini-queue-pane');
    if (!pane) return;
    const showQueue = Boolean(state?.modules?.queue);
    pane.classList.toggle('hidden', !showQueue);
    if (!showQueue) return;

    const items = Array.isArray(state?.playback?.queueItems) ? state.playback.queueItems : [];
    const qStatus = state?.playback?.queueStatus || (items.length > 0 ? 'ready' : 'unavailable');
    pane.innerHTML = '';
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mini-queue-row';
      empty.textContent = qStatus === 'loading'
        ? 'Syncing provider queue...'
        : qStatus === 'empty'
          ? 'Provider queue is empty'
          : 'Queue unavailable in current view';
      pane.appendChild(empty);
      return;
    }
    items.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mini-queue-row${item.selected || item.playing ? ' is-current' : ''}`;
      const titleSpan = document.createElement('span');
      titleSpan.className = 'mini-queue-title';
      titleSpan.textContent = item.artist ? `${item.title} · ${item.artist}` : item.title;
      const durSpan = document.createElement('span');
      durSpan.className = 'mini-clock';
      durSpan.textContent = item.duration || '';
      btn.append(titleSpan, durSpan);
      btn.addEventListener('click', () => api.control('play-queue-index', { value: item.index }));
      pane.appendChild(btn);
    });
  }

  function updateClock() {
    if (!state?.playback) return;
    const durSec = Math.max(0, Math.round((state.playback.durationMs || 0) / 1000));
    const curSec = currentPositionSec();
    $('mini-time-cur').textContent = formatClock(curSec);
    $('mini-time-dur').textContent = formatClock(durSec);
    if (!isSeeking) {
      const seek = $('mini-seek');
      seek.max = String(Math.max(1, durSec));
      seek.value = String(Math.min(durSec || 100, Math.round(curSec)));
    }
    if (state.modules?.lyrics) updateLyricsHighlight(false);
  }

  function renderPresetPopover() {
    const pop = $('mini-preset-popover');
    if (!pop) return;
    pop.innerHTML = '';
    PRESETS.forEach((p) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mini-preset-opt${state?.preset === p.id ? ' is-active' : ''}`;
      btn.innerHTML = `<span>${p.label}</span><span class="mini-preset-opt-tag">${p.tag}</span>`;
      btn.addEventListener('click', () => {
        pop.classList.add('hidden');
        $('mini-btn-preset').setAttribute('aria-expanded', 'false');
        if (p.id === 'fit') api.fitSize();
        else api.setPreset(p.id);
      });
      pop.appendChild(btn);
    });
  }

  function render() {
    if (!state) return;
    const mods = state.modules || {};
    const pb = state.playback || {};
    const root = document.documentElement;
    root.setAttribute('data-shell-theme', state.shellTheme || 'champagne');
    root.setAttribute('data-visual-quality', state.visualQuality || 'pizzazz');
    root.setAttribute('data-typography', state.typographyPreset || 'retune-signature');
    if (state.themeTokens && typeof state.themeTokens === 'object') {
      const t = state.themeTokens;
      if (t.bg) root.style.setProperty('--rt-bg', t.bg);
      if (t.surfacePrimary) root.style.setProperty('--rt-surface-primary', t.surfacePrimary);
      if (t.surfaceSecondary) root.style.setProperty('--rt-surface-secondary', t.surfaceSecondary);
      if (t.surfaceElevated) root.style.setProperty('--rt-surface-elevated', t.surfaceElevated);
      if (t.textPrimary) root.style.setProperty('--rt-text-primary', t.textPrimary);
      if (t.textSecondary) root.style.setProperty('--rt-text-secondary', t.textSecondary);
      if (t.accent) {
        root.style.setProperty('--rt-accent', t.accent);
        root.style.setProperty('--rt-pres-accent', t.accent);
      }
      if (t.accentBright) root.style.setProperty('--rt-accent-bright', t.accentBright);
      if (t.volGradStart) root.style.setProperty('--rt-vol-grad-start', t.volGradStart);
      if (t.volGradMid) root.style.setProperty('--rt-vol-grad-mid', t.volGradMid);
      if (t.volGradEnd) root.style.setProperty('--rt-vol-grad-end', t.volGradEnd);
    }
    document.body.setAttribute('data-mini-mode', state.preset || state.mode || 'compact');
    document.body.setAttribute('data-video-badge', state.videoBadgeMode || 'hover');

    // Optional Mini Player Environment Backdrop (zero cost when disabled)
    const shellEl = document.querySelector('.mini-shell');
    if (shellEl) {
      const mEnv = state.environment;
      if (mEnv?.enabled && mEnv.presetId !== 'pure-oled') {
        const bg = mEnv.background || {};
        if (bg.type === 'artwork' && pb.artworkUrl) {
          shellEl.style.backgroundImage = `linear-gradient(180deg, rgba(4,6,10,0.68), rgba(4,6,10,0.88)), url("${pb.artworkUrl.replace(/"/g, '%22')}")`;
          shellEl.style.backgroundSize = 'cover';
          shellEl.style.backgroundPosition = 'center';
        } else if (bg.type === 'local-image' && bg.localAsset?.assetId) {
          shellEl.style.backgroundImage = `linear-gradient(180deg, rgba(4,6,10,0.62), rgba(4,6,10,0.86)), url("retune-asset://local/${encodeURIComponent(bg.localAsset.assetId)}")`;
          shellEl.style.backgroundSize = 'cover';
          shellEl.style.backgroundPosition = 'center';
        } else if (mEnv.presetId === 'sakura') {
          shellEl.style.backgroundImage = 'radial-gradient(ellipse 85% 75% at 20% 15%, rgba(255, 130, 185, 0.16), transparent 68%), #04060a';
        } else if (mEnv.presetId === 'deep-space') {
          shellEl.style.backgroundImage = 'radial-gradient(ellipse 80% 70% at 50% 25%, rgba(120, 150, 255, 0.12), transparent 68%), #010205';
        } else if (mEnv.presetId === 'rainfall') {
          shellEl.style.backgroundImage = 'radial-gradient(ellipse 85% 75% at 22% 18%, rgba(110, 190, 255, 0.15), transparent 68%), #03050a';
        } else if (bg.color) {
          shellEl.style.backgroundImage = `radial-gradient(ellipse 85% 75% at 14% 16%, rgba(216, 182, 106, 0.12), transparent 68%), ${bg.color}`;
        }
      } else {
        shellEl.style.backgroundImage = '';
        shellEl.style.backgroundSize = '';
        shellEl.style.backgroundPosition = '';
      }
    }

    const props = state.paneProportions || { mediaRatio: 0.54, visHeightPx: 74, queueHeightPx: 104, overlayPct: 46 };
    const mediaRatio = Math.max(0.25, Math.min(0.78, Number(props.mediaRatio) || 0.54));
    const gridEl = $('mini-primary-grid');
    if (gridEl) {
      gridEl.style.setProperty('--mini-media-grow', String(mediaRatio.toFixed(3)));
      gridEl.style.setProperty('--mini-lyrics-grow', String((1 - mediaRatio).toFixed(3)));
      gridEl.style.setProperty('--mini-overlay-pct', `${Math.max(22, Math.min(65, Number(props.overlayPct) || 46))}%`);
    }
    const stageEl = $('mini-stage');
    if (stageEl) {
      stageEl.style.setProperty('--mini-vis-h', `${Math.max(44, Math.min(180, Number(props.visHeightPx) || 74))}px`);
      stageEl.style.setProperty('--mini-queue-h', `${Math.max(64, Math.min(220, Number(props.queueHeightPx) || 104))}px`);
    }

    const activePreset = PRESETS.find((p) => p.id === (state.preset || state.mode));
    $('mini-preset-label').textContent = activePreset ? activePreset.label : 'Custom';

    document.querySelectorAll('.mini-mod-btn').forEach((btn) => {
      const key = btn.dataset.module;
      const on = Boolean(mods[key]);
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    const showMediaStage = Boolean(mods.video || (mods.artwork && !mods.video && !mods.lyrics && !mods.visualizer && state.preset === 'artwork'));
    $('mini-media-stage').classList.toggle('hidden', !showMediaStage);
    $('mini-art-hero').classList.toggle('hidden', !(showMediaStage && !mods.video && mods.artwork));
    if (showMediaStage && !mods.video && mods.artwork) {
      renderArtworkInto($('mini-art-hero'), pb.artworkUrl, pb.title);
    }

    $('mini-art-thumb').classList.toggle('hidden', showMediaStage || mods.artwork === false);
    if (!showMediaStage && mods.artwork !== false) {
      renderArtworkInto($('mini-art-thumb'), pb.artworkUrl, pb.title);
    }

    const lyricsActive = Boolean(mods.lyrics);
    $('mini-lyrics-pane').classList.toggle('hidden', !lyricsActive);
    const placement = state.lyricsPlacement || 'below';
    $('mini-primary-grid').setAttribute('data-lyrics-placement', placement);
    $('mini-splitter-primary')?.classList.toggle('hidden', !(showMediaStage && lyricsActive && placement !== 'overlay'));
    $('mini-splitter-vis')?.classList.toggle('hidden', !(mods.visualizer && (showMediaStage || lyricsActive)));
    $('mini-splitter-queue')?.classList.toggle('hidden', !(mods.queue && (showMediaStage || lyricsActive || mods.visualizer)));
    $('mini-btn-lyrics-pos').classList.toggle('hidden', !(lyricsActive && (showMediaStage || mods.visualizer)));
    $('mini-btn-aspect').classList.toggle('hidden', !mods.video);
    $('mini-btn-aspect').classList.toggle('is-active', Boolean(state.aspectLock));
    const badgeBtn = $('mini-btn-badge-mode');
    if (badgeBtn) {
      badgeBtn.classList.toggle('hidden', !mods.video);
      const bMode = state.videoBadgeMode || 'hover';
      badgeBtn.classList.toggle('is-active', bMode === 'always');
      badgeBtn.title = `Video Transport Badge: ${bMode === 'hover' ? 'Hover Reveal' : bMode === 'always' ? 'Always Visible' : 'Off'}`;
    }
    const smartBtn = $('mini-btn-smart');
    if (smartBtn) {
      smartBtn.classList.toggle('is-active', Boolean(state.smartMode));
      smartBtn.setAttribute('aria-pressed', state.smartMode ? 'true' : 'false');
    }
    $('mini-btn-aot').classList.toggle('is-active', Boolean(state.alwaysOnTop));

    $('mini-visualizer-pane').classList.toggle('hidden', !mods.visualizer);
    const volGroup = $('mini-vol-group');
    volGroup?.classList.toggle('hidden', !mods.volume);
    const configuredVol = Math.max(0, Math.min(100, Math.round(pb.volume ?? 100)));
    const isMuted = Boolean(pb.muted);
    const effectiveVol = isMuted ? 0 : configuredVol;
    if (volGroup) {
      volGroup.setAttribute('data-muted', isMuted ? 'true' : 'false');
    }
    const miniClip = $('mini-vol-clip-rect');
    if (miniClip) {
      const vc = state.volumeControl || {};
      const frac = effectiveVol / 100;
      if (vc.fillDirection === 'left-right') {
        miniClip.setAttribute('x', '0');
        miniClip.setAttribute('y', '0');
        miniClip.setAttribute('width', (24 * frac).toFixed(2));
        miniClip.setAttribute('height', '24');
      } else {
        const h = 16 * frac;
        miniClip.setAttribute('x', '0');
        miniClip.setAttribute('y', (20 - h).toFixed(2));
        miniClip.setAttribute('width', '24');
        miniClip.setAttribute('height', h.toFixed(2));
      }
    }
    const miniPctEl = $('mini-vol-pct');
    if (miniPctEl) {
      const showPct = Boolean(state.volumeControl?.showPercentage);
      miniPctEl.classList.toggle('hidden', !showPct);
      miniPctEl.textContent = `${configuredVol}%`;
    }
    const miniVolTrig = $('mini-vol-trigger');
    if (miniVolTrig) {
      miniVolTrig.setAttribute('aria-label', isMuted ? `Muted (${configuredVol}%)` : `Volume ${configuredVol}%`);
    }
    if (!isAdjustingVolume && $('mini-volume')) {
      $('mini-volume').value = String(effectiveVol);
    }

    $('mini-header-row').classList.toggle('hidden', mods.metadata === false && mods.artwork === false);
    $('mini-controls-row').classList.toggle('hidden', mods.controls === false && mods.timeline === false);

    $('mini-title').textContent = pb.title || 'No Track Playing';
    $('mini-artist').textContent = pb.album ? `${pb.artist || 'Retune'} · ${pb.album}` : (pb.artist || state.sourceAppName || 'Retune');

    const badge = $('mini-spatial-badge');
    if (state.spatialLabel && mods.audioBadge !== false) {
      badge.textContent = state.spatialLabel;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }

    const playIcon = $('mini-play-icon');
    if (playIcon) {
      playIcon.innerHTML = pb.status === 'playing'
        ? '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>'
        : '<path d="M8 5v14l11-7z"/>';
    }

    renderVideoStatus();
    updateClock();
    updateLyricsHighlight(true);
    renderQueue();
    renderPresetPopover();

    if (mods.visualizer) startVisLoop();
    else stopVisLoop();
  }

  // Bind UI controls
  document.querySelectorAll('.mini-mod-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const modKey = btn.dataset.module;
      const cur = Boolean(state?.modules?.[modKey]);
      api.setModules({ [modKey]: !cur });
    });
  });

  $('mini-btn-preset').addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = $('mini-preset-popover');
    const opening = pop.classList.contains('hidden');
    pop.classList.toggle('hidden', !opening);
    $('mini-btn-preset').setAttribute('aria-expanded', opening ? 'true' : 'false');
  });
  document.addEventListener('click', (e) => {
    const pop = $('mini-preset-popover');
    if (pop && !pop.classList.contains('hidden') && !pop.contains(e.target) && e.target !== $('mini-btn-preset')) {
      pop.classList.add('hidden');
      $('mini-btn-preset').setAttribute('aria-expanded', 'false');
    }
  });

  $('mini-btn-lyrics-pos').addEventListener('click', () => {
    const order = ['below', 'side', 'overlay'];
    const cur = state?.lyricsPlacement || 'below';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    api.setLyricsPlacement(next);
  });
  $('mini-btn-aspect').addEventListener('click', () => api.setAspectLock(!state?.aspectLock));
  $('mini-btn-badge-mode')?.addEventListener('click', () => {
    const order = ['hover', 'always', 'off'];
    const cur = state?.videoBadgeMode || 'hover';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    api.setVideoBadgeMode?.(next);
  });

  // Interactive Pane Splitters (pointer + keyboard + double-click reset)
  function bindSplitter(el, opts) {
    if (!el) return;
    let dragging = false;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragging = true;
      el.classList.add('is-dragging');
      el.setPointerCapture?.(e.pointerId);
      const startX = e.clientX;
      const startY = e.clientY;
      const startVal = opts.readCurrent();
      const onMove = (mv) => {
        if (!dragging) return;
        opts.onDrag(mv.clientX - startX, mv.clientY - startY, startVal);
      };
      const onUp = () => {
        dragging = false;
        el.classList.remove('is-dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        opts.onCommit?.();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
    el.addEventListener('dblclick', () => opts.onReset());
    el.addEventListener('keydown', (e) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(e.key)) {
        e.preventDefault();
        if (e.key === 'Home') { opts.onReset(); return; }
        const step = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1 : -1;
        opts.onStep(step);
      }
    });
  }

  let latestDraftProportions = null;
  bindSplitter($('mini-splitter-primary'), {
    readCurrent: () => Number(state?.paneProportions?.mediaRatio ?? 0.54),
    onDrag: (dx, dy, startRatio) => {
      const grid = $('mini-primary-grid');
      if (!grid) return;
      const rect = grid.getBoundingClientRect();
      const isSide = grid.getAttribute('data-lyrics-placement') === 'side';
      const total = Math.max(120, isSide ? rect.width : rect.height);
      const delta = isSide ? dx : dy;
      const nextRatio = Math.max(0.25, Math.min(0.78, startRatio + delta / total));
      grid.style.setProperty('--mini-media-grow', String(nextRatio.toFixed(3)));
      grid.style.setProperty('--mini-lyrics-grow', String((1 - nextRatio).toFixed(3)));
      latestDraftProportions = { mediaRatio: nextRatio };
    },
    onCommit: () => { if (latestDraftProportions) { api.setPaneProportions?.(latestDraftProportions); latestDraftProportions = null; } },
    onReset: () => api.setPaneProportions?.({ mediaRatio: 0.54 }),
    onStep: (dir) => api.setPaneProportions?.({ mediaRatio: Number(state?.paneProportions?.mediaRatio ?? 0.54) + dir * 0.05 })
  });

  bindSplitter($('mini-splitter-vis'), {
    readCurrent: () => Number(state?.paneProportions?.visHeightPx ?? 74),
    onDrag: (_dx, dy, startH) => {
      const nextH = Math.max(44, Math.min(180, Math.round(startH - dy)));
      $('mini-stage')?.style.setProperty('--mini-vis-h', `${nextH}px`);
      latestDraftProportions = { visHeightPx: nextH };
    },
    onCommit: () => { if (latestDraftProportions) { api.setPaneProportions?.(latestDraftProportions); latestDraftProportions = null; } },
    onReset: () => api.setPaneProportions?.({ visHeightPx: 74 }),
    onStep: (dir) => api.setPaneProportions?.({ visHeightPx: Number(state?.paneProportions?.visHeightPx ?? 74) - dir * 12 })
  });

  bindSplitter($('mini-splitter-queue'), {
    readCurrent: () => Number(state?.paneProportions?.queueHeightPx ?? 104),
    onDrag: (_dx, dy, startH) => {
      const nextH = Math.max(64, Math.min(220, Math.round(startH - dy)));
      $('mini-stage')?.style.setProperty('--mini-queue-h', `${nextH}px`);
      latestDraftProportions = { queueHeightPx: nextH };
    },
    onCommit: () => { if (latestDraftProportions) { api.setPaneProportions?.(latestDraftProportions); latestDraftProportions = null; } },
    onReset: () => api.setPaneProportions?.({ queueHeightPx: 104 }),
    onStep: (dir) => api.setPaneProportions?.({ queueHeightPx: Number(state?.paneProportions?.queueHeightPx ?? 104) - dir * 14 })
  });

  bindSplitter($('mini-splitter-overlay'), {
    readCurrent: () => Number(state?.paneProportions?.overlayPct ?? 46),
    onDrag: (_dx, dy, startPct) => {
      const nextPct = Math.max(22, Math.min(65, Math.round(startPct - (dy / Math.max(160, window.innerHeight)) * 100)));
      $('mini-primary-grid')?.style.setProperty('--mini-overlay-pct', `${nextPct}%`);
      latestDraftProportions = { overlayPct: nextPct };
    },
    onCommit: () => { if (latestDraftProportions) { api.setPaneProportions?.(latestDraftProportions); latestDraftProportions = null; } },
    onReset: () => api.setPaneProportions?.({ overlayPct: 46 }),
    onStep: (dir) => api.setPaneProportions?.({ overlayPct: Number(state?.paneProportions?.overlayPct ?? 46) - dir * 5 })
  });
  $('mini-btn-smart')?.addEventListener('click', () => api.setSmartMode?.(!state?.smartMode));
  $('mini-btn-aot').addEventListener('click', () => api.setAlwaysOnTop(!state?.alwaysOnTop));
  $('mini-btn-pip').addEventListener('click', () => api.control('native-pip'));
  $('mini-video-pip-fallback').addEventListener('click', () => api.control('native-pip'));
  $('mini-btn-return').addEventListener('click', () => api.returnToApp());
  $('mini-btn-close').addEventListener('click', () => api.close());
  $('mini-btn-play').addEventListener('click', () => api.control('play-pause'));
  $('mini-btn-prev').addEventListener('click', () => api.control('prev'));
  $('mini-btn-next').addEventListener('click', () => api.control('next'));

  const lyricsVp = $('mini-lyrics-viewport');
  const markManualBrowse = () => {
    if (!state?.playback?.lyricsSynced) return;
    manualBrowse = true;
    $('mini-lyrics-resync-btn')?.classList.remove('hidden');
  };
  lyricsVp?.addEventListener('wheel', markManualBrowse, { passive: true });
  lyricsVp?.addEventListener('pointerdown', (e) => {
    if (!e.target?.closest?.('.mini-lyric-line.is-seekable')) {
      markManualBrowse();
    }
  }, { passive: true });
  lyricsVp?.addEventListener('touchstart', markManualBrowse, { passive: true });

  $('mini-lyrics-resync-btn')?.addEventListener('click', () => {
    manualBrowse = false;
    $('mini-lyrics-resync-btn')?.classList.add('hidden');
    centerActiveLyric(true);
  });

  const seek = $('mini-seek');
  seek.addEventListener('pointerdown', () => { isSeeking = true; });
  seek.addEventListener('pointerup', () => {
    isSeeking = false;
    api.control('seek', { value: Number(seek.value) });
  });
  seek.addEventListener('change', () => {
    isSeeking = false;
    api.control('seek', { value: Number(seek.value) });
  });

  const volSlider = $('mini-volume');
  volSlider?.addEventListener('pointerdown', () => { isAdjustingVolume = true; });
  volSlider?.addEventListener('input', () => {
    const val = Number(volSlider.value);
    const clip = $('mini-vol-clip-rect');
    if (clip) {
      const h = 16 * (Math.max(0, Math.min(100, val)) / 100);
      clip.setAttribute('y', (20 - h).toFixed(2));
      clip.setAttribute('height', h.toFixed(2));
    }
    if ($('mini-vol-pct')) $('mini-vol-pct').textContent = `${Math.round(val)}%`;
    api.control('volume', { value: val / 100 });
  });
  volSlider?.addEventListener('pointerup', () => { isAdjustingVolume = false; });

  $('mini-vol-trigger')?.addEventListener('click', (e) => {
    e.stopPropagation();
    api.control('mute', {});
  });
  $('mini-vol-group')?.addEventListener('wheel', (e) => {
    if (state?.volumeControl?.wheelEnabled === false) return;
    e.preventDefault();
    const step = Math.max(1, Math.min(15, Number(state?.volumeControl?.wheelStep) || 5));
    const cur = state?.playback?.muted ? 0 : Math.round(state?.playback?.volume ?? 100);
    const next = Math.max(0, Math.min(100, cur + (e.deltaY < 0 ? step : -step)));
    api.control('volume', { value: next / 100 });
  }, { passive: false });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopVisLoop();
    else if (state?.modules?.visualizer) startVisLoop();
  });

  api.onVideoSignal((signal) => {
    handleIncomingVideoSignal(signal);
  });

  api.onState((next) => {
    state = next;
    render();
  });

  api.getState().then((initial) => {
    state = initial;
    render();
    if (!clockTimer) {
      clockTimer = setInterval(updateClock, 400);
    }
  }).catch(() => {});
})();
