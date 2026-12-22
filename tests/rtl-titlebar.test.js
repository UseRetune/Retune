'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { isRtlLocale, computeTitlebarInsets } = require('../src/desktop/shell/titlebar-geometry');

const ROOT = path.resolve(__dirname, '..');

test('isRtlLocale detects RTL languages and ignores LTR locales', () => {
  for (const loc of ['he', 'he-IL', 'iw-IL', 'ar', 'ar-SA', 'fa-IR', 'ur-PK', 'yi', 'ku-Arab']) {
    assert.equal(isRtlLocale(loc), true, `expected RTL for ${loc}`);
  }
  for (const loc of ['en', 'en-US', 'fr-FR', 'de-DE', 'ja-JP', 'zh-CN', '']) {
    assert.equal(isRtlLocale(loc), false, `expected LTR for ${loc}`);
  }
});

test('computeTitlebarInsets handles LTR, RTL, high-DPI, narrow, and fullscreen windows', () => {
  // Standard Windows LTR: native caption buttons on right
  const ltr = computeTitlebarInsets({
    rect: { x: 0, width: 1342, height: 42 },
    viewportWidth: 1480,
    overlayVisible: true,
    isFullscreen: false,
    isRtlFallback: false
  });
  assert.equal(ltr.overlaySide, 'right');
  assert.equal(ltr.leftInset, 10);
  assert.equal(ltr.rightInset, 144); // 138 + 6 gap
  assert.equal(ltr.source, 'wco');

  // Hebrew / Arabic Windows RTL: native caption buttons on LEFT
  const rtl = computeTitlebarInsets({
    rect: { x: 138, width: 1342, height: 42 },
    viewportWidth: 1480,
    overlayVisible: true,
    isFullscreen: false,
    isRtlFallback: true
  });
  assert.equal(rtl.overlaySide, 'left');
  assert.equal(rtl.leftInset, 144); // 138 + 6 gap — completely clears native buttons
  assert.equal(rtl.rightInset, 10);
  assert.equal(rtl.overlayWidth, 138);
  assert.equal(rtl.source, 'wco');

  // High-DPI (150% / 200%) fractional rect on RTL Windows
  const dpiRtl = computeTitlebarInsets({
    rect: { x: 152.6, width: 607.4, height: 42 },
    viewportWidth: 760,
    overlayVisible: true,
    isFullscreen: false,
    isRtlFallback: false // Even on LTR app locale if OS places controls on left, geometry wins!
  });
  assert.equal(dpiRtl.overlaySide, 'left');
  assert.ok(dpiRtl.leftInset >= 153 + 6, `leftInset ${dpiRtl.leftInset} must clear 153px overlay`);
  assert.equal(dpiRtl.rightInset, 10);

  // Fullscreen clears both insets
  const fsRes = computeTitlebarInsets({
    rect: { x: 138, width: 1342, height: 42 },
    viewportWidth: 1480,
    overlayVisible: true,
    isFullscreen: true,
    isRtlFallback: true
  });
  assert.equal(fsRes.overlaySide, 'none');
  assert.equal(fsRes.leftInset, 10);
  assert.equal(fsRes.rightInset, 10);
  assert.equal(fsRes.source, 'fullscreen');

  // Fallbacks when WCO API unavailable
  const fbRtl = computeTitlebarInsets({ overlayVisible: false, isRtlFallback: true });
  assert.equal(fbRtl.overlaySide, 'left');
  assert.equal(fbRtl.leftInset, 144);
  assert.equal(fbRtl.source, 'fallback-rtl');

  const fbLtr = computeTitlebarInsets({ overlayVisible: false, isRtlFallback: false });
  assert.equal(fbLtr.overlaySide, 'right');
  assert.equal(fbLtr.rightInset, 144);
  assert.equal(fbLtr.source, 'fallback-ltr');
});

test('shell CSS uses dynamic WCO variables instead of hardcoded right-only padding', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'shell.css'), 'utf8');
  assert.ok(!/padding\s*:\s*0\s+144px\s+0\s+10px/i.test(css), '#chrome-bar must not hardcode right-only 144px padding');
  assert.ok(!/padding\s*:\s*0\s+144px\s+0\s+14px/i.test(css), '.immersive-recovery-bar must not hardcode right-only 144px padding');
  assert.ok(css.includes('var(--rt-wco-pad-left'));
  assert.ok(css.includes('var(--rt-wco-pad-right'));
  const html = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'index.html'), 'utf8');
  assert.ok(html.includes('dir="ltr"'));
  assert.ok(html.includes('src="titlebar-geometry.js"'));
});
