'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { FONT_ASSETS, listFontAssets, buildFontFaceRules, getLocalFontCss } = require('../src/core/font-loader');
const { migrateLegacyMediaBranding } = require('../src/core/config-migration');

const ROOT = path.resolve(__dirname, '..');

test('REBIRTH bundled OFL variable fonts exist locally with zero external Google Fonts dependencies', () => {
  const assets = listFontAssets();
  assert.equal(assets.length, 8);
  for (const a of assets) {
    assert.equal(a.exists, true, `Expected bundled font file ${a.file}`);
    assert.ok(a.sizeBytes > 10000, `Expected non-empty woff2 font for ${a.file}`);
  }

  const licenseDoc = fs.readFileSync(path.join(ROOT, 'assets', 'fonts', 'LICENSES.md'), 'utf8');
  assert.match(licenseDoc, /SIL Open Font License/i);

  const guestCss = getLocalFontCss({ guestSafe: true });
  assert.ok(guestCss.length > 50000);
  assert.match(guestCss, /font-family:\s*'Plus Jakarta Sans'/);
  assert.match(guestCss, /font-family:\s*'Inter'/);
  assert.match(guestCss, /font-family:\s*'Geist Mono'/);
  assert.doesNotMatch(guestCss, /https?:\/\//i);

  const stylesCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  const tokensCss = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'tokens.css'), 'utf8');
  const shellCss = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'shell.css'), 'utf8');
  for (const css of [stylesCss, tokensCss, shellCss]) {
    assert.doesNotMatch(css, /fonts\.googleapis\.com/i);
    assert.doesNotMatch(css, /fonts\.gstatic\.com/i);
    assert.doesNotMatch(css, /\bOrbitron\b/i);
  }
  // Ensure buildFontFaceRules emits relative offline paths when used directly
  const relRules = buildFontFaceRules();
  assert.equal(relRules.includes('.woff2'), true);
  assert.equal(FONT_ASSETS.every((f) => f.license === 'OFL-1.1'), true);
});

test('REBIRTH retires legacy Cyber PiP, YTM CyberNeon, and Orbitron user-facing branding cleanly', () => {
  const contentJs = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');
  assert.doesNotMatch(contentJs, /Launch Cyber PiP/);
  assert.doesNotMatch(contentJs, /Exit Cyber PiP/);
  assert.doesNotMatch(contentJs, /'YTM CyberNeon'/);
  assert.doesNotMatch(contentJs, /'Orbitron'/);
  assert.match(contentJs, /Open Mini Player/);
  assert.match(contentJs, /retune-media-more-btn/);
  assert.match(contentJs, /Retune Signature \(Classic\)/);

  const migrated = migrateLegacyMediaBranding('cyberneon', null);
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.themeId, 'retune-signature');
  assert.equal(migrated.layoutPreset, 'retune-signature');

  const preserved = migrateLegacyMediaBranding('midnight', 'minimal-listening');
  assert.equal(preserved.migrated, false);
  assert.equal(preserved.themeId, 'midnight');
  assert.equal(preserved.layoutPreset, 'minimal-listening');
});
