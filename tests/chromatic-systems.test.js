'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const {
  BUILTIN_THEMES,
  COMPONENT_OVERRIDE_TARGETS,
  resolveTheme,
  compileThemeCss,
  compileComponentOverridesCss,
  computeContrastRatio,
  validatePalettePackage
} = require('../src/core/theme-engine');
const { ProfileManager } = require('../src/core/profile-manager');
const { WorkspaceStore } = require('../src/core/workspace-store');
const {
  makeDefaultVolumeControl,
  normalizeVolumeControl,
  makeDefaultLyricsAppearance,
  normalizeLyricsAppearance,
  makeDefaultMotionPrefs,
  normalizeMotionPrefs,
  makeDefaultStudioLayout
} = require('../src/core/layout-schema');

const ROOT = path.resolve(__dirname, '..');

function createMockElement(tagName, attrs = {}) {
  const attributes = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
  const children = [];
  const listeners = new Map();
  const classSet = new Set();
  const el = {
    tagName: String(tagName || 'DIV').toUpperCase(),
    isConnected: true,
    style: {
      setProperty(k, v) { this[k] = String(v); },
      getPropertyValue(k) { return this[k] || ''; },
      removeProperty(k) { delete this[k]; }
    },
    classList: {
      add(...names) { names.forEach((n) => classSet.add(n)); },
      remove(...names) { names.forEach((n) => classSet.delete(n)); },
      toggle(n, force) {
        if (force === undefined) {
          if (classSet.has(n)) { classSet.delete(n); return false; }
          classSet.add(n); return true;
        }
        if (force) classSet.add(n); else classSet.delete(n);
        return Boolean(force);
      },
      contains(n) { return classSet.has(n); }
    },
    children,
    textContent: '',
    innerText: '',
    innerHTML: '',
    getAttribute(k) { return attributes.has(k) ? attributes.get(k) : null; },
    setAttribute(k, v) {
      attributes.set(k, String(v));
      if (k === 'id') this.id = String(v);
    },
    removeAttribute(k) { attributes.delete(k); },
    hasAttribute(k) { return attributes.has(k); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt?.type) || []) fn(evt);
      return true;
    },
    click() {
      if (typeof this.onclick === 'function') this.onclick();
      this.dispatchEvent({ type: 'click' });
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const parts = String(sel).split(',').map((s) => s.trim()).filter(Boolean);
      const out = [];
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (parts.some((p) => {
            const s = p.includes(' ') ? p.split(/\s+/).pop() : p;
            if (s.startsWith('#')) return ch.id === s.slice(1) || ch.getAttribute('id') === s.slice(1);
            if (s.startsWith('.')) return ch.classList.contains(s.slice(1).split('.')[0]);
            return ch.tagName === s.toUpperCase();
          })) {
            out.push(ch);
          }
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
  };
  if (attributes.has('id')) el.id = attributes.get('id');
  return el;
}

function loadMediaSessionSandbox() {
  const code = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-media-session.js'), 'utf8');
  const rootEl = createMockElement('HTML');
  const bodyEl = createMockElement('BODY');
  rootEl.appendChild(bodyEl);
  const timers = [];

  const mockDocument = {
    documentElement: rootEl,
    body: bodyEl,
    head: createMockElement('HEAD'),
    hasFocus: () => false,
    getElementById(id) {
      const find = (n) => {
        if (n.id === id || n.getAttribute?.('id') === id) return n;
        for (const ch of n.children || []) {
          const hit = find(ch);
          if (hit) return hit;
        }
        return null;
      };
      return find(rootEl);
    },
    querySelector(sel) { return rootEl.querySelector(sel); },
    querySelectorAll(sel) { return rootEl.querySelectorAll(sel); },
    createElement(tag) { return createMockElement(tag); },
    addEventListener() {},
    removeEventListener() {}
  };

  const mockWindow = {
    location: { href: 'https://music.youtube.com/watch?v=test01', pathname: '/watch', search: '?v=test01' },
    document: mockDocument,
    addEventListener() {},
    removeEventListener() {},
    CustomEvent: class CustomEvent { constructor(t, i = {}) { this.type = t; this.detail = i.detail; } },
    MouseEvent: class MouseEvent { constructor(t, i = {}) { this.type = t; Object.assign(this, i); } },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} },
    requestAnimationFrame(fn) { const id = setTimeout(fn, 0); timers.push(id); return id; },
    setTimeout(fn, ms, ...a) { const id = setTimeout(fn, ms, ...a); timers.push(id); return id; },
    clearTimeout(id) { clearTimeout(id); },
    setInterval(fn, ms, ...a) { const id = setInterval(fn, ms, ...a); timers.push(id); return id; },
    clearInterval(id) { clearInterval(id); }
  };
  mockWindow.window = mockWindow;
  const ctx = vm.createContext({
    window: mockWindow,
    document: mockDocument,
    location: mockWindow.location,
    URL,
    URLSearchParams,
    setTimeout: mockWindow.setTimeout,
    clearTimeout: mockWindow.clearTimeout,
    setInterval: mockWindow.setInterval,
    clearInterval: mockWindow.clearInterval,
    requestAnimationFrame: mockWindow.requestAnimationFrame,
    CustomEvent: mockWindow.CustomEvent,
    MouseEvent: mockWindow.MouseEvent,
    MutationObserver: mockWindow.MutationObserver,
    console
  });
  vm.runInContext(code, ctx);
  return {
    win: mockWindow,
    bodyEl,
    cleanup: () => timers.forEach((id) => { try { clearTimeout(id); clearInterval(id); } catch {} })
  };
}

test('CHR-001: Authoritative volume stability rejects loudness-normalized video.volume drift, preserves mute level & bounds provenance', () => {
  const { win, bodyEl, cleanup } = loadMediaSessionSandbox();
  try {
    let mpVol = 85;
    let mpMuted = false;
    const moviePlayer = createMockElement('DIV', { id: 'movie_player' });
    moviePlayer.getVolume = () => mpVol;
    moviePlayer.setVolume = (v) => { mpVol = Math.max(0, Math.min(100, Math.round(v))); };
    moviePlayer.isMuted = () => mpMuted;
    moviePlayer.mute = () => { mpMuted = true; };
    moviePlayer.unMute = () => { mpMuted = false; };

    const video = createMockElement('VIDEO');
    video.volume = 0.42; // Simulated YouTube Music Stats-for-Nerds loudness normalization (-7.5dB)
    video.muted = false;
    video.paused = false;

    const pbBar = createMockElement('YTMUSIC-PLAYER-BAR');
    const titleEl = createMockElement('YT-FORMATTED-STRING');
    titleEl.classList.add('title');
    titleEl.textContent = 'Normalized Song';
    pbBar.appendChild(titleEl);

    bodyEl.appendChild(moviePlayer);
    bodyEl.appendChild(pbBar);
    bodyEl.appendChild(video);

    const ms = win.__retuneMediaSession;
    assert.ok(ms && ms.version >= 2);
    assert.equal(ms.isVolumeProvenanceEnabled(), false, 'Provenance must be strictly opt-in OFF by default');

    ms.setVolumeProvenanceEnabled(true);
    const snap1 = ms.refresh();
    assert.equal(snap1.volume, 85, 'Configured movie_player volume (85%) takes precedence over loudness-normalized video.volume (42%)');
    assert.equal(snap1.muted, false);

    // Mute and unmute must restore configured 85%, never collapsing to normalized 42% or 0%
    ms.dispatchCommand('mute', undefined, { source: 'deck-popover' });
    assert.equal(mpMuted, true);
    const snapMuted = ms.refresh();
    assert.equal(snapMuted.muted, true);
    assert.equal(snapMuted.volume, 85, 'Pre-mute configured volume preserved while muted');

    ms.dispatchCommand('mute', undefined, { source: 'deck-popover' });
    assert.equal(mpMuted, false);
    assert.equal(mpVol, 85);

    // Simulate subsequent loudness change on video element while movie_player stays 85%
    video.volume = 0.31;
    const snap2 = ms.refresh();
    assert.equal(snap2.volume, 85);

    // Bounded ring buffer test (250 events capped <= 200)
    for (let i = 0; i < 230; i++) {
      ms._debugHelpers.recordVolumeProvenance({
        prevVolume: 85,
        nextVolume: 85,
        rawMediaVolumePct: i % 100,
        providerVolumePct: 85,
        source: 'provider-loudness-normalization',
        reason: `synthetic-${i}`
      });
    }
    const prov = ms.getVolumeProvenance();
    assert.equal(ms.isVolumeProvenanceEnabled(), true);
    assert.ok(prov.length <= 200, `Ring buffer must stay bounded <= 200, got ${prov.length}`);
    assert.ok(prov.some((e) => e.source === 'provider-loudness-normalization'));
  } finally {
    cleanup();
  }
});

test('CHR-002..007: Fullscreen Lyrics opaque surface modes, unclipped Resume Sync, Search focus & zero Canvas bottom mask', () => {
  const mediaCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-media-design.css'), 'utf8');
  const presCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation.css'), 'utf8');
  const layoutsCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');
  const presJs = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation-engine.js'), 'utf8');
  const contentJs = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');

  // CHR-002 & CHR-003 & CHR-004: Opaque neutral backdrop, 3 surface modes, Deck not obstructed in canvas/immersive
  assert.match(mediaCss, /#ytm-cyber-lyrics-overlay[\s\S]*background:\s*var\(--rt-lyrics-bg,\s*var\(--rt-surface-primary,\s*#0b0b0d\)\)/);
  assert.match(mediaCss, /data-lyrics-surface-mode="canvas"/);
  assert.match(mediaCss, /data-lyrics-surface-mode="immersive"/);
  assert.match(mediaCss, /data-lyrics-surface-mode="fullscreen"/);
  assert.match(mediaCss, /html\[data-retune-lyrics-open="true"\][^\n]*#browse-page[\s\S]*visibility:\s*hidden/);
  assert.match(contentJs, /data-lyrics-surface-mode/);
  assert.match(contentJs, /toggleLyricsOverlay/);

  // CHR-005: Unclipped horizontally centered Resume Sync pill
  const resyncIdx = mediaCss.indexOf('.ytm-lyrics-resync-pill');
  assert.ok(resyncIdx !== -1);
  const resyncBlock = mediaCss.slice(resyncIdx, resyncIdx + 420);
  assert.match(resyncBlock, /left:\s*50%/);
  assert.match(resyncBlock, /transform:\s*translateX\(-50%\)/);
  assert.match(resyncBlock, /width:\s*max-content/);

  // CHR-006: Rail Search closes Lyrics/Stage and focuses search box cleanly
  assert.match(presJs, /function focusProviderSearch\(\)/);
  assert.match(presJs, /toggleLyricsOverlay\?\.\(false\)/);
  assert.match(layoutsCss, /\.rt-search-focus-pulse/);

  // CHR-007: Unwanted #retune-canvas-bottom-mask creation removed (only defensive .remove() cleanup remains)
  assert.doesNotMatch(presJs, /mask\.id\s*=\s*['"]retune-canvas-bottom-mask['"]|id\s*=\s*['"]retune-canvas-bottom-mask['"]/);
  assert.doesNotMatch(presCss, /(^|\n)\s*#retune-canvas-bottom-mask\s*\{/);
});

test('CHR-008 & CHR-009: Chromatic Champagne Noir palette, contrast, reversible migrations & zero cyan default leakage', () => {
  for (const id of ['champagne', 'platinum', 'obsidian', 'ivory', 'crimson', 'amethyst', 'custom']) {
    assert.ok(BUILTIN_THEMES[id], `Missing Chromatic palette: ${id}`);
    const t = BUILTIN_THEMES[id].tokens;
    const textRatio = computeContrastRatio(t.textPrimary, t.surfacePrimary);
    assert.ok(textRatio >= 4.5, `${id} primary text contrast ${textRatio} must meet WCAG AA >= 4.5`);
  }
  assert.equal(BUILTIN_THEMES.champagne.tokens.bg, '#000000');
  assert.equal(BUILTIN_THEMES.champagne.tokens.accent, '#d8b66a');
  assert.equal(BUILTIN_THEMES.champagne.tokens.accentBright, '#f3dda4');

  // Verify zero default #00e5ff / #00f3ff / #38bdf8 fallbacks in active shell/runtime styles
  const filesToAudit = [
    path.join(ROOT, 'src', 'desktop', 'shell', 'tokens.css'),
    path.join(ROOT, 'src', 'desktop', 'shell', 'components.css'),
    path.join(ROOT, 'src', 'desktop', 'mini-player.html'),
    path.join(ROOT, 'src', 'runtime', 'retune-presentation.css'),
    path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'),
    path.join(ROOT, 'src', 'runtime', 'retune-media-design.css')
  ];
  for (const fp of filesToAudit) {
    const css = fs.readFileSync(fp, 'utf8');
    assert.doesNotMatch(css, /#00e5ff|#00f3ff|#38bdf8/i, `Default cyan hex leaked into ${path.basename(fp)}`);
  }

  // Motion tokens crisp <= 240ms and independent of audio presets
  const mot = normalizeMotionPrefs({});
  assert.ok(mot.hoverMs <= 120 && mot.pressMs <= 100 && mot.popoverMs <= 180 && mot.railMs <= 220 && mot.stageMs <= 260);
  const tokensCss = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'tokens.css'), 'utf8');
  assert.match(tokensCss, /--rt-motion-press:\s*75ms/);
  assert.match(tokensCss, /--rt-motion-popover:\s*145ms/);
  assert.match(tokensCss, /--rt-dur-slow:\s*240ms/);

  // Reversible migration: untouched legacy defaults -> champagne; explicit choices preserved
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-chroma-mig-'));
  try {
    fs.writeFileSync(path.join(tmp, 'retune-workspaces.json'), JSON.stringify({
      schema: 'retune.workspaces.v1',
      prefs: { shellTheme: 'oled-cyan' },
      activeWorkspaceId: 'main',
      workspaces: [{ id: 'main', name: 'Main Workspace', tabs: [], activeTabId: null }]
    }));
    const ws1 = new WorkspaceStore(tmp);
    assert.equal(ws1.getSnapshot().prefs.shellTheme, 'champagne');
    assert.equal(ws1.getSnapshot().prefs.chromaticMigrated, true);

    // Explicit oled-violet user choice is preserved
    const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-chroma-keep-'));
    try {
      fs.writeFileSync(path.join(tmp2, 'retune-workspaces.json'), JSON.stringify({
        schema: 'retune.workspaces.v1',
        prefs: { shellTheme: 'oled-violet' },
        activeWorkspaceId: 'main',
        workspaces: [{ id: 'main', name: 'Main Workspace', tabs: [], activeTabId: null }]
      }));
      const ws2 = new WorkspaceStore(tmp2);
      assert.equal(ws2.getSnapshot().prefs.shellTheme, 'oled-violet');
    } finally {
      fs.rmSync(tmp2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CHR-010: Per-app customization isolation, bounded Component Overrides, palette validation & resetTokens merge fix', () => {
  assert.ok(COMPONENT_OVERRIDE_TARGETS.includes('playbackDeck'));
  assert.ok(COMPONENT_OVERRIDE_TARGETS.includes('volumeControl'));

  const valid = validatePalettePackage({
    schema: 'retune.palette.v1',
    name: 'Studio Gold',
    baseThemeId: 'champagne',
    tokens: { accent: '#e5c158', bg: '#050507' }
  });
  assert.equal(valid.valid, true);

  const xss = validatePalettePackage({
    schema: 'retune.palette.v1',
    name: 'Bad',
    tokens: { accent: 'red; <script>alert(1)</script>' }
  });
  assert.equal(xss.valid, false);

  const compCss = compileComponentOverridesCss({
    playbackDeck: { bg: '#111115', heightPx: 999, radiusPx: 12 },
    playbackButtons: { accent: '#d8b66a', sizePx: 10 },
    lyrics: { fontSizePx: 28, scrimOpacity: 0.92 }
  }, false);
  assert.match(compCss, /height:\s*124px !important/); // Clamped <= 124
  assert.match(compCss, /width:\s*32px !important/);  // Clamped >= 32
  assert.match(compCss, /--rt-lyrics-font-size:\s*28px/);
  assert.match(compCss, /#retune-sovereign-deck \.rt-deck-play-btn[\s\S]*visibility:\s*visible !important/);
  assert.equal(compileComponentOverridesCss({ playbackDeck: { bg: '#111' } }, true), '', 'Safe Mode suppresses overrides');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-chroma-apps-'));
  try {
    const pm = new ProfileManager(tmp);
    const ytm = pm.ensureDefaultProfile({ id: 'youtube-music', name: 'YouTube Music', adapterId: 'youtube-music' });
    const yt = pm.ensureDefaultProfile({ id: 'youtube', name: 'YouTube', adapterId: 'youtube' });
    assert.equal(ytm.portable.themeId, 'champagne');
    assert.equal(yt.portable.themeId, 'champagne');

    // Customize YTM only; YouTube stays untouched
    pm.updatePortableConfig(ytm.id, { themeId: 'crimson', themeTokens: { accent: '#ff0044' } });
    pm.updateComponentOverrides('youtube-music', { playbackDeck: { radiusPx: 18 } });
    assert.equal(pm.getActiveProfileForApp('youtube-music').portable.themeId, 'crimson');
    assert.equal(pm.getActiveProfileForApp('youtube').portable.themeId, 'champagne');
    assert.deepEqual(pm.getActiveProfileForApp('youtube').portable.componentOverrides, {});

    // replaceThemeTokens clears custom token overrides cleanly
    pm.updatePortableConfig(ytm.id, { themeId: 'platinum', replaceThemeTokens: true, themeTokens: {} });
    assert.deepEqual(pm.getActiveProfileForApp('youtube-music').portable.themeTokens, {});

    // Saved Palettes CRUD + applyPaletteGlobally
    const saved = pm.saveCustomPalette({ name: 'Midnight Gold', baseThemeId: 'champagne', tokens: { accent: '#e7c97a' } });
    const dup = pm.duplicateSavedPalette(saved.id, 'Midnight Gold II');
    pm.renameSavedPalette(dup.id, 'Renamed Gold');
    assert.equal(pm.listSavedPalettes().length, 2);
    const exported = pm.exportSavedPalette(dup.id);
    assert.equal(exported.schema, 'retune.palette.v1');
    pm.applyPaletteGlobally('amethyst', { accent: '#b794f4' });
    assert.equal(pm.getActiveProfileForApp('youtube-music').portable.themeId, 'amethyst');
    assert.equal(pm.getActiveProfileForApp('youtube').portable.themeId, 'amethyst');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CHR-011 & CHR-012: Liquid Volume schema defaults/clamping, SVG uniqueness & tabular stability', () => {
  const vcDef = makeDefaultVolumeControl();
  assert.equal(vcDef.mode, 'popover');
  assert.equal(vcDef.liquidIcon, true);
  assert.equal(vcDef.showPercentage, false);
  assert.equal(vcDef.percentagePlacement, 'below');
  assert.equal(vcDef.popoverOrientation, 'vertical');
  assert.equal(vcDef.wheelStep, 5);

  const vcNorm = normalizeVolumeControl({ mode: 'inline', wheelStep: 99, iconSizePx: 4, popoverHeightPx: 999 });
  assert.equal(vcNorm.mode, 'inline');
  assert.equal(vcNorm.wheelStep, 15);
  assert.equal(vcNorm.iconSizePx, 16);
  assert.equal(vcNorm.popoverHeightPx, 240);

  const presCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation.css'), 'utf8');
  assert.match(presCss, /\.rt-vol-pct[\s\S]*font-variant-numeric:\s*tabular-nums/);
  assert.match(presCss, /\.rt-vol-pct[\s\S]*min-width:\s*34px/);

  // Ensure Deck, Mini Player, and Studio Preview use distinct SVG gradient & clip IDs so defs never collide
  const presJs = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation-engine.js'), 'utf8');
  const miniHtml = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'mini-player.html'), 'utf8');
  const shellJs = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'shell.js'), 'utf8');
  assert.match(presJs, /id="rt-liquid-vol-grad"/);
  assert.match(miniHtml, /id="mini-liquid-vol-grad"/);
  assert.match(shellJs, /id="studio-vol-grad"/);
});
