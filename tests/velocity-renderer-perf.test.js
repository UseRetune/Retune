'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { LivingLyricsController } = require('../src/runtime/retune-living-lyrics');

function makeMockEl(tag) {
  const classes = new Set();
  const styleProps = new Map();
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    isConnected: true,
    dataset: {},
    style: {
      unicodeBidi: '',
      setProperty(k, v) { styleProps.set(k, String(v)); },
      getPropertyValue(k) { return styleProps.get(k) || ''; }
    },
    children: [],
    replaceChildren() { el.children = []; },
    setAttribute() {},
    appendChild(child) { el.children.push(child); return child; },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const arr = listeners.get(ev) || [];
      listeners.set(ev, arr.filter((x) => x !== fn));
    },
    emit(ev) {
      for (const fn of listeners.get(ev) || []) fn();
    },
    scrollIntoView() {},
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); },
      toggle(c, force) {
        const next = force !== undefined ? Boolean(force) : !classes.has(c);
        if (next) classes.add(c);
        else classes.delete(c);
        return next;
      }
    }
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return ''; },
    set() { el.children = []; }
  });
  Object.defineProperty(el, 'textContent', {
    get() { return el._text || ''; },
    set(v) { el._text = String(v); }
  });
  return el;
}

function make60LineSong() {
  const lines = [];
  for (let i = 0; i < 60; i++) {
    const startMs = i * 3200;
    const endMs = startMs + 2800;
    const words = [];
    for (let w = 0; w < 8; w++) {
      words.push({ text: `w${i}_${w}`, startMs: startMs + w * 320, endMs: startMs + (w + 1) * 320, confidence: 0.92 });
    }
    lines.push({ id: `l-${i}`, startMs, endMs, text: words.map((w) => w.text).join(' '), words, timingState: 'verified' });
  }
  return lines;
}

test('VELOCITY LivingLyricsController performs O(active) DOM mutations with exact timing parity', () => {
  const container = makeMockEl('div');
  container.ownerDocument = { createElement: (t) => makeMockEl(t) };
  const ctrl = new LivingLyricsController(container, { style: 'liquid-fill' });
  ctrl.setLines(make60LineSong());

  // Advance 600 frames (~10 seconds at 60 Hz, 16 ms step) across 3+ lines
  for (let frame = 0; frame < 600; frame++) {
    ctrl.updateAtTime(frame * 16);
  }
  const stats = ctrl.getPerfStats();
  const avgMuts = stats.domMutations / stats.ticks;
  assert.ok(avgMuts < 4.5, `Expected O(active) < 4.5 avg DOM mutations/tick, got ${avgMuts.toFixed(2)}`);

  // Parity at t=9600ms (line 3 start): lines 0..2 past, line 3 active, lines 4..59 future
  for (let i = 0; i < 3; i++) {
    assert.equal(ctrl.lineNodes[i].el.classList.contains('is-past'), true);
    assert.equal(ctrl.lineNodes[i].el.classList.contains('is-active'), false);
    assert.equal(ctrl.lineNodes[i].words[7].el.style.getPropertyValue('--rt-word-progress'), '100%');
  }
  // Seek backward to line 1 middle (t = 3200 + 320 + 160 = 3680 ms -> word 1 at 50%)
  ctrl.updateAtTime(3680);
  assert.equal(ctrl.lineNodes[1].el.classList.contains('is-active'), true);
  assert.equal(ctrl.lineNodes[1].words[0].el.classList.contains('is-sung'), true);
  assert.equal(ctrl.lineNodes[1].words[1].el.classList.contains('is-current'), true);
  assert.equal(ctrl.lineNodes[1].words[1].el.style.getPropertyValue('--rt-word-progress'), '50%');
  assert.equal(ctrl.lineNodes[2].el.classList.contains('is-past'), false);
  assert.equal(ctrl.lineNodes[2].words[0].el.style.getPropertyValue('--rt-word-progress'), '0%');
  assert.equal(ctrl.lineNodes[3].el.classList.contains('is-active'), false);
});

test('VELOCITY LivingLyricsController stops rAF when hidden or paused and wakes cleanly', () => {
  const prevDoc = global.document;
  const prevRaf = global.requestAnimationFrame;
  const prevCaf = global.cancelAnimationFrame;

  let nextId = 1;
  const rafQueue = new Map();
  global.requestAnimationFrame = (fn) => { const id = nextId++; rafQueue.set(id, fn); return id; };
  global.cancelAnimationFrame = (id) => { rafQueue.delete(id); };

  const docListeners = new Map();
  global.document = {
    hidden: false,
    addEventListener(ev, fn) { docListeners.set(ev, fn); },
    removeEventListener(ev) { docListeners.delete(ev); }
  };

  try {
    const container = makeMockEl('div');
    container.ownerDocument = { createElement: (t) => makeMockEl(t) };
    const media = makeMockEl('video');
    let playing = true;
    const ctrl = new LivingLyricsController(container, { style: 'liquid-fill' });
    ctrl.setLines(make60LineSong());
    ctrl.startClockLoop(() => 1000, { isPlaying: () => playing, media, minIntervalMs: 14 });
    assert.equal(ctrl.getPerfStats().rafActive, true);

    // Pause -> rAF stops on next callback (does not re-queue)
    playing = false;
    const first = [...rafQueue.values()][0];
    rafQueue.clear();
    first(100);
    assert.equal(ctrl.getPerfStats().rafActive, false);
    assert.equal(rafQueue.size, 0);

    // Media play wakes loop
    playing = true;
    media.emit('play');
    assert.equal(ctrl.getPerfStats().rafActive, true);

    // Hidden cancels rAF immediately
    global.document.hidden = true;
    docListeners.get('visibilitychange')?.();
    assert.equal(ctrl.getPerfStats().rafActive, false);
    assert.equal(rafQueue.size, 0);

    // Visible resumes loop
    global.document.hidden = false;
    docListeners.get('visibilitychange')?.();
    assert.equal(ctrl.getPerfStats().rafActive, true);

    ctrl.stopClockLoop();
    assert.equal(ctrl.getPerfStats().rafActive, false);
    assert.equal(docListeners.size, 0);
  } finally {
    global.document = prevDoc;
    global.requestAnimationFrame = prevRaf;
    global.cancelAnimationFrame = prevCaf;
  }
});

test('VELOCITY CSS, Stage visualizer, and artwork loader contracts hold', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime', 'retune-living-lyrics.css'), 'utf8');
  assert.match(css, /transition:\s*color 25ms linear/);
  assert.match(css, /contain:\s*layout style/);

  const pres = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime', 'retune-presentation-engine.js'), 'utf8');
  const startIdx = pres.indexOf('function startStageVisLoop');
  const endIdx = pres.indexOf('function releaseStageVideoMirror');
  const block = pres.slice(startIdx, endIdx);
  assert.ok(!block.includes('getBoundingClientRect()'), 'startStageVisLoop must not call getBoundingClientRect() per frame');
  assert.ok(block.includes('ResizeObserver'), 'startStageVisLoop should cache dimensions via ResizeObserver');
  assert.ok(block.includes('_stageVisMinIntervalMs'), 'startStageVisLoop should pace by resource budget');

  const art = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime', 'retune-artwork-integrity.js'), 'utf8');
  assert.ok(art.includes("loader.src = ''"), 'Artwork preload loader must release image src on settle/cancel');
});
