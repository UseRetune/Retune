'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { getAdapter, listAdapters, getCapabilityMatrix } = require('../src/adapters/registry');
const { hasCapability } = require('../src/core/capabilities');

const ROOT = path.resolve(__dirname, '..');
const LAYOUTS_CSS = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');
const RUNTIME_JS = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-runtime.js'), 'utf8');

test('Adapter registry exposes capabilities honestly without assuming every site supports audio DSP', () => {
  const all = listAdapters();
  assert.ok(all.length >= 8);

  const ytm = getAdapter('youtube-music');
  assert.equal(ytm.supportTier, 'official');
  assert.equal(hasCapability(ytm, 'media', 'audioProcessing'), true);
  assert.equal(hasCapability(ytm, 'media', 'lyrics'), true);
  assert.deepEqual(
    ytm.layoutPresets.map((p) => p.id),
    ['retune-canvas', 'retune-signature', 'cinematic', 'library-centric', 'minimal-listening', 'editorial', 'original', 'custom']
  );

  // DRM-protected providers must accurately declare audioProcessing: false
  const spotify = getAdapter('spotify-web');
  assert.equal(spotify.supportTier, 'experimental');
  assert.equal(hasCapability(spotify, 'media', 'audioProcessing'), false);

  // Social apps must declare media/presence false
  const xAdapter = getAdapter('x-social');
  assert.equal(xAdapter.domain, 'social');
  assert.equal(hasCapability(xAdapter, 'media', 'presence'), false);
  assert.equal(hasCapability(xAdapter, 'social', 'columnLayout'), true);

  // Unknown adapter falls back cleanly to generic-web
  assert.equal(getAdapter('non-existent').id, 'generic-web');

  const matrix = getCapabilityMatrix();
  assert.equal(matrix.length, all.length);
});

test('retune-layouts.css defines genuine structural rules for YTM presets & Safe Mode recovery', () => {
  assert.match(LAYOUTS_CSS, /data-retune-layout="library-centric"[\s\S]*ytmusic-guide-renderer/);
  assert.match(LAYOUTS_CSS, /data-retune-layout="minimal-listening"[\s\S]*ytmusic-player-bar/);
  assert.match(LAYOUTS_CSS, /data-retune-shell="true"\s*\]\s*#ytm-cyber-desktop-titlebar/);
  assert.match(LAYOUTS_CSS, /\[data-retune-recovery="true"\]/);
  assert.match(RUNTIME_JS, /studioUndo/);
  assert.match(RUNTIME_JS, /studioRedo/);
  assert.match(RUNTIME_JS, /buildStableSelector/);
});
