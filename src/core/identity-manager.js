'use strict';

const path = require('path');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const { detectForbiddenKeys } = require('./profile-manager');

const PUBLIC_PROFILE_SCHEMA = 'retune.public-profile.v1';
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;

function isSafeHttpsUrl(val) {
  if (!val) return true;
  const s = String(val).trim();
  if (s.length > 512) return false;
  if (/[\x00-\x1f]/.test(s)) return false;
  if (/^(javascript|vbscript|file|data):/i.test(s)) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

function validatePublicProfileManifest(rawInput) {
  const errors = [];
  const rawStr = typeof rawInput === 'string' ? rawInput : JSON.stringify(rawInput || {});
  if (Buffer.byteLength(rawStr, 'utf8') > MAX_MANIFEST_BYTES) {
    return { ok: false, errors: ['Public profile manifest exceeds 2 MiB maximum limit.'], profile: null };
  }

  let parsed = rawInput;
  if (typeof rawInput === 'string') {
    try {
      parsed = JSON.parse(rawInput);
    } catch {
      return { ok: false, errors: ['Malformed JSON profile manifest.'], profile: null };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, errors: ['Profile manifest root must be an object.'], profile: null };
  }

  const forbidden = detectForbiddenKeys(parsed);
  if (forbidden.length > 0) {
    return { ok: false, errors: [`Forbidden credential keys detected: ${forbidden.join(', ')}`], profile: null };
  }

  const rawTextJson = JSON.stringify(parsed);
  if (/\.\.[\\/]/.test(rawTextJson)) {
    errors.push('Path traversal sequence detected inside manifest.');
  }
  if (/<\/?(script|iframe|object|embed)\b|<[a-z][^>]*\bon[a-z]+\s*=|\b(javascript|vbscript):/i.test(rawTextJson)) {
    errors.push('Executable HTML or script payload detected inside manifest.');
  }
  if (parsed.avatarUrl && !isSafeHttpsUrl(parsed.avatarUrl)) {
    errors.push('avatarUrl must be an HTTPS URL.');
  }
  if (parsed.bannerUrl && !isSafeHttpsUrl(parsed.bannerUrl)) {
    errors.push('bannerUrl must be an HTTPS URL.');
  }

  const links = Array.isArray(parsed.links) ? parsed.links.slice(0, 12) : [];
  const cleanLinks = [];
  for (const link of links) {
    const label = String(link?.label || '').trim().slice(0, 48);
    const url = String(link?.url || '').trim();
    if (!url || !isSafeHttpsUrl(url)) {
      errors.push(`Invalid link URL: ${url || '(empty)'}`);
      continue;
    }
    cleanLinks.push({ label: label || url, url });
  }

  if (errors.length > 0) {
    return { ok: false, errors, profile: null };
  }

  const normalized = {
    schema: PUBLIC_PROFILE_SCHEMA,
    identityNote: 'Decentralized self-hosted identity. Handles are non-unique display labels unless anchored to a verified Git repository.',
    handle: String(parsed.handle || 'listener').trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 40) || 'listener',
    displayName: String(parsed.displayName || 'Retune Listener').trim().slice(0, 80) || 'Retune Listener',
    avatarUrl: parsed.avatarUrl ? String(parsed.avatarUrl).trim() : '',
    bannerUrl: parsed.bannerUrl ? String(parsed.bannerUrl).trim() : '',
    bio: String(parsed.bio || '').trim().slice(0, 400),
    accentColor: /^#[0-9a-fA-F]{6}$/.test(String(parsed.accentColor || '')) ? String(parsed.accentColor) : '#00E5FF',
    links: cleanLinks,
    provenance: {
      provider: String(parsed.provenance?.provider || 'local'),
      repoRef: String(parsed.provenance?.repoRef || ''),
      verifiedOwner: String(parsed.provenance?.verifiedOwner || ''),
      publishedAt: parsed.provenance?.publishedAt || null
    },
    favorites: {
      artists: Array.isArray(parsed.favorites?.artists) ? parsed.favorites.artists.map((x) => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 24) : [],
      albums: Array.isArray(parsed.favorites?.albums) ? parsed.favorites.albums.map((x) => String(x).trim().slice(0, 100)).filter(Boolean).slice(0, 24) : [],
      tracks: Array.isArray(parsed.favorites?.tracks) ? parsed.favorites.tracks.map((x) => String(x).trim().slice(0, 120)).filter(Boolean).slice(0, 32) : []
    },
    listeningHighlights: Array.isArray(parsed.listeningHighlights)
      ? parsed.listeningHighlights.slice(0, 12).map((h) => ({
          title: String(h?.title || '').trim().slice(0, 120),
          artist: String(h?.artist || '').trim().slice(0, 80),
          note: String(h?.note || '').trim().slice(0, 140)
        })).filter((h) => h.title)
      : [],
    playlists: Array.isArray(parsed.playlists) ? parsed.playlists.slice(0, 30) : [],
    collections: Array.isArray(parsed.collections) ? parsed.collections.slice(0, 20) : [],
    customizations: {
      layouts: Array.isArray(parsed.customizations?.layouts) ? parsed.customizations.layouts.slice(0, 12) : [],
      themes: Array.isArray(parsed.customizations?.themes) ? parsed.customizations.themes.slice(0, 12) : [],
      miniPlayerPresets: Array.isArray(parsed.customizations?.miniPlayerPresets) ? parsed.customizations.miniPlayerPresets.slice(0, 12) : [],
      visualizerPresets: Array.isArray(parsed.customizations?.visualizerPresets) ? parsed.customizations.visualizerPresets.slice(0, 12) : [],
      audioPresets: Array.isArray(parsed.customizations?.audioPresets) ? parsed.customizations.audioPresets.slice(0, 12) : [],
      packageRefs: Array.isArray(parsed.customizations?.packageRefs) ? parsed.customizations.packageRefs.slice(0, 12) : []
    },
    updatedAt: parsed.updatedAt || new Date().toISOString()
  };

  return { ok: true, errors: [], profile: normalized };
}

class IdentityManager {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.filePath = path.join(userDataDir, 'retune-identity.json');
    this.identity = this._load();
  }

  _load() {
    const saved = safeReadJson(this.filePath);
    if (saved) {
      const res = validatePublicProfileManifest(saved);
      if (res.ok) return res.profile;
    }
    const initial = validatePublicProfileManifest({
      displayName: 'Retune Listener',
      handle: 'retune-listener',
      bio: 'The Web, Retuned.',
      accentColor: '#00E5FF',
      favorites: { artists: [], albums: [], tracks: [] },
      playlists: [],
      collections: ['Favorites'],
      listeningHighlights: []
    }).profile;
    this._save(initial);
    return initial;
  }

  _save(next = this.identity) {
    atomicWriteJson(this.filePath, next);
  }

  getIdentity() {
    return JSON.parse(JSON.stringify(this.identity));
  }

  updateIdentity(patch = {}) {
    const candidate = {
      ...this.identity,
      ...patch,
      favorites: {
        ...this.identity.favorites,
        ...(patch.favorites && typeof patch.favorites === 'object' ? patch.favorites : {})
      },
      customizations: {
        ...this.identity.customizations,
        ...(patch.customizations && typeof patch.customizations === 'object' ? patch.customizations : {})
      },
      updatedAt: new Date().toISOString()
    };
    const res = validatePublicProfileManifest(candidate);
    if (!res.ok) {
      throw new Error(res.errors.join(' '));
    }
    this.identity = res.profile;
    this._save(this.identity);
    return this.getIdentity();
  }
}

module.exports = {
  PUBLIC_PROFILE_SCHEMA,
  MAX_MANIFEST_BYTES,
  validatePublicProfileManifest,
  IdentityManager
};
