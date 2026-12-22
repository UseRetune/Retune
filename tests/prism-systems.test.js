'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const {
  VALID_SHELF_HEADER_LAYOUTS,
  VALID_VISUALIZER_STYLES,
  makeDefaultStageConfig,
  normalizeStageConfig,
  makeDefaultCanvasConfig,
  normalizeCanvasConfig
} = require('../src/core/layout-schema');
const {
  ENVIRONMENT_PRESETS,
  makeDefaultEnvironmentConfig,
  normalizeEnvironmentConfig
} = require('../src/core/environment-schema');
const {
  TAB_STYLES,
  DEFAULT_PREFS,
  WorkspaceStore
} = require('../src/core/workspace-store');

const ROOT = path.resolve(__dirname, '..');

function loadVmRuntime(filePath, extraWindow = {}, customDoc = {}) {
  const code = fs.readFileSync(filePath, 'utf8');
  const attrs = new Map();
  const rootEl = {
    style: {
      setProperty(k, v) { this[k] = String(v); },
      getPropertyValue(k) { return this[k] || ''; },
      removeProperty(k) { delete this[k]; }
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    hasAttribute(k) { return attrs.has(k); },
    dataset: {}
  };
  const winListeners = new Map();
  const docListeners = new Map();
  const doc = {
    documentElement: rootEl,
    body: null,
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    createElement(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        style: { setProperty() {} },
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        setAttribute() {},
        getAttribute: () => null,
        addEventListener() {},
        appendChild() {},
        querySelector: () => null,
        querySelectorAll: () => [],
        dataset: {}
      };
    },
    ...customDoc
  };
  const windowObj = {
    innerWidth: 1440,
    innerHeight: 900,
    location: { pathname: '/', origin: 'https://music.youtube.com', search: '', hash: '' },
    history: { pushState() {} },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent() { return true; },
    CustomEvent: function CustomEvent(type, init = {}) { this.type = type; this.detail = init.detail; },
    PopStateEvent: function PopStateEvent(type) { this.type = type; },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    matchMedia: () => ({ matches: false }),
    ...extraWindow
  };
  const sandbox = {
    window: windowObj,
    document: doc,
    location: windowObj.location,
    history: windowObj.history,
    CustomEvent: windowObj.CustomEvent,
    PopStateEvent: windowObj.PopStateEvent,
    MutationObserver: function MutationObserver() { return { observe() {}, disconnect() {} }; },
    getComputedStyle: () => ({ getPropertyValue: () => '#d8b66a' }),
    requestAnimationFrame: windowObj.requestAnimationFrame,
    cancelAnimationFrame: windowObj.cancelAnimationFrame,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval,
    URL,
    URLSearchParams,
    console
  };
  windowObj.window = windowObj;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: filePath });
  return { window: windowObj, document: doc, rootEl };
}

test('PRISM-001 & PRISM-002: Navigation Sovereignty prevents Stage hijacking on cold boot, Rail browse, and track advance', () => {
  const { window } = loadVmRuntime(path.join(ROOT, 'src/runtime/retune-presentation-engine.js'));
  const api = window.__retunePresentation;
  assert.ok(api, 'window.__retunePresentation should register cleanly');

  // 1. Cold boot with historical persisted stage.open: true MUST NOT trap the user in Stage
  api.applyConfig({
    adapterId: 'youtube-music',
    layoutPreset: 'retune-canvas',
    safeMode: false,
    studioLayout: {
      canvas: { playbackPresentation: 'retune-now-playing' },
      stage: { open: true }
    }
  });
  let state = api.getState();
  assert.equal(state.stage.open, false, 'Cold boot must keep stageOpenRuntime false');
  assert.equal(state.coordinator.destination, 'browse');

  // 2. Explicit Stage open works, and returning to browse marks explicit browse exit
  assert.equal(api.openNowPlaying(), true);
  state = api.getState();
  assert.equal(state.stage.open, true);
  assert.equal(state.coordinator.destination, 'stage');

  assert.equal(api.goBrowse(), false);
  state = api.getState();
  assert.equal(state.stage.open, false);
  assert.equal(state.coordinator.destination, 'browse');
  assert.equal(state.coordinator.hasExplicitBrowseExit, true);

  // 3. Stale IPC config echo with stage.open: true right after explicit browse MUST NOT reopen Stage
  api.applyConfig({
    adapterId: 'youtube-music',
    layoutPreset: 'retune-canvas',
    safeMode: false,
    studioLayout: {
      canvas: { playbackPresentation: 'retune-now-playing' },
      stage: { open: true }
    }
  });
  assert.equal(api.getState().stage.open, false, 'Delayed/stale IPC echo must not hijack user back to Stage');
});

test('PRISM-002, PRISM-004, PRISM-005 & PRISM-006: Layout schema defaults & Canvas surface CSS contracts', () => {
  const defCanvas = makeDefaultCanvasConfig();
  assert.equal(defCanvas.playbackPresentation, 'stay-in-browse');
  assert.equal(defCanvas.shelfHeaderLayout, 'grouped-right');
  assert.ok(VALID_SHELF_HEADER_LAYOUTS.has('grouped-right'));
  assert.ok(VALID_SHELF_HEADER_LAYOUTS.has('inline-title'));
  assert.equal(normalizeCanvasConfig({ shelfHeaderLayout: 'inline-title' }).shelfHeaderLayout, 'inline-title');
  assert.equal(normalizeCanvasConfig({ shelfHeaderLayout: 'invalid' }).shelfHeaderLayout, 'grouped-right');

  const defStage = makeDefaultStageConfig();
  assert.equal(defStage.visualizerStyle, 'bars');
  for (const mode of ['bars', 'radial', 'oscilloscope', 'waveform']) {
    assert.ok(VALID_VISUALIZER_STYLES.has(mode));
    assert.equal(normalizeStageConfig({ visualizerStyle: mode }).visualizerStyle, mode);
  }
  assert.equal(normalizeStageConfig({ visualizerStyle: 'invalid' }).visualizerStyle, 'bars');

  const layoutsCss = fs.readFileSync(path.join(ROOT, 'src/runtime/retune-layouts.css'), 'utf8');
  const presCss = fs.readFileSync(path.join(ROOT, 'src/runtime/retune-presentation.css'), 'utf8');

  // PRISM-002: native /watch off-screen rule must apply across retune-canvas without requiring data-retune-stage-open="true"
  assert.match(layoutsCss, /\[data-retune-layout="retune-canvas"\]:not\(\[data-retune-watch-presentation="native-player"\]\):not\(\[data-retune-safe-mode="true"\]\)\s*ytmusic-player-page/);
  assert.doesNotMatch(layoutsCss, /\[data-retune-layout="retune-canvas"\]\[data-retune-stage-open="true"\]:not\(\[data-retune-watch-presentation="native-player"\]\)/);

  // PRISM-004 & PRISM-005: bottom slab suppressed, --rt-canvas-bottom unified, GPU compositor isolation present
  assert.match(layoutsCss, /#player-bar-background/);
  assert.match(layoutsCss, /--rt-canvas-bottom:/);
  assert.match(layoutsCss, /isolation:\s*isolate\s*!important/);
  assert.match(layoutsCss, /contain:\s*layout paint style\s*!important/);
  assert.match(presCss, /bottom:\s*var\(--rt-canvas-bottom/);

  // PRISM-006: grouped-right vs inline-title shelf headers
  assert.match(layoutsCss, /\[data-retune-shelf-header="grouped-right"\][^\{]*#button-group[^\{]*\{\s*margin-left:\s*auto\s*!important;/);
  assert.match(layoutsCss, /\[data-retune-shelf-header="inline-title"\][^\{]*#button-group[^\{]*\{\s*margin-left:\s*0\s*!important;/);
});

test('PRISM-003: Media Session extracts genuine provider links & rejects javascript URLs and ads', () => {
  const { window } = loadVmRuntime(path.join(ROOT, 'src/runtime/retune-media-session.js'));
  const helpers = window.__retuneMediaSession?._debugHelpers;
  assert.ok(helpers, 'retune-media-session helpers should be exposed');

  assert.equal(helpers.sanitizeProviderHref('/channel/UC123'), '/channel/UC123');
  assert.equal(helpers.sanitizeProviderHref('https://music.youtube.com/browse/MPREb_abc'), '/browse/MPREb_abc');
  assert.equal(helpers.sanitizeProviderHref('javascript:alert(1)'), '');
  assert.equal(helpers.sanitizeProviderHref('data:text/html,hi'), '');
  assert.equal(helpers.classifyHrefKind('/channel/UC123'), 'artist');
  assert.equal(helpers.classifyHrefKind('/browse/MPREb_abc'), 'album');
  assert.equal(helpers.classifyHrefKind('/playlist?list=PL123'), 'playlist');

  const fakeByline = {
    querySelectorAll: () => [
      { getAttribute: () => '/channel/UC_ART1', textContent: 'Daft Punk' },
      { getAttribute: () => '/browse/MPREb_DISCOVERY', textContent: 'Discovery' },
      { getAttribute: () => 'javascript:void(0)', textContent: 'XSS' }
    ]
  };
  const fakeTitle = {
    tagName: 'YT-FORMATTED-STRING',
    querySelector: () => ({ getAttribute: () => '/watch?v=abcd1234', textContent: 'Digital Love' })
  };
  const fakePbBar = {
    querySelector(sel) {
      if (sel.includes('.byline')) return fakeByline;
      if (sel.includes('.title')) return fakeTitle;
      return null;
    }
  };

  const links = JSON.parse(JSON.stringify(helpers.extractMediaLinks(fakePbBar, null, false)));
  assert.equal(links.trackHref, '/watch?v=abcd1234');
  assert.deepEqual(links.artists, [{ name: 'Daft Punk', href: '/channel/UC_ART1' }]);
  assert.deepEqual(links.album, { name: 'Discovery', href: '/browse/MPREb_DISCOVERY' });

  const adLinks = JSON.parse(JSON.stringify(helpers.extractMediaLinks(fakePbBar, null, true)));
  assert.deepEqual(adLinks, { trackHref: '', artists: [], album: null, playlist: null });
});

test('PRISM-007 & PRISM-010: WorkspaceStore inverted tabs, clamping, and firstRunCompleted fresh vs migrated behavior', () => {
  assert.deepEqual(TAB_STYLES, ['inverted', 'classic', 'floating', 'minimal', 'custom']);
  assert.equal(DEFAULT_PREFS.chrome.tabStyle, 'inverted');

  const cleanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-prism-clean-'));
  const cleanStore = new WorkspaceStore(cleanDir);
  assert.equal(cleanStore.getSnapshot().prefs.chrome.tabStyle, 'inverted');
  assert.equal(cleanStore.getSnapshot().prefs.firstRunCompleted, false);

  const updated = cleanStore.updatePrefs({
    chrome: { tabStyle: 'custom', tabHeightPx: 99, tabMinWidthPx: 200, tabMaxWidthPx: 140 },
    firstRunCompleted: true
  });
  assert.equal(updated.chrome.tabStyle, 'custom');
  assert.equal(updated.chrome.tabHeightPx, 40);
  assert.equal(updated.chrome.tabMaxWidthPx, updated.chrome.tabMinWidthPx);
  assert.equal(updated.firstRunCompleted, true);

  // Migrated workspace without firstRunCompleted key MUST skip First-Run Welcome modal
  const migDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-prism-mig-'));
  fs.writeFileSync(path.join(migDir, 'retune-workspaces.json'), JSON.stringify({
    schema: 'retune.workspaces.v1',
    prefs: { shellTheme: 'champagne' },
    activeWorkspaceId: 'main',
    workspaces: [{ id: 'main', name: 'Main Workspace', tabs: [], activeTabId: null, splitView: { enabled: false }, tabGroups: [], recentlyClosed: [] }]
  }));
  const migStore = new WorkspaceStore(migDir);
  assert.equal(migStore.getSnapshot().prefs.firstRunCompleted, true);

  const shellCss = fs.readFileSync(path.join(ROOT, 'src/desktop/shell/shell.css'), 'utf8');
  assert.match(shellCss, /html\[data-tab-style="inverted"\] #chrome-bar \.tab-item/);

  fs.rmSync(cleanDir, { recursive: true, force: true });
  fs.rmSync(migDir, { recursive: true, force: true });
});

test('PRISM-008 & PRISM-009: New environments remain opt-in, default Pure OLED stays disabled, and zero transition:all in CSS', () => {
  const defEnv = makeDefaultEnvironmentConfig();
  assert.equal(defEnv.enabled, false);
  assert.equal(defEnv.presetId, 'pure-oled');

  for (const id of ['spectral-bloom', 'aurora-glass', 'liquid-spectrum']) {
    assert.ok(Boolean(ENVIRONMENT_PRESETS[id]), `Missing environment preset ${id}`);
    const norm = normalizeEnvironmentConfig({ enabled: true, presetId: id });
    assert.equal(norm.presetId, id);
    assert.equal(norm.enabled, true);
  }

  const cssFiles = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.css')) cssFiles.push(full);
    }
  }
  walk(path.join(ROOT, 'src'));
  assert.ok(cssFiles.length >= 4);
  for (const cssPath of cssFiles) {
    const raw = fs.readFileSync(cssPath, 'utf8');
    const codeOnly = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(codeOnly, /transition\s*:\s*all\b/i, `Forbidden transition:all in ${path.relative(ROOT, cssPath)}`);
  }
});

test('PRISM-010: v0.0.1 version parity, zero hardcoded user paths, and release hygiene files exist', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const cargo = fs.readFileSync(path.join(ROOT, 'native/retune-core/Cargo.toml'), 'utf8');

  assert.equal(pkg.version, '0.0.1');
  assert.equal(lock.version, '0.0.1');
  assert.equal(lock.packages[''].version, '0.0.1');
  assert.match(cargo, /^version\s*=\s*"0\.0\.1"/m);
  assert.equal(pkg.license, 'MIT');
  assert.match(cargo, /^license\s*=\s*"MIT"/m);

  for (const reqFile of [
    'LICENSE',
    'PRIVACY.md',
    'THIRD_PARTY_NOTICES.md',
    'FREEDOM.md',
    'ARCHITECTURE.md',
    'CHANGELOG.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'COMMUNITY.md',
    'README.md',
    '.gitattributes',
    '.github/workflows/ci.yml',
    '.github/workflows/release.yml',
    '.github/ISSUE_TEMPLATE/bug_report.md',
    '.github/ISSUE_TEMPLATE/feature_request.md',
    '.github/PULL_REQUEST_TEMPLATE.md'
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, reqFile)), `Missing release file: ${reqFile}`);
  }

  for (const scanDir of ['src', 'scripts']) {
    const stack = [path.join(ROOT, scanDir)];
    while (stack.length > 0) {
      const cur = stack.pop();
      for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
        const p = path.join(cur, ent.name);
        if (ent.isDirectory()) stack.push(p);
        else if (/\.(js|mjs|cjs|ts|html|css)$/i.test(ent.name)) {
          const text = fs.readFileSync(p, 'utf8');
          assert.doesNotMatch(text, /[A-Za-z]:[/\\]{1,2}Users[/\\]{1,2}pizza/i, `Personal path found in ${path.relative(ROOT, p)}`);
        }
      }
    }
  }
});
