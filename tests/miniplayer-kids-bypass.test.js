'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const CONTENT_JS = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');

test('provider playback restrictions (including Made-for-Kids miniplayer rules) are preserved unmodified', () => {
  assert.ok(!/patchKidsMiniplayerJsonText/.test(CONTENT_JS));
  assert.ok(!/patchMiniplayerObjectInPlace/.test(CONTENT_JS));
  assert.ok(!/isKidsMiniplayerToast/.test(CONTENT_JS));
  assert.ok(!/suppressKidsMiniplayerToast/.test(CONTENT_JS));
  assert.ok(!/installMiniplayerKidsBypass/.test(CONTENT_JS));
  assert.ok(!/PLAYBACK_MODE_ALLOW/.test(CONTENT_JS));
  assert.ok(!/kidsBypassedVideoIds/.test(CONTENT_JS));
  assert.ok(!/ytmPatchedFetch/.test(CONTENT_JS));
  assert.ok(!/ytmPatchedXhrOpen/.test(CONTENT_JS));
});

test('experimental miniPlayerCompatibility defaults to none, persists valid scopes, and rejects invalid values', () => {
  const os = require('node:os');
  const { WorkspaceStore, MINI_PLAYER_COMPAT_MODES, isProviderMiniCompatEnabled } = require('../src/core/workspace-store');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-mp-compat-'));
  try {
    const store = new WorkspaceStore(tmp);
    assert.deepEqual(MINI_PLAYER_COMPAT_MODES, ['none', 'youtube-music', 'youtube', 'both']);
    assert.equal(store.getSnapshot().prefs.miniPlayerCompatibility, 'none');
    assert.equal(isProviderMiniCompatEnabled('none', 'youtube-music'), false);
    assert.equal(isProviderMiniCompatEnabled('none', 'youtube'), false);

    store.updatePrefs({ miniPlayerCompatibility: 'youtube-music' });
    assert.equal(store.getSnapshot().prefs.miniPlayerCompatibility, 'youtube-music');
    assert.equal(isProviderMiniCompatEnabled('youtube-music', 'youtube-music'), true);
    assert.equal(isProviderMiniCompatEnabled('youtube-music', 'youtube'), false);

    store.updatePrefs({ miniPlayerCompatibility: 'youtube' });
    assert.equal(isProviderMiniCompatEnabled('youtube', 'youtube-music'), false);
    assert.equal(isProviderMiniCompatEnabled('youtube', 'youtube'), true);

    store.updatePrefs({ miniPlayerCompatibility: 'both' });
    assert.equal(isProviderMiniCompatEnabled('both', 'youtube-music'), true);
    assert.equal(isProviderMiniCompatEnabled('both', 'youtube'), true);
    assert.equal(isProviderMiniCompatEnabled('both', 'spotify'), false);

    store.updatePrefs({ miniPlayerCompatibility: 'invalid-override' });
    assert.equal(store.getSnapshot().prefs.miniPlayerCompatibility, 'both');

    // Reload persists selection
    const reloaded = new WorkspaceStore(tmp);
    assert.equal(reloaded.getSnapshot().prefs.miniPlayerCompatibility, 'both');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
