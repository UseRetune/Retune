'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('MV3 browser extension uses explicit optional_host_permissions without <all_urls> and bundles Retune runtime', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(!manifest.host_permissions.includes('<all_urls>'));
  assert.ok(!manifest.host_permissions.includes('*://*/*'));
  assert.deepEqual(manifest.host_permissions, ['*://music.youtube.com/*']);
  assert.ok(Array.isArray(manifest.optional_host_permissions));
  assert.ok(manifest.background?.service_worker === 'src/extension/background.js');
  assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));

  const cs = manifest.content_scripts[0];
  assert.ok(cs.css.includes('src/runtime/retune-layouts.css'));
  assert.ok(cs.js.includes('src/runtime/retune-runtime.js'));

  const bgJs = fs.readFileSync(path.join(ROOT, 'src', 'extension', 'background.js'), 'utf8');
  assert.match(bgJs, /chrome\.permissions\.contains/);
});

test('Android mobile host preserves YTM assets, adds Retune runtime assets, and updates label', () => {
  const androidManifest = fs.readFileSync(
    path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
    'utf8'
  );
  assert.match(androidManifest, /android:label="Retune"/);
  assert.match(androidManifest, /android:usesCleartextTraffic="false"/);

  const gradle = fs.readFileSync(path.join(ROOT, 'android', 'app', 'build.gradle.kts'), 'utf8');
  assert.match(gradle, /retune-layouts\.css/);
  assert.match(gradle, /retune-runtime\.js/);

  const assetsDir = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'ytm');
  assert.ok(fs.existsSync(path.join(assetsDir, 'retune-layouts.css')));
  assert.ok(fs.existsSync(path.join(assetsDir, 'retune-runtime.js')));
  assert.ok(fs.existsSync(path.join(assetsDir, 'android-bridge.js')));

  const mainAct = fs.readFileSync(
    path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'ytm', 'cyberneon', 'MainActivity.java'),
    'utf8'
  );
  assert.match(mainAct, /getMobileApps/);
  assert.match(mainAct, /setSafeMode/);
});
