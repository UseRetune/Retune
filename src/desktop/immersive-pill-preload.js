'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('retuneImmersivePill', {
  returnToWorkspace: () => ipcRenderer.invoke('retune-immersive:return-workspace'),
  openLauncher: () => ipcRenderer.invoke('retune-immersive:open-launcher'),
  notifyHover: (hovered) => ipcRenderer.send('retune-immersive:hover', Boolean(hovered)),
  notifyFocus: (focused) => ipcRenderer.send('retune-immersive:focus', Boolean(focused)),
  onState: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('retune-immersive:state', handler);
    return () => ipcRenderer.removeListener('retune-immersive:state', handler);
  }
});
