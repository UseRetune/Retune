/**
 * Retune RESONANCE Studio UI (src/desktop/shell/resonance-studio.js)
 *
 * Progressive-disclosure inspector for Neural Stems, 2D Spatial Stage,
 * Local-Only Vocal Identity & Audio Maps, Rules, Verified ONNX Models,
 * Resonance Exchange, and Contribution Studio.
 */
(() => {
  'use strict';

  const STEM_META = [
    { id: 'vocals', label: 'Vocals', color: '#e6c278' },
    { id: 'drums', label: 'Drums', color: '#5eead4' },
    { id: 'bass', label: 'Bass', color: '#a78bfa' },
    { id: 'other', label: 'Other / Harmony', color: '#38bdf8' }
  ];

  const MODES = [
    ['live', 'Live'],
    ['balanced', 'Balanced'],
    ['high', 'High'],
    ['studio', 'Studio'],
    ['custom', 'Custom']
  ];

  const MIX_MODES = [
    ['original', 'Original'],
    ['neural', 'Neural Mix'],
    ['ab', 'Instant A/B']
  ];

  const OVERLAP_POLICIES = [
    ['preserve', 'Preserve (Safe)'],
    ['precision', 'Precision'],
    ['aggressive', 'Aggressive'],
    ['shared-vocal-attenuation', 'Shared Atten'],
    ['manual', 'Manual Only']
  ];

  const SPATIAL_PRESETS = [
    ['neutral', 'Neutral'],
    ['studio-front', 'Studio Front'],
    ['vocal-intimate', 'Vocal Intimate'],
    ['wide-stage', 'Wide Stage'],
    ['club-immersion', 'Club Immersion'],
    ['late-night-headphones', 'Late-Night']
  ];

  let activeSubTab = 'mixer';
  let activePollTimer = null;
  let selectedVoiceEvalResult = null;
  let selectedExchangeResults = [];
  let selectedContribPreview = null;

  function clearPolling() {
    if (activePollTimer) {
      clearInterval(activePollTimer);
      activePollTimer = null;
    }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function sliderRow(label, min, max, step, value, fmt, onCommit) {
    const row = el('div', 'res-slider-row');
    const lbl = el('span', '', label);
    lbl.style.minWidth = '48px';
    const inp = el('input');
    inp.type = 'range';
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(value);
    inp.setAttribute('aria-label', label);
    const valEl = el('span', '', fmt(value));
    valEl.style.minWidth = '38px';
    valEl.style.textAlign = 'right';
    valEl.style.fontVariantNumeric = 'tabular-nums';
    inp.addEventListener('input', () => {
      valEl.textContent = fmt(Number(inp.value));
    });
    inp.addEventListener('change', () => onCommit(Number(inp.value)));
    row.append(lbl, inp, valEl);
    return row;
  }

  function pctFromDb(rmsDb) {
    const n = Number(rmsDb);
    if (!Number.isFinite(n) || n <= -100) return 0;
    return Math.max(0, Math.min(100, Math.round(((n + 60) / 60) * 100)));
  }

  async function renderResonanceStudio({ container, api, app, activeTabId, UI, onRefresh, isStale }) {
    clearPolling();
    if (!container || !api) return;
    const appId = app?.id || 'youtube-music';

    const safeCall = (fn, ms = 4000, fallback = null) => {
      let timer = null;
      return Promise.race([
        Promise.resolve().then(fn).catch(() => fallback),
        new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); })
      ]).finally(() => { if (timer) clearTimeout(timer); });
    };

    try {
      const cfg = (await safeCall(() => api.resonanceGetConfig(appId), 4000, { enabled: false })) || { enabled: false };
      if (isStale()) return;

      const root = el('div', 'res-root');
      container.replaceChildren(root);

      // Sub-navigation tabs
      const subnav = el('div', 'res-subnav');
      const tabs = [
        ['mixer', 'Mixer'],
        ['spatial', 'Spatial'],
        ['vocals', 'Vocals & Maps'],
        ['models', 'Models & Diag'],
        ['exchange', 'Exchange']
      ];
      tabs.forEach(([id, label]) => {
        const b = el('button', `res-subtab${activeSubTab === id ? ' is-active' : ''}`, label);
        b.type = 'button';
        b.dataset.resTab = id;
        b.addEventListener('click', () => {
          activeSubTab = id;
          onRefresh();
        });
        subnav.appendChild(b);
      });
      root.appendChild(subnav);

      const loadingCard = el('div', 'res-card');
      loadingCard.append(
        el('span', 'res-card-title', 'Loading local Resonance controls…'),
        el('span', 'res-muted', 'Retune playback, DSP presets, and community Word Sync work without optional AI models or CUDA.')
      );
      root.appendChild(loadingCard);

      const clearLoading = () => {
        if (loadingCard.parentNode === root) loadingCard.remove();
      };

      const savePatch = async (patch, rerender = true) => {
        await api.resonanceSetConfig(appId, patch);
        if (rerender) onRefresh();
      };

      if (activeSubTab === 'mixer') {
        const [diagInit, rawModelsList] = await Promise.all([
          safeCall(() => api.resonanceDiagnostics(activeTabId), 2500, null),
          safeCall(() => api.resonanceListModels(), 4000, [])
        ]);
        if (isStale()) return;
        clearLoading();
        const modelsList = Array.isArray(rawModelsList) ? rawModelsList : [];
      const wInit = diagInit?.worker || {};
      const activeStemsArr = Array.isArray(wInit.supportedStems) && wInit.supportedStems.length > 0
        ? wInit.supportedStems
        : null;
      const isTwoStemActive = Boolean(activeStemsArr && activeStemsArr.length === 2 && !activeStemsArr.includes('drums'));
      const scnetInstalled = Boolean(modelsList.find((m) => m.id === 'scnet-large-4stem' && m.installed));

      const masterCard = el('div', 'res-card');
      const head = el('div', 'res-card-head');
      head.appendChild(el('span', 'res-card-title', 'Resonance Neural Separation'));
      const initEffBe = wInit.effectiveBackend || wInit.backend || 'standby';
      const statusBadge = el('span', 'res-muted', cfg.enabled ? `${cfg.processingMode} · ${cfg.mixMode} · ${initEffBe}` : 'Off (Default)');
      head.appendChild(statusBadge);
      masterCard.appendChild(head);

      const masterToggle = UI.createRetuneSwitch({
        label: 'Enable Local Neural Stems Engine',
        checked: Boolean(cfg.enabled),
        description: 'Spawns isolated local Rust neural worker (CUDA GPU / DirectML / CPU) on demand; zero background processes when off.',
        onChange: (checked) => savePatch({ enabled: checked, mixMode: checked && cfg.mixMode === 'original' ? 'neural' : cfg.mixMode })
      });
      masterCard.appendChild(masterToggle.el);

      if (cfg.enabled && wInit.modelName) {
        const overrideTag = wInit.modelOverrideActive ? ' · Override' : '';
        const latTag = wInit.endToEndLatencyMs != null ? ` · E2E ${Math.round(wInit.endToEndLatencyMs)}ms` : '';
        const liveSummary = el(
          'div',
          'res-muted',
          `Model: ${wInit.modelName}${overrideTag} · ${wInit.activeInference ? `Active (${wInit.processedBlocks || 0} blk · RTF ${wInit.rtf ?? '-'}${latTag})` : 'Standby (start playback to process)'}`
        );
        masterCard.appendChild(liveSummary);
      }

      if (cfg.enabled && (appId === 'youtube' || appId === 'twitch') && ['balanced', 'high', 'studio'].includes(cfg.processingMode)) {
        const avWarn = el('div', 'res-card-head');
        const avText = el('span', 'res-muted', `⚠ Buffered mode (${Math.round(wInit.endToEndLatencyMs || 2000)} ms) can drift video lip-sync.`);
        avText.style.color = '#f0cf8e';
        const liveBtn = el('button', 'res-pill', 'Switch to Live (341 ms)');
        liveBtn.type = 'button';
        liveBtn.addEventListener('click', () => savePatch({ processingMode: 'live' }));
        avWarn.append(avText, liveBtn);
        masterCard.appendChild(avWarn);
      }

      if (cfg.enabled && wInit.fallbackReason) {
        const fbBar = el('div', 'res-card-head');
        const fbText = el('span', 'res-muted', `⚠ ${wInit.fallbackReason}`);
        fbText.style.color = '#f0cf8e';
        const openModelsBtn = el('button', 'res-pill', 'Open Models & Setup');
        openModelsBtn.type = 'button';
        openModelsBtn.addEventListener('click', () => {
          activeSubTab = 'models';
          onRefresh();
        });
        fbBar.append(fbText, openModelsBtn);
        masterCard.appendChild(fbBar);
      }

      const modeRow = el('div', 'res-pill-row');
      MODES.forEach(([id, lbl]) => {
        const b = el('button', `res-pill${cfg.processingMode === id ? ' is-active' : ''}`, lbl);
        b.type = 'button';
        b.addEventListener('click', () => savePatch({ processingMode: id }));
        modeRow.appendChild(b);
      });
      masterCard.appendChild(modeRow);

      const budgetRow = el('div', 'res-pill-row');
      budgetRow.appendChild(el('span', 'res-muted', 'GPU Budget:'));
      const curBudget = cfg.resourceBudget || 'balanced';
      [
        ['full', 'Full'],
        ['balanced', 'Balanced'],
        ['gaming', 'Gaming (Low Contention)']
      ].forEach(([id, lbl]) => {
        const b = el('button', `res-pill${curBudget === id ? ' is-active' : ''}`, lbl);
        b.type = 'button';
        b.title = id === 'gaming'
          ? 'Gaming keeps Live neural stems uninterrupted while throttling background lyric alignment & visual overhead.'
          : (id === 'full' ? 'Maximum lyric alignment responsiveness and background analysis speed.' : 'Balanced responsiveness and GPU headroom.');
        b.addEventListener('click', () => savePatch({ resourceBudget: id }));
        budgetRow.appendChild(b);
      });
      masterCard.appendChild(budgetRow);

      const mixRow = el('div', 'res-pill-row');
      MIX_MODES.forEach(([id, lbl]) => {
        const b = el('button', `res-pill${cfg.mixMode === id ? ' is-active' : ''}`, lbl);
        b.type = 'button';
        b.addEventListener('click', () => savePatch({ mixMode: id, abBypass: id === 'original' }));
        mixRow.appendChild(b);
      });
      const resetStems = {};
      STEM_META.forEach((s) => {
        resetStems[s.id] = { gain: 1, mute: false, solo: false, pan: 0, width: 1, eqLowDb: 0, eqMidDb: 0, eqHighDb: 0, distance: 0, azimuthDeg: 0, roomSend: 0 };
      });
      const origMixBtn = el('button', `res-pill${cfg.mixMode === 'original' ? ' is-active' : ''}`, 'Original Mix (Reset)');
      origMixBtn.type = 'button';
      origMixBtn.title = 'One-click return to unmodified original playback mix';
      origMixBtn.addEventListener('click', () => {
        savePatch({ mixMode: 'original', abBypass: true, stems: resetStems, outputGain: 1 });
      });
      const bypassBtn = el('button', `res-pill is-danger${cfg.abBypass ? ' is-active' : ''}`, cfg.abBypass ? 'Bypassed (A/B)' : 'Instant Bypass');
      bypassBtn.type = 'button';
      bypassBtn.addEventListener('click', async () => {
        await savePatch({ abBypass: !cfg.abBypass, mixMode: !cfg.abBypass ? 'original' : 'neural' });
      });
      const resetBtn = el('button', 'res-pill', 'Reset Stems');
      resetBtn.type = 'button';
      resetBtn.addEventListener('click', () => {
        savePatch({ stems: resetStems, outputGain: 1, abBypass: false });
      });
      mixRow.append(origMixBtn, bypassBtn, resetBtn);
      masterCard.appendChild(mixRow);
      root.appendChild(masterCard);

      // Stem Mixer Strips (capability-gated to active model's supported stems)
      const mixerCard = el('div', 'res-card');
      const mixHead = el('div', 'res-card-head');
      mixHead.appendChild(el('span', 'res-card-title', isTwoStemActive ? '2-Stem Mixer (Vocals / Instrumental)' : '4-Stem Interactive Mixer & Real-Time Meters'));
      if (isTwoStemActive && scnetInstalled) {
        const sw4 = el('button', 'res-pill', 'Switch to 4-Stem (SCNet)');
        sw4.type = 'button';
        sw4.addEventListener('click', () => savePatch({ processingMode: 'studio' }));
        mixHead.appendChild(sw4);
      }
      mixerCard.appendChild(mixHead);
      const grid = el('div', 'res-stems-grid');
      const meterFills = {};

      STEM_META.forEach((s) => {
        const ch = cfg.stems?.[s.id] || {};
        const stemUnsupported = isTwoStemActive && (s.id === 'drums' || s.id === 'bass');
        const displayLabel = isTwoStemActive && s.id === 'other' ? 'Instrumental' : s.label;
        const strip = el('div', 'res-stem-strip');
        if (stemUnsupported) strip.style.opacity = '0.45';
        const sh = el('div', 'res-card-head');
        const title = el('strong', '', displayLabel);
        title.style.color = s.color;
        if (stemUnsupported) {
          sh.append(title, el('span', 'res-cap-badge', '4-Stem Only'));
          strip.appendChild(sh);
          strip.appendChild(el('span', 'res-muted', 'Active 2-stem model groups Drums & Bass inside Instrumental.'));
          grid.appendChild(strip);
          return;
        }
        const msRow = el('div', 'res-pill-row');
        const muteB = el('button', `res-pill${ch.mute ? ' is-active is-danger' : ''}`, 'M');
        muteB.type = 'button';
        muteB.title = `Mute ${displayLabel}`;
        muteB.addEventListener('click', () => savePatch({ stems: { ...cfg.stems, [s.id]: { ...ch, mute: !ch.mute } } }));
        const soloB = el('button', `res-pill${ch.solo ? ' is-active' : ''}`, 'S');
        soloB.type = 'button';
        soloB.title = `Solo ${displayLabel}`;
        soloB.addEventListener('click', () => savePatch({ stems: { ...cfg.stems, [s.id]: { ...ch, solo: !ch.solo } } }));
        msRow.append(muteB, soloB);
        sh.append(title, msRow);
        strip.appendChild(sh);

        const meter = el('div', 'res-meter-bar');
        const fill = el('div', 'res-meter-fill');
        meter.appendChild(fill);
        meterFills[s.id] = fill;
        strip.appendChild(meter);

        strip.appendChild(sliderRow('Level', 0, 1.5, 0.05, Number(ch.gain ?? 1), (v) => `${Math.round(v * 100)}%`, (v) => (
          savePatch({ stems: { ...cfg.stems, [s.id]: { ...ch, gain: v } } }, false)
        )));
        strip.appendChild(sliderRow('Pan', -1, 1, 0.05, Number(ch.pan ?? 0), (v) => (v === 0 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`), (v) => (
          savePatch({ stems: { ...cfg.stems, [s.id]: { ...ch, pan: v } } }, false)
        )));
        strip.appendChild(sliderRow('Width', 0, 2, 0.05, Number(ch.width ?? 1), (v) => `${Math.round(v * 100)}%`, (v) => (
          savePatch({ stems: { ...cfg.stems, [s.id]: { ...ch, width: v } } }, false)
        )));
        grid.appendChild(strip);
      });
      mixerCard.appendChild(grid);
      root.appendChild(mixerCard);

      // Poll live stem meters cleanly while Mixer tab is open and Neural active
      if (cfg.enabled) {
        const updateMeters = async () => {
          if (isStale() || activeSubTab !== 'mixer') {
            clearPolling();
            return;
          }
          if (document.hidden) return;
          const diag = await api.resonanceDiagnostics(activeTabId).catch(() => null);
          const w = diag?.worker || {};
          const effBe = w.effectiveBackend || w.backend || 'standby';
          statusBadge.textContent = w.activeInference
            ? `${cfg.processingMode} · ${effBe} · RTF ${w.rtf ?? '-'}`
            : `${cfg.processingMode} · ${cfg.mixMode} · ${effBe}`;
          const meters = w.stemMeters || [];
          meters.forEach((m) => {
            if (meterFills[m.name]) {
              meterFills[m.name].style.width = `${pctFromDb(m.rmsDb)}%`;
            }
          });
        };
        updateMeters();
        activePollTimer = setInterval(updateMeters, cfg.resourceBudget === 'gaming' ? 400 : 250);
      }
    } else if (activeSubTab === 'spatial') {
      const spDiag = await api.resonanceDiagnostics(activeTabId).catch(() => null);
      if (isStale()) return;
      const spTel = spDiag?.worker?.spatialTelemetry || null;
      const spCfg = cfg.spatialMixer || {};
      const activeSpMode = spCfg.mode || (spCfg.enabled ? 'binaural-hrtf' : 'off');

      const engCard = el('div', 'res-card');
      const engHead = el('div', 'res-card-head');
      engHead.appendChild(el('span', 'res-card-title', 'Neural Spatial Reconstruction'));
      const spBadgeText = spTel
        ? `${spTel.mode} · corr ${spTel.stereoCorr ?? '-'} · mono ${spTel.monoLossDb ?? '-'} dB${spTel.safetyClamped ? ' · guarded' : ''}`
        : `${activeSpMode}${activeSpMode === 'neural-spatial' ? ' · ready' : ''}`;
      const spBadge = el('span', 'res-muted', spBadgeText);
      spBadge.dataset.testid = 'spatial-telemetry-badge';
      engHead.appendChild(spBadge);
      engCard.appendChild(engHead);
      engCard.appendChild(el('span', 'res-muted', 'Neural Spatial runs retune-spatial-scene-v1.onnx (8.6 KB MIT MLP, tract-cpu) on shared separated stems to predict placement, width, depth, room, and bass-anchor targets. Rendering uses classical Woodworth ITD/ILD head-shadow + 4-ch Hadamard FDN with mono-safety clamping.'));

      const SPATIAL_ENGINE_MODES = [
        ['off', 'Off'],
        ['classical', 'Classical DSP'],
        ['binaural-hrtf', 'Binaural HRTF'],
        ['neural-spatial', 'Neural Spatial']
      ];
      const modeRow = el('div', 'res-pill-row');
      SPATIAL_ENGINE_MODES.forEach(([id, lbl]) => {
        const b = el('button', `res-pill${activeSpMode === id ? ' is-active' : ''}`, lbl);
        b.type = 'button';
        b.dataset.spatialMode = id;
        b.addEventListener('click', () => savePatch({
          spatialMixer: {
            ...spCfg,
            mode: id,
            enabled: id !== 'off'
          }
        }));
        modeRow.appendChild(b);
      });
      engCard.appendChild(modeRow);

      engCard.appendChild(sliderRow('Width', 0, 2, 0.05, Number(spCfg.width ?? 1.0), (v) => `${Math.round(v * 100)}%`, (v) => (
        savePatch({ spatialMixer: { ...spCfg, width: v, mode: activeSpMode === 'off' ? 'binaural-hrtf' : activeSpMode, enabled: true } }, false)
      )));
      engCard.appendChild(sliderRow('Focus', 0, 1, 0.05, Number(spCfg.centerFocus ?? 0.5), (v) => `${Math.round(v * 100)}%`, (v) => (
        savePatch({ spatialMixer: { ...spCfg, centerFocus: v, mode: activeSpMode === 'off' ? 'binaural-hrtf' : activeSpMode, enabled: true } }, false)
      )));
      engCard.appendChild(sliderRow('Depth', 0, 1, 0.05, Number(spCfg.depth ?? 0.35), (v) => `${Math.round(v * 100)}%`, (v) => (
        savePatch({ spatialMixer: { ...spCfg, depth: v, mode: activeSpMode === 'off' ? 'binaural-hrtf' : activeSpMode, enabled: true } }, false)
      )));
      engCard.appendChild(sliderRow('Room', 0, 1, 0.05, Number(spCfg.roomCharacter ?? spCfg.roomSize ?? 0.25), (v) => `${Math.round(v * 100)}%`, (v) => (
        savePatch({ spatialMixer: { ...spCfg, roomCharacter: v, roomSize: v, mode: activeSpMode === 'off' ? 'binaural-hrtf' : activeSpMode, enabled: true } }, false)
      )));
      root.appendChild(engCard);

      const card = el('div', 'res-card');
      card.appendChild(el('span', 'res-card-title', '2D Spatial Stem Positioning Stage'));
      card.appendChild(el('span', 'res-muted', 'Drag Vocals, Drums, Bass, or Other nodes directly around the listener head. Zero continuous RAF when idle.'));

      const presetRow = el('div', 'res-pill-row');
      SPATIAL_PRESETS.forEach(([id, lbl]) => {
        const b = el('button', `res-pill${cfg.spatialMixer?.presetId === id ? ' is-active' : ''}`, lbl);
        b.type = 'button';
        b.addEventListener('click', async () => {
          await api.resonanceApplySpatialPreset(appId, id);
          onRefresh();
        });
        presetRow.appendChild(b);
      });
      card.appendChild(presetRow);

      const cvs = el('canvas', 'res-spatial-canvas');
      cvs.width = 330;
      cvs.height = 210;
      card.appendChild(cvs);

      const localStems = JSON.parse(JSON.stringify(cfg.stems || {}));
      const computeNodeCoords = () => {
        const w = cvs.width;
        const h = cvs.height;
        const cx = w / 2;
        const cy = h * 0.62;
        const maxR = 86;
        const pts = STEM_META.map((s, idx) => {
          const st = localStems[s.id] || {};
          const azDeg = Number(st.azimuthDeg) || 0;
          const distVal = Number(st.distance) || 0;
          const az = (azDeg * Math.PI) / 180;
          const r = 24 + distVal * (maxR - 24);
          return {
            s,
            idx,
            nx: cx + Math.sin(az) * r,
            ny: cy - Math.cos(az) * r
          };
        });
        // De-overlap nodes sitting at identical (azimuth, distance) so labels are always readable
        for (let i = 0; i < pts.length; i += 1) {
          for (let j = i + 1; j < pts.length; j += 1) {
            if (Math.hypot(pts[i].nx - pts[j].nx, pts[i].ny - pts[j].ny) < 20) {
              const angle = ((j - i) * Math.PI) / 2.2;
              pts[j].nx += Math.cos(angle) * 28;
              pts[j].ny += Math.sin(angle) * 18;
            }
          }
        }
        return { w, h, cx, cy, maxR, pts };
      };
      const drawSpatial = () => {
        const ctx = cvs.getContext('2d');
        if (!ctx) return;
        const { w, h, cx, cy, maxR, pts } = computeNodeCoords();
        ctx.clearRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        [0.45, 0.75, 1.0].forEach((f) => {
          ctx.beginPath();
          ctx.arc(cx, cy, maxR * f, 0, Math.PI * 2);
          ctx.stroke();
        });
        ctx.fillStyle = '#e5e7eb';
        ctx.beginPath();
        ctx.arc(cx, cy, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '10px system-ui, sans-serif';
        ctx.fillStyle = '#9ca3af';
        ctx.fillText('Listener', cx - 19, cy + 20);

        pts.forEach(({ s, nx, ny }) => {
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(nx, ny, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.fillText(s.label.split(' ')[0], nx - 15, ny - 13);
        });
      };
      drawSpatial();

      let draggingId = null;
      cvs.addEventListener('pointerdown', (e) => {
        const rect = cvs.getBoundingClientRect();
        const px = ((e.clientX - rect.left) / rect.width) * cvs.width;
        const py = ((e.clientY - rect.top) / rect.height) * cvs.height;
        draggingId = null;
        computeNodeCoords().pts.forEach(({ s, nx, ny }) => {
          if (Math.hypot(px - nx, py - ny) <= 18) draggingId = s.id;
        });
        if (draggingId) cvs.setPointerCapture?.(e.pointerId);
      });
      cvs.addEventListener('pointermove', (e) => {
        if (!draggingId) return;
        const rect = cvs.getBoundingClientRect();
        const px = ((e.clientX - rect.left) / rect.width) * cvs.width;
        const py = ((e.clientY - rect.top) / rect.height) * cvs.height;
        const cx = cvs.width / 2;
        const cy = cvs.height * 0.62;
        const maxR = 86;
        const dx = px - cx;
        const dy = cy - py;
        const az = Math.max(-90, Math.min(90, Math.round((Math.atan2(dx, Math.max(8, dy)) * 180) / Math.PI)));
        const dist = Math.max(0, Math.min(1, Math.round(((Math.hypot(dx, dy) - 24) / (maxR - 24)) * 100) / 100));
        localStems[draggingId] = {
          ...(localStems[draggingId] || {}),
          azimuthDeg: az,
          distance: dist,
          pan: Math.max(-1, Math.min(1, Math.round((az / 90) * 100) / 100))
        };
        drawSpatial();
      });
      cvs.addEventListener('pointerup', () => {
        if (!draggingId) return;
        draggingId = null;
        savePatch({ stems: localStems, spatialMixer: { ...cfg.spatialMixer, enabled: true, presetId: 'custom' } });
      });

      // Accessible keyboard sliders per stem azimuth
      STEM_META.forEach((s) => {
        const ch = cfg.stems?.[s.id] || {};
        card.appendChild(sliderRow(`${s.label.split(' ')[0]} Az`, -90, 90, 5, Number(ch.azimuthDeg ?? 0), (v) => `${v}°`, (v) => (
          savePatch({ stems: { ...cfg.stems, [s.id]: { ...ch, azimuthDeg: v, pan: Math.round((v / 90) * 100) / 100 } } }, false)
        )));
      });
      root.appendChild(card);
    } else if (activeSubTab === 'vocals') {
      const [voices, maps, rules] = await Promise.all([
        api.resonanceListVoices().catch(() => []),
        api.resonanceListMaps().catch(() => []),
        api.resonanceListRules().catch(() => [])
      ]);
      if (isStale()) return;

      // Overlap Policy Card
      const polCard = el('div', 'res-card');
      polCard.appendChild(el('span', 'res-card-title', 'Target Vocal Policy & Lyric Accents'));
      const polRow = el('div', 'res-pill-row');
      OVERLAP_POLICIES.forEach(([id, lbl]) => {
        const b = el('button', `res-pill${cfg.overlapPolicy === id ? ' is-active' : ''}`, lbl);
        b.type = 'button';
        b.addEventListener('click', () => savePatch({ overlapPolicy: id }));
        polRow.appendChild(b);
      });
      polCard.appendChild(polRow);
      root.appendChild(polCard);

      // Voice Enrollment Card
      const vCard = el('div', 'res-card');
      vCard.appendChild(el('span', 'res-card-title', 'Local Voice Identity Enrollment'));
      vCard.appendChild(el('span', 'res-muted', '100% local speaker recognition prototypes in userData. Never uploaded, published, or used for voice cloning.'));
      const vCreateRow = el('div', 'res-pill-row');
      const vNameInp = el('input', 'res-inp');
      vNameInp.placeholder = 'Voice profile name...';
      vNameInp.style.flex = '1';
      const vCreateBtn = el('button', 'res-pill', 'Create');
      vCreateBtn.type = 'button';
      vCreateBtn.addEventListener('click', async () => {
        if (!vNameInp.value.trim()) return;
        await api.resonanceCreateVoice(vNameInp.value.trim());
        onRefresh();
      });
      const vEvalBtn = el('button', 'res-pill', 'Analyze WAV');
      vEvalBtn.type = 'button';
      vEvalBtn.addEventListener('click', async () => {
        const res = await api.resonanceEvaluateVoiceDialog(0.45);
        if (res && !res.canceled) {
          selectedVoiceEvalResult = res.result || null;
          onRefresh();
        }
      });
      vCreateRow.append(vNameInp, vCreateBtn, vEvalBtn);
      vCard.appendChild(vCreateRow);

      voices.forEach((v) => {
        const vr = el('div', 'res-stem-strip');
        vr.appendChild(el('div', 'res-card-title', `${v.displayName} (${v.referenceCount} refs)`));
        const br = el('div', 'res-pill-row');
        const addClip = el('button', 'res-pill', '+ Enroll WAV');
        addClip.type = 'button';
        addClip.addEventListener('click', async () => {
          const res = await api.resonanceEnrollVoiceDialog(v.id);
          if (res?.ok) UI.showToast('Enrolled local WAV reference', 'info');
          onRefresh();
        });
        const delVoice = el('button', 'res-pill is-danger', 'Delete');
        delVoice.type = 'button';
        delVoice.addEventListener('click', async () => {
          await api.resonanceDeleteVoice(v.id);
          onRefresh();
        });
        br.append(addClip, delVoice);
        vr.appendChild(br);
        vCard.appendChild(vr);
      });
      if (selectedVoiceEvalResult) {
        const resBox = el('div', 'res-muted', `Best match: ${selectedVoiceEvalResult.matchedDisplayName} (cosine ${(selectedVoiceEvalResult.confidence || 0).toFixed(3)})`);
        vCard.appendChild(resBox);
      }
      root.appendChild(vCard);

      // Interactive Multi-Artist Overlapping Vocal Timeline Card + Expand Workspace
      const mCard = el('div', 'res-card');
      const mh = el('div', 'res-card-head');
      mh.appendChild(el('span', 'res-card-title', 'Lyrics & Vocal Timeline Maps'));
      const mhActions = el('div', 'res-pill-row');
      const expandTimelineBtn = el('button', 'res-pill is-active', 'Expand Workspace');
      expandTimelineBtn.type = 'button';
      expandTimelineBtn.addEventListener('click', () => {
        const modal = document.getElementById('lyrics-timeline-studio-modal');
        if (window.RetuneLyricsTimelineStudio && modal) {
          window.RetuneLyricsTimelineStudio.open({
            modalEl: modal,
            api,
            initialMap: maps[0] || null,
            UI,
            onSaved: () => onRefresh(),
            onClose: () => window.dispatchEvent(new CustomEvent('retune:sync-layout'))
          });
          window.dispatchEvent(new CustomEvent('retune:sync-layout'));
        }
      });
      const impMapBtn = el('button', 'res-pill', 'Import Map');
      impMapBtn.type = 'button';
      impMapBtn.addEventListener('click', async () => {
        const res = await api.resonanceImportMapDialog();
        if (res?.ok) UI.showToast('Audio Map imported', 'info');
        onRefresh();
      });
      mhActions.append(expandTimelineBtn, impMapBtn);
      mh.appendChild(mhActions);
      mCard.appendChild(mh);

      const draftMapBtn = el('button', 'res-pill', 'Analyze Local WAV into Editable Audio Map Draft');
      draftMapBtn.type = 'button';
      draftMapBtn.addEventListener('click', async () => {
        const res = await api.resonanceProposeMapDialog({ title: app?.name || 'Track', durationMs: 180000 });
        if (res?.ok && res.proposedMap) {
          await api.resonanceSaveMap(res.proposedMap);
          onRefresh();
        }
      });
      mCard.appendChild(draftMapBtn);

      if (maps.length === 0) {
        mCard.appendChild(el('span', 'res-muted', 'No Audio Maps saved yet. Import a community retune.audiomap.v1 JSON or analyze a local WAV draft.'));
      } else {
        maps.slice(0, 4).forEach((m) => {
          const anns = Array.isArray(m.annotations) ? m.annotations : [];
          const box = el('div', 'res-timeline-box');
          const top = el('div', 'res-card-head');
          top.appendChild(el('strong', '', `${m.title || m.recording?.title || m.id} (${anns.length} segs)`));
          const expB = el('button', 'res-pill', 'Export');
          expB.type = 'button';
          expB.addEventListener('click', () => api.resonanceExportMapDialog(m.id));
          top.appendChild(expB);
          box.appendChild(top);
          const dur = Math.max(10000, Number(m.recording?.durationMs) || 180000);
          (m.participants || []).slice(0, 4).forEach((p) => {
            const lane = el('div', 'res-timeline-lane');
            const pLabel = p.displayName || p.label || p.id;
            anns.filter((s) => s.participantId === p.id).forEach((s) => {
              const segEl = el('div', 'res-timeline-seg', pLabel);
              const leftPct = Math.max(0, Math.min(98, (s.startMs / dur) * 100));
              const wPct = Math.max(2, Math.min(100 - leftPct, ((s.endMs - s.startMs) / dur) * 100));
              segEl.style.left = `${leftPct}%`;
              segEl.style.width = `${wPct}%`;
              segEl.style.background = p.color || '#d8b66a';
              lane.appendChild(segEl);
            });
            box.appendChild(lane);
          });
          mCard.appendChild(box);
        });
      }
      root.appendChild(mCard);

      // Audio Rules Card (Display-name participant selector instead of raw IDs)
      const rCard = el('div', 'res-card');
      rCard.appendChild(el('span', 'res-card-title', `Audio Rules (${rules.length})`));
      const partCandidates = [];
      const seenPart = new Set();
      maps.forEach((m) => (m.participants || []).forEach((p) => {
        if (!seenPart.has(p.id)) {
          seenPart.add(p.id);
          partCandidates.push({ id: p.id, name: p.displayName || p.id });
        }
      }));
      voices.forEach((v) => {
        if (!seenPart.has(v.id)) {
          seenPart.add(v.id);
          partCandidates.push({ id: v.id, name: `${v.displayName} (Enrolled)` });
        }
      });
      const addRuleRow = el('div', 'res-pill-row');
      const rPartSel = el('select', 'res-select');
      rPartSel.style.flex = '1';
      if (partCandidates.length === 0) {
        const opt = el('option', '', 'No participant profiles yet');
        opt.value = '';
        rPartSel.appendChild(opt);
      } else {
        partCandidates.forEach((p) => {
          const opt = el('option', '', p.name);
          opt.value = p.id;
          rPartSel.appendChild(opt);
        });
      }
      const rAddBtn = el('button', 'res-pill', 'Add Attenuate Rule (-9 dB)');
      rAddBtn.type = 'button';
      rAddBtn.disabled = partCandidates.length === 0;
      rAddBtn.addEventListener('click', async () => {
        const pid = rPartSel.value;
        if (!pid) return;
        const pname = partCandidates.find((x) => x.id === pid)?.name || pid;
        await api.resonanceUpsertRule({
          name: `Attenuate ${pname}`,
          scope: 'recording',
          action: 'attenuate-participant',
          participantId: pid,
          targetGain: 0.35
        });
        onRefresh();
      });
      addRuleRow.append(rPartSel, rAddBtn);
      rCard.appendChild(addRuleRow);
      rules.forEach((r) => {
        const pname = partCandidates.find((x) => x.id === r.participantId)?.name || r.participantId || r.matchValue || '*';
        const rr = el('div', 'res-card-head');
        rr.appendChild(el('span', 'res-muted', `[${r.scope}] ${pname} -> ${r.action} (${Math.round((r.targetGain ?? 1) * 100)}%)`));
        const rb = el('button', 'res-pill is-danger', 'Delete');
        rb.type = 'button';
        rb.addEventListener('click', async () => {
          await api.resonanceDeleteRule(r.id);
          onRefresh();
        });
        rr.appendChild(rb);
        rCard.appendChild(rr);
      });
      root.appendChild(rCard);
    } else if (activeSubTab === 'models') {
      const [rawModels, setupRec, diag, cacheInfo] = await Promise.all([
        safeCall(() => api.resonanceListModels(), 4000, []),
        api.resonanceGuidedSetup ? safeCall(() => api.resonanceGuidedSetup(), 5000, null) : Promise.resolve(null),
        safeCall(() => api.resonanceDiagnostics(activeTabId), 2500, null),
        api.resonanceModelCacheInfo ? safeCall(() => api.resonanceModelCacheInfo(), 3000, null) : Promise.resolve(null)
      ]);
      if (isStale()) return;
      const models = Array.isArray(rawModels) ? rawModels : [];
      const hw = setupRec ? {
        ok: Boolean(setupRec.hardwareReady),
        defaultBackend: setupRec.defaultBackend || 'cpu',
        cpuThreads: setupRec.cpuThreads || '?',
        gpus: setupRec.gpuDevice ? [{ name: setupRec.gpuDevice }] : []
      } : await safeCall(() => api.resonanceDetectHardware(), 5000, null);
      if (isStale()) return;
      clearLoading();

      if (setupRec) {
        const gCard = el('div', 'res-card');
        const gHead = el('div', 'res-card-head');
        const hwBadge = setupRec.hasCuda
          ? 'CUDA Ready'
          : setupRec.cudaRuntimeMissing
            ? 'CUDA Runtime Needed'
            : setupRec.hasDml
              ? 'DirectML Ready'
              : 'CPU Fallback';
        gHead.append(
          el('span', 'res-card-title', 'Guided Neural Setup & Hardware Profile'),
          el('span', 'res-cap-badge', hwBadge)
        );
        gCard.appendChild(gHead);
        gCard.appendChild(
          el(
            'span',
            'res-muted',
            `${setupRec.headline || 'Hardware detected'} · Recommended Mode: ${String(setupRec.recommendedMode || 'live').toUpperCase()} · Models installed: ${setupRec.installedRecommendedCount || 0}/${(setupRec.recommendedModelIds || []).length} · Word Aligner: ${setupRec.alignerInstalled ? 'Installed' : 'Not Installed'}. Retune stays 100% functional without neural models.`
          )
        );
        const gRow = el('div', 'res-pill-row');
        const applyRecB = el('button', 'res-pill is-active', `Use ${String(setupRec.recommendedMode || 'live').toUpperCase()} Mode`);
        applyRecB.type = 'button';
        applyRecB.addEventListener('click', () => savePatch({ processingMode: setupRec.recommendedMode || 'live', enabled: true }));
        gRow.appendChild(applyRecB);
        if (setupRec.cudaRuntimeMissing && api.resonanceLinkCudaRuntimeDialog) {
          const linkCudaB = el('button', 'res-pill is-active', 'Link Local CUDA Runtime...');
          linkCudaB.type = 'button';
          linkCudaB.addEventListener('click', async () => {
            const res = await api.resonanceLinkCudaRuntimeDialog();
            if (res && !res.canceled) {
              UI.showToast(res.ok ? `Linked CUDA runtime (${res.filesCount} DLLs)` : (res.error || 'CUDA link failed'), res.ok ? 'info' : 'warn');
              onRefresh();
            }
          });
          gRow.appendChild(linkCudaB);
        }
        if (!setupRec.hasDml && api.resonanceLinkDirectMlRuntimeDialog) {
          const linkDmlB = el('button', 'res-pill', 'Link DirectML Runtime...');
          linkDmlB.type = 'button';
          linkDmlB.addEventListener('click', async () => {
            const res = await api.resonanceLinkDirectMlRuntimeDialog();
            if (res && !res.canceled) {
              UI.showToast(res.ok ? `Linked DirectML runtime (${res.filesCount} DLLs)` : (res.error || 'DirectML link failed'), res.ok ? 'info' : 'warn');
              onRefresh();
            }
          });
          gRow.appendChild(linkDmlB);
        }
        if (api.resonanceImportModelsFolderDialog) {
          const impFolderB = el('button', 'res-pill', 'Import Models Folder...');
          impFolderB.type = 'button';
          impFolderB.addEventListener('click', async () => {
            const res = await api.resonanceImportModelsFolderDialog();
            if (res && !res.canceled) {
              UI.showToast(res.ok ? `Imported ${res.imported?.length || 0} model(s)` : (res.error || 'Import failed'), res.ok ? 'info' : 'warn');
              onRefresh();
            }
          });
          gRow.appendChild(impFolderB);
        }
        if (cacheInfo?.models) {
          const mbPart = ((cacheInfo.models.incompleteDownloadBytes || 0) / 1048576).toFixed(1);
          const mbCache = (((cacheInfo.sharedAnalysis?.totalBytes) || 0) / 1048576).toFixed(1);
          const clrB = el('button', 'res-pill', `Clear Cache (${mbCache} MB + ${mbPart} MB partial)`);
          clrB.type = 'button';
          clrB.addEventListener('click', async () => {
            await api.resonanceClearModelCache?.();
            UI.showToast('Cleared partial downloads & analysis cache', 'info');
            onRefresh();
          });
          gRow.appendChild(clrB);
        }
        gCard.appendChild(gRow);
        gCard.appendChild(
          el(
            'span',
            'res-muted',
            'Backends: CPU works out of the box (starter MIT models). Optional NVIDIA CUDA / Windows DirectML DLLs are user-supplied and never bundled by Retune. Community Word Sync (LRCLIB Lyricsfile, Enhanced LRC, TTML) works with zero AI models.'
          )
        );
        root.appendChild(gCard);
      }

      const dCard = el('div', 'res-card');
      dCard.appendChild(el('span', 'res-card-title', 'Hardware & Real-Time Signal Diagnostics'));
      const kv = el('div', 'res-kv-grid');
      const renderDiagKv = (liveDiag) => {
        const wDiag = liveDiag?.worker || {};
        const cDiag = liveDiag?.client || {};
        const cClock = cDiag.clock || {};
        const reqBe = wDiag.requestedBackend || 'auto';
        const effBe = wDiag.effectiveBackend || wDiag.backend || hw?.defaultBackend || 'cpu';
        const sp = cDiag.signalPath || {};
        const activeLabel = wDiag.activeInference
          ? `Active · ${wDiag.processedBlocks || 0} blk (${wDiag.lastSignalRmsDb ?? -120} dB)`
          : wDiag.workerState === 'recovering'
            ? `Recovering (restart #${(wDiag.workerRestarts || 0) + 1})`
            : wDiag.workerState === 'degraded-bypass'
              ? 'Bypassed (Original Mix)'
              : wDiag.workerState === 'active'
                ? (sp.stage === 'forwarding-bypassed'
                    ? `Bypassed (${sp.lastIpcReason || 'stale/init'})`
                    : sp.stage === 'receiving-silence'
                      ? 'Receiving silence'
                      : (cDiag.attached ? 'Waiting for audio' : 'Idle (no audio tap)'))
                : 'Inactive';
        const tapLabel = cDiag.drmBlocked
          ? 'DRM Blocked'
          : cDiag.workletError
            ? `Failed (${cDiag.workletError.slice(0, 28)})`
            : cDiag.workletReady
              ? (sp.realWetActive
                  ? `Processing · wet ${Math.round((cClock.wetMix || 0) * 100)}% (${sp.lastBlockRmsDb ?? -120} dB)`
                  : sp.stage === 'receiving-silence'
                    ? `Silence (${sp.lastBlockRmsDb ?? -120} dB)`
                    : sp.stage === 'forwarding-bypassed'
                      ? `Bypassed (${sp.lastIpcReason || 'no processed PCM'})`
                      : `Initialized (${sp.lastBlockRmsDb ?? -120} dB)`)
              : (cDiag.attached ? 'Attached (No Worklet)' : 'Unbound');
        const pcmFlow = `${sp.workletPcmBlocks || 0} / ${sp.ipcForwardedBlocks || 0} / ${wDiag.processedBlocks || 0}`;
        const epochFlow = `${sp.clientEpoch ?? '-'} / ${wDiag.streamEpoch ?? '-'}${(wDiag.staleDrops || 0) > 0 ? ` (stale ${wDiag.staleDrops})` : ''}`;
        const sylTap = sp.adShowing
          ? 'Paused (ad)'
          : (sp.syllableDurationMs || 0) > 0
            ? `${(sp.syllableDurationMs / 1000).toFixed(1)}s (${sp.syllableLastRmsDb ?? -120} dB)`
            : 'Idle';
        const rows = [
          ['Worker State', wDiag.workerState || 'disabled'],
          ['Active Model', wDiag.modelName || wDiag.modelId || 'None loaded'],
          ['Backend (Req/Eff)', `${reqBe} -> ${effBe}`],
          ['Inference', activeLabel],
          ['PCM (Wk/Fwd/Proc)', pcmFlow],
          ['Epoch (Cli/Srv)', epochFlow],
          ['SYLLABLE Tap', sylTap],
          ['CPU / GPU', hw ? `${hw.cpuThreads}T · ${hw.gpus?.[0]?.name || 'No NVIDIA GPU'}` : 'Unknown'],
          ['Avg / p95 Inf', wDiag.avgInferenceMs != null ? `${wDiag.avgInferenceMs}ms / ${wDiag.p95InferenceMs}ms` : 'Inactive'],
          ['RTF / Algo / E2E', wDiag.rtf != null ? `${wDiag.rtf} · ${wDiag.algorithmicLatencyMs}ms / ${Math.round(wDiag.endToEndLatencyMs || wDiag.algorithmicLatencyMs || 0)}ms` : 'Inactive'],
          ['IPC Transport', wDiag.binaryTransport ? (wDiag.unifiedWorker ? 'Unified RTNP v1 (Single Worker)' : 'Binary RTNP v1 (Reader Thread)') : 'JSON Line Fallback'],
          ['Resource Policy', wDiag.effectivePolicy ? `${wDiag.effectivePolicy.budget} · ${wDiag.effectivePolicy.alignerBackend} align · ${wDiag.effectivePolicy.visualFpsCap} fps${wDiag.effectivePolicy.cudaMemLimitMb ? ` · ${wDiag.effectivePolicy.cudaMemLimitMb}MB cap` : ' · uncapped'}${wDiag.deferredAnalysisCount ? ` · def ${wDiag.deferredAnalysisCount}` : ''}` : (wDiag.resourceBudget || 'balanced')],
          ['Client Audio Tap', tapLabel],
          ['Worklet Underrun', `${cClock.workletUnderruns || 0} (miss ${cClock.missingSamples || 0} · disc ${cClock.discontinuities || 0})`],
          ['BP Drops / Resync', `${wDiag.backpressureDrops || 0} / ${wDiag.gapResyncs || 0}`],
          ['Shared Clock', cClock.providerMediaTimeMs ? `Src ${cClock.providerMediaTimeMs}ms -> Out ${cClock.outputPresentationTimeMs}ms` : 'Idle'],
          ['DRM Protection', cDiag.drmBlocked ? 'Blocked (Protected EME)' : 'Clear']
        ];
        if ((wDiag.writeErrors || 0) > 0 || (wDiag.backpressureDrops || 0) > 0 || wDiag.lastExitCode != null) {
          rows.push([
            'Worker Health',
            `restarts ${wDiag.workerRestarts || 0} · writeErr ${wDiag.writeErrors || 0} · bpDrop ${wDiag.backpressureDrops || 0}${wDiag.lastExitCode != null ? ` · exit ${wDiag.lastExitCode}` : ''}`
          ]);
        }
        if (wDiag.fallbackReason) {
          rows.push(['Fallback Reason', wDiag.fallbackReason]);
        }
        kv.innerHTML = '';
        rows.forEach(([k, v]) => {
          const item = el('div', 'res-kv');
          item.append(el('span', 'res-kv-k', k), el('span', 'res-kv-v', String(v)));
          kv.appendChild(item);
        });
      };
      renderDiagKv(diag);
      dCard.appendChild(kv);

      const reqBeNow = String(diag?.worker?.requestedBackend || 'auto').replace(/^onnxruntime-/, '');
      const beRow = el('div', 'res-pill-row');
      [['auto', 'Auto GPU'], ['cuda', 'CUDA RTX'], ['directml', 'DirectML'], ['cpu', 'CPU']].forEach(([bId, bLbl]) => {
        const bb = el('button', `res-pill${reqBeNow === bId ? ' is-active' : ''}`, bLbl);
        bb.type = 'button';
        bb.addEventListener('click', async () => {
          await api.resonanceSetBackend(appId, bId);
          UI.showToast(`Neural backend preference: ${bLbl}`, 'info');
          onRefresh();
        });
        beRow.appendChild(bb);
      });
      dCard.appendChild(beRow);
      if (diag?.worker?.workerState === 'degraded-bypass') {
        const recB = el('button', 'res-pill', 'Reset Circuit Breaker & Retry Worker');
        recB.type = 'button';
        recB.addEventListener('click', async () => {
          await api.resonanceRecover();
          onRefresh();
        });
        dCard.appendChild(recB);
      }
      root.appendChild(dCard);

      // Keep Models & Diag live-updated cleanly while open
      activePollTimer = setInterval(async () => {
        if (isStale() || activeSubTab !== 'models') {
          clearPolling();
          return;
        }
        if (document.hidden) return;
        const liveDiag = await api.resonanceDiagnostics(activeTabId).catch(() => null);
        if (liveDiag) renderDiagKv(liveDiag);
      }, 900);

      const mCard = el('div', 'res-card');
      const mh = el('div', 'res-card-head');
      mh.appendChild(el('span', 'res-card-title', 'Verified ONNX Audio Models'));
      const impB = el('button', 'res-pill', 'Import Local .onnx');
      impB.type = 'button';
      impB.addEventListener('click', async () => {
        const res = await api.resonanceImportModelDialog();
        if (res && !res.canceled) {
          UI.showToast(res.ok ? `Imported ${res.model.name}` : res.error || 'Rejected ONNX model', res.ok ? 'info' : 'warn');
          onRefresh();
        }
      });
      mh.appendChild(impB);
      mCard.appendChild(mh);

      models.forEach((m) => {
        const row = el('div', 'res-stem-strip');
        const capLabel = m.role === 'lyric-aligner'
          ? 'CTC Aligner'
          : m.role === 'vocal-embed'
          ? 'Speaker ID'
          : (m.stems?.length === 2 ? '2-Stem Vocal/Inst' : m.stems?.length === 4 ? '4-Stem' : m.role);
        const topHead = el('div', 'res-card-head');
        topHead.append(el('strong', '', `${m.name} v${m.version}`), el('span', 'res-cap-badge', capLabel));
        row.appendChild(topHead);
        const epList = Array.isArray(m.backendCompatibility) ? m.backendCompatibility.map((b) => b.replace('onnxruntime-', '')).join('/') : 'cpu';
        const mbSize = m.sizeBytes ? `${(m.sizeBytes / 1048576).toFixed(1)} MB` : 'Unknown size';
        const metaParts = [
          m.purpose || null,
          `Size: ${mbSize}`,
          m.expectedVramMb ? `VRAM ~${m.expectedVramMb} MB` : null,
          `EP: ${epList}`,
          m.realTimeSuitable === false ? 'Buffered/Offline' : 'Real-Time',
          m.experimental ? 'Experimental' : null
        ].filter(Boolean);
        row.appendChild(el('span', 'res-muted', metaParts.join(' · ')));
        row.appendChild(el('span', 'res-muted', `Code: ${m.codeLicense} · Weights: ${m.weightLicense} · ${m.installed ? 'Installed' : 'Not Installed'}`));
        if (m.knownLimitations) {
          row.appendChild(el('span', 'res-muted', `Note: ${m.knownLimitations}`));
        }
        const br = el('div', 'res-pill-row');
        const isSelected = (
          cfg.selectedStemModelId === m.id ||
          cfg.selectedVocalStemModelId === m.id ||
          cfg.selectedFourStemModelId === m.id ||
          cfg.selectedKaraokeModelId === m.id ||
          cfg.selectedEmbedModelId === m.id ||
          cfg.selectedTseModelId === m.id
        );
        const selB = el('button', `res-pill${isSelected ? ' is-active' : ''}`, isSelected ? 'Selected' : 'Select');
        selB.type = 'button';
        selB.disabled = !m.installed;
        selB.addEventListener('click', async () => {
          await api.resonanceSelectModel(m.role, m.id);
          if (m.role === 'stems') await savePatch({ selectedStemModelId: m.id });
          else if (m.role === 'vocal-stems') await savePatch({ selectedVocalStemModelId: m.id });
          else if (m.role === '4stem') await savePatch({ selectedFourStemModelId: m.id });
          else if (m.role === 'karaoke-stems') await savePatch({ selectedKaraokeModelId: m.id });
          else onRefresh();
        });
        br.appendChild(selB);
        if (!m.installed && m.downloadUrl && m.expectedSha256 && api.resonanceDownloadModel) {
          const dlB = el('button', 'res-pill is-active', `Download (${mbSize})`);
          dlB.type = 'button';
          const cancelB = el('button', 'res-pill', 'Cancel');
          cancelB.type = 'button';
          cancelB.style.display = 'none';
          dlB.addEventListener('click', async () => {
            dlB.disabled = true;
            dlB.textContent = 'Downloading...';
            cancelB.style.display = '';
            const unsub = api.onResonanceDownloadProgress?.((p) => {
              if (p?.id === m.id) {
                dlB.textContent = `Downloading ${p.percent || 0}%`;
              }
            });
            try {
              const res = await api.resonanceDownloadModel({
                url: m.downloadUrl,
                id: m.id,
                name: m.name,
                expectedSha256: m.expectedSha256,
                role: m.role,
                codeLicense: m.codeLicense,
                weightLicense: m.weightLicense
              });
              UI.showToast(res?.installed ? `Installed ${m.name}` : 'Download completed', 'info');
              onRefresh();
            } catch (err) {
              dlB.disabled = false;
              dlB.textContent = `Retry (${mbSize})`;
              cancelB.style.display = 'none';
              UI.showToast(err?.message || 'Download failed (check connection & retry)', 'warn');
            } finally {
              if (typeof unsub === 'function') unsub();
            }
          });
          cancelB.addEventListener('click', async () => {
            await api.resonanceCancelDownload?.(m.id);
            dlB.disabled = false;
            dlB.textContent = `Resume (${mbSize})`;
            cancelB.style.display = 'none';
          });
          br.append(dlB, cancelB);
        } else if (!m.installed && m.sourceKind !== 'bundled-mit') {
          br.appendChild(el('span', 'res-muted', 'External Checkpoint · Import Local .onnx'));
        }
        if (m.sourceKind === 'user-imported' || (m.installed && m.sourceKind === 'curated-sota')) {
          const rmB = el('button', 'res-pill is-danger', 'Remove');
          rmB.type = 'button';
          rmB.addEventListener('click', async () => {
            await api.resonanceRemoveModel(m.id);
            onRefresh();
          });
          br.appendChild(rmB);
        }
        row.appendChild(br);
        mCard.appendChild(row);
      });
      root.appendChild(mCard);
    } else if (activeSubTab === 'exchange') {
      const [sourcesRes, auth] = await Promise.all([
        api.resonanceExchangeListSources().catch(() => ({ sources: [] })),
        api.resonanceContribAuthStatus().catch(() => ({ connected: false }))
      ]);
      if (isStale()) return;
      const sources = Array.isArray(sourcesRes?.sources) ? sourcesRes.sources : [];

      const exCard = el('div', 'res-card');
      const eh = el('div', 'res-card-head');
      eh.appendChild(el('span', 'res-card-title', 'Resonance Community Exchange'));
      const addDirB = el('button', 'res-pill', '+ Local Folder');
      addDirB.type = 'button';
      addDirB.addEventListener('click', async () => {
        const res = await api.resonanceExchangeAddLocalDialog('Local Exchange Pack');
        if (res?.ok) onRefresh();
      });
      const discB = el('button', 'res-pill', 'Discover');
      discB.type = 'button';
      discB.addEventListener('click', async () => {
        selectedExchangeResults = await api.resonanceExchangeDiscover({});
        onRefresh();
      });
      eh.append(addDirB, discB);
      exCard.appendChild(eh);
      exCard.appendChild(el('span', 'res-muted', `${sources.length} configured source(s). Supports offline caching, diff comparison, conflict-checked composition, pinning, and rollback.`));
      selectedExchangeResults.slice(0, 6).forEach((item) => {
        const row = el('div', 'res-card-head');
        row.appendChild(el('span', 'res-muted', `[${item.exchangeMeta?.trustTier || 'local'}] ${item.title} (${item.exchangeMeta?.sourceName || 'Local'})`));
        const applyB = el('button', 'res-pill', 'Apply');
        applyB.type = 'button';
        applyB.addEventListener('click', async () => {
          await api.resonanceExchangeSelect(item.recording?.providerId || item.id, item);
          UI.showToast('Contribution applied & pinned locally', 'info');
        });
        row.appendChild(applyB);
        exCard.appendChild(row);
      });
      root.appendChild(exCard);

      const pubCard = el('div', 'res-card');
      pubCard.appendChild(el('span', 'res-card-title', 'Open Contribution Studio (Zero Embedded Secrets)'));
      pubCard.appendChild(el('span', 'res-muted', auth?.connected ? `Signed in (${auth.connectedUser?.login || auth.maskedPreview})` : 'Anonymous local preview active; sign in via Personal Access Token or own OAuth App only if opening PRs directly.'));

      const row = el('div', 'res-pill-row');
      if (!auth?.connected) {
        if (auth?.ghCliAvailable && auth?.ghCliAuthenticated) {
          const ghBtn = el('button', 'res-pill is-active', `Use GitHub CLI (@${auth.ghCliUser || 'gh'})`);
          ghBtn.type = 'button';
          ghBtn.addEventListener('click', async () => {
            await api.resonanceGhCliConnect({ confirmUseGh: true });
            onRefresh();
          });
          row.appendChild(ghBtn);
        }
        const tokInp = el('input', 'res-inp');
        tokInp.type = 'password';
        tokInp.placeholder = 'Optional GitHub PAT (stored in OS safeStorage)';
        tokInp.style.flex = '1';
        const connB = el('button', 'res-pill', 'Connect');
        connB.type = 'button';
        connB.addEventListener('click', async () => {
          if (!tokInp.value.trim()) return;
          await api.resonanceContribConnectToken(tokInp.value.trim(), 'Resonance Contributor');
          onRefresh();
        });
        row.append(tokInp, connB);
      } else {
        const discAuth = el('button', 'res-pill is-danger', 'Sign Out');
        discAuth.type = 'button';
        discAuth.addEventListener('click', async () => {
          await api.resonanceContribDisconnect();
          onRefresh();
        });
        row.appendChild(discAuth);
      }
      const expPkgB = el('button', 'res-pill', 'Export Portable Package');
      expPkgB.type = 'button';
      expPkgB.addEventListener('click', async () => {
        const res = await api.resonanceExportPackageDialog(appId, { includeMaps: true, includeRules: true, includeModels: true });
        if (res?.ok) UI.showToast('Exported privacy-safe Resonance package', 'info');
      });
      row.appendChild(expPkgB);
      pubCard.appendChild(row);

      if (selectedContribPreview) {
        const pre = el('div', 'res-muted', `Preview ready: ${selectedContribPreview.targetPath}`);
        pubCard.appendChild(pre);
      }
      clearLoading();
      root.appendChild(pubCard);
    }
    if (loadingCard.parentNode === root) clearLoading();
    } catch (err) {
      if (isStale()) return;
      const errCard = el('div', 'insp-error-card');
      errCard.append(
        el('strong', '', 'Unable to load Resonance Studio'),
        el('span', 'res-muted', `Local error: ${String(err?.message || err || 'Unknown error').slice(0, 220)}. Playback, DSP presets, and community Word Sync remain available.`)
      );
      const retryB = el('button', 'res-pill is-active', 'Retry');
      retryB.type = 'button';
      retryB.addEventListener('click', () => onRefresh());
      errCard.appendChild(retryB);
      container.replaceChildren(errCard);
    }
  }

  window.RetuneResonanceStudio = {
    renderResonanceStudio,
    dispose: clearPolling
  };
})();
