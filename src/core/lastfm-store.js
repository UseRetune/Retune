'use strict';

const SECRET_KEY_API = 'lastfm.apiSecret';
const SECRET_KEY_SESSION = 'lastfm.sessionKey';

function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••';
  return `${s.slice(0, 3)}…${s.slice(-3)}`;
}

class LastfmCredentialStore {
  constructor({ readStorage, writeStorage, loadAppConfig, secretStore }) {
    this.readStorage = typeof readStorage === 'function' ? readStorage : () => ({});
    this.writeStorage = typeof writeStorage === 'function' ? writeStorage : () => {};
    this.loadAppConfig = typeof loadAppConfig === 'function' ? loadAppConfig : () => ({});
    this.secretStore = secretStore || null;
  }

  migrateLegacySecrets() {
    const store = this.readStorage() || {};
    const saved = store.__lastfmConfig && typeof store.__lastfmConfig === 'object' ? { ...store.__lastfmConfig } : {};
    const fileCfg = this.loadAppConfig() || {};
    let migrated = false;

    const legacyApiSecret = String(saved.apiSecret || fileCfg.lastfmApiSecret || '').trim();
    const legacySessionKey = String(saved.sessionKey || fileCfg.lastfmSessionKey || '').trim();

    if (this.secretStore) {
      if (legacyApiSecret && !this.secretStore.hasToken(SECRET_KEY_API)) {
        this.secretStore.setToken(SECRET_KEY_API, legacyApiSecret);
        migrated = true;
      }
      if (legacySessionKey && !this.secretStore.hasToken(SECRET_KEY_SESSION)) {
        this.secretStore.setToken(SECRET_KEY_SESSION, legacySessionKey);
        migrated = true;
      }
    }

    if ('apiSecret' in saved || 'sessionKey' in saved || 'password' in saved) {
      delete saved.apiSecret;
      delete saved.sessionKey;
      delete saved.password;
      if (!saved.apiKey && fileCfg.lastfmApiKey) saved.apiKey = String(fileCfg.lastfmApiKey).trim();
      if (!saved.username && fileCfg.lastfmUsername) saved.username = String(fileCfg.lastfmUsername).trim();
      store.__lastfmConfig = saved;
      this.writeStorage(store);
      migrated = true;
    }

    return { migrated };
  }

  getInternalCredentials() {
    const store = this.readStorage() || {};
    const saved = store.__lastfmConfig && typeof store.__lastfmConfig === 'object' ? store.__lastfmConfig : {};
    const fileCfg = this.loadAppConfig() || {};

    const apiKey = String(saved.apiKey || fileCfg.lastfmApiKey || '').trim();
    const apiSecret = String(
      this.secretStore?.getToken(SECRET_KEY_API) ||
      saved.apiSecret ||
      fileCfg.lastfmApiSecret ||
      ''
    ).trim();
    const sessionKey = String(
      this.secretStore?.getToken(SECRET_KEY_SESSION) ||
      saved.sessionKey ||
      fileCfg.lastfmSessionKey ||
      ''
    ).trim();
    const username = String(saved.username || fileCfg.lastfmUsername || '').trim();
    const password = String(fileCfg.lastfmPassword || '').trim();
    const enabled =
      typeof saved.enabled === 'boolean'
        ? saved.enabled
        : typeof fileCfg.lastfmEnabled === 'boolean'
          ? fileCfg.lastfmEnabled
          : Boolean(apiKey && apiSecret && (sessionKey || (username && password)));
    const scrobbleCount = Number(saved.scrobbleCount) || 0;

    return { enabled, apiKey, apiSecret, sessionKey, username, password, scrobbleCount };
  }

  getPublicConfig() {
    const cfg = this.getInternalCredentials();
    const hasApiSecret = Boolean(cfg.apiSecret);
    const hasSessionKey = Boolean(cfg.sessionKey);
    const hasCredentials = Boolean(cfg.apiKey && hasApiSecret && hasSessionKey);
    return {
      enabled: cfg.enabled,
      apiKey: cfg.apiKey,
      username: cfg.username,
      scrobbleCount: cfg.scrobbleCount,
      hasApiSecret,
      hasSessionKey,
      hasCredentials,
      isAuthenticated: hasCredentials,
      secretPreview: hasApiSecret ? maskSecret(cfg.apiSecret) : '',
      sessionPreview: hasSessionKey ? maskSecret(cfg.sessionKey) : ''
    };
  }

  saveConfig(partial = {}) {
    const current = this.getInternalCredentials();
    const nextMeta = {
      enabled: typeof partial.enabled === 'boolean' ? partial.enabled : current.enabled,
      apiKey: partial.apiKey !== undefined ? String(partial.apiKey).trim() : current.apiKey,
      username: partial.username !== undefined ? String(partial.username).trim() : current.username,
      scrobbleCount: partial.scrobbleCount !== undefined
        ? Math.max(0, Number(partial.scrobbleCount) || 0)
        : current.scrobbleCount
    };

    if (this.secretStore) {
      if (partial.clearApiSecret === true) {
        this.secretStore.clearToken(SECRET_KEY_API);
      } else if (typeof partial.apiSecret === 'string' && partial.apiSecret.trim()) {
        this.secretStore.setToken(SECRET_KEY_API, partial.apiSecret.trim());
      }
      if (partial.clearSessionKey === true) {
        this.secretStore.clearToken(SECRET_KEY_SESSION);
      } else if (typeof partial.sessionKey === 'string' && partial.sessionKey.trim()) {
        this.secretStore.setToken(SECRET_KEY_SESSION, partial.sessionKey.trim());
      }
    }

    const store = this.readStorage() || {};
    store.__lastfmConfig = nextMeta;
    this.writeStorage(store);

    return this.getPublicConfig();
  }
}

module.exports = {
  LastfmCredentialStore,
  SECRET_KEY_API,
  SECRET_KEY_SESSION
};
