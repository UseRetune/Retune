'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  normalizePlaybackSnapshot,
  sanitizePublicHttpsUrl,
  validateServerBaseUrl
} = require('../src/plugins/playback-types');
const { PluginHost } = require('../src/plugins/plugin-host');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ytm-plugin-host-'));
}

test('sanitizePublicHttpsUrl & validateServerBaseUrl enforce security and SearXNG port 8080 lock', () => {
  assert.equal(sanitizePublicHttpsUrl('https://music.youtube.com/watch?v=abc12345'), 'https://music.youtube.com/watch?v=abc12345');
  assert.equal(sanitizePublicHttpsUrl('https://lh3.googleusercontent.com/cover.jpg'), 'https://lh3.googleusercontent.com/cover.jpg');
  assert.equal(sanitizePublicHttpsUrl('http://music.youtube.com/watch?v=abc'), undefined);
  assert.equal(sanitizePublicHttpsUrl('data:image/png;base64,AAA'), undefined);
  assert.equal(sanitizePublicHttpsUrl('https://127.0.0.1/img.png'), undefined);
  assert.equal(sanitizePublicHttpsUrl('https://example.com:8080/img.png'), undefined);
  assert.equal(sanitizePublicHttpsUrl('https://user:pass@example.com/img.png'), undefined);

  assert.equal(validateServerBaseUrl('http://127.0.0.1:3000/app'), 'http://127.0.0.1:3000');
  assert.equal(validateServerBaseUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(validateServerBaseUrl('https://dreamcod.now/app'), 'https://dreamcod.now');
  assert.equal(sanitizePublicHttpsUrl('https://dreamcod.now/users/alice'), 'https://dreamcod.now/users/alice');
  assert.equal(validateServerBaseUrl('https://dreamcod.example/path'), 'https://dreamcod.example');
  assert.equal(validateServerBaseUrl('http://127.0.0.1:8080'), null);
  assert.equal(validateServerBaseUrl('https://dreamcod.example:8080'), null);
  assert.equal(validateServerBaseUrl('http://192.168.1.50:3000'), null);
  assert.equal(validateServerBaseUrl('http://user:pw@127.0.0.1:3000'), null);
});

test('normalizePlaybackSnapshot produces clean provider-independent payloads', () => {
  assert.equal(normalizePlaybackSnapshot(null), null);
  assert.equal(normalizePlaybackSnapshot({ title: '   ' }), null);

  const snap = normalizePlaybackSnapshot({
    title: '  Midnight\nCity  ',
    artist: 'M83',
    album: 'Hurry Up',
    artworkUrl: 'data:image/png;base64,123',
    listenUrl: 'https://music.youtube.com/watch?v=dX3k_QDnzHE',
    providerName: 'Custom Player',
    providerId: 'custom-player',
    status: 'playing',
    durationMs: 200000,
    positionMs: 250000
  });

  assert.equal(snap.title, 'Midnight City');
  assert.equal(snap.artist, 'M83');
  assert.equal(snap.artworkUrl, undefined);
  assert.equal(snap.listenUrl, 'https://music.youtube.com/watch?v=dX3k_QDnzHE');
  assert.equal(snap.providerId, 'custom-player');
  assert.equal(snap.positionMs, 200000);
});

test('PluginHost enforces opt-in install/enable/disable/uninstall lifecycle and isolates playback', async () => {
  const dir = makeTempDir();
  const events = [];
  const host = new PluginHost({ userDataDir: dir });

  host.register({
    id: 'test-plugin',
    name: 'Test Plugin',
    version: '1.0.0',
    official: true,
    defaultConfig: { flag: true },
    create() {
      return {
        install() { events.push('install'); },
        start() { events.push('start'); },
        stop() { events.push('stop'); },
        uninstall() { events.push('uninstall'); },
        onPlaybackUpdate(snap) { events.push(`update:${snap.title}`); },
        onPlaybackClear() { events.push('clear'); },
        getPublicState() { return { custom: 'ok' }; }
      };
    }
  });

  // 1. Uninstalled plugin receives zero playback events
  host.emitPlayback({ title: 'Track One', artist: 'Artist A', status: 'playing' });
  assert.deepEqual(events, []);
  assert.equal(host.getPluginState('test-plugin').installed, false);
  assert.equal(host.getPluginState('test-plugin').enabled, false);

  // 2. Install disabled still receives zero playback events
  await host.install('test-plugin', { enable: false });
  host.emitPlayback({ title: 'Track Two', artist: 'Artist B', status: 'playing' });
  assert.deepEqual(events, ['install']);

  // 3. Enable starts plugin and immediately replays current active snapshot
  await host.enable('test-plugin');
  assert.deepEqual(events, ['install', 'start', 'update:Track Two']);

  // 4. Disable clears & stops cleanly, preserving installation
  await host.disable('test-plugin');
  host.emitPlayback({ title: 'Track Three', artist: 'Artist C', status: 'playing' });
  assert.deepEqual(events, ['install', 'start', 'update:Track Two', 'clear', 'stop']);
  assert.equal(host.getPluginState('test-plugin').installed, true);
  assert.equal(host.getPluginState('test-plugin').enabled, false);

  // 5. Uninstall resets state cleanly
  await host.uninstall('test-plugin');
  assert.deepEqual(events, ['install', 'start', 'update:Track Two', 'clear', 'stop', 'uninstall']);
  assert.equal(host.getPluginState('test-plugin').installed, false);

  fs.rmSync(dir, { recursive: true, force: true });
});
