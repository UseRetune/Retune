'use strict';

const fs = require('fs');
const path = require('path');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const PLUGIN_MANIFEST_SCHEMA = 'retune.plugin.v1';

function originMatchesList(origin, allowedOrigins = []) {
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) return true;
  if (allowedOrigins.includes('*')) return true;
  const cleanOrigin = String(origin || '').toLowerCase();
  return allowedOrigins.some((o) => String(o || '').toLowerCase() === cleanOrigin);
}

class RetuneExtensionManager {
  constructor(userDataDir, options = {}) {
    this.userDataDir = userDataDir;
    this.repoRoot = options.repoRoot || path.resolve(__dirname, '../..');
    this.filePath = path.join(userDataDir, 'retune-extensions.json');
    this.state = this._load();
  }

  _load() {
    const saved = safeReadJson(this.filePath);
    if (saved && typeof saved === 'object') {
      return {
        schema: 'retune.extensions.v1',
        plugins: Array.isArray(saved.plugins) ? saved.plugins : [],
        scripts: Array.isArray(saved.scripts) ? saved.scripts : [],
        pluginStorage: saved.pluginStorage || {}
      };
    }
    const seeded = {
      schema: 'retune.extensions.v1',
      plugins: this._discoverBundledExamples(),
      scripts: [],
      pluginStorage: {}
    };
    this._save(seeded);
    return seeded;
  }

  _discoverBundledExamples() {
    const examplesDir = path.join(this.repoRoot, 'plugins', 'examples');
    if (!fs.existsSync(examplesDir)) return [];
    const discovered = [];
    for (const entry of fs.readdirSync(examplesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(examplesDir, entry.name);
      const manifest = safeReadJson(path.join(dir, 'manifest.json'));
      if (!manifest || !manifest.id) continue;
      const entryFile = path.join(dir, manifest.entry || 'index.js');
      const code = fs.existsSync(entryFile) ? fs.readFileSync(entryFile, 'utf8') : '';
      discovered.push({
        id: manifest.id,
        name: manifest.name || manifest.id,
        version: manifest.version || '1.0.0',
        description: manifest.description || '',
        category: manifest.category || 'interface',
        author: manifest.author || 'Retune Examples',
        targetApps: Array.isArray(manifest.targetApps) ? manifest.targetApps : ['*'],
        origins: Array.isArray(manifest.origins) ? manifest.origins : [],
        permissions: Array.isArray(manifest.permissions) ? manifest.permissions : ['dom:style'],
        trustLevel: manifest.trustLevel || 'restricted-capability',
        globalConsentGranted: false,
        enabled: false, // Strictly opt-in
        builtinExample: true,
        sourceDir: dir,
        code,
        config: manifest.defaultConfig || {},
        errorCount: 0,
        lastError: null
      });
    }
    return discovered;
  }

  _save(state = this.state) {
    atomicWriteJson(this.filePath, state);
  }

  listPlugins() {
    return this.state.plugins.map((p) => {
      const { code, ...meta } = p;
      return { ...meta, hasCode: Boolean(code) };
    });
  }

  registerLocalPluginDir(dirPath, options = {}) {
    const manifest = safeReadJson(path.join(dirPath, 'manifest.json'));
    if (!manifest || !manifest.id || !manifest.name) {
      throw new Error('Plugin directory must contain a valid manifest.json with id and name.');
    }
    const entryFile = path.join(dirPath, manifest.entry || 'index.js');
    if (!fs.existsSync(entryFile)) {
      throw new Error(`Plugin entry file not found: ${manifest.entry || 'index.js'}`);
    }
    const code = fs.readFileSync(entryFile, 'utf8');
    const pluginRec = {
      id: String(manifest.id),
      name: String(manifest.name),
      version: String(manifest.version || '1.0.0'),
      description: String(manifest.description || ''),
      category: String(manifest.category || 'interface'),
      author: String(manifest.author || 'Local Developer'),
      targetApps: Array.isArray(manifest.targetApps) ? manifest.targetApps : ['youtube-music'],
      origins: Array.isArray(manifest.origins) ? manifest.origins : [],
      permissions: Array.isArray(manifest.permissions) ? manifest.permissions : ['dom:style'],
      trustLevel: manifest.trustLevel === 'trusted-page-script' ? 'trusted-page-script' : 'restricted-capability',
      globalConsentGranted: Boolean(options.globalConsentGranted),
      enabled: Boolean(options.enable),
      builtinExample: false,
      sourceDir: dirPath,
      code,
      config: manifest.defaultConfig || {},
      errorCount: 0,
      lastError: null
    };
    const idx = this.state.plugins.findIndex((p) => p.id === pluginRec.id);
    if (idx >= 0) this.state.plugins[idx] = pluginRec;
    else this.state.plugins.push(pluginRec);
    this._save();
    return this.listPlugins().find((p) => p.id === pluginRec.id);
  }

  setPluginEnabled(pluginId, enabled, options = {}) {
    const p = this.state.plugins.find((x) => x.id === pluginId);
    if (!p) throw new Error(`Unknown Retune plugin: ${pluginId}`);
    if (enabled && p.targetApps.includes('*') && !p.globalConsentGranted && options.confirmGlobal !== true) {
      throw new Error(`Plugin "${p.name}" targets all applications and requires explicit global consent.`);
    }
    if (options.confirmGlobal === true) p.globalConsentGranted = true;
    p.enabled = Boolean(enabled);
    if (p.enabled) {
      p.errorCount = 0;
      p.lastError = null;
    }
    this._save();
    return this.listPlugins().find((x) => x.id === pluginId);
  }

  removePlugin(pluginId) {
    const idx = this.state.plugins.findIndex((x) => x.id === pluginId);
    if (idx === -1) return false;
    this.state.plugins.splice(idx, 1);
    this._save();
    return true;
  }

  listScripts() {
    return this.state.scripts.map((s) => ({ ...s }));
  }

  saveScript(input = {}) {
    const name = String(input.name || '').trim();
    const code = String(input.code || '');
    if (!name) throw new Error('Script name is required.');
    if (!code.trim()) throw new Error('Script code cannot be empty.');
    const targetApps = Array.isArray(input.targetApps) && input.targetApps.length > 0
      ? input.targetApps.map((a) => String(a).trim()).filter(Boolean)
      : ['youtube-music'];
    const origins = Array.isArray(input.origins) ? input.origins.map((o) => String(o).trim()).filter(Boolean) : [];
    const id = input.id ? String(input.id) : `script-${Date.now().toString(36)}`;

    const scriptRec = {
      id,
      name: name.slice(0, 64),
      description: String(input.description || '').slice(0, 200),
      targetApps,
      origins,
      trustLevel: input.trustLevel === 'restricted-capability' ? 'restricted-capability' : 'trusted-page-script',
      enabled: input.enabled !== false,
      code: code.slice(0, 128 * 1024),
      errorCount: 0,
      lastError: null,
      updatedAt: Date.now()
    };

    const idx = this.state.scripts.findIndex((s) => s.id === id);
    if (idx >= 0) this.state.scripts[idx] = scriptRec;
    else this.state.scripts.push(scriptRec);
    this._save();
    return { ...scriptRec };
  }

  setScriptEnabled(scriptId, enabled) {
    const s = this.state.scripts.find((x) => x.id === scriptId);
    if (!s) throw new Error(`Unknown script: ${scriptId}`);
    s.enabled = Boolean(enabled);
    if (s.enabled) {
      s.errorCount = 0;
      s.lastError = null;
    }
    this._save();
    return { ...s };
  }

  deleteScript(scriptId) {
    const idx = this.state.scripts.findIndex((x) => x.id === scriptId);
    if (idx === -1) return false;
    this.state.scripts.splice(idx, 1);
    this._save();
    return true;
  }

  /**
   * Returns ONLY plugins & scripts explicitly scoped to this appId + origin.
   * Returns empty lists in Safe Mode.
   */
  getActiveExtensionsForContext({ appId, origin, safeMode = false } = {}) {
    if (safeMode) return { plugins: [], scripts: [] };

    const activePlugins = this.state.plugins
      .filter((p) => {
        if (!p.enabled) return false;
        const appMatch = p.targetApps.includes(appId) || (p.targetApps.includes('*') && p.globalConsentGranted);
        if (!appMatch) return false;
        return originMatchesList(origin, p.origins);
      })
      .map((p) => ({
        id: p.id,
        name: p.name,
        trustLevel: p.trustLevel,
        permissions: p.permissions,
        config: p.config,
        code: p.code
      }));

    const activeScripts = this.state.scripts
      .filter((s) => {
        if (!s.enabled) return false;
        const appMatch = s.targetApps.includes(appId) || s.targetApps.includes('*');
        if (!appMatch) return false;
        return originMatchesList(origin, s.origins);
      })
      .map((s) => ({
        id: s.id,
        name: s.name,
        trustLevel: s.trustLevel,
        code: s.code
      }));

    return { plugins: activePlugins, scripts: activeScripts };
  }

  recordExtensionError(kind, id, message) {
    const list = kind === 'script' ? this.state.scripts : this.state.plugins;
    const item = list.find((x) => x.id === id);
    if (!item) return null;
    item.errorCount = (item.errorCount || 0) + 1;
    item.lastError = String(message || 'Runtime failure').slice(0, 300);
    if (item.errorCount >= 3) {
      item.enabled = false;
    }
    this._save();
    return { id: item.id, errorCount: item.errorCount, enabled: item.enabled, lastError: item.lastError };
  }

  getPluginStorage(pluginId, key) {
    const bucket = this.state.pluginStorage[pluginId] || {};
    return key ? bucket[key] : { ...bucket };
  }

  setPluginStorage(pluginId, key, value) {
    if (!this.state.pluginStorage[pluginId]) {
      this.state.pluginStorage[pluginId] = {};
    }
    this.state.pluginStorage[pluginId][String(key)] = value;
    this._save();
    return true;
  }
}

module.exports = {
  PLUGIN_MANIFEST_SCHEMA,
  RetuneExtensionManager,
  originMatchesList
};
