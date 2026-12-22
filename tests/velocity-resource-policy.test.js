'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ResonanceRuntime } = require('../src/core/resonance-runtime');
const { ResonanceModelManager } = require('../src/core/resonance-model-manager');

const ROOT = path.resolve(__dirname, '..');

test('VELOCITY effectivePolicy matches Full/Balanced/Gaming priority hierarchy', () => {
  const rt = new ResonanceRuntime({ repoRoot: ROOT });

  rt.config.resourceBudget = 'gaming';
  let p = rt.getDiagnostics().effectivePolicy;
  assert.equal(p.cudaMemLimitMb, 1536);
  assert.equal(p.alignerBackend, 'cpu');
  assert.equal(p.alignerIdleUnloadMs, 10000);
  assert.equal(p.visualFpsCap, 24);
  assert.equal(p.priorityOrder[0], 'audio-output');
  assert.equal(p.priorityOrder[1], 'cached-lyric-render');

  rt.config.resourceBudget = 'balanced';
  p = rt.getDiagnostics().effectivePolicy;
  assert.equal(p.cudaMemLimitMb, 3072);
  assert.equal(p.alignerBackend, 'auto');
  assert.equal(p.alignerIdleUnloadMs, 30000);
  assert.equal(p.visualFpsCap, 45);

  rt.config.resourceBudget = 'full';
  p = rt.getDiagnostics().effectivePolicy;
  assert.equal(p.cudaMemLimitMb, 0);
  assert.equal(p.alignerBackend, 'auto');
  assert.equal(p.alignerIdleUnloadMs, 60000);
  assert.equal(p.visualFpsCap, 60);
});

test('VELOCITY _waitForAudioHeadroom defers under contention with hysteresis cooldown', async () => {
  const rt = new ResonanceRuntime({ repoRoot: ROOT });
  rt.state = 'active';
  rt.config.enabled = true;
  rt.metrics.rtf = 0.91;
  assert.equal(rt.deferredAnalysisCount, 0);
  await rt._waitForAudioHeadroom(150);
  assert.equal(rt.deferredAnalysisCount, 1);
  assert.ok(rt._contentionCooldownUntil > Date.now());
  // Even after RTF recovers momentarily, cooldown tracks contention cleanly
  rt.metrics.rtf = 0.35;
  await rt._waitForAudioHeadroom(50);
  assert.equal(rt.deferredAnalysisCount, 2);
});

test('VELOCITY unified worker handles aligner-only startup followed by ensureStarted()', async () => {
  const userDataDir = path.join(process.env.APPDATA || '', 'retune');
  const alignerPath = path.join(userDataDir, 'resonance-models', 'wav2vec2-base-960h.onnx');
  if (!fs.existsSync(alignerPath)) return;

  const mm = new ResonanceModelManager(ROOT, userDataDir);
  const rt = new ResonanceRuntime({ repoRoot: ROOT, modelManager: mm });
  try {
    // Aligner-only startup keeps worker alive while stems remain disabled
    await rt._ensureAlignerStarted();
    assert.ok(rt.child && rt.child.pid > 0);
    assert.equal(rt.state, 'disabled');
    assert.equal(rt.lastHardware, null);

    // Enabling stems upgrades the SAME single worker PID with hardware + RTNP handshake
    const pidBefore = rt.child.pid;
    await rt.ensureStarted();
    assert.equal(rt.child.pid, pidBefore, 'must reuse single unified worker PID');
    assert.ok(rt.lastHardware && rt.lastHardware.ok);
    assert.equal(rt._binaryTransportSupported, true);

    await rt.shutdown('disabled');
    assert.equal(rt.getDiagnostics().workerPid, null);
    assert.equal(rt.getDiagnostics().alignerWorkerPid, null);
  } finally {
    await rt.shutdown('disabled');
  }
});

test('VELOCITY Stage close disposes LivingLyricsController and clears host ref', () => {
  const pres = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation-engine.js'), 'utf8');
  const idx = pres.indexOf('function ensureStageDom()');
  const block = pres.slice(idx, idx + 900);
  assert.ok(block.includes('__livingLyricsCtrl'), 'ensureStageDom must clean up __livingLyricsCtrl on close');
  assert.ok(block.includes('dispose()'), 'ensureStageDom must call dispose() on close');
  assert.ok(block.includes('bodyLivingHostRef = null'), 'ensureStageDom must null bodyLivingHostRef on close');
});
