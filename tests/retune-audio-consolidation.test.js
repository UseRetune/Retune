'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function loadAudioEngineSandbox(mockOptions = {}) {
  const engineCode = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-audio-engine.js'), 'utf8');
  let ctxCreateCount = 0;
  let sourceCreateCount = 0;
  let suspendCount = 0;
  const createdContexts = [];

  const mockMedia = {
    paused: false,
    readyState: 4,
    src: 'https://music.youtube.com/stream.webm',
    playbackRate: 1,
    preservesPitch: true,
    mediaKeys: mockOptions.drmProtected ? {} : null,
    addEventListener: () => {}
  };

  class MockAudioContext {
    constructor() {
      ctxCreateCount += 1;
      this.state = 'running';
      this.sampleRate = 48000;
      this.destination = {};
      createdContexts.push(this);
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    suspend() {
      suspendCount += 1;
      this.state = 'suspended';
      return Promise.resolve();
    }
    createBiquadFilter() {
      return { type: '', frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 }, connect() {} };
    }
    createStereoPanner() {
      return { pan: { value: 0 }, connect() {} };
    }
    createGain() {
      return { gain: { value: 1 }, connect() {} };
    }
    createDynamicsCompressor() {
      return {
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 1 },
        attack: { value: 0 },
        release: { value: 0 },
        connect() {}
      };
    }
    createConvolver() {
      return { buffer: null, connect() {} };
    }
    createBuffer(ch, len, sr) {
      return { getChannelData: () => new Float32Array(len), numberOfChannels: ch, sampleRate: sr };
    }
    createDelay() {
      return { delayTime: { value: 0 }, connect() {} };
    }
    createAnalyser() {
      return { fftSize: 128, frequencyBinCount: 64, smoothingTimeConstant: 0.78, minDecibels: -85, maxDecibels: -14 };
    }
    createMediaElementSource() {
      sourceCreateCount += 1;
      if (sourceCreateCount > 1) throw new Error('DOMException: HTMLMediaElement already connected');
      return { connect() {} };
    }
  }

  const syncCalls = [];
  const sandbox = {
    window: {
      AudioContext: MockAudioContext,
      retuneApp: {
        syncAudioState: (s) => syncCalls.push(s)
      }
    },
    document: {
      querySelectorAll: () => (mockOptions.noMedia ? [] : [mockMedia])
    },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout,
    clearTimeout
  };
  sandbox.window.window = sandbox.window;
  vm.runInNewContext(engineCode, sandbox);

  return {
    engine: sandbox.window.__retuneAudioEngine,
    mockMedia,
    syncCalls,
    getCounts: () => ({ ctxCreateCount, sourceCreateCount, suspendCount, createdContexts })
  };
}

test('Authoritative RetuneAudioEngine eliminates duplicate AudioContext & createMediaElementSource', () => {
  const runtimeSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-runtime.js'), 'utf8');
  assert.equal(runtimeSrc.includes('universalAudioCtx'), false);
  assert.equal(runtimeSrc.includes('createMediaElementSource'), false);

  const contentSrc = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');
  assert.equal(contentSrc.includes('releaseVisualizerContextIfIdle'), true);

  const { engine, mockMedia, syncCalls, getCounts } = loadAudioEngineSandbox();
  assert.ok(engine);

  // First DSP change attaches exactly one AudioContext and one MediaElementSource
  const res1 = engine.applyState({ bass: 8, treble: 4, speed: 1.25, preservesPitch: false }, { source: 'ytm-fx' });
  assert.equal(res1.attached, true);
  assert.equal(mockMedia.playbackRate, 1.25);
  assert.equal(mockMedia.preservesPitch, false);
  assert.equal(syncCalls.length, 1);

  // Subsequent changes reuse the same AudioContext and source without re-creating
  engine.applyState({ reverb: 40, lowpass: 3500 }, { source: 'retune-shell' });
  assert.equal(getCounts().ctxCreateCount, 1);
  assert.equal(getCounts().sourceCreateCount, 1);
  assert.equal(syncCalls.length, 1); // shell-originated change does not echo back

  // Critical regression: stopping visualizer NEVER suspends bound DSP AudioContext
  const suspended = engine.releaseVisualizerContextIfIdle();
  assert.equal(suspended, false);
  assert.equal(getCounts().suspendCount, 0);
  assert.equal(engine.getDiagnostics().contextState, 'running');
});

test('RetuneAudioEngine preserves user FX over late bootstrap hydration and guards DRM mediaKeys', () => {
  const { engine, mockMedia } = loadAudioEngineSandbox({ drmProtected: true });
  const drmRes = engine.applyState({ bass: 6, speed: 1.15 }, { source: 'ytm-fx' });
  assert.equal(drmRes.drmBlocked, true);
  assert.equal(drmRes.attached, false);
  assert.equal(mockMedia.playbackRate, 1.15);

  const standard = loadAudioEngineSandbox({ drmProtected: false });
  standard.engine.applyState({ bass: 9, reverb: 45 }, { source: 'ytm-fx' });
  const bootAttempt = standard.engine.hydrateInitial({ bass: 0, reverb: 0 }, { source: 'bootstrap' });
  assert.equal(bootAttempt.skipped, true);
  assert.equal(standard.engine.getState().bass, 9);
  assert.equal(standard.engine.getState().reverb, 45);
});
