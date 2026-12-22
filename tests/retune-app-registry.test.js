'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  AppRegistry,
  validateAppUrl,
  sanitizeLaunchArgs,
  inferAdapterForUrl
} = require('../src/core/app-registry');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'retune-apps-test-'));
}

test('validateAppUrl enforces HTTPS/loopback HTTP and blocks dangerous schemes & embedded credentials', () => {
  assert.equal(validateAppUrl('https://x.com').ok, true);
  assert.equal(validateAppUrl('http://127.0.0.1:4123/ytm').ok, true);
  assert.equal(validateAppUrl('http://localhost:8080/app').ok, true);
  assert.equal(validateAppUrl('https://example.com:8080/').ok, true);
  assert.equal(validateAppUrl('http://example.com/').ok, false);
  assert.equal(validateAppUrl('javascript:alert(1)').ok, false);
  assert.equal(validateAppUrl('file:///C:/Windows/System32').ok, false);
  assert.equal(validateAppUrl('https://user:pass@example.com').ok, false);
});

test('sanitizeLaunchArgs strictly filters to safe allowlist', () => {
  assert.deepEqual(
    sanitizeLaunchArgs(['--mute-audio', '--disable-web-security', '--no-sandbox', '--force-dark-mode']),
    ['--mute-audio', '--force-dark-mode']
  );
});

test('AppRegistry supports built-in apps, BYO-Web CRUD, and multiple isolated instances', () => {
  const dir = makeTempDir();
  try {
    const reg = new AppRegistry(dir);
    const builtins = reg.listApps();
    assert.ok(builtins.some((a) => a.id === 'youtube-music'));
    assert.ok(builtins.some((a) => a.id === 'x'));
    assert.ok(builtins.some((a) => a.id === 'instagram'));

    const reddit = reg.createApp({
      name: 'Reddit',
      url: 'https://www.reddit.com',
      category: 'social'
    });
    assert.equal(reddit.adapterId, 'generic-web');
    assert.equal(reddit.supportTier, 'generic');

    const workX = reg.createApp({
      name: 'X (Work)',
      url: 'https://x.com',
      category: 'social',
      sessionId: 'session-x-work'
    });
    assert.equal(workX.adapterId, 'x-social');
    assert.notEqual(workX.sessionId, reg.getApp('x').sessionId);

    const updated = reg.updateApp(reddit.id, { favorite: true, customCss: 'main { max-width: 900px; }' });
    assert.equal(updated.favorite, true);
    assert.match(updated.customCss, /900px/);

    // Built-in apps cannot be deleted; custom apps can
    assert.throws(() => reg.deleteApp('youtube-music'), /cannot be deleted/i);
    reg.deleteApp(reddit.id);
    assert.equal(reg.getApp(reddit.id), null);

    // Reload persistence
    const reg2 = new AppRegistry(dir);
    assert.ok(reg2.getApp(workX.id));
    assert.equal(inferAdapterForUrl('https://music.youtube.com/'), 'youtube-music');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
