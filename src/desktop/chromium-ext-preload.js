'use strict';

/**
 * Sandboxed Chromium Extension Preload (MV2 & MV3 Host / Popup / Options)
 * Runs with contextIsolation: true, nodeIntegration: false, sandbox: true.
 */

const { contextBridge, ipcRenderer } = require('electron');

function makeEventDispatcher() {
  const listeners = new Set();
  return {
    addListener(fn) {
      if (typeof fn === 'function') listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    hasListener(fn) {
      return listeners.has(fn);
    },
    _emit(...args) {
      let asyncHandled = false;
      for (const fn of listeners) {
        try {
          const res = fn(...args);
          if (res === true) asyncHandled = true;
        } catch (err) {
          console.warn('[Retune CRX Host] Event listener error:', err);
        }
      }
      return asyncHandled;
    }
  };
}

function resolveMaybePromise(promise, cb) {
  if (typeof cb === 'function') {
    promise.then((res) => cb(res)).catch(() => cb(undefined));
  }
  return promise;
}

const extBoot = ipcRenderer.sendSync('retune-crx-ext:get-boot-sync') || { extId: '', manifest: {} };
const extId = extBoot.extId || '';
const manifest = extBoot.manifest || {};

const onMessage = makeEventDispatcher();
const onInstalled = makeEventDispatcher();
const onStorageChanged = makeEventDispatcher();
const onAlarm = makeEventDispatcher();
const onActionClicked = makeEventDispatcher();
const onContextMenuClicked = makeEventDispatcher();
const onWebNavBeforeNavigate = makeEventDispatcher();
const onWebNavCommitted = makeEventDispatcher();
const onWebNavCompleted = makeEventDispatcher();
const onWebNavHistoryStateUpdated = makeEventDispatcher();

const alarmTimers = new Map();

function makeReadOnlyPrivacySetting(defaultValue) {
  return {
    get(_details, cb) {
      return resolveMaybePromise(
        Promise.resolve({ value: defaultValue, levelOfControl: 'not_controllable' }),
        cb
      );
    },
    set(_details, cb) {
      return resolveMaybePromise(Promise.resolve(), cb);
    },
    clear(_details, cb) {
      return resolveMaybePromise(Promise.resolve(), cb);
    },
    onChange: makeEventDispatcher()
  };
}

function makeStorageArea(area) {
  return {
    get(keys, cb) {
      return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:storage-get', area, keys ?? null), cb);
    },
    set(items, cb) {
      return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:storage-set', area, items || {}), cb);
    },
    remove(keys, cb) {
      return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:storage-remove', area, keys), cb);
    },
    clear(cb) {
      return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:storage-clear', area), cb);
    }
  };
}

const actionApi = {
  setBadgeText(details = {}, cb) {
    return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:set-badge', { text: String(details.text ?? '') }), cb);
  },
  setBadgeBackgroundColor(details = {}, cb) {
    return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:set-badge', { color: String(details.color ?? '#00E5FF') }), cb);
  },
  setTitle(details = {}, cb) {
    return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:set-badge', { title: String(details.title ?? '') }), cb);
  },
  getBadgeText(_details, cb) {
    return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:get-badge').then((b) => b?.text || ''), cb);
  },
  onClicked: onActionClicked
};

const chromeApi = {
  runtime: {
    id: extId,
    lastError: null,
    getManifest: () => JSON.parse(JSON.stringify(manifest)),
    getURL: (rel = '') => `retune-ext://${extId}/${String(rel || '').replace(/^\/+/, '')}`,
    sendMessage(message, cb) {
      return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:send-message', message), cb);
    },
    openOptionsPage(cb) {
      return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:open-options'), cb);
    },
    onMessage,
    onInstalled
  },
  storage: {
    local: makeStorageArea('local'),
    sync: makeStorageArea('sync'),
    onChanged: onStorageChanged
  },
  tabs: {
    query(queryInfo, cb) {
      return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:tabs-query', queryInfo || {}), cb);
    },
    sendMessage(tabId, message, cb) {
      return resolveMaybePromise(ipcRenderer.invoke('retune-crx-ext:tabs-send-message', tabId, message), cb);
    }
  },
  action: actionApi,
  browserAction: actionApi,
  alarms: {
    create(nameOrInfo, maybeInfo) {
      const name = typeof nameOrInfo === 'string' ? nameOrInfo : '';
      const info = typeof nameOrInfo === 'object' ? nameOrInfo : maybeInfo || {};
      if (alarmTimers.has(name)) {
        clearTimeout(alarmTimers.get(name));
        clearInterval(alarmTimers.get(name));
      }
      const delayMs = info.delayInMinutes ? info.delayInMinutes * 60_000 : (info.periodInMinutes ? info.periodInMinutes * 60_000 : 1000);
      const fire = () => onAlarm._emit({ name, scheduledTime: Date.now() });
      const handle = info.periodInMinutes
        ? setInterval(fire, Math.max(50, info.periodInMinutes * 60_000))
        : setTimeout(fire, Math.max(20, delayMs));
      alarmTimers.set(name, handle);
    },
    clear(name = '', cb) {
      if (alarmTimers.has(name)) {
        clearTimeout(alarmTimers.get(name));
        clearInterval(alarmTimers.get(name));
        alarmTimers.delete(name);
      }
      return resolveMaybePromise(Promise.resolve(true), cb);
    },
    getAll(cb) {
      const list = Array.from(alarmTimers.keys()).map((name) => ({ name }));
      return resolveMaybePromise(Promise.resolve(list), cb);
    },
    onAlarm
  },
  contextMenus: {
    create(_props, cb) {
      if (typeof cb === 'function') cb();
    },
    removeAll(cb) {
      if (typeof cb === 'function') cb();
    },
    onClicked: onContextMenuClicked
  },
  i18n: {
    getMessage: (key) => ipcRenderer.sendSync('retune-crx-ext:i18n-sync', key) || ''
  },
  webRequest: {
    onBeforeSendHeaders: {
      addListener(filterFn, filter = {}, _extra = []) {
        // Signal scoped header-tag registration cleanly (no eval across processes)
        ipcRenderer.invoke('retune-crx-ext:register-webrequest', { urls: filter?.urls || [] });
        void filterFn;
      }
    }
  },
  webNavigation: {
    onBeforeNavigate: onWebNavBeforeNavigate,
    onCommitted: onWebNavCommitted,
    onCompleted: onWebNavCompleted,
    onHistoryStateUpdated: onWebNavHistoryStateUpdated,
    getFrame(_details, cb) {
      return resolveMaybePromise(Promise.resolve(null), cb);
    },
    getAllFrames(_details, cb) {
      return resolveMaybePromise(Promise.resolve([]), cb);
    }
  },
  privacy: {
    network: {
      networkPredictionEnabled: makeReadOnlyPrivacySetting(false),
      webRTCIPHandlingPolicy: makeReadOnlyPrivacySetting('disable_non_proxied_udp')
    },
    services: {
      autofillEnabled: makeReadOnlyPrivacySetting(false),
      searchSuggestEnabled: makeReadOnlyPrivacySetting(false)
    },
    websites: {
      thirdPartyCookiesAllowed: makeReadOnlyPrivacySetting(false),
      hyperlinkAuditingEnabled: makeReadOnlyPrivacySetting(false)
    }
  }
};

ipcRenderer.on('retune-crx-ext:event', (_event, pkt) => {
  if (!pkt || !pkt.type) return;
  if (pkt.type === 'runtime-message') {
    let replied = false;
    const sendResponse = (reply) => {
      if (replied) return;
      replied = true;
      ipcRenderer.send('retune-crx-ext:message-reply', { replyId: pkt.replyId, reply });
    };
    const isAsync = onMessage._emit(pkt.message, pkt.sender || { id: extId }, sendResponse);
    if (!isAsync && !replied && pkt.replyId) {
      setTimeout(() => {
        if (!replied) sendResponse(undefined);
      }, 15);
    }
  } else if (pkt.type === 'storage-changed') {
    onStorageChanged._emit(pkt.changes || {}, pkt.area || 'local');
  } else if (pkt.type === 'action-clicked') {
    onActionClicked._emit(pkt.tab || { id: 0 });
  } else if (pkt.type === 'installed') {
    onInstalled._emit({ reason: pkt.reason || 'install' });
  } else if (pkt.type === 'web-navigation') {
    const details = pkt.details || {};
    if (pkt.phase === 'onBeforeNavigate') onWebNavBeforeNavigate._emit(details);
    else if (pkt.phase === 'onCommitted') onWebNavCommitted._emit(details);
    else if (pkt.phase === 'onCompleted') onWebNavCompleted._emit(details);
    else if (pkt.phase === 'onHistoryStateUpdated') onWebNavHistoryStateUpdated._emit(details);
  }
});

contextBridge.exposeInMainWorld('__retuneCrxApi', chromeApi);
contextBridge.exposeInMainWorld('browser', chromeApi);
