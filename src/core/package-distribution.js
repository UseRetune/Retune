'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const { auditPackageDirectory, hashFile } = require('./native-bridge');
const { validateAppUrl } = require('./app-registry');

const PACKAGE_SCHEMA = 'retune.package.v1';
const MAX_PACKAGE_BYTES = 10 * 1024 * 1024; // 10 MiB

const INTEGRITY_CAVEAT =
  'Integrity hash verifies file consistency only; it does not establish author trustworthiness.';

function isSafeRepoOrIndexUrl(rawUrl) {
  const check = validateAppUrl(rawUrl);
  if (!check.ok) return { ok: false, error: check.error };
  return { ok: true, url: check.url, origin: check.origin };
}

function resolveGitRawManifestCandidates(repoUrl) {
  const check = isSafeRepoOrIndexUrl(repoUrl);
  if (!check.ok) return [];
  const parsed = new URL(check.url);
  const host = parsed.hostname.toLowerCase();
  const cleanPath = parsed.pathname.replace(/\.git$/, '').replace(/\/+$/, '');

  // Support direct JSON manifest URLs, GitHub, GitLab, Codeberg, and generic static Git hosts
  if (cleanPath.endsWith('.json')) {
    return [check.url];
  }
  if (host === 'github.com') {
    return [
      `https://raw.githubusercontent.com${cleanPath}/main/retune-package.json`,
      `https://raw.githubusercontent.com${cleanPath}/main/manifest.json`
    ];
  }
  if (host === 'gitlab.com') {
    return [
      `https://gitlab.com${cleanPath}/-/raw/main/retune-package.json`,
      `https://gitlab.com${cleanPath}/-/raw/main/manifest.json`
    ];
  }
  if (host === 'codeberg.org') {
    return [
      `https://codeberg.org${cleanPath}/raw/branch/main/retune-package.json`,
      `https://codeberg.org${cleanPath}/raw/branch/main/manifest.json`
    ];
  }
  return [
    `${parsed.origin}${cleanPath}/retune-package.json`,
    `${parsed.origin}${cleanPath}/manifest.json`
  ];
}

class PackageDistributionManager {
  constructor(userDataDir, options = {}) {
    this.userDataDir = userDataDir;
    this.repoRoot = options.repoRoot || path.resolve(__dirname, '../..');
    this.statePath = path.join(userDataDir, 'retune-packages.json');
    this.installDir = path.join(userDataDir, 'packages');
    this.bundledIndexPath = path.join(this.repoRoot, 'packages', 'community-index.json');
    this.state = this._load();
  }

  _load() {
    const saved = safeReadJson(this.statePath);
    if (saved && typeof saved === 'object') {
      return {
        schema: 'retune.package-store.v1',
        indexes: Array.isArray(saved.indexes) && saved.indexes.length > 0
          ? saved.indexes
          : [{ id: 'bundled-reference', name: 'Bundled Reference Index (Offline)', type: 'local', location: this.bundledIndexPath }],
        installed: saved.installed || {},
        history: saved.history || {}
      };
    }
    const initial = {
      schema: 'retune.package-store.v1',
      indexes: [
        {
          id: 'bundled-reference',
          name: 'Bundled Reference Index (Offline)',
          type: 'local',
          location: this.bundledIndexPath
        }
      ],
      installed: {},
      history: {}
    };
    this._save(initial);
    return initial;
  }

  _save(state = this.state) {
    atomicWriteJson(this.statePath, state);
  }

  listIndexes() {
    return this.state.indexes.map((i) => ({ ...i }));
  }

  addIndex({ name, location }) {
    const cleanLoc = String(location || '').trim();
    if (!cleanLoc) throw new Error('Index location is required.');
    let type = 'local';
    if (/^https?:\/\//i.test(cleanLoc)) {
      const check = isSafeRepoOrIndexUrl(cleanLoc);
      if (!check.ok) throw new Error(check.error);
      type = 'remote';
    } else if (!fs.existsSync(cleanLoc)) {
      throw new Error(`Local index file not found: ${cleanLoc}`);
    }
    const id = `idx-${Date.now().toString(36)}`;
    const entry = {
      id,
      name: String(name || cleanLoc).trim().slice(0, 80),
      type,
      location: cleanLoc,
      addedAt: Date.now()
    };
    this.state.indexes.push(entry);
    this._save();
    return { ...entry };
  }

  async fetchIndexPackages(indexId, fetchImpl = globalThis.fetch) {
    const idx = this.state.indexes.find((i) => i.id === indexId) || this.state.indexes[0];
    if (!idx) return { ok: false, packages: [], error: 'No package index configured.' };

    let rawData = null;
    if (idx.type === 'local') {
      rawData = safeReadJson(idx.location);
      if (!rawData) return { ok: false, packages: [], error: 'Could not read local index JSON.' };
    } else {
      if (typeof fetchImpl !== 'function') {
        return { ok: false, packages: [], error: 'Fetch unavailable for remote index.' };
      }
      const res = await fetchImpl(idx.location, { headers: { Accept: 'application/json' } });
      if (!res.ok) {
        return { ok: false, packages: [], error: `Index HTTP ${res.status}` };
      }
      rawData = await res.json();
    }

    const pkgs = Array.isArray(rawData.packages) ? rawData.packages : [];
    return {
      ok: true,
      index: idx,
      packages: pkgs.map((p) => ({
        id: String(p.id || ''),
        name: String(p.name || p.id || 'Unnamed Package'),
        version: String(p.version || '1.0.0'),
        packageType: String(p.packageType || 'plugin'),
        author: String(p.author || 'Community'),
        license: String(p.license || 'MIT'),
        description: String(p.description || ''),
        supportedApps: Array.isArray(p.supportedApps) ? p.supportedApps : ['*'],
        permissions: Array.isArray(p.permissions) ? p.permissions : [],
        trustLevel: p.trustLevel || 'restricted-capability',
        sourceType: p.sourceType || 'local',
        sourceLocation: p.sourceLocation || '',
        sha256: p.sha256 || ''
      }))
    };
  }

  _resolveLocalSourcePath(sourcePath) {
    if (path.isAbsolute(sourcePath)) return sourcePath;
    return path.resolve(this.repoRoot, sourcePath);
  }

  /**
   * Validates and previews a local directory, local package file, or remote manifest
   * WITHOUT executing any code or mutating installed state.
   */
  async previewPackage(source, fetchImpl = globalThis.fetch) {
    if (!source) throw new Error('Package source is required.');

    if (typeof source === 'string' && /^https?:\/\//i.test(source.trim())) {
      const candidates = resolveGitRawManifestCandidates(source.trim());
      if (candidates.length === 0) {
        throw new Error('Blocked or invalid repository/package URL.');
      }
      if (typeof fetchImpl !== 'function') {
        throw new Error('Fetch unavailable.');
      }
      let manifest = null;
      let resolvedUrl = '';
      for (const candidate of candidates) {
        try {
          const res = await fetchImpl(candidate, { headers: { Accept: 'application/json' } });
          if (res.ok) {
            manifest = await res.json();
            resolvedUrl = candidate;
            break;
          }
        } catch {
          // try next candidate
        }
      }
      if (!manifest || typeof manifest !== 'object') {
        throw new Error('Could not fetch a valid retune-package.json or manifest.json from source.');
      }
      return this._formatPreview(manifest, {
        sourceType: 'remote',
        sourceLocation: resolvedUrl,
        audit: { ok: true, engine: 'remote-metadata-only', digest: manifest.sha256 || '', findings: [] }
      });
    }

    const rawPath = typeof source === 'string' ? source : source.sourceLocation;
    const localPath = this._resolveLocalSourcePath(rawPath);
    if (!fs.existsSync(localPath)) {
      throw new Error(`Package path not found: ${localPath}`);
    }
    const stat = fs.lstatSync(localPath);
    if (stat.isSymbolicLink()) {
      throw new Error('Top-level package symlink is not permitted.');
    }

    if (stat.isDirectory()) {
      const audit = auditPackageDirectory(localPath, MAX_PACKAGE_BYTES);
      const manifestPath = fs.existsSync(path.join(localPath, 'retune-package.json'))
        ? path.join(localPath, 'retune-package.json')
        : path.join(localPath, 'manifest.json');
      const manifest = safeReadJson(manifestPath);
      if (!manifest) {
        throw new Error('Directory lacks a valid manifest.json or retune-package.json.');
      }
      return this._formatPreview(manifest, {
        sourceType: 'local-dir',
        sourceLocation: localPath,
        audit
      });
    }

    if (stat.size > MAX_PACKAGE_BYTES) {
      throw new Error(`Package file exceeds ${MAX_PACKAGE_BYTES} byte limit.`);
    }
    const manifest = safeReadJson(localPath);
    if (!manifest) {
      throw new Error('Invalid JSON package file.');
    }
    const fileHash = hashFile(localPath);
    return this._formatPreview(manifest, {
      sourceType: 'local-file',
      sourceLocation: localPath,
      audit: {
        ok: fileHash.ok,
        engine: fileHash.engine,
        digest: fileHash.sha256,
        totalBytes: fileHash.bytes,
        fileCount: 1,
        findings: []
      }
    });
  }

  _formatPreview(manifest, { sourceType, sourceLocation, audit }) {
    const packageType = String(manifest.packageType || manifest.type || 'plugin');
    const isExecutable = packageType === 'plugin' || packageType === 'script' || packageType === 'adapter';
    const permissions = Array.isArray(manifest.permissions) ? manifest.permissions : [];
    const expectedSha = manifest.sha256 ? String(manifest.sha256).toLowerCase() : '';
    const actualSha = String(audit.digest || '').toLowerCase();
    const checksumMatches = !expectedSha || (actualSha && expectedSha === actualSha);

    const findings = [...(audit.findings || [])];
    if (!checksumMatches) {
      findings.push(`Integrity mismatch: expected ${expectedSha}, computed ${actualSha}`);
    }

    return {
      ok: Boolean(audit.ok && checksumMatches),
      schema: manifest.schema || PACKAGE_SCHEMA,
      id: String(manifest.id || '').trim() || 'unnamed-package',
      name: String(manifest.name || manifest.id || 'Unnamed Package').slice(0, 80),
      version: String(manifest.version || '1.0.0'),
      author: String(manifest.author || 'Unknown Author').slice(0, 80),
      license: String(manifest.license || 'Unspecified').slice(0, 40),
      description: String(manifest.description || '').slice(0, 300),
      packageType,
      isExecutable,
      requiresExplicitConsent: isExecutable || permissions.length > 0,
      supportedApps: Array.isArray(manifest.supportedApps || manifest.targetApps)
        ? (manifest.supportedApps || manifest.targetApps)
        : ['*'],
      permissions,
      trustLevel: manifest.trustLevel || (isExecutable ? 'restricted-capability' : 'declarative'),
      sourceType,
      sourceLocation,
      digest: actualSha,
      auditEngine: audit.engine || 'node-crypto',
      findings,
      integrityCaveat: INTEGRITY_CAVEAT
    };
  }

  async installPackage(source, options = {}) {
    const preview = await this.previewPackage(source, options.fetchImpl);
    if (!preview.ok) {
      throw new Error(`Package security/integrity audit failed: ${preview.findings.join('; ')}`);
    }
    if (preview.requiresExplicitConsent && options.explicitConsent !== true) {
      throw new Error(
        `Explicit user consent is required before installing executable package "${preview.name}" (${preview.packageType}).`
      );
    }
    if (preview.sourceType === 'remote' && options.allowRemoteMetadataOnly !== true) {
      throw new Error(
        'Remote Git manifests are preview-only until cloned/downloaded locally with verified integrity.'
      );
    }

    const pkgId = preview.id.replace(/[^a-zA-Z0-9._-]/g, '-');
    const destDir = path.join(this.installDir, pkgId, preview.version.replace(/[^a-zA-Z0-9._-]/g, '-'));
    fs.mkdirSync(destDir, { recursive: true });

    if (preview.sourceType === 'local-dir') {
      this._copyDirectorySafely(preview.sourceLocation, destDir);
    } else if (preview.sourceType === 'local-file') {
      fs.copyFileSync(preview.sourceLocation, path.join(destDir, path.basename(preview.sourceLocation)));
    }

    const prevInstalled = this.state.installed[pkgId];
    if (prevInstalled) {
      this.state.history[pkgId] = this.state.history[pkgId] || [];
      this.state.history[pkgId].unshift(prevInstalled);
      this.state.history[pkgId] = this.state.history[pkgId].slice(0, 5);
    }

    const record = {
      id: pkgId,
      name: preview.name,
      version: preview.version,
      pinnedVersion: options.pinnedVersion || preview.version,
      packageType: preview.packageType,
      author: preview.author,
      license: preview.license,
      supportedApps: preview.supportedApps,
      permissions: preview.permissions,
      trustLevel: preview.trustLevel,
      digest: preview.digest,
      installPath: destDir,
      installedAt: Date.now()
    };

    this.state.installed[pkgId] = record;
    this._save();
    return { ...record };
  }

  _copyDirectorySafely(srcRoot, destRoot) {
    const canonicalSrc = fs.realpathSync(srcRoot);
    const stack = [canonicalSrc];
    while (stack.length > 0) {
      const current = stack.pop();
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        const lstat = fs.lstatSync(full);
        if (lstat.isSymbolicLink()) {
          throw new Error(`Refusing to copy symlink: ${entry.name}`);
        }
        const rel = path.relative(canonicalSrc, full);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          throw new Error(`Blocked path traversal: ${rel}`);
        }
        const target = path.join(destRoot, rel);
        if (lstat.isDirectory()) {
          if (entry.name === '.git') continue;
          fs.mkdirSync(target, { recursive: true });
          stack.push(full);
        } else if (lstat.isFile()) {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(full, target);
        }
      }
    }
  }

  listInstalled() {
    return Object.values(this.state.installed).map((p) => ({
      ...p,
      canRollback: Boolean(this.state.history[p.id] && this.state.history[p.id].length > 0)
    }));
  }

  rollbackPackage(pkgId) {
    const hist = this.state.history[pkgId];
    if (!Array.isArray(hist) || hist.length === 0) {
      throw new Error(`No previous version available to roll back "${pkgId}".`);
    }
    const previous = hist.shift();
    if (!previous.installPath || !fs.existsSync(previous.installPath)) {
      throw new Error(`Previous version files for "${pkgId}" are missing on disk.`);
    }
    this.state.installed[pkgId] = previous;
    this._save();
    return { ...previous };
  }

  removePackage(pkgId) {
    delete this.state.installed[pkgId];
    delete this.state.history[pkgId];
    this._save();
    return true;
  }
}

module.exports = {
  PACKAGE_SCHEMA,
  MAX_PACKAGE_BYTES,
  INTEGRITY_CAVEAT,
  PackageDistributionManager,
  resolveGitRawManifestCandidates,
  isSafeRepoOrIndexUrl
};
