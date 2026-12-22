'use strict';

/**
 * Retune Chromium Extension Manager (src/core/chromium-extension-manager.js)
 *
 * Distinct from:
 * - Retune native SDK plugins & scripts (src/core/sdk-runtime.js)
 * - Retune's own external Chrome MV3 extension (manifest.json)
 *
 * Supports unpacking & validating third-party Chromium MV2 and MV3 extensions from:
 * - Unpacked extension directories
 * - .zip archives (Zip Slip, symlink, and size-bomb hardened)
 * - .crx packages (CRX2 & CRX3 binary headers wrapping ZIP payload)
 *
 * All extensions default to disabled and require explicit per-app / per-session
 * authorization before any script, background worker, or webRequest hook runs.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 60 * 1024 * 1024;
const MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024;
const MAX_ENTRY_COUNT = 1500;

const UNSUPPORTED_PERMISSIONS = new Set([
  'debugger',
  'proxy',
  'nativeMessaging',
  'identity',
  'declarativeNetRequest',
  'declarativeNetRequestWithHostAccess',
  'declarativeNetRequestFeedback',
  'tabCapture',
  'desktopCapture',
  'management',
  'history',
  'bookmarks',
  'downloads',
  'browsingData',
  'vpnProvider',
  'enterprise.deviceAttributes'
]);

const EMULATED_PERMISSIONS = new Set([
  'tabs',
  'activeTab',
  'alarms',
  'contextMenus',
  'webRequest',
  'webRequestBlocking',
  'webNavigation',
  'privacy',
  'cookies',
  'notifications'
]);

const SUPPORTED_DIRECT_PERMISSIONS = new Set(['storage', 'scripting', 'unlimitedStorage']);

function sanitizeRelPath(rel) {
  if (!rel || typeof rel !== 'string') return null;
  const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('\0') || clean.includes(':')) return null;
  const parts = clean.split('/').filter(Boolean);
  if (parts.some((p) => p === '..' || p === '.')) return null;
  return parts.join('/');
}

function makeExtId(name, sourceHint = '') {
  const hash = crypto
    .createHash('sha256')
    .update(`${name}:${sourceHint}:${Date.now()}:${Math.random()}`)
    .digest('hex')
    .slice(0, 16);
  const slug = String(name || 'ext')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20) || 'ext';
  return `crx-${slug}-${hash.slice(0, 8)}`;
}

/**
 * Extracts embedded ZIP buffer from a CRX2 or CRX3 buffer, or passes a raw ZIP buffer through.
 */
function unwrapCrxOrZipBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) {
    throw new Error('Archive buffer is empty or corrupt.');
  }
  if (buf.length > MAX_ARCHIVE_BYTES) {
    throw new Error(`Extension archive exceeds ${MAX_ARCHIVE_BYTES} bytes limit.`);
  }
  // ZIP signature PK\x03\x04
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return buf;
  }
  // CRX magic "Cr24"
  if (buf[0] === 0x43 && buf[1] === 0x72 && buf[2] === 0x32 && buf[3] === 0x34) {
    const version = buf.readUInt32LE(4);
    if (version === 2) {
      const pubKeyLen = buf.readUInt32LE(8);
      const sigLen = buf.readUInt32LE(12);
      const offset = 16 + pubKeyLen + sigLen;
      if (offset >= buf.length) throw new Error('Invalid CRX2 header length.');
      return buf.subarray(offset);
    }
    if (version === 3) {
      const headerLen = buf.readUInt32LE(8);
      const offset = 12 + headerLen;
      if (offset >= buf.length) throw new Error('Invalid CRX3 header length.');
      return buf.subarray(offset);
    }
    throw new Error(`Unsupported CRX format version: ${version}`);
  }
  throw new Error('Unrecognized extension archive format (expected .zip or .crx).');
}

/**
 * Pure-Node ZIP extractor hardened against Zip Slip traversal, symlinks, and decompression bombs.
 */
function safeExtractZipBuffer(zipBuf, destDir) {
  // Locate End of Central Directory (PK\x05\x06) searching backward within trailing 64KB
  const minOff = Math.max(0, zipBuf.length - 65558);
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= minOff; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Corrupt ZIP archive: missing End of Central Directory.');
  }

  const entryCount = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  if (entryCount > MAX_ENTRY_COUNT) {
    throw new Error(`Archive contains too many entries (${entryCount} > ${MAX_ENTRY_COUNT}).`);
  }

  let cursor = cdOffset;
  let totalWritten = 0;
  fs.mkdirSync(destDir, { recursive: true });
  const realDest = fs.realpathSync(destDir);

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > zipBuf.length || zipBuf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Corrupt ZIP Central Directory entry.');
    }
    const method = zipBuf.readUInt16LE(cursor + 10);
    const compSize = zipBuf.readUInt32LE(cursor + 20);
    const uncompSize = zipBuf.readUInt32LE(cursor + 24);
    const nameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const extAttrs = zipBuf.readUInt32LE(cursor + 38);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);

    const rawName = zipBuf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    // Symlink rejection via POSIX mode bits in external attributes
    const unixMode = (extAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error(`Security rejection: symlink entry "${rawName}" inside extension archive.`);
    }

    // Skip empty directory entries cleanly after path check
    const isDir = rawName.endsWith('/');
    const cleanRel = sanitizeRelPath(isDir ? rawName.slice(0, -1) : rawName);
    if (!cleanRel) {
      if (rawName === '/' || rawName === './') continue;
      throw new Error(`Security rejection: unsafe archive path "${rawName}".`);
    }

    if (uncompSize > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`Entry "${cleanRel}" exceeds single-file cap.`);
    }
    totalWritten += uncompSize;
    if (totalWritten > MAX_EXTRACTED_BYTES) {
      throw new Error('Archive exceeds maximum extracted payload limit.');
    }

    const outPath = path.resolve(realDest, cleanRel);
    if (!outPath.startsWith(realDest + path.sep) && outPath !== realDest) {
      throw new Error(`Security rejection: Zip Slip traversal in "${rawName}".`);
    }

    if (isDir) {
      fs.mkdirSync(outPath, { recursive: true });
      continue;
    }

    // Read local file header
    if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Corrupt local file header for "${cleanRel}".`);
    }
    const lfNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const lfExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lfNameLen + lfExtraLen;
    const compData = zipBuf.subarray(dataStart, dataStart + compSize);

    let fileData;
    if (method === 0) {
      fileData = compData;
    } else if (method === 8) {
      fileData = zlib.inflateRawSync(compData);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${cleanRel}".`);
    }

    if (fileData.length > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`Decompressed file "${cleanRel}" exceeds safety cap.`);
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, fileData);
  }
}

function copyDirVerified(srcDir, destDir, state = { totalBytes: 0, count: 0 }) {
  const realSrcRoot = fs.realpathSync(srcDir);
  fs.mkdirSync(destDir, { recursive: true });

  const walk = (curSrc, curDest) => {
    const entries = fs.readdirSync(curSrc, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.isSymbolicLink()) {
        throw new Error(`Security rejection: symlink "${ent.name}" inside extension directory.`);
      }
      if (++state.count > MAX_ENTRY_COUNT) {
        throw new Error('Extension directory exceeds maximum file count.');
      }
      const nextSrc = path.join(curSrc, ent.name);
      const realSrc = fs.realpathSync(nextSrc);
      if (!realSrc.startsWith(realSrcRoot + path.sep) && realSrc !== realSrcRoot) {
        throw new Error(`Security rejection: path escape "${ent.name}".`);
      }
      const nextDest = path.join(curDest, ent.name);
      if (ent.isDirectory()) {
        fs.mkdirSync(nextDest, { recursive: true });
        walk(nextSrc, nextDest);
      } else if (ent.isFile()) {
        const stat = fs.statSync(nextSrc);
        if (stat.size > MAX_SINGLE_FILE_BYTES) {
          throw new Error(`File "${ent.name}" exceeds single-file cap.`);
        }
        state.totalBytes += stat.size;
        if (state.totalBytes > MAX_EXTRACTED_BYTES) {
          throw new Error('Extension exceeds maximum size cap.');
        }
        fs.copyFileSync(nextSrc, nextDest);
      }
    }
  };
  walk(realSrcRoot, destDir);
}

function matchUrlPattern(pattern, targetUrl) {
  if (!pattern || !targetUrl) return false;
  if (pattern === '<all_urls>') {
    return /^https?:\/\//i.test(targetUrl);
  }
  const match = String(pattern).match(/^(\*|http|https):\/\/([^/]+)(\/.*)$/i);
  if (!match) return false;
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return false;
  }
  const [, schemePat, hostPat, pathPat] = match;
  const proto = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (schemePat === '*') {
    if (proto !== 'http' && proto !== 'https') return false;
  } else if (schemePat.toLowerCase() !== proto) {
    return false;
  }

  const targetHost = parsed.hostname.toLowerCase();
  const hostNoPort = hostPat.split(':')[0].toLowerCase();
  if (hostNoPort !== '*') {
    if (hostNoPort.startsWith('*.')) {
      const domain = hostNoPort.slice(2);
      if (targetHost !== domain && !targetHost.endsWith(`.${domain}`)) return false;
    } else if (targetHost !== hostNoPort) {
      return false;
    }
  }

  const escapedPath = pathPat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  const fullPath = `${parsed.pathname}${parsed.search}`;
  return new RegExp(`^${escapedPath}$`).test(fullPath);
}

function analyzeManifest(manifest) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('Extension manifest.json must be a JSON object.');
  }
  const mv = Number(manifest.manifest_version);
  if (mv !== 2 && mv !== 3) {
    throw new Error(`Unsupported manifest_version "${manifest.manifest_version}". Expected 2 or 3.`);
  }
  const name = String(manifest.name || '').trim();
  if (!name) {
    throw new Error('Extension manifest.json is missing required "name" field.');
  }

  const rawPerms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  const hostPerms = [];
  const apiPerms = [];
  for (const p of rawPerms) {
    if (typeof p !== 'string') continue;
    if (p === '<all_urls>' || p.includes('://')) hostPerms.push(p);
    else apiPerms.push(p);
  }
  if (Array.isArray(manifest.host_permissions)) {
    for (const h of manifest.host_permissions) {
      if (typeof h === 'string') hostPerms.push(h);
    }
  }

  const supportedApis = [];
  const emulatedApis = [];
  const unsupportedPermissions = [];
  for (const p of apiPerms) {
    if (UNSUPPORTED_PERMISSIONS.has(p)) unsupportedPermissions.push(p);
    else if (EMULATED_PERMISSIONS.has(p)) emulatedApis.push(p);
    else if (SUPPORTED_DIRECT_PERMISSIONS.has(p)) supportedApis.push(p);
    else unsupportedPermissions.push(p);
  }

  const actionObj = manifest.action || manifest.browser_action || null;
  const optionsPage = manifest.options_ui?.page || manifest.options_page || null;
  const bg = manifest.background || null;

  let backgroundType = 'none';
  if (mv === 3 && bg?.service_worker) backgroundType = 'mv3-service-worker';
  else if (mv === 2 && Array.isArray(bg?.scripts) && bg.scripts.length > 0) backgroundType = 'mv2-scripts';
  else if (mv === 2 && bg?.page) backgroundType = 'mv2-page';

  const contentScripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  const riskLevel =
    hostPerms.some((h) => h === '<all_urls>' || h.includes('*://*/*')) ||
    apiPerms.includes('webRequest') ||
    apiPerms.includes('webRequestBlocking')
      ? 'elevated'
      : 'standard';

  const readonlyApis = apiPerms.includes('privacy') ? ['privacy (read-only)'] : [];
  const baseNotes =
    unsupportedPermissions.length > 0
      ? `Unsupported Chromium APIs ignored safely: ${unsupportedPermissions.join(', ')}`
      : mv === 2
      ? 'MV2 background, content scripts, browser_action, storage, webNavigation, and scoped webRequest supported.'
      : 'MV3 service_worker, content scripts, action, storage, webNavigation, and host_permissions supported.';

  return {
    manifestVersion: mv,
    name: name.slice(0, 80),
    shortName: String(manifest.short_name || name).trim().slice(0, 18),
    version: String(manifest.version || '1.0.0').slice(0, 32),
    description: String(manifest.description || '').slice(0, 240),
    backgroundType,
    hasAction: Boolean(actionObj),
    popupPage: actionObj?.default_popup ? sanitizeRelPath(actionObj.default_popup) : null,
    actionTitle: String(actionObj?.default_title || name).slice(0, 80),
    hasOptions: Boolean(optionsPage),
    optionsPage: optionsPage ? sanitizeRelPath(optionsPage) : null,
    contentScriptsCount: contentScripts.length,
    hostPermissions: hostPerms,
    compatibility: {
      manifestVersion: mv,
      supportedApis: ['runtime.sendMessage', 'runtime.getManifest', 'runtime.getURL', ...supportedApis],
      emulatedApis,
      readonlyApis,
      unsupportedPermissions,
      riskLevel,
      notes: apiPerms.includes('privacy')
        ? `${baseNotes} chrome.privacy reads session defaults (writes isolated).`
        : baseNotes
    }
  };
}

class ChromiumExtensionManager {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.extensionsDir = path.join(userDataDir, 'chromium-extensions');
    this.storageDir = path.join(userDataDir, 'chromium-ext-storage');
    this.registryFile = path.join(userDataDir, 'retune-chromium-extensions.json');
    fs.mkdirSync(this.extensionsDir, { recursive: true });
    fs.mkdirSync(this.storageDir, { recursive: true });
    this.extensions = this._load();
    this.badgeState = new Map(); // extId -> { text, color, title }
  }

  _normalizeRecord(e) {
    if (!e || !e.id || !e.installPath || !fs.existsSync(e.installPath)) return null;
    const manifest = this.getManifest ? safeReadJson(path.join(e.installPath, 'manifest.json')) : null;
    const freshCompat = manifest ? analyzeManifest(manifest).compatibility : e.compatibility;
    return {
      ...e,
      compatibility: freshCompat || e.compatibility,
      enabled: Boolean(e.enabled),
      accessMode: e.accessMode === 'all-except' ? 'all-except' : 'selected-apps',
      allowedAppIds: Array.isArray(e.allowedAppIds)
        ? Array.from(new Set(e.allowedAppIds.filter((id) => typeof id === 'string' && id.trim())))
        : [],
      disabledAppIds: Array.isArray(e.disabledAppIds)
        ? Array.from(new Set(e.disabledAppIds.filter((id) => typeof id === 'string' && id.trim())))
        : []
    };
  }

  _load() {
    const saved = safeReadJson(this.registryFile);
    if (saved && Array.isArray(saved.extensions)) {
      return saved.extensions.map((e) => this._normalizeRecord(e)).filter(Boolean);
    }
    return [];
  }

  _save() {
    atomicWriteJson(this.registryFile, {
      schema: 'retune.crx.v2',
      extensions: this.extensions
    });
  }

  listExtensions() {
    return this.extensions.map((ext) => {
      const badge = this.badgeState.get(ext.id);
      return {
        ...ext,
        badgeText: badge?.text || '',
        badgeColor: badge?.color || ''
      };
    });
  }

  getExtension(extId) {
    const ext = this.extensions.find((e) => e.id === extId);
    return ext ? { ...ext } : null;
  }

  getManifest(extId) {
    const ext = this.extensions.find((e) => e.id === extId);
    if (!ext) return null;
    return safeReadJson(path.join(ext.installPath, 'manifest.json'));
  }

  installFromDirectory(sourceDir, opts = {}) {
    if (!sourceDir || !fs.existsSync(sourceDir)) {
      throw new Error('Extension directory does not exist.');
    }
    const manifestPath = path.join(sourceDir, 'manifest.json');
    const manifest = safeReadJson(manifestPath);
    const meta = analyzeManifest(manifest);
    const extId = opts.id || makeExtId(meta.name, sourceDir);
    const destDir = path.join(this.extensionsDir, extId);

    fs.rmSync(destDir, { recursive: true, force: true });
    try {
      copyDirVerified(sourceDir, destDir);
    } catch (err) {
      fs.rmSync(destDir, { recursive: true, force: true });
      throw err;
    }

    return this._registerInstalled(extId, destDir, meta, 'unpacked', opts);
  }

  installFromArchive(archivePath, opts = {}) {
    if (!archivePath || !fs.existsSync(archivePath)) {
      throw new Error('Extension archive does not exist.');
    }
    const stat = fs.statSync(archivePath);
    if (stat.size > MAX_ARCHIVE_BYTES) {
      throw new Error('Extension archive exceeds maximum size limit.');
    }
    const rawBuf = fs.readFileSync(archivePath);
    const zipBuf = unwrapCrxOrZipBuffer(rawBuf);
    const stagingDir = path.join(this.extensionsDir, `.staging-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);

    try {
      safeExtractZipBuffer(zipBuf, stagingDir);
      const manifest = safeReadJson(path.join(stagingDir, 'manifest.json'));
      const meta = analyzeManifest(manifest);
      const extId = opts.id || makeExtId(meta.name, archivePath);
      const destDir = path.join(this.extensionsDir, extId);
      fs.rmSync(destDir, { recursive: true, force: true });
      fs.renameSync(stagingDir, destDir);
      return this._registerInstalled(extId, destDir, meta, path.extname(archivePath).toLowerCase() || '.zip', opts);
    } catch (err) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      throw err;
    }
  }

  _registerInstalled(extId, installPath, meta, sourceType, opts = {}) {
    const existingIdx = this.extensions.findIndex((e) => e.id === extId);
    const record = {
      id: extId,
      name: meta.name,
      shortName: meta.shortName,
      version: meta.version,
      description: meta.description,
      manifestVersion: meta.manifestVersion,
      backgroundType: meta.backgroundType,
      hasAction: meta.hasAction,
      popupPage: meta.popupPage,
      actionTitle: meta.actionTitle,
      hasOptions: meta.hasOptions,
      optionsPage: meta.optionsPage,
      hostPermissions: meta.hostPermissions,
      compatibility: meta.compatibility,
      installPath,
      sourceType,
      enabled: Boolean(opts.enabled === true && ((Array.isArray(opts.allowedAppIds) && opts.allowedAppIds.length > 0) || opts.accessMode === 'all-except')),
      accessMode: opts.accessMode === 'all-except' ? 'all-except' : 'selected-apps',
      allowedAppIds: Array.isArray(opts.allowedAppIds) ? Array.from(new Set(opts.allowedAppIds)) : [],
      disabledAppIds: Array.isArray(opts.disabledAppIds) ? Array.from(new Set(opts.disabledAppIds)) : [],
      installedAt: Date.now()
    };

    if (existingIdx >= 0) this.extensions[existingIdx] = record;
    else this.extensions.push(record);
    this._save();
    return { ...record };
  }

  setEnabled(extId, flag) {
    const idx = this.extensions.findIndex((e) => e.id === extId);
    if (idx === -1) throw new Error(`Unknown extension: ${extId}`);
    this.extensions[idx] = { ...this.extensions[idx], enabled: Boolean(flag) };
    this._save();
    return { ...this.extensions[idx] };
  }

  setAccessMode(extId, accessMode = 'selected-apps') {
    const idx = this.extensions.findIndex((e) => e.id === extId);
    if (idx === -1) throw new Error(`Unknown extension: ${extId}`);
    const mode = accessMode === 'all-except' ? 'all-except' : 'selected-apps';
    this.extensions[idx] = { ...this.extensions[idx], accessMode: mode };
    this._save();
    return { ...this.extensions[idx] };
  }

  grantAppAccess(extId, appId) {
    const idx = this.extensions.findIndex((e) => e.id === extId);
    if (idx === -1) throw new Error(`Unknown extension: ${extId}`);
    if (!appId || typeof appId !== 'string') return { ...this.extensions[idx] };
    const ext = this.extensions[idx];
    const allowedAppIds = Array.from(new Set([...(ext.allowedAppIds || []), appId]));
    const disabledAppIds = (ext.disabledAppIds || []).filter((id) => id !== appId);
    this.extensions[idx] = { ...ext, allowedAppIds, disabledAppIds };
    this._save();
    return { ...this.extensions[idx] };
  }

  revokeAppAccess(extId, appId) {
    const idx = this.extensions.findIndex((e) => e.id === extId);
    if (idx === -1) throw new Error(`Unknown extension: ${extId}`);
    const ext = this.extensions[idx];
    const allowedAppIds = (ext.allowedAppIds || []).filter((id) => id !== appId);
    this.extensions[idx] = { ...ext, allowedAppIds };
    this._save();
    return { ...this.extensions[idx] };
  }

  setAppDisabled(extId, appId, disabled) {
    const idx = this.extensions.findIndex((e) => e.id === extId);
    if (idx === -1) throw new Error(`Unknown extension: ${extId}`);
    if (!appId || typeof appId !== 'string') return { ...this.extensions[idx] };
    const ext = this.extensions[idx];
    // Never silently add to allowedAppIds when un-excluding! Preserve deny-by-default.
    const nextDisabled = disabled
      ? Array.from(new Set([...(ext.disabledAppIds || []), appId]))
      : (ext.disabledAppIds || []).filter((id) => id !== appId);
    this.extensions[idx] = { ...ext, disabledAppIds: nextDisabled };
    this._save();
    return { ...this.extensions[idx] };
  }

  setAppAssignment(extId, allowedAppIds = []) {
    const idx = this.extensions.findIndex((e) => e.id === extId);
    if (idx === -1) throw new Error(`Unknown extension: ${extId}`);
    const clean = Array.isArray(allowedAppIds)
      ? Array.from(new Set(allowedAppIds.filter((id) => typeof id === 'string' && id.trim())))
      : [];
    // Clear disabled exclusions only for explicitly newly assigned apps? No, keep disabledAppIds explicit unless toggled!
    this.extensions[idx] = { ...this.extensions[idx], allowedAppIds: clean };
    this._save();
    return { ...this.extensions[idx] };
  }

  getEffectiveAppStatus(extOrId, appId) {
    const ext = typeof extOrId === 'string' ? this.extensions.find((e) => e.id === extOrId) : extOrId;
    if (!ext) {
      return {
        status: 'not-authorized',
        globallyEnabled: false,
        authorizedOnApp: false,
        excludedOnApp: false,
        activeOnApp: false
      };
    }
    const excludedOnApp = Boolean(appId && Array.isArray(ext.disabledAppIds) && ext.disabledAppIds.includes(appId));
    const authorizedOnApp = Boolean(
      appId && (ext.accessMode === 'all-except' || (Array.isArray(ext.allowedAppIds) && ext.allowedAppIds.includes(appId)))
    );
    const globallyEnabled = Boolean(ext.enabled);
    if (!globallyEnabled) {
      return {
        status: 'disabled-globally',
        globallyEnabled: false,
        authorizedOnApp,
        excludedOnApp,
        activeOnApp: false
      };
    }
    if (excludedOnApp) {
      return {
        status: 'excluded-on-app',
        globallyEnabled: true,
        authorizedOnApp,
        excludedOnApp: true,
        activeOnApp: false
      };
    }
    if (authorizedOnApp) {
      return {
        status: 'active-on-app',
        globallyEnabled: true,
        authorizedOnApp: true,
        excludedOnApp: false,
        activeOnApp: true
      };
    }
    return {
      status: 'not-authorized',
      globallyEnabled: true,
      authorizedOnApp: false,
      excludedOnApp: false,
      activeOnApp: false
    };
  }

  removeExtension(extId) {
    const idx = this.extensions.findIndex((e) => e.id === extId);
    if (idx === -1) return false;
    const [removed] = this.extensions.splice(idx, 1);
    this.badgeState.delete(extId);
    if (removed?.installPath) {
      fs.rmSync(removed.installPath, { recursive: true, force: true });
    }
    fs.rmSync(path.join(this.storageDir, `${extId}.json`), { force: true });
    this._save();
    return true;
  }

  isExtensionAuthorizedForApp(extId, appId) {
    return this.getEffectiveAppStatus(extId, appId).activeOnApp;
  }

  getContentScriptsForContext({ appId, url, safeMode = false }) {
    if (safeMode || !appId || !url) return [];
    const results = [];

    for (const ext of this.extensions) {
      if (!this.isExtensionAuthorizedForApp(ext.id, appId)) continue;

      const manifest = this.getManifest(ext.id);
      if (!manifest || !Array.isArray(manifest.content_scripts)) continue;

      const matchedScripts = [];
      for (const cs of manifest.content_scripts) {
        const matches = Array.isArray(cs.matches) ? cs.matches : [];
        const excludes = Array.isArray(cs.exclude_matches) ? cs.exclude_matches : [];
        const isMatch = matches.some((pat) => matchUrlPattern(pat, url));
        const isExcluded = excludes.some((pat) => matchUrlPattern(pat, url));
        if (!isMatch || isExcluded) continue;

        const css = [];
        for (const relCss of cs.css || []) {
          const clean = sanitizeRelPath(relCss);
          if (!clean) continue;
          const abs = path.resolve(ext.installPath, clean);
          if (abs.startsWith(path.resolve(ext.installPath)) && fs.existsSync(abs)) {
            css.push(fs.readFileSync(abs, 'utf8'));
          }
        }

        const js = [];
        for (const relJs of cs.js || []) {
          const clean = sanitizeRelPath(relJs);
          if (!clean) continue;
          const abs = path.resolve(ext.installPath, clean);
          if (abs.startsWith(path.resolve(ext.installPath)) && fs.existsSync(abs)) {
            js.push({ path: clean, code: fs.readFileSync(abs, 'utf8') });
          }
        }

        matchedScripts.push({
          runAt: cs.run_at || 'document_idle',
          css,
          js
        });
      }

      if (matchedScripts.length > 0) {
        results.push({
          extId: ext.id,
          name: ext.name,
          manifest,
          scripts: matchedScripts
        });
      }
    }

    return results;
  }

  getI18nMessage(extId, key) {
    const ext = this.extensions.find((e) => e.id === extId);
    if (!ext) return '';
    const manifest = this.getManifest(extId);
    const locale = manifest?.default_locale || 'en';
    const msgPath = path.join(ext.installPath, '_locales', locale, 'messages.json');
    const data = safeReadJson(msgPath);
    return data?.[key]?.message || '';
  }

  // --- Scoped chrome.storage.local / sync Persistence ---
  _readStorageFile(extId) {
    const f = path.join(this.storageDir, `${extId}.json`);
    const data = safeReadJson(f);
    if (data && typeof data === 'object') {
      return { local: data.local || {}, sync: data.sync || {} };
    }
    return { local: {}, sync: {} };
  }

  _writeStorageFile(extId, data) {
    atomicWriteJson(path.join(this.storageDir, `${extId}.json`), data);
  }

  storageGet(extId, area = 'local', keys = null) {
    const bucket = this._readStorageFile(extId)[area === 'sync' ? 'sync' : 'local'];
    if (keys === null || keys === undefined) {
      return JSON.parse(JSON.stringify(bucket));
    }
    if (typeof keys === 'string') {
      return bucket[keys] !== undefined ? { [keys]: bucket[keys] } : {};
    }
    if (Array.isArray(keys)) {
      const out = {};
      for (const k of keys) {
        if (bucket[k] !== undefined) out[k] = bucket[k];
      }
      return out;
    }
    if (typeof keys === 'object') {
      const out = {};
      for (const [k, defVal] of Object.entries(keys)) {
        out[k] = bucket[k] !== undefined ? bucket[k] : defVal;
      }
      return out;
    }
    return {};
  }

  storageSet(extId, area = 'local', items = {}) {
    const storeKey = area === 'sync' ? 'sync' : 'local';
    const full = this._readStorageFile(extId);
    const changes = {};
    for (const [k, newVal] of Object.entries(items || {})) {
      const oldVal = full[storeKey][k];
      full[storeKey][k] = newVal;
      changes[k] = { oldValue: oldVal, newValue: newVal };
    }
    this._writeStorageFile(extId, full);
    return changes;
  }

  storageRemove(extId, area = 'local', keys = []) {
    const storeKey = area === 'sync' ? 'sync' : 'local';
    const full = this._readStorageFile(extId);
    const list = Array.isArray(keys) ? keys : [keys];
    const changes = {};
    for (const k of list) {
      if (k in full[storeKey]) {
        changes[k] = { oldValue: full[storeKey][k] };
        delete full[storeKey][k];
      }
    }
    this._writeStorageFile(extId, full);
    return changes;
  }

  storageClear(extId, area = 'local') {
    const storeKey = area === 'sync' ? 'sync' : 'local';
    const full = this._readStorageFile(extId);
    const changes = {};
    for (const [k, oldVal] of Object.entries(full[storeKey])) {
      changes[k] = { oldValue: oldVal };
    }
    full[storeKey] = {};
    this._writeStorageFile(extId, full);
    return changes;
  }

  setBadge(extId, badgePatch = {}) {
    const cur = this.badgeState.get(extId) || { text: '', color: '#00E5FF', title: '' };
    const next = {
      text: badgePatch.text !== undefined ? String(badgePatch.text).slice(0, 6) : cur.text,
      color: badgePatch.color !== undefined ? String(badgePatch.color) : cur.color,
      title: badgePatch.title !== undefined ? String(badgePatch.title) : cur.title
    };
    this.badgeState.set(extId, next);
    return next;
  }
}

module.exports = {
  ChromiumExtensionManager,
  analyzeManifest,
  matchUrlPattern,
  sanitizeRelPath,
  unwrapCrxOrZipBuffer,
  safeExtractZipBuffer
};
