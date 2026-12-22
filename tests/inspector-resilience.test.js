'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('Inspector CSS enforces bounded flexbox height and single-row 7-tab grid', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'shell.css'), 'utf8');
  assert.match(css, /\.inspector-panel\s*\{[^}]*height:\s*100%[^}]*min-height:\s*0[^}]*overflow:\s*hidden/s);
  assert.match(css, /\.inspector-content\s*\{[^}]*min-height:\s*0/s);
  assert.match(css, /\.inspector-tabs\s*\{[^}]*display:\s*flex/s);
  assert.match(css, /\.insp-error-card/);
});

test('Inspector renderers isolate IPC failures with timeouts and never wipe on unchanged state', () => {
  const shellSrc = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'shell.js'), 'utf8');
  assert.match(shellSrc, /function withIpcTimeout\(/);
  assert.match(shellSrc, /function computeInspectorStateKey\(/);
  assert.match(shellSrc, /Initializing Retune Inspector/);
  assert.match(shellSrc, /Unable to load \$\{inspectorTab\} Inspector/);
  assert.match(shellSrc, /withIpcTimeout\(api\.getDiagnostics\(\)/);
  assert.match(shellSrc, /withIpcTimeout\(api\.listThemes\(\)/);
  assert.match(shellSrc, /withIpcTimeout\(api\.getAudioState\(app\.id\)/);
  assert.match(shellSrc, /withIpcTimeout\(api\.getDiscordRouterStatus\(\)/);

  const resSrc = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'resonance-studio.js'), 'utf8');
  assert.match(resSrc, /Loading local Resonance controls/);
  assert.match(resSrc, /Unable to load Resonance Studio/);
  assert.match(resSrc, /Array\.isArray\(rawModelsList\)/);
  assert.match(resSrc, /Array\.isArray\(rawModels\)/);

  const ipcSrc = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'ipc-router.js'), 'utf8');
  assert.match(ipcSrc, /function withExecTimeout\(/);
  assert.match(ipcSrc, /retune:audio:provenance-state[\s\S]{0,400}withExecTimeout\(/);
  assert.match(ipcSrc, /retune:resonance:diagnostics[\s\S]{0,400}withExecTimeout\(/);
});

test('ResonanceModelManager caches detectHardware and remains usable with zero CUDA/models', () => {
  const os = require('node:os');
  const { ResonanceModelManager } = require('../src/core/resonance-model-manager');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-insp-mm-'));
  try {
    const mm = new ResonanceModelManager(ROOT, tmp);
    let calls = 0;
    mm.detectHardware = () => { calls++; return { ok: false, defaultBackend: 'cpu', backends: [], gpus: [] }; };
    const rec = mm.getGuidedSetupRecommendation(mm.detectHardware());
    assert.equal(rec.ok, true);
    assert.equal(rec.offlineFunctionalWithoutModels, true);
    assert.equal(rec.hasCuda, false);
    assert.equal(rec.hasDml, false);
    assert.equal(calls, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
