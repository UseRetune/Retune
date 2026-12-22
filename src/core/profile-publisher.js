'use strict';

const fs = require('fs');
const path = require('path');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const { PUBLIC_PROFILE_SCHEMA, validatePublicProfileManifest } = require('./identity-manager');
const { detectForbiddenKeys } = require('./profile-manager');

const PUBLISHING_PROVIDERS = [
  { id: 'github', name: 'GitHub Repository', status: 'supported', description: 'Publish retune-profile.json and public playlists directly to a GitHub repository you control.' },
  { id: 'local', name: 'Portable Local Package (.retune-profile.json)', status: 'supported', description: 'Export a self-contained static public profile manifest to disk.' },
  { id: 'gitlab', name: 'GitLab Repository', status: 'foundation', description: 'Compatible manifest format; GitLab API adapter extensible on the same publisher interface.' },
  { id: 'codeberg', name: 'Codeberg / Forgejo', status: 'foundation', description: 'Compatible manifest format; static raw URL viewing supported.' },
  { id: 'static', name: 'Static Web Hosting', status: 'supported', description: 'Host retune-profile.json on any HTTPS origin.' }
];

function classifyGitHubHttpError(status, bodyText = '') {
  if (status === 401 || status === 403) {
    return { code: 'auth', status, message: 'GitHub authorization failed or token lacks repo contents permission.' };
  }
  if (status === 404) {
    return { code: 'not-found', status, message: 'Target GitHub repository or branch was not found.' };
  }
  if (status === 409) {
    return { code: 'conflict', status, message: 'Repository file SHA conflict; fetch latest state and retry.' };
  }
  if (status === 429) {
    return { code: 'rate-limit', status, message: 'GitHub API rate limit reached; wait before retrying.' };
  }
  return { code: 'http-error', status, message: `GitHub API returned HTTP ${status}${bodyText ? `: ${bodyText.slice(0, 120)}` : ''}` };
}

class ProfilePublisher {
  constructor(userDataDir, deps = {}) {
    this.userDataDir = userDataDir;
    this.statePath = path.join(userDataDir, 'retune-publishing.json');
    this.identityManager = deps.identityManager;
    this.playlistManager = deps.playlistManager;
    this.profileManager = deps.profileManager;
    this.secretStore = deps.secretStore;
    this.fetchImpl = deps.fetchImpl || globalThis.fetch;
    this.apiBaseUrl = String(deps.apiBaseUrl || 'https://api.github.com').replace(/\/+$/, '');
    this.oauthBaseUrl = String(deps.oauthBaseUrl || 'https://github.com').replace(/\/+$/, '');
    this.state = this._load();
  }

  _load() {
    const saved = safeReadJson(this.statePath);
    if (saved && typeof saved === 'object') {
      return {
        provider: saved.provider || 'github',
        githubRepo: saved.githubRepo || '',
        githubBranch: saved.githubBranch || 'main',
        githubClientId: saved.githubClientId || '',
        lastPublishedAt: saved.lastPublishedAt || null,
        lastCommitUrl: saved.lastCommitUrl || ''
      };
    }
    const init = {
      provider: 'github',
      githubRepo: '',
      githubBranch: 'main',
      githubClientId: '',
      lastPublishedAt: null,
      lastCommitUrl: ''
    };
    this._save(init);
    return init;
  }

  _save(next = this.state) {
    atomicWriteJson(this.statePath, next);
  }

  getConfig() {
    return {
      ...this.state,
      providers: PUBLISHING_PROVIDERS,
      auth: this.secretStore ? this.secretStore.getRedactedStatus('github-pat') : { configured: false, maskedPreview: '' }
    };
  }

  updateConfig(patch = {}) {
    if (typeof patch.githubRepo === 'string') this.state.githubRepo = patch.githubRepo.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').slice(0, 120);
    if (typeof patch.githubBranch === 'string' && patch.githubBranch.trim()) this.state.githubBranch = patch.githubBranch.trim().slice(0, 64);
    if (typeof patch.githubClientId === 'string') this.state.githubClientId = patch.githubClientId.trim().slice(0, 80);
    if (typeof patch.token === 'string') {
      if (patch.token.trim()) this.secretStore?.setToken('github-pat', patch.token.trim());
      else this.secretStore?.clearToken('github-pat');
    }
    this._save();
    return this.getConfig();
  }

  buildPublicationPreview(options = {}) {
    const identity = this.identityManager.getIdentity();
    const allPlaylists = this.playlistManager.listPlaylists();
    const publicPlaylists = allPlaylists.filter((p) => p.visibility === 'public');
    const excludedPrivateCount = allPlaylists.length - publicPlaylists.length;

    const repoRef = this.state.githubRepo || options.repo || '';
    const manifestCandidate = {
      ...identity,
      schema: PUBLIC_PROFILE_SCHEMA,
      provenance: {
        provider: options.provider || 'github',
        repoRef,
        verifiedOwner: repoRef.split('/')[0] || '',
        publishedAt: new Date().toISOString()
      },
      playlists: publicPlaylists.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        collection: p.collection,
        trackCount: p.tracks.length,
        tracks: p.tracks
      })),
      updatedAt: new Date().toISOString()
    };

    const validation = validatePublicProfileManifest(manifestCandidate);
    if (!validation.ok) {
      throw new Error(validation.errors.join(' '));
    }

    const forbidden = detectForbiddenKeys(validation.profile);
    if (forbidden.length > 0) {
      throw new Error(`Publication aborted: sensitive key(s) detected: ${forbidden.join(', ')}`);
    }

    const files = [
      { path: 'retune-profile.json', content: JSON.stringify(validation.profile, null, 2) },
      {
        path: 'README.md',
        content: [
          `# ${validation.profile.displayName} (@${validation.profile.handle})`,
          '',
          validation.profile.bio || 'Published from Retune — The Web, Retuned.',
          '',
          `- Public Playlists: ${publicPlaylists.length}`,
          `- Schema: \`${PUBLIC_PROFILE_SCHEMA}\``,
          `- Open in Retune via: \`${repoRef || 'local package'}\``
        ].join('\n')
      }
    ];

    for (const pl of publicPlaylists) {
      files.push({
        path: `playlists/${pl.id.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`,
        content: JSON.stringify(pl, null, 2)
      });
    }

    const token = this.secretStore?.getToken('github-pat') || '';
    for (const f of files) {
      if (token && f.content.includes(token)) {
        throw new Error('Publication aborted: token material leaked into generated bundle.');
      }
      if (f.path.includes('..')) {
        throw new Error('Publication aborted: unsafe relative path.');
      }
    }

    return {
      schema: PUBLIC_PROFILE_SCHEMA,
      repo: repoRef,
      branch: this.state.githubBranch || 'main',
      publicPlaylistCount: publicPlaylists.length,
      excludedPrivatePlaylistCount: excludedPrivateCount,
      manifest: validation.profile,
      files: files.map((f) => ({ path: f.path, bytes: Buffer.byteLength(f.content, 'utf8'), content: f.content }))
    };
  }

  exportPortableBundle(destPath) {
    const preview = this.buildPublicationPreview({ provider: 'local' });
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    atomicWriteJson(destPath, preview.manifest);
    return { ok: true, path: destPath, bytes: Buffer.byteLength(JSON.stringify(preview.manifest), 'utf8') };
  }

  async _githubRequest(method, apiPath, token, bodyObj = null) {
    if (typeof this.fetchImpl !== 'function') {
      throw Object.assign(new Error('Fetch unavailable in runtime.'), { code: 'offline' });
    }
    let res;
    try {
      res = await this.fetchImpl(`${this.apiBaseUrl}${apiPath}`, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(bodyObj ? { 'Content-Type': 'application/json' } : {})
        },
        body: bodyObj ? JSON.stringify(bodyObj) : undefined
      });
    } catch (err) {
      throw Object.assign(new Error(err?.message || 'Network unavailable publishing to GitHub.'), { code: 'offline' });
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      const info = classifyGitHubHttpError(res.status, json?.message || text);
      throw Object.assign(new Error(info.message), info);
    }
    return json;
  }

  async publishToGitHub({ repo = this.state.githubRepo, branch = this.state.githubBranch || 'main', confirmPublic = false } = {}) {
    if (!confirmPublic) {
      throw new Error('Explicit user confirmation of publication preview is required.');
    }
    const cleanRepo = String(repo || '').trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '');
    if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(cleanRepo)) {
      throw new Error('Specify a valid GitHub repository as owner/repo.');
    }
    const token = this.secretStore?.getToken('github-pat');
    if (!token) {
      throw Object.assign(new Error('GitHub token is not configured.'), { code: 'auth' });
    }

    const preview = this.buildPublicationPreview({ provider: 'github', repo: cleanRepo });
    let lastHtmlUrl = '';
    for (const file of preview.files) {
      let existingSha = null;
      try {
        const existing = await this._githubRequest('GET', `/repos/${cleanRepo}/contents/${file.path}?ref=${encodeURIComponent(branch)}`, token);
        existingSha = existing?.sha || null;
      } catch (err) {
        if (err.code !== 'not-found') throw err;
      }
      const res = await this._githubRequest('PUT', `/repos/${cleanRepo}/contents/${file.path}`, token, {
        message: `retune: update ${file.path} (${preview.manifest.handle})`,
        content: Buffer.from(file.content, 'utf8').toString('base64'),
        branch,
        ...(existingSha ? { sha: existingSha } : {})
      });
      if (res?.commit?.html_url) lastHtmlUrl = res.commit.html_url;
    }

    this.state.githubRepo = cleanRepo;
    this.state.githubBranch = branch;
    this.state.lastPublishedAt = new Date().toISOString();
    this.state.lastCommitUrl = lastHtmlUrl;
    this._save();
    return {
      ok: true,
      repo: cleanRepo,
      branch,
      publishedFiles: preview.files.map((f) => f.path),
      commitUrl: lastHtmlUrl,
      publishedAt: this.state.lastPublishedAt
    };
  }

  async unpublishFromGitHub({ repo = this.state.githubRepo, branch = this.state.githubBranch || 'main' } = {}) {
    const cleanRepo = String(repo || '').trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '');
    const token = this.secretStore?.getToken('github-pat');
    if (!cleanRepo || !token) {
      throw Object.assign(new Error('Repository and GitHub authorization are required to unpublish.'), { code: 'auth' });
    }
    const existing = await this._githubRequest('GET', `/repos/${cleanRepo}/contents/retune-profile.json?ref=${encodeURIComponent(branch)}`, token);
    if (!existing?.sha) return { ok: false, reason: 'not-found' };
    await this._githubRequest('DELETE', `/repos/${cleanRepo}/contents/retune-profile.json`, token, {
      message: 'retune: remove public retune-profile.json',
      sha: existing.sha,
      branch
    });
    return { ok: true, removed: 'retune-profile.json' };
  }

  async startDeviceFlow(clientId = this.state.githubClientId) {
    const cleanId = String(clientId || '').trim();
    if (!cleanId) {
      throw new Error('A user-supplied GitHub OAuth Client ID is required (Retune embeds no privileged client secrets).');
    }
    const res = await this.fetchImpl(`${this.oauthBaseUrl}/login/device/code`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: cleanId, scope: 'public_repo' })
    });
    if (!res.ok) {
      const info = classifyGitHubHttpError(res.status);
      throw Object.assign(new Error(info.message), info);
    }
    this.state.githubClientId = cleanId;
    this._save();
    return res.json();
  }
}

module.exports = {
  PUBLISHING_PROVIDERS,
  classifyGitHubHttpError,
  ProfilePublisher
};
