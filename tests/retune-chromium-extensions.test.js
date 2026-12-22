'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { ChromiumExtensionManager, matchUrlPattern } = require('../src/core/chromium-extension-manager');

const ROOT = path.resolve(__dirname, '..');

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'retune-crx-test-'));
}

// Build a minimal valid uncompressed (STORE) ZIP buffer in pure JS for testing
function buildTestZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const ent of entries) {
    const nameBuf = Buffer.from(ent.name, 'utf8');
    const dataBuf = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(ent.data || '', 'utf8');
    const extAttrs = ent.symlink ? (0o120777 << 16) : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 8); // STORE
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    localParts.push(lfh, nameBuf, dataBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 10); // STORE
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(extAttrs >>> 0, 38);
    cdh.writeUInt32LE(offset, 42);

    cdParts.push(cdh, nameBuf);
    offset += 30 + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function wrapAsCrx3(zipBuf) {
  const headerPayload = Buffer.from('mock-crx3-protobuf-header');
  const prefix = Buffer.alloc(12);
  prefix.write('Cr24', 0, 'ascii');
  prefix.writeUInt32LE(3, 4);
  prefix.writeUInt32LE(headerPayload.length, 8);
  return Buffer.concat([prefix, headerPayload, zipBuf]);
}

test('ChromiumExtensionManager installs MV2 & MV3 directories, enforces per-app scoping, and reports honest compatibility', () => {
  const dir = makeTmpDir();
  const mgr = new ChromiumExtensionManager(dir);

  const mv2 = mgr.installFromDirectory(path.join(ROOT, 'tests', 'fixtures', 'ext-mv2-demo'));
  const mv3 = mgr.installFromDirectory(path.join(ROOT, 'tests', 'fixtures', 'ext-mv3-demo'));

  assert.equal(mv2.manifestVersion, 2);
  assert.equal(mv3.manifestVersion, 3);
  assert.equal(mv2.enabled, false); // disabled until explicitly authorized
  assert.deepEqual(mv2.allowedAppIds, []);
  assert.equal(mv2.compatibility.unsupportedPermissions.includes('debugger'), true);
  assert.equal(mv3.compatibility.unsupportedPermissions.includes('nativeMessaging'), true);

  // Assign MV2 exclusively to youtube-music; MV3 exclusively to x-social
  mgr.setAppAssignment(mv2.id, ['youtube-music']);
  mgr.setEnabled(mv2.id, true);
  mgr.setAppAssignment(mv3.id, ['x-social']);
  mgr.setEnabled(mv3.id, true);

  const ytmScripts = mgr.getContentScriptsForContext({
    appId: 'youtube-music',
    url: 'https://music.youtube.com/library',
    safeMode: false
  });
  assert.equal(ytmScripts.length, 1);
  assert.equal(ytmScripts[0].extId, mv2.id);

  // Unauthorized app receives zero scripts from MV2
  const instagramScripts = mgr.getContentScriptsForContext({
    appId: 'instagram-social',
    url: 'https://www.instagram.com/',
    safeMode: false
  });
  assert.equal(instagramScripts.length, 0);

  // Safe Mode disables all content scripts
  const safeScripts = mgr.getContentScriptsForContext({
    appId: 'youtube-music',
    url: 'https://music.youtube.com/',
    safeMode: true
  });
  assert.equal(safeScripts.length, 0);

  // Scoped storage persistence
  mgr.storageSet(mv2.id, 'local', { token: 'local-pref' });
  const reloaded = new ChromiumExtensionManager(dir);
  assert.deepEqual(reloaded.storageGet(mv2.id, 'local', 'token'), { token: 'local-pref' });

  fs.rmSync(dir, { recursive: true, force: true });
});

test('ChromiumExtensionManager unpacks .zip/.crx CRX3 archives and blocks Zip Slip & symlinks', () => {
  const dir = makeTmpDir();
  const mgr = new ChromiumExtensionManager(dir);

  const cleanZip = buildTestZip([
    {
      name: 'manifest.json',
      data: JSON.stringify({
        manifest_version: 3,
        name: 'CRX3 Archive Demo',
        version: '1.0.0',
        permissions: ['storage']
      })
    },
    { name: 'sw.js', data: 'console.log("ok");' }
  ]);

  const crxFile = path.join(dir, 'demo.crx');
  fs.writeFileSync(crxFile, wrapAsCrx3(cleanZip));
  const installed = mgr.installFromArchive(crxFile);
  assert.equal(installed.name, 'CRX3 Archive Demo');
  assert.equal(installed.sourceType, '.crx');

  const evilZip = buildTestZip([
    { name: '../escape.js', data: 'evil' },
    { name: 'manifest.json', data: '{}' }
  ]);
  const evilPath = path.join(dir, 'evil.zip');
  fs.writeFileSync(evilPath, evilZip);
  assert.throws(() => mgr.installFromArchive(evilPath), /Security rejection/);

  const symZip = buildTestZip([
    { name: 'link', data: '/etc/passwd', symlink: true },
    { name: 'manifest.json', data: '{}' }
  ]);
  const symPath = path.join(dir, 'sym.zip');
  fs.writeFileSync(symPath, symZip);
  assert.throws(() => mgr.installFromArchive(symPath), /symlink/);

  assert.equal(matchUrlPattern('https://*.youtube.com/*', 'https://music.youtube.com/watch?v=1'), true);
  assert.equal(matchUrlPattern('https://music.youtube.com/*', 'https://x.com/home'), false);

  fs.rmSync(dir, { recursive: true, force: true });
});
