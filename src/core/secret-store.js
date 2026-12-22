'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Local OS Secret Store (src/core/secret-store.js)
 *
 * Encrypts optional GitHub publishing tokens using Electron `safeStorage`
 * (Windows DPAPI / macOS Keychain / libsecret). Falls back to memory-only or
 * process-isolated test storage in non-Electron headless Node unit tests.
 * Never exposes plaintext secrets in public logs, profile manifests, or exports.
 */
class RetuneSecretStore {
  constructor(userDataDir, options = {}) {
    this.userDataDir = userDataDir;
    this.filePath = path.join(userDataDir, 'retune-secrets.json');
    this.safeStorage = options.safeStorage || this._tryRequireSafeStorage();
    this.memoryCache = new Map();
    this._ensureLoaded();
  }

  _tryRequireSafeStorage() {
    try {
      const electron = require('electron');
      return electron?.safeStorage || null;
    } catch {
      return null;
    }
  }

  _canUseOsEncryption() {
    try {
      return Boolean(this.safeStorage && typeof this.safeStorage.isEncryptionAvailable === 'function' && this.safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  _readDisk() {
    try {
      if (!fs.existsSync(this.filePath)) return { version: 1, entries: {} };
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return parsed && typeof parsed === 'object' ? { version: 1, entries: parsed.entries || {} } : { version: 1, entries: {} };
    } catch {
      return { version: 1, entries: {} };
    }
  }

  _writeDisk(data) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  _ensureLoaded() {
    const store = this._readDisk();
    for (const [k, rec] of Object.entries(store.entries || {})) {
      if (rec?.encoding === 'safeStorage-base64' && this._canUseOsEncryption()) {
        try {
          const dec = this.safeStorage.decryptString(Buffer.from(rec.cipher, 'base64'));
          this.memoryCache.set(k, dec);
        } catch {
          // ignore unreadable entry from another OS user/machine
        }
      }
    }
  }

  setToken(key, value) {
    const cleanKey = String(key || '').trim();
    const cleanVal = String(value || '').trim();
    if (!cleanKey || !cleanVal) {
      throw new Error('Secret key and token value are required.');
    }
    this.memoryCache.set(cleanKey, cleanVal);
    const store = this._readDisk();
    if (this._canUseOsEncryption()) {
      const cipherBuf = this.safeStorage.encryptString(cleanVal);
      store.entries[cleanKey] = {
        encoding: 'safeStorage-base64',
        cipher: cipherBuf.toString('base64'),
        updatedAt: new Date().toISOString()
      };
      this._writeDisk(store);
      return { ok: true, osEncrypted: true };
    }
    return { ok: true, osEncrypted: false, memoryOnly: true };
  }

  getToken(key) {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) return '';
    return this.memoryCache.get(cleanKey) || '';
  }

  hasToken(key) {
    return Boolean(this.getToken(key));
  }

  clearToken(key) {
    const cleanKey = String(key || '').trim();
    this.memoryCache.delete(cleanKey);
    const store = this._readDisk();
    if (store.entries[cleanKey]) {
      delete store.entries[cleanKey];
      this._writeDisk(store);
    }
    return true;
  }

  getRedactedStatus(key) {
    const token = this.getToken(key);
    return {
      configured: Boolean(token),
      osEncryptionAvailable: this._canUseOsEncryption(),
      maskedPreview: token ? `${token.slice(0, 4)}…${token.slice(-4)}` : ''
    };
  }
}

module.exports = {
  RetuneSecretStore
};
