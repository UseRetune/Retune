(() => {
  'use strict';

  if (window.__retuneCrxRunner) return;

  const injectedRecords = new Set();
  const messageListeners = new Map(); // extId -> Set<fn>
  const storageListeners = new Map(); // extId -> Set<fn>

  function makeStorageArea(extId, area) {
    const t = window.__retuneCrxTransport;
    const call = (method, ...args) => {
      if (!t || typeof t[method] !== 'function') return Promise.resolve({});
      return t[method](extId, area, ...args);
    };
    return {
      get(keys, cb) {
        const p = call('storageGet', keys ?? null);
        if (typeof cb === 'function') p.then((res) => cb(res || {}));
        return p;
      },
      set(items, cb) {
        const p = call('storageSet', items || {});
        if (typeof cb === 'function') p.then(() => cb());
        return p;
      },
      remove(keys, cb) {
        const p = call('storageRemove', keys);
        if (typeof cb === 'function') p.then(() => cb());
        return p;
      },
      clear(cb) {
        const p = call('storageClear');
        if (typeof cb === 'function') p.then(() => cb());
        return p;
      }
    };
  }

  function createScopedChrome(extId, manifest) {
    if (!messageListeners.has(extId)) messageListeners.set(extId, new Set());
    if (!storageListeners.has(extId)) storageListeners.set(extId, new Set());

    const msgSet = messageListeners.get(extId);
    const storSet = storageListeners.get(extId);

    const api = {
      runtime: {
        id: extId,
        lastError: null,
        getManifest: () => JSON.parse(JSON.stringify(manifest || {})),
        getURL: (rel = '') => `retune-ext://${extId}/${String(rel || '').replace(/^\/+/, '')}`,
        sendMessage(message, cb) {
          const t = window.__retuneCrxTransport;
          const p = t && typeof t.sendMessage === 'function'
            ? t.sendMessage(extId, message)
            : Promise.resolve(undefined);
          if (typeof cb === 'function') {
            p.then((reply) => cb(reply)).catch(() => cb(undefined));
          }
          return p;
        },
        onMessage: {
          addListener(fn) {
            if (typeof fn === 'function') msgSet.add(fn);
          },
          removeListener(fn) {
            msgSet.delete(fn);
          },
          hasListener(fn) {
            return msgSet.has(fn);
          }
        }
      },
      storage: {
        local: makeStorageArea(extId, 'local'),
        sync: makeStorageArea(extId, 'sync'),
        onChanged: {
          addListener(fn) {
            if (typeof fn === 'function') storSet.add(fn);
          },
          removeListener(fn) {
            storSet.delete(fn);
          },
          hasListener(fn) {
            return storSet.has(fn);
          }
        }
      },
      i18n: {
        getMessage: (key) => {
          const msgs = manifest?.__i18n || {};
          return msgs[key] || '';
        }
      }
    };

    return api;
  }

  if (window.__retuneCrxTransport && typeof window.__retuneCrxTransport.onMessage === 'function') {
    window.__retuneCrxTransport.onMessage((packet) => {
      if (!packet || !packet.extId) return;
      if (packet.kind === 'runtime-message') {
        const set = messageListeners.get(packet.extId);
        if (!set) return;
        for (const fn of set) {
          try {
            fn(packet.message, { id: packet.extId, tab: packet.senderTab || null }, (reply) => {
              if (packet.replyId && window.__retuneCrxTransport?.sendReply) {
                window.__retuneCrxTransport.sendReply(packet.extId, packet.replyId, reply);
              }
            });
          } catch (err) {
            console.warn(`[Retune CRX ${packet.extId}] onMessage error:`, err);
          }
        }
      } else if (packet.kind === 'storage-changed') {
        const set = storageListeners.get(packet.extId);
        if (!set) return;
        for (const fn of set) {
          try {
            fn(packet.changes || {}, packet.area || 'local');
          } catch {
            // ignore
          }
        }
      }
    });
  }

  window.__retuneCrxRunner = {
    runBundles(bundles = []) {
      if (!Array.isArray(bundles)) return 0;
      let ran = 0;
      for (const bundle of bundles) {
        if (!bundle || !bundle.extId || !Array.isArray(bundle.scripts)) continue;
        const chromeFacade = createScopedChrome(bundle.extId, bundle.manifest || {});
        for (const cs of bundle.scripts) {
          for (const cssText of cs.css || []) {
            const style = document.createElement('style');
            style.setAttribute('data-retune-crx-style', bundle.extId);
            style.textContent = cssText;
            (document.head || document.documentElement).appendChild(style);
          }
          for (const jsObj of cs.js || []) {
            const runKey = `${bundle.extId}:${jsObj.path}:${location.href}`;
            if (injectedRecords.has(runKey)) continue;
            injectedRecords.add(runKey);
            try {
              const fn = new Function('chrome', 'browser', `"use strict";\n${jsObj.code}`);
              fn(chromeFacade, chromeFacade);
              ran += 1;
            } catch (err) {
              console.warn(`[Retune CRX ${bundle.extId}] Content script "${jsObj.path}" failed:`, err);
            }
          }
        }
      }
      return ran;
    },
    clearInjected(extId = null) {
      if (extId) {
        document.querySelectorAll(`[data-retune-crx-style="${CSS.escape(extId)}"]`).forEach((n) => n.remove());
        for (const key of Array.from(injectedRecords)) {
          if (key.startsWith(`${extId}:`)) injectedRecords.delete(key);
        }
      } else {
        document.querySelectorAll('[data-retune-crx-style]').forEach((n) => n.remove());
        injectedRecords.clear();
      }
    }
  };
})();
