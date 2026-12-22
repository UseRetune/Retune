/**
 * Retune Universal Modification Runtime & Retune Studio (retune-runtime.js)
 *
 * Runs inside Desktop WebContentsView, MV3 Browser Extension tabs, and Android WebView.
 * Responsibilities:
 * 1. Capability & semantic region discovery (bounded, non-brittle selectors)
 * 2. Structural layout preset application + theme CSS compilation
 * 3. Retune Studio visual editing (region drag/dock/resize/hide, generic Element Picker, undo/redo)
 * 4. Universal Web Audio DSP chain (delegates to __retuneAudioBridge on YTM to avoid double-wiring)
 * 5. Scoped Retune SDK plugin & user-script execution with lifecycle cleanup
 * 6. Compatibility diagnostics & Safe Mode recovery
 */
(() => {
  'use strict';

  if (window.__RETUNE_RUNTIME_INITIALIZED__) return;
  window.__RETUNE_RUNTIME_INITIALIZED__ = true;

  const STYLE_TAG_ID = 'retune-runtime-theme-style';
  const ELEMENT_RULES_STYLE_ID = 'retune-runtime-element-rules-style';
  const PLUGIN_STYLE_CLASS = 'retune-plugin-injected-style';
  const HUD_ID = 'retune-studio-hud';
  const PICKER_BOX_ID = 'retune-studio-picker-box';
  const SNAP_GUIDES_ID = 'retune-studio-snap-guides';

  const DEFAULT_ADAPTER_REGIONS = {
    'youtube-music': [
      { id: 'navigation', label: 'Top Navigation Bar', selectors: ['ytmusic-nav-bar'] },
      { id: 'sidebar', label: 'Library Sidebar', selectors: ['ytmusic-guide-renderer', '#guide'] },
      { id: 'search', label: 'Search Box', selectors: ['ytmusic-search-box', '#ytm-cyber-search-dock'] },
      { id: 'main-content', label: 'Browse Workspace', selectors: ['#browse-page', 'ytmusic-browse-response', 'ytmusic-app-layout'] },
      { id: 'player-bar', label: 'Playback Bar', selectors: ['ytmusic-player-bar'] },
      { id: 'queue-panel', label: 'Queue & Side Panel', selectors: ['#side-panel', 'ytmusic-player-queue'] },
      { id: 'lyrics-panel', label: 'Lyrics Host', selectors: ['#ytm-cyber-side-lyrics-host'] },
      { id: 'artwork-stage', label: 'Player Stage', selectors: ['ytmusic-player'] }
    ],
    youtube: [
      { id: 'masthead', label: 'Top Masthead', selectors: ['ytd-masthead', '#masthead-container'] },
      { id: 'guide', label: 'Navigation Drawer', selectors: ['tp-yt-app-drawer#guide', '#guide-inner-content'] },
      { id: 'primary-player', label: 'Video Player', selectors: ['#player', 'ytd-player'] },
      { id: 'recommendations', label: 'Related / Up Next', selectors: ['#secondary', 'ytd-watch-next-secondary-results-renderer'] },
      { id: 'comments', label: 'Comments', selectors: ['#comments', 'ytd-comments'] }
    ],
    'x-social': [
      { id: 'left-nav', label: 'Navigation Rail', selectors: ['header[role="banner"]', 'nav[aria-label="Primary"]'] },
      { id: 'timeline', label: 'Primary Timeline', selectors: ['main[role="main"]', '[data-testid="primaryColumn"]'] },
      { id: 'right-sidebar', label: 'Trends & Search Rail', selectors: ['[data-testid="sidebarColumn"]', 'aside'] }
    ],
    'instagram-social': [
      { id: 'nav-rail', label: 'Navigation Rail', selectors: ['nav', 'div[role="navigation"]'] },
      { id: 'main-feed', label: 'Main Feed', selectors: ['main[role="main"]', 'main'] },
      { id: 'suggestions-rail', label: 'Suggestions Rail', selectors: ['aside'] }
    ],
    'generic-web': [
      { id: 'header', label: 'Header / Banner', selectors: ['header', '[role="banner"]'] },
      { id: 'nav', label: 'Navigation', selectors: ['nav', '[role="navigation"]'] },
      { id: 'main', label: 'Main Content', selectors: ['main', '[role="main"]', '#main', '#content'] },
      { id: 'aside', label: 'Sidebar', selectors: ['aside', '[role="complementary"]'] },
      { id: 'footer', label: 'Footer', selectors: ['footer', '[role="contentinfo"]'] }
    ]
  };

  let state = {
    appId: 'generic-web',
    adapterId: 'generic-web',
    layoutPreset: 'original',
    themeMode: 'retune',
    themeCss: '',
    customCss: '',
    safeMode: false,
    hostedInShell: Boolean(window.retuneApp && window.retuneApp.hostedInShell),
    studioLayout: {
      regions: {},
      elementRules: [],
      density: 'comfortable'
    },
    audioState: null,
    extensions: { plugins: [], scripts: [] },
    regionsMeta: null
  };

  let studioActive = false;
  let elementPickerActive = false;
  let selectedRegionId = null;
  let undoStack = [];
  let redoStack = [];

  let activeObserver = null;
  let observerCount = 0;
  let reconcilePending = false;
  const activeDisposers = [];
  const shortcutHandlers = new Map();
  let keyListenerBound = false;

  // Universal Web Audio fallback (only used if __retuneAudioBridge is absent)
  let universalAudioCtx = null;
  let universalDsp = null;
  const universalSources = new WeakMap();
  let audioDrmBlocked = false;

  function cloneLayout(layout) {
    return JSON.parse(JSON.stringify(layout || { regions: {}, elementRules: [], density: 'comfortable' }));
  }

  function pushUndoSnapshot() {
    undoStack.push(cloneLayout(state.studioLayout));
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
  }

  function buildStableSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id && /^[a-zA-Z][\w-]{1,60}$/.test(el.id)) {
      return `#${CSS.escape(el.id)}`;
    }
    const testId = el.getAttribute('data-testid');
    if (testId) return `[data-testid="${testId.replace(/"/g, '\\"')}"]`;
    const role = el.getAttribute('role');
    const aria = el.getAttribute('aria-label');
    const tag = el.tagName.toLowerCase();
    if (role && aria) {
      return `${tag}[role="${role}"][aria-label="${aria.replace(/"/g, '\\"')}"]`;
    }
    if (role) return `${tag}[role="${role}"]`;
    if (aria) return `${tag}[aria-label="${aria.replace(/"/g, '\\"')}"]`;
    // Build short semantic structural path avoiding obfuscated class hashes
    const parts = [];
    let cur = el;
    for (let depth = 0; cur && cur.nodeType === 1 && depth < 4; depth++) {
      const t = cur.tagName.toLowerCase();
      if (t === 'html' || t === 'body') break;
      if (cur.id && /^[a-zA-Z][\w-]{1,60}$/.test(cur.id)) {
        parts.unshift(`#${CSS.escape(cur.id)}`);
        break;
      }
      const parent = cur.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        parts.unshift(sameTag.length > 1 ? `${t}:nth-of-type(${sameTag.indexOf(cur) + 1})` : t);
      } else {
        parts.unshift(t);
      }
      cur = parent;
    }
    return parts.join(' > ') || tag;
  }

  function getRegionDefinitions() {
    if (Array.isArray(state.regionsMeta) && state.regionsMeta.length > 0) {
      return state.regionsMeta;
    }
    return DEFAULT_ADAPTER_REGIONS[state.adapterId] || DEFAULT_ADAPTER_REGIONS['generic-web'];
  }

  function findRegionElement(regionDef) {
    for (const sel of regionDef.selectors || []) {
      try {
        const found = document.querySelector(sel);
        if (found) return found;
      } catch {
        // ignore invalid selector
      }
    }
    return null;
  }

  function applyRootAttributes() {
    const root = document.documentElement;
    if (state.hostedInShell) {
      root.setAttribute('data-retune-shell', 'true');
    }
    root.setAttribute('data-retune-app', state.appId || 'generic-web');
    root.setAttribute('data-retune-adapter', state.adapterId || 'generic-web');
    root.setAttribute('data-retune-layout', state.safeMode ? 'original' : (state.layoutPreset || 'original'));
    root.setAttribute('data-retune-theme-mode', state.safeMode ? 'native' : (state.themeMode || 'retune'));
    root.setAttribute('data-retune-safe-mode', state.safeMode ? 'true' : 'false');
    root.setAttribute('data-retune-studio', studioActive && !state.safeMode ? 'true' : 'false');
  }

  function applyThemeStylesheet() {
    let styleEl = document.getElementById(STYLE_TAG_ID);
    if (state.safeMode || state.themeMode === 'native') {
      if (styleEl) styleEl.textContent = '';
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_TAG_ID;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    const combined = [state.themeCss || '', state.customCss || ''].filter(Boolean).join('\n');
    if (styleEl.textContent !== combined) {
      styleEl.textContent = combined;
    }
  }

  function applyStudioRegionsAndRules() {
    const regions = getRegionDefinitions();
    const regionOverrides = state.studioLayout?.regions || {};

    for (const r of regions) {
      const el = findRegionElement(r);
      if (!el) continue;
      if (el.getAttribute('data-retune-region') !== r.id) {
        el.setAttribute('data-retune-region', r.id);
      }
      if (selectedRegionId === r.id && studioActive) {
        el.setAttribute('data-retune-region-selected', 'true');
      } else {
        el.removeAttribute('data-retune-region-selected');
      }

      if (state.safeMode) {
        el.removeAttribute('data-retune-region-hidden');
        el.removeAttribute('data-retune-region-dock');
        el.style.removeProperty('width');
        el.style.removeProperty('transform');
        continue;
      }

      const cfg = regionOverrides[r.id];
      if (!cfg) {
        el.removeAttribute('data-retune-region-hidden');
        el.removeAttribute('data-retune-region-dock');
        continue;
      }

      if (cfg.hidden) el.setAttribute('data-retune-region-hidden', 'true');
      else el.removeAttribute('data-retune-region-hidden');

      if (cfg.dock && cfg.dock !== 'default') el.setAttribute('data-retune-region-dock', cfg.dock);
      else el.removeAttribute('data-retune-region-dock');

      if (typeof cfg.widthPx === 'number' && cfg.widthPx > 0) {
        el.style.setProperty('width', `${cfg.widthPx}px`, 'important');
        document.documentElement.style.setProperty(`--retune-region-${r.id}-w`, `${cfg.widthPx}px`);
      }
      if (typeof cfg.dx === 'number' && typeof cfg.dy === 'number' && (cfg.dx !== 0 || cfg.dy !== 0)) {
        el.style.setProperty('transform', `translate3d(${cfg.dx}px, ${cfg.dy}px, 0)`, 'important');
      } else if (cfg.dock !== 'float') {
        el.style.removeProperty('transform');
      }
    }

    // Apply generic Element Picker rules
    let ruleStyleEl = document.getElementById(ELEMENT_RULES_STYLE_ID);
    const rules = (!state.safeMode && Array.isArray(state.studioLayout?.elementRules))
      ? state.studioLayout.elementRules
      : [];
    if (rules.length === 0) {
      if (ruleStyleEl) ruleStyleEl.textContent = '';
      return;
    }
    if (!ruleStyleEl) {
      ruleStyleEl = document.createElement('style');
      ruleStyleEl.id = ELEMENT_RULES_STYLE_ID;
      (document.head || document.documentElement).appendChild(ruleStyleEl);
    }
    const cssLines = rules.map((rule) => {
      if (!rule || !rule.selector) return '';
      const decls = [];
      if (rule.hidden) decls.push('display: none !important;');
      if (typeof rule.opacity === 'number') decls.push(`opacity: ${rule.opacity} !important;`);
      if (rule.maxWidth) decls.push(`max-width: ${rule.maxWidth} !important; margin-left: auto !important; margin-right: auto !important;`);
      if (rule.customCss) decls.push(rule.customCss);
      return decls.length > 0 ? `${rule.selector} { ${decls.join(' ')} }` : '';
    }).filter(Boolean);
    ruleStyleEl.textContent = cssLines.join('\n');
  }

  function persistStudioLayout() {
    if (window.retuneApp && typeof window.retuneApp.saveStudioLayout === 'function') {
      window.retuneApp.saveStudioLayout(cloneLayout(state.studioLayout));
    } else {
      try {
        localStorage.setItem(`retune_studio_${state.appId}`, JSON.stringify(state.studioLayout));
      } catch {
        // ignore storage errors
      }
    }
  }

  // --- Retune Studio Visual Overlay & Interactions ---
  function ensureStudioHud() {
    if (!studioActive || state.safeMode) {
      document.getElementById(HUD_ID)?.remove();
      document.getElementById(SNAP_GUIDES_ID)?.remove();
      document.getElementById(PICKER_BOX_ID)?.remove();
      return;
    }

    if (!document.getElementById(SNAP_GUIDES_ID) && document.body) {
      const guides = document.createElement('div');
      guides.id = SNAP_GUIDES_ID;
      guides.className = 'retune-studio-snap-guides';
      guides.innerHTML = `
        <div class="retune-studio-snap-zone" data-zone="left" style="left:8px;top:64px;bottom:84px;width:96px;"></div>
        <div class="retune-studio-snap-zone" data-zone="right" style="right:8px;top:64px;bottom:84px;width:96px;"></div>
        <div class="retune-studio-snap-zone" data-zone="top" style="left:120px;right:120px;top:8px;height:52px;"></div>
        <div class="retune-studio-snap-zone" data-zone="bottom" style="left:120px;right:120px;bottom:8px;height:68px;"></div>
      `;
      document.body.appendChild(guides);
    }

    if (!document.getElementById(PICKER_BOX_ID) && document.body) {
      const box = document.createElement('div');
      box.id = PICKER_BOX_ID;
      document.body.appendChild(box);
    }

    let hud = document.getElementById(HUD_ID);
    if (!hud && document.body) {
      hud = document.createElement('div');
      hud.id = HUD_ID;
      hud.setAttribute('data-retune-recovery', 'true');
      hud.innerHTML = `
        <span style="font-weight:700;color:#e85d2a;">RETUNE STUDIO</span>
        <span id="retune-hud-selected" style="color:#989ba3;">Click any region</span>
        <button type="button" id="retune-hud-picker">Pick Element</button>
        <button type="button" id="retune-hud-hide">Hide</button>
        <button type="button" id="retune-hud-undo">Undo</button>
        <button type="button" id="retune-hud-redo">Redo</button>
        <button type="button" id="retune-hud-reset">Reset</button>
        <button type="button" id="retune-hud-done" class="is-primary">Done</button>
      `;
      document.body.appendChild(hud);

      hud.querySelector('#retune-hud-picker')?.addEventListener('click', () => {
        elementPickerActive = !elementPickerActive;
        updateStudioHudText();
      });
      hud.querySelector('#retune-hud-hide')?.addEventListener('click', () => {
        if (!selectedRegionId) return;
        pushUndoSnapshot();
        const r = state.studioLayout.regions[selectedRegionId] || {};
        state.studioLayout.regions[selectedRegionId] = { ...r, hidden: !r.hidden };
        applyStudioRegionsAndRules();
        persistStudioLayout();
      });
      hud.querySelector('#retune-hud-undo')?.addEventListener('click', () => studioUndo());
      hud.querySelector('#retune-hud-redo')?.addEventListener('click', () => studioRedo());
      hud.querySelector('#retune-hud-reset')?.addEventListener('click', () => studioReset());
      hud.querySelector('#retune-hud-done')?.addEventListener('click', () => toggleStudioMode(false));
    }
    updateStudioHudText();
  }

  function updateStudioHudText() {
    const label = document.getElementById('retune-hud-selected');
    const pickerBtn = document.getElementById('retune-hud-picker');
    if (label) {
      label.textContent = elementPickerActive
        ? 'Element Picker active (click element to hide)'
        : selectedRegionId
          ? `Region: ${selectedRegionId}`
          : 'Drag or click a region';
    }
    if (pickerBtn) {
      pickerBtn.classList.toggle('is-primary', elementPickerActive);
    }
  }

  let studioInteractionBound = false;
  let dragCtx = null;

  function bindStudioInteractions() {
    if (studioInteractionBound) return;
    studioInteractionBound = true;

    document.addEventListener(
      'mousemove',
      (e) => {
        if (!studioActive || state.safeMode) return;
        if (elementPickerActive) {
          const box = document.getElementById(PICKER_BOX_ID);
          const target = e.target;
          if (!box || !target || target.closest?.(`#${HUD_ID}`)) {
            if (box) box.style.display = 'none';
            return;
          }
          const rect = target.getBoundingClientRect();
          box.style.display = 'block';
          box.style.left = `${rect.left}px`;
          box.style.top = `${rect.top}px`;
          box.style.width = `${rect.width}px`;
          box.style.height = `${rect.height}px`;
          return;
        }
        if (dragCtx) {
          const dx = Math.round(e.clientX - dragCtx.startX);
          const dy = Math.round(e.clientY - dragCtx.startY);
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragCtx.moved = true;
          dragCtx.el.style.setProperty('transform', `translate3d(${dragCtx.origDx + dx}px, ${dragCtx.origDy + dy}px, 0)`, 'important');
          // Highlight snap zones
          const zones = document.querySelectorAll('.retune-studio-snap-zone');
          zones.forEach((z) => {
            const r = z.getBoundingClientRect();
            const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
            z.classList.toggle('is-hot', inside);
            if (inside) dragCtx.hotZone = z.getAttribute('data-zone');
          });
        }
      },
      true
    );

    document.addEventListener(
      'mousedown',
      (e) => {
        if (!studioActive || state.safeMode) return;
        if (e.target.closest?.(`#${HUD_ID}`)) return;

        if (elementPickerActive) {
          e.preventDefault();
          e.stopPropagation();
          const selector = buildStableSelector(e.target);
          if (selector) {
            pushUndoSnapshot();
            state.studioLayout.elementRules = state.studioLayout.elementRules || [];
            state.studioLayout.elementRules.push({ selector, hidden: true });
            elementPickerActive = false;
            document.getElementById(PICKER_BOX_ID)?.style.setProperty('display', 'none');
            applyStudioRegionsAndRules();
            persistStudioLayout();
            updateStudioHudText();
          }
          return;
        }

        const regionEl = e.target.closest?.('[data-retune-region]');
        if (regionEl) {
          e.preventDefault();
          e.stopPropagation();
          selectedRegionId = regionEl.getAttribute('data-retune-region');
          const cur = state.studioLayout.regions[selectedRegionId] || {};
          dragCtx = {
            regionId: selectedRegionId,
            el: regionEl,
            startX: e.clientX,
            startY: e.clientY,
            origDx: Number(cur.dx) || 0,
            origDy: Number(cur.dy) || 0,
            moved: false,
            hotZone: null
          };
          applyStudioRegionsAndRules();
          updateStudioHudText();
        }
      },
      true
    );

    document.addEventListener(
      'mouseup',
      (e) => {
        if (!dragCtx) return;
        const ctx = dragCtx;
        dragCtx = null;
        document.querySelectorAll('.retune-studio-snap-zone').forEach((z) => z.classList.remove('is-hot'));
        if (ctx.moved) {
          pushUndoSnapshot();
          const dx = ctx.origDx + Math.round(e.clientX - ctx.startX);
          const dy = ctx.origDy + Math.round(e.clientY - ctx.startY);
          const prev = state.studioLayout.regions[ctx.regionId] || {};
          state.studioLayout.regions[ctx.regionId] = {
            ...prev,
            dx,
            dy,
            dock: ctx.hotZone || prev.dock || 'default'
          };
          applyStudioRegionsAndRules();
          persistStudioLayout();
        }
      },
      true
    );
  }

  function toggleStudioMode(force) {
    studioActive = typeof force === 'boolean' ? force : !studioActive;
    if (!studioActive) elementPickerActive = false;
    bindStudioInteractions();
    applyRootAttributes();
    applyStudioRegionsAndRules();
    ensureStudioHud();
    return studioActive;
  }

  function studioUndo() {
    if (undoStack.length === 0) return false;
    redoStack.push(cloneLayout(state.studioLayout));
    state.studioLayout = undoStack.pop();
    applyStudioRegionsAndRules();
    persistStudioLayout();
    return true;
  }

  function studioRedo() {
    if (redoStack.length === 0) return false;
    undoStack.push(cloneLayout(state.studioLayout));
    state.studioLayout = redoStack.pop();
    applyStudioRegionsAndRules();
    persistStudioLayout();
    return true;
  }

  function studioReset() {
    pushUndoSnapshot();
    state.studioLayout = { regions: {}, elementRules: [], density: 'comfortable' };
    selectedRegionId = null;
    applyStudioRegionsAndRules();
    persistStudioLayout();
    return true;
  }

  // --- Universal Web Audio DSP Chain ---
  function applyUniversalAudioState(audioCfg) {
    if (!audioCfg || typeof audioCfg !== 'object') return { ok: false };
    state.audioState = audioCfg;

    if (window.__retuneAudioBridge && typeof window.__retuneAudioBridge.applyState === 'function') {
      return window.__retuneAudioBridge.applyState(audioCfg);
    }

    const media = document.querySelector('video, audio');
    if (!media) return { ok: true, attached: false };

    const effectiveSpeed = audioCfg.bypass ? 1.0 : Number(audioCfg.speed) || 1.0;
    const preservePitch = audioCfg.bypass ? true : audioCfg.preservesPitch !== false;
    try {
      if ('preservesPitch' in media) media.preservesPitch = preservePitch;
      if ('webkitPreservesPitch' in media) media.webkitPreservesPitch = preservePitch;
      media.playbackRate = Math.max(0.25, Math.min(audioCfg.extendedSpeedUnlocked ? 16 : 5, effectiveSpeed));
    } catch {
      // ignore media playbackRate rejections
    }

    const needsDsp =
      !audioCfg.bypass &&
      ((audioCfg.bass && audioCfg.bass !== 0) ||
        (audioCfg.treble && audioCfg.treble !== 0) ||
        (audioCfg.lowpass && audioCfg.lowpass < 19900) ||
        (audioCfg.balance && audioCfg.balance !== 0) ||
        (audioCfg.eq && Object.values(audioCfg.eq).some((v) => v !== 0)));

    if (!needsDsp && !universalDsp) {
      return { ok: true, attached: false, drmBlocked: audioDrmBlocked };
    }

    try {
      if (!universalAudioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return { ok: false, error: 'Web Audio unavailable' };
        universalAudioCtx = new Ctx({ latencyHint: 'playback' });
      }
      if (universalAudioCtx.state === 'suspended') {
        universalAudioCtx.resume().catch(() => {});
      }
      if (!universalDsp) {
        const bands = [60, 250, 1000, 4000, 12000].map((freq, idx) => {
          const f = universalAudioCtx.createBiquadFilter();
          f.type = idx === 0 ? 'lowshelf' : idx === 4 ? 'highshelf' : 'peaking';
          f.frequency.value = freq;
          f.Q.value = 1.0;
          return f;
        });
        const lowpass = universalAudioCtx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 20000;
        const panner = universalAudioCtx.createStereoPanner();
        const limiter = universalAudioCtx.createDynamicsCompressor();
        limiter.threshold.value = -1.5;
        limiter.ratio.value = 12;

        for (let i = 0; i < bands.length - 1; i++) {
          bands[i].connect(bands[i + 1]);
        }
        bands[bands.length - 1].connect(lowpass);
        lowpass.connect(panner);
        panner.connect(limiter);
        limiter.connect(universalAudioCtx.destination);
        universalDsp = { bands, lowpass, panner, limiter };
      }

      if (!universalSources.has(media)) {
        const src = universalAudioCtx.createMediaElementSource(media);
        src.connect(universalDsp.bands[0]);
        universalSources.set(media, src);
      }

      const eq = audioCfg.eq || {};
      const gains = audioCfg.bypass
        ? [0, 0, 0, 0, 0]
        : [
            (Number(eq.band60) || 0) + (Number(audioCfg.bass) || 0),
            Number(eq.band250) || 0,
            Number(eq.band1k) || 0,
            Number(eq.band4k) || 0,
            (Number(eq.band12k) || 0) + (Number(audioCfg.treble) || 0)
          ];
      universalDsp.bands.forEach((b, i) => {
        b.gain.value = Math.max(-18, Math.min(18, gains[i]));
      });
      universalDsp.lowpass.frequency.value = audioCfg.bypass ? 20000 : (Number(audioCfg.lowpass) || 20000);
      universalDsp.panner.pan.value = audioCfg.bypass ? 0 : Math.max(-1, Math.min(1, Number(audioCfg.balance) || 0));
      return { ok: true, attached: true, drmBlocked: false };
    } catch {
      audioDrmBlocked = true;
      return { ok: false, drmBlocked: true, error: 'Protected media or cross-origin stream blocked Web Audio DSP.' };
    }
  }

  // --- Scoped Plugin & User Script Runner ---
  function clearExtensions() {
    while (activeDisposers.length > 0) {
      const fn = activeDisposers.pop();
      try {
        if (typeof fn === 'function') fn();
      } catch {
        // ignore cleanup error
      }
    }
    shortcutHandlers.clear();
    document.querySelectorAll(`.${PLUGIN_STYLE_CLASS}`).forEach((el) => el.remove());
  }

  function ensureKeyListener() {
    if (keyListenerBound) return;
    keyListenerBound = true;
    window.addEventListener('keydown', (e) => {
      const parts = [];
      if (e.ctrlKey) parts.push('Ctrl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');
      const k = e.key?.length === 1 ? e.key.toUpperCase() : e.key;
      if (k && !['Control', 'Alt', 'Shift', 'Meta'].includes(k)) parts.push(k);
      const combo = parts.join('+');
      const handlers = shortcutHandlers.get(combo);
      if (handlers && handlers.length > 0) {
        for (const h of handlers) {
          try {
            h(e);
          } catch {
            // isolated
          }
        }
      }
    });
  }

  function createExtensionSdk(extId) {
    ensureKeyListener();
    return {
      appId: state.appId,
      adapterId: state.adapterId,
      addStyle(cssText) {
        const s = document.createElement('style');
        s.className = PLUGIN_STYLE_CLASS;
        s.dataset.extId = extId;
        s.textContent = String(cssText || '');
        (document.head || document.documentElement).appendChild(s);
        return () => s.remove();
      },
      registerShortcut(combo, handler) {
        if (!shortcutHandlers.has(combo)) shortcutHandlers.set(combo, []);
        shortcutHandlers.get(combo).push(handler);
        return () => {
          const arr = shortcutHandlers.get(combo) || [];
          const idx = arr.indexOf(handler);
          if (idx >= 0) arr.splice(idx, 1);
        };
      },
      toast(msg) {
        console.info(`[Retune:${extId}]`, msg);
      },
      storage: {
        get: (key) => window.retuneApp?.pluginStorageGet?.(extId, key) ?? null,
        set: (key, val) => window.retuneApp?.pluginStorageSet?.(extId, key, val) ?? false
      }
    };
  }

  function runActiveExtensions() {
    clearExtensions();
    if (state.safeMode) return;

    const { plugins = [], scripts = [] } = state.extensions || {};
    for (const plugin of plugins) {
      if (!plugin?.code) continue;
      try {
        const factory = new Function(`"use strict"; return (${plugin.code});`)();
        if (typeof factory === 'function') {
          const disposer = factory(createExtensionSdk(plugin.id));
          if (typeof disposer === 'function') activeDisposers.push(disposer);
        }
      } catch (err) {
        console.warn(`[Retune] Plugin "${plugin.id}" failed cleanly:`, err);
      }
    }

    for (const script of scripts) {
      if (!script?.code) continue;
      try {
        const runner = new Function('retune', `"use strict"; ${script.code}`);
        const disposer = runner(createExtensionSdk(script.id));
        if (typeof disposer === 'function') activeDisposers.push(disposer);
      } catch (err) {
        console.warn(`[Retune] Script "${script.id}" failed cleanly:`, err);
      }
    }
  }

  function runDiagnostics() {
    const regions = getRegionDefinitions();
    const matched = [];
    const missing = [];
    for (const r of regions) {
      if (findRegionElement(r)) matched.push(r.id);
      else missing.push(r.id);
    }
    const report = {
      ok: missing.length < regions.length,
      appId: state.appId,
      adapterId: state.adapterId,
      layoutPreset: state.layoutPreset,
      safeMode: state.safeMode,
      url: location.href,
      matchedRegions: matched,
      missingRegions: missing,
      observerCount,
      activeExtensions: activeDisposers.length,
      audioDrmBlocked
    };
    window.retuneApp?.reportDiagnostics?.(report);
    return report;
  }

  function ensureBoundedObserver() {
    if (activeObserver) return;
    observerCount += 1;
    activeObserver = new MutationObserver(() => {
      if (reconcilePending) return;
      reconcilePending = true;
      requestAnimationFrame(() => {
        reconcilePending = false;
        applyStudioRegionsAndRules();
      });
    });
    activeObserver.observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  }

  function applyConfig(nextCfg = {}) {
    state = {
      ...state,
      ...nextCfg,
      studioLayout: nextCfg.studioLayout ? cloneLayout(nextCfg.studioLayout) : state.studioLayout,
      extensions: nextCfg.extensions || state.extensions
    };
    applyRootAttributes();
    applyThemeStylesheet();
    applyStudioRegionsAndRules();
    ensureStudioHud();
    if (state.audioState) applyUniversalAudioState(state.audioState);
    runActiveExtensions();
    ensureBoundedObserver();
    return runDiagnostics();
  }

  function destroy() {
    if (activeObserver) {
      activeObserver.disconnect();
      activeObserver = null;
      observerCount = 0;
    }
    clearExtensions();
    document.getElementById(STYLE_TAG_ID)?.remove();
    document.getElementById(ELEMENT_RULES_STYLE_ID)?.remove();
    document.getElementById(HUD_ID)?.remove();
    document.getElementById(SNAP_GUIDES_ID)?.remove();
    document.getElementById(PICKER_BOX_ID)?.remove();
  }

  window.__retuneRuntime = {
    applyConfig,
    setLayoutPreset(presetId) {
      state.layoutPreset = presetId || 'original';
      applyRootAttributes();
      applyStudioRegionsAndRules();
      return runDiagnostics();
    },
    setTheme(themeMode, themeCss, customCss = '') {
      state.themeMode = themeMode || 'retune';
      state.themeCss = themeCss || '';
      state.customCss = customCss || '';
      applyRootAttributes();
      applyThemeStylesheet();
    },
    updateRegion(regionId, patch) {
      pushUndoSnapshot();
      const prev = state.studioLayout.regions[regionId] || {};
      state.studioLayout.regions[regionId] = { ...prev, ...patch };
      applyStudioRegionsAndRules();
      persistStudioLayout();
      return cloneLayout(state.studioLayout);
    },
    toggleStudioMode,
    studioUndo,
    studioRedo,
    studioReset,
    applyAudioState: applyUniversalAudioState,
    runDiagnostics,
    enterSafeMode(flag = true) {
      state.safeMode = Boolean(flag);
      if (state.safeMode) studioActive = false;
      applyRootAttributes();
      applyThemeStylesheet();
      applyStudioRegionsAndRules();
      ensureStudioHud();
      if (state.safeMode) clearExtensions();
      else runActiveExtensions();
      return runDiagnostics();
    },
    destroy
  };

  if (window.retuneApp && typeof window.retuneApp.onShellCommand === 'function') {
    window.retuneApp.onShellCommand((cmd) => {
      if (!cmd || !cmd.type) return;
      if (cmd.type === 'apply-config') applyConfig(cmd.payload);
      else if (cmd.type === 'toggle-studio') toggleStudioMode(cmd.payload?.enabled);
      else if (cmd.type === 'studio-undo') studioUndo();
      else if (cmd.type === 'studio-redo') studioRedo();
      else if (cmd.type === 'studio-reset') studioReset();
      else if (cmd.type === 'studio-update-region') window.__retuneRuntime.updateRegion(cmd.payload.regionId, cmd.payload.patch);
      else if (cmd.type === 'apply-audio') applyUniversalAudioState(cmd.payload);
      else if (cmd.type === 'run-diagnostics') runDiagnostics();
      else if (cmd.type === 'set-safe-mode') window.__retuneRuntime.enterSafeMode(cmd.payload?.safeMode);
    });
  }

  if (window.retuneApp && typeof window.retuneApp.getBootstrapConfig === 'function') {
    Promise.resolve(window.retuneApp.getBootstrapConfig())
      .then((cfg) => {
        if (cfg && typeof cfg === 'object') applyConfig(cfg);
      })
      .catch(() => {});
  }
})();
