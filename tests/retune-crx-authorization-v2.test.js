'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { ChromiumExtensionManager, analyzeManifest } = require('../src/core/chromium-extension-manager');

test('analyzeManifest supports webNavigation & exposes privacy as read-only without unsupported failure', () => {
  const meta = analyzeManifest({
    manifest_version: 2,
    name: 'Test Nav & Privacy',
    version: '1.2.3',
    permissions: ['storage', 'webNavigation', 'privacy', 'webRequest', 'https://music.youtube.com/*'],
    background: { scripts: ['bg.js'] }
  });

  assert.equal(meta.compatibility.unsupportedPermissions.includes('webNavigation'), false);
  assert.equal(meta.compatibility.unsupportedPermissions.includes('privacy'), false);
  assert.equal(meta.compatibility.emulatedApis.includes('webNavigation'), true);
  assert.deepEqual(meta.compatibility.readonlyApis, ['privacy (read-only)']);
});

test('ChromiumExtensionManager migrates v1->v2 safely and never silently authorizes apps via Disable toggle', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-crx-v2-'));
  try {
    const extSrc = path.join(dir, 'sample-ext');
    fs.mkdirSync(extSrc, { recursive: true });
    fs.writeFileSync(
      path.join(extSrc, 'manifest.json'),
      JSON.stringify({
        manifest_version: 2,
        name: 'Sample Extension',
        version: '1.0.0',
        permissions: ['storage', 'webNavigation', 'privacy'],
        background: { scripts: ['bg.js'] }
      })
    );
    fs.writeFileSync(path.join(extSrc, 'bg.js'), '// noop');

    // Simulate legacy retune.crx.v1 registry with YouTube Music allowed
    const regPath = path.join(dir, 'retune-chromium-extensions.json');
    const installPath = path.join(dir, 'chromium-extensions', 'crx-legacy-1');
    fs.mkdirSync(installPath, { recursive: true });
    fs.cpSync(extSrc, installPath, { recursive: true });
    fs.writeFileSync(
      regPath,
      JSON.stringify({
        schema: 'retune.crx.v1',
        extensions: [
          {
            id: 'crx-legacy-1',
            name: 'Sample Extension',
            version: '1.0.0',
            manifestVersion: 2,
            installPath,
            enabled: true,
            allowedAppIds: ['youtube-music']
          }
        ]
      })
    );

    const mgr = new ChromiumExtensionManager(dir);
    const loaded = mgr.getExtension('crx-legacy-1');
    assert.equal(loaded.accessMode, 'selected-apps');
    assert.deepEqual(loaded.disabledAppIds, []);

    // Legacy allowed app remains active; unrelated app stays unauthorized (deny-by-default)
    assert.equal(mgr.isExtensionAuthorizedForApp('crx-legacy-1', 'youtube-music'), true);
    assert.equal(mgr.isExtensionAuthorizedForApp('crx-legacy-1', 'x-web'), false);

    // Clearing disabled on unauthorized x-web MUST NOT grant access!
    mgr.setAppDisabled('crx-legacy-1', 'x-web', true);
    mgr.setAppDisabled('crx-legacy-1', 'x-web', false);
    assert.equal(mgr.isExtensionAuthorizedForApp('crx-legacy-1', 'x-web'), false);

    // Excluding youtube-music pauses it without erasing allowedAppIds
    mgr.setAppDisabled('crx-legacy-1', 'youtube-music', true);
    assert.equal(mgr.isExtensionAuthorizedForApp('crx-legacy-1', 'youtube-music'), false);
    assert.equal(mgr.getEffectiveAppStatus('crx-legacy-1', 'youtube-music').status, 'excluded-on-app');
    assert.deepEqual(mgr.getExtension('crx-legacy-1').allowedAppIds, ['youtube-music']);

    // Re-enabling on youtube-music restores active status cleanly
    mgr.setAppDisabled('crx-legacy-1', 'youtube-music', false);
    assert.equal(mgr.isExtensionAuthorizedForApp('crx-legacy-1', 'youtube-music'), true);

    // Explicit grant & all-except mode with exclusion
    mgr.grantAppAccess('crx-legacy-1', 'x-web');
    assert.equal(mgr.isExtensionAuthorizedForApp('crx-legacy-1', 'x-web'), true);
    mgr.setAccessMode('crx-legacy-1', 'all-except');
    mgr.setAppDisabled('crx-legacy-1', 'instagram', true);
    assert.equal(mgr.isExtensionAuthorizedForApp('crx-legacy-1', 'soundcloud'), true);
    assert.equal(mgr.isExtensionAuthorizedForApp('crx-legacy-1', 'instagram'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
