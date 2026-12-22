'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { getAdapter } = require('../src/adapters/registry');
const { ProfileManager } = require('../src/core/profile-manager');

const ROOT = path.resolve(__dirname, '..');

function hexLum(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  const [r, g, b] = [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
}

test('REBIRTH Atmosphere clamps contrast-safe OLED palette on blown-out white and pitch-black inputs', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-atmosphere.js'), 'utf8');
  let modeRgba = [255, 255, 255, 255];

  const fakeRoot = {
    style: {
      vals: {},
      setProperty(k, v) { this.vals[k] = v; },
      getPropertyValue(k) { return this.vals[k] || ''; }
    },
    getAttribute() { return 'true'; }
  };
  const fakeDoc = {
    hidden: false,
    documentElement: fakeRoot,
    body: { appendChild() {} },
    getElementById() { return null; },
    createElement(tag) {
      if (tag === 'canvas') {
        return {
          width: 24,
          height: 24,
          getContext() {
            return {
              clearRect() {},
              drawImage() {},
              getImageData() {
                const buf = new Uint8ClampedArray(24 * 24 * 4);
                for (let i = 0; i < buf.length; i += 4) {
                  buf[i] = modeRgba[0];
                  buf[i + 1] = modeRgba[1];
                  buf[i + 2] = modeRgba[2];
                  buf[i + 3] = modeRgba[3];
                }
                return { data: buf };
              }
            };
          }
        };
      }
      return { id: '', classList: { toggle() {} }, remove() {} };
    }
  };
  const sandbox = {
    window: {},
    document: fakeDoc,
    setInterval() { return { unref() {} }; },
    clearInterval() {},
    Math,
    Number,
    Array,
    String
  };
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);

  // Extreme blown-out white artwork must be luminance-clamped for legibility on dark OLED
  modeRgba = [255, 255, 255, 255];
  const whitePal = sandbox.window.__retuneAtmosphere.extractContrastSafePalette({});
  assert.ok(whitePal);
  assert.ok(hexLum(whitePal.primary) <= 0.70, `Primary too bright: ${whitePal.primary}`);
  assert.ok(hexLum(whitePal.surfaceTint) <= 0.14, `Surface too bright: ${whitePal.surfaceTint}`);

  // Extreme pitch-black artwork must lift primary enough for visible UI accents
  modeRgba = [2, 2, 3, 255];
  const darkPal = sandbox.window.__retuneAtmosphere.extractContrastSafePalette({});
  assert.ok(darkPal);
  assert.ok(hexLum(darkPal.primary) >= 0.44, `Primary too dark: ${darkPal.primary}`);
  assert.ok(hexLum(darkPal.surfaceTint) <= 0.14);
});

test('REBIRTH Media Design & Layouts define seamless atmosphere, BiDi plaintext, and narrow-width responsiveness', () => {
  const mediaCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-media-design.css'), 'utf8');
  const layoutsCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');

  assert.match(mediaCss, /html\[data-retune-media="true"\]:not\(\[data-retune-safe-mode="true"\]\)/);
  assert.match(mediaCss, /#background-gradient/);
  assert.match(mediaCss, /#retune-media-atmosphere/);
  assert.match(mediaCss, /unicode-bidi:\s*plaintext/);
  assert.match(mediaCss, /data-retune-playerbar="docked"/);
  assert.match(mediaCss, /data-retune-playerbar="compact"/);

  assert.match(layoutsCss, /data-retune-layout="retune-signature"/);
  assert.match(layoutsCss, /data-retune-layout="cinematic"/);
  assert.match(layoutsCss, /@media \(max-width:\s*940px\)/);

  const ytm = getAdapter('youtube-music');
  assert.equal(ytm.layoutPresets[0].id, 'retune-canvas');
  assert.equal(ytm.layoutPresets[1].id, 'retune-signature');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-prof-rebirth-'));
  try {
    const pm = new ProfileManager(tmp);
    const p = pm.ensureDefaultProfile({ id: 'youtube-music', name: 'YouTube Music' });
    assert.equal(p.portable.layoutPreset, 'retune-canvas');
    assert.equal(p.portable.themeId, 'champagne');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
