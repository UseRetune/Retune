'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { WorkspaceStore, DEFAULT_PREFS } = require('../src/core/workspace-store');
const { createFidelityKernel } = require('../src/runtime/retune-fidelity-worklet');
const { FidelityModelManager } = require('../src/core/fidelity-models');

const REPO_ROOT = path.resolve(__dirname, '..');

test('BUG-09: WorkspaceStore preserves all 7 custom visualEffects keys including animatedEq, ambientBackdrop, microPress, audioReactive', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-bug09-'));
  try {
    const store = new WorkspaceStore(tmpDir);
    assert.deepEqual(Object.keys(DEFAULT_PREFS.visualEffects).sort(), [
      'ambientBackdrop',
      'animatedEq',
      'audioReactive',
      'glow',
      'microPress',
      'pointerSheen',
      'transitions'
    ]);

    const updated = store.updatePrefs({
      visualQuality: 'custom',
      visualEffects: {
        glow: false,
        transitions: true,
        pointerSheen: false,
        animatedEq: false,
        ambientBackdrop: false,
        microPress: false,
        audioReactive: false
      }
    });
    assert.equal(updated.visualEffects.animatedEq, false);
    assert.equal(updated.visualEffects.ambientBackdrop, false);
    assert.equal(updated.visualEffects.microPress, false);
    assert.equal(updated.visualEffects.audioReactive, false);

    // Re-instantiate from disk to prove persistence (not erased on load)
    const reloaded = new WorkspaceStore(tmpDir);
    const snap = reloaded.getSnapshot();
    assert.equal(snap.prefs.visualEffects.animatedEq, false);
    assert.equal(snap.prefs.visualEffects.ambientBackdrop, false);
    assert.equal(snap.prefs.visualEffects.microPress, false);
    assert.equal(snap.prefs.visualEffects.audioReactive, false);
    assert.equal(snap.prefs.visualEffects.transitions, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BUG-01: Fidelity kernel supports windowed Date.now RTF measurement when performance.now is unavailable and exposes honest Signal-Path counters', () => {
  const origPerf = globalThis.performance;
  try {
    // Simulate Chromium AudioWorkletGlobalScope where `performance` is undefined
    Object.defineProperty(globalThis, 'performance', {
      value: undefined,
      configurable: true,
      writable: true
    });

    const mgr = new FidelityModelManager(REPO_ROOT);
    const v2 = mgr.getModelWeights('retune-spectral-bwe-v2');
    const kernel = createFidelityKernel(48000);
    const inL = new Float32Array(128);
    const inR = new Float32Array(128);
    const outL = new Float32Array(128);
    const outR = new Float32Array(128);
    for (let i = 0; i < 128; i++) {
      inL[i] = 0.25 * Math.sin((2 * Math.PI * 300 * i) / 48000);
      inR[i] = 0.25 * Math.sin((2 * Math.PI * 300 * i) / 48000 + 0.3);
    }

    let lastStats = null;
    for (let blk = 0; blk < 260; blk++) {
      lastStats = kernel.processStereo(
        inL,
        inR,
        outL,
        outR,
        {
          mode: 'neural-spectral-v2',
          restorationStage: 'neural-spectral-v2',
          spatialEnabled: false,
          restorationAmount: 0.75
        },
        v2
      );
    }

    assert.equal(lastStats.timingSource, 'date-now-windowed');
    assert.equal(typeof lastStats.belowResolution, 'boolean');
    assert.equal(lastStats.processedBlocks, 260);
    assert.equal(lastStats.processedFrames, 260 * 128);
    assert.ok(lastStats.inferenceExecutions > 0);
    assert.equal(lastStats.audioSignalPresent, true);
    assert.equal(lastStats.neuralContributing, true);
    assert.ok(lastStats.inputRmsDb > -30 && lastStats.inputRmsDb < 0);
    assert.ok(lastStats.neuralResidualRmsDb > -100);
    assert.ok(lastStats.deltaRmsDb > -100);

    // Silence must honestly report audioSignalPresent: false and neuralContributing: false
    const silKernel = createFidelityKernel(48000);
    const sil = new Float32Array(128);
    const silStats = silKernel.processStereo(sil, sil, outL, outR, {
      mode: 'neural-spectral-v2',
      restorationStage: 'neural-spectral-v2'
    }, v2);
    assert.equal(silStats.audioSignalPresent, false);
    assert.equal(silStats.neuralContributing, false);
  } finally {
    Object.defineProperty(globalThis, 'performance', {
      value: origPerf,
      configurable: true,
      writable: true
    });
  }
});

test('BUG-08 & hibernation cleanup: WorkspaceStore exposes hibernateInactiveWorkspaces and WindowManager resolves shared-session permissions per active WebContents dynamically', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-bug08-'));
  try {
    const store = new WorkspaceStore(tmpDir);
    assert.equal(store.getSnapshot().prefs.hibernateInactiveWorkspaces, true);
    const p2 = store.updatePrefs({ hibernateInactiveWorkspaces: false });
    assert.equal(p2.hibernateInactiveWorkspaces, false);

    // Static contract guard in window-manager.js: ensure permission handler lives inside getElectronSession with dynamic resolveGuestContext
    const wmSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'desktop', 'window-manager.js'), 'utf8');
    const handlerCount = (wmSrc.match(/setPermissionRequestHandler\s*\(/g) || []).length;
    assert.equal(handlerCount, 1, 'Shared Electron session must attach only one authoritative permission handler');
    assert.ok(wmSrc.includes('resolveGuestContext'), 'Permission handler must resolve app context dynamically per WebContents');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
