'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ProfileManager } = require('../src/core/profile-manager');

const ROOT = path.resolve(__dirname, '..');

test('ASCENDANCE layout picker reads active architecture from profile, never app registry', () => {
  const shellSrc = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'shell.js'), 'utf8');
  assert.equal(/app\.studioLayout\?\.canvas\?\.layoutArchitecture/.test(shellSrc), false, 'shell.js must not read app.studioLayout');
  assert.match(shellSrc, /profile\?\.portable\?\.studioLayout\?\.canvas\?\.layoutArchitecture/);
});

test('ASCENDANCE layoutArchitecture persists across ProfileManager reload and Experience switch', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-asc-layout-'));
  const ytmApp = { id: 'youtube-music', name: 'YouTube Music', adapterId: 'youtube-music' };
  try {
    const pm1 = new ProfileManager(tmpDir);
    const prof = pm1.ensureDefaultProfile(ytmApp);
    assert.ok(prof);

    pm1.updatePortableConfig(prof.id, { studioLayout: { canvas: { layoutArchitecture: 'orbit' } } });
    assert.equal(pm1.getActiveProfileForApp(ytmApp).portable.studioLayout.canvas.layoutArchitecture, 'orbit');

    // Applying a visual Experience must preserve user's chosen structural layout unless overridden
    pm1.applyExperience('youtube-music', 'obsidian-zen');
    assert.equal(pm1.getActiveProfileForApp(ytmApp).portable.studioLayout.canvas.layoutArchitecture, 'orbit');

    // Reload fresh ProfileManager simulating app restart
    const pm2 = new ProfileManager(tmpDir);
    assert.equal(pm2.getActiveProfileForApp(ytmApp).portable.studioLayout.canvas.layoutArchitecture, 'orbit');

    // Switch to console and verify restart persistence
    const prof2 = pm2.getActiveProfileForApp(ytmApp);
    pm2.updatePortableConfig(prof2.id, { studioLayout: { canvas: { layoutArchitecture: 'console' } } });
    const pm3 = new ProfileManager(tmpDir);
    assert.equal(pm3.getActiveProfileForApp(ytmApp).portable.studioLayout.canvas.layoutArchitecture, 'console');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
