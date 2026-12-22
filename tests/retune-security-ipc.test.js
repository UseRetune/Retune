'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { assertShellSender } = require('../src/desktop/ipc-router');
const {
  getNativeStatus,
  auditPackageDirectory,
  validateProfileFile,
  benchmarkNativeVsJs
} = require('../src/core/native-bridge');

const ROOT = path.resolve(__dirname, '..');

test('Electron security hardening: zero sandbox:false, contextIsolation:true, scoped guest preload', () => {
  const mainJs = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  const winMgrJs = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'window-manager.js'), 'utf8');
  const miniMgrJs = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'mini-player-manager.js'), 'utf8');
  const preloadJs = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  const shellPreloadJs = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell-preload.js'), 'utf8');
  const miniPreloadJs = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'mini-player-preload.js'), 'utf8');

  for (const src of [mainJs, winMgrJs, miniMgrJs]) {
    assert.doesNotMatch(src, /sandbox:\s*false/);
    assert.doesNotMatch(src, /nodeIntegration:\s*true/);
    assert.doesNotMatch(src, /webSecurity:\s*false/);
  }

  // Verify guest preload scopes ytmCyberDesktop to YTM origin only
  assert.match(preloadJs, /isYtmOrigin/);
  assert.match(mainJs, /assertYtmOrShellSender/);

  // Preloads only import electron contextBridge/ipcRenderer
  assert.doesNotMatch(preloadJs, /require\(['"](fs|child_process|net|os)['"]\)/);
  assert.doesNotMatch(shellPreloadJs, /require\(['"](fs|child_process|net|os)['"]\)/);
  assert.doesNotMatch(miniPreloadJs, /require\(['"](fs|child_process|net|os)['"]\)/);
});

test('assertShellSender rejects guest senders and allows only trusted shell WebContents', () => {
  const wm = {
    shellWindow: {
      isDestroyed: () => false,
      webContents: { id: 101, isDestroyed: () => false }
    }
  };
  assert.doesNotThrow(() => assertShellSender({ sender: { id: 101 } }, wm));
  assert.throws(() => assertShellSender({ sender: { id: 202 } }, wm), /Unauthorized IPC sender/i);
});

test('Rust retune-core CLI executes real package audit, profile validation, and benchmark', () => {
  const status = getNativeStatus();
  assert.equal(status.rustAvailable, true, 'Expected compiled Rust retune-core binary');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-rust-e2e-'));
  try {
    const cleanDir = path.join(dir, 'clean');
    fs.mkdirSync(cleanDir);
    fs.writeFileSync(path.join(cleanDir, 'manifest.json'), '{"id":"ok","version":"1.0.0"}');
    const auditOk = auditPackageDirectory(cleanDir);
    assert.equal(auditOk.engine, 'rust');
    assert.equal(auditOk.ok, true);
    assert.equal(auditOk.digest.length, 64);

    const profPath = path.join(dir, 'test.retune');
    fs.writeFileSync(profPath, JSON.stringify({ schema: 'retune.profile.v1', id: 'p1', portable: {} }));
    const profRes = validateProfileFile(profPath);
    assert.equal(profRes.engine, 'rust');
    assert.equal(profRes.ok, true);

    const bench = benchmarkNativeVsJs(32);
    assert.equal(bench.rust.ok, true);
    assert.equal(bench.rust.engine, 'rust');
    assert.equal(typeof bench.nodeCryptoMs, 'number');
    assert.equal(typeof bench.rust.elapsedMs, 'number');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
