/**
 * Retune Guest App & YTM Desktop Preload Bridge (preload.js)
 *
 * Runs with contextIsolation: true, nodeIntegration: false, sandbox: true.
 * Preserves `window.ytmCyberDesktop` for YouTube Music compatibility and exposes
 * a narrow, app-scoped `window.retuneApp` bridge for `retune-runtime.js`.
 */

const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_SEND_CHANNELS = new Set([
  'ytm-discord:update',
  'ytm-discord:clear'
]);

const hostLower = (typeof window !== 'undefined' && window.location?.hostname || '').toLowerCase();
const pathLower = (typeof window !== 'undefined' && window.location?.pathname || '').toLowerCase();
const isYtmOrigin =
  hostLower === 'music.youtube.com' ||
  ((hostLower === '127.0.0.1' || hostLower === 'localhost') && pathLower.startsWith('/ytm'));

if (isYtmOrigin) {
  contextBridge.exposeInMainWorld('ytmCyberDesktop', {
  isDesktopApp: true,
  platform: process.platform,

  // Discord Rich Presence IPC Bridge
  sendDiscordPresence: (payload) => {
    if (!payload || typeof payload !== 'object') return;
    ipcRenderer.send('ytm-discord:update', payload);
  },
  clearDiscordPresence: () => {
    ipcRenderer.send('ytm-discord:clear');
  },
  send: (channel, data) => {
    if (ALLOWED_SEND_CHANNELS.has(channel)) {
      ipcRenderer.send(channel, data);
    }
  },

  // Window Controls
  minimizeWindow: () => ipcRenderer.invoke('ytm-window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('ytm-window:toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('ytm-window:close'),
  isWindowMaximized: () => ipcRenderer.invoke('ytm-window:is-maximized'),
  onWindowMaximizedChange: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ytm-window:maximized-changed', (_event, isMaximized) => {
      callback(Boolean(isMaximized));
    });
  },

  // Native Persistent Storage Bridge (bypasses browser storage quotas)
  storageGet: (keys) => ipcRenderer.invoke('ytm-storage:get', keys),
  storageSet: (items) => ipcRenderer.invoke('ytm-storage:set', items),

  // Optional Last.fm Scrobbling Engine IPC Bridge
  lastfmGetConfig: () => ipcRenderer.invoke('ytm-lastfm:get-config'),
  lastfmSaveConfig: (cfg) => ipcRenderer.invoke('ytm-lastfm:save-config', cfg),
  lastfmLoginPassword: (creds) => ipcRenderer.invoke('ytm-lastfm:login-password', creds),
  lastfmStartWebAuth: (creds) => ipcRenderer.invoke('ytm-lastfm:start-web-auth', creds),
  lastfmNowPlaying: (track) => ipcRenderer.invoke('ytm-lastfm:now-playing', track),
  lastfmScrobble: (track) => ipcRenderer.invoke('ytm-lastfm:scrobble', track),
  onLastfmAuthUpdate: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ytm-lastfm:auth-updated', (_event, data) => {
      callback(data);
    });
  },

  // Spotify-style Back / Forward Navigation History IPC Bridge
  navGetState: () => ipcRenderer.invoke('ytm-nav:get-state'),
  navBack: () => ipcRenderer.invoke('ytm-nav:back'),
  navForward: () => ipcRenderer.invoke('ytm-nav:forward'),
  onNavStateChange: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('ytm-nav:state-changed', (_event, state) => {
      callback(state);
    });
  },

  // LRCLIB Contribute / Publish IPC Bridge
  lrclibPublish: (payload) => ipcRenderer.invoke('ytm-lrclib:publish', payload),

  // Provider-independent Playback Telemetry & Optional Plugin Host Bridge
  emitPlaybackState: (snapshot) => {
    if (!snapshot || typeof snapshot !== 'object') return;
    ipcRenderer.send('ytm-playback:update', snapshot);
  },
  clearPlaybackState: () => {
    ipcRenderer.send('ytm-playback:clear');
  },
  pluginsList: () => ipcRenderer.invoke('ytm-plugins:list'),
  pluginsGet: (pluginId) => ipcRenderer.invoke('ytm-plugins:get', pluginId),
  pluginsInstall: (pluginId, options) => ipcRenderer.invoke('ytm-plugins:install', pluginId, options),
  pluginsEnable: (pluginId) => ipcRenderer.invoke('ytm-plugins:enable', pluginId),
  pluginsDisable: (pluginId) => ipcRenderer.invoke('ytm-plugins:disable', pluginId),
  pluginsUninstall: (pluginId) => ipcRenderer.invoke('ytm-plugins:uninstall', pluginId),
  pluginsConfigure: (pluginId, patch) => ipcRenderer.invoke('ytm-plugins:configure', pluginId, patch),
  pluginsAction: (pluginId, action, payload) =>
    ipcRenderer.invoke('ytm-plugins:action', pluginId, action, payload),
  onPluginsStateChange: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('ytm-plugins:state-changed', listener);
    return () => ipcRenderer.removeListener('ytm-plugins:state-changed', listener);
  }
  });
}

// Narrow, app-scoped bridge for Retune Universal Runtime inside hosted WebContentsViews
contextBridge.exposeInMainWorld('retuneApp', {
  hostedInShell: true,
  getBootstrapConfig: () => ipcRenderer.invoke('retune-app:bootstrap'),
  reportDiagnostics: (report) => ipcRenderer.send('retune-app:diagnostics', report),
  reportActivity: (activity) => ipcRenderer.send('retune-app:activity', activity),
  toggleMiniPlayer: () => ipcRenderer.invoke('retune-app:toggle-mini-player'),
  openStudio: () => ipcRenderer.invoke('retune-app:open-studio'),
  openResonanceStudio: () => ipcRenderer.invoke('retune-app:open-resonance-studio'),
  openPlaylists: () => ipcRenderer.invoke('retune-app:open-playlists'),
  resonanceProcessPcm: (payload) => ipcRenderer.invoke('retune-app:resonance-process-pcm', payload),
  resonanceResetBuffers: (opts) => ipcRenderer.invoke('retune-app:resonance-reset-buffers', opts),
  resonanceGetActiveMap: (trackIdentity) => ipcRenderer.invoke('retune-app:resonance-get-active-map', trackIdentity),
  syllableStatus: () => ipcRenderer.invoke('retune-app:syllable-status'),
  syllableGetCached: (keyParams) => ipcRenderer.invoke('retune-app:syllable-get-cached', keyParams),
  syllableAlignPcm: (payload) => ipcRenderer.invoke('retune-app:syllable-align-pcm', payload),
  syllableTranscribePcm: (payload) => ipcRenderer.invoke('retune-app:syllable-transcribe-pcm', payload),
  lyricsSearchLrclib: (opts) => ipcRenderer.invoke('retune-app:lyrics-search-lrclib', opts),
  lyricsGetLrclib: (opts) => ipcRenderer.invoke('retune-app:lyrics-get-lrclib', opts),
  lyricsVersionGet: (recordingKey) => ipcRenderer.invoke('retune-app:lyrics-version-get', recordingKey),
  lyricsVersionSave: (recordingKey, record, opts) => ipcRenderer.invoke('retune-app:lyrics-version-save', recordingKey, record, opts),
  lyricsVersionRestore: (recordingKey, mode) => ipcRenderer.invoke('retune-app:lyrics-version-restore', recordingKey, mode),
  lyricsOffsetGet: (recordingKey, revisionHash) => ipcRenderer.invoke('retune-app:lyrics-offset-get', recordingKey, revisionHash),
  lyricsOffsetSet: (recordingKey, revisionHash, offsetMs) => ipcRenderer.invoke('retune-app:lyrics-offset-set', recordingKey, revisionHash, offsetMs),
  lyricsParseImport: (input, meta) => ipcRenderer.invoke('retune-app:lyrics-parse-import', input, meta),
  lyricsImportFileDialog: (meta) => ipcRenderer.invoke('retune-app:lyrics-import-dialog', meta),
  lyricsCompare: (curLines, candLines) => ipcRenderer.invoke('retune-app:lyrics-compare', curLines, candLines),
  openLyricsStudio: (initialPayload) => ipcRenderer.invoke('retune-app:open-lyrics-studio', initialPayload),
  lyricsSourceBroadcast: (detail) => ipcRenderer.send('retune-app:lyrics-source-broadcast', detail),
  transcriptCacheGet: (videoKey) => ipcRenderer.invoke('retune-app:transcript-cache-get', videoKey),
  transcriptCacheSave: (videoKey, record) => ipcRenderer.invoke('retune-app:transcript-cache-save', videoKey, record),
  emitPlaybackState: (snapshot) => {
    if (!snapshot || typeof snapshot !== 'object') return;
    ipcRenderer.send('retune-app:playback-update', snapshot);
  },
  clearPlaybackState: () => {
    ipcRenderer.send('retune-app:playback-clear');
  },
  resonanceReportProtectedMedia: (flag) => ipcRenderer.send('retune-app:resonance-protected-media', Boolean(flag)),
  restoreOfficial: () => ipcRenderer.invoke('retune-app:restore-official'),
  saveStudioLayout: (studioLayout) => ipcRenderer.invoke('retune-app:save-studio-layout', studioLayout),
  updateStageConfig: (stagePatch) => ipcRenderer.invoke('retune-app:update-stage', stagePatch),
  savePresentationPrefs: (patch) => ipcRenderer.invoke('retune-app:save-presentation-prefs', patch),
  addTrackToRetunePlaylist: (track) => ipcRenderer.invoke('retune-app:add-track-playlist', track),
  syncAudioState: (audioState) => ipcRenderer.invoke('retune-app:sync-audio-state', audioState),
  syncThemeState: (themeState) => ipcRenderer.invoke('retune-app:sync-theme-state', themeState),
  pluginStorageGet: (pluginId, key) => ipcRenderer.invoke('retune-app:plugin-storage-get', pluginId, key),
  pluginStorageSet: (pluginId, key, val) => ipcRenderer.invoke('retune-app:plugin-storage-set', pluginId, key, val),
  sendMiniVideoSignal: (signal) => {
    if (signal && typeof signal === 'object') ipcRenderer.send('retune-app:mini-video-signal', signal);
  },
  reportMiniVideoStatus: (status) => {
    if (status && typeof status === 'object') ipcRenderer.send('retune-app:mini-video-status', status);
  },
  onShellCommand: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, cmd) => callback(cmd);
    ipcRenderer.on('retune-app:command', listener);
    return () => ipcRenderer.removeListener('retune-app:command', listener);
  }
});

// Scoped Chromium Extension transport for authorized guest content scripts only
contextBridge.exposeInMainWorld('__retuneCrxTransport', {
  sendMessage: (extId, message) => ipcRenderer.invoke('retune-crx-guest:send-message', extId, message),
  storageGet: (extId, area, keys) => ipcRenderer.invoke('retune-crx-guest:storage-get', extId, area, keys),
  storageSet: (extId, area, items) => ipcRenderer.invoke('retune-crx-guest:storage-set', extId, area, items),
  storageRemove: (extId, area, keys) => ipcRenderer.invoke('retune-crx-guest:storage-remove', extId, area, keys),
  storageClear: (extId, area) => ipcRenderer.invoke('retune-crx-guest:storage-clear', extId, area),
  onMessage: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on('retune-crx-guest:event', listener);
    return () => ipcRenderer.removeListener('retune-crx-guest:event', listener);
  }
});
