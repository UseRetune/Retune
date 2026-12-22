'use strict';

const path = require('path');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const {
  LAYOUT_PACKAGE_SCHEMA,
  makeDefaultStudioLayout,
  normalizeStudioLayout,
  validateLayoutPackage
} = require('./layout-schema');
const {
  ENVIRONMENT_PACKAGE_SCHEMA,
  makeDefaultEnvironmentConfig,
  normalizeEnvironmentConfig,
  validateEnvironmentPackage
} = require('./environment-schema');
const { validatePalettePackage, COMPONENT_OVERRIDE_TARGETS } = require('./theme-engine');
const {
  EXPERIENCE_PACKAGE_SCHEMA,
  listBuiltinExperiences,
  getBuiltinExperience,
  normalizeExperienceEntry,
  validateExperiencePackage
} = require('./experience-schema');
const { makeDefaultResonanceConfig, normalizeResonanceConfig } = require('./resonance-mixer-schema');

const PROFILE_SCHEMA = 'retune.profile.v1';

const FORBIDDEN_SECRET_KEYS = new Set([
  'cookies',
  'cookie',
  'token',
  'accesstoken',
  'refreshtoken',
  'sessionkey',
  'password',
  'lastfmpassword',
  'lastfmsessionkey',
  'sapisid',
  'authheader',
  'authorization',
  'localstorage',
  'sessionstorage',
  'credentials'
]);

function stripSecretsRecursive(obj, strippedKeys = []) {
  if (Array.isArray(obj)) {
    return obj.map((item) => stripSecretsRecursive(item, strippedKeys));
  }
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_SECRET_KEYS.has(k.toLowerCase())) {
      strippedKeys.push(k);
      continue;
    }
    out[k] = stripSecretsRecursive(v, strippedKeys);
  }
  return out;
}

function detectForbiddenKeys(obj, found = []) {
  if (Array.isArray(obj)) {
    for (const item of obj) detectForbiddenKeys(item, found);
    return found;
  }
  if (!obj || typeof obj !== 'object') return found;
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_SECRET_KEYS.has(k.toLowerCase())) {
      found.push(k);
    }
    detectForbiddenKeys(v, found);
  }
  return found;
}

function makeDefaultPortable(appId) {
  const isYtm = appId === 'youtube-music';
  const isYt = appId === 'youtube';
  return {
    layoutPreset: isYtm ? 'retune-canvas' : isYt ? 'signature-video' : 'original',
    studioLayout: makeDefaultStudioLayout(),
    themeId: 'champagne',
    themeTokens: {},
    componentOverrides: {},
    customCss: '',
    showYtmCornerArt: false,
    renaissanceMigrated: isYtm ? true : undefined,
    omniverseMigrated: isYt ? true : undefined,
    chromaticMigrated: true,
    canvasSchemaVersion: 2,
    environment: makeDefaultEnvironmentConfig(),
    audioPreset: {
      presetId: 'clean',
      speed: 1,
      preservesPitch: true,
      bypass: false
    },
    resonanceConfig: makeDefaultResonanceConfig(),
    shortcuts: {},
    presencePrefs: {
      enabled: true
    },
    lyricsPrefs: {
      enabled: isYtm,
      offsetSec: 0,
      fontScale: 1
    }
  };
}

class ProfileManager {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.filePath = path.join(userDataDir, 'retune-profiles.json');
    this.experienceUndoStackByApp = {};
    this.state = this._load();
  }

  _load() {
    const saved = safeReadJson(this.filePath);
    if (saved && Array.isArray(saved.profiles) && saved.profiles.length > 0) {
      let migrated = false;
      for (const prof of saved.profiles) {
        if (!prof || typeof prof !== 'object') continue;
        if (prof.portable) {
          const prevVersion = Number(prof.portable.canvasSchemaVersion || prof.portable.studioLayout?.schemaVersion || 1);
          const hadExplicitArtworkMode = Boolean(prof.portable.studioLayout?.canvas?.artworkMode);
          prof.portable.studioLayout = normalizeStudioLayout(prof.portable.studioLayout || {});
          if (!hadExplicitArtworkMode && prof.portable.showYtmCornerArt === true) {
            prof.portable.studioLayout.canvas.artworkMode = 'native-corner';
            migrated = true;
          } else if (hadExplicitArtworkMode) {
            const expectedShow = prof.portable.studioLayout.canvas.artworkMode === 'native-corner';
            if (prof.portable.showYtmCornerArt !== expectedShow) {
              prof.portable.showYtmCornerArt = expectedShow;
              migrated = true;
            }
          }
          if (prevVersion < 2) {
            prof.portable.canvasSchemaVersion = 2;
            migrated = true;
          }
          if (!prof.portable.environment) {
            prof.portable.environment = makeDefaultEnvironmentConfig();
            migrated = true;
          } else {
            prof.portable.environment = normalizeEnvironmentConfig(prof.portable.environment);
          }
          if (!prof.portable.componentOverrides || typeof prof.portable.componentOverrides !== 'object') {
            prof.portable.componentOverrides = {};
            migrated = true;
          }
          if (!prof.portable.chromaticMigrated) {
            const hasCustomTokens = prof.portable.themeTokens && Object.keys(prof.portable.themeTokens).length > 0;
            if (!hasCustomTokens && (!prof.portable.themeId || prof.portable.themeId === 'retune-signature' || prof.portable.themeId === 'retune-studio')) {
              prof.portable.themeId = 'champagne';
            }
            prof.portable.chromaticMigrated = true;
            migrated = true;
          }
        }
        const isYt = prof.targetAppId === 'youtube' || prof.adapterId === 'youtube';
        if (isYt && prof.portable && !prof.portable.omniverseMigrated) {
          const hasCustomCss = Boolean(String(prof.portable.customCss || '').trim());
          if (!hasCustomCss && (!prof.portable.layoutPreset || prof.portable.layoutPreset === 'original')) {
            prof.portable.layoutPreset = 'signature-video';
          }
          prof.portable.omniverseMigrated = true;
          migrated = true;
        }
        const isYtm = prof.targetAppId === 'youtube-music' || prof.adapterId === 'youtube-music';
        if (!isYtm || !prof.portable || prof.portable.renaissanceMigrated) continue;
        const hasCustomCss = Boolean(String(prof.portable.customCss || '').trim());
        const isLegacyDefault =
          prof.portable.themeId === 'cyberneon' ||
          (!hasCustomCss && prof.portable.layoutPreset === 'original');
        if (isLegacyDefault) {
          prof.portable.layoutPreset = 'retune-signature';
          prof.portable.themeId = 'retune-signature';
        }
        if (typeof prof.portable.showYtmCornerArt !== 'boolean') {
          prof.portable.showYtmCornerArt = false;
        }
        prof.portable.renaissanceMigrated = true;
        migrated = true;
      }
      const next = {
        schema: 'retune.profiles-store.v1',
        activeByApp: saved.activeByApp || {},
        profiles: saved.profiles,
        savedLayoutsByApp: saved.savedLayoutsByApp && typeof saved.savedLayoutsByApp === 'object'
          ? saved.savedLayoutsByApp
          : {},
        savedEnvironmentsByApp: saved.savedEnvironmentsByApp && typeof saved.savedEnvironmentsByApp === 'object'
          ? saved.savedEnvironmentsByApp
          : {},
        savedPalettes: Array.isArray(saved.savedPalettes) ? saved.savedPalettes : [],
        savedExperiencesByApp: saved.savedExperiencesByApp && typeof saved.savedExperiencesByApp === 'object'
          ? saved.savedExperiencesByApp
          : {},
        activeExperienceIdByApp: saved.activeExperienceIdByApp && typeof saved.activeExperienceIdByApp === 'object'
          ? saved.activeExperienceIdByApp
          : {}
      };
      if (migrated) this._save(next);
      return next;
    }
    const initial = {
      schema: 'retune.profiles-store.v1',
      activeByApp: {},
      profiles: [],
      savedLayoutsByApp: {},
      savedEnvironmentsByApp: {},
      savedPalettes: [],
      savedExperiencesByApp: {},
      activeExperienceIdByApp: {}
    };
    this._save(initial);
    return initial;
  }

  _save(state = this.state) {
    atomicWriteJson(this.filePath, state);
  }

  ensureDefaultProfile(app) {
    const appId = app.id;
    const existing = this.state.profiles.filter((p) => p.targetAppId === appId);
    if (existing.length > 0) {
      const activeId = this.state.activeByApp[appId] || existing[0].id;
      this.state.activeByApp[appId] = activeId;
      return this.getProfile(activeId);
    }
    const profile = {
      schema: PROFILE_SCHEMA,
      id: app.profileId || `${appId}-default`,
      name: 'Default',
      targetAppId: appId,
      adapterId: app.adapterId || 'generic-web',
      portable: makeDefaultPortable(appId),
      extensions: {
        plugins: [],
        scripts: []
      },
      pendingApprovals: {
        plugins: [],
        scripts: []
      },
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    this.state.profiles.push(profile);
    this.state.activeByApp[appId] = profile.id;
    this._save();
    return JSON.parse(JSON.stringify(profile));
  }

  listProfiles(appId) {
    const list = appId
      ? this.state.profiles.filter((p) => p.targetAppId === appId)
      : this.state.profiles;
    return list.map((p) => ({
      ...JSON.parse(JSON.stringify(p)),
      active: this.state.activeByApp[p.targetAppId] === p.id
    }));
  }

  getProfile(profileId) {
    const found = this.state.profiles.find((p) => p.id === profileId);
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  getActiveProfileForApp(app) {
    const appId = typeof app === 'string' ? app : app.id;
    const activeId = this.state.activeByApp[appId];
    const found = activeId ? this.getProfile(activeId) : null;
    if (found) return found;
    if (typeof app === 'object') return this.ensureDefaultProfile(app);
    return null;
  }

  createProfile(app, name) {
    const appId = app.id;
    const cleanName = String(name || '').trim() || `Profile ${this.listProfiles(appId).length + 1}`;
    const id = `${appId}-${Date.now().toString(36)}`;
    const profile = {
      schema: PROFILE_SCHEMA,
      id,
      name: cleanName.slice(0, 64),
      targetAppId: appId,
      adapterId: app.adapterId || 'generic-web',
      portable: makeDefaultPortable(appId),
      extensions: { plugins: [], scripts: [] },
      pendingApprovals: { plugins: [], scripts: [] },
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    this.state.profiles.push(profile);
    this.state.activeByApp[appId] = profile.id;
    this._save();
    return JSON.parse(JSON.stringify(profile));
  }

  duplicateProfile(profileId, newName) {
    const src = this.state.profiles.find((p) => p.id === profileId);
    if (!src) throw new Error(`Unknown profile: ${profileId}`);
    const clone = JSON.parse(JSON.stringify(src));
    clone.id = `${src.targetAppId}-${Date.now().toString(36)}`;
    clone.name = String(newName || `${src.name} (Copy)`).trim().slice(0, 64);
    clone.createdAt = Date.now();
    clone.updatedAt = Date.now();
    this.state.profiles.push(clone);
    this._save();
    return JSON.parse(JSON.stringify(clone));
  }

  renameProfile(profileId, name) {
    const p = this.state.profiles.find((x) => x.id === profileId);
    if (!p) throw new Error(`Unknown profile: ${profileId}`);
    const clean = String(name || '').trim();
    if (!clean) throw new Error('Profile name cannot be empty.');
    p.name = clean.slice(0, 64);
    p.updatedAt = Date.now();
    this._save();
    return JSON.parse(JSON.stringify(p));
  }

  switchProfile(appId, profileId) {
    const p = this.state.profiles.find((x) => x.id === profileId && x.targetAppId === appId);
    if (!p) throw new Error(`Profile "${profileId}" does not belong to app "${appId}".`);
    this.state.activeByApp[appId] = p.id;
    this._save();
    return JSON.parse(JSON.stringify(p));
  }

  updatePortableConfig(profileId, patch = {}) {
    const p = this.state.profiles.find((x) => x.id === profileId);
    if (!p) throw new Error(`Unknown profile: ${profileId}`);
    const replaceTokens = Boolean(patch?.replaceThemeTokens);
    const sanitizedPatch = stripSecretsRecursive(patch);
    delete sanitizedPatch.replaceThemeTokens;
    p.portable = {
      ...p.portable,
      ...sanitizedPatch,
      studioLayout: sanitizedPatch.studioLayout
        ? normalizeStudioLayout(sanitizedPatch.studioLayout, p.portable.studioLayout)
        : normalizeStudioLayout(p.portable.studioLayout),
      environment: sanitizedPatch.environment
        ? normalizeEnvironmentConfig(sanitizedPatch.environment, p.portable.environment)
        : normalizeEnvironmentConfig(p.portable.environment),
      audioPreset: sanitizedPatch.audioPreset
        ? { ...p.portable.audioPreset, ...sanitizedPatch.audioPreset }
        : p.portable.audioPreset,
      resonanceConfig: sanitizedPatch.resonanceConfig
        ? normalizeResonanceConfig({ ...(p.portable.resonanceConfig || {}), ...sanitizedPatch.resonanceConfig })
        : normalizeResonanceConfig(p.portable.resonanceConfig || {}),
      themeTokens: replaceTokens
        ? { ...(sanitizedPatch.themeTokens || {}) }
        : sanitizedPatch.themeTokens
          ? { ...p.portable.themeTokens, ...sanitizedPatch.themeTokens }
          : p.portable.themeTokens,
      componentOverrides: sanitizedPatch.componentOverrides
        ? { ...(p.portable.componentOverrides || {}), ...sanitizedPatch.componentOverrides }
        : (p.portable.componentOverrides || {})
    };
    p.updatedAt = Date.now();
    this._save();
    return JSON.parse(JSON.stringify(p));
  }

  // --- Declarative Saved Layouts ---
  listSavedLayouts(appId = 'youtube-music') {
    const store = this.state.savedLayoutsByApp || {};
    const list = Array.isArray(store[appId]) ? store[appId] : [];
    return JSON.parse(JSON.stringify(list));
  }

  saveCustomLayout(appId, opts = {}) {
    if (!this.state.savedLayoutsByApp || typeof this.state.savedLayoutsByApp !== 'object') {
      this.state.savedLayoutsByApp = {};
    }
    if (!Array.isArray(this.state.savedLayoutsByApp[appId])) {
      this.state.savedLayoutsByApp[appId] = [];
    }
    const active = this.getActiveProfileForApp(appId);
    const cleanName = String(opts.name || '').trim().slice(0, 64)
      || `Canvas Layout ${this.state.savedLayoutsByApp[appId].length + 1}`;
    const entry = {
      id: `layout-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      appId,
      layoutPreset: String(opts.layoutPreset || active?.portable?.layoutPreset || 'retune-canvas'),
      studioLayout: normalizeStudioLayout(opts.studioLayout || active?.portable?.studioLayout || {}),
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    this.state.savedLayoutsByApp[appId].unshift(entry);
    this._save();
    return JSON.parse(JSON.stringify(entry));
  }

  duplicateSavedLayout(appId, layoutId, newName) {
    const list = this.state.savedLayoutsByApp?.[appId] || [];
    const src = list.find((l) => l.id === layoutId);
    if (!src) throw new Error(`Unknown saved layout: ${layoutId}`);
    return this.saveCustomLayout(appId, {
      name: String(newName || `${src.name} (Copy)`).trim(),
      layoutPreset: src.layoutPreset,
      studioLayout: src.studioLayout
    });
  }

  applySavedLayout(appId, layoutId) {
    const list = this.state.savedLayoutsByApp?.[appId] || [];
    const entry = list.find((l) => l.id === layoutId);
    if (!entry) throw new Error(`Unknown saved layout: ${layoutId}`);
    const profile = this.getActiveProfileForApp(appId);
    if (!profile) throw new Error(`No active profile for app: ${appId}`);
    return this.updatePortableConfig(profile.id, {
      layoutPreset: entry.layoutPreset || 'retune-canvas',
      studioLayout: normalizeStudioLayout(entry.studioLayout)
    });
  }

  deleteSavedLayout(appId, layoutId) {
    const list = this.state.savedLayoutsByApp?.[appId];
    if (!Array.isArray(list)) return false;
    const before = list.length;
    this.state.savedLayoutsByApp[appId] = list.filter((l) => l.id !== layoutId);
    if (this.state.savedLayoutsByApp[appId].length !== before) {
      this._save();
      return true;
    }
    return false;
  }

  exportSavedLayout(appId, layoutId) {
    let entry = null;
    if (layoutId) {
      entry = (this.state.savedLayoutsByApp?.[appId] || []).find((l) => l.id === layoutId) || null;
      if (!entry) throw new Error(`Unknown saved layout: ${layoutId}`);
    } else {
      const prof = this.getActiveProfileForApp(appId);
      entry = {
        name: `${prof?.name || 'Active'} Layout`,
        layoutPreset: prof?.portable?.layoutPreset || 'retune-canvas',
        studioLayout: normalizeStudioLayout(prof?.portable?.studioLayout || {})
      };
    }
    return stripSecretsRecursive({
      schema: LAYOUT_PACKAGE_SCHEMA,
      exportedAt: new Date().toISOString(),
      name: entry.name,
      appId,
      layoutPreset: entry.layoutPreset,
      studioLayout: normalizeStudioLayout(entry.studioLayout)
    });
  }

  importSavedLayout(appId, rawInput) {
    const check = validateLayoutPackage(rawInput);
    if (!check.ok) throw new Error(check.error);
    return this.saveCustomLayout(appId, {
      name: check.name,
      layoutPreset: check.layoutPreset,
      studioLayout: check.studioLayout
    });
  }

  // --- Declarative Saved Environments (AETHER) ---
  listSavedEnvironments(appId = 'youtube-music') {
    const store = this.state.savedEnvironmentsByApp || {};
    const list = Array.isArray(store[appId]) ? store[appId] : [];
    return JSON.parse(JSON.stringify(list));
  }

  saveCustomEnvironment(appId, opts = {}) {
    if (!this.state.savedEnvironmentsByApp || typeof this.state.savedEnvironmentsByApp !== 'object') {
      this.state.savedEnvironmentsByApp = {};
    }
    if (!Array.isArray(this.state.savedEnvironmentsByApp[appId])) {
      this.state.savedEnvironmentsByApp[appId] = [];
    }
    const active = this.getActiveProfileForApp(appId);
    const cleanName = String(opts.name || '').trim().slice(0, 64)
      || `Environment ${this.state.savedEnvironmentsByApp[appId].length + 1}`;
    const entry = {
      id: `env-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      appId,
      environment: normalizeEnvironmentConfig(opts.environment || active?.portable?.environment || {}),
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    this.state.savedEnvironmentsByApp[appId].unshift(entry);
    this._save();
    return JSON.parse(JSON.stringify(entry));
  }

  duplicateSavedEnvironment(appId, envId, newName) {
    const list = this.state.savedEnvironmentsByApp?.[appId] || [];
    const src = list.find((e) => e.id === envId);
    if (!src) throw new Error(`Unknown saved environment: ${envId}`);
    return this.saveCustomEnvironment(appId, {
      name: String(newName || `${src.name} (Copy)`).trim(),
      environment: src.environment
    });
  }

  applySavedEnvironment(appId, envId) {
    const list = this.state.savedEnvironmentsByApp?.[appId] || [];
    const entry = list.find((e) => e.id === envId);
    if (!entry) throw new Error(`Unknown saved environment: ${envId}`);
    const profile = this.getActiveProfileForApp(appId);
    if (!profile) throw new Error(`No active profile for app: ${appId}`);
    return this.updatePortableConfig(profile.id, {
      environment: normalizeEnvironmentConfig(entry.environment)
    });
  }

  deleteSavedEnvironment(appId, envId) {
    const list = this.state.savedEnvironmentsByApp?.[appId];
    if (!Array.isArray(list)) return false;
    const before = list.length;
    this.state.savedEnvironmentsByApp[appId] = list.filter((e) => e.id !== envId);
    if (this.state.savedEnvironmentsByApp[appId].length !== before) {
      this._save();
      return true;
    }
    return false;
  }

  exportSavedEnvironment(appId, envId) {
    let entry = null;
    if (envId) {
      entry = (this.state.savedEnvironmentsByApp?.[appId] || []).find((e) => e.id === envId) || null;
      if (!entry) throw new Error(`Unknown saved environment: ${envId}`);
    } else {
      const prof = this.getActiveProfileForApp(appId);
      entry = {
        name: `${prof?.name || 'Active'} Environment`,
        environment: normalizeEnvironmentConfig(prof?.portable?.environment || {})
      };
    }
    const cleanEnv = normalizeEnvironmentConfig(entry.environment);
    return stripSecretsRecursive({
      schema: ENVIRONMENT_PACKAGE_SCHEMA,
      exportedAt: new Date().toISOString(),
      name: entry.name,
      version: '1.0.0',
      appId,
      environment: cleanEnv
    });
  }

  importSavedEnvironment(appId, rawInput) {
    const check = validateEnvironmentPackage(rawInput);
    if (!check.ok) throw new Error(check.error);
    return this.saveCustomEnvironment(appId, {
      name: check.name,
      environment: check.environment
    });
  }

  // --- Saved Palettes & Per-App Component Overrides (CHROMATIC) ---
  listSavedPalettes() {
    const list = Array.isArray(this.state.savedPalettes) ? this.state.savedPalettes : [];
    return JSON.parse(JSON.stringify(list));
  }

  saveCustomPalette(opts = {}) {
    if (!Array.isArray(this.state.savedPalettes)) this.state.savedPalettes = [];
    const cleanName = String(opts.name || '').trim().slice(0, 64)
      || `Palette ${this.state.savedPalettes.length + 1}`;
    const check = validatePalettePackage({
      schema: 'retune.palette.v1',
      name: cleanName,
      baseThemeId: opts.baseThemeId || 'champagne',
      tokens: opts.tokens || {}
    });
    if (!check.valid) throw new Error(check.reason);
    const entry = {
      id: `pal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: check.sanitized.name,
      baseThemeId: check.sanitized.baseThemeId,
      tokens: check.sanitized.tokens,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    this.state.savedPalettes.unshift(entry);
    this._save();
    return JSON.parse(JSON.stringify(entry));
  }

  duplicateSavedPalette(paletteId, newName) {
    const src = (this.state.savedPalettes || []).find((p) => p.id === paletteId);
    if (!src) throw new Error(`Unknown palette: ${paletteId}`);
    return this.saveCustomPalette({
      name: String(newName || `${src.name} (Copy)`).trim(),
      baseThemeId: src.baseThemeId,
      tokens: { ...(src.tokens || {}) }
    });
  }

  renameSavedPalette(paletteId, newName) {
    const entry = (this.state.savedPalettes || []).find((p) => p.id === paletteId);
    if (!entry) throw new Error(`Unknown palette: ${paletteId}`);
    const clean = String(newName || '').trim().slice(0, 64);
    if (clean) entry.name = clean;
    entry.updatedAt = Date.now();
    this._save();
    return JSON.parse(JSON.stringify(entry));
  }

  deleteSavedPalette(paletteId) {
    if (!Array.isArray(this.state.savedPalettes)) return false;
    const before = this.state.savedPalettes.length;
    this.state.savedPalettes = this.state.savedPalettes.filter((p) => p.id !== paletteId);
    if (this.state.savedPalettes.length !== before) {
      this._save();
      return true;
    }
    return false;
  }

  exportSavedPalette(paletteId) {
    const entry = (this.state.savedPalettes || []).find((p) => p.id === paletteId);
    if (!entry) throw new Error(`Unknown palette: ${paletteId}`);
    return stripSecretsRecursive({
      schema: 'retune.palette.v1',
      exportedAt: new Date().toISOString(),
      name: entry.name,
      baseThemeId: entry.baseThemeId || 'champagne',
      tokens: entry.tokens || {}
    });
  }

  importSavedPalette(rawInput) {
    const parsed = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
    const check = validatePalettePackage(parsed);
    if (!check.valid) throw new Error(check.reason);
    return this.saveCustomPalette(check.sanitized);
  }

  applyPaletteGlobally(themeId = 'champagne', themeTokens = {}) {
    const check = validatePalettePackage({
      schema: 'retune.palette.v1',
      name: 'Global',
      baseThemeId: themeId,
      tokens: themeTokens || {}
    });
    if (!check.valid) throw new Error(check.reason);
    const updatedAppIds = [];
    for (const [appId, profId] of Object.entries(this.state.activeByApp || {})) {
      const p = this.state.profiles.find((x) => x.id === profId);
      if (!p) continue;
      p.portable.themeId = check.sanitized.baseThemeId;
      p.portable.themeTokens = { ...check.sanitized.tokens };
      p.updatedAt = Date.now();
      updatedAppIds.push(appId);
    }
    this._save();
    return updatedAppIds;
  }

  updateComponentOverrides(appId, patch = {}) {
    const profile = this.getActiveProfileForApp(appId);
    if (!profile) throw new Error(`No active profile for app: ${appId}`);
    const cleanPatch = stripSecretsRecursive(patch);
    const cur = { ...(profile.portable?.componentOverrides || {}) };
    for (const [compId, val] of Object.entries(cleanPatch || {})) {
      if (!COMPONENT_OVERRIDE_TARGETS.includes(compId)) continue;
      if (!val || typeof val !== 'object') {
        delete cur[compId];
      } else {
        cur[compId] = { ...(cur[compId] || {}), ...val };
      }
    }
    return this.updatePortableConfig(profile.id, { componentOverrides: cur });
  }

  resetComponentOverride(appId, componentId = null) {
    const profile = this.getActiveProfileForApp(appId);
    if (!profile) throw new Error(`No active profile for app: ${appId}`);
    const cur = { ...(profile.portable?.componentOverrides || {}) };
    if (componentId) {
      delete cur[componentId];
      const p = this.state.profiles.find((x) => x.id === profile.id);
      p.portable.componentOverrides = cur;
      p.updatedAt = Date.now();
      this._save();
      return JSON.parse(JSON.stringify(p));
    }
    const p = this.state.profiles.find((x) => x.id === profile.id);
    p.portable.componentOverrides = {};
    p.updatedAt = Date.now();
    this._save();
    return JSON.parse(JSON.stringify(p));
  }

  // --- Experience Profiles (EUPHORIA Orchestration over existing dimensions; Audio strictly opt-in) ---
  getExperienceStateForApp(appId = 'youtube-music') {
    const builtins = listBuiltinExperiences();
    const custom = Array.isArray(this.state.savedExperiencesByApp?.[appId])
      ? this.state.savedExperiencesByApp[appId].map((e) => JSON.parse(JSON.stringify(e)))
      : [];
    const activeId = this.state.activeExperienceIdByApp?.[appId] || 'champagne-noir';
    const undoStack = this.experienceUndoStackByApp?.[appId] || [];
    const redoStack = this.experienceRedoStackByApp?.[appId] || [];
    return {
      appId,
      experiences: [...builtins, ...custom],
      activeExperienceId: activeId,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      undoCount: undoStack.length,
      redoCount: redoStack.length
    };
  }

  _findExperienceById(appId, expId) {
    const b = getBuiltinExperience(expId);
    if (b) return b;
    const custom = Array.isArray(this.state.savedExperiencesByApp?.[appId]) ? this.state.savedExperiencesByApp[appId] : [];
    const hit = custom.find((e) => e.id === expId);
    return hit ? JSON.parse(JSON.stringify(hit)) : null;
  }

  previewExperienceDiff(appId = 'youtube-music', expId) {
    const exp = this._findExperienceById(appId, expId);
    if (!exp) throw new Error(`Unknown experience: ${expId}`);
    const profile = this.getActiveProfileForApp(appId);
    const p = profile?.portable || {};
    const app = exp.appearance || {};
    return {
      id: exp.id,
      name: exp.name,
      character: exp.character,
      changes: {
        layoutPreset: app.layoutPreset || p.layoutPreset,
        themeId: app.themeId || p.themeId,
        material: app.canvasPatch?.material || p.studioLayout?.canvas?.material || 'matte',
        environmentPreset: app.environment?.enabled ? (app.environment?.presetId || 'custom') : 'pure-oled (disabled)',
        visualizerStyle: app.stagePatch?.visualizerStyle || p.studioLayout?.stage?.visualizerStyle || 'bars',
        visualQuality: app.visualQuality || p.visualQuality || 'pizzazz'
      },
      audioChangedByDefault: false,
      optionalAudioPreset: exp.optionalAudioPreset || null
    };
  }

  applyExperience(appId = 'youtube-music', expId, opts = {}) {
    const exp = this._findExperienceById(appId, expId);
    if (!exp) throw new Error(`Unknown experience: ${expId}`);
    const profile = this.getActiveProfileForApp(appId);
    if (!profile) throw new Error(`No active profile for app: ${appId}`);

    if (!this.experienceUndoStackByApp) this.experienceUndoStackByApp = {};
    if (!this.experienceRedoStackByApp) this.experienceRedoStackByApp = {};
    if (!Array.isArray(this.experienceUndoStackByApp[appId])) this.experienceUndoStackByApp[appId] = [];
    this.experienceUndoStackByApp[appId].push({
      activeExperienceId: this.state.activeExperienceIdByApp?.[appId] || 'champagne-noir',
      portable: JSON.parse(JSON.stringify(profile.portable || {}))
    });
    if (this.experienceUndoStackByApp[appId].length > 12) {
      this.experienceUndoStackByApp[appId].shift();
    }
    this.experienceRedoStackByApp[appId] = [];

    const app = exp.appearance || {};
    const curStudio = profile.portable?.studioLayout || makeDefaultStudioLayout();
    const nextStudio = normalizeStudioLayout({
      ...curStudio,
      canvas: {
        ...(curStudio.canvas || {}),
        ...(app.canvasPatch || {})
      },
      motionPrefs: {
        ...(curStudio.motionPrefs || {}),
        ...(app.motionPrefs || {})
      },
      stage: {
        ...(curStudio.stage || {}),
        ...(app.stagePatch || {}),
        open: Boolean(curStudio.stage?.open),
        modules: app.stagePatch?.modules
          ? { ...(curStudio.stage?.modules || {}), ...app.stagePatch.modules }
          : curStudio.stage?.modules
      }
    });

    const patch = {
      layoutPreset: app.layoutPreset || profile.portable?.layoutPreset || 'retune-canvas',
      themeId: app.themeId || profile.portable?.themeId || 'champagne',
      themeTokens: app.themeTokens && typeof app.themeTokens === 'object' ? JSON.parse(JSON.stringify(app.themeTokens)) : {},
      replaceThemeTokens: true,
      visualQuality: app.visualQuality || 'pizzazz',
      studioLayout: nextStudio,
      environment: normalizeEnvironmentConfig(app.environment || makeDefaultEnvironmentConfig())
    };
    if (opts.includeAudio === true && exp.optionalAudioPreset) {
      const safePreset = { ...exp.optionalAudioPreset };
      delete safePreset.volume;
      patch.audioPreset = {
        ...(profile.portable?.audioPreset || {}),
        ...safePreset
      };
    }

    if (!this.state.activeExperienceIdByApp || typeof this.state.activeExperienceIdByApp !== 'object') {
      this.state.activeExperienceIdByApp = {};
    }
    this.state.activeExperienceIdByApp[appId] = exp.id;
    const updated = this.updatePortableConfig(profile.id, patch);
    return { profile: updated, activeExperienceId: exp.id, canUndo: true, canRedo: false };
  }

  undoLastExperience(appId = 'youtube-music') {
    const stack = this.experienceUndoStackByApp?.[appId];
    if (!Array.isArray(stack) || stack.length === 0) {
      return { ok: false, reason: 'Nothing to undo' };
    }
    const prev = stack.pop();
    const profile = this.getActiveProfileForApp(appId);
    if (!profile) throw new Error(`No active profile for app: ${appId}`);
    if (!this.experienceRedoStackByApp) this.experienceRedoStackByApp = {};
    if (!Array.isArray(this.experienceRedoStackByApp[appId])) this.experienceRedoStackByApp[appId] = [];
    this.experienceRedoStackByApp[appId].push({
      activeExperienceId: this.state.activeExperienceIdByApp?.[appId] || 'champagne-noir',
      portable: JSON.parse(JSON.stringify(profile.portable || {}))
    });
    if (this.experienceRedoStackByApp[appId].length > 12) {
      this.experienceRedoStackByApp[appId].shift();
    }
    if (!this.state.activeExperienceIdByApp) this.state.activeExperienceIdByApp = {};
    this.state.activeExperienceIdByApp[appId] = prev.activeExperienceId || 'champagne-noir';
    const updated = this.updatePortableConfig(profile.id, {
      ...(prev.portable || {}),
      replaceThemeTokens: true
    });
    return {
      ok: true,
      profile: updated,
      activeExperienceId: this.state.activeExperienceIdByApp[appId],
      canUndo: stack.length > 0,
      canRedo: this.experienceRedoStackByApp[appId].length > 0
    };
  }

  redoLastExperience(appId = 'youtube-music') {
    const redoStack = this.experienceRedoStackByApp?.[appId];
    if (!Array.isArray(redoStack) || redoStack.length === 0) {
      return { ok: false, reason: 'Nothing to redo' };
    }
    const next = redoStack.pop();
    const profile = this.getActiveProfileForApp(appId);
    if (!profile) throw new Error(`No active profile for app: ${appId}`);
    if (!this.experienceUndoStackByApp) this.experienceUndoStackByApp = {};
    if (!Array.isArray(this.experienceUndoStackByApp[appId])) this.experienceUndoStackByApp[appId] = [];
    this.experienceUndoStackByApp[appId].push({
      activeExperienceId: this.state.activeExperienceIdByApp?.[appId] || 'champagne-noir',
      portable: JSON.parse(JSON.stringify(profile.portable || {}))
    });
    if (this.experienceUndoStackByApp[appId].length > 12) {
      this.experienceUndoStackByApp[appId].shift();
    }
    if (!this.state.activeExperienceIdByApp) this.state.activeExperienceIdByApp = {};
    this.state.activeExperienceIdByApp[appId] = next.activeExperienceId || 'champagne-noir';
    const updated = this.updatePortableConfig(profile.id, {
      ...(next.portable || {}),
      replaceThemeTokens: true
    });
    return {
      ok: true,
      profile: updated,
      activeExperienceId: this.state.activeExperienceIdByApp[appId],
      canUndo: this.experienceUndoStackByApp[appId].length > 0,
      canRedo: redoStack.length > 0
    };
  }

  saveCustomExperience(appId = 'youtube-music', opts = {}) {
    if (!this.state.savedExperiencesByApp || typeof this.state.savedExperiencesByApp !== 'object') {
      this.state.savedExperiencesByApp = {};
    }
    if (!Array.isArray(this.state.savedExperiencesByApp[appId])) {
      this.state.savedExperiencesByApp[appId] = [];
    }
    const profile = this.getActiveProfileForApp(appId);
    const p = profile?.portable || makeDefaultPortable(appId);
    const st = p.studioLayout || makeDefaultStudioLayout();
    const cleanName = String(opts.name || '').trim().slice(0, 64)
      || `My Experience ${this.state.savedExperiencesByApp[appId].length + 1}`;
    const entry = normalizeExperienceEntry({
      id: `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      tagline: opts.tagline || `Custom Experience for ${appId}`,
      character: p.environment?.enabled ? 'expressive' : 'restrained',
      appearance: {
        layoutPreset: p.layoutPreset,
        themeId: p.themeId,
        themeTokens: p.themeTokens || {},
        visualQuality: p.visualQuality || 'pizzazz',
        canvasPatch: {
          material: st.canvas?.material || 'matte',
          canvasSurface: st.canvas?.canvasSurface || 'obsidian',
          canvasBorder: st.canvas?.canvasBorder || 'subtle',
          contentDensity: st.canvas?.contentDensity || 'balanced',
          deckTimelinePos: st.canvas?.deckTimelinePos || 'top-edge'
        },
        motionPrefs: {
          speedScale: st.motionPrefs?.speedScale ?? 1.0,
          magneticIntensity: st.motionPrefs?.magneticIntensity || 'subtle',
          reactiveSurfaces: st.motionPrefs?.reactiveSurfaces !== false
        },
        stagePatch: {
          preset: st.stage?.preset || 'album',
          visualizerStyle: st.stage?.visualizerStyle || 'bars',
          modules: st.stage?.modules
        },
        environment: p.environment || makeDefaultEnvironmentConfig()
      }
    });
    entry.createdAt = Date.now();
    entry.updatedAt = Date.now();
    this.state.savedExperiencesByApp[appId].unshift(entry);
    if (!this.state.activeExperienceIdByApp) this.state.activeExperienceIdByApp = {};
    this.state.activeExperienceIdByApp[appId] = entry.id;
    this._save();
    return JSON.parse(JSON.stringify(entry));
  }

  renameSavedExperience(appId, expId, newName) {
    const list = this.state.savedExperiencesByApp?.[appId] || [];
    const entry = list.find((e) => e.id === expId);
    if (!entry) throw new Error(`Unknown custom experience: ${expId}`);
    const clean = String(newName || '').trim().slice(0, 64);
    if (clean) entry.name = clean;
    entry.updatedAt = Date.now();
    this._save();
    return JSON.parse(JSON.stringify(entry));
  }

  duplicateSavedExperience(appId, expId, newName) {
    const src = this._findExperienceById(appId, expId);
    if (!src) throw new Error(`Unknown experience: ${expId}`);
    if (!this.state.savedExperiencesByApp) this.state.savedExperiencesByApp = {};
    if (!Array.isArray(this.state.savedExperiencesByApp[appId])) this.state.savedExperiencesByApp[appId] = [];
    const copy = normalizeExperienceEntry({
      ...src,
      id: `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: String(newName || `${src.name} (Copy)`).trim().slice(0, 64)
    });
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    this.state.savedExperiencesByApp[appId].unshift(copy);
    this._save();
    return JSON.parse(JSON.stringify(copy));
  }

  deleteSavedExperience(appId, expId) {
    const list = this.state.savedExperiencesByApp?.[appId];
    if (!Array.isArray(list)) return false;
    const before = list.length;
    this.state.savedExperiencesByApp[appId] = list.filter((e) => e.id !== expId);
    if (this.state.savedExperiencesByApp[appId].length !== before) {
      if (this.state.activeExperienceIdByApp?.[appId] === expId) {
        this.state.activeExperienceIdByApp[appId] = 'champagne-noir';
      }
      this._save();
      return true;
    }
    return false;
  }

  exportSavedExperience(appId, expId) {
    const exp = this._findExperienceById(appId, expId);
    if (!exp) throw new Error(`Unknown experience: ${expId}`);
    return stripSecretsRecursive({
      schema: EXPERIENCE_PACKAGE_SCHEMA,
      exportedAt: new Date().toISOString(),
      version: '0.0.1',
      appId,
      experience: exp
    });
  }

  importSavedExperience(appId, rawInput) {
    const check = validateExperiencePackage(rawInput);
    if (!check.ok) throw new Error(check.error);
    if (!this.state.savedExperiencesByApp) this.state.savedExperiencesByApp = {};
    if (!Array.isArray(this.state.savedExperiencesByApp[appId])) this.state.savedExperiencesByApp[appId] = [];
    const entry = {
      ...check.experience,
      id: `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    this.state.savedExperiencesByApp[appId].unshift(entry);
    this._save();
    return JSON.parse(JSON.stringify(entry));
  }

  resetProfile(profileId) {
    const p = this.state.profiles.find((x) => x.id === profileId);
    if (!p) throw new Error(`Unknown profile: ${profileId}`);
    p.portable = makeDefaultPortable(p.targetAppId);
    p.extensions = { plugins: [], scripts: [] };
    p.pendingApprovals = { plugins: [], scripts: [] };
    p.updatedAt = Date.now();
    this._save();
    return JSON.parse(JSON.stringify(p));
  }

  deleteProfile(profileId) {
    const target = this.state.profiles.find((x) => x.id === profileId);
    if (!target) return false;
    const siblings = this.state.profiles.filter((x) => x.targetAppId === target.targetAppId);
    if (siblings.length <= 1) {
      throw new Error('Cannot delete the last remaining profile for an application.');
    }
    this.state.profiles = this.state.profiles.filter((x) => x.id !== profileId);
    if (this.state.activeByApp[target.targetAppId] === profileId) {
      const next = this.state.profiles.find((x) => x.targetAppId === target.targetAppId);
      if (next) this.state.activeByApp[target.targetAppId] = next.id;
    }
    this._save();
    return true;
  }

  /**
   * Exports a portable `.retune` profile package stripped of all credentials, cookies, and storage.
   */
  exportProfile(profileId) {
    const p = this.getProfile(profileId);
    if (!p) throw new Error(`Unknown profile: ${profileId}`);
    const stripped = [];
    const cleanPortable = stripSecretsRecursive(p.portable, stripped);
    return {
      schema: PROFILE_SCHEMA,
      exportedAt: new Date().toISOString(),
      id: p.id,
      name: p.name,
      targetAppId: p.targetAppId,
      adapterId: p.adapterId,
      portable: cleanPortable,
      extensions: p.extensions || { plugins: [], scripts: [] },
      securityNote: 'Portable Retune profile. Contains zero cookies, provider credentials, or session storage.'
    };
  }

  /**
   * Exports a privacy-safe portable RESONANCE package containing only declarative config,
   * audio maps, audio rules, and model references. Explicitly strips/omits all voice
   * enrollment identities, audio clips, centroids, credentials, tokens, cookies, and local paths.
   */
  exportResonancePackage({ profileId, audioMaps = [], audioRules = [], modelIds = [] } = {}) {
    const p = profileId ? this.getProfile(profileId) : null;
    const stripped = [];
    const cleanResCfg = p?.portable?.resonanceConfig
      ? stripSecretsRecursive(normalizeResonanceConfig(p.portable.resonanceConfig), stripped)
      : makeDefaultResonanceConfig();
    cleanResCfg.enabled = false;
    const cleanEnv = p?.portable?.environment
      ? stripSecretsRecursive(normalizeEnvironmentConfig(p.portable.environment), stripped)
      : null;

    const scrubPrivateKeys = (val) => {
      if (Array.isArray(val)) return val.map(scrubPrivateKeys);
      if (!val || typeof val !== 'object') return val;
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        if (/^(voiceProfiles|voices|centroidEmbedding|references|filePath|absolutePath|sourcePath|cookies|token|accessToken|refreshToken|pat)$/i.test(k)) {
          continue;
        }
        out[k] = scrubPrivateKeys(v);
      }
      return out;
    };

    return {
      schema: 'retune.resonance.package.v1',
      exportedAt: new Date().toISOString(),
      sourceProfileName: p ? String(p.name || 'Resonance').slice(0, 64) : 'Resonance Export',
      resonanceConfig: scrubPrivateKeys(cleanResCfg),
      environment: cleanEnv ? scrubPrivateKeys(cleanEnv) : null,
      audioMaps: scrubPrivateKeys(Array.isArray(audioMaps) ? audioMaps : []),
      audioRules: scrubPrivateKeys(Array.isArray(audioRules) ? audioRules : []),
      referencedModelIds: Array.isArray(modelIds) ? modelIds.map((x) => String(x)).slice(0, 32) : [],
      privacyGuarantee: 'Contains zero voice embeddings, zero voice clips, zero local paths, zero tokens, and zero cookies.'
    };
  }

  /**
   * Validates and previews an imported `.retune` JSON payload without installing or activating anything.
   */
  previewImport(rawInput, targetApp) {
    let parsed;
    try {
      parsed = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
    } catch {
      return { ok: false, error: 'Invalid JSON in .retune profile.' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Profile root must be a JSON object.' };
    }
    if (parsed.schema !== PROFILE_SCHEMA) {
      return { ok: false, error: `Unsupported profile schema "${parsed.schema || 'missing'}". Expected "${PROFILE_SCHEMA}".` };
    }

    const forbiddenKeys = detectForbiddenKeys(parsed);
    const requestedPlugins = Array.isArray(parsed.extensions?.plugins) ? parsed.extensions.plugins : [];
    const requestedScripts = Array.isArray(parsed.extensions?.scripts) ? parsed.extensions.scripts : [];
    const compatibleAdapter = !targetApp || !parsed.adapterId || parsed.adapterId === targetApp.adapterId;

    return {
      ok: true,
      name: String(parsed.name || 'Imported Profile').slice(0, 64),
      sourceAppId: parsed.targetAppId || '',
      adapterId: parsed.adapterId || 'generic-web',
      compatibleAdapter,
      forbiddenKeysDetected: forbiddenKeys,
      requestedPlugins,
      requestedScripts,
      requiresExtensionConsent: requestedPlugins.length > 0 || requestedScripts.length > 0,
      layoutPreset: parsed.portable?.layoutPreset || 'original',
      themeId: parsed.portable?.themeId || 'retune-studio',
      hasCustomCss: Boolean(parsed.portable?.customCss)
    };
  }

  /**
   * Commits an imported profile locally. Executable plugins/scripts listed in the profile
   * are NEVER silently enabled; they remain in `pendingApprovals` unless explicitly approved.
   */
  commitImport(rawInput, targetApp, options = {}) {
    const preview = this.previewImport(rawInput, targetApp);
    if (!preview.ok) {
      throw new Error(preview.error);
    }
    if (preview.forbiddenKeysDetected.length > 0 && !options.stripForbidden) {
      throw new Error(
        `Rejected profile containing forbidden session/credential keys: ${preview.forbiddenKeysDetected.join(', ')}`
      );
    }
    const parsed = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
    const cleanPortable = stripSecretsRecursive(parsed.portable || {});
    const targetAppId = targetApp ? targetApp.id : (parsed.targetAppId || 'youtube-music');
    const adapterId = targetApp ? targetApp.adapterId : (parsed.adapterId || 'generic-web');

    const requestedPlugins = Array.isArray(parsed.extensions?.plugins) ? parsed.extensions.plugins : [];
    const requestedScripts = Array.isArray(parsed.extensions?.scripts) ? parsed.extensions.scripts : [];

    const profile = {
      schema: PROFILE_SCHEMA,
      id: `${targetAppId}-imp-${Date.now().toString(36)}`,
      name: String(options.name || parsed.name || 'Imported Profile').trim().slice(0, 64),
      targetAppId,
      adapterId,
      portable: {
        ...makeDefaultPortable(targetAppId),
        ...cleanPortable
      },
      extensions: {
        plugins: options.approvePlugins === true ? requestedPlugins : [],
        scripts: options.approveScripts === true ? requestedScripts : []
      },
      pendingApprovals: {
        plugins: options.approvePlugins === true ? [] : requestedPlugins,
        scripts: options.approveScripts === true ? [] : requestedScripts
      },
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    this.state.profiles.push(profile);
    if (options.activate !== false) {
      this.state.activeByApp[targetAppId] = profile.id;
    }
    this._save();
    return JSON.parse(JSON.stringify(profile));
  }
}

module.exports = {
  PROFILE_SCHEMA,
  FORBIDDEN_SECRET_KEYS,
  ProfileManager,
  stripSecretsRecursive,
  detectForbiddenKeys
};
