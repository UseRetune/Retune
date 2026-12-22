'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const { validateAudioMap, exportExchangeSafeMap } = require('./audio-map-manager');
const { validateRepoRef, sanitizeGitHubUrl } = require('./resonance-exchange');
const { classifyGitHubHttpError } = require('./profile-publisher');
const { detectForbiddenKeys } = require('./profile-manager');

const TOKEN_KEY = 'github-pat';

class ResonanceContributionStudio {
  constructor(userDataDir, deps = {}) {
    this.userDataDir = userDataDir;
    this.statePath = path.join(userDataDir, 'retune-contribution-studio.json');
    this.secretStore = deps.secretStore;
    this.fetchImpl = deps.fetchImpl || globalThis.fetch;
    this.apiBaseUrl = String(deps.apiBaseUrl || 'https://api.github.com').replace(/\/+$/, '');
    this.oauthBaseUrl = String(deps.oauthBaseUrl || 'https://github.com').replace(/\/+$/, '');
    this.state = this._load();
  }

  _load() {
    const saved = safeReadJson(this.statePath);
    return {
      githubRepo: saved?.githubRepo || '',
      githubBranch: saved?.githubBranch || 'main',
      githubClientId: saved?.githubClientId || '',
      connectedUser: saved?.connectedUser || null,
      lastPublishedAt: saved?.lastPublishedAt || null,
      lastPrUrl: saved?.lastPrUrl || ''
    };
  }

  _save() {
    atomicWriteJson(this.statePath, this.state);
  }

  getAuthStatus() {
    const redacted = this.secretStore
      ? this.secretStore.getRedactedStatus(TOKEN_KEY)
      : { configured: false, maskedPreview: '' };
    const ghCli = this.detectGhCliStatus();
    return {
      connected: Boolean(redacted.configured),
      maskedPreview: redacted.maskedPreview || '',
      osEncryptionAvailable: Boolean(redacted.osEncryptionAvailable),
      githubRepo: this.state.githubRepo,
      githubBranch: this.state.githubBranch,
      connectedUser: this.state.connectedUser,
      lastPublishedAt: this.state.lastPublishedAt,
      lastPrUrl: this.state.lastPrUrl,
      ghCliAvailable: ghCli.available,
      ghCliAuthenticated: ghCli.authenticated,
      ghCliUser: ghCli.user || null,
      leastPrivilegeGuidance: 'Grant only repository Contents (read/write) & Pull Requests (write) on your target contribution repository; use official gh CLI, OAuth Device Flow, or fine-grained PAT.',
      revocationUrl: 'https://github.com/settings/tokens'
    };
  }

  detectGhCliStatus() {
    try {
      const out = execFileSync('gh', ['auth', 'status', '-h', 'github.com'], {
        encoding: 'utf8',
        timeout: 2500,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      const m = /Logged in to github\.com account ([^\s(]+)/i.exec(out);
      return { available: true, authenticated: true, user: m ? m[1] : null };
    } catch (err) {
      const txt = `${err?.stdout || ''}\n${err?.stderr || ''}`;
      if (/not recognized|ENOENT/i.test(err?.message || txt)) {
        return { available: false, authenticated: false, user: null };
      }
      const m = /Logged in to github\.com account ([^\s(]+)/i.exec(txt);
      return { available: true, authenticated: Boolean(m), user: m ? m[1] : null };
    }
  }

  async connectWithGhCli({ targetRepo = this.state.githubRepo, branch = 'main', confirmUseGh = false } = {}) {
    if (!confirmUseGh) {
      throw new Error('Explicit user consent required to read local GitHub CLI session.');
    }
    const tok = execFileSync('gh', ['auth', 'token', '-h', 'github.com'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true
    }).trim();
    if (!tok) throw new Error('GitHub CLI returned an empty token; run `gh auth login`.');
    return this.connectWithToken({ token: tok, targetRepo, branch });
  }

  async connectWithToken({ token, targetRepo = this.state.githubRepo, branch = 'main' }) {
    const cleanTok = String(token || '').trim();
    if (!cleanTok) throw new Error('GitHub token is required.');
    this.secretStore?.setToken(TOKEN_KEY, cleanTok);
    if (targetRepo) this.state.githubRepo = validateRepoRef(targetRepo);
    if (branch) this.state.githubBranch = String(branch).trim().slice(0, 64);
    try {
      const user = await this._ghReq('GET', '/user', cleanTok);
      this.state.connectedUser = user?.login ? { login: user.login, htmlUrl: sanitizeGitHubUrl(user.html_url || '') } : null;
    } catch {
      this.state.connectedUser = null;
    }
    this._save();
    return this.getAuthStatus();
  }

  disconnectAuth() {
    this.secretStore?.clearToken(TOKEN_KEY);
    this.state.connectedUser = null;
    this._save();
    return this.getAuthStatus();
  }

  async startDeviceFlow(clientId = this.state.githubClientId) {
    const cleanId = String(clientId || '').trim();
    if (!cleanId) {
      throw new Error('A user-supplied GitHub OAuth Client ID is required (Retune embeds zero OAuth client secrets).');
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

  async _ghReq(method, apiPath, token, bodyObj = null) {
    const res = await this.fetchImpl(`${this.apiBaseUrl}${apiPath}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(bodyObj ? { 'Content-Type': 'application/json' } : {})
      },
      body: bodyObj ? JSON.stringify(bodyObj) : undefined
    });
    const txt = await res.text();
    let json = null;
    try { json = txt ? JSON.parse(txt) : null; } catch {}
    if (!res.ok) {
      const info = classifyGitHubHttpError(res.status, json?.message || txt);
      throw Object.assign(new Error(info.message), info);
    }
    return json;
  }

  buildPublicationPreview({ rawMap, targetRepo = this.state.githubRepo, targetBranch = this.state.githubBranch || 'main', openPullRequest = true, includeLyricText = false }) {
    const cleanRepo = validateRepoRef(targetRepo);
    const val = validateAudioMap(rawMap);
    if (!val.ok) {
      throw new Error(`Audio Map validation failed: ${val.errors.join(' ')}`);
    }
    const map = rawMap?.lyricTiming ? exportExchangeSafeMap(val.map, { includeLyricText }) : val.map;
    const forbidden = detectForbiddenKeys(map);
    if (forbidden.length > 0) {
      throw new Error(`Publication blocked: sensitive keys present (${forbidden.join(', ')}).`);
    }

    const safeRecId = (map.recording.providerId || map.id).replace(/[^a-zA-Z0-9._-]/g, '_');
    const relPath = `recordings/${map.recording.provider || 'youtube-music'}/${safeRecId}/${map.id}.json`;
    const serialized = JSON.stringify(map, null, 2);
    const token = this.secretStore?.getToken(TOKEN_KEY) || '';
    if (token && serialized.includes(token)) {
      throw new Error('Publication aborted: credential leaked into payload.');
    }

    const branchName = openPullRequest
      ? `retune/map-${map.id.replace(/[^a-zA-Z0-9._-]/g, '-')}`.slice(0, 56)
      : targetBranch;

    return {
      ok: true,
      targetRepo: cleanRepo,
      baseBranch: targetBranch,
      targetBranch: branchName,
      openPullRequest: Boolean(openPullRequest),
      accountLogin: this.state.connectedUser?.login || '(unauthenticated preview)',
      mapMetadata: {
        id: map.id,
        title: map.title,
        version: map.version,
        license: map.license,
        recordingId: map.recording.providerId,
        participantCount: map.participants.length,
        annotationCount: map.annotations.length
      },
      proposedFiles: [
        {
          path: relPath,
          action: 'upsert',
          bytes: Buffer.byteLength(serialized, 'utf8'),
          content: serialized
        }
      ],
      privacyGuarantee: 'Contains metadata & timing annotations only. Zero audio, cookies, voice embeddings, or tokens.'
    };
  }

  async publishContribution({ rawMap, targetRepo = this.state.githubRepo, targetBranch = this.state.githubBranch || 'main', openPullRequest = true, confirmPublic = false }) {
    if (!confirmPublic) {
      throw new Error('Explicit user approval of publication preview is required before contacting GitHub.');
    }
    const token = this.secretStore?.getToken(TOKEN_KEY);
    if (!token) {
      throw Object.assign(new Error('GitHub authorization is not configured.'), { code: 'auth' });
    }
    const preview = this.buildPublicationPreview({ rawMap, targetRepo, targetBranch, openPullRequest });
    const cleanRepo = preview.targetRepo;
    let workingBranch = preview.baseBranch;

    if (preview.openPullRequest) {
      const baseRef = await this._ghReq('GET', `/repos/${cleanRepo}/git/ref/heads/${encodeURIComponent(preview.baseBranch)}`, token);
      const baseSha = baseRef?.object?.sha;
      if (!baseSha) throw new Error('Unable to resolve target branch SHA on repository.');
      workingBranch = preview.targetBranch;
      try {
        await this._ghReq('POST', `/repos/${cleanRepo}/git/refs`, token, {
          ref: `refs/heads/${workingBranch}`,
          sha: baseSha
        });
      } catch (err) {
        if (err.code !== 'conflict' && !/already exists/i.test(err.message)) {
          throw err;
        }
      }
    }

    const file = preview.proposedFiles[0];
    let existingSha = null;
    try {
      const ex = await this._ghReq('GET', `/repos/${cleanRepo}/contents/${file.path}?ref=${encodeURIComponent(workingBranch)}`, token);
      existingSha = ex?.sha || null;
    } catch (err) {
      if (err.code !== 'not-found') throw err;
    }

    const commitRes = await this._ghReq('PUT', `/repos/${cleanRepo}/contents/${file.path}`, token, {
      message: `retune(audiomap): ${preview.mapMetadata.title} (${preview.mapMetadata.id})`,
      content: Buffer.from(file.content, 'utf8').toString('base64'),
      branch: workingBranch,
      ...(existingSha ? { sha: existingSha } : {})
    });

    let prUrl = '';
    if (preview.openPullRequest && workingBranch !== preview.baseBranch) {
      const prRes = await this._ghReq('POST', `/repos/${cleanRepo}/pulls`, token, {
        title: `Audio Map: ${preview.mapMetadata.title}`,
        head: workingBranch,
        base: preview.baseBranch,
        body: [
          `Submitted from Retune Contribution Studio (v0.0.1).`,
          '',
          `- Map ID: \`${preview.mapMetadata.id}\``,
          `- Recording ID: \`${preview.mapMetadata.recordingId || 'n/a'}\``,
          `- Participants: ${preview.mapMetadata.participantCount}`,
          `- Annotations: ${preview.mapMetadata.annotationCount}`,
          `- License: \`${preview.mapMetadata.license}\``
        ].join('\n')
      });
      prUrl = sanitizeGitHubUrl(prRes?.html_url || '');
    }

    this.state.githubRepo = cleanRepo;
    this.state.githubBranch = preview.baseBranch;
    this.state.lastPublishedAt = new Date().toISOString();
    this.state.lastPrUrl = prUrl || sanitizeGitHubUrl(commitRes?.commit?.html_url || '');
    this._save();

    return {
      ok: true,
      repo: cleanRepo,
      branch: workingBranch,
      filePath: file.path,
      commitUrl: sanitizeGitHubUrl(commitRes?.commit?.html_url || ''),
      pullRequestUrl: prUrl,
      publishedAt: this.state.lastPublishedAt
    };
  }

  buildSafeIssueDraftUrl({ repoRef, mapId, recordingId = '', commitSha = '' }) {
    const cleanRepo = validateRepoRef(repoRef);
    const title = encodeURIComponent(`[Audio Map Correction] ${String(mapId || '').slice(0, 64)}`);
    const body = encodeURIComponent([
      '### Contribution Reference',
      `- Map ID: \`${String(mapId || '').slice(0, 64)}\``,
      `- Recording ID: \`${String(recordingId || 'n/a').slice(0, 64)}\``,
      `- Commit: \`${String(commitSha || 'n/a').slice(0, 40)}\``,
      '',
      '### Suggested Correction',
      '(Describe timestamp, participant, or role correction here)'
    ].join('\n'));
    return sanitizeGitHubUrl(`https://github.com/${cleanRepo}/issues/new?title=${title}&body=${body}`);
  }
}

module.exports = {
  ResonanceContributionStudio
};
