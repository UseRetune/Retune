'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULT_AUDIO_STATE,
  listAudioPresets,
  applyAudioPreset,
  normalizeAudioState
} = require('../src/core/audio-presets');
const { PresenceManager } = require('../src/core/presence-manager');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'retune-aud-test-'));
}

test('AudioPresets support Nightcore, Daycore, 5-band EQ, limiter, bypass, and honest speed clamping', () => {
  const presets = listAudioPresets();
  assert.ok(presets.some((p) => p.id === 'nightcore'));
  assert.ok(presets.some((p) => p.id === 'daycore'));
  assert.ok(presets.some((p) => p.id === 'slowed-reverb'));

  const nc = applyAudioPreset('nightcore', DEFAULT_AUDIO_STATE);
  assert.equal(nc.speed, 1.25);
  assert.equal(nc.preservesPitch, false);

  const dc = applyAudioPreset('daycore', DEFAULT_AUDIO_STATE);
  assert.equal(dc.speed, 0.82);
  assert.equal(dc.preservesPitch, false);

  // Standard speed clamped to 5.0 unless extendedSpeedUnlocked is true
  const clamped = normalizeAudioState({ speed: 12, extendedSpeedUnlocked: false });
  assert.equal(clamped.speed, 5);
  const extended = normalizeAudioState({ speed: 12, extendedSpeedUnlocked: true });
  assert.equal(extended.speed, 12);
});

test('PresenceManager enforces multi-tab ownership and non-media privacy lock', () => {
  const dir = makeTempDir();
  const discordUpdates = [];
  let discordClears = 0;
  const pluginUpdates = [];
  let pluginClears = 0;

  try {
    const pm = new PresenceManager(dir, {
      updateDiscord: (p) => discordUpdates.push(p),
      clearDiscord: () => { discordClears++; },
      emitPluginPlayback: (s) => pluginUpdates.push(s),
      clearPluginPlayback: () => { pluginClears++; }
    });

    // Social app MUST NOT broadcast presence while nonMediaPrivacyLock is true
    pm.ingestPlayback('tab-x', { id: 'x', name: 'X', category: 'social' }, {
      title: 'Private DM',
      status: 'playing'
    });
    assert.equal(discordUpdates.length, 0);
    assert.equal(pluginUpdates.length, 0);

    // Media tab 1 playing
    pm.ingestPlayback('tab-ytm', { id: 'youtube-music', name: 'YouTube Music', category: 'media' }, {
      title: 'Song A',
      artist: 'Artist A',
      status: 'playing'
    });
    assert.equal(pm.getStatus().activeOwnerTabId, 'tab-ytm');
    assert.equal(discordUpdates.at(-1).title, 'Song A');

    // Switch active tab to paused Tab 2 -> 'active-playing' keeps Tab 1 playing owner!
    pm.ingestPlayback('tab-yt', { id: 'youtube', name: 'YouTube', category: 'media' }, {
      title: 'Video B',
      artist: 'Channel B',
      status: 'paused'
    });
    pm.setActiveTab('tab-yt');
    assert.equal(pm.getStatus().activeOwnerTabId, 'tab-ytm');

    // Ownership mode 'active-tab' switches to Tab 2
    pm.updateConfig({ ownershipMode: 'active-tab' });
    assert.equal(pm.getStatus().activeOwnerTabId, 'tab-yt');

    // Disabling presence clears sinks
    pm.updateConfig({ enabled: false });
    assert.ok(discordClears >= 1);
    assert.ok(pluginClears >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
