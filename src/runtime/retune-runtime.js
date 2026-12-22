/**
 * Retune Universal Modification Runtime & Retune Studio (retune-runtime.js)
 *
 * Runs inside Desktop WebContentsView, MV3 Browser Extension tabs, and Android WebView.
 * Responsibilities:
 * 1. Capability & semantic region discovery (bounded, non-brittle selectors)
 * 2. Structural layout preset application + theme CSS compilation
 * 3. Retune Studio visual editing (region drag/dock/resize/hide, generic Element Picker, undo/redo)
 * 4. Audio state routing strictly through the single authoritative window.__retuneAudioEngine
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
      { id: 'artwork-stage', label: 'Player Stage', selectors: ['ytmusic-player'] },
      { id: 'sovereign-deck', label: 'Sovereign Playback Deck', selectors: ['#retune-sovereign-deck'] },
      { id: 'sovereign-panel', label: 'Now Playing Side Panel', selectors: ['#retune-sovereign-panel'] },
      { id: 'canvas-rail', label: 'Canvas Navigation Rail', selectors: ['#retune-canvas-rail'] }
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
    themeId: 'retune-studio',
    showYtmCornerArt: false,
    themeMode: 'retune',
    themeCss: '',
    customCss: '',
    safeMode: false,
    hostedInShell: Boolean(window.retuneApp && window.retuneApp.hostedInShell),
    studioLayout: {
      schemaVersion: 2,
      regions: {},
      elementRules: [],
      density: 'comfortable',
      canvas: {},
      contentVisibility: { categories: {}, hiddenShelves: [] }
    },
    visualQuality: 'pizzazz',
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

  let audioDrmBlocked = false;
  let audioSubscribed = false;

  function ensureAudioSubscription() {
    if (audioSubscribed || !window.__retuneAudioEngine || typeof window.__retuneAudioEngine.subscribe !== 'function') {
      return;
    }
    audioSubscribed = true;
    window.__retuneAudioEngine.subscribe((engineState, meta = {}) => {
      state.audioState = engineState;
      audioDrmBlocked = Boolean(meta.drmBlocked);
    });
  }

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
    const isMediaApp =
      ['youtube-music', 'youtube', 'soundcloud', 'spotify-web', 'apple-music'].includes(state.adapterId) ||
      state.appCategory === 'media';
    root.setAttribute('data-retune-media', isMediaApp ? 'true' : 'false');
    root.setAttribute('data-retune-app', state.appId || 'generic-web');
    root.setAttribute('data-retune-adapter', state.adapterId || 'generic-web');
    root.setAttribute('data-retune-layout', state.safeMode ? 'original' : (state.layoutPreset || 'original'));
    root.setAttribute('data-retune-theme-mode', state.safeMode ? 'native' : (state.themeMode || 'retune'));
    root.setAttribute('data-retune-theme-id', state.themeId || 'retune-studio');
    const prevSafe = root.getAttribute('data-retune-safe-mode') === 'true';
    root.setAttribute('data-retune-safe-mode', state.safeMode ? 'true' : 'false');
    const isModernYtm =
      state.adapterId === 'youtube-music' &&
      !state.safeMode &&
      state.themeId !== 'cyberneon' &&
      state.layoutPreset !== 'original';
    root.setAttribute('data-retune-ui', isModernYtm ? 'renaissance' : 'classic');
    if (isModernYtm) {
      const changed = root.getAttribute('data-retune-era') !== 'reconstruction';
      root.setAttribute('data-retune-era', 'reconstruction');
      root.setAttribute('data-ytm-cyber-theme', 'disabled');
      if (changed) {
        try { window.dispatchEvent(new CustomEvent('retune:era-changed', { detail: { era: 'reconstruction' } })); } catch {}
      }
    } else {
      const prevEra = root.getAttribute('data-retune-era');
      root.removeAttribute('data-retune-era');
      const prevCyber = root.getAttribute('data-ytm-cyber-theme');
      const nextCyber = (state.safeMode || state.themeMode === 'native') ? 'disabled' : 'enabled';
      root.setAttribute('data-ytm-cyber-theme', nextCyber);
      if (nextCyber === 'disabled' && (prevCyber !== 'disabled' || prevEra === 'reconstruction' || (state.safeMode && !prevSafe))) {
        try { window.dispatchEvent(new CustomEvent('retune:era-changed', { detail: { era: state.safeMode ? 'safe-mode' : 'native' } })); } catch {}
      }
    }
    root.setAttribute('data-retune-corner-art', state.showYtmCornerArt ? 'visible' : 'hidden');
    root.setAttribute('data-retune-playerbar', state.playbackBarStyle || 'floating');
    root.setAttribute('data-retune-typography', state.typographyPreset || 'retune-signature');
    root.setAttribute('data-retune-studio', studioActive && !state.safeMode ? 'true' : 'false');
    root.setAttribute('data-retune-studio-editing', studioActive && !state.safeMode ? 'true' : 'false');
    const tokens = state.studioLayout?.tokens || {};
    if (typeof tokens.radiusPx === 'number') {
      root.style.setProperty('--rt-user-radius', `${tokens.radiusPx}px`);
    } else {
      root.style.removeProperty('--rt-user-radius');
    }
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

    const isCanvasManagedRegion = state.layoutPreset === 'retune-canvas';
    const canvasOwnedIds = new Set(['sovereign-deck', 'canvas-rail', 'main-content']);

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
        el.style.removeProperty('height');
        el.style.removeProperty('z-index');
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

      // In Canvas composition, Canvas CSS owns dock/position/transform/z-index for Rail & Deck
      if (isCanvasManagedRegion && canvasOwnedIds.has(r.id)) {
        el.removeAttribute('data-retune-region-dock');
        el.style.removeProperty('width');
        el.style.removeProperty('height');
        el.style.removeProperty('z-index');
        el.style.removeProperty('transform');
        continue;
      }

      if (cfg.dock && cfg.dock !== 'default') el.setAttribute('data-retune-region-dock', cfg.dock);
      else el.removeAttribute('data-retune-region-dock');

      if (typeof cfg.widthPx === 'number' && cfg.widthPx > 0) {
        el.style.setProperty('width', `${cfg.widthPx}px`, 'important');
        document.documentElement.style.setProperty(`--retune-region-${r.id}-w`, `${cfg.widthPx}px`);
      }
      if (typeof cfg.heightPx === 'number' && cfg.heightPx > 0) {
        el.style.setProperty('height', `${cfg.heightPx}px`, 'important');
      } else {
        el.style.removeProperty('height');
      }
      if (typeof cfg.layerOrder === 'number' && Number.isFinite(cfg.layerOrder)) {
        el.style.setProperty('z-index', String(cfg.layerOrder), 'important');
      } else {
        el.style.removeProperty('z-index');
      }
      if (typeof cfg.dx === 'number' && typeof cfg.dy === 'number' && (cfg.dx !== 0 || cfg.dy !== 0)) {
        el.style.setProperty('transform', `translate3d(${cfg.dx}px, ${cfg.dy}px, 0)`, 'important');
      } else if (cfg.dock !== 'float') {
        el.style.removeProperty('transform');
      }
    }
    window.__retunePresentation?.syncRecoveryPill?.();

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
    window.__retuneContentVisibility?.applyConfig?.({
      safeMode: state.safeMode,
      ...(state.studioLayout?.contentVisibility || {})
    });
    window.__retunePresentation?.applyConfig?.({
      adapterId: state.adapterId,
      layoutPreset: state.layoutPreset,
      themeId: state.themeId,
      safeMode: state.safeMode,
      visualQuality: state.visualQuality,
      studioLayout: state.studioLayout,
      ...(state.presentation || {})
    });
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
      window.__retuneSetHtml?.(guides, `
        <div class="retune-studio-snap-zone" data-zone="left" style="left:8px;top:64px;bottom:84px;width:96px;"></div>
        <div class="retune-studio-snap-zone" data-zone="right" style="right:8px;top:64px;bottom:84px;width:96px;"></div>
        <div class="retune-studio-snap-zone" data-zone="top" style="left:120px;right:120px;top:8px;height:52px;"></div>
        <div class="retune-studio-snap-zone" data-zone="bottom" style="left:120px;right:120px;bottom:8px;height:68px;"></div>
      `);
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
      window.__retuneSetHtml?.(hud, `
        <span style="font-weight:700;color:#e85d2a;">RETUNE STUDIO</span>
        <span id="retune-hud-selected" style="color:#989ba3;">Click any region</span>
        <button type="button" id="retune-hud-picker">Pick Element</button>
        <button type="button" id="retune-hud-hide">Hide</button>
        <button type="button" id="retune-hud-layer-up" title="Bring Forward">Layer +</button>
        <button type="button" id="retune-hud-layer-down" title="Send Backward">Layer -</button>
        <button type="button" id="retune-hud-widen" title="Widen Region">+Width</button>
        <button type="button" id="retune-hud-reset-item" title="Reset Selected Region">Reset Item</button>
        <button type="button" id="retune-hud-undo">Undo</button>
        <button type="button" id="retune-hud-redo">Redo</button>
        <button type="button" id="retune-hud-reset">Reset All</button>
        <button type="button" id="retune-hud-done" class="is-primary">Done</button>
      `);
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
      hud.querySelector('#retune-hud-layer-up')?.addEventListener('click', () => {
        if (!selectedRegionId) return;
        pushUndoSnapshot();
        const r = state.studioLayout.regions[selectedRegionId] || {};
        state.studioLayout.regions[selectedRegionId] = { ...r, layerOrder: Math.min(200, (Number(r.layerOrder) || 35) + 5) };
        applyStudioRegionsAndRules();
        persistStudioLayout();
      });
      hud.querySelector('#retune-hud-layer-down')?.addEventListener('click', () => {
        if (!selectedRegionId) return;
        pushUndoSnapshot();
        const r = state.studioLayout.regions[selectedRegionId] || {};
        state.studioLayout.regions[selectedRegionId] = { ...r, layerOrder: Math.max(1, (Number(r.layerOrder) || 35) - 5) };
        applyStudioRegionsAndRules();
        persistStudioLayout();
      });
      hud.querySelector('#retune-hud-widen')?.addEventListener('click', () => {
        if (!selectedRegionId) return;
        pushUndoSnapshot();
        const r = state.studioLayout.regions[selectedRegionId] || {};
        const el = findRegionElement(getRegionDefinitions().find((x) => x.id === selectedRegionId) || {});
        const curW = Number(r.widthPx) || (el ? Math.round(el.getBoundingClientRect().width) : 260);
        state.studioLayout.regions[selectedRegionId] = { ...r, widthPx: Math.min(720, curW + 24) };
        applyStudioRegionsAndRules();
        persistStudioLayout();
      });
      hud.querySelector('#retune-hud-reset-item')?.addEventListener('click', () => resetRegion(selectedRegionId));
      hud.querySelector('#retune-hud-undo')?.addEventListener('click', () => studioUndo());
      hud.querySelector('#retune-hud-redo')?.addEventListener('click', () => studioRedo());
      hud.querySelector('#retune-hud-reset')?.addEventListener('click', () => studioReset());
      hud.querySelector('#retune-hud-done')?.addEventListener('click', () => toggleStudioMode(false));
    }
    updateStudioHudText();
  }

  function classifyStudioTarget(el) {
    if (!el || el.nodeType !== 1) return { kind: 'unknown', label: '' };
    const cvInfo = window.__retuneContentVisibility?.inspectCandidateElement?.(el);
    if (cvInfo?.protected) {
      return { kind: 'protected', label: 'Protected provider control / safety boundary' };
    }
    if (el.closest?.('#retune-canvas-rail, #retune-sovereign-deck, #retune-sovereign-panel')) {
      const ownId = el.closest('[id]')?.id || 'retune-component';
      return { kind: 'retune', label: `Retune Component (${ownId})` };
    }
    if (cvInfo && (cvInfo.category || el.closest?.('ytmusic-carousel-shelf-renderer, ytmusic-shelf-renderer, ytmusic-tastebuilder-shelf-renderer, ytmusic-item-section-renderer, ytmusic-chip-cloud-renderer'))) {
      return { kind: 'shelf', label: `Provider Shelf: ${cvInfo.label}`, shelfInfo: cvInfo };
    }
    const region = el.closest?.('[data-retune-region]');
    if (region) {
      return { kind: 'region', label: `Region: ${region.getAttribute('data-retune-region')}` };
    }
    return { kind: 'provider', label: `Provider Element (${el.tagName?.toLowerCase() || 'node'})` };
  }

  function updateStudioHudText(hoverInfo = null) {
    const label = document.getElementById('retune-hud-selected');
    const pickerBtn = document.getElementById('retune-hud-picker');
    if (label) {
      if (hoverInfo) {
        label.textContent = hoverInfo.label;
      } else {
        label.textContent = elementPickerActive
          ? 'Direct Select active: click shelf or element to hide (Protected items blocked)'
          : selectedRegionId
            ? `Region: ${selectedRegionId}`
            : 'Click or drag a region · Pick Element to hide shelves';
      }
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
      'click',
      (e) => {
        if (!studioActive || state.safeMode) return;
        if (e.target.closest?.(`#${HUD_ID}`)) return;
        // Never allow guest navigation or track clicks while Visual Studio editing is active
        e.preventDefault();
        e.stopPropagation();
      },
      true
    );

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
          const info = classifyStudioTarget(target);
          const inspectEl = info.shelfInfo?.element || target;
          const rect = inspectEl.getBoundingClientRect();
          box.style.display = 'block';
          box.style.left = `${rect.left}px`;
          box.style.top = `${rect.top}px`;
          box.style.width = `${rect.width}px`;
          box.style.height = `${rect.height}px`;
          box.setAttribute('data-retune-target-kind', info.kind);
          updateStudioHudText(info);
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
          const info = classifyStudioTarget(e.target);
          if (info.kind === 'protected') {
            updateStudioHudText({ label: 'Blocked: Ads, consent dialogs & Sign-In cannot be hidden' });
            return;
          }
          if (info.shelfInfo && info.shelfInfo.shelfId) {
            pushUndoSnapshot();
            if (!state.studioLayout.contentVisibility) {
              state.studioLayout.contentVisibility = { categories: {}, hiddenShelves: [] };
            }
            const hidden = Array.isArray(state.studioLayout.contentVisibility.hiddenShelves)
              ? state.studioLayout.contentVisibility.hiddenShelves
              : [];
            if (!hidden.some((s) => s.id === info.shelfInfo.shelfId)) {
              hidden.push({
                id: info.shelfInfo.shelfId,
                label: info.shelfInfo.label,
                route: info.shelfInfo.route,
                tagName: info.shelfInfo.tagName,
                hiddenAt: Date.now()
              });
            }
            state.studioLayout.contentVisibility.hiddenShelves = hidden;
            elementPickerActive = false;
            document.getElementById(PICKER_BOX_ID)?.style.setProperty('display', 'none');
            applyStudioRegionsAndRules();
            persistStudioLayout();
            updateStudioHudText({ label: `Hidden shelf: ${info.shelfInfo.label}` });
            return;
          }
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

  function resetRegion(regionId) {
    if (!regionId) return false;
    pushUndoSnapshot();
    if (state.studioLayout?.regions?.[regionId]) {
      delete state.studioLayout.regions[regionId];
    }
    applyStudioRegionsAndRules();
    persistStudioLayout();
    updateStudioHudText();
    return true;
  }

  function studioReset() {
    pushUndoSnapshot();
    state.studioLayout = {
      schemaVersion: 2,
      regions: {},
      elementRules: [],
      density: 'comfortable',
      canvas: {},
      contentVisibility: { categories: {}, hiddenShelves: [] }
    };
    selectedRegionId = null;
    applyStudioRegionsAndRules();
    persistStudioLayout();
    return true;
  }

  // --- Authoritative Audio Routing ---
  function applyUniversalAudioState(audioCfg, opts = {}) {
    if (!audioCfg || typeof audioCfg !== 'object') return { ok: false };
    state.audioState = audioCfg;
    ensureAudioSubscription();

    if (window.__retuneAudioEngine) {
      const res = opts.hydrateOnly
        ? window.__retuneAudioEngine.hydrateInitial(audioCfg, { source: opts.source || 'bootstrap' })
        : window.__retuneAudioEngine.applyState(audioCfg, { source: opts.source || 'retune-shell' });
      audioDrmBlocked = Boolean(res?.drmBlocked);
      return res;
    }

    if (window.__retuneAudioBridge && typeof window.__retuneAudioBridge.applyState === 'function') {
      return window.__retuneAudioBridge.applyState(audioCfg);
    }

    // Minimal speed-only fallback when runtime runs standalone without audio engine loaded
    const media = document.querySelector('video, audio');
    if (!media) return { ok: true, attached: false, drmBlocked: false };

    const effectiveSpeed = audioCfg.bypass ? 1.0 : Number(audioCfg.speed) || 1.0;
    const preservePitch = audioCfg.bypass ? true : audioCfg.preservesPitch !== false;
    try {
      if ('preservesPitch' in media) media.preservesPitch = preservePitch;
      if ('webkitPreservesPitch' in media) media.webkitPreservesPitch = preservePitch;
      media.playbackRate = Math.max(0.25, Math.min(audioCfg.extendedSpeedUnlocked ? 16 : 5, effectiveSpeed));
    } catch {
      // ignore media playbackRate rejections
    }
    return { ok: true, attached: false, drmBlocked: Boolean(media.mediaKeys) };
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
      audioDrmBlocked,
      audioEngine: window.__retuneAudioEngine?.getDiagnostics?.() || null
    };
    window.retuneApp?.reportDiagnostics?.(report);
    return report;
  }

  function ensureBoundedObserver() {
    const hasCustomLayout =
      studioActive ||
      Object.keys(state.studioLayout?.regions || {}).length > 0 ||
      (Array.isArray(state.studioLayout?.elementRules) && state.studioLayout.elementRules.length > 0);
    if (!hasCustomLayout || state.safeMode) {
      if (activeObserver) {
        activeObserver.disconnect();
        activeObserver = null;
        observerCount = 0;
      }
      return;
    }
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
      environment: nextCfg.environment !== undefined ? nextCfg.environment : state.environment,
      extensions: nextCfg.extensions || state.extensions
    };
    applyRootAttributes();
    applyThemeStylesheet();
    applyStudioRegionsAndRules();
    if (window.__retuneContentVisibility) {
      window.__retuneContentVisibility.applyConfig({
        safeMode: state.safeMode,
        ...(state.studioLayout?.contentVisibility || {})
      });
    }
    if (window.__retunePresentation) {
      window.__retunePresentation.applyConfig({
        adapterId: state.adapterId,
        layoutPreset: state.layoutPreset,
        themeId: state.themeId,
        safeMode: state.safeMode,
        visualQuality: state.visualQuality,
        studioLayout: state.studioLayout,
        ...(nextCfg.presentation || state.presentation || {})
      });
    }
    if (window.__retuneYouTubeExperience && state.adapterId === 'youtube') {
      window.__retuneYouTubeExperience.applyConfig({
        adapterId: state.adapterId,
        layoutPreset: state.layoutPreset,
        safeMode: state.safeMode
      });
    }
    const envActive = Boolean(!state.safeMode && state.environment?.enabled && state.environment?.presetId !== 'pure-oled');
    if (window.__retuneSceneEngine) {
      window.__retuneSceneEngine.applyConfig(state.environment || null, { safeMode: state.safeMode });
    }
    if (window.__retuneAtmosphere) {
      const atmCfg = (state.safeMode || envActive)
        ? { enabled: false }
        : (nextCfg.atmosphere || state.atmosphere || { enabled: false });
      window.__retuneAtmosphere.setConfig(atmCfg);
      if (atmCfg.enabled) window.__retuneAtmosphere.updateFromArtwork();
    }
    if (nextCfg.visualizerStyle && window.__retuneMediaUi?.setVisualizerStyle) {
      window.__retuneMediaUi.setVisualizerStyle(nextCfg.visualizerStyle);
    }
    ensureStudioHud();
    ensureAudioSubscription();
    if (nextCfg.audioState) {
      applyUniversalAudioState(nextCfg.audioState, {
        hydrateOnly: !nextCfg.audioExplicit,
        source: nextCfg.audioExplicit ? 'retune-shell' : 'bootstrap'
      });
    }
    if (nextCfg.resonanceConfig && window.__retuneAudioEngine?.applyResonanceConfig) {
      window.__retuneAudioEngine.applyResonanceConfig(nextCfg.resonanceConfig);
    }
    if (nextCfg.activeAudioMap !== undefined) {
      window.__retuneActiveAudioMap = nextCfg.activeAudioMap || null;
    }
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

  let formDirty = false;
  document.addEventListener(
    'input',
    (e) => {
      const t = e.target;
      if (!t) return;
      if (t.matches?.('textarea, [contenteditable="true"], input:not([type="search"]):not([type="checkbox"]):not([type="radio"])')) {
        if (!formDirty) {
          formDirty = true;
          window.retuneApp?.reportActivity?.({ formDirty: true });
        }
      }
    },
    true
  );
  window.addEventListener('beforeunload', () => {
    formDirty = false;
    window.retuneApp?.reportActivity?.({ formDirty: false });
  });

  function getActivitySnapshot() {
    const media = document.querySelectorAll('video, audio');
    let playingMedia = false;
    for (const el of media) {
      if (!el.paused && !el.ended) {
        playingMedia = true;
        break;
      }
    }
    return {
      playingMedia,
      formDirty,
      hasActiveCallOrStream: Boolean(document.querySelector('[data-webrtc-active], .call-active'))
    };
  }

  window.__retuneRuntime = {
    applyConfig,
    getActivitySnapshot,
    setLayoutPreset(presetId) {
      state.layoutPreset = presetId || 'original';
      applyRootAttributes();
      applyStudioRegionsAndRules();
      window.__retunePresentation?.applyConfig({
        adapterId: state.adapterId,
        layoutPreset: state.layoutPreset,
        themeId: state.themeId,
        safeMode: state.safeMode,
        visualQuality: state.visualQuality,
        studioLayout: state.studioLayout,
        ...(state.presentation || {})
      });
      if (state.adapterId === 'youtube') {
        window.__retuneYouTubeExperience?.applyConfig?.({
          adapterId: state.adapterId,
          layoutPreset: state.layoutPreset,
          safeMode: state.safeMode
        });
      }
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
    updateStudioCanvas(canvasPatch) {
      if (!canvasPatch || typeof canvasPatch !== 'object') return cloneLayout(state.studioLayout);
      pushUndoSnapshot();
      state.studioLayout.schemaVersion = 2;
      state.studioLayout.canvas = { ...(state.studioLayout.canvas || {}), ...canvasPatch };
      persistStudioLayout();
      return cloneLayout(state.studioLayout);
    },
    updateContentVisibility(cvPatch) {
      if (!cvPatch || typeof cvPatch !== 'object') return cloneLayout(state.studioLayout);
      pushUndoSnapshot();
      state.studioLayout.schemaVersion = 2;
      state.studioLayout.contentVisibility = { ...(state.studioLayout.contentVisibility || {}), ...cvPatch };
      persistStudioLayout();
      return cloneLayout(state.studioLayout);
    },
    toggleStudioMode,
    studioUndo,
    studioRedo,
    studioReset,
    resetRegion,
    applyAudioState: applyUniversalAudioState,
    runDiagnostics,
    enterSafeMode(flag = true) {
      state.safeMode = Boolean(flag);
      if (state.safeMode) studioActive = false;
      applyRootAttributes();
      applyThemeStylesheet();
      applyStudioRegionsAndRules();
      window.__retuneContentVisibility?.applyConfig({
        safeMode: state.safeMode,
        ...(state.studioLayout?.contentVisibility || {})
      });
      window.__retunePresentation?.applyConfig({
        adapterId: state.adapterId,
        layoutPreset: state.layoutPreset,
        themeId: state.themeId,
        safeMode: state.safeMode,
        visualQuality: state.visualQuality,
        studioLayout: state.studioLayout,
        ...(state.presentation || {})
      });
      if (state.adapterId === 'youtube') {
        window.__retuneYouTubeExperience?.applyConfig?.({
          adapterId: state.adapterId,
          layoutPreset: state.layoutPreset,
          safeMode: state.safeMode
        });
      }
      window.__retuneSceneEngine?.applyConfig?.(state.environment || null, { safeMode: state.safeMode });
      window.__retuneAtmosphere?.setConfig?.({ enabled: false });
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
      else if (cmd.type === 'studio-reset-region') resetRegion(cmd.payload?.regionId);
      else if (cmd.type === 'studio-update-region') window.__retuneRuntime.updateRegion(cmd.payload.regionId, cmd.payload.patch);
      else if (cmd.type === 'update-tokens' && cmd.payload) {
        pushUndoSnapshot();
        state.studioLayout.tokens = { ...(state.studioLayout.tokens || {}), ...cmd.payload };
        applyRootAttributes();
        persistStudioLayout();
      }
      else if (cmd.type === 'apply-audio') applyUniversalAudioState(cmd.payload);
      else if (cmd.type === 'apply-resonance') {
        if (window.__retuneAudioEngine?.applyResonanceConfig) {
          window.__retuneAudioEngine.applyResonanceConfig(cmd.payload);
        }
      }
      else if (cmd.type === 'set-active-audio-map') {
        window.__retuneActiveAudioMap = cmd.payload || null;
      }
      else if (cmd.type === 'run-diagnostics') runDiagnostics();
      else if (cmd.type === 'set-safe-mode') window.__retuneRuntime.enterSafeMode(cmd.payload?.safeMode);
      else if (cmd.type === 'mini-video-start') window.__retuneVideoBridge?.startStream?.(cmd.payload || {});
      else if (cmd.type === 'mini-video-stop') window.__retuneVideoBridge?.stopStream?.();
      else if (cmd.type === 'mini-video-signal') window.__retuneVideoBridge?.handleSignal?.(cmd.payload);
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
