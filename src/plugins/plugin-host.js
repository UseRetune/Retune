'use strict';

const fs = require('fs');
const path = require('path');
const { normalizePlaybackSnapshot } = require('./playback-types');

/**
 * Minimal, maintainable plugin boundary for optional first-party integrations.
 *
 * Design guarantees:
 * - Plugins are strictly opt-in (installed: false, enabled: false by default).
 * - Disabled or uninstalled plugins run zero timers, sockets, or network calls.
 * - Playback emission is isolated per plugin so integration failures never affect playback.
 */
class PluginHost {
  constructor(options = {}) {
    this.userDataDir = options.userDataDir;
    this.registryPath = path.join(this.userDataDir, 'ytm-plugins.json');
    this.openExternalUrl = options.openExternalUrl || (() => Promise.resolve());
    this.onStateChanged = options.onStateChanged || (() => {});
    this.definitions = new Map();
    this.instances = new Map();
    this.registry = this._loadRegistry();
    this.lastPlaybackSnapshot = null;
  }

  _loadRegistry() {
    try {
      if (!fs.existsSync(this.registryPath)) return {};
      const parsed = JSON.parse(fs.readFileSync(this.registryPath, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  _saveRegistry() {
    try {
      fs.mkdirSync(path.dirname(this.registryPath), { recursive: true });
      const tmp = `${this.registryPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.registry, null, 2), 'utf8');
      fs.renameSync(tmp, this.registryPath);
    } catch {
      // Ignore non-fatal registry persistence failures
    }
  }

  _getEntry(pluginId) {
    const def = this.definitions.get(pluginId);
    const defaultConfig = def?.defaultConfig ? { ...def.defaultConfig } : {};
    const saved = this.registry[pluginId];
    return {
      installed: Boolean(saved?.installed),
      enabled: Boolean(saved?.installed && saved?.enabled),
      config: {
        ...defaultConfig,
        ...(saved?.config && typeof saved.config === 'object' ? saved.config : {})
      }
    };
  }

  _createContext(pluginId) {
    return {
      pluginId,
      userDataDir: this.userDataDir,
      openExternalUrl: this.openExternalUrl,
      notifyStateChanged: () => this._emitStateChanged(pluginId),
      getConfig: () => this._getEntry(pluginId).config,
      updateConfig: (patch) => this._mergePluginConfig(pluginId, patch)
    };
  }

  _mergePluginConfig(pluginId, patch) {
    if (!patch || typeof patch !== 'object') return this._getEntry(pluginId).config;
    const entry = this._getEntry(pluginId);
    const nextConfig = { ...entry.config, ...patch };
    this.registry[pluginId] = {
      installed: entry.installed,
      enabled: entry.enabled,
      config: nextConfig
    };
    this._saveRegistry();
    return nextConfig;
  }

  _ensureInstance(pluginId) {
    if (this.instances.has(pluginId)) {
      return this.instances.get(pluginId);
    }
    const def = this.definitions.get(pluginId);
    if (!def) {
      throw new Error(`Unknown plugin: ${pluginId}`);
    }
    const instance = def.create(this._createContext(pluginId));
    this.instances.set(pluginId, instance);
    return instance;
  }

  _emitStateChanged(pluginId) {
    try {
      const state = this.getPluginState(pluginId);
      this.onStateChanged({ pluginId, plugin: state, plugins: this.listPlugins() });
    } catch {
      // Never propagate UI listener errors
    }
  }

  /**
   * Registers an optional plugin definition without installing or starting it.
   */
  register(definition) {
    if (!definition || !definition.id || typeof definition.create !== 'function') {
      throw new Error('Invalid plugin definition.');
    }
    this.definitions.set(definition.id, definition);
    const entry = this._getEntry(definition.id);
    if (entry.installed && entry.enabled) {
      const inst = this._ensureInstance(definition.id);
      Promise.resolve(inst.start?.(entry.config)).catch(() => {});
    }
  }

  getPluginState(pluginId) {
    const def = this.definitions.get(pluginId);
    if (!def) return null;
    const entry = this._getEntry(pluginId);
    const inst = this.instances.get(pluginId);
    const pluginDetails =
      entry.installed && inst && typeof inst.getPublicState === 'function'
        ? inst.getPublicState()
        : typeof def.getUninstalledState === 'function'
          ? def.getUninstalledState(entry.config)
          : {};

    return {
      id: def.id,
      name: def.name,
      version: def.version,
      description: def.description,
      official: Boolean(def.official),
      optional: true,
      installed: entry.installed,
      enabled: entry.enabled,
      config: entry.config,
      ...pluginDetails
    };
  }

  listPlugins() {
    const list = [];
    for (const id of this.definitions.keys()) {
      const state = this.getPluginState(id);
      if (state) list.push(state);
    }
    return list;
  }

  async install(pluginId, options = {}) {
    const def = this.definitions.get(pluginId);
    if (!def) throw new Error(`Unknown plugin: ${pluginId}`);
    const prev = this._getEntry(pluginId);
    const enableNow = options.enable !== false;
    this.registry[pluginId] = {
      installed: true,
      enabled: enableNow,
      config: prev.config
    };
    this._saveRegistry();

    const inst = this._ensureInstance(pluginId);
    if (typeof inst.install === 'function') {
      await inst.install(prev.config);
    }
    if (enableNow && typeof inst.start === 'function') {
      await inst.start(prev.config);
      if (this.lastPlaybackSnapshot && typeof inst.onPlaybackUpdate === 'function') {
        Promise.resolve(inst.onPlaybackUpdate(this.lastPlaybackSnapshot)).catch(() => {});
      }
    }
    this._emitStateChanged(pluginId);
    return this.getPluginState(pluginId);
  }

  async enable(pluginId) {
    const def = this.definitions.get(pluginId);
    if (!def) throw new Error(`Unknown plugin: ${pluginId}`);
    const prev = this._getEntry(pluginId);
    if (!prev.installed) {
      return this.install(pluginId, { enable: true });
    }
    this.registry[pluginId] = {
      installed: true,
      enabled: true,
      config: prev.config
    };
    this._saveRegistry();

    const inst = this._ensureInstance(pluginId);
    if (typeof inst.start === 'function') {
      await inst.start(prev.config);
    }
    if (this.lastPlaybackSnapshot && typeof inst.onPlaybackUpdate === 'function') {
      Promise.resolve(inst.onPlaybackUpdate(this.lastPlaybackSnapshot)).catch(() => {});
    }
    this._emitStateChanged(pluginId);
    return this.getPluginState(pluginId);
  }

  async disable(pluginId) {
    const def = this.definitions.get(pluginId);
    if (!def) throw new Error(`Unknown plugin: ${pluginId}`);
    const prev = this._getEntry(pluginId);
    this.registry[pluginId] = {
      installed: prev.installed,
      enabled: false,
      config: prev.config
    };
    this._saveRegistry();

    const inst = this.instances.get(pluginId);
    if (inst) {
      try {
        if (typeof inst.onPlaybackClear === 'function') {
          await inst.onPlaybackClear();
        }
      } catch {
        // Ignore clear errors during disable
      }
      try {
        if (typeof inst.stop === 'function') {
          await inst.stop();
        }
      } catch {
        // Ignore stop errors during disable
      }
    }
    this._emitStateChanged(pluginId);
    return this.getPluginState(pluginId);
  }

  async uninstall(pluginId) {
    const def = this.definitions.get(pluginId);
    if (!def) throw new Error(`Unknown plugin: ${pluginId}`);
    const inst = this.instances.get(pluginId) || this._ensureInstance(pluginId);
    try {
      if (typeof inst.uninstall === 'function') {
        await inst.uninstall();
      } else if (typeof inst.stop === 'function') {
        await inst.stop();
      }
    } catch {
      // Ensure uninstall completes cleanly even if server is unreachable
    }
    this.instances.delete(pluginId);
    this.registry[pluginId] = {
      installed: false,
      enabled: false,
      config: def.defaultConfig ? { ...def.defaultConfig } : {}
    };
    this._saveRegistry();
    this._emitStateChanged(pluginId);
    return this.getPluginState(pluginId);
  }

  async configure(pluginId, patch) {
    const def = this.definitions.get(pluginId);
    if (!def) throw new Error(`Unknown plugin: ${pluginId}`);
    const prev = this._getEntry(pluginId);
    const nextConfig = {
      ...prev.config,
      ...(patch && typeof patch === 'object' ? patch : {})
    };
    this.registry[pluginId] = {
      installed: prev.installed,
      enabled: prev.enabled,
      config: nextConfig
    };
    this._saveRegistry();

    const inst = this.instances.get(pluginId);
    if (inst && typeof inst.configure === 'function') {
      await inst.configure(nextConfig, patch, prev.config);
    }
    this._emitStateChanged(pluginId);
    return this.getPluginState(pluginId);
  }

  async invokeAction(pluginId, action, payload) {
    const def = this.definitions.get(pluginId);
    if (!def) throw new Error(`Unknown plugin: ${pluginId}`);
    const entry = this._getEntry(pluginId);
    if (!entry.installed) {
      throw new Error(`Plugin "${def.name}" must be installed before performing "${action}".`);
    }
    const inst = this._ensureInstance(pluginId);
    if (typeof inst.handleAction !== 'function') {
      throw new Error(`Plugin "${def.name}" does not support actions.`);
    }
    const result = await inst.handleAction(action, payload);
    this._emitStateChanged(pluginId);
    return { result, plugin: this.getPluginState(pluginId) };
  }

  /**
   * Broadcasts normalized playback state to installed & enabled plugins only.
   */
  emitPlayback(rawSnapshot) {
    const snapshot = normalizePlaybackSnapshot(rawSnapshot);
    if (!snapshot) {
      this.clearPlayback();
      return;
    }
    this.lastPlaybackSnapshot = snapshot;

    for (const [id] of this.definitions) {
      const entry = this._getEntry(id);
      if (!entry.installed || !entry.enabled) continue;
      const inst = this.instances.get(id);
      if (inst && typeof inst.onPlaybackUpdate === 'function') {
        Promise.resolve(inst.onPlaybackUpdate(snapshot)).catch(() => {});
      }
    }
  }

  clearPlayback() {
    this.lastPlaybackSnapshot = null;
    for (const [id] of this.definitions) {
      const entry = this._getEntry(id);
      if (!entry.installed || !entry.enabled) continue;
      const inst = this.instances.get(id);
      if (inst && typeof inst.onPlaybackClear === 'function') {
        Promise.resolve(inst.onPlaybackClear()).catch(() => {});
      }
    }
  }

  async shutdown(timeoutMs = 1800) {
    const stops = [];
    for (const [id, inst] of this.instances) {
      const entry = this._getEntry(id);
      if (!entry.installed || !entry.enabled) continue;
      stops.push(
        Promise.resolve()
          .then(async () => {
            if (typeof inst.onPlaybackClear === 'function') {
              await inst.onPlaybackClear();
            }
            if (typeof inst.stop === 'function') {
              await inst.stop();
            }
          })
          .catch(() => {})
      );
    }
    if (stops.length === 0) return;
    await Promise.race([
      Promise.allSettled(stops),
      new Promise((resolve) => setTimeout(resolve, timeoutMs))
    ]);
  }
}

module.exports = { PluginHost };
