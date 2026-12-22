'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { WorkspaceStore, DEFAULT_PREFS } = require('../src/core/workspace-store');
const { ThemeEngine, BUILTIN_THEMES } = require('../src/core/theme-engine');
const YOUTUBE_MUSIC_ADAPTER = require('../src/adapters/youtube-music');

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
    shadowRoot: null,
    getAttribute(k) { return attributes.has(k) ? attributes.get(k) : null; },
    setAttribute(k, v) { attributes.set(k, String(v)); },
    removeAttribute(k) { attributes.delete(k); },
    hasAttribute(k) { return attributes.has(k); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      const fns = listeners.get(evt?.type);
      if (fns) for (const fn of fns) fn(evt);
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
          if (parts.some((p) => matchesSimpleSelector(ch, p))) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
  };
  return el;
}

function matchesSimpleSelector(el, sel) {
  if (!el || !sel) return false;
  const s = sel.trim();
  if (s.includes(' ')) {
    // Handle direct/descendant patterns used in media session (e.g. "ytmusic-like-button-renderer button[aria-label*='Like' i]")
    const tokens = s.split(/\s+/);
    const tail = tokens[tokens.length - 1];
    return matchesSimpleSelector(el, tail);
  }
  if (s === 'button:not([disabled])') {
    return el.tagName === 'BUTTON' && !el.hasAttribute('disabled');
  }
  if (s.startsWith('#')) {
    return el.id === s.slice(1) || el.getAttribute('id') === s.slice(1);
  }
  if (s.startsWith('.')) {
    const cls = s.slice(1).split('.')[0];
    return el.classList.contains(cls) || String(el.className || '').split(/\s+/).includes(cls);
  }
  if (s.includes('.')) {
    const [tag, cls] = s.split('.');
    return (!tag || el.tagName === tag.toUpperCase()) && el.classList.contains(cls);
  }
  const tagUpper = s.toUpperCase();
  return el.tagName === tagUpper;
}

function loadScriptInSandbox(relPath, extraGlobals = {}) {
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const rootEl = createMockElement('HTML');
  const bodyEl = createMockElement('BODY');
  rootEl.appendChild(bodyEl);
  const windowListeners = new Map();
  const docListeners = new Map();
  const createdTimers = [];

  const mockDocument = {
    documentElement: rootEl,
    body: bodyEl,
    head: createMockElement('HEAD'),
    hidden: false,
    visibilityState: 'visible',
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
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
    dispatchEvent(evt) {
      for (const fn of docListeners.get(evt?.type) || []) fn(evt);
    },
    ...(extraGlobals.documentOverrides || {})
  };

  const mockWindow = {
    location: { href: 'https://music.youtube.com/watch?v=abc123', pathname: '/watch' },
    document: mockDocument,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { windowListeners.get(type)?.delete(fn); },
    dispatchEvent(evt) {
      for (const fn of windowListeners.get(evt?.type) || []) fn(evt);
    },
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    },
    MouseEvent: class MouseEvent {
      constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
    },
    MutationObserver: class MutationObserver {
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    setTimeout(fn, ms, ...args) {
      const id = setTimeout(fn, ms, ...args);
      createdTimers.push({ type: 'timeout', ms, id });
      return id;
    },
    clearTimeout(id) { clearTimeout(id); },
    setInterval(fn, ms, ...args) {
      const id = setInterval(fn, ms, ...args);
      createdTimers.push({ type: 'interval', ms, id });
      return id;
    },
    clearInterval(id) { clearInterval(id); },
    ...extraGlobals
  };
  mockWindow.window = mockWindow;

  vm.runInNewContext(code, mockWindow, { filename: relPath });
  return {
    window: mockWindow,
    document: mockDocument,
    rootEl,
    bodyEl,
    createdTimers,
    cleanupTimers() {
      for (const t of createdTimers) {
        if (t.type === 'interval') clearInterval(t.id);
        else clearTimeout(t.id);
      }
    }
  };
}

test('RECON-004 & RECON-006: Single Authoritative Media Session normalizes repeatMode, canonical queue, and confirms real Repeat state transitions', async () => {
  const sandbox = loadScriptInSandbox('src/runtime/retune-media-session.js');
  const { document, bodyEl, window: win } = sandbox;
  try {
    const pbBar = createMockElement('YTMUSIC-PLAYER-BAR');
    pbBar.repeatMode = 'NONE';
    const repeatHost = createMockElement('TP-YT-PAPER-ICON-BUTTON');
    repeatHost.classList.add('repeat');
    const innerRepeatBtn = createMockElement('BUTTON', { 'aria-label': 'Repeat off' });
    innerRepeatBtn.onclick = () => {
      if (pbBar.repeatMode === 'NONE') pbBar.repeatMode = 'ALL';
      else if (pbBar.repeatMode === 'ALL') pbBar.repeatMode = 'ONE';
      else pbBar.repeatMode = 'NONE';
    };
    repeatHost.appendChild(innerRepeatBtn);
    pbBar.appendChild(repeatHost);

    const shuffleHost = createMockElement('TP-YT-PAPER-ICON-BUTTON', { 'aria-pressed': 'false' });
    shuffleHost.classList.add('shuffle');
    const shuffleBtn = createMockElement('BUTTON');
    shuffleBtn.onclick = () => {
      const next = shuffleHost.getAttribute('aria-pressed') === 'true' ? 'false' : 'true';
      shuffleHost.setAttribute('aria-pressed', next);
    };
    shuffleHost.appendChild(shuffleBtn);
    pbBar.appendChild(shuffleHost);

    const titleEl = createMockElement('YT-FORMATTED-STRING');
    titleEl.classList.add('title');
    titleEl.textContent = 'Nicole Kidman';
    pbBar.appendChild(titleEl);

    const queue = createMockElement('YTMUSIC-PLAYER-QUEUE');
    const queueContents = createMockElement('DIV', { id: 'contents' });
    ['Intro', 'Nicole Kidman', 'Finale'].forEach((song, idx) => {
      const item = createMockElement('YTMUSIC-PLAYER-QUEUE-ITEM');
      if (idx === 1) item.setAttribute('play-button-state', 'playing');
      const t = createMockElement('YT-FORMATTED-STRING');
      t.classList.add('song-title');
      t.textContent = song;
      const b = createMockElement('YT-FORMATTED-STRING');
      b.classList.add('byline');
      b.textContent = 'ADÉLA';
      item.appendChild(t);
      item.appendChild(b);
      queueContents.appendChild(item);
    });
    queue.appendChild(queueContents);

    const video = createMockElement('VIDEO');
    video.duration = 210;
    video.currentTime = 42;
    video.volume = 0.8;
    video.paused = false;

    bodyEl.appendChild(pbBar);
    bodyEl.appendChild(queue);
    bodyEl.appendChild(video);

    const ms = win.__retuneMediaSession;
    assert.ok(ms && ms.version >= 1);

    const initial = ms.refresh();
    assert.equal(initial.route, 'watch');
    assert.equal(initial.repeatMode, 'off');
    assert.equal(initial.queueStatus, 'ready');
    assert.equal(initial.activeQueueIndex, 1);
    assert.equal(initial.queueItems.length, 3);
    assert.equal(initial.queueItems[1].playing, true);
    const hashBefore = initial.queueHash;

    // Cycle repeat: off -> all -> one -> off, verifying confirmed state transition each time
    const r1 = await ms.dispatchCommand('repeat');
    assert.equal(r1.ok, true);
    assert.equal(r1.confirmed, true);
    assert.equal(r1.prevMode, 'off');
    assert.equal(r1.nextMode, 'all');
    assert.equal(ms.getSnapshot().repeatMode, 'all');

    const r2 = await ms.dispatchCommand('repeat');
    assert.equal(r2.ok, true);
    assert.equal(r2.confirmed, true);
    assert.equal(r2.nextMode, 'one');
    assert.equal(ms.getSnapshot().repeatMode, 'one');

    const r3 = await ms.dispatchCommand('repeat');
    assert.equal(r3.ok, true);
    assert.equal(r3.confirmed, true);
    assert.equal(r3.nextMode, 'off');

    // Shuffle toggle
    const sh = await ms.dispatchCommand('shuffle');
    assert.equal(sh.ok, true);
    assert.equal(sh.confirmed, true);
    assert.equal(sh.shuffled, true);

    // Deterministic queueHash updates when active track advances
    queueContents.children[1].removeAttribute('play-button-state');
    queueContents.children[2].setAttribute('play-button-state', 'playing');
    const afterAdvance = ms.refresh();
    assert.equal(afterAdvance.activeQueueIndex, 2);
    assert.notEqual(afterAdvance.queueHash, hashBefore);
    assert.equal(document.documentElement.getAttribute('data-retune-route'), 'watch');
  } finally {
    sandbox.cleanupTimers();
  }
});

test('RECON-002: Pure OLED-first defaults disable forced atmosphere gradients, keep opt-in functional, and migrate safely', () => {
  assert.equal(DEFAULT_PREFS.visualEffects.ambientBackdrop, false);
  assert.equal(DEFAULT_PREFS.atmosphere.enabled, false);
  assert.equal(BUILTIN_THEMES['retune-signature'].tokens.bg, '#000000');
  assert.equal(BUILTIN_THEMES['retune-signature'].tokens.wallpaperOpacity, 0);

  // Conservative migration on an existing workspace store disables legacy default atmosphere once
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-oled-mig-'));
  try {
    fs.writeFileSync(path.join(dir, 'workspaces.json'), JSON.stringify({
      version: 1,
      prefs: {
        theme: 'retune-signature',
        atmosphere: { enabled: true, intensity: 0.42 },
        visualEffects: { ambientBackdrop: true, glass: false }
      }
    }), 'utf8');
    const ws = new WorkspaceStore(dir);
    assert.equal(ws.state.prefs.atmosphere.enabled, false);
    assert.equal(ws.state.prefs.visualEffects.ambientBackdrop, false);
    assert.equal(ws.state.prefs.reconstructionOledMigrated, true);

    // Subsequent explicit user opt-in must remain preserved across reloads!
    ws.updatePrefs({ atmosphere: { enabled: true }, visualEffects: { ambientBackdrop: true } });
    const wsReloaded = new WorkspaceStore(dir);
    assert.equal(wsReloaded.state.prefs.atmosphere.enabled, true);
    assert.equal(wsReloaded.state.prefs.visualEffects.ambientBackdrop, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // Runtime atmosphere creates zero polling interval when disabled by default, yet still honors explicit opt-in
  const atmSandbox = loadScriptInSandbox('src/runtime/retune-atmosphere.js');
  try {
    const atm = atmSandbox.window.__retuneAtmosphere;
    assert.equal(atm.getState().enabled, false);
    assert.equal(atmSandbox.createdTimers.filter((t) => t.type === 'interval').length, 0);
    assert.equal(atmSandbox.document.documentElement.getAttribute('data-retune-atmosphere'), 'off');

    atm.setConfig({ enabled: true, intensity: 0.36 });
    assert.equal(atm.getState().enabled, true);
    assert.equal(atmSandbox.createdTimers.filter((t) => t.type === 'interval').length, 1);
    atm.setConfig({ enabled: false });
    assert.equal(atmSandbox.document.documentElement.getAttribute('data-retune-atmosphere'), 'off');
  } finally {
    atmSandbox.cleanupTimers();
  }
});

test('RECON-001, RECON-003 & RECON-007: CSS, runtime, content.js, and Mini Player satisfy search unobstructed, presentation isolation, and CyberNeon retirement contracts', () => {
  const mediaDesignCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-media-design.css'), 'utf8');
  const layoutsCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');
  const presentationCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation.css'), 'utf8');
  const presentationJs = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation-engine.js'), 'utf8');
  const runtimeJs = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-runtime.js'), 'utf8');
  const contentJs = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');

  // RECON-003: Search dropdown ancestors must never clip suggestions
  assert.match(mediaDesignCss, /ytmusic-nav-bar[^}]*overflow:\s*visible\s*!important/);
  assert.match(mediaDesignCss, /\.center-content[^}]*overflow:\s*visible\s*!important/);
  assert.match(mediaDesignCss, /#suggestion-list/);
  assert.doesNotMatch(mediaDesignCss, /--rt-media-bg:\s*#040406/);

  // RECON-001 & RECON-004: Native player bar remains mounted & clickable off-screen rather than crushed to 1px height
  assert.match(presentationCss, /bottom:\s*-240px\s*!important/);
  assert.match(presentationCss, /clip-path:\s*inset\(50%\)\s*!important/);
  assert.doesNotMatch(presentationCss, /height:\s*1px\s*!important;\s*\n\s*overflow:\s*hidden\s*!important;/);

  // Cinematic must preserve minimal top nav + search accessibility instead of hiding nav bar completely
  assert.match(layoutsCss, /\[data-retune-layout="cinematic"\][^}]*ytmusic-nav-bar/);

  // Editorial stays experimental while minimal-listening graduated in CANVAS
  const ed = YOUTUBE_MUSIC_ADAPTER.layoutPresets.find((l) => l.id === 'editorial');
  const min = YOUTUBE_MUSIC_ADAPTER.layoutPresets.find((l) => l.id === 'minimal-listening');
  assert.equal(ed?.experimental, true);
  assert.equal(Boolean(min?.experimental), false);

  // RECON-007: Era markers + CyberNeon retirement on modern presets while retaining Safe Mode / CyberNeon preset
  assert.match(runtimeJs, /data-retune-era/);
  assert.match(runtimeJs, /data-ytm-cyber-theme/);
  assert.match(contentJs, /function isRetuneModernPresentation\(\)/);
  assert.match(contentJs, /function cleanupLegacyModernDom\(\)/);
  assert.match(contentJs, /window\.__retuneYtmServices/);
  assert.match(contentJs, /window\.__retuneMediaSession\?\.getSnapshot\?\.\(\)/);
  assert.match(presentationJs, /#rt-deck-repeat/);
  assert.match(presentationJs, /rt-repeat-one-badge/);
});
