'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  evaluateSurfaceIntegrity,
  evaluateCornerPixelEscape,
  evaluateControlGeometry
} = require('../src/core/content-geometry');
const {
  makeDefaultHeaderConfig,
  normalizeHeaderConfig,
  makeDefaultRailConfig,
  normalizeRailConfig,
  makeDefaultCornerPreviewConfig,
  normalizeCornerPreviewConfig,
  makeDefaultStageConfig,
  normalizeStageConfig,
  makeDefaultCanvasConfig,
  normalizeCanvasConfig
} = require('../src/core/layout-schema');
const {
  COMPONENT_OVERRIDE_TARGETS,
  compileComponentOverridesCss
} = require('../src/core/theme-engine');
const {
  SHELL_PALETTE_MODES,
  DEFAULT_PREFS,
  WorkspaceStore
} = require('../src/core/workspace-store');

const ROOT = path.resolve(__dirname, '..');

function makeSyntheticBgraBitmap(width, height, fillFn) {
  const buf = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const { r, g, b, a = 255 } = fillFn(x, y);
      const idx = (y * width + x) * 4;
      buf[idx] = b;
      buf[idx + 1] = g;
      buf[idx + 2] = r;
      buf[idx + 3] = a;
    }
  }
  return buf;
}

test('SIG-001: evaluateSurfaceIntegrity enforces genuine rounded clipping and detects masks/overflow', () => {
  const healthy = evaluateSurfaceIntegrity({
    hasBottomMask: false,
    frameRect: { left: 82, top: 70, right: 1358, bottom: 786, width: 1276, height: 716 },
    contentRect: { left: 82, top: 70, right: 1358, bottom: 786, width: 1276, height: 716 },
    expectedRadiusPx: 14,
    contentOverflowY: 'auto',
    contentOverflowX: 'hidden',
    borderBottomLeftRadiusPx: 14,
    borderBottomRightRadiusPx: 14,
    hasClipPath: true,
    navBarOverflowY: 'visible',
    navBarOverflowX: 'visible'
  });
  assert.equal(healthy.ok, true, JSON.stringify(healthy.violations));

  const broken = evaluateSurfaceIntegrity({
    hasBottomMask: true,
    frameRect: { left: 82, top: 70, right: 1358, bottom: 786, width: 1276, height: 716 },
    contentRect: { left: 60, top: 70, right: 1390, bottom: 820, width: 1330, height: 750 },
    expectedRadiusPx: 16,
    contentOverflowY: 'visible',
    contentOverflowX: 'visible',
    borderBottomLeftRadiusPx: 0,
    borderBottomRightRadiusPx: 0,
    hasClipPath: false,
    navBarOverflowY: 'hidden',
    navBarOverflowX: 'visible'
  });
  assert.equal(broken.ok, false);
  const codes = new Set(broken.violations.map((v) => v.code));
  assert.ok(codes.has('SIG-001-MASK'));
  assert.ok(codes.has('SIG-001-BOUNDS'));
  assert.ok(codes.has('SIG-001-SCROLL-CLIP'));
  assert.ok(codes.has('SIG-001-X-CLIP'));
  assert.ok(codes.has('SIG-001-RADIUS'));
  assert.ok(codes.has('SIG-001-CLIP-PATH'));
  assert.ok(codes.has('SIG-001-OVERLAY-CLIP'));
});

test('SIG-001: evaluateCornerPixelEscape proves corner containment vs pixel escape across radii', () => {
  const W = 200;
  const H = 160;
  const frameRect = { left: 20, top: 20, right: 180, bottom: 140 };

  for (const radiusPx of [8, 16, 24]) {
    // Properly rounded-clipped bright magenta inside the rounded rect, pure OLED outside
    const clippedBmp = makeSyntheticBgraBitmap(W, H, (x, y) => {
      if (x < frameRect.left || x >= frameRect.right || y < frameRect.top || y >= frameRect.bottom) {
        return { r: 4, g: 4, b: 6 };
      }
      const inTl = x < frameRect.left + radiusPx && y < frameRect.top + radiusPx &&
        Math.hypot(x - (frameRect.left + radiusPx), y - (frameRect.top + radiusPx)) > radiusPx;
      const inTr = x >= frameRect.right - radiusPx && y < frameRect.top + radiusPx &&
        Math.hypot(x - (frameRect.right - radiusPx), y - (frameRect.top + radiusPx)) > radiusPx;
      const inBl = x < frameRect.left + radiusPx && y >= frameRect.bottom - radiusPx &&
        Math.hypot(x - (frameRect.left + radiusPx), y - (frameRect.bottom - radiusPx)) > radiusPx;
      const inBr = x >= frameRect.right - radiusPx && y >= frameRect.bottom - radiusPx &&
        Math.hypot(x - (frameRect.right - radiusPx), y - (frameRect.bottom - radiusPx)) > radiusPx;
      if (inTl || inTr || inBl || inBr) return { r: 4, g: 4, b: 6 };
      return { r: 255, g: 0, b: 255 };
    });
    const passRes = evaluateCornerPixelEscape({ bitmap: clippedBmp, width: W, height: H, frameRect, radiusPx });
    assert.equal(passRes.ok, true, `Expected radius ${radiusPx} to pass: ${JSON.stringify(passRes)}`);
    assert.equal(passRes.totalEscaped, 0);

    // Unclipped rectangular content escaping behind rounded corner triangles
    const unclippedBmp = makeSyntheticBgraBitmap(W, H, (x, y) => {
      if (x >= frameRect.left && x < frameRect.right && y >= frameRect.top && y < frameRect.bottom) {
        return { r: 255, g: 0, b: 255 };
      }
      return { r: 4, g: 4, b: 6 };
    });
    const failRes = evaluateCornerPixelEscape({ bitmap: unclippedBmp, width: W, height: H, frameRect, radiusPx });
    assert.equal(failRes.ok, false, `Expected unclipped radius ${radiusPx} to fail`);
    assert.ok(failRes.totalEscaped > 0);
  }

  const zeroRad = evaluateCornerPixelEscape({
    bitmap: makeSyntheticBgraBitmap(W, H, () => ({ r: 4, g: 4, b: 6 })),
    width: W,
    height: H,
    frameRect,
    radiusPx: 0
  });
  assert.equal(zeroRad.ok, true);
  assert.equal(zeroRad.totalEscaped, 0);
});

test('SIG-006: evaluateControlGeometry catches 14.5px shelf header misalignment & accepts 2px optical alignment', () => {
  const misaligned = evaluateControlGeometry({
    groupName: 'ytmusic-carousel-shelf-basic-header-renderer',
    controls: [
      { name: 'playAll', rect: { left: 1000, top: 280, right: 1084, bottom: 314, width: 84, height: 34 } },
      { name: 'prevArrow', rect: { left: 1094, top: 294.5, right: 1128, bottom: 328.5, width: 34, height: 34 } },
      { name: 'nextArrow', rect: { left: 1136, top: 294.5, right: 1170, bottom: 328.5, width: 34, height: 34 } }
    ]
  });
  assert.equal(misaligned.ok, false);
  assert.ok(misaligned.violations.some((v) => v.code === 'SIG-006-CENTERLINE'));

  const aligned = evaluateControlGeometry({
    groupName: 'ytmusic-carousel-shelf-basic-header-renderer',
    controls: [
      { name: 'playAll', rect: { left: 1000, top: 280, right: 1084, bottom: 314, width: 84, height: 34 } },
      { name: 'prevArrow', rect: { left: 1092, top: 280, right: 1126, bottom: 314, width: 34, height: 34 } },
      { name: 'nextArrow', rect: { left: 1134, top: 280, right: 1168, bottom: 314, width: 34, height: 34 } }
    ]
  });
  assert.equal(aligned.ok, true, JSON.stringify(aligned.violations));
  assert.equal(aligned.metrics.centerSpanPx, 0);
});

test('SIG-002..010: layout-schema normalizes Header, Kinetic Rail, Corner Preview, and Now Playing Stage configs safely', () => {
  const defCanvas = makeDefaultCanvasConfig();
  assert.equal(defCanvas.playbackPresentation, 'stay-in-browse');
  assert.equal(defCanvas.header.orderPreset, 'retune-default');
  assert.equal(defCanvas.header.overflowPosition, 'left');
  assert.equal(defCanvas.rail.indicatorStyle, 'pill-bar');
  assert.equal(defCanvas.cornerPreview.position, 'bottom-right');

  const normCanvas = normalizeCanvasConfig({
    playbackPresentation: 'stay-in-browse',
    header: { heightPx: 999, orderPreset: 'search-first', overflowPosition: 'left', castVisible: false },
    rail: { indicatorStyle: 'full-pill', animationIntensity: 'subtle', itemHeightPx: 99 },
    cornerPreview: { position: 'top-right', size: 'large', placementBehavior: 'reserved-inset' }
  });
  assert.equal(normCanvas.playbackPresentation, 'stay-in-browse');
  assert.equal(normCanvas.header.heightPx, 76);
  assert.equal(normCanvas.header.castVisible, false);
  assert.equal(normCanvas.rail.indicatorStyle, 'full-pill');
  assert.equal(normCanvas.rail.itemHeightPx, 52);
  assert.equal(normCanvas.cornerPreview.position, 'top-right');
  assert.equal(normCanvas.cornerPreview.placementBehavior, 'reserved-inset');

  const defStage = makeDefaultStageConfig();
  assert.equal(defStage.artworkScale, 1.0);
  assert.equal(defStage.metadataAlign, 'center');
  assert.equal(defStage.showContextBadges, true);
  assert.equal(normalizeStageConfig({ artworkScale: 5, metadataAlign: 'left', modules: { related: true } }).artworkScale, 1.25);
  assert.equal(normalizeHeaderConfig({ overflowSizePx: 5 }).overflowSizePx, 30);
  assert.equal(normalizeRailConfig({ iconStrokeWidth: 9 }).iconStrokeWidth, 2.4);
  assert.equal(normalizeCornerPreviewConfig({ size: 'invalid' }).size, 'standard');
});

test('SIG-011: Component Studio 2.0 exposes 31 targets, sanitizes CSS, and preserves Play & Recovery controls', () => {
  assert.ok(COMPONENT_OVERRIDE_TARGETS.length >= 31);
  for (const key of ['header', 'signInControl', 'castControl', 'albumCards', 'videoCards', 'artistCards', 'nowPlaying', 'queue', 'miniPlayer']) {
    assert.ok(COMPONENT_OVERRIDE_TARGETS.includes(key), `Missing target ${key}`);
  }

  const css = compileComponentOverridesCss({
    header: { bg: '#0c0d12', heightPx: 64 },
    albumCards: { radiusPx: 18, artworkZoom: 1.08, hoverEnabled: true },
    trackRows: { hoverEnabled: false, motionDurationMs: 120 },
    activeIndicator: { accent: '#f3dda4', motionDurationMs: 180 },
    playbackDeck: { bg: 'javascript:alert(1)', heightPx: 88 }
  }, false);

  assert.match(css, /--rt-canvas-header-h: 64px/);
  assert.match(css, /scale\(1\.080\)/);
  assert.match(css, /transition-duration: 120ms/);
  assert.match(css, /#rt-rail-kinetic-indicator/);
  assert.doesNotMatch(css, /javascript:/i);
  assert.match(css, /ytmusic-responsive-list-item-renderer:hover/);
  assert.match(css, /#retune-sovereign-panel \.rt-panel-item:hover/);
  assert.match(css, /#retune-sovereign-deck \.rt-deck-play-btn, #retune-deck-recovery-pill/);

  assert.equal(compileComponentOverridesCss({ header: { bg: '#111' } }, true), '');
});

test('SIG-011 & Interaction Constitution: Shell Palette Sync persists & rejects transition:all / unwrapped switches', () => {
  assert.deepEqual(SHELL_PALETTE_MODES, ['independent', 'follow-active-app', 'neutral-with-app-accent', 'explicit']);
  assert.equal(DEFAULT_PREFS.shellPaletteMode, 'independent');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-sig-ws-'));
  try {
    const store = new WorkspaceStore(tmpDir);
    assert.equal(store.getSnapshot().prefs.shellPaletteMode, 'independent');
    store.updatePrefs({ shellPaletteMode: 'neutral-with-app-accent' });
    assert.equal(store.getSnapshot().prefs.shellPaletteMode, 'neutral-with-app-accent');
    store.updatePrefs({ shellPaletteMode: 'invalid-mode' });
    assert.equal(store.getSnapshot().prefs.shellPaletteMode, 'neutral-with-app-accent');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  for (const cssName of ['retune-signature-design.css', 'retune-presentation.css', 'retune-layouts.css']) {
    const rawCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', cssName), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(rawCss, /transition\s*:\s*all\b/i, `${cssName} must never use transition: all`);
  }

  const shellLines = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'shell.js'), 'utf8').split(/\r?\n/);
  for (let i = 0; i < shellLines.length; i += 1) {
    if (shellLines[i].includes('UI.createRetuneSwitch(')) {
      const slice = shellLines.slice(i, i + 16).join('\n');
      assert.match(slice, /\}\)\.el|\bsw\.el\b/, `Missing .el on UI.createRetuneSwitch near shell.js line ${i + 1}`);
    }
  }
});
