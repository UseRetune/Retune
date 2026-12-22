'use strict';

const fs = require('fs');
const path = require('path');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const SAFE_LAUNCH_ARG_ALLOWLIST = new Set([
  '--mute-audio',
  '--force-dark-mode',
  '--start-maximized'
]);

const BUILTIN_APPS = [
  {
    id: 'youtube-music',
    name: 'YouTube Music',
    url: 'https://music.youtube.com/',
    origins: ['https://music.youtube.com'],
    adapterId: 'youtube-music',
    supportTier: 'official',
    category: 'media',
    sessionId: 'default',
    profileId: 'youtube-music-default',
    iconText: 'YM',
    accentColor: '#00E5FF',
    favorite: true,
    builtin: true,
    description: 'Official YouTube Music client with Retune Canvas, Studio, Audio DSP, LRCLIB synced lyrics, Discord RPC & Dreamcod Connect.',
    permissions: { media: true, notifications: true, fullscreen: true }
  },
  {
    id: 'youtube',
    name: 'YouTube',
    url: 'https://www.youtube.com/',
    origins: ['https://www.youtube.com', 'https://youtube.com'],
    adapterId: 'youtube',
    supportTier: 'official',
    category: 'media',
    sessionId: 'default',
    profileId: 'youtube-default',
    iconText: 'YT',
    accentColor: '#E5484D',
    favorite: true,
    builtin: true,
    description: 'Official YouTube web experience with Signature Video, Cinema, Focus, Studio & Gallery layouts, dialogue DSP, opt-in Resonance Live, captions & local transcription.',
    permissions: { media: true, notifications: true, fullscreen: true }
  },
  {
    id: 'spotify-web',
    name: 'Spotify Web',
    url: 'https://open.spotify.com/',
    origins: ['https://open.spotify.com'],
    adapterId: 'spotify-web',
    supportTier: 'experimental',
    category: 'media',
    sessionId: 'session-spotify',
    profileId: 'spotify-web-default',
    iconText: 'SP',
    accentColor: '#2AB3A3',
    favorite: false,
    builtin: true,
    description: 'Official Spotify Web Player (experimental: DRM/EME playback restricts Web Audio DSP; layout & metadata presence supported).',
    permissions: { media: true, notifications: false, fullscreen: true }
  },
  {
    id: 'apple-music',
    name: 'Apple Music',
    url: 'https://music.apple.com/',
    origins: ['https://music.apple.com'],
    adapterId: 'apple-music',
    supportTier: 'experimental',
    category: 'media',
    sessionId: 'session-apple-music',
    profileId: 'apple-music-default',
    iconText: 'AM',
    accentColor: '#E5484D',
    favorite: false,
    builtin: true,
    description: 'Official Apple Music Web client (experimental: protected playback restricts audio sample processing).',
    permissions: { media: true, notifications: false, fullscreen: true }
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    url: 'https://soundcloud.com/',
    origins: ['https://soundcloud.com'],
    adapterId: 'soundcloud',
    supportTier: 'community',
    category: 'media',
    sessionId: 'session-soundcloud',
    profileId: 'soundcloud-default',
    iconText: 'SC',
    accentColor: '#00E5FF',
    favorite: false,
    builtin: true,
    description: 'Official SoundCloud web player with stream layout refinement, shortcuts, and Retune Audio.',
    permissions: { media: true, notifications: false, fullscreen: false }
  },
  {
    id: 'twitch',
    name: 'Twitch',
    url: 'https://www.twitch.tv/',
    origins: ['https://www.twitch.tv', 'https://twitch.tv'],
    adapterId: 'twitch',
    supportTier: 'community',
    category: 'media',
    sessionId: 'session-twitch',
    profileId: 'twitch-default',
    iconText: 'TW',
    accentColor: '#9146FF',
    favorite: false,
    builtin: true,
    description: 'Official Twitch live-stream client (community adapter: Cinema/Focus stream layouts, Web Audio EQ, Mini Player, native PiP & Watching RPC).',
    permissions: { media: true, notifications: false, fullscreen: true }
  },
  {
    id: 'x',
    name: 'X',
    url: 'https://x.com/',
    origins: ['https://x.com', 'https://twitter.com'],
    adapterId: 'x-social',
    supportTier: 'official',
    category: 'social',
    sessionId: 'session-x',
    profileId: 'x-default',
    iconText: 'X',
    accentColor: '#262A32',
    favorite: false,
    builtin: true,
    description: 'Official X web app with Focused Feed, Wide Desktop layout, sidebar visibility control, and privacy-locked presence.',
    permissions: { media: true, notifications: true, fullscreen: true }
  },
  {
    id: 'instagram',
    name: 'Instagram',
    url: 'https://www.instagram.com/',
    origins: ['https://www.instagram.com'],
    adapterId: 'instagram-social',
    supportTier: 'official',
    category: 'social',
    sessionId: 'session-instagram',
    profileId: 'instagram-default',
    iconText: 'IG',
    accentColor: '#00E5FF',
    favorite: false,
    builtin: true,
    description: 'Official Instagram web client with Desktop Editorial layout, calm reading rail, and isolated session.',
    permissions: { media: true, notifications: true, fullscreen: true }
  }
];

function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function validateAppUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return { ok: false, error: 'URL must be a string.' };
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, error: 'Invalid or empty URL.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Malformed URL.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded URL credentials are forbidden.' };
  }
  if (parsed.protocol === 'https:') {
    return { ok: true, url: parsed.href, origin: parsed.origin };
  }
  if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
    return { ok: true, url: parsed.href, origin: parsed.origin };
  }
  return {
    ok: false,
    error: 'Only HTTPS origins (or local loopback HTTP for testing/dev) are allowed.'
  };
}

function sanitizeLaunchArgs(args) {
  if (!Array.isArray(args)) return [];
  const clean = [];
  for (const arg of args) {
    const str = String(arg || '').trim();
    if (SAFE_LAUNCH_ARG_ALLOWLIST.has(str) && !clean.includes(str)) {
      clean.push(str);
    }
  }
  return clean;
}

function slugifyId(name) {
  const base = String(name || 'app')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return base || 'custom-app';
}

function inferAdapterForUrl(urlStr) {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    if (host === 'music.youtube.com') return 'youtube-music';
    if (host === 'www.youtube.com' || host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') return 'youtube';
    if (host === 'open.spotify.com') return 'spotify-web';
    if (host === 'music.apple.com') return 'apple-music';
    if (host === 'soundcloud.com' || host.endsWith('.soundcloud.com')) return 'soundcloud';
    if (host === 'www.twitch.tv' || host === 'twitch.tv' || host === 'm.twitch.tv') return 'twitch';
    if (host === 'x.com' || host === 'twitter.com') return 'x-social';
    if (host === 'www.instagram.com' || host === 'instagram.com') return 'instagram-social';
  } catch {
    // fallback
  }
  return 'generic-web';
}

class AppRegistry {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.filePath = path.join(userDataDir, 'retune-apps.json');
    this.apps = this._load();
  }

  _load() {
    const saved = safeReadJson(this.filePath);
    if (saved && Array.isArray(saved.apps) && saved.apps.length > 0) {
      const byId = new Map(saved.apps.map((a) => [a.id, a]));
      for (const builtin of BUILTIN_APPS) {
        if (!byId.has(builtin.id)) {
          byId.set(builtin.id, { ...builtin });
        }
      }
      return Array.from(byId.values());
    }
    const initial = BUILTIN_APPS.map((a) => ({
      ...a,
      lastUsedAt: a.id === 'youtube-music' ? Date.now() : 0,
      customCss: '',
      launchArgs: [],
      navigationPolicy: 'same-origin'
    }));
    this._save(initial);
    return initial;
  }

  _save(apps = this.apps) {
    atomicWriteJson(this.filePath, { schema: 'retune.apps.v1', apps });
  }

  listApps(filter = {}) {
    let list = this.apps.slice();
    list.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
    if (filter.category && filter.category !== 'all') {
      if (filter.category === 'favorites') {
        list = list.filter((a) => Boolean(a.favorite));
      } else if (filter.category === 'recent') {
        list = list.filter((a) => Number(a.lastUsedAt) > 0);
        list.sort((a, b) => Number(b.lastUsedAt || 0) - Number(a.lastUsedAt || 0));
      } else if (filter.category === 'custom') {
        list = list.filter((a) => !a.builtin);
      } else {
        list = list.filter((a) => a.category === filter.category);
      }
    }
    if (filter.query) {
      const q = String(filter.query).toLowerCase().trim();
      list = list.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.url.toLowerCase().includes(q) ||
          String(a.description || '').toLowerCase().includes(q)
      );
    }
    return list.map((a) => ({ ...a }));
  }

  getApp(appId) {
    const found = this.apps.find((a) => a.id === appId);
    return found ? { ...found } : null;
  }

  createApp(input = {}) {
    const urlCheck = validateAppUrl(input.url);
    if (!urlCheck.ok) {
      throw new Error(urlCheck.error);
    }
    const name = String(input.name || '').trim() || new URL(urlCheck.url).hostname;
    let id = input.id ? slugifyId(input.id) : slugifyId(name);
    let suffix = 2;
    while (this.apps.some((a) => a.id === id)) {
      id = `${slugifyId(name)}-${suffix++}`;
    }

    const origins = Array.isArray(input.origins) && input.origins.length > 0
      ? input.origins.filter((o) => validateAppUrl(o).ok).map((o) => new URL(o).origin)
      : [urlCheck.origin];
    if (!origins.includes(urlCheck.origin)) {
      origins.unshift(urlCheck.origin);
    }

    const inferredAdapter = input.adapterId || inferAdapterForUrl(urlCheck.url);
    const supportTier = input.supportTier || (inferredAdapter === 'generic-web' ? 'generic' : 'community');
    const sessionId = input.sessionId
      ? String(input.sessionId).trim()
      : `session-${id}`;

    const created = {
      id,
      name: name.slice(0, 64),
      url: urlCheck.url,
      origins,
      adapterId: inferredAdapter,
      supportTier,
      category: ['media', 'social', 'web', 'productivity', 'custom'].includes(input.category) ? input.category : 'web',
      sessionId,
      profileId: input.profileId || `${id}-default`,
      presentationMode: ['inherit', 'workspace', 'standalone', 'immersive', 'auto-hide'].includes(input.presentationMode)
        ? input.presentationMode
        : 'inherit',
      sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : this.apps.length,
      iconText: (String(input.iconText || '').trim() || name.slice(0, 2).toUpperCase()).slice(0, 3),
      iconUrl: input.iconUrl && validateAppUrl(input.iconUrl).ok ? input.iconUrl.trim() : '',
      accentColor: /^#[0-9a-fA-F]{6}$/.test(String(input.accentColor || '')) ? input.accentColor : '#00E5FF',
      favorite: Boolean(input.favorite),
      builtin: false,
      description: String(input.description || 'User-defined web application').slice(0, 240),
      navigationPolicy: input.navigationPolicy === 'trusted-origins' ? 'trusted-origins' : 'same-origin',
      customCss: typeof input.customCss === 'string' ? input.customCss.slice(0, 65536) : '',
      launchArgs: sanitizeLaunchArgs(input.launchArgs),
      permissions: {
        media: Boolean(input.permissions?.media ?? true),
        notifications: Boolean(input.permissions?.notifications ?? false),
        fullscreen: Boolean(input.permissions?.fullscreen ?? true)
      },
      createdAt: Date.now(),
      lastUsedAt: 0
    };

    this.apps.push(created);
    this._save();
    return { ...created };
  }

  updateApp(appId, patch = {}) {
    const idx = this.apps.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error(`Unknown application: ${appId}`);
    const current = this.apps[idx];
    const next = { ...current };

    if (patch.name !== undefined) {
      const cleanName = String(patch.name).trim();
      if (cleanName) next.name = cleanName.slice(0, 64);
    }
    if (patch.url !== undefined) {
      const urlCheck = validateAppUrl(patch.url);
      if (!urlCheck.ok) throw new Error(urlCheck.error);
      next.url = urlCheck.url;
      if (!next.origins.includes(urlCheck.origin)) {
        next.origins = [urlCheck.origin, ...next.origins];
      }
    }
    if (Array.isArray(patch.origins)) {
      const validOrigins = patch.origins
        .map((o) => validateAppUrl(o))
        .filter((r) => r.ok)
        .map((r) => r.origin);
      if (validOrigins.length > 0) next.origins = Array.from(new Set(validOrigins));
    }
    if (patch.sessionId !== undefined && String(patch.sessionId).trim()) {
      next.sessionId = String(patch.sessionId).trim();
    }
    if (patch.profileId !== undefined && String(patch.profileId).trim()) {
      next.profileId = String(patch.profileId).trim();
    }
    if (patch.favorite !== undefined) next.favorite = Boolean(patch.favorite);
    if (patch.category && ['media', 'social', 'web', 'productivity', 'custom'].includes(patch.category)) {
      next.category = patch.category;
    }
    if (patch.presentationMode && ['inherit', 'workspace', 'standalone', 'immersive', 'auto-hide'].includes(patch.presentationMode)) {
      next.presentationMode = patch.presentationMode;
    }
    if (typeof patch.sortOrder === 'number' && Number.isFinite(patch.sortOrder)) {
      next.sortOrder = patch.sortOrder;
    }
    if (patch.navigationPolicy && ['same-origin', 'trusted-origins'].includes(patch.navigationPolicy)) {
      next.navigationPolicy = patch.navigationPolicy;
    }
    if (typeof patch.customCss === 'string') {
      next.customCss = patch.customCss.slice(0, 65536);
    }
    if (Array.isArray(patch.launchArgs)) {
      next.launchArgs = sanitizeLaunchArgs(patch.launchArgs);
    }
    if (patch.permissions && typeof patch.permissions === 'object') {
      next.permissions = {
        media: Boolean(patch.permissions.media),
        notifications: Boolean(patch.permissions.notifications),
        fullscreen: Boolean(patch.permissions.fullscreen)
      };
    }
    if (patch.iconUrl !== undefined) {
      next.iconUrl = patch.iconUrl && validateAppUrl(patch.iconUrl).ok ? patch.iconUrl.trim() : '';
    }
    if (patch.description !== undefined) {
      next.description = String(patch.description || '').slice(0, 240);
    }

    this.apps[idx] = next;
    this._save();
    return { ...next };
  }

  deleteApp(appId) {
    const idx = this.apps.findIndex((a) => a.id === appId);
    if (idx === -1) throw new Error(`Unknown application: ${appId}`);
    if (this.apps[idx].builtin) {
      throw new Error(`Built-in application "${this.apps[idx].name}" cannot be deleted.`);
    }
    const [removed] = this.apps.splice(idx, 1);
    this._save();
    return removed;
  }

  toggleFavorite(appId) {
    const app = this.getApp(appId);
    if (!app) throw new Error(`Unknown application: ${appId}`);
    return this.updateApp(appId, { favorite: !app.favorite });
  }

  markUsed(appId) {
    const idx = this.apps.findIndex((a) => a.id === appId);
    if (idx === -1) return null;
    this.apps[idx] = { ...this.apps[idx], lastUsedAt: Date.now() };
    this._save();
    return { ...this.apps[idx] };
  }

  reorderApps(orderedIds = []) {
    if (!Array.isArray(orderedIds)) return this.listApps();
    const orderMap = new Map(orderedIds.map((id, i) => [id, i]));
    this.apps.forEach((app, idx) => {
      app.sortOrder = orderMap.has(app.id) ? orderMap.get(app.id) : orderedIds.length + idx;
    });
    this._save();
    return this.listApps();
  }

  createInstance(sourceAppId, options = {}) {
    const src = this.getApp(sourceAppId);
    if (!src) throw new Error(`Unknown application: ${sourceAppId}`);
    const instanceName = String(options.name || `${src.name} (Instance)`).trim();
    const isolated = options.isolatedSession !== false;
    return this.createApp({
      name: instanceName,
      url: src.url,
      origins: src.origins,
      adapterId: src.adapterId,
      supportTier: src.supportTier,
      category: src.category,
      sessionId: isolated ? undefined : src.sessionId,
      iconText: src.iconText,
      iconUrl: src.iconUrl,
      accentColor: src.accentColor,
      description: options.description || `Independent instance of ${src.name}`,
      navigationPolicy: src.navigationPolicy,
      presentationMode: options.presentationMode || src.presentationMode || 'inherit'
    });
  }
}

/**
 * Passively discovers public HTML <title> and icon href from an HTTPS URL.
 * Never executes remote JavaScript or trusts remote Retune configuration.
 */
async function discoverSiteMetadata(rawUrl, fetchImpl = globalThis.fetch) {
  const check = validateAppUrl(rawUrl);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: 'Fetch unavailable.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetchImpl(check.url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { Accept: 'text/html,application/xhtml+xml' }
    });
    const finalUrl = res.url || check.url;
    const finalCheck = validateAppUrl(finalUrl);
    if (!finalCheck.ok) {
      return { ok: false, error: 'Redirect landed on disallowed URL.' };
    }
    const text = (await res.text()).slice(0, 65536);
    const titleMatch = text.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
    const iconMatch = text.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]+href=["']([^"']+)["']/i)
      || text.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["'][^"']*icon[^"']*["']/i);
    let iconUrl = '';
    if (iconMatch?.[1]) {
      try {
        const resolvedIcon = new URL(iconMatch[1], finalCheck.url).href;
        if (validateAppUrl(resolvedIcon).ok) iconUrl = resolvedIcon;
      } catch {
        iconUrl = '';
      }
    }
    const title = titleMatch?.[1] ? titleMatch[1].replace(/\s+/g, ' ').trim() : new URL(finalCheck.url).hostname;
    return {
      ok: true,
      url: finalCheck.url,
      origin: finalCheck.origin,
      title,
      iconUrl,
      suggestedAdapterId: inferAdapterForUrl(finalCheck.url)
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Metadata lookup failed.' };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  BUILTIN_APPS,
  SAFE_LAUNCH_ARG_ALLOWLIST,
  AppRegistry,
  validateAppUrl,
  sanitizeLaunchArgs,
  inferAdapterForUrl,
  discoverSiteMetadata
};
