'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { RetuneExtensionManager } = require('../src/core/sdk-runtime');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'retune-sdk-test-'));
}

test('RetuneExtensionManager enforces strict app/origin scoping and Safe Mode isolation', () => {
  const dir = makeTempDir();
  try {
    const mgr = new RetuneExtensionManager(dir);
    const plugins = mgr.listPlugins();
    assert.ok(plugins.some((p) => p.id === 'ytm-quick-bookmarks'));
    assert.ok(plugins.every((p) => p.enabled === false)); // Strictly opt-in by default

    // Enable YTM-only plugin
    mgr.setPluginEnabled('ytm-quick-bookmarks', true);

    const ytmActive = mgr.getActiveExtensionsForContext({
      appId: 'youtube-music',
      origin: 'https://music.youtube.com',
      safeMode: false
    });
    assert.equal(ytmActive.plugins.length, 1);
    assert.equal(ytmActive.plugins[0].id, 'ytm-quick-bookmarks');

    // Must NEVER leak to Instagram or X
    const igActive = mgr.getActiveExtensionsForContext({
      appId: 'instagram',
      origin: 'https://www.instagram.com',
      safeMode: false
    });
    assert.equal(igActive.plugins.length, 0);

    // Safe Mode disables everything
    const safeActive = mgr.getActiveExtensionsForContext({
      appId: 'youtube-music',
      origin: 'https://music.youtube.com',
      safeMode: true
    });
    assert.equal(safeActive.plugins.length, 0);

    // Global plugin requires explicit global consent
    assert.throws(() => mgr.setPluginEnabled('compact-focus-mode', true), /global consent/i);
    mgr.setPluginEnabled('compact-focus-mode', true, { confirmGlobal: true });

    // User scripts scoped per app & auto-disabled on repeated errors
    const s = mgr.saveScript({
      name: 'Clean Feed',
      targetApps: ['x'],
      code: 'return () => {};'
    });
    assert.equal(
      mgr.getActiveExtensionsForContext({ appId: 'x', origin: 'https://x.com' }).scripts.length,
      1
    );
    assert.equal(
      mgr.getActiveExtensionsForContext({ appId: 'youtube-music', origin: 'https://music.youtube.com' }).scripts.length,
      0
    );

    mgr.recordExtensionError('script', s.id, 'err1');
    mgr.recordExtensionError('script', s.id, 'err2');
    const tripped = mgr.recordExtensionError('script', s.id, 'err3');
    assert.equal(tripped.enabled, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
