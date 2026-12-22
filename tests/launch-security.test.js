'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const {
  authorizeShellEvent,
  authorizeMiniPlayerEvent,
  authorizeGuestEvent,
  isOriginAllowedForApp,
  sanitizeStorageWriteItems,
  canLoadDevTestDriver
} = require('../src/core/ipc-auth');
const { LastfmCredentialStore } = require('../src/core/lastfm-store');
const { RetuneSecretStore } = require('../src/core/secret-store');
const {
  sanitizeRetuneHtml,
  validateRetuneScriptUrl,
  createRetuneTrustedHelpers
} = require('../src/runtime/retune-trusted-html');

const ROOT = path.resolve(__dirname, '..');

function makeMockWindowManager() {
  const ytmApp = {
    id: 'youtube-music',
    adapterId: 'youtube-music',
    url: 'https://music.youtube.com',
    origins: ['https://music.youtube.com'],
    sessionId: 'default',
    permissions: { media: true }
  };
  return {
    shellWindow: {
      webContents: { id: 1, isDestroyed: () => false }
    },
    miniPlayerManager: {
      win: { webContents: { id: 2, isDestroyed: () => false } }
    },
    sessionManager: {
      getPartitionForSession: (sid) => (sid === 'default' ? '' : `persist:${sid}`)
    },
    resolveGuestContext: (wcId) => {
      if (wcId === 10) return { tabId: 't1', appId: 'youtube-music', sessionId: 'default', app: ytmApp };
      if (wcId === 20) return { tabId: 't2', appId: 'isolated-app', sessionId: 'iso', app: { id: 'isolated-app', adapterId: 'generic', url: 'https://example.org', origins: ['https://example.org'], sessionId: 'iso' } };
      return null;
    }
  };
}

test('authorizeGuestEvent accepts valid top-frame provider origin and rejects hostile, navigated, subframe, and wrong-session senders', () => {
  const wm = makeMockWindowManager();

  // Valid top-frame YTM origin
  const ok = authorizeGuestEvent({
    sender: { id: 10, getURL: () => 'https://music.youtube.com/watch?v=abc' },
    senderFrame: { parent: null, url: 'https://music.youtube.com/watch?v=abc' }
  }, wm, { requireAdapter: 'youtube-music', allowLocalhostTest: false });
  assert.ok(ok);
  assert.equal(ok.origin, 'https://music.youtube.com');

  // Hostile / navigated-away origin on same WebContents ID
  const navEvil = authorizeGuestEvent({
    sender: { id: 10, getURL: () => 'https://evil.example/phish' },
    senderFrame: { parent: null, url: 'https://evil.example/phish' }
  }, wm, { requireAdapter: 'youtube-music', allowLocalhostTest: false });
  assert.equal(navEvil, null);

  // Unauthorized subframe
  const sub = authorizeGuestEvent({
    sender: { id: 10, getURL: () => 'https://music.youtube.com/' },
    senderFrame: { parent: { routingId: 1 }, url: 'https://music.youtube.com/embed' }
  }, wm, { requireAdapter: 'youtube-music', allowLocalhostTest: false });
  assert.equal(sub, null);

  // Mismatched session partition ownership
  const wrongSession = authorizeGuestEvent({
    sender: { id: 20, session: { partition: 'persist:attacker' }, getURL: () => 'https://example.org/' },
    senderFrame: { parent: null, url: 'https://example.org/' }
  }, wm, { allowLocalhostTest: false });
  assert.equal(wrongSession, null);

  // Unknown sender ID
  assert.equal(authorizeGuestEvent({ sender: { id: 999 }, senderFrame: { parent: null, url: 'https://music.youtube.com/' } }, wm), null);

  // Empty or about:blank frame URL rejected when URL surface is present
  assert.equal(authorizeGuestEvent({
    sender: { id: 10, getURL: () => '' },
    senderFrame: { parent: null, url: '' }
  }, wm, { requireAdapter: 'youtube-music', allowLocalhostTest: false }), null);
  assert.equal(authorizeGuestEvent({
    sender: { id: 10, getURL: () => 'about:blank' },
    senderFrame: { parent: null, url: 'about:blank' }
  }, wm, { requireAdapter: 'youtube-music', allowLocalhostTest: false }), null);

  // Non-HTTPS downgrade on HTTPS-only app
  assert.equal(isOriginAllowedForApp('http://music.youtube.com/', { id: 'youtube-music', adapterId: 'youtube-music', url: 'https://music.youtube.com' }), false);
});

test('authorizeShellEvent and authorizeMiniPlayerEvent verify file URL and top frame', () => {
  const wm = makeMockWindowManager();
  assert.equal(authorizeShellEvent({
    sender: { id: 1 },
    senderFrame: { parent: null, url: 'file:///C:/Retune/src/desktop/shell/index.html' }
  }, wm), true);
  assert.equal(authorizeShellEvent({
    sender: { id: 1 },
    senderFrame: { parent: null, url: 'https://evil.example/' }
  }, wm), false);
  assert.equal(authorizeShellEvent({
    sender: { id: 10 },
    senderFrame: { parent: null, url: 'file:///C:/Retune/src/desktop/shell/index.html' }
  }, wm), false);
  assert.equal(authorizeMiniPlayerEvent({
    sender: { id: 2 },
    senderFrame: { parent: null, url: 'file:///C:/Retune/src/desktop/mini-player.html' }
  }, wm), true);
  assert.equal(authorizeMiniPlayerEvent({
    sender: { id: 2 },
    senderFrame: { parent: {}, url: 'file:///C:/Retune/src/desktop/mini-player.html' }
  }, wm), false);
});

test('sanitizeStorageWriteItems blocks prototype pollution and __lastfmConfig overwrites', () => {
  assert.equal(sanitizeStorageWriteItems(JSON.parse('{"__proto__":{"polluted":true}}')), null);
  assert.equal(sanitizeStorageWriteItems({ __lastfmConfig: { apiSecret: 'x' } }), null);
  assert.equal(sanitizeStorageWriteItems(['not', 'plain']), null);
  assert.deepEqual(sanitizeStorageWriteItems({ lrclib_cache_1: { syncedLyrics: 'ok' } }), { lrclib_cache_1: { syncedLyrics: 'ok' } });
});

test('LastfmCredentialStore migrates legacy secrets into OS secret store and never exposes plaintext secrets publicly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-lfm-test-'));
  try {
    const fakeSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(`ENC:${s}`, 'utf8'),
      decryptString: (b) => b.toString('utf8').replace(/^ENC:/, '')
    };
    const secretStore = new RetuneSecretStore(tmpDir, { safeStorage: fakeSafeStorage });
    let diskStore = {
      __lastfmConfig: {
        enabled: true,
        apiKey: 'pub-api-key-1234',
        apiSecret: 'TOP_SECRET_VALUE_9999',
        sessionKey: 'SESSION_KEY_SECRET_8888',
        username: 'tester',
        scrobbleCount: 12
      }
    };
    const lfm = new LastfmCredentialStore({
      readStorage: () => diskStore,
      writeStorage: (next) => { diskStore = next; },
      loadAppConfig: () => ({}),
      secretStore
    });
    const mig = lfm.migrateLegacySecrets();
    assert.equal(mig.migrated, true);
    assert.equal(diskStore.__lastfmConfig.apiSecret, undefined);
    assert.equal(diskStore.__lastfmConfig.sessionKey, undefined);

    const pub = lfm.getPublicConfig();
    assert.equal(pub.apiSecret, undefined);
    assert.equal(pub.sessionKey, undefined);
    assert.equal(pub.password, undefined);
    assert.equal(pub.hasApiSecret, true);
    assert.equal(pub.hasSessionKey, true);
    assert.equal(pub.isAuthenticated, true);
    assert.equal(pub.username, 'tester');
    assert.equal(pub.scrobbleCount, 12);

    // Toggling enabled without re-sending secrets preserves stored secrets
    const pub2 = lfm.saveConfig({ enabled: false });
    assert.equal(pub2.enabled, false);
    assert.equal(pub2.hasApiSecret, true);
    assert.equal(pub2.hasSessionKey, true);
    const internal = lfm.getInternalCredentials();
    assert.equal(internal.apiSecret, 'TOP_SECRET_VALUE_9999');
    assert.equal(internal.sessionKey, 'SESSION_KEY_SECRET_8888');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('canLoadDevTestDriver blocks packaged builds, missing opt-in flag, and path traversal', () => {
  assert.equal(canLoadDevTestDriver({
    isPackaged: true,
    env: { RETUNE_TEST_PROBE: '1', RETUNE_ALLOW_DEV_TEST_DRIVER: '1', RETUNE_TEST_DRIVER: 'scripts/verify-first-light-driver.js' },
    repoRoot: ROOT
  }), null);
  assert.equal(canLoadDevTestDriver({
    isPackaged: false,
    env: { RETUNE_TEST_PROBE: '1', RETUNE_TEST_DRIVER: 'scripts/verify-first-light-driver.js' },
    repoRoot: ROOT
  }), null);
  assert.equal(canLoadDevTestDriver({
    isPackaged: false,
    env: { RETUNE_TEST_PROBE: '1', RETUNE_ALLOW_DEV_TEST_DRIVER: '1', RETUNE_TEST_DRIVER: '../evil.js' },
    repoRoot: ROOT
  }), null);
  const allowed = canLoadDevTestDriver({
    isPackaged: false,
    env: { RETUNE_TEST_PROBE: '1', RETUNE_ALLOW_DEV_TEST_DRIVER: '1', RETUNE_TEST_DRIVER: 'scripts/verify-first-light-driver.js' },
    repoRoot: ROOT
  });
  assert.ok(allowed && allowed.endsWith(path.join('scripts', 'verify-first-light-driver.js')));
});

test('production source removes global bypassCSP, YTM CSP deletion, and kids miniplayer bypass', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.ok(!/bypassCSP\s*:\s*true/.test(mainSrc), 'main.js must not register bypassCSP: true');
  assert.ok(!/delete\s+responseHeaders\[headerName\]/.test(mainSrc), 'main.js must not strip provider CSP headers');
  assert.ok(!/parsed\.lastfmApiSecret\s*=/.test(mainSrc), 'main.js must not write lastfmApiSecret back to config.json');
  assert.ok(!/parsed\.lastfmSessionKey\s*=/.test(mainSrc), 'main.js must not write lastfmSessionKey back to config.json');

  const contentSrc = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');
  assert.ok(!/PLAYBACK_MODE_ALLOW/.test(contentSrc), 'content.js must not rewrite playbackMode restrictions');
  assert.ok(!/installMiniplayerKidsBypass/.test(contentSrc), 'content.js must not contain kids miniplayer bypass');
  assert.ok(!/isKidsMiniplayerToast/.test(contentSrc), 'content.js must not suppress kids miniplayer toasts');
  assert.ok(!/secretEl\.value\s*=\s*lastfmConfig\.apiSecret/.test(contentSrc), 'content.js must not populate plaintext Last.fm apiSecret');
});

test('retune-trusted-html registers named retune-ui policy, sanitizes HTML, validates script URLs, and eliminates raw innerHTML sinks', () => {
  const createdPolicies = [];
  let htmlCalls = 0;
  const fakeWindow = {
    trustedTypes: {
      createPolicy(name, rules) {
        createdPolicies.push(name);
        return {
          createHTML: (s) => ({ __trustedHtml: rules.createHTML(s) }),
          createScriptURL: (u) => ({ __trustedScriptUrl: rules.createScriptURL(u) })
        };
      }
    }
  };
  const helpers = createRetuneTrustedHelpers(fakeWindow);
  assert.deepEqual(createdPolicies, ['retune-ui']);
  assert.equal(helpers.policyName, 'retune-ui');

  let replaced = false;
  const mockEl = {
    innerHTML: null,
    replaceChildren() { replaced = true; }
  };
  helpers.setHtml(mockEl, '');
  assert.equal(replaced, true);
  assert.equal(mockEl.innerHTML, null);

  helpers.setHtml(mockEl, '<div class="rt" onclick="alert(1)"><svg viewBox="0 0 24 24"><path d="M0 0"/></svg><script>evil()</script><a href="javascript:alert(2)" onerror="x()">ok</a></div>');
  htmlCalls++;
  assert.equal(htmlCalls, 1);
  assert.ok(mockEl.innerHTML && typeof mockEl.innerHTML.__trustedHtml === 'string');
  const clean = mockEl.innerHTML.__trustedHtml;
  assert.ok(!/<script/i.test(clean));
  assert.ok(!/onclick=/i.test(clean));
  assert.ok(!/onerror=/i.test(clean));
  assert.ok(!/javascript:/i.test(clean));
  assert.ok(clean.includes('<svg viewBox="0 0 24 24"><path d="M0 0"/></svg>'));

  assert.equal(sanitizeRetuneHtml('<img src="x" onError=bad()>'), '<img src="x">');
  assert.equal(helpers.toScriptUrl('blob:https://music.youtube.com/123').__trustedScriptUrl, 'blob:https://music.youtube.com/123');
  assert.equal(validateRetuneScriptUrl('data:text/javascript;base64,QQ=='), 'data:text/javascript;base64,QQ==');
  assert.equal(validateRetuneScriptUrl('retune-asset://local/worklet.js'), 'retune-asset://local/worklet.js');
  assert.throws(() => helpers.toScriptUrl('https://evil.example/payload.js'), TypeError);

  const runtimeDir = path.join(ROOT, 'src', 'runtime');
  for (const name of fs.readdirSync(runtimeDir)) {
    if (!name.endsWith('.js') || name === 'retune-trusted-html.js') continue;
    const src = fs.readFileSync(path.join(runtimeDir, name), 'utf8');
    assert.ok(!/\.innerHTML\s*=/.test(src), `Raw innerHTML assignment found in src/runtime/${name}`);
  }
  const contentSrc = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');
  assert.ok(!/\.innerHTML\s*=/.test(contentSrc), 'Raw innerHTML assignment found in content.js');
});
