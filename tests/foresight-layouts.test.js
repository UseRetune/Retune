'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  VALID_LAYOUT_ARCHITECTURES,
  makeDefaultCanvasConfig,
  normalizeCanvasConfig,
  normalizeStudioLayout
} = require('../src/core/layout-schema');
const {
  RESOURCE_BUDGETS,
  makeDefaultResonanceConfig,
  normalizeResonanceConfig
} = require('../src/core/resonance-mixer-schema');

const ROOT = path.resolve(__dirname, '..');

test('FORESIGHT structural layout architectures preserve signature default and normalize safely', () => {
  const expected = ['signature', 'horizon', 'orbit', 'focus', 'gallery', 'console'];
  for (const id of expected) {
    assert.ok(VALID_LAYOUT_ARCHITECTURES.has(id), `Missing layout architecture: ${id}`);
  }
  assert.equal(makeDefaultCanvasConfig().layoutArchitecture, 'signature');

  for (const id of expected) {
    const roundTrip = normalizeStudioLayout({ canvas: { layoutArchitecture: id } });
    assert.equal(roundTrip.canvas.layoutArchitecture, id);
  }
  assert.equal(normalizeCanvasConfig({ layoutArchitecture: 'invalid-xyz' }).layoutArchitecture, 'signature');
  assert.equal(normalizeCanvasConfig({ layoutArchitecture: '' }).layoutArchitecture, 'signature');
});

test('FORESIGHT Gaming Resource Budget normalizes and defaults cleanly', () => {
  assert.deepEqual(RESOURCE_BUDGETS, ['full', 'balanced', 'gaming']);
  assert.equal(makeDefaultResonanceConfig().resourceBudget, 'balanced');
  for (const b of RESOURCE_BUDGETS) {
    assert.equal(normalizeResonanceConfig({ resourceBudget: b }).resourceBudget, b);
  }
  assert.equal(normalizeResonanceConfig({ resourceBudget: 'turbo-invalid' }).resourceBudget, 'balanced');
});

test('FORESIGHT presentation CSS avoids transition: all and keeps rail layered above stage', () => {
  const presCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation.css'), 'utf8');
  const layCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');
  assert.equal(/transition\s*:\s*all\b/i.test(presCss), false, 'retune-presentation.css must not use transition: all');
  assert.equal(/transition\s*:\s*all\b/i.test(layCss), false, 'retune-layouts.css must not use transition: all');

  // Rail must remain above Cinematic Stage
  assert.match(presCss, /#retune-canvas-rail\s*\{[\s\S]*?z-index:\s*575\s*!important;/);
  assert.match(presCss, /#retune-cinematic-stage\s*\{[\s\S]*?z-index:\s*(?:var\(--rt-layer-stage,\s*570\)|570);/);

  // Every structural layout has real CSS rules
  for (const arch of ['horizon', 'orbit', 'focus', 'gallery', 'console']) {
    assert.ok(presCss.includes(`data-retune-layout-arch="${arch}"`), `Missing CSS for layout arch ${arch}`);
  }
});
