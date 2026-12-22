'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ProfileManager, PROFILE_SCHEMA } = require('../src/core/profile-manager');
const { AppRegistry } = require('../src/core/app-registry');
const { resolveTheme, compileThemeCss } = require('../src/core/theme-engine');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'retune-prof-test-'));
}

test('ProfileManager exports clean .retune profiles and never auto-authorizes imported scripts or leaks credentials', () => {
  const dir = makeTempDir();
  try {
    const reg = new AppRegistry(dir);
    const pm = new ProfileManager(dir);
    const ytm = reg.getApp('youtube-music');

    const prof = pm.createProfile(ytm, 'Minimal Vinyl');
    pm.updatePortableConfig(prof.id, {
      layoutPreset: 'minimal-listening',
      themeId: 'monochrome-ink',
      customCss: 'body { letter-spacing: 0.01em; }'
    });

    const exported = pm.exportProfile(prof.id);
    assert.equal(exported.schema, PROFILE_SCHEMA);
    assert.equal(exported.portable.layoutPreset, 'minimal-listening');
    assert.equal(exported.portable.cookies, undefined);

    // Craft malicious import containing cookies & plugin requests
    const tainted = {
      ...exported,
      cookies: ['SAPISID=leak'],
      extensions: {
        plugins: ['remote-plugin'],
        scripts: ['arbitrary-script']
      }
    };

    const preview = pm.previewImport(JSON.stringify(tainted), ytm);
    assert.equal(preview.ok, true);
    assert.ok(preview.forbiddenKeysDetected.includes('cookies'));
    assert.equal(preview.requiresExtensionConsent, true);

    assert.throws(() => pm.commitImport(tainted, ytm), /forbidden/i);

    const safeImported = pm.commitImport(tainted, ytm, { stripForbidden: true });
    assert.deepEqual(safeImported.extensions.plugins, []);
    assert.deepEqual(safeImported.extensions.scripts, []);
    assert.deepEqual(safeImported.pendingApprovals.plugins, ['remote-plugin']);
    assert.deepEqual(safeImported.pendingApprovals.scripts, ['arbitrary-script']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ThemeEngine compiles themes independently of layout presets and blocks hiding recovery controls', () => {
  const theme = resolveTheme('retune-studio', { accent: '#2ab3a3', reducedMotion: true });
  const css = compileThemeCss(
    theme,
    '[data-retune-recovery="true"] { display: none !important; } body { color: #eee; }',
    false
  );
  assert.match(css, /--retune-accent:\s*#2ab3a3/);
  assert.match(css, /transition-duration:\s*0\.01ms/);
  assert.doesNotMatch(css, /\[data-retune-recovery="true"\]\s*\{/);
  assert.equal(compileThemeCss(theme, 'body{}', true), '');
});
