'use strict';

const fs = require('fs');
const path = require('path');

const MIGRATION_VERSION = 1;

function safeReadJson(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function atomicWriteJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const payload = JSON.stringify(value, null, 2);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  fs.writeFileSync(tmp, payload, 'utf8');
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (err) {
      if ((err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES') && attempt < 4) {
        continue;
      }
      try { fs.unlinkSync(tmp); } catch {}
      throw err;
    }
  }
}

/**
 * Migrates legacy YTM Desktop v3 configuration files into Retune's unified
 * state index without deleting or mutating legacy storage files.
 */
function migrateLegacyYtmConfig(userDataDir, repoConfigPath) {
  const retuneStatePath = path.join(userDataDir, 'retune-state.json');
  const existing = safeReadJson(retuneStatePath);
  if (existing && existing.migrationVersion >= MIGRATION_VERSION) {
    return { migrated: false, alreadyMigrated: true, state: existing };
  }

  const legacyStorage = safeReadJson(path.join(userDataDir, 'ytm-cyber-storage.json')) || {};
  const legacyPlugins = safeReadJson(path.join(userDataDir, 'ytm-plugins.json')) || {};
  const legacyAppCfg = safeReadJson(repoConfigPath) || {};

  const lrclibCacheKeys = Object.keys(legacyStorage).filter((k) => k.startsWith('lrclib_'));

  const migratedState = {
    migrationVersion: MIGRATION_VERSION,
    migratedFromYtmV3: true,
    migratedAt: new Date().toISOString(),
    preservedLegacyFiles: {
      ytmStorage: fs.existsSync(path.join(userDataDir, 'ytm-cyber-storage.json')),
      ytmPlugins: fs.existsSync(path.join(userDataDir, 'ytm-plugins.json')),
      configJson: Boolean(repoConfigPath && fs.existsSync(repoConfigPath))
    },
    legacySummary: {
      lrclibCachedEntries: lrclibCacheKeys.length,
      hasCustomYtmTheme: Boolean(legacyStorage.ytm_cyber_custom_theme),
      hasCustomYtmLayoutOffsets: Boolean(legacyStorage.ytm_cyber_layout_offsets),
      hasYtmFxState: Boolean(legacyStorage.ytm_cyber_fx_state),
      lastfmEnabled: Boolean(legacyStorage.__lastfmConfig?.enabled ?? legacyAppCfg.lastfmEnabled),
      discordClient: String(legacyAppCfg.discordClient || 'canary'),
      dreamcodInstalled: Boolean(legacyPlugins['dreamcod-connect']?.installed),
      dreamcodEnabled: Boolean(legacyPlugins['dreamcod-connect']?.enabled)
    },
    importedYtmPreferences: {
      theme: legacyStorage.ytm_cyber_custom_theme || null,
      layoutOffsets: legacyStorage.ytm_cyber_layout_offsets || null,
      fxState: legacyStorage.ytm_cyber_fx_state || null
    }
  };

  atomicWriteJson(retuneStatePath, migratedState);
  return { migrated: true, alreadyMigrated: false, state: migratedState };
}

function migrateLegacyMediaBranding(rawThemeId = null, rawLayoutId = null) {
  let themeId = rawThemeId;
  let layoutPreset = rawLayoutId;
  let migrated = false;
  if (!themeId || themeId === 'cyberneon') {
    themeId = 'retune-signature';
    migrated = rawThemeId === 'cyberneon';
  }
  if (!layoutPreset) {
    layoutPreset = 'retune-signature';
  }
  return { themeId, layoutPreset, migrated };
}

module.exports = {
  MIGRATION_VERSION,
  migrateLegacyYtmConfig,
  migrateLegacyMediaBranding,
  safeReadJson,
  atomicWriteJson
};
