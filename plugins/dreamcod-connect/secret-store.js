'use strict';

const fs = require('fs');
const path = require('path');
const { validateServerBaseUrl } = require('../../src/plugins/playback-types');

const ENCRYPTED_PREFIX = 'DCSC1:';

function getElectronSafeStorage() {
  try {
    const electron = require('electron');
    return electron?.safeStorage || null;
  } catch {
    return null;
  }
}

/**
 * Main-process-only credential store backed by Electron safeStorage (DPAPI / Keychain / libsecret).
 * Never exposes accessToken or refreshToken to renderer storage, logs, or exported configs.
 */
class DreamcodSecretStore {
  constructor(options = {}) {
    this.filePath = path.join(options.userDataDir, 'dreamcod-connect-secrets.bin');
    this.safeStorage = options.safeStorage !== undefined ? options.safeStorage : getElectronSafeStorage();
    this.data = this._readFromDisk();
  }

  isOsEncryptionAvailable() {
    try {
      return Boolean(this.safeStorage && typeof this.safeStorage.isEncryptionAvailable === 'function' && this.safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  _emptyStore() {
    return {
      version: 1,
      activeAccountId: null,
      localRpcTokens: {},
      accounts: {}
    };
  }

  _readFromDisk() {
    try {
      if (!fs.existsSync(this.filePath)) {
        return this._emptyStore();
      }
      const rawBuf = fs.readFileSync(this.filePath);
      if (!rawBuf || rawBuf.length === 0) {
        return this._emptyStore();
      }
      const text = rawBuf.toString('utf8');
      let jsonStr;
      if (text.startsWith(ENCRYPTED_PREFIX)) {
        if (!this.isOsEncryptionAvailable()) {
          return this._emptyStore();
        }
        const payloadBuf = Buffer.from(text.slice(ENCRYPTED_PREFIX.length), 'base64');
        jsonStr = this.safeStorage.decryptString(payloadBuf);
      } else {
        jsonStr = text;
      }
      const parsed = JSON.parse(jsonStr);
      if (!parsed || typeof parsed !== 'object' || typeof parsed.accounts !== 'object') {
        return this._emptyStore();
      }
      return {
        version: 1,
        activeAccountId: typeof parsed.activeAccountId === 'string' ? parsed.activeAccountId : null,
        localRpcTokens:
          parsed.localRpcTokens && typeof parsed.localRpcTokens === 'object'
            ? parsed.localRpcTokens
            : {},
        accounts: parsed.accounts || {}
      };
    } catch {
      return this._emptyStore();
    }
  }

  _writeToDisk() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const jsonStr = JSON.stringify(this.data);
    let content;
    if (this.isOsEncryptionAvailable()) {
      const encrypted = this.safeStorage.encryptString(jsonStr);
      content = `${ENCRYPTED_PREFIX}${Buffer.from(encrypted).toString('base64')}`;
    } else {
      content = jsonStr;
    }
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  getEncryptionStatus() {
    return this.isOsEncryptionAvailable() ? 'os-keychain' : 'restricted-file';
  }

  saveAccount({ baseUrl, clientId, tokens, actor }) {
    const actorId = String(actor?.id || tokens?.actor?.id || '').trim();
    if (!actorId) {
      throw new Error('Authorized Dreamcod account ID is missing.');
    }
    const scopes = typeof tokens?.scope === 'string'
      ? tokens.scope.split(/\s+/).map((s) => s.trim()).filter(Boolean)
      : Array.isArray(actor?.scopes)
        ? actor.scopes
        : [];

    const existing = this.data.accounts[actorId] || {};
    this.data.accounts[actorId] = {
      accountId: actorId,
      username: actor?.username || tokens?.actor?.username || existing.username || actorId,
      nickname: actor?.nickname || tokens?.actor?.nickname || actor?.username || existing.nickname || actorId,
      picture: actor?.picture ?? existing.picture ?? null,
      baseUrl,
      clientId,
      scopes,
      tokens: {
        accessToken: String(tokens.accessToken),
        ...(tokens.refreshToken ? { refreshToken: String(tokens.refreshToken) } : {}),
        expiresAtMs: Number(tokens.expiresAtMs) || Date.now() + 7200_000,
        ...(tokens.scope ? { scope: String(tokens.scope) } : {}),
        ...(tokens.wsUrl ? { wsUrl: String(tokens.wsUrl) } : {}),
        ...(tokens.actor ? { actor: tokens.actor } : {})
      },
      status: 'active',
      revokedReason: null,
      updatedAtMs: Date.now()
    };
    this.data.activeAccountId = actorId;
    this._writeToDisk();
    return this.getAccount(actorId);
  }

  updateAccountTokens(accountId, nextTokens) {
    const entry = this.data.accounts[accountId];
    if (!entry || !nextTokens?.accessToken) return null;
    entry.tokens = {
      accessToken: String(nextTokens.accessToken),
      ...(nextTokens.refreshToken ? { refreshToken: String(nextTokens.refreshToken) } : {}),
      expiresAtMs: Number(nextTokens.expiresAtMs) || Date.now() + 7200_000,
      ...(nextTokens.scope ? { scope: String(nextTokens.scope) } : entry.tokens?.scope ? { scope: entry.tokens.scope } : {}),
      ...(nextTokens.wsUrl ? { wsUrl: String(nextTokens.wsUrl) } : entry.tokens?.wsUrl ? { wsUrl: entry.tokens.wsUrl } : {}),
      ...(nextTokens.actor ? { actor: nextTokens.actor } : entry.tokens?.actor ? { actor: entry.tokens.actor } : {})
    };
    if (typeof nextTokens.scope === 'string' && nextTokens.scope.trim()) {
      entry.scopes = nextTokens.scope.split(/\s+/).map((s) => s.trim()).filter(Boolean);
    }
    entry.status = 'active';
    entry.revokedReason = null;
    entry.updatedAtMs = Date.now();
    this._writeToDisk();
    return this.getAccount(accountId);
  }

  updateAccountProfile(accountId, profile) {
    const entry = this.data.accounts[accountId];
    if (!entry) return null;
    if (profile?.username) entry.username = profile.username;
    if (profile?.nickname) entry.nickname = profile.nickname;
    if (profile?.picture !== undefined) entry.picture = profile.picture;
    if (Array.isArray(profile?.scopes)) entry.scopes = [...profile.scopes];
    entry.updatedAtMs = Date.now();
    this._writeToDisk();
    return this.getAccount(accountId);
  }

  markAccountRevoked(accountId, reason = 'Authorization was revoked.') {
    const entry = this.data.accounts[accountId];
    if (!entry) return;
    entry.status = 'revoked';
    entry.revokedReason = String(reason || 'revoked');
    entry.tokens = null;
    entry.updatedAtMs = Date.now();
    this._writeToDisk();
  }

  setActiveAccount(accountId) {
    if (!accountId || !this.data.accounts[accountId]) {
      throw new Error('Selected Dreamcod account was not found.');
    }
    this.data.activeAccountId = accountId;
    this._writeToDisk();
    return this.getAccount(accountId);
  }

  removeAccount(accountId) {
    if (!this.data.accounts[accountId]) return;
    delete this.data.accounts[accountId];
    if (this.data.activeAccountId === accountId) {
      const remainingIds = Object.keys(this.data.accounts);
      this.data.activeAccountId = remainingIds[0] || null;
    }
    this._writeToDisk();
  }

  clearAll() {
    this.data = this._emptyStore();
    try {
      if (fs.existsSync(this.filePath)) {
        fs.unlinkSync(this.filePath);
      }
    } catch {
      this._writeToDisk();
    }
  }

  getAccount(accountId) {
    const entry = accountId ? this.data.accounts[accountId] : null;
    return entry ? { ...entry, tokens: entry.tokens ? { ...entry.tokens } : null } : null;
  }

  getActiveAccount() {
    if (!this.data.activeAccountId) return null;
    return this.getAccount(this.data.activeAccountId);
  }

  getActiveAccountForBaseUrl(baseUrl) {
    if (!baseUrl) return this.getActiveAccount();
    const targetBase = validateServerBaseUrl(baseUrl);
    if (!targetBase) return null;

    const currentActive = this.getActiveAccount();
    if (currentActive && validateServerBaseUrl(currentActive.baseUrl) === targetBase) {
      return currentActive;
    }

    const matching = Object.values(this.data.accounts)
      .filter((acc) => validateServerBaseUrl(acc.baseUrl) === targetBase)
      .sort((a, b) => {
        const aRevoked = a.status === 'revoked' ? 1 : 0;
        const bRevoked = b.status === 'revoked' ? 1 : 0;
        if (aRevoked !== bRevoked) return aRevoked - bRevoked;
        return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
      });

    return matching[0] ? this.getAccount(matching[0].accountId) : null;
  }

  setLocalRpcToken(key, token) {
    const cleanKey = String(key || 'default').trim();
    if (!this.data.localRpcTokens || typeof this.data.localRpcTokens !== 'object') {
      this.data.localRpcTokens = {};
    }
    if (token) {
      this.data.localRpcTokens[cleanKey] = String(token);
    } else {
      delete this.data.localRpcTokens[cleanKey];
    }
    this._writeToDisk();
  }

  getLocalRpcToken(key = 'default') {
    const cleanKey = String(key || 'default').trim();
    return this.data.localRpcTokens?.[cleanKey] || null;
  }

  listPublicAccounts() {
    return Object.values(this.data.accounts).map((acc) => ({
      accountId: acc.accountId,
      username: acc.username,
      nickname: acc.nickname,
      picture: acc.picture ?? null,
      baseUrl: acc.baseUrl,
      clientId: acc.clientId,
      scopes: Array.isArray(acc.scopes) ? [...acc.scopes] : [],
      status: acc.status || 'active',
      revokedReason: acc.revokedReason || null,
      expiresAtMs: acc.tokens?.expiresAtMs || null,
      hasRefreshToken: Boolean(acc.tokens?.refreshToken),
      isActive: acc.accountId === this.data.activeAccountId,
      updatedAtMs: acc.updatedAtMs || 0
    }));
  }
}

module.exports = { DreamcodSecretStore };
