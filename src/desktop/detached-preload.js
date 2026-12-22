'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('retuneDetached', {
  returnToWorkspace: () => ipcRenderer.invoke('retune-detached:return-to-workspace'),
  switchTab: (tabId) => ipcRenderer.invoke('retune-secondary:switch-tab', tabId),
  closeTab: (tabId) => ipcRenderer.invoke('retune-secondary:close-tab', tabId),
  reorderTab: (tabId, targetIndex) => ipcRenderer.invoke('retune-secondary:reorder-tab', tabId, targetIndex),
  startCrossWindowDrag: (payload) => ipcRenderer.invoke('retune:drag:start', payload),
  updateCrossWindowDrag: (payload) => ipcRenderer.send('retune:drag:update', payload),
  completeCrossWindowDrag: () => ipcRenderer.invoke('retune:drag:complete'),
  cancelCrossWindowDrag: () => ipcRenderer.invoke('retune:drag:cancel'),
  onMeta: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const h = (_e, data) => cb(data);
    ipcRenderer.on('retune-detached:meta', h);
    return () => ipcRenderer.removeListener('retune-detached:meta', h);
  },
  onState: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const h = (_e, data) => cb(data);
    ipcRenderer.on('retune-secondary:state', h);
    return () => ipcRenderer.removeListener('retune-secondary:state', h);
  },
  onDragPreview: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const h = (_e, data) => cb(data);
    ipcRenderer.on('retune-secondary:drag-preview', h);
    return () => ipcRenderer.removeListener('retune-secondary:drag-preview', h);
  }
});
