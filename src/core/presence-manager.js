'use strict';

const path = require('path');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const DEFAULT_PRESENCE_CONFIG = {
  enabled: true,
  ownershipMode: 'active-playing', // 'active-playing' | 'active-tab' | 'pinned-app' | 'disabled'
  pinnedAppId: 'youtube-music',
  discordEnabled: true,
  shareArtwork: true,
  shareTrackUrl: true,
  showRetuneBrand: true,
  nonMediaPrivacyLock: true
};

class PresenceManager {
  constructor(userDataDir, sinks = {}) {
    this.userDataDir = userDataDir;
    this.filePath = path.join(userDataDir, 'retune-presence.json');
    this.config = this._load();
    this.sinks = {
      updateDiscord: sinks.updateDiscord || (() => {}),
      clearDiscord: sinks.clearDiscord || (() => {}),
      emitPluginPlayback: sinks.emitPluginPlayback || (() => {}),
      clearPluginPlayback: sinks.clearPluginPlayback || (() => {})
    };
    this.snapshotsByTab = new Map();
    this.activeTabId = null;
    this.lastOwnerTabId = null;
  }

  _load() {
    const saved = safeReadJson(this.filePath);
    if (saved && typeof saved === 'object') {
      return { ...DEFAULT_PRESENCE_CONFIG, ...saved };
    }
    atomicWriteJson(this.filePath, DEFAULT_PRESENCE_CONFIG);
    return { ...DEFAULT_PRESENCE_CONFIG };
  }

  getConfig() {
    return { ...this.config };
  }

  updateConfig(patch = {}) {
    const next = { ...this.config };
    if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
    if (['active-playing', 'active-tab', 'pinned-app', 'disabled'].includes(patch.ownershipMode)) {
      next.ownershipMode = patch.ownershipMode;
    }
    if (typeof patch.pinnedAppId === 'string' && patch.pinnedAppId.trim()) {
      next.pinnedAppId = patch.pinnedAppId.trim();
    }
    if (typeof patch.discordEnabled === 'boolean') next.discordEnabled = patch.discordEnabled;
    if (typeof patch.shareArtwork === 'boolean') next.shareArtwork = patch.shareArtwork;
    if (typeof patch.shareTrackUrl === 'boolean') next.shareTrackUrl = patch.shareTrackUrl;
    if (typeof patch.showRetuneBrand === 'boolean') next.showRetuneBrand = patch.showRetuneBrand;
    if (typeof patch.nonMediaPrivacyLock === 'boolean') next.nonMediaPrivacyLock = patch.nonMediaPrivacyLock;

    this.config = next;
    atomicWriteJson(this.filePath, this.config);
    this._reconcile();
    return { ...this.config };
  }

  setActiveTab(tabId) {
    this.activeTabId = tabId || null;
    this._reconcile();
  }

  ingestPlayback(tabId, app, snapshot) {
    if (!tabId || !snapshot || !snapshot.title) {
      this.clearTab(tabId);
      return;
    }
    // Non-media privacy lock: never publish activity from social or generic non-media apps
    if (this.config.nonMediaPrivacyLock && app && app.category && app.category !== 'media') {
      return;
    }
    this.snapshotsByTab.set(tabId, {
      tabId,
      appId: app?.id || snapshot.providerId || 'unknown',
      appName: app?.name || snapshot.providerName || 'Media App',
      category: app?.category || 'media',
      snapshot: { ...snapshot },
      updatedAt: Date.now()
    });
    this._reconcile();
  }

  clearTab(tabId) {
    if (!tabId) return;
    const existed = this.snapshotsByTab.delete(tabId);
    if (existed) this._reconcile();
  }

  selectWinningRecord() {
    if (!this.config.enabled || this.config.ownershipMode === 'disabled') {
      return null;
    }
    const entries = Array.from(this.snapshotsByTab.values());
    if (entries.length === 0) return null;

    if (this.config.ownershipMode === 'pinned-app') {
      return entries.find((e) => e.appId === this.config.pinnedAppId) || null;
    }

    if (this.config.ownershipMode === 'active-tab') {
      return entries.find((e) => e.tabId === this.activeTabId) || null;
    }

    // Default 'active-playing': active playing tab first, then any playing tab, then active tab
    const activeEntry = entries.find((e) => e.tabId === this.activeTabId);
    if (activeEntry && activeEntry.snapshot.status === 'playing') return activeEntry;
    const anyPlaying = entries.find((e) => e.snapshot.status === 'playing');
    if (anyPlaying) return anyPlaying;
    return activeEntry || entries[0];
  }

  _reconcile() {
    const winner = this.selectWinningRecord();
    if (!winner) {
      if (this.lastOwnerTabId !== null) {
        this.lastOwnerTabId = null;
        this.sinks.clearDiscord();
        this.sinks.clearPluginPlayback();
      }
      return;
    }

    this.lastOwnerTabId = winner.tabId;
    const snap = { ...winner.snapshot };
    if (!this.config.shareArtwork) {
      delete snap.artworkUrl;
      delete snap.artwork;
    }
    if (!this.config.shareTrackUrl) {
      delete snap.listenUrl;
      delete snap.trackUrl;
    }

    if (this.config.discordEnabled) {
      this.sinks.updateDiscord({
        ...snap,
        appId: winner.appId,
        appName: winner.appName,
        isPlaying: snap.status === 'playing',
        duration: snap.durationMs ? Math.round(snap.durationMs / 1000) : snap.duration || 0,
        currentTime: snap.positionMs ? Math.round(snap.positionMs / 1000) : snap.currentTime || 0,
        artwork: snap.artworkUrl || snap.artwork,
        trackUrl: snap.listenUrl || snap.trackUrl,
        retuneBranded: this.config.showRetuneBrand
      });
    } else {
      this.sinks.clearDiscord();
    }

    this.sinks.emitPluginPlayback(snap);
  }

  getStatus() {
    const winner = this.selectWinningRecord();
    return {
      config: this.getConfig(),
      activeOwnerTabId: winner?.tabId || null,
      activeOwnerAppId: winner?.appId || null,
      activeTitle: winner?.snapshot?.title || null,
      trackedTabCount: this.snapshotsByTab.size
    };
  }
}

module.exports = {
  DEFAULT_PRESENCE_CONFIG,
  PresenceManager
};
