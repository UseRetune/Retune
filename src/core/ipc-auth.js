'use strict';

const path = require('node:path');

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_STORAGE_WRITE_BYTES = 2 * 1024 * 1024;

const DEFAULT_ADAPTER_ORIGINS = Object.freeze({
  'youtube-music': ['https://music.youtube.com'],
  youtube: ['https://www.youtube.com', 'https://m.youtube.com']
});

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertValidString(value, maxLen = 256) {
  if (typeof value !== 'string') return '';
  const clean = value.trim();
  if (!clean || clean.length > maxLen) return '';
  return clean;
}

function hasForbiddenObjectKeys(obj, depth = 0) {
  if (depth > 8 || !obj || typeof obj !== 'object') return false;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    const val = obj[key];
    if (val && typeof val === 'object' && !ArrayBuffer.isView(val)) {
      if (hasForbiddenObjectKeys(val, depth + 1)) return true;
    }
  }
  return false;
}

function isTopFrameEvent(event) {
  const frame = event?.senderFrame;
  if (!frame) return true;
  if (frame.parent !== undefined && frame.parent !== null) return false;
  if (event?.sender?.mainFrame && frame !== event.sender.mainFrame && frame.routingId !== event.sender.mainFrame.routingId) {
    return false;
  }
  return true;
}

function getSenderFrameUrl(event) {
  if (typeof event?.senderFrame?.url === 'string' && event.senderFrame.url) {
    return event.senderFrame.url;
  }
  if (typeof event?.sender?.getURL === 'function') {
    try {
      return String(event.sender.getURL() || '');
    } catch {
      return '';
    }
  }
  return '';
}

function normalizeOrigin(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.origin;
  } catch {
    return '';
  }
}

function isOriginAllowedForApp(frameUrl, app, { allowLocalhostTest = false } = {}) {
  if (!frameUrl || !app) return false;
  let parsed;
  try {
    parsed = new URL(String(frameUrl));
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;

  if (allowLocalhostTest && parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
    return true;
  }

  const allowed = new Set();
  const baseOrigin = normalizeOrigin(app.url);
  if (baseOrigin) allowed.add(baseOrigin);
  if (Array.isArray(app.origins)) {
    for (const o of app.origins) {
      const no = normalizeOrigin(o);
      if (no) allowed.add(no);
    }
  }
  const adapterDefaults = DEFAULT_ADAPTER_ORIGINS[app.adapterId] || DEFAULT_ADAPTER_ORIGINS[app.id] || [];
  for (const o of adapterDefaults) allowed.add(o);

  if (!allowed.has(parsed.origin)) return false;
  if (parsed.protocol === 'http:') {
    // Allow HTTP only if the app explicitly configured an HTTP origin
    const explicitHttp = (app.url && String(app.url).startsWith(`${parsed.origin}`)) ||
      (Array.isArray(app.origins) && app.origins.some((o) => String(o).startsWith('http://') && normalizeOrigin(o) === parsed.origin));
    return Boolean(explicitHttp);
  }
  return true;
}

function authorizeShellEvent(event, windowManager) {
  const shellWc = windowManager?.shellWindow?.webContents;
  if (!shellWc || shellWc.isDestroyed?.() || !event?.sender) return false;
  if (event.sender.id !== shellWc.id) return false;
  if (!isTopFrameEvent(event)) return false;
  const frameUrl = getSenderFrameUrl(event);
  if (frameUrl) {
    try {
      const u = new URL(frameUrl);
      if (u.protocol !== 'file:') return false;
      const normPath = decodeURIComponent(u.pathname).replace(/\\/g, '/').toLowerCase();
      if (!normPath.endsWith('/src/desktop/shell/index.html')) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function authorizeMiniPlayerEvent(event, windowManager) {
  const miniWc = windowManager?.miniPlayerManager?.win?.webContents;
  if (!miniWc || miniWc.isDestroyed?.() || !event?.sender) return false;
  if (event.sender.id !== miniWc.id) return false;
  if (!isTopFrameEvent(event)) return false;
  const frameUrl = getSenderFrameUrl(event);
  if (frameUrl) {
    try {
      const u = new URL(frameUrl);
      if (u.protocol !== 'file:') return false;
    } catch {
      return false;
    }
  }
  return true;
}

function authorizeGuestEvent(event, windowManager, opts = {}) {
  if (!event?.sender || !windowManager) return null;
  if (!opts.allowSubframe && !isTopFrameEvent(event)) return null;

  const ctx = windowManager.resolveGuestContext(event.sender.id);
  if (!ctx || !ctx.app) return null;

  if (opts.requireAdapter && ctx.appId !== opts.requireAdapter && ctx.app.adapterId !== opts.requireAdapter) {
    return null;
  }

  // Enforce session partition ownership when both are present
  if (event.sender.session && windowManager.sessionManager && typeof windowManager.sessionManager.getPartitionForSession === 'function') {
    const expectedPartition = windowManager.sessionManager.getPartitionForSession(ctx.sessionId);
    const actualPartition = event.sender.session.partition || null;
    if (expectedPartition && actualPartition && expectedPartition !== actualPartition) {
      return null;
    }
  }

  const frameUrl = getSenderFrameUrl(event);
  let isPackaged = false;
  try {
    const electron = require('electron');
    isPackaged = Boolean(electron?.app?.isPackaged);
  } catch {}
  const allowLocalhostTest = !isPackaged && Boolean(
    opts.allowLocalhostTest ??
    (process.env.RETUNE_ALLOW_DEV_TEST_DRIVER === '1' && process.env.RETUNE_TEST_PROBE === '1')
  );
  const hasUrlSurface = Boolean(event.senderFrame || typeof event.sender.getURL === 'function');
  if ((hasUrlSurface && !frameUrl) || (frameUrl && !isOriginAllowedForApp(frameUrl, ctx.app, { allowLocalhostTest }))) {
    return null;
  }

  if (opts.requirePermission && ctx.app.permissions && ctx.app.permissions[opts.requirePermission] === false) {
    return null;
  }

  return {
    ...ctx,
    frameUrl,
    origin: normalizeOrigin(frameUrl)
  };
}

function sanitizeStorageWriteItems(items) {
  if (!isPlainObject(items)) return null;
  if (hasForbiddenObjectKeys(items)) return null;
  const clean = {};
  for (const [k, v] of Object.entries(items)) {
    if (FORBIDDEN_KEYS.has(k)) return null;
    if (k === '__lastfmConfig') return null; // Guest storage may never overwrite Last.fm credentials/config
    clean[k] = v;
  }
  const size = Buffer.byteLength(JSON.stringify(clean), 'utf8');
  if (size > MAX_STORAGE_WRITE_BYTES) return null;
  return clean;
}

function canLoadDevTestDriver({ isPackaged, env = process.env, repoRoot }) {
  if (isPackaged === true) return null;
  if (env.RETUNE_TEST_PROBE !== '1' || env.RETUNE_ALLOW_DEV_TEST_DRIVER !== '1') return null;
  const rawDriver = typeof env.RETUNE_TEST_DRIVER === 'string' ? env.RETUNE_TEST_DRIVER.trim() : '';
  if (!rawDriver || !repoRoot) return null;
  const scriptsRoot = path.resolve(repoRoot, 'scripts');
  const resolved = path.resolve(repoRoot, rawDriver);
  const normRoot = (scriptsRoot + path.sep).toLowerCase();
  if (!resolved.toLowerCase().startsWith(normRoot)) return null;
  return resolved;
}

module.exports = {
  isPlainObject,
  assertValidString,
  hasForbiddenObjectKeys,
  isTopFrameEvent,
  getSenderFrameUrl,
  isOriginAllowedForApp,
  authorizeShellEvent,
  authorizeMiniPlayerEvent,
  authorizeGuestEvent,
  sanitizeStorageWriteItems,
  canLoadDevTestDriver
};
