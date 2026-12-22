'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const { validateAudioMap, matchRecording, AUDIO_MAP_SCHEMA, AUDIO_MAP_SCHEMA_V2 } = require('./audio-map-manager');

const MAX_REMOTE_JSON_BYTES = 2 * 1024 * 1024;
const ALLOWED_GITHUB_HOSTS = new Set(['github.com', 'api.github.com', 'raw.githubusercontent.com']);

function cleanText(s, maxLen = 160) {
  return String(s || '').replace(/<[^>]*>/g, '').trim().slice(0, maxLen);
}

function sanitizeGitHubUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:' || !ALLOWED_GITHUB_HOSTS.has(u.hostname.toLowerCase())) {
      return '';
    }
    return u.toString();
  } catch {
    return '';
  }
}

function validateRepoRef(repoRef) {
  const clean = String(repoRef || '').trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '');
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(clean)) {
    throw new Error('GitHub repository source must follow owner/repo format.');
  }
  return clean;
}

function isInsideRoot(rootDir, targetPath) {
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function compareContributions(mapA, mapB) {
  if (!mapA || !mapB) {
    throw new Error('Two valid Audio Maps are required for comparison.');
  }
  const annsA = Array.isArray(mapA.annotations) ? mapA.annotations : [];
  const annsB = Array.isArray(mapB.annotations) ? mapB.annotations : [];
  const participantsA = (mapA.participants || []).map((p) => p.displayName);
  const participantsB = (mapB.participants || []).map((p) => p.displayName);

  const overlapCount = (anns) => {
    let overlaps = 0;
    for (let i = 0; i < anns.length; i += 1) {
      for (let j = i + 1; j < anns.length; j += 1) {
        if (anns[i].kind === 'vocal' && anns[j].kind === 'vocal' && anns[i].endMs > anns[j].startMs && anns[i].startMs < anns[j].endMs) {
          overlaps += 1;
        }
      }
    }
    return overlaps;
  };

  const boundariesDiffs = [];
  for (const a of annsA) {
    const matchB = annsB.find((b) => Math.abs(a.startMs - b.startMs) < 1500 && a.kind === b.kind);
    if (!matchB) {
      boundariesDiffs.push({
        type: 'only-in-a',
        startMs: a.startMs,
        endMs: a.endMs,
        participantId: a.participantId,
        roles: a.roles
      });
    } else if (Math.abs(a.startMs - matchB.startMs) > 150 || Math.abs(a.endMs - matchB.endMs) > 150 || a.participantId !== matchB.participantId) {
      boundariesDiffs.push({
        type: 'delta',
        aInterval: [a.startMs, a.endMs],
        bInterval: [matchB.startMs, matchB.endMs],
        aParticipant: a.participantId,
        bParticipant: matchB.participantId
      });
    }
  }
  for (const b of annsB) {
    const matchA = annsA.find((a) => Math.abs(a.startMs - b.startMs) < 1500 && a.kind === b.kind);
    if (!matchA) {
      boundariesDiffs.push({
        type: 'only-in-b',
        startMs: b.startMs,
        endMs: b.endMs,
        participantId: b.participantId,
        roles: b.roles
      });
    }
  }

  return {
    sameRecordingId: Boolean(mapA.recording?.providerId && mapA.recording.providerId === mapB.recording?.providerId),
    aStats: {
      id: mapA.id,
      version: mapA.version,
      contributor: mapA.provenance?.contributor || 'Unknown',
      annotationCount: annsA.length,
      overlapCount: overlapCount(annsA),
      participants: participantsA
    },
    bStats: {
      id: mapB.id,
      version: mapB.version,
      contributor: mapB.provenance?.contributor || 'Unknown',
      annotationCount: annsB.length,
      overlapCount: overlapCount(annsB),
      participants: participantsB
    },
    differences: boundariesDiffs
  };
}

/**
 * Combines selected annotations across multiple compatible Audio Maps without silently merging
 * incompatible recording versions (#43). Detects interval conflicts explicitly.
 */
function composeContributions({ baseMap, vocalSourceMap, instrumentSourceMap, allowIncompatible = false }) {
  const sources = [baseMap, vocalSourceMap, instrumentSourceMap].filter(Boolean);
  if (sources.length === 0) throw new Error('At least one Audio Map is required for composition.');

  const refRec = baseMap?.recording || sources[0].recording;
  if (!allowIncompatible) {
    for (const s of sources) {
      if (refRec.providerId && s.recording?.providerId && refRec.providerId !== s.recording.providerId) {
        throw new Error(`Refusing silent merge of incompatible recordings ('${refRec.providerId}' vs '${s.recording.providerId}').`);
      }
      if (refRec.versionKind && s.recording?.versionKind && refRec.versionKind !== s.recording.versionKind) {
        throw new Error(`Refusing silent merge of incompatible recording versions ('${refRec.versionKind}' vs '${s.recording.versionKind}').`);
      }
    }
  }

  const combinedParticipants = new Map();
  const addParticipants = (m) => {
    for (const p of m?.participants || []) {
      if (!combinedParticipants.has(p.id)) combinedParticipants.set(p.id, p);
    }
  };
  sources.forEach(addParticipants);

  const vocalAnns = (vocalSourceMap || baseMap).annotations.filter((a) => a.kind === 'vocal');
  const instAnns = (instrumentSourceMap || baseMap).annotations.filter((a) => a.kind !== 'vocal');

  // Detect any overlapping identical-participant conflicts
  const conflicts = [];
  for (let i = 0; i < vocalAnns.length; i += 1) {
    for (let j = i + 1; j < vocalAnns.length; j += 1) {
      if (
        vocalAnns[i].participantId === vocalAnns[j].participantId &&
        vocalAnns[i].endMs > vocalAnns[j].startMs &&
        vocalAnns[i].startMs < vocalAnns[j].endMs
      ) {
        conflicts.push({
          participantId: vocalAnns[i].participantId,
          aId: vocalAnns[i].id,
          bId: vocalAnns[j].id,
          rangeMs: [Math.max(vocalAnns[i].startMs, vocalAnns[j].startMs), Math.min(vocalAnns[i].endMs, vocalAnns[j].endMs)]
        });
      }
    }
  }

  const merged = {
    schema: AUDIO_MAP_SCHEMA,
    schemaVersion: 1,
    id: `composed-${crypto.randomBytes(3).toString('hex')}`,
    version: '1.0.0-composed',
    title: `${refRec.title || 'Track'} (Composed Mix Map)`,
    license: vocalSourceMap?.license || baseMap?.license || 'CC-BY-4.0',
    recording: { ...refRec },
    participants: Array.from(combinedParticipants.values()),
    annotations: [...vocalAnns, ...instAnns].sort((a, b) => a.startMs - b.startMs),
    provenance: {
      sourceId: 'composed',
      contributor: [vocalSourceMap?.provenance?.contributor, instrumentSourceMap?.provenance?.contributor].filter(Boolean).join(' + ') || 'Composed',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      composedFrom: sources.map((s) => ({ id: s.id, version: s.version, sourceId: s.provenance?.sourceId || 'local', contributor: s.provenance?.contributor || 'Local' }))
    }
  };

  return { map: merged, conflicts };
}

class ResonanceExchange {
  constructor(userDataDir, deps = {}) {
    this.userDataDir = userDataDir;
    this.sourcesPath = path.join(userDataDir, 'resonance-sources.json');
    this.cacheDir = path.join(userDataDir, 'resonance-cache');
    this.selectionPath = path.join(userDataDir, 'resonance-selected-contributions.json');
    this.fetchImpl = deps.fetchImpl || globalThis.fetch;
    this.githubRawBase = String(deps.githubRawBase || 'https://raw.githubusercontent.com').replace(/\/+$/, '');
    this.githubApiBase = String(deps.githubApiBase || 'https://api.github.com').replace(/\/+$/, '');
    fs.mkdirSync(this.cacheDir, { recursive: true });
    this.sourcesState = this._loadSources();
    this.selections = this._loadSelections();
  }

  _loadSources() {
    const saved = safeReadJson(this.sourcesPath);
    if (saved && Array.isArray(saved.sources)) {
      return {
        localOnlyMode: Boolean(saved.localOnlyMode),
        sources: saved.sources
      };
    }
    const init = { localOnlyMode: false, sources: [] };
    this._saveSources(init);
    return init;
  }

  _saveSources(next = this.sourcesState) {
    atomicWriteJson(this.sourcesPath, { schema: 'retune.resonance.sources.v1', ...next });
  }

  _loadSelections() {
    const saved = safeReadJson(this.selectionPath);
    return saved && typeof saved === 'object' ? { activeByRecording: saved.activeByRecording || {}, history: saved.history || {} } : { activeByRecording: {}, history: {} };
  }

  _saveSelections() {
    atomicWriteJson(this.selectionPath, { schema: 'retune.resonance.selections.v1', ...this.selections });
  }

  setLocalOnlyMode(flag) {
    this.sourcesState.localOnlyMode = Boolean(flag);
    this._saveSources();
    return this.sourcesState.localOnlyMode;
  }

  listSources() {
    return {
      localOnlyMode: Boolean(this.sourcesState.localOnlyMode),
      sources: this.sourcesState.sources.map((s) => ({ ...s }))
    };
  }

  addLocalDirectorySource({ name, dirPath, trustLevel = 'local' }) {
    if (!dirPath || !fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
      throw new Error('Local contribution directory does not exist.');
    }
    const canon = fs.realpathSync(dirPath);
    const id = `local-${crypto.createHash('sha256').update(canon).digest('hex').slice(0, 10)}`;
    const entry = {
      id,
      kind: 'local-dir',
      name: cleanText(name || path.basename(canon), 80),
      location: canon,
      enabled: true,
      trusted: trustLevel !== 'unverified',
      trustTier: 'local',
      pinnedCommit: null,
      lastRefreshedAt: null,
      cacheState: 'never-refreshed'
    };
    this.sourcesState.sources = this.sourcesState.sources.filter((s) => s.id !== id);
    this.sourcesState.sources.push(entry);
    this._saveSources();
    return entry;
  }

  addGitHubRepoSource({ name, repoRef, branch = 'main', trustTier = 'independent-community' }) {
    const cleanRepo = validateRepoRef(repoRef);
    const id = `gh-${cleanRepo.replace('/', '__')}`;
    const entry = {
      id,
      kind: 'github-repo',
      name: cleanText(name || cleanRepo, 80),
      repoRef: cleanRepo,
      branch: cleanText(branch || 'main', 64),
      enabled: true,
      trusted: trustTier !== 'untrusted',
      trustTier: ['retune-maintained', 'independent-community', 'user-selected'].includes(trustTier) ? trustTier : 'independent-community',
      pinnedCommit: null,
      lastRefreshedAt: null,
      cacheState: 'never-refreshed'
    };
    this.sourcesState.sources = this.sourcesState.sources.filter((s) => s.id !== id);
    this.sourcesState.sources.push(entry);
    this._saveSources();
    return entry;
  }

  updateSource(sourceId, patch = {}) {
    const s = this.sourcesState.sources.find((x) => x.id === sourceId);
    if (!s) throw new Error(`Source '${sourceId}' not found.`);
    if (typeof patch.enabled === 'boolean') s.enabled = patch.enabled;
    if (typeof patch.trusted === 'boolean') s.trusted = patch.trusted;
    if (typeof patch.pinnedCommit === 'string') s.pinnedCommit = cleanText(patch.pinnedCommit, 64) || null;
    this._saveSources();
    return s;
  }

  removeSource(sourceId, { keepCached = true } = {}) {
    this.sourcesState.sources = this.sourcesState.sources.filter((s) => s.id !== sourceId);
    this._saveSources();
    if (!keepCached) {
      const cpath = path.join(this.cacheDir, `${sourceId}.json`);
      if (fs.existsSync(cpath)) fs.rmSync(cpath, { force: true });
    }
    return true;
  }

  _cacheFileFor(sourceId) {
    return path.join(this.cacheDir, `${String(sourceId).replace(/[^a-zA-Z0-9._-]/g, '_')}.json`);
  }

  async refreshSource(sourceId) {
    const s = this.sourcesState.sources.find((x) => x.id === sourceId);
    if (!s) throw new Error(`Source '${sourceId}' not found.`);

    const cpath = this._cacheFileFor(sourceId);
    if (s.kind === 'local-dir') {
      const items = this._scanLocalDir(s);
      atomicWriteJson(cpath, { refreshedAt: new Date().toISOString(), items });
      s.lastRefreshedAt = new Date().toISOString();
      s.cacheState = 'refreshed';
      this._saveSources();
      return { ok: true, sourceId, cacheState: 'refreshed', itemCount: items.length };
    }

    if (this.sourcesState.localOnlyMode) {
      const cached = safeReadJson(cpath);
      return {
        ok: true,
        sourceId,
        offline: true,
        cacheState: cached ? 'cached-stale' : 'offline-empty',
        itemCount: Array.isArray(cached?.items) ? cached.items.length : 0
      };
    }

    const ref = s.pinnedCommit || s.branch || 'main';
    const indexUrl = `${this.githubRawBase}/${s.repoRef}/${encodeURIComponent(ref)}/manifests/index.json`;
    try {
      const res = await this.fetchImpl(indexUrl, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${indexUrl}`);
      const txt = await res.text();
      if (Buffer.byteLength(txt, 'utf8') > MAX_REMOTE_JSON_BYTES) {
        throw new Error('Remote index exceeds 2 MB limit.');
      }
      const indexData = JSON.parse(txt);
      const entries = Array.isArray(indexData?.contributions) ? indexData.contributions.slice(0, 200) : [];
      const items = [];

      for (const ent of entries) {
        const relPath = cleanText(ent.path || '', 180).replace(/^\/+/, '');
        if (!relPath || relPath.includes('..') || !relPath.endsWith('.json')) continue;
        const mapUrl = `${this.githubRawBase}/${s.repoRef}/${encodeURIComponent(ref)}/${relPath}`;
        const mRes = await this.fetchImpl(mapUrl, { headers: { Accept: 'application/json' } });
        if (!mRes.ok) continue;
        const mTxt = await mRes.text();
        if (Buffer.byteLength(mTxt, 'utf8') > MAX_REMOTE_JSON_BYTES) continue;
        const parsedMap = JSON.parse(mTxt);
        const val = validateAudioMap(parsedMap);
        if (!val.ok) continue;
        const commitSha = cleanText(ent.commitSha || s.pinnedCommit || ref, 64);
        const webBase = `https://github.com/${s.repoRef}`;
        items.push({
          ...val.map,
          exchangeMeta: {
            sourceId: s.id,
            sourceName: s.name,
            trustTier: s.trustTier,
            humanReviewed: val.map.annotations.some((a) => a.provenance?.verifiedByHuman),
            modelGenerated: val.map.annotations.some((a) => a.provenance?.kind === 'neural'),
            repoRef: s.repoRef,
            branch: s.branch,
            commitSha,
            relativePath: relPath,
            urls: {
              repository: sanitizeGitHubUrl(webBase),
              sourceFile: sanitizeGitHubUrl(`${webBase}/blob/${encodeURIComponent(commitSha)}/${relPath}`),
              commit: /^[a-f0-9]{7,40}$/i.test(commitSha) ? sanitizeGitHubUrl(`${webBase}/commit/${commitSha}`) : sanitizeGitHubUrl(`${webBase}/tree/${encodeURIComponent(commitSha)}`),
              contributor: val.map.provenance?.contributor ? sanitizeGitHubUrl(`${webBase}`) : '',
              history: sanitizeGitHubUrl(`${webBase}/commits/${encodeURIComponent(s.branch)}/${relPath}`),
              reportIssue: sanitizeGitHubUrl(`${webBase}/issues/new`)
            }
          }
        });
      }

      atomicWriteJson(cpath, { refreshedAt: new Date().toISOString(), items });
      s.lastRefreshedAt = new Date().toISOString();
      s.cacheState = 'refreshed';
      this._saveSources();
      return { ok: true, sourceId, cacheState: 'refreshed', itemCount: items.length };
    } catch (err) {
      // Never delete cached contributions when remote repo becomes unavailable (#46)
      const cached = safeReadJson(cpath);
      s.cacheState = cached ? 'cached-stale' : 'unavailable';
      this._saveSources();
      return {
        ok: false,
        sourceId,
        offline: true,
        cacheState: s.cacheState,
        error: err.message,
        itemCount: Array.isArray(cached?.items) ? cached.items.length : 0
      };
    }
  }

  _scanLocalDir(source) {
    const root = source.location;
    if (!fs.existsSync(root)) return [];
    const items = [];
    const queue = [root];
    let scanned = 0;
    while (queue.length > 0 && scanned < 200) {
      const dir = queue.pop();
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        const lstat = fs.lstatSync(full);
        if (lstat.isSymbolicLink()) continue; // Ignore symlinks cleanly (#52)
        if (!isInsideRoot(root, full)) continue;
        if (lstat.isDirectory()) {
          if (ent.name !== '.git' && ent.name !== 'node_modules') queue.push(full);
        } else if (ent.name.endsWith('.json')) {
          scanned += 1;
          if (lstat.size > MAX_REMOTE_JSON_BYTES) continue;
          const raw = safeReadJson(full);
          if (!raw || (raw.schema && raw.schema !== AUDIO_MAP_SCHEMA && raw.schema !== AUDIO_MAP_SCHEMA_V2)) continue;
          const val = validateAudioMap(raw);
          if (!val.ok) continue;
          items.push({
            ...val.map,
            exchangeMeta: {
              sourceId: source.id,
              sourceName: source.name,
              trustTier: 'local',
              hasLyricTiming: Boolean(val.map.lyricTiming?.lanes?.length),
              humanReviewed: val.map.annotations.some((a) => a.provenance?.verifiedByHuman)
                || Boolean(val.map.lyricTiming?.lanes?.some((ln) => ln.lines?.some((li) => li.verifiedByHuman))),
              modelGenerated: val.map.annotations.some((a) => a.provenance?.kind === 'neural')
                || Boolean(val.map.lyricTiming?.lanes?.some((ln) => ln.lines?.some((li) => li.source?.startsWith('neural')))),
              relativePath: path.relative(root, full).replace(/\\/g, '/'),
              urls: {}
            }
          });
        }
      }
    }
    return items;
  }

  discoverContributions({ trackIdentity = null, query = '' } = {}) {
    const q = cleanText(query, 80).toLowerCase();
    const out = [];
    for (const s of this.sourcesState.sources) {
      if (!s.enabled || !s.trusted) continue;
      if (this.sourcesState.localOnlyMode && s.kind === 'github-repo') continue;
      const cached = safeReadJson(this._cacheFileFor(s.id));
      const items = Array.isArray(cached?.items) ? cached.items : [];
      for (const m of items) {
        const hay = `${m.title} ${m.recording?.title || ''} ${m.recording?.artist || ''} ${m.provenance?.contributor || ''}`.toLowerCase();
        if (q && !hay.includes(q)) continue;
        const match = trackIdentity ? matchRecording(trackIdentity, m) : { status: 'unknown', autoApply: false };
        out.push({
          ...m,
          cacheState: s.cacheState || 'cached-stale',
          recordingMatch: match
        });
      }
    }
    return out;
  }

  selectContribution(recordingKey, contribution, { confirmVersionMismatch = false, playingTrack = null } = {}) {
    const rk = cleanText(recordingKey, 160);
    if (!rk || !contribution) throw new Error('Recording key and contribution required.');
    if (playingTrack && !confirmVersionMismatch) {
      const m = matchRecording(playingTrack, contribution);
      if (m.status === 'version-mismatch') {
        const err = new Error(m.reason || 'Recording version/duration differs from map.');
        err.code = 'version-mismatch';
        err.match = m;
        throw err;
      }
    }
    const prev = this.selections.activeByRecording[rk];
    if (prev) {
      this.selections.history[rk] = [prev, ...(this.selections.history[rk] || [])].slice(0, 8);
    }
    this.selections.activeByRecording[rk] = {
      id: contribution.id,
      version: contribution.version,
      sourceId: contribution.exchangeMeta?.sourceId || contribution.provenance?.sourceId || 'local',
      pinnedAt: new Date().toISOString(),
      map: contribution
    };
    this._saveSelections();
    return this.selections.activeByRecording[rk];
  }

  rollbackContribution(recordingKey) {
    const rk = cleanText(recordingKey, 160);
    const hist = this.selections.history[rk] || [];
    if (hist.length === 0) return null;
    const prev = hist.shift();
    this.selections.activeByRecording[rk] = prev;
    this.selections.history[rk] = hist;
    this._saveSelections();
    return prev;
  }

  getSelectedContribution(recordingKey) {
    const rk = cleanText(recordingKey, 160);
    return this.selections.activeByRecording[rk] || null;
  }
}

module.exports = {
  ResonanceExchange,
  compareContributions,
  composeContributions,
  sanitizeGitHubUrl,
  validateRepoRef
};
