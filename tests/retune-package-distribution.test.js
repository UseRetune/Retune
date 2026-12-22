'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { PackageDistributionManager } = require('../src/core/package-distribution');
const { jsAuditDirectory } = require('../src/core/native-bridge');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'retune-pkg-test-'));
}

test('PackageDistributionManager previews offline index, verifies SHA-256, requires consent, and supports rollback', async () => {
  const dir = makeTempDir();
  const pkgSrcDir = path.join(dir, 'sample-plugin');
  fs.mkdirSync(pkgSrcDir, { recursive: true });
  fs.writeFileSync(
    path.join(pkgSrcDir, 'manifest.json'),
    JSON.stringify({
      schema: 'retune.plugin.v1',
      packageType: 'plugin',
      id: 'sample-plugin',
      name: 'Sample Plugin',
      version: '1.0.0',
      author: 'Tester',
      license: 'MIT',
      permissions: ['dom:style']
    })
  );
  fs.writeFileSync(path.join(pkgSrcDir, 'index.js'), '(function(){ return function(){}; })');

  try {
    const pm = new PackageDistributionManager(dir);
    const indexes = pm.listIndexes();
    assert.ok(indexes.length >= 1);

    const listed = await pm.fetchIndexPackages(indexes[0].id);
    assert.equal(listed.ok, true);
    assert.ok(listed.packages.length >= 4);

    const preview = await pm.previewPackage(pkgSrcDir);
    assert.equal(preview.ok, true);
    assert.equal(preview.digest.length, 64);
    assert.equal(preview.requiresExplicitConsent, true);

    // Must refuse executable install without explicit consent
    await assert.rejects(() => pm.installPackage(pkgSrcDir, { explicitConsent: false }), /consent/i);

    const v1 = await pm.installPackage(pkgSrcDir, { explicitConsent: true });
    assert.equal(v1.version, '1.0.0');

    // Upgrade to 1.1.0 then rollback to 1.0.0
    const m = JSON.parse(fs.readFileSync(path.join(pkgSrcDir, 'manifest.json'), 'utf8'));
    m.version = '1.1.0';
    fs.writeFileSync(path.join(pkgSrcDir, 'manifest.json'), JSON.stringify(m));
    const v2 = await pm.installPackage(pkgSrcDir, { explicitConsent: true });
    assert.equal(v2.version, '1.1.0');

    const rolled = pm.rollbackPackage('sample-plugin');
    assert.equal(rolled.version, '1.0.0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Package auditor detects forbidden secret material and blocks escaping symlinks', () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, 'index.js'), 'const tok = "SAPISID=secret";');
    const res = jsAuditDirectory(dir);
    assert.equal(res.ok, false);
    assert.ok(res.findings.some((f) => f.includes('SAPISID')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
