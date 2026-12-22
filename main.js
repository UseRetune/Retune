/**
 * YTM CyberNeon — Standalone Desktop Application (Electron Main Process)
 *
 * Architecture:
 * 1. Native In-App Google Sign-In Window (`openNativeSignInWindow`):
 *    - Intercepts Sign-In navigation from `music.youtube.com` and opens a dedicated,
 *      sandboxed, unmodified modal `BrowserWindow` sharing `session.defaultSession`.
 *    - Runs with zero custom preload scripts, zero injected CSS/JS, and Electron's
 *      unmodified native environment so `accounts.google.com` -> `accounts.youtube.com` ->
 *      `www.youtube.com/signin` -> `music.youtube.com` completes cleanly.
 *    - Automatically flushes authenticated cookies to disk and reloads the main YTM window
 *      the instant the sign-in redirect returns to `https://music.youtube.com`.
 * 2. Automatic One-Time Corrupted Cookie Migration Cleanup:
 *    - Wipes any corrupted/partial cookies left behind by earlier manual cookie-injection
 *      or User-Agent spoofing attempts while preserving LRCLIB lyrics cache.
 * 3. Native Discord Rich Presence (RPC) Engine (`discord-rpc`) + IPC Bridge
 * 4. Windows 11 Native DWM Rounded Corners & Window Controls Overlay (`titleBarOverlay`)
 * 5. Persistent Disk Storage (`ytm-cyber-storage.json`) for LRCLIB lyrics cache
 */

const { app, BrowserWindow, session, ipcMain, protocol, shell, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const { PluginHost } = require('./src/plugins/plugin-host');
const { createDreamcodConnectPlugin } = require('./plugins/dreamcod-connect');
const { migrateLegacyYtmConfig, atomicWriteJson } = require('./src/core/config-migration');
const { AppRegistry } = require('./src/core/app-registry');
const { SessionManager } = require('./src/core/session-manager');
const { WorkspaceStore } = require('./src/core/workspace-store');
const { ProfileManager } = require('./src/core/profile-manager');
const { RetuneExtensionManager } = require('./src/core/sdk-runtime');
const { PackageDistributionManager } = require('./src/core/package-distribution');
const { PresenceManager } = require('./src/core/presence-manager');
const { DiscordPresenceRouter } = require('./src/core/discord-presence-router');
const { TranscriptCacheStore } = require('./src/core/transcript-manager');
const { RetuneSecretStore } = require('./src/core/secret-store');
const { LastfmCredentialStore } = require('./src/core/lastfm-store');
const {
  isPlainObject,
  assertValidString,
  hasForbiddenObjectKeys,
  authorizeShellEvent,
  authorizeGuestEvent,
  sanitizeStorageWriteItems,
  canLoadDevTestDriver
} = require('./src/core/ipc-auth');
const { PlaylistManager } = require('./src/core/playlist-manager');
const { IdentityManager } = require('./src/core/identity-manager');
const { ProfilePublisher } = require('./src/core/profile-publisher');
const { ProfileDiscovery } = require('./src/core/profile-discovery');
const { DiagnosticsCollector } = require('./src/core/diagnostics');
const { RetuneWindowManager } = require('./src/desktop/window-manager');
const { RetuneMiniPlayerManager } = require('./src/desktop/mini-player-manager');
const { registerRetuneIpc } = require('./src/desktop/ipc-router');
const { ChromiumExtensionManager } = require('./src/core/chromium-extension-manager');
const { ChromiumExtensionHost } = require('./src/desktop/chromium-ext-host');
const { registerRetuneAssetProtocol } = require('./src/core/scene-assets');
const { ResonanceModelManager } = require('./src/core/resonance-model-manager');
const { ResonanceRuntime } = require('./src/core/resonance-runtime');
const { VocalIdentityManager } = require('./src/core/vocal-identity-manager');
const { AudioMapManager } = require('./src/core/audio-map-manager');
const { AudioRulesEngine } = require('./src/core/audio-rules-engine');
const { ResonanceExchange } = require('./src/core/resonance-exchange');
const { ResonanceContributionStudio } = require('./src/core/resonance-contribution-studio');
const { SyllableAlignerManager } = require('./src/core/syllable-aligner-manager');
const { LyricsVersionStore, AutonomousContributionManager } = require('./src/core/lyrics-intelligence');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'retune-ext',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  },
  {
    scheme: 'retune-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

function resolveCustomProfileDirArg(argv = []) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--profile-dir' && argv[i + 1]) return path.resolve(argv[i + 1]);
    if (argv[i]?.startsWith('--profile-dir=')) return path.resolve(argv[i].slice(14));
  }
  return '';
}

const cliProfileDir = resolveCustomProfileDirArg(process.argv);
if (cliProfileDir) {
  app.setPath('userData', cliProfileDir);
} else if (process.env.YTM_USER_DATA_DIR) {
  app.setPath('userData', process.env.YTM_USER_DATA_DIR);
} else if (process.env.RETUNE_PROFILE_ISOLATED === '1') {
  app.setPath('userData', path.join(app.getPath('userData'), 'isolated-sovereign'));
}

let DiscordRPC = null; // Replaced by built-in DiscordPresenceRouter (net named-pipe IPC).

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.env.YTM_HEADLESS_SILENT === '1') {
  app.commandLine.appendSwitch('mute-audio');
}

const YTM_URL = 'https://music.youtube.com';
const GOOGLE_SERVICE_LOGIN_URL =
  'https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26hl%3Den%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F&hl=en';

let mainWindow = null;
let authWindow = null;
let pluginHost = null;
let tray = null;
let isQuittingWithPluginShutdown = false;
let isQuittingWithGracefulShutdown = false;
let retuneWindowManager = null;
let retunePresenceManager = null;
let retuneDiscordRouter = null;
let retuneChromiumExtHost = null;
let retuneMiniPlayerManager = null;
let retuneResonanceRuntime = null;
let retuneSecretStore = null;
let retuneLastfmStore = null;
const processStartTimeMs = Date.now();

function getLastfmStore() {
  if (!retuneLastfmStore) {
    if (!retuneSecretStore) {
      retuneSecretStore = new RetuneSecretStore(app.getPath('userData'));
    }
    retuneLastfmStore = new LastfmCredentialStore({
      readStorage: readStorageFile,
      writeStorage: writeStorageFile,
      loadAppConfig,
      secretStore: retuneSecretStore
    });
    try {
      retuneLastfmStore.migrateLegacySecrets();
    } catch {}
  }
  return retuneLastfmStore;
}

function getActiveGuestOrMainWindow() {
  return retuneWindowManager?.shellWindow || mainWindow;
}

function getActiveGuestWebContents() {
  return retuneWindowManager?.getActiveWebContents() || mainWindow?.webContents || null;
}

function assertYtmOrShellSender(event) {
  if (!event || !event.sender) {
    throw new Error('Unauthorized IPC sender: missing sender.');
  }
  if (retuneWindowManager) {
    if (authorizeShellEvent(event, retuneWindowManager)) {
      return { role: 'shell' };
    }
    const ctx = authorizeGuestEvent(event, retuneWindowManager, { requireAdapter: 'youtube-music' });
    if (ctx) {
      return { role: 'guest', ...ctx };
    }
    throw new Error('Unauthorized IPC sender: YTM or Shell origin required.');
  }
  if (mainWindow && !mainWindow.isDestroyed() && event.sender.id === mainWindow.webContents.id) {
    return { role: 'legacy-main' };
  }
  throw new Error('Unauthorized IPC sender: YTM or Shell origin required.');
}

function assertAnyGuestOrShellSender(event) {
  if (!event || !event.sender) {
    throw new Error('Unauthorized IPC sender: missing sender.');
  }
  if (retuneWindowManager) {
    if (authorizeShellEvent(event, retuneWindowManager)) return { role: 'shell' };
    const ctx = authorizeGuestEvent(event, retuneWindowManager);
    if (ctx) return { role: 'guest', ...ctx };
    throw new Error('Unauthorized IPC sender: trusted Shell or active guest origin required.');
  }
  if (mainWindow && !mainWindow.isDestroyed() && event.sender.id === mainWindow.webContents.id) {
    return { role: 'legacy-main' };
  }
  throw new Error('Unauthorized IPC sender.');
}

// Enforce a single application instance unless explicitly isolated by profile/flag
const gotSingleInstanceLock =
  (process.env.YTM_DISABLE_SINGLE_INSTANCE === '1' || Boolean(cliProfileDir) || process.env.RETUNE_PROFILE_ISOLATED === '1')
    ? true
    : app.requestSingleInstanceLock({ milestone: 'retune-sovereign', pid: process.pid, execPath: process.execPath });

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, _argv, _cwd, additionalData) => {
    if (additionalData && additionalData.milestone && additionalData.milestone !== 'retune-sovereign') {
      console.log(`[Retune] Concurrent build notice: ${additionalData.milestone} (${additionalData.execPath || ''})`);
    }
    const win = getActiveGuestOrMainWindow();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

// ===========================================================================
// 1. PERSISTENT DISK STORAGE ENGINE (LRCLIB CACHE & APP STATE)
// ===========================================================================

const storageFilePath = path.join(app.getPath('userData'), 'ytm-cyber-storage.json');
let cachedStorageStore = null;
let storageDirty = false;
let storageFlushTimer = null;

function readStorageFile() {
  if (cachedStorageStore !== null) return cachedStorageStore;
  try {
    if (!fs.existsSync(storageFilePath)) {
      cachedStorageStore = {};
      return cachedStorageStore;
    }
    const raw = fs.readFileSync(storageFilePath, 'utf8');
    cachedStorageStore = JSON.parse(raw) || {};
  } catch {
    cachedStorageStore = {};
  }
  return cachedStorageStore;
}

function flushStorageFileSync() {
  if (storageFlushTimer) {
    clearTimeout(storageFlushTimer);
    storageFlushTimer = null;
  }
  if (!storageDirty || cachedStorageStore === null) return;
  storageDirty = false;
  try {
    fs.writeFileSync(storageFilePath, JSON.stringify(cachedStorageStore), 'utf8');
  } catch {
    // Ignore disk write errors
  }
}

function writeStorageFile(data) {
  cachedStorageStore = data && typeof data === 'object' ? data : {};
  storageDirty = true;
  if (storageFlushTimer) return;
  storageFlushTimer = setTimeout(() => {
    storageFlushTimer = null;
    if (!storageDirty || cachedStorageStore === null) return;
    storageDirty = false;
    const serialized = JSON.stringify(cachedStorageStore);
    fs.promises.writeFile(storageFilePath, serialized, 'utf8').catch(() => {});
  }, 300);
}

ipcMain.handle('ytm-storage:get', (event, keys) => {
  assertYtmOrShellSender(event);
  const store = { ...readStorageFile() };
  delete store.__lastfmConfig; // Secrets/Last.fm config must never leak via generic storage IPC
  if (!keys) return store;
  if (Array.isArray(keys)) {
    const result = {};
    for (const k of keys) {
      if (typeof k === 'string' && k !== '__lastfmConfig' && store[k] !== undefined) result[k] = store[k];
    }
    return result;
  }
  if (isPlainObject(keys)) {
    const result = {};
    for (const k of Object.keys(keys)) {
      if (k === '__lastfmConfig') continue;
      result[k] = store[k] !== undefined ? store[k] : keys[k];
    }
    return result;
  }
  if (typeof keys === 'string') {
    if (keys === '__lastfmConfig') return {};
    return { [keys]: store[keys] };
  }
  return store;
});

ipcMain.handle('ytm-storage:set', (event, items) => {
  assertYtmOrShellSender(event);
  const cleanItems = sanitizeStorageWriteItems(items);
  if (!cleanItems) return false;
  const store = readStorageFile();
  Object.assign(store, cleanItems);
  writeStorageFile(store);
  return true;
});

ipcMain.handle('ytm-nav:get-state', (event) => {
  assertYtmOrShellSender(event);
  const wc = getActiveGuestWebContents();
  if (!wc || wc.isDestroyed()) {
    return { canGoBack: false, canGoForward: false };
  }
  const nh = wc.navigationHistory;
  return {
    canGoBack: Boolean(nh ? nh.canGoBack() : wc.canGoBack()),
    canGoForward: Boolean(nh ? nh.canGoForward() : wc.canGoForward())
  };
});

ipcMain.handle('ytm-nav:back', (event) => {
  assertYtmOrShellSender(event);
  const wc = getActiveGuestWebContents();
  if (!wc || wc.isDestroyed()) return false;
  const nh = wc.navigationHistory;
  if (nh?.canGoBack()) {
    nh.goBack();
    return true;
  }
  if (wc.canGoBack()) {
    wc.goBack();
    return true;
  }
  return false;
});

ipcMain.handle('ytm-nav:forward', (event) => {
  assertYtmOrShellSender(event);
  const wc = getActiveGuestWebContents();
  if (!wc || wc.isDestroyed()) return false;
  const nh = wc.navigationHistory;
  if (nh?.canGoForward()) {
    nh.goForward();
    return true;
  }
  if (wc.canGoForward()) {
    wc.goForward();
    return true;
  }
  return false;
});

function solveLrclibPow(prefix, targetHex) {
  return new Promise((resolve) => {
    const targetBuf = Buffer.from(targetHex, 'hex');
    let nonce = 0;

    const runChunk = () => {
      const chunkEnd = nonce + 25000;
      while (nonce < chunkEnd) {
        const hash = crypto
          .createHash('sha256')
          .update(`${prefix}${nonce}`)
          .digest();
        if (Buffer.compare(hash, targetBuf) <= 0) {
          resolve(String(nonce));
          return;
        }
        nonce++;
      }
      setImmediate(runChunk);
    };

    runChunk();
  });
}

const { validateExternalUrl } = require('./src/plugins/playback-types');

function openSafeExternalUrl(rawUrl) {
  const safeUrl = validateExternalUrl(rawUrl);
  if (!safeUrl) return Promise.resolve(false);
  return shell.openExternal(safeUrl).then(() => true).catch(() => false);
}

ipcMain.handle('ytm-lrclib:publish', async (event, payload) => {
  assertYtmOrShellSender(event);
  try {
    const trackName = String(payload?.trackName || '').trim();
    const artistName = String(payload?.artistName || '').trim();
    const albumName = String(payload?.albumName || '').trim();
    const duration = Math.max(1, Math.round(Number(payload?.duration) || 0));
    const plainLyrics = String(payload?.plainLyrics || '').trim();
    const syncedLyrics = String(payload?.syncedLyrics || '').trim();
    const lyricsfile = String(payload?.lyricsfile || '').trim();

    if (lyricsfile && Buffer.byteLength(lyricsfile, 'utf8') > 2 * 1024 * 1024) {
      return { ok: false, error: 'Lyricsfile exceeds 2 MiB size limit.' };
    }
    if (!trackName || !artistName || (!plainLyrics && !syncedLyrics && !lyricsfile)) {
      return { ok: false, error: 'Track Name, Artist Name, and Lyrics are required.' };
    }

    const ua = 'Retune v0.0.1 (https://github.com/UseRetune/Retune)';
    const challengeRes = await fetch('https://lrclib.net/api/request-challenge', {
      method: 'POST',
      headers: {
        'User-Agent': ua
      }
    });
    if (!challengeRes.ok) {
      return { ok: false, error: `LRCLIB challenge failed (HTTP ${challengeRes.status}).` };
    }
    const challenge = await challengeRes.json();
    if (!challenge?.prefix || !challenge?.target) {
      return { ok: false, error: 'Invalid challenge response from LRCLIB.' };
    }

    const nonce = await solveLrclibPow(challenge.prefix, challenge.target);
    const publishToken = `${challenge.prefix}:${nonce}`;

    const bodyObj = {
      trackName,
      artistName,
      albumName,
      duration,
      plainLyrics,
      syncedLyrics
    };
    if (lyricsfile) bodyObj.lyricsfile = lyricsfile;

    const publishRes = await fetch('https://lrclib.net/api/publish', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Publish-Token': publishToken,
        'User-Agent': ua
      },
      body: JSON.stringify(bodyObj)
    });

    if (!publishRes.ok) {
      const errText = await publishRes.text().catch(() => '');
      return {
        ok: false,
        error: `LRCLIB publish failed (HTTP ${publishRes.status})${errText ? `: ${errText.slice(0, 140)}` : ''}`
      };
    }

    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to publish to LRCLIB.' };
  }
});

// ===========================================================================
// 2. NATIVE IN-APP GOOGLE SIGN-IN ENGINE
// ===========================================================================

const CURRENT_AUTH_ENGINE_VERSION = 3;

/**
 * Performs a one-time cleanup of any corrupted/partial cookies or tainted session storage
 * left over from earlier User-Agent spoofing or manual cookie-injection attempts.
 */
async function ensureCleanAuthSessionMigration() {
  const store = readStorageFile();
  if (store.__authEngineVersion === CURRENT_AUTH_ENGINE_VERSION) {
    return;
  }

  try {
    const ses = session.defaultSession;
    await ses.clearStorageData({
      storages: [
        'cookies',
        'localstorage',
        'sessionstorage',
        'indexdb',
        'serviceworkers',
        'cachestorage'
      ]
    });
    await ses.clearCache();
    await ses.cookies.flushStore();

    store.__authEngineVersion = CURRENT_AUTH_ENGINE_VERSION;
    writeStorageFile(store);
    console.log('[YTM CyberNeon] Cleared legacy/corrupted auth cookies for clean native sign-in.');
  } catch (err) {
    console.warn('[YTM CyberNeon] Auth migration cleanup warning:', err);
  }
}

/**
 * Checks whether a URL is the start of an interactive Google Sign-In flow.
 */
function isGoogleSignInEntryUrl(urlString) {
  if (!urlString || typeof urlString !== 'string') return false;
  try {
    const parsed = new URL(urlString);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();

    if (host === 'accounts.google.com') return true;
    if (
      (host === 'www.youtube.com' || host === 'youtube.com' || host === 'music.youtube.com') &&
      pathname.startsWith('/signin') &&
      ! parsed.searchParams.has('action_handle_signin')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Checks whether a URL belongs to the Google / YouTube authentication redirect chain.
 */
function isAllowedInAuthWindow(urlString) {
  if (!urlString || typeof urlString !== 'string') return false;
  try {
    const parsed = new URL(urlString);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'accounts.google.com' ||
      host.endsWith('.google.com') ||
      host === 'google.com' ||
      host === 'accounts.youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube.com' ||
      host.endsWith('.gstatic.com') ||
      host.endsWith('.googleapis.com')
    );
  } catch {
    return false;
  }
}

/**
 * Clears any stale rejection cookies on `accounts.google.com` if the user is not yet
 * authenticated on `.youtube.com`, preventing previous failed sign-in attempts from blocking login.
 */
async function clearStaleGoogleRejectionCookiesIfLoggedOut() {
  try {
    const ses = session.defaultSession;
    const ytCookies = await ses.cookies.get({ domain: '.youtube.com' });
    const hasValidAuth = ytCookies.some(
      (c) => (c.name === 'SAPISID' || c.name === '__Secure-3PAPISID' || c.name === 'SID') && c.value
    );

    if (!hasValidAuth) {
      const googleAccountCookies = await ses.cookies.get({ domain: 'accounts.google.com' });
      for (const c of googleAccountCookies) {
        if (c.name === '__Host-GAPS' || c.name === 'GALX' || c.name === 'OTZ') {
          await ses.cookies.remove(`https://accounts.google.com${c.path || '/'}`, c.name);
        }
      }
    }
  } catch {
    // Ignore cookie inspection errors
  }
}

/**
 * Opens a clean, native modal `BrowserWindow` for Google Sign-In.
 *
 * Why this works reliably:
 * - Shares `session.defaultSession` with `mainWindow`, so cookies set by `accounts.google.com`,
 *   `accounts.youtube.com`, and `www.youtube.com/signin` are immediately available to `music.youtube.com`.
 * - Runs with `sandbox: true`, `contextIsolation: true`, NO custom `preload.js`, NO injected CSS/JS,
 *   and Electron's unmodified `originalUserAgent` (matching `th-ch/youtube-music`).
 * - Automatically closes and reloads `mainWindow` once the login redirect lands back on `music.youtube.com`.
 */
async function openNativeSignInWindow(
  targetUrl,
  originalUserAgent,
  targetSession = session.defaultSession,
  onCompleteReload = null
) {
  const loginUrl = targetUrl && targetUrl.startsWith('https://accounts.google.com')
    ? targetUrl
    : GOOGLE_SERVICE_LOGIN_URL;

  if (authWindow && !authWindow.isDestroyed()) {
    authWindow.focus();
    return;
  }

  if (targetSession === session.defaultSession) {
    await clearStaleGoogleRejectionCookiesIfLoggedOut();
  }

  const iconPath = path.join(__dirname, 'icons', 'icon-128.png');
  const parentWin = getActiveGuestOrMainWindow();

  authWindow = new BrowserWindow({
    width: 520,
    height: 700,
    minWidth: 420,
    minHeight: 560,
    parent: parentWin && !parentWin.isDestroyed() ? parentWin : undefined,
    modal: false,
    show: false,
    title: 'Sign in — Google Accounts',
    backgroundColor: '#0b0c10',
    roundedCorners: true,
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      // Intentionally NO preload script and sandbox: true so accounts.google.com
      // runs in a pristine browser context sharing only the requesting tab's session.
      session: targetSession || session.defaultSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  if (originalUserAgent) {
    authWindow.webContents.setUserAgent(originalUserAgent);
  }

  authWindow.once('ready-to-show', () => {
    if (authWindow && !authWindow.isDestroyed()) {
      authWindow.show();
      authWindow.focus();
    }
  });

  const checkSignInCompletion = async (urlString) => {
    if (!urlString || typeof urlString !== 'string') return;
    try {
      const parsed = new URL(urlString);
      // Once the Google -> YouTube signin chain redirects back to music.youtube.com,
      // flush cookies to disk, close the Sign-In window, and reload the requesting view.
      if (parsed.hostname.toLowerCase() === 'music.youtube.com' && !parsed.pathname.startsWith('/signin')) {
        await (targetSession || session.defaultSession).cookies.flushStore();

        if (authWindow && !authWindow.isDestroyed()) {
          authWindow.close();
        }
        authWindow = null;

        if (typeof onCompleteReload === 'function') {
          onCompleteReload();
        } else if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.loadURL(YTM_URL);
          mainWindow.focus();
        }
      }
    } catch {
      // Ignore invalid URLs
    }
  };

  authWindow.webContents.on('will-navigate', (_event, url) => {
    checkSignInCompletion(url);
  });

  authWindow.webContents.on('will-redirect', (_event, url) => {
    checkSignInCompletion(url);
  });

  authWindow.webContents.on('did-navigate', (_event, url) => {
    checkSignInCompletion(url);
  });

  // Allow 2FA / security key popups inside the auth flow if needed
  authWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedInAuthWindow(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 500,
          height: 640,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true
          }
        }
      };
    }
    openSafeExternalUrl(url);
    return { action: 'deny' };
  });

  authWindow.on('closed', () => {
    authWindow = null;
  });

  authWindow.loadURL(loginUrl);
}

// ===========================================================================
// 3. DISCORD APPLICATION CLIENT ID & NATIVE DISCORD RICH PRESENCE (RPC) ENGINE
// ===========================================================================

const DEFAULT_DISCORD_CLIENT_ID = '1583243219733315716';
const DEFAULT_PREFERRED_DISCORD_BUILD = 'canary'; // 'canary' | 'ptb' | 'stable' | 'any'

function loadAppConfig() {
  const candidatePaths = [
    path.join(path.dirname(process.execPath), 'config.json'),
    path.join(__dirname, 'config.json')
  ];
  for (const cfgPath of candidatePaths) {
    try {
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          return parsed;
        }
      }
    } catch {
      // Ignore malformed config.json
    }
  }
  return {};
}

function resolveDiscordClientId() {
  if (process.env.YTM_DISCORD_CLIENT_ID) {
    return process.env.YTM_DISCORD_CLIENT_ID.trim();
  }
  const cfg = loadAppConfig();
  if (cfg.discordClientId && String(cfg.discordClientId).trim()) {
    return String(cfg.discordClientId).trim();
  }
  return DEFAULT_DISCORD_CLIENT_ID;
}

function resolvePreferredDiscordBuild() {
  if (process.env.YTM_DISCORD_BUILD) {
    return process.env.YTM_DISCORD_BUILD.trim().toLowerCase();
  }
  const cfg = loadAppConfig();
  if (cfg.discordClient && String(cfg.discordClient).trim()) {
    return String(cfg.discordClient).trim().toLowerCase();
  }
  return DEFAULT_PREFERRED_DISCORD_BUILD;
}

const DISCORD_CLIENT_ID = resolveDiscordClientId();
const PREFERRED_DISCORD_BUILD = resolvePreferredDiscordBuild();

const IPC_OPCODES = {
  HANDSHAKE: 0,
  FRAME: 1,
  CLOSE: 2,
  PING: 3,
  PONG: 4
};

function getDiscordIpcPipePath(id) {
  if (process.platform === 'win32') {
    return `\\\\?\\pipe\\discord-ipc-${id}`;
  }
  const { XDG_RUNTIME_DIR, TMPDIR, TMP, TEMP } = process.env;
  const prefix = XDG_RUNTIME_DIR || TMPDIR || TMP || TEMP || '/tmp';
  return `${prefix.replace(/\/$/, '')}/discord-ipc-${id}`;
}

function encodeDiscordIpcPacket(op, data) {
  const json = JSON.stringify(data);
  const len = Buffer.byteLength(json);
  const packet = Buffer.alloc(8 + len);
  packet.writeInt32LE(op, 0);
  packet.writeInt32LE(len, 4);
  packet.write(json, 8, len);
  return packet;
}

function matchesDiscordBuild(apiEndpoint = '', targetBuild = 'canary') {
  const endpoint = String(apiEndpoint || '').toLowerCase();
  const build = String(targetBuild || 'canary').toLowerCase();

  if (build === 'any') return true;
  if (build === 'canary') return endpoint.includes('canary.discord');
  if (build === 'ptb') return endpoint.includes('ptb.discord');
  if (build === 'stable') {
    return !endpoint.includes('canary.discord') && !endpoint.includes('ptb.discord');
  }
  return endpoint.includes(build);
}

/**
 * Attempts a Discord IPC handshake on a specific pipe index (`discord-ipc-0`..`9`)
 * and resolves with `{ socket, readyFrame, apiEndpoint, pipeId }` if it is alive.
 */
function tryHandshakeOnPipe(pipeId, clientId) {
  return new Promise((resolve) => {
    const pipePath = getDiscordIpcPipePath(pipeId);
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const sock = net.createConnection(pipePath);

    const timer = setTimeout(() => {
      try {
        sock.destroy();
      } catch {}
      finish(null);
    }, 1200);

    sock.on('error', () => {
      finish(null);
    });

    sock.once('connect', () => {
      if (sock.destroyed || !sock.writable || sock.writableEnded) {
        finish(null);
        return;
      }
      try {
        sock.write(
          encodeDiscordIpcPacket(IPC_OPCODES.HANDSHAKE, {
            v: 1,
            client_id: clientId
          }),
          (err) => {
            if (err) finish(null);
          }
        );
      } catch {
        finish(null);
      }
    });

    sock.once('data', (buf) => {
      try {
        if (!buf || buf.length < 8) {
          sock.destroy();
          finish(null);
          return;
        }
        const len = buf.readInt32LE(4);
        const rawJson = buf.slice(8, 8 + len).toString('utf8');
        const parsed = JSON.parse(rawJson);
        const apiEndpoint = parsed?.data?.config?.api_endpoint || '';
        finish({
          socket: sock,
          readyFrame: parsed,
          apiEndpoint,
          pipeId
        });
      } catch {
        try {
          sock.destroy();
        } catch {}
        finish(null);
      }
    });
  });
}

/**
 * Custom IPC Transport connector that scans `discord-ipc-0`..`discord-ipc-9`
 * and selects the pipe matching `PREFERRED_DISCORD_BUILD` (e.g. Discord Canary
+//canary.discord.com/api instead of Discord PTB //ptb.discord.com/api).
 */
function attachTargetedIpcTransport(client, preferredBuild = 'canary') {
  const transport = client.transport;

  transport.connect = async function connectTargetedDiscordPipe() {
    let fallbackCandidate = null;
    let chosenCandidate = null;

    for (let id = 0; id < 10; id++) {
      const candidate = await tryHandshakeOnPipe(id, client.clientId);
      if (!candidate) continue;

      if (matchesDiscordBuild(candidate.apiEndpoint, preferredBuild)) {
        chosenCandidate = candidate;
        break;
      }

      // If this pipe is NOT our preferred build (e.g. it's PTB while we want Canary),
      // keep the first one as a fallback only if preferredBuild === 'any', otherwise close it!
      if (preferredBuild === 'any' && !fallbackCandidate) {
        fallbackCandidate = candidate;
      } else {
        try {
          if (candidate.socket && !candidate.socket.destroyed && candidate.socket.writable && !candidate.socket.writableEnded) {
            candidate.socket.write(encodeDiscordIpcPacket(IPC_OPCODES.CLOSE, {}), () => {});
            candidate.socket.end();
          }
        } catch {}
      }
    }

    const active = chosenCandidate || fallbackCandidate;
    if (!active) {
      throw new Error(`Could not find running Discord (${preferredBuild}) IPC pipe`);
    }

    const { socket, readyFrame, apiEndpoint, pipeId } = active;
    transport.socket = socket;

    socket.on('close', transport.onClose.bind(transport));
    socket.on('error', transport.onClose.bind(transport));
    transport.emit('open');

    let workingFull = '';
    let workingOp = undefined;

    function decodeSocketStream() {
      const packet = socket.read();
      if (!packet) return;

      let op = workingOp;
      let raw;
      if (workingFull === '') {
        op = workingOp = packet.readInt32LE(0);
        const len = packet.readInt32LE(4);
        raw = packet.slice(8, len + 8);
      } else {
        raw = packet.toString();
      }

      try {
        const data = JSON.parse(workingFull + raw);
        workingFull = '';
        workingOp = undefined;

        switch (op) {
          case IPC_OPCODES.PING:
            transport.send(data, IPC_OPCODES.PONG);
            break;
          case IPC_OPCODES.FRAME:
            if (data) {
              transport.emit('message', data);
            }
            break;
          case IPC_OPCODES.CLOSE:
            transport.emit('close', data);
            break;
          default:
            break;
        }
      } catch {
        workingFull += raw;
      }

      decodeSocketStream();
    }

    socket.pause();
    socket.on('readable', decodeSocketStream);

    console.log(
      `[YTM CyberNeon] Selected discord-ipc-${pipeId} (${apiEndpoint || 'default'})`
    );

    // Emit the READY frame received during the handshake so RPCClient transitions to 'ready'
    transport.emit('message', readyFrame);
  };
}

let rpcClient = null;
let rpcReady = false;
let rpcConnecting = false;
let rpcReconnectTimer = null;
let lastPresenceSignature = '';
let lastSentEndTimestamp = 0;
let lastRpcUpdateTime = 0;
let latestPendingPayload = null;

function sanitizeDiscordString(str, fallback = 'YouTube Music') {
  const clean = String(str || '').trim();
  if (!clean) return fallback;
  const padded = clean.length < 2 ? `${clean} ` : clean;
  return padded.slice(0, 128);
}

function connectDiscordRpc() {
  if (retuneDiscordRouter) {
    retuneDiscordRouter.startPolling(20000);
    return;
  }
  if (!DiscordRPC || rpcReady || rpcConnecting) return;
  rpcConnecting = true;

  try {
    const client = new DiscordRPC.Client({ transport: 'ipc' });
    attachTargetedIpcTransport(client, PREFERRED_DISCORD_BUILD);

    client.on('ready', () => {
      rpcClient = client;
      rpcReady = true;
      rpcConnecting = false;
      console.log(
        `[YTM CyberNeon] Discord RPC connected (${PREFERRED_DISCORD_BUILD.toUpperCase()}) as ${
          client.user?.username || 'User'
        }`
      );

      if (latestPendingPayload) {
        updateDiscordActivity(latestPendingPayload, true);
      }
    });

    client.on('disconnected', () => {
      rpcReady = false;
      rpcConnecting = false;
      rpcClient = null;
      scheduleDiscordReconnect();
    });

    client.login({ clientId: DISCORD_CLIENT_ID }).catch(() => {
      rpcReady = false;
      rpcConnecting = false;
      rpcClient = null;
      scheduleDiscordReconnect();
    });
  } catch {
    rpcReady = false;
    rpcConnecting = false;
    scheduleDiscordReconnect();
  }
}

function scheduleDiscordReconnect() {
  if (rpcReconnectTimer) return;
  rpcReconnectTimer = setTimeout(() => {
    rpcReconnectTimer = null;
    connectDiscordRpc();
  }, 15000);
}

// Discord ActivityType Enum (per Discord Developer Documentation)
// 0 = Playing, 2 = Listening ("Listening to..."), 3 = Watching ("Watching...")
const DISCORD_ACTIVITY_TYPE = {
  PLAYING: 0,
  LISTENING: 2,
  WATCHING: 3
};

function updateDiscordActivity(payload, force = false) {
  if (!payload || !payload.title) return;
  latestPendingPayload = payload;
  if (retuneDiscordRouter) {
    retuneDiscordRouter.publishActivity(payload, force);
    return;
  }

  if (!rpcReady || !rpcClient) {
    connectDiscordRpc();
    return;
  }

  const now = Date.now();
  const isPlaying = Boolean(payload.isPlaying);
  const isVideo = payload.mediaType === 'video' || Boolean(payload.isVideo);
  const activityType = isVideo
    ? DISCORD_ACTIVITY_TYPE.WATCHING
    : DISCORD_ACTIVITY_TYPE.LISTENING;

  const duration = Number(payload.duration) || 0;
  const currentTime = Number(payload.currentTime) || 0;

  const startTimestamp =
    Number(payload.startTimestamp) || Math.round(now - currentTime * 1000);
  const endTimestamp =
    Number(payload.endTimestamp) ||
    (duration > 0 ? Math.round(startTimestamp + duration * 1000) : 0);

  const hasValidProgressRange = isPlaying && duration > 0 && endTimestamp > now;
  const durationjustResolved = lastSentEndTimestamp === 0 && hasValidProgressRange;

  const baseSig = `${payload.trackId || ''}::${payload.title}::${payload.artist}::${isPlaying}::${activityType}`;
  const timeDriftMs = Math.abs(endTimestamp - lastSentEndTimestamp);
  const elapsedSinceLastRpc = now - lastRpcUpdateTime;

  if (
    !force &&
    !durationjustResolved &&
    baseSig === lastPresenceSignature &&
    timeDriftMs < 2500 &&
    elapsedSinceLastRpc < 15000
  ) {
    return;
  }

  if (
    !force &&
    !durationjustResolved &&
    timeDriftMs < 2500 &&
    elapsedSinceLastRpc < 1500 &&
    baseSig === lastPresenceSignature
  ) {
    return;
  }

  lastPresenceSignature = baseSig;
  lastSentEndTimestamp = hasValidProgressRange ? endTimestamp : 0;
  lastRpcUpdateTime = now;

  const detailsText = sanitizeDiscordString(payload.title, 'Unknown Track');
  const artistText = sanitizeDiscordString(payload.artist, 'YouTube Music');
  const brandTitle = payload.retuneBranded ? 'Retune' : 'CyberNeon';
  const modeLabel = isVideo ? `Watching on ${brandTitle}` : `Listening on ${brandTitle}`;
  const stateText = isPlaying
    ? sanitizeDiscordString(`${artistText} • ${modeLabel}`)
    : sanitizeDiscordString(`Paused • ${artistText}`);

  const largeImage =
    payload.artwork && /^https?:\/\//i.test(payload.artwork)
      ? payload.artwork
      : 'ytmusic_logo';

  const albumLabel = payload.album
    ? `${modeLabel} • ${payload.album}`
    : `${modeLabel} // YTM Desktop`;

  // Construct the raw Discord IPC SET_ACTIVITY object directly because
  // node_modules/discord-rpc's legacy setActivity() helper strips `type`!
  const rawActivity = {
    type: activityType,
    details: detailsText,
    state: stateText,
    assets: {
      large_image: largeImage,
      large_text: sanitizeDiscordString(albumLabel)
    },
    instance: false
  };

  // Supplying both `start` and `end` Unix timestamps on `type: 2` (Listening) or `type: 3` (Watching)
  // instructs Discord to render the live visual media progress bar.
  if (hasValidProgressRange) {
    rawActivity.timestamps = {
      start: Math.floor(startTimestamp / 1000),
      end: Math.floor(endTimestamp / 1000)
    };
  }

  const fallbackButtons = [];
  if (payload.trackUrl && /^https:\/\/music\.youtube\.com\/watch\?v=/i.test(payload.trackUrl)) {
    rawActivity.details_url = payload.trackUrl;
    fallbackButtons.push({
      label: isVideo ? 'Watch on YouTube Music' : 'Listen on YouTube Music',
      url: payload.trackUrl
    });
  }
  if (payload.showGetRetuneButton !== false) {
    fallbackButtons.push({ label: 'Get Retune', url: 'https://github.com/UseRetune/Retune' });
  }
  if (fallbackButtons.length > 0) {
    rawActivity.buttons = fallbackButtons.slice(0, 2);
  }

  if (typeof rpcClient.request === 'function') {
    rpcClient
      .request('SET_ACTIVITY', {
        pid: process.pid,
        activity: rawActivity
      })
      .catch(() => {});
  } else {
    rpcClient.setActivity(rawActivity).catch(() => {});
  }
}

function clearDiscordActivity() {
  latestPendingPayload = null;
  lastPresenceSignature = '';
  if (retuneDiscordRouter) {
    retuneDiscordRouter.clearAll();
  }
  if (rpcReady && rpcClient) {
    rpcClient.clearActivity().catch(() => {});
  }
}

ipcMain.on('ytm-discord:update', (event, payload) => {
  if (!isPlainObject(payload)) return;
  let senderAuth = null;
  try {
    senderAuth = assertYtmOrShellSender(event);
  } catch {
    return;
  }
  if (retunePresenceManager && retuneWindowManager) {
    const ctx = senderAuth?.role === 'guest' ? senderAuth : retuneWindowManager.resolveGuestContext(event.sender.id);
    if (ctx && ctx.app && ctx.app.category !== 'media' && retunePresenceManager.getConfig().nonMediaPrivacyLock) {
      return;
    }
    const cfg = retunePresenceManager.getConfig();
    if (!cfg.enabled || !cfg.discordEnabled) return;
    const owner = retunePresenceManager.selectWinningRecord();
    if (owner && ctx && owner.tabId !== ctx.tabId) return;
    updateDiscordActivity({
      ...payload,
      appId: ctx?.app?.id || payload?.appId || payload?.providerId || 'youtube-music',
      appName: ctx?.app?.name || payload?.appName || payload?.providerName || 'YouTube Music',
      retuneBranded: cfg.showRetuneBrand
    }, Boolean(payload?.force));
    return;
  }
  updateDiscordActivity(payload, Boolean(payload?.force));
});

ipcMain.on('ytm-discord:clear', (event) => {
  try {
    assertYtmOrShellSender(event);
  } catch {
    return;
  }
  if (retunePresenceManager && retuneWindowManager) {
    const ctx = retuneWindowManager.resolveGuestContext(event.sender.id);
    const owner = retunePresenceManager.selectWinningRecord();
    if (owner && ctx && owner.tabId !== ctx.tabId) return;
  }
  clearDiscordActivity();
});

// ===========================================================================
// 3B. OPTIONAL LAST.FM SCROBBLING & AUTHENTICATION ENGINE (API 2.0)
// ===========================================================================

const LASTFM_API_URL = 'https://ws.audioscrobbler.com/2.0/';
let lastfmAuthPollTimer = null;

function computeLastfmSignature(params, apiSecret) {
  const keys = Object.keys(params)
    .filter((k) => k !== 'format' && k !== 'callback' && params[k] !== undefined && params[k] !== null)
    .sort();
  let raw = '';
  for (const k of keys) {
    raw += `${k}${params[k]}`;
  }
  raw += String(apiSecret || '').trim();
  return crypto.createHash('md5').update(raw, 'utf8').digest('hex');
}

async function callLastfmApi(params, apiSecret, isPost = true) {
  const signedParams = { ...params };
  if (apiSecret) {
    signedParams.api_sig = computeLastfmSignature(signedParams, apiSecret);
  }
  signedParams.format = 'json';

  const bodyParams = new URLSearchParams();
  for (const [k, v] of Object.entries(signedParams)) {
    if (v !== undefined && v !== null) {
      bodyParams.set(k, String(v));
    }
  }

  const res = isPost
    ? await fetch(LASTFM_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Retune-Desktop/0.0.1'
        },
        body: bodyParams.toString()
      })
    : await fetch(`${LASTFM_API_URL}?${bodyParams.toString()}`, {
        method: 'GET',
        headers: {
          'User-Agent': 'Retune-Desktop/0.0.1'
        }
      });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const errMsg = data.message || `Last.fm HTTP ${res.status}`;
    const err = new Error(errMsg);
    err.code = data.error || res.status;
    throw err;
  }
  return data;
}

function getMergedLastfmConfig() {
  return getLastfmStore().getInternalCredentials();
}

function saveLastfmConfigToDisk(partial) {
  return getLastfmStore().saveConfig(partial || {});
}

async function autoBootstrapLastfmFromConfigFile() {
  const cfg = getMergedLastfmConfig();
  if (cfg.apiKey && cfg.apiSecret && !cfg.sessionKey && cfg.username && cfg.password) {
    try {
      const data = await callLastfmApi(
        {
          method: 'auth.getMobileSession',
          api_key: cfg.apiKey,
          username: cfg.username,
          password: cfg.password
        },
        cfg.apiSecret,
        true
      );
      if (data?.session?.key) {
        saveLastfmConfigToDisk({
          enabled: true,
          apiSecret: cfg.apiSecret,
          sessionKey: data.session.key,
          username: data.session.name || cfg.username
        });
        console.log(`[Retune] Last.fm auto-authenticated via config.json as ${data.session.name}`);
      }
    } catch (err) {
      console.warn('[Retune] Last.fm config.json auto-auth failed:', err.message);
    }
  }
}

ipcMain.handle('ytm-lastfm:get-config', (event) => {
  assertYtmOrShellSender(event);
  return getLastfmStore().getPublicConfig();
});

ipcMain.handle('ytm-lastfm:save-config', (event, partial) => {
  assertYtmOrShellSender(event);
  if (partial !== undefined && !isPlainObject(partial)) {
    return { ok: false, error: 'Invalid configuration payload.' };
  }
  if (partial && hasForbiddenObjectKeys(partial)) {
    return { ok: false, error: 'Invalid configuration keys.' };
  }
  const pub = saveLastfmConfigToDisk(partial || {});
  return { ok: true, config: pub };
});

ipcMain.handle('ytm-lastfm:login-password', async (event, creds) => {
  assertYtmOrShellSender(event);
  try {
    if (!isPlainObject(creds)) {
      return { ok: false, error: 'Invalid credentials payload.' };
    }
    const existing = getMergedLastfmConfig();
    const apiKey = String(creds?.apiKey || existing.apiKey || '').trim();
    const apiSecret = String(creds?.apiSecret || existing.apiSecret || '').trim();
    const username = String(creds?.username || '').trim();
    const password = String(creds?.password || '');

    if (!apiKey || !apiSecret || !username || !password) {
      return { ok: false, error: 'API Key, Shared Secret, Username, and Password are required.' };
    }

    const data = await callLastfmApi(
      {
        method: 'auth.getMobileSession',
        api_key: apiKey,
        username,
        password
      },
      apiSecret,
      true
    );

    if (!data?.session?.key) {
      return { ok: false, error: 'Last.fm did not return a session key.' };
    }

    const pub = saveLastfmConfigToDisk({
      enabled: true,
      apiKey,
      apiSecret,
      sessionKey: data.session.key,
      username: data.session.name || username
    });

    return { ok: true, config: pub };
  } catch (err) {
    return { ok: false, error: err?.message || 'Last.fm authentication failed.' };
  }
});

ipcMain.handle('ytm-lastfm:start-web-auth', async (event, creds) => {
  assertYtmOrShellSender(event);
  try {
    if (!isPlainObject(creds)) {
      return { ok: false, error: 'Invalid credentials payload.' };
    }
    const existing = getMergedLastfmConfig();
    const apiKey = String(creds?.apiKey || existing.apiKey || '').trim();
    const apiSecret = String(creds?.apiSecret || existing.apiSecret || '').trim();

    if (!apiKey || !apiSecret) {
      return { ok: false, error: 'Enter your Last.fm API Key and Shared Secret first.' };
    }

    saveLastfmConfigToDisk({ apiKey, apiSecret });

    const tokenRes = await callLastfmApi(
      {
        method: 'auth.getToken',
        api_key: apiKey
      },
      apiSecret,
      false
    );

    const token = tokenRes?.token;
    if (!token) {
      return { ok: false, error: 'Failed to obtain auth token from Last.fm.' };
    }

    const authUrl = `https://www.last.fm/api/auth/?api_key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(token)}`;
    openSafeExternalUrl(authUrl);

    if (lastfmAuthPollTimer) {
      clearInterval(lastfmAuthPollTimer);
      lastfmAuthPollTimer = null;
    }

    const notifyWc = event.sender;
    let attempts = 0;
    lastfmAuthPollTimer = setInterval(async () => {
      attempts++;
      if (attempts > 36) {
        clearInterval(lastfmAuthPollTimer);
        lastfmAuthPollTimer = null;
        return;
      }

      try {
        const sessionRes = await callLastfmApi(
          {
            method: 'auth.getSession',
            api_key: apiKey,
            token
          },
          apiSecret,
          false
        );

        if (sessionRes?.session?.key) {
          clearInterval(lastfmAuthPollTimer);
          lastfmAuthPollTimer = null;

          const pub = saveLastfmConfigToDisk({
            enabled: true,
            apiKey,
            apiSecret,
            sessionKey: sessionRes.session.key,
            username: sessionRes.session.name || ''
          });

          const payload = { ...pub, config: pub };
          if (notifyWc && !notifyWc.isDestroyed()) {
            notifyWc.send('ytm-lastfm:auth-updated', payload);
          }
          if (mainWindow && !mainWindow.isDestroyed() && (!notifyWc || mainWindow.webContents.id !== notifyWc.id)) {
            mainWindow.webContents.send('ytm-lastfm:auth-updated', payload);
          }
        }
      } catch {
        // Token not yet approved by user in browser; keep polling
      }
    }, 3000);

    return { ok: true, authUrl };
  } catch (err) {
    return { ok: false, error: err?.message || 'Could not start Last.fm web authorization.' };
  }
});

ipcMain.handle('ytm-lastfm:now-playing', async (event, track) => {
  assertYtmOrShellSender(event);
  try {
    const cfg = getMergedLastfmConfig();
    if (!cfg.enabled || !cfg.apiKey || !cfg.apiSecret || !cfg.sessionKey) {
      return { ok: false, skipped: true };
    }

    const title = String(track?.title || track?.track || '').trim();
    const artist = String(track?.artist || '').trim();
    if (!title || !artist) return { ok: false, skipped: true };

    const params = {
      method: 'track.updateNowPlaying',
      api_key: cfg.apiKey,
      sk: cfg.sessionKey,
      artist,
      track: title
    };
    if (track?.album) params.album = String(track.album).trim();
    if (track?.duration && Number(track.duration) > 0) {
      params.duration = String(Math.round(Number(track.duration)));
    }

    await callLastfmApi(params, cfg.apiSecret, true);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'Now Playing update failed' };
  }
});

ipcMain.handle('ytm-lastfm:scrobble', async (event, track) => {
  assertYtmOrShellSender(event);
  try {
    const cfg = getMergedLastfmConfig();
    if (!cfg.enabled || !cfg.apiKey || !cfg.apiSecret || !cfg.sessionKey) {
      return { ok: false, skipped: true };
    }

    const title = String(track?.title || track?.track || '').trim();
    const artist = String(track?.artist || '').trim();
    if (!title || !artist) return { ok: false, skipped: true };

    const timestamp =
      Number(track?.timestamp) > 0
        ? Math.floor(Number(track.timestamp))
        : Math.floor(Date.now() / 1000) - 30;

    const params = {
      method: 'track.scrobble',
      api_key: cfg.apiKey,
      sk: cfg.sessionKey,
      artist,
      track: title,
      timestamp: String(timestamp)
    };
    if (track?.album) params.album = String(track.album).trim();
    if (track?.duration && Number(track.duration) > 0) {
      params.duration = String(Math.round(Number(track.duration)));
    }

    await callLastfmApi(params, cfg.apiSecret, true);
    const updated = saveLastfmConfigToDisk({
      scrobbleCount: (cfg.scrobbleCount || 0) + 1
    });

    return { ok: true, scrobbleCount: updated.scrobbleCount };
  } catch (err) {
    return { ok: false, error: err?.message || 'Scrobble failed' };
  }
});

// ===========================================================================
// 4. WINDOW STATE IPC HANDLERS
// ===========================================================================

ipcMain.handle('ytm-window:minimize', (event) => {
  assertAnyGuestOrShellSender(event);
  const win = getActiveGuestOrMainWindow();
  if (win && !win.isDestroyed()) {
    win.minimize();
  }
});

ipcMain.handle('ytm-window:toggle-maximize', (event) => {
  assertAnyGuestOrShellSender(event);
  const win = getActiveGuestOrMainWindow();
  if (!win || win.isDestroyed()) return false;
  if (win.isMaximized()) {
    win.unmaximize();
    return false;
  }
  win.maximize();
  return true;
});

ipcMain.handle('ytm-window:close', (event) => {
  assertAnyGuestOrShellSender(event);
  const win = getActiveGuestOrMainWindow();
  if (win && !win.isDestroyed()) {
    win.close();
  }
});

ipcMain.handle('ytm-window:is-maximized', (event) => {
  assertAnyGuestOrShellSender(event);
  const win = getActiveGuestOrMainWindow();
  if (!win || win.isDestroyed()) return false;
  return win.isMaximized();
});

// ===========================================================================
// 5. NATIVE ENGINE INJECTION (styles.css + content.js)
// ===========================================================================

let cachedEngineAssets = null;

function getEngineAssets() {
  if (cachedEngineAssets) return cachedEngineAssets;
  const cssPath = path.join(__dirname, 'styles.css');
  const trustedHtmlPath = path.join(__dirname, 'src', 'runtime', 'retune-trusted-html.js');
  const metaHelperPath = path.join(__dirname, 'src', 'plugins', 'playback-metadata.js');
  const jsPath = path.join(__dirname, 'content.js');
  cachedEngineAssets = {
    css: fs.existsSync(cssPath) ? fs.readFileSync(cssPath, 'utf8') : '',
    trustedHtml: fs.existsSync(trustedHtmlPath) ? fs.readFileSync(trustedHtmlPath, 'utf8') : '',
    metaHelper: fs.existsSync(metaHelperPath) ? fs.readFileSync(metaHelperPath, 'utf8') : '',
    js: fs.existsSync(jsPath) ? fs.readFileSync(jsPath, 'utf8') : ''
  };
  return cachedEngineAssets;
}

async function injectCyberpunkEngine(webContents) {
  if (!webContents || webContents.isDestroyed()) return;
  if (webContents.__ytmEngineInjectedForLoad) return;

  const currentUrl = webContents.getURL() || '';
  const isLocalYtmFixture = /^http:\/\/127\.0\.0\.1:\d+\/ytm(?:[/?#]|$)/.test(currentUrl);
  if (!currentUrl.startsWith('https://music.youtube.com') && !isLocalYtmFixture) {
    return;
  }

  webContents.__ytmEngineInjectedForLoad = true;

  try {
    const assets = getEngineAssets();
    if (assets.css) {
      await webContents.insertCSS(assets.css);
    }
    if (assets.trustedHtml) {
      await webContents.executeJavaScript(assets.trustedHtml, true);
    }
    if (assets.metaHelper) {
      await webContents.executeJavaScript(assets.metaHelper, true);
    }
    if (assets.js) {
      await webContents.executeJavaScript(assets.js, true);
    }
  } catch (err) {
    webContents.__ytmEngineInjectedForLoad = false;
    console.error('[YTM CyberNeon] Injection error:', err);
  }
}

// ===========================================================================
// 6. SESSION HEADER CONFIGURATION
// ===========================================================================

function configureSessionHeaders(ses, originalUserAgent) {
  try {
    registerRetuneAssetProtocol(ses, app.getPath('userData'));
  } catch {}
  // Preserve Electron's unmodified User-Agent on accounts.google.com without stripping provider CSP headers
  ses.webRequest.onBeforeSendHeaders(
    { urls: ['https://accounts.google.com/*'] },
    (details, callback) => {
      const requestHeaders = { ...(details.requestHeaders || {}) };
      if (originalUserAgent) {
        requestHeaders['User-Agent'] = originalUserAgent;
      }
      callback({ requestHeaders });
    }
  );
}

// ===========================================================================
// 7. CREATE WINDOWS 11 DWM-NATIVE CYBERPUNK WINDOW
// ===========================================================================

function createMainWindow() {
  const iconPath = path.join(__dirname, 'icons', 'icon-128.png');

  const isHeadlessSilent = process.env.YTM_HEADLESS_SILENT === '1';

  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1020,
    minHeight: 680,
    ...(isHeadlessSilent
      ? { x: -3200, y: -3200, focusable: false, skipTaskbar: true, show: false }
      : {}),
    backgroundColor: '#05060b',
    roundedCorners: true,
    hasShadow: true,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#06070c',
      symbolColor: '#f4f9ff',
      height: 36
    },
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false
    }
  });

  const originalUserAgent = mainWindow.webContents.getUserAgent();
  if (isHeadlessSilent) {
    mainWindow.webContents.setAudioMuted(true);
    mainWindow.once('ready-to-show', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.showInactive();
      }
    });
  }
  configureSessionHeaders(session.defaultSession, originalUserAgent);

  mainWindow.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      mainWindow.webContents.__ytmEngineInjectedForLoad = false;
    }
  });

  mainWindow.webContents.on('dom-ready', () => {
    injectCyberpunkEngine(mainWindow.webContents);
  });

  mainWindow.webContents.on('did-finish-load', () => {
    injectCyberpunkEngine(mainWindow.webContents);
  });

  // When the user clicks "Sign in" on YouTube Music, open our clean native in-app Sign-In window
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (isGoogleSignInEntryUrl(navigationUrl)) {
      event.preventDefault();
      openNativeSignInWindow(navigationUrl, originalUserAgent);
    }
  });

  mainWindow.webContents.on('will-redirect', (event, redirectUrl) => {
    if (isGoogleSignInEntryUrl(redirectUrl)) {
      event.preventDefault();
      openNativeSignInWindow(redirectUrl, originalUserAgent);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isGoogleSignInEntryUrl(url) || isAllowedInAuthWindow(url)) {
      openNativeSignInWindow(url, originalUserAgent);
      return { action: 'deny' };
    }
    if (url.startsWith('https://music.youtube.com')) {
      return { action: 'allow' };
    }
    openSafeExternalUrl(url);
    return { action: 'deny' };
  });

  mainWindow.loadURL(YTM_URL);

  const syncFullscreenAttr = (isFs) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents
      .executeJavaScript(
        `document.documentElement.setAttribute('data-ytm-fullscreen', ${isFs ? "'true'" : "'false'"});`
      )
      .catch(() => {});
  };

  const getNavHistoryState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { canGoBack: false, canGoForward: false };
    }
    const nh = mainWindow.webContents.navigationHistory;
    if (nh && typeof nh.canGoBack === 'function') {
      return {
        canGoBack: Boolean(nh.canGoBack()),
        canGoForward: Boolean(nh.canGoForward())
      };
    }
    return {
      canGoBack: Boolean(mainWindow.webContents.canGoBack?.()),
      canGoForward: Boolean(mainWindow.webContents.canGoForward?.())
    };
  };

  const sendNavState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('ytm-nav:state-changed', getNavHistoryState());
  };

  mainWindow.webContents.on('did-navigate', sendNavState);
  mainWindow.webContents.on('did-navigate-in-page', sendNavState);

  mainWindow.on('app-command', (_e, cmd) => {
    const nh = mainWindow.webContents.navigationHistory;
    if (cmd === 'browser-backward') {
      if (nh?.canGoBack()) nh.goBack();
      else if (mainWindow.webContents.canGoBack()) mainWindow.webContents.goBack();
    } else if (cmd === 'browser-forward') {
      if (nh?.canGoForward()) nh.goForward();
      else if (mainWindow.webContents.canGoForward()) mainWindow.webContents.goForward();
    }
  });

  mainWindow.on('enter-full-screen', () => syncFullscreenAttr(true));
  mainWindow.on('leave-full-screen', () => syncFullscreenAttr(false));
  mainWindow.on('enter-html-full-screen', () => syncFullscreenAttr(true));
  mainWindow.on('leave-html-full-screen', () => syncFullscreenAttr(false));

  mainWindow.on('closed', () => {
    if (authWindow && !authWindow.isDestroyed()) {
      authWindow.close();
    }
    mainWindow = null;
  });
}

function initPluginHost() {
  if (pluginHost) return pluginHost;
  pluginHost = new PluginHost({
    userDataDir: app.getPath('userData'),
    openExternalUrl: (url) => {
      if (process.env.YTM_SKIP_SHELL_OPEN === '1') return Promise.resolve();
      return openSafeExternalUrl(url);
    },
    onStateChanged: (payload) => {
      const targetWin = getActiveGuestOrMainWindow();
      if (targetWin && !targetWin.isDestroyed()) {
        targetWin.webContents.send('ytm-plugins:state-changed', payload);
      }
      const activeWc = getActiveGuestWebContents();
      if (activeWc && !activeWc.isDestroyed()) {
        activeWc.send('ytm-plugins:state-changed', payload);
      }
    }
  });
  pluginHost.register(createDreamcodConnectPlugin());
  return pluginHost;
}

ipcMain.on('ytm-playback:update', (event, snapshot) => {
  if (!isPlainObject(snapshot)) return;
  let auth = null;
  try {
    auth = assertYtmOrShellSender(event);
  } catch {
    return;
  }
  if (retunePresenceManager && retuneWindowManager) {
    const ctx = auth?.role === 'guest' ? auth : retuneWindowManager.resolveGuestContext(event.sender.id);
    if (ctx) {
      retunePresenceManager.ingestPlayback(ctx.tabId, ctx.app, snapshot);
      retuneMiniPlayerManager?.updatePlayback(ctx.tabId, ctx.app, snapshot);
      return;
    }
  }
  retuneMiniPlayerManager?.updatePlayback(null, null, snapshot);
  pluginHost?.emitPlayback(snapshot);
});

ipcMain.on('ytm-playback:clear', (event) => {
  let auth = null;
  try {
    auth = assertYtmOrShellSender(event);
  } catch {
    return;
  }
  if (retunePresenceManager && retuneWindowManager) {
    const ctx = auth?.role === 'guest' ? auth : retuneWindowManager.resolveGuestContext(event.sender.id);
    if (ctx) {
      retunePresenceManager.clearTab(ctx.tabId);
      retuneMiniPlayerManager?.clearTab(ctx.tabId);
      return;
    }
  }
  pluginHost?.clearPlayback();
});

ipcMain.handle('ytm-plugins:list', (event) => {
  assertYtmOrShellSender(event);
  try {
    const host = initPluginHost();
    return { ok: true, plugins: host.listPlugins() };
  } catch (err) {
    return { ok: false, error: err?.message || 'Could not list plugins.' };
  }
});

ipcMain.handle('ytm-plugins:get', (event, pluginId) => {
  assertYtmOrShellSender(event);
  const cleanId = assertValidString(pluginId, 80);
  if (!cleanId) return { ok: false, error: 'Invalid plugin id.' };
  try {
    const host = initPluginHost();
    return { ok: true, plugin: host.getPluginState(cleanId) };
  } catch (err) {
    return { ok: false, error: err?.message || 'Could not read plugin state.' };
  }
});

ipcMain.handle('ytm-plugins:install', async (event, pluginId, options) => {
  assertYtmOrShellSender(event);
  const cleanId = assertValidString(pluginId, 80);
  if (!cleanId || (options !== undefined && (!isPlainObject(options) || hasForbiddenObjectKeys(options)))) {
    return { ok: false, error: 'Invalid plugin install payload.' };
  }
  try {
    const host = initPluginHost();
    const plugin = await host.install(cleanId, options || {});
    return { ok: true, plugin };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to install plugin.' };
  }
});

ipcMain.handle('ytm-plugins:enable', async (event, pluginId) => {
  assertYtmOrShellSender(event);
  const cleanId = assertValidString(pluginId, 80);
  if (!cleanId) return { ok: false, error: 'Invalid plugin id.' };
  try {
    const host = initPluginHost();
    const plugin = await host.enable(cleanId);
    return { ok: true, plugin };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to enable plugin.' };
  }
});

ipcMain.handle('ytm-plugins:disable', async (event, pluginId) => {
  assertYtmOrShellSender(event);
  const cleanId = assertValidString(pluginId, 80);
  if (!cleanId) return { ok: false, error: 'Invalid plugin id.' };
  try {
    const host = initPluginHost();
    const plugin = await host.disable(cleanId);
    return { ok: true, plugin };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to disable plugin.' };
  }
});

ipcMain.handle('ytm-plugins:uninstall', async (event, pluginId) => {
  assertYtmOrShellSender(event);
  const cleanId = assertValidString(pluginId, 80);
  if (!cleanId) return { ok: false, error: 'Invalid plugin id.' };
  try {
    const host = initPluginHost();
    const plugin = await host.uninstall(cleanId);
    return { ok: true, plugin };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to uninstall plugin.' };
  }
});

ipcMain.handle('ytm-plugins:configure', async (event, pluginId, patch) => {
  assertYtmOrShellSender(event);
  const cleanId = assertValidString(pluginId, 80);
  if (!cleanId || (patch !== undefined && (!isPlainObject(patch) || hasForbiddenObjectKeys(patch)))) {
    return { ok: false, error: 'Invalid plugin configuration payload.' };
  }
  try {
    const host = initPluginHost();
    const plugin = await host.configure(cleanId, patch || {});
    return { ok: true, plugin };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to update plugin configuration.' };
  }
});

ipcMain.handle('ytm-plugins:action', async (event, pluginId, action, payload) => {
  assertYtmOrShellSender(event);
  const cleanId = assertValidString(pluginId, 80);
  const cleanAction = assertValidString(action, 80);
  if (!cleanId || !cleanAction || (payload !== undefined && (!isPlainObject(payload) || hasForbiddenObjectKeys(payload)))) {
    return { ok: false, error: 'Invalid plugin action payload.' };
  }
  try {
    const host = initPluginHost();
    const res = await host.invokeAction(cleanId, cleanAction, payload || {});
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, error: err?.message || 'Plugin action failed.' };
  }
});

function initSystemTray() {
  if (process.env.YTM_HEADLESS_SILENT === '1' || tray) return;
  try {
    const iconPath = path.join(__dirname, 'icons', 'icon-32.png');
    if (!fs.existsSync(iconPath)) return;
    const icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon);
    tray.setToolTip('Retune — The Web, Retuned.');
    const rebuildMenu = () => {
      const safe = Boolean(retuneWindowManager?.workspaceStore?.getSnapshot()?.prefs?.safeMode);
      const menu = Menu.buildFromTemplate([
        {
          label: 'Show Retune',
          click: () => {
            const win = getActiveGuestOrMainWindow();
            if (win && !win.isDestroyed()) {
              win.show();
              win.focus();
            }
          }
        },
        {
          label: 'Open Launcher (Ctrl+Shift+L)',
          click: () => retuneWindowManager?.sendShellAction('toggle-launcher')
        },
        {
          label: 'Toggle Retune Mini Player',
          click: () => retuneMiniPlayerManager?.toggle()
        },
        {
          label: 'Return to Workspace (Ctrl+Shift+M)',
          click: () => retuneWindowManager?.returnToWorkspace()
        },
        {
          label: safe ? 'Exit Safe Mode (Ctrl+Shift+S)' : 'Enter Safe Mode (Ctrl+Shift+S)',
          click: () => retuneWindowManager?.setSafeMode(!safe)
        },
        {
          label: 'Restore Official Interface (Ctrl+Shift+0)',
          click: () => {
            const ws = retuneWindowManager?.workspaceStore?.getActiveWorkspace();
            const tab = ws?.tabs?.find((t) => t.id === ws.activeTabId);
            if (tab) retuneWindowManager?.restoreOfficialInterface(tab.appId);
          }
        },
        { type: 'separator' },
        { label: 'Quit Retune', click: () => app.quit() }
      ]);
      tray.setContextMenu(menu);
    };
    rebuildMenu();
    tray.on('click', () => {
      const win = getActiveGuestOrMainWindow();
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
    });
  } catch {
    // Tray unavailable in headless environments
  }
}

function bootstrapRetuneDesktop() {
  const userDataDir = app.getPath('userData');
  registerRetuneAssetProtocol(session.defaultSession, userDataDir);
  atomicWriteJson(path.join(userDataDir, 'retune-build-meta.json'), {
    milestone: 'aether',
    pid: process.pid,
    execPath: process.execPath,
    startedAt: new Date().toISOString()
  });
  migrateLegacyYtmConfig(userDataDir, path.join(__dirname, 'config.json'));

  const appRegistry = new AppRegistry(userDataDir);
  const sessionManager = new SessionManager(userDataDir);
  const workspaceStore = new WorkspaceStore(userDataDir);
  const profileManager = new ProfileManager(userDataDir);
  const extensionManager = new RetuneExtensionManager(userDataDir, { repoRoot: __dirname });
  const chromiumExtManager = new ChromiumExtensionManager(userDataDir);
  const packageManager = new PackageDistributionManager(userDataDir, { repoRoot: __dirname });
  const secretStore = retuneSecretStore || new RetuneSecretStore(userDataDir);
  retuneSecretStore = secretStore;
  const resonanceModelManager = new ResonanceModelManager(__dirname, userDataDir);
  const resonanceRuntime = new ResonanceRuntime({ repoRoot: __dirname, modelManager: resonanceModelManager });
  retuneResonanceRuntime = resonanceRuntime;
  const audioMapManager = new AudioMapManager(userDataDir);
  const vocalIdentityManager = new VocalIdentityManager({ repoRoot: __dirname, userDataDir, modelManager: resonanceModelManager });
  const audioRulesEngine = new AudioRulesEngine(userDataDir);
  const resonanceExchange = new ResonanceExchange(userDataDir, { audioMapManager, rulesEngine: audioRulesEngine });
  const resonanceContributionStudio = new ResonanceContributionStudio(userDataDir, { secretStore, audioMapManager, rulesEngine: audioRulesEngine });
  const syllableAlignerManager = new SyllableAlignerManager(userDataDir, resonanceRuntime);
  const lyricsVersionStore = new LyricsVersionStore(userDataDir);
  const autonomousContributionManager = new AutonomousContributionManager(userDataDir);
  const playlistManager = new PlaylistManager(userDataDir);
  const identityManager = new IdentityManager(userDataDir);
  const profilePublisher = new ProfilePublisher(userDataDir, {
    identityManager,
    playlistManager,
    profileManager,
    secretStore
  });
  const profileDiscovery = new ProfileDiscovery(userDataDir, { repoRoot: __dirname });
  const diagnostics = new DiagnosticsCollector();
  const transcriptCacheStore = new TranscriptCacheStore(userDataDir);

  retuneDiscordRouter = new DiscordPresenceRouter(userDataDir, {
    clientId: DISCORD_CLIENT_ID
  });

  retunePresenceManager = new PresenceManager(userDataDir, {
    updateDiscord: (payload) => updateDiscordActivity(payload),
    clearDiscord: () => clearDiscordActivity(),
    emitPluginPlayback: (snap) => pluginHost?.emitPlayback(snap),
    clearPluginPlayback: () => pluginHost?.clearPlayback()
  });

  retuneMiniPlayerManager = new RetuneMiniPlayerManager({
    repoRoot: __dirname,
    getWindowManager: () => retuneWindowManager
  });

  retuneWindowManager = new RetuneWindowManager({
    repoRoot: __dirname,
    appRegistry,
    sessionManager,
    workspaceStore,
    profileManager,
    extensionManager,
    chromiumExtManager,
    presenceManager: retunePresenceManager,
    miniPlayerManager: retuneMiniPlayerManager,
    diagnostics,
    configureSessionHeaders,
    isGoogleSignInEntryUrl,
    isAllowedInAuthWindow,
    openSignInForSession: openNativeSignInWindow,
    injectYtmEngine: injectCyberpunkEngine
  });

  const chromiumExtHost = new ChromiumExtensionHost({
    repoRoot: __dirname,
    chromiumExtManager,
    windowManager: retuneWindowManager
  });
  retuneChromiumExtHost = chromiumExtHost;
  retuneWindowManager.chromiumExtHost = chromiumExtHost;
  chromiumExtHost.registerProtocol(protocol);
  chromiumExtHost.registerIpc(ipcMain);

  registerRetuneIpc({
    ipcMain,
    windowManager: retuneWindowManager,
    miniPlayerManager: retuneMiniPlayerManager,
    appRegistry,
    sessionManager,
    workspaceStore,
    profileManager,
    extensionManager,
    chromiumExtManager,
    chromiumExtHost,
    packageManager,
    presenceManager: retunePresenceManager,
    discordRouter: retuneDiscordRouter,
    playlistManager,
    identityManager,
    profilePublisher,
    profileDiscovery,
    secretStore,
    diagnostics,
    resonanceModelManager,
    resonanceRuntime,
    audioMapManager,
    vocalIdentityManager,
    audioRulesEngine,
    resonanceExchange,
    resonanceContributionStudio,
    syllableAlignerManager,
    lyricsVersionStore,
    transcriptCacheStore,
    autonomousContributionManager
  });

  const isHeadlessSilent = process.env.YTM_HEADLESS_SILENT === '1';
  const shellWin = retuneWindowManager.createShellWindow({ isHeadlessSilent });
  mainWindow = shellWin;
  retuneWindowManager.bootstrapInitialTabs(process.argv);
  chromiumExtHost.syncExtensions(workspaceStore.getSnapshot().prefs.safeMode);
  diagnostics.setStartupTiming(Date.now() - processStartTimeMs);
  initSystemTray();

  // Warm up Resonance neural worker at startup if the active app profile already has it enabled
  try {
    const wsSnap = workspaceStore.getActiveWorkspace();
    const activeTab = wsSnap?.tabs?.find((t) => t.id === wsSnap.activeTabId) || wsSnap?.tabs?.[0];
    const bootApp = (activeTab && appRegistry.getApp(activeTab.appId)) || appRegistry.getApp('youtube-music');
    if (bootApp) {
      const bootProfile = profileManager.getActiveProfileForApp(bootApp);
      const bootResCfg = bootProfile?.portable?.resonanceConfig;
      if (bootResCfg?.enabled) {
        resonanceRuntime.applyConfig(bootResCfg).catch(() => {});
      }
    }
  } catch {}

  const driverPath = canLoadDevTestDriver({ isPackaged: app.isPackaged, env: process.env, repoRoot: __dirname });
  if (driverPath && fs.existsSync(driverPath)) {
    require(driverPath)({
        app,
        windowManager: retuneWindowManager,
        miniPlayerManager: retuneMiniPlayerManager,
        appRegistry,
        sessionManager,
        workspaceStore,
        profileManager,
        extensionManager,
        chromiumExtManager,
        chromiumExtHost,
        packageManager,
        presenceManager: retunePresenceManager,
        discordRouter: retuneDiscordRouter,
        playlistManager,
        identityManager,
        profilePublisher,
        profileDiscovery,
        secretStore,
        diagnostics,
        resonanceModelManager,
        resonanceRuntime,
        audioMapManager,
        vocalIdentityManager,
        audioRulesEngine,
        resonanceExchange,
        resonanceContributionStudio,
        syllableAlignerManager,
        lyricsVersionStore,
        autonomousContributionManager
      });
  }
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) {
    return;
  }
  await ensureCleanAuthSessionMigration();
  autoBootstrapLastfmFromConfigFile();
  initPluginHost();
  bootstrapRetuneDesktop();
  connectDiscordRpc();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      retuneWindowManager?.createShellWindow();
    }
  });
});

app.on('before-quit', (event) => {
  retuneResonanceRuntime?.shutdownSync?.();
  retuneMiniPlayerManager?.destroy();
  retuneChromiumExtHost?.shutdown();
  retuneWindowManager?.shutdown();
  flushStorageFileSync();
  if (rpcReconnectTimer) {
    clearTimeout(rpcReconnectTimer);
    rpcReconnectTimer = null;
  }
  if (rpcReady && rpcClient) {
    try {
      Promise.resolve(rpcClient.clearActivity()).catch(() => {});
      Promise.resolve(rpcClient.destroy()).catch(() => {});
    } catch {
      // Ignore cleanup errors on exit
    }
  }
  if (!isQuittingWithGracefulShutdown && (retuneDiscordRouter || pluginHost)) {
    event.preventDefault();
    isQuittingWithGracefulShutdown = true;
    isQuittingWithPluginShutdown = true;
    const tasks = [];
    if (retuneDiscordRouter?.shutdownGracefully) {
      tasks.push(retuneDiscordRouter.shutdownGracefully(500));
    } else {
      retuneDiscordRouter?.destroy?.();
    }
    if (pluginHost) {
      tasks.push(pluginHost.shutdown(1500));
    }
    Promise.allSettled(tasks).finally(() => {
      app.quit();
    });
  } else {
    retuneDiscordRouter?.destroy?.();
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, () => {
    try { retuneDiscordRouter?.destroy?.(); } catch {}
    try { retuneResonanceRuntime?.shutdownSync?.(); } catch {}
    process.exit(0);
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
