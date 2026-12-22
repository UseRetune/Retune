'use strict';

/**
 * Retune Mini Player Preload (src/desktop/mini-player-preload.js)
 * Runs strictly with sandbox: true, contextIsolation: true, nodeIntegration: false.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('retuneMini', {
  getState: () => ipcRenderer.invoke('retune-mini:state'),
  setMode: (mode) => ipcRenderer.invoke('retune-mini:set-mode', mode),
  setPreset: (presetId, opts) => ipcRenderer.invoke('retune-mini:set-preset', presetId, opts),
  setModules: (patch) => ipcRenderer.invoke('retune-mini:set-modules', patch),
  setLyricsPlacement: (placement) => ipcRenderer.invoke('retune-mini:set-lyrics-placement', placement),
  setAspectLock: (flag) => ipcRenderer.invoke('retune-mini:set-aspect-lock', flag),
  setVideoBadgeMode: (mode) => ipcRenderer.invoke('retune-mini:set-video-badge', mode),
  setSmartMode: (flag) => ipcRenderer.invoke('retune-mini:set-smart', flag),
  setPaneProportions: (patch) => ipcRenderer.invoke('retune-mini:set-proportions', patch),
  fitSize: () => ipcRenderer.invoke('retune-mini:fit-size'),
  bringHere: () => ipcRenderer.invoke('retune-mini:bring-here'),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('retune-mini:set-aot', flag),
  control: (action, payload) => ipcRenderer.invoke('retune-mini:control', action, payload),
  sendVideoSignal: (signal) => {
    if (signal && typeof signal === 'object') ipcRenderer.send('retune-mini:video-signal', signal);
  },
  returnToApp: () => ipcRenderer.invoke('retune-mini:return-to-app'),
  close: () => ipcRenderer.invoke('retune-mini:close'),
  onState: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('retune-mini:state-changed', listener);
    return () => ipcRenderer.removeListener('retune-mini:state-changed', listener);
  },
  onVideoSignal: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, signal) => callback(signal);
    ipcRenderer.on('retune-mini:video-signal', listener);
    return () => ipcRenderer.removeListener('retune-mini:video-signal', listener);
  }
});
