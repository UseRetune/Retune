'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const { validatePublicProfileManifest } = require('./identity-manager');

function resolveProfileManifestUrl(sourceRef) {
  const s = String(sourceRef || '').trim();
  if (!s) throw new Error('Profile reference is required.');
  if (s.startsWith('github:')) {
    const repo = s.slice(7).trim().replace(/^\/+/, '').replace(/\.git$/, '');
    if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repo)) {
      throw new Error('Invalid github:owner/repo reference.');
    }
    return { kind: 'remote', repo, url: `https://raw.githubusercontent.com/${repo}/main/retune-profile.json` };
  }
  if (/^https:\/\/github\.com\/[^/]+\/[^/]+/i.test(s)) {
    const u = new URL(s);
    const parts = u.pathname.split('/').filter(Boolean);
    const repo = `${parts[0]}/${parts[1].replace(/\.git$/, '')}`;
    return { kind: 'remote', repo, url: `https://raw.githubusercontent.com/${repo}/main/retune-profile.json` };
  }
  if (/^https:\/\//i.test(s) || /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(s)) {
    return { kind: 'remote', repo: '', url: s };
  }
  if (fs.existsSync(s)) {
    return { kind: 'local', repo: '', url: s };
  }
  throw new Error('Provide a github:owner/repo reference, HTTPS profile URL, or existing local .retune-profile.json path.');
}

class ProfileDiscovery {
  constructor(userDataDir, options = {}) {
    this.userDataDir = userDataDir;
    this.repoRoot = options.repoRoot || path.resolve(__dirname, '../..');
    this.statePath = path.join(userDataDir, 'retune-profile-bookmarks.json');
    this.cacheDir = path.join(userDataDir, 'retune-profile-cache');
    this.bundledIndexPath = path.join(this.repoRoot, 'packages', 'community-profiles-index.json');
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.state = this._load();
  }

  _load() {
    const saved = safeReadJson(this.statePath);
    if (saved && typeof saved === 'object') {
      return {
        bookmarks: Array.isArray(saved.bookmarks) ? saved.bookmarks : [],
        indexes: Array.isArray(saved.indexes) && saved.indexes.length > 0
          ? saved.indexes
          : [{ id: 'bundled-profiles', name: 'Local Reference Directory', location: this.bundledIndexPath }]
      };
    }
    const init = {
      bookmarks: [],
      indexes: [{ id: 'bundled-profiles', name: 'Local Reference Directory', location: this.bundledIndexPath }]
    };
    this._save(init);
    return init;
  }

  _save(next = this.state) {
    atomicWriteJson(this.statePath, next);
  }

  _cacheKey(ref) {
    return crypto.createHash('sha256').update(String(ref)).digest('hex').slice(0, 20);
  }

  _writeCache(sourceRef, profile) {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const file = path.join(this.cacheDir, `${this._cacheKey(sourceRef)}.json`);
    atomicWriteJson(file, {
      sourceRef,
      cachedAt: new Date().toISOString(),
      profile
    });
  }

  readCachedProfile(sourceRef) {
    const file = path.join(this.cacheDir, `${this._cacheKey(sourceRef)}.json`);
    return safeReadJson(file);
  }

  async openProfile(sourceRef) {
    const resolved = resolveProfileManifestUrl(sourceRef);
    let raw;
    try {
      if (resolved.kind === 'local') {
        raw = fs.readFileSync(resolved.url, 'utf8');
      } else {
        if (typeof this.fetchImpl !== 'function') throw new Error('Fetch unavailable.');
        const res = await this.fetchImpl(resolved.url, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status} fetching public profile.`);
        raw = await res.text();
      }
    } catch (err) {
      const cached = this.readCachedProfile(sourceRef);
      if (cached?.profile) {
        return {
          ok: true,
          fromCache: true,
          cachedAt: cached.cachedAt,
          sourceRef,
          repo: resolved.repo,
          profile: cached.profile,
          warning: err?.message || 'Offline — loaded cached copy.'
        };
      }
      throw err;
    }

    const validation = validatePublicProfileManifest(raw);
    if (!validation.ok) {
      throw new Error(`Untrusted profile manifest rejected: ${validation.errors.join(' ')}`);
    }

    const profile = validation.profile;
    if (resolved.repo && !profile.provenance?.repoRef) {
      profile.provenance = {
        ...profile.provenance,
        provider: 'github',
        repoRef: resolved.repo,
        verifiedOwner: resolved.repo.split('/')[0]
      };
    }

    this._writeCache(sourceRef, profile);
    return {
      ok: true,
      fromCache: false,
      sourceRef,
      repo: resolved.repo,
      profile
    };
  }

  bookmarkProfile(sourceRef, profileSummary = {}) {
    const existingIdx = this.state.bookmarks.findIndex((b) => b.sourceRef === sourceRef);
    const entry = {
      sourceRef,
      handle: String(profileSummary.handle || 'listener'),
      displayName: String(profileSummary.displayName || sourceRef),
      accentColor: String(profileSummary.accentColor || '#00E5FF'),
      repoRef: String(profileSummary.repoRef || ''),
      bookmarkedAt: new Date().toISOString()
    };
    if (existingIdx >= 0) this.state.bookmarks[existingIdx] = entry;
    else this.state.bookmarks.unshift(entry);
    this._save();
    return this.listBookmarks();
  }

  removeBookmark(sourceRef) {
    this.state.bookmarks = this.state.bookmarks.filter((b) => b.sourceRef !== sourceRef);
    this._save();
    return this.listBookmarks();
  }

  listBookmarks() {
    return this.state.bookmarks.map((b) => ({ ...b }));
  }

  listDirectoryEntries() {
    const idxLoc = this.state.indexes?.[0]?.location;
    if (!idxLoc || !fs.existsSync(idxLoc)) return [];
    const data = safeReadJson(idxLoc);
    return Array.isArray(data?.profiles) ? data.profiles : [];
  }
}

module.exports = {
  resolveProfileManifestUrl,
  ProfileDiscovery
};
