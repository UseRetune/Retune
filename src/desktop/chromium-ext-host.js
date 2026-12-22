'use strict';

/**
 * Chromium Extension Host (src/desktop/chromium-ext-host.js)
 *
 * Hosts MV2 background pages/scripts and MV3 service workers inside hidden sandboxed
 * BrowserWindows served over `retune-ext://<extId>/...`, plus popup/options windows
 * and app-scoped IPC routing to authorized guest tabs.
 */

const fs = require('fs');
const path = require('path');
const { BrowserWindow } = require('electron');
const { sanitizeRelPath } = require('../core/chromium-extension-manager');
const { authorizeGuestEvent, assertValidString, hasForbiddenObjectKeys } = require('../core/ipc-auth');

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

class ChromiumExtensionHost {
  constructor({ repoRoot, chromiumExtManager, windowManager }) {
    this.repoRoot = repoRoot;
    this.manager = chromiumExtManager;
    this.windowManager = windowManager;
    this.bgWindows = new Map(); // extId -> BrowserWindow
    this.popupWindow = null;
    this.optionsWindows = new Map(); // extId -> BrowserWindow
    this.webContentsToExt = new Map(); // webContentsId -> extId
    this.pendingReplies = new Map(); // replyId -> { resolve, timer }
    this.lastErrors = new Map(); // extId -> string[]
    this.replySeq = 0;
  }

  registerProtocol(protocol) {
    if (!protocol || typeof protocol.handle !== 'function') return;
    protocol.handle('retune-ext', async (request) => {
      try {
        const parsed = new URL(request.url);
        const extId = parsed.hostname;
        const ext = this.manager.getExtension(extId);
        if (!ext) {
          return new Response('Extension not found', { status: 404 });
        }
        const rel = sanitizeRelPath(decodeURIComponent(parsed.pathname || '/'));
        if (!rel) {
          return new Response('Invalid path', { status: 400 });
        }

        if (rel === '_retune_bg.html') {
          const html = this._buildBackgroundHtml(ext);
          return new Response(html, {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' }
          });
        }

        if (rel === '_retune_chrome_shim.js') {
          const shim = [
            '(() => {',
            '  if (!window.__retuneCrxApi) return;',
            '  try {',
            '    Object.defineProperty(window, "chrome", {',
            '      value: window.__retuneCrxApi,',
            '      configurable: true,',
            '      enumerable: true,',
            '      writable: true',
            '    });',
            '  } catch {',
            '    window.chrome = window.__retuneCrxApi;',
            '  }',
            '  window.browser = window.__retuneCrxApi;',
            '})();'
          ].join('\n');
          return new Response(shim, {
            status: 200,
            headers: { 'content-type': 'application/javascript; charset=utf-8' }
          });
        }

        const realRoot = fs.realpathSync(ext.installPath);
        const candidate = path.resolve(realRoot, rel);
        if (!candidate.startsWith(realRoot + path.sep) && candidate !== realRoot) {
          return new Response('Forbidden path traversal', { status: 403 });
        }
        if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
          return new Response('Not found', { status: 404 });
        }
        const realFile = fs.realpathSync(candidate);
        if (!realFile.startsWith(realRoot + path.sep) && realFile !== realRoot) {
          return new Response('Forbidden symlink escape', { status: 403 });
        }

        const extName = path.extname(realFile).toLowerCase();
        if (extName === '.html' || extName === '.htm') {
          let htmlText = fs.readFileSync(realFile, 'utf8');
          const shimTag = `<script src="retune-ext://${ext.id}/_retune_chrome_shim.js"></script>`;
          if (/<head[^>]*>/i.test(htmlText)) {
            htmlText = htmlText.replace(/<head([^>]*)>/i, `<head$1>${shimTag}`);
          } else {
            htmlText = `${shimTag}\n${htmlText}`;
          }
          return new Response(htmlText, {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' }
          });
        }
        const bytes = fs.readFileSync(realFile);
        return new Response(bytes, {
          status: 200,
          headers: {
            'content-type': MIME_MAP[extName] || 'application/octet-stream'
          }
        });
      } catch {
        return new Response('Internal protocol error', { status: 500 });
      }
    });
  }

  _buildBackgroundHtml(ext) {
    const manifest = this.manager.getManifest(ext.id) || {};
    const mv = Number(manifest.manifest_version);
    const bg = manifest.background || {};
    const scriptTags = [];

    if (mv === 3 && bg.service_worker) {
      const clean = sanitizeRelPath(bg.service_worker);
      if (clean) {
        const typeAttr = bg.type === 'module' ? ' type="module"' : '';
        scriptTags.push(`<script${typeAttr} src="retune-ext://${ext.id}/${clean}"></script>`);
      }
    } else if (mv === 2 && Array.isArray(bg.scripts)) {
      for (const s of bg.scripts) {
        const clean = sanitizeRelPath(s);
        if (clean) {
          scriptTags.push(`<script src="retune-ext://${ext.id}/${clean}"></script>`);
        }
      }
    }

    return [
      '<!DOCTYPE html><html><head><meta charset="utf-8">',
      `<meta http-equiv="Content-Security-Policy" content="default-src 'self' retune-ext://*; script-src 'self' retune-ext://*; style-src 'self' 'unsafe-inline' retune-ext://*;">`,
      `<title>Retune CRX Background</title><script src="retune-ext://${ext.id}/_retune_chrome_shim.js"></script></head><body>`,
      ...scriptTags,
      '</body></html>'
    ].join('\n');
  }

  _resolveBackgroundEntry(ext) {
    const manifest = this.manager.getManifest(ext.id) || {};
    const mv = Number(manifest.manifest_version);
    const bg = manifest.background || {};
    if (mv === 2 && bg.page) {
      const clean = sanitizeRelPath(bg.page);
      if (clean) return `retune-ext://${ext.id}/${clean}`;
    }
    if ((mv === 2 && Array.isArray(bg.scripts) && bg.scripts.length > 0) || (mv === 3 && bg.service_worker)) {
      return `retune-ext://${ext.id}/_retune_bg.html`;
    }
    return null;
  }

  startExtension(extId) {
    const ext = this.manager.getExtension(extId);
    if (!ext || !ext.enabled) return false;
    if (this.bgWindows.has(extId)) return true;

    const entryUrl = this._resolveBackgroundEntry(ext);
    if (!entryUrl) return false;

    const preloadPath = path.join(this.repoRoot, 'src', 'desktop', 'chromium-ext-preload.js');
    const win = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      skipTaskbar: true,
      focusable: false,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    });

    const wcId = win.webContents.id;
    this.webContentsToExt.set(wcId, extId);
    this.bgWindows.set(extId, win);

    win.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 2) {
        const arr = this.lastErrors.get(extId) || [];
        arr.push(`console(${level}): ${msg}`);
        this.lastErrors.set(extId, arr.slice(-10));
      }
    });

    win.webContents.on('did-fail-load', (_e, code, desc, url) => {
      const arr = this.lastErrors.get(extId) || [];
      arr.push(`fail-load(${code}): ${desc} (${url})`);
      this.lastErrors.set(extId, arr.slice(-10));
    });

    win.webContents.on('did-finish-load', () => {
      if (!win.isDestroyed()) {
        win.webContents.send('retune-crx-ext:event', { type: 'installed', reason: 'enable' });
      }
    });

    win.on('closed', () => {
      this.webContentsToExt.delete(wcId);
      this.bgWindows.delete(extId);
    });

    win.loadURL(entryUrl);
    return true;
  }

  stopExtension(extId) {
    const bgWin = this.bgWindows.get(extId);
    if (bgWin && !bgWin.isDestroyed()) {
      bgWin.close();
    }
    this.bgWindows.delete(extId);

    const optWin = this.optionsWindows.get(extId);
    if (optWin && !optWin.isDestroyed()) {
      optWin.close();
    }
    this.optionsWindows.delete(extId);

    // Strip injected styles inside active tabs cleanly
    for (const [, entry] of this.windowManager.tabViews) {
      if (entry?.view && !entry.view.webContents.isDestroyed()) {
        entry.view.webContents
          .executeJavaScript(`window.__retuneCrxRunner?.clearInjected(${JSON.stringify(extId)})`, true)
          .catch(() => {});
      }
    }
  }

  _hasActiveDemand(ext) {
    if (!ext || !ext.enabled) return false;
    // Keep host running when popup/options is open OR any workspace tab is authorized for this extension
    const hasOpenPopup =
      this.popupWindow && !this.popupWindow.isDestroyed() && this.webContentsToExt.get(this.popupWindow.webContents.id) === ext.id;
    const optWin = this.optionsWindows.get(ext.id);
    const hasOpenOptions = Boolean(optWin && !optWin.isDestroyed());
    if (hasOpenPopup || hasOpenOptions) return true;

    const workspaces = this.windowManager?.workspaceStore?.getSnapshot?.().workspaces || [];
    for (const ws of workspaces) {
      for (const tab of ws.tabs || []) {
        if (this.manager.isExtensionAuthorizedForApp(ext.id, tab.appId)) {
          return true;
        }
      }
    }
    return false;
  }

  syncExtensions(safeMode = false, opts = {}) {
    const eager = opts.eager === true;
    const list = this.manager.listExtensions();
    for (const ext of list) {
      if (safeMode || !ext.enabled) {
        this.stopExtension(ext.id);
      } else if (eager || this._hasActiveDemand(ext)) {
        this.startExtension(ext.id);
      } else {
        // Demand-driven lifecycle: don't hold idle Chromium extension renderer processes
        const bgWin = this.bgWindows.get(ext.id);
        if (bgWin && !bgWin.isDestroyed()) {
          bgWin.close();
          this.bgWindows.delete(ext.id);
        }
      }
    }
  }

  _collectAllTabsForExt(extId) {
    const out = [];
    const seen = new Set();
    const activeWs = this.windowManager?.workspaceStore?.getActiveWorkspace?.();
    const workspaces = this.windowManager?.workspaceStore?.getSnapshot?.().workspaces || [];
    for (const ws of workspaces) {
      for (const t of ws.tabs || []) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        if (!this.manager.isExtensionAuthorizedForApp(extId, t.appId)) continue;
        const entry = this.windowManager?.tabViews?.get?.(t.id);
        out.push({
          tab: t,
          windowId: entry?.windowId || 'main',
          active: ws.id === activeWs?.id && t.id === activeWs?.activeTabId
        });
      }
    }
    return out;
  }

  dispatchWebNavigation(phase, { tabId, appId, url, frameId = 0, parentFrameId = -1 }) {
    if (!appId || !url || url === 'about:blank') return;
    const list = this.manager.listExtensions();
    for (const ext of list) {
      if (!this.manager.isExtensionAuthorizedForApp(ext.id, appId)) continue;
      const bgWin = this.bgWindows.get(ext.id);
      if (!bgWin || bgWin.isDestroyed()) continue;
      const authorizedTabs = this._collectAllTabsForExt(ext.id);
      const idx = authorizedTabs.findIndex((item) => item.tab.id === tabId);
      const entry = this.windowManager?.tabViews?.get?.(tabId);
      bgWin.webContents.send('retune-crx-ext:event', {
        type: 'web-navigation',
        phase,
        details: {
          tabId: idx >= 0 ? idx + 1 : 0,
          retuneTabId: tabId,
          windowId: entry?.windowId || 'main',
          appId,
          url,
          frameId,
          parentFrameId,
          timeStamp: Date.now()
        }
      });
    }
  }

  openPopup(extId, tabId = null) {
    const ext = this.manager.getExtension(extId);
    if (!ext || !ext.enabled) return { ok: false, error: 'Extension is disabled.' };
    this.startExtension(extId);
    if (!ext.popupPage) {
      // No popup configured — trigger action.onClicked event on background host cleanly
      const bgWin = this.bgWindows.get(extId);
      if (bgWin && !bgWin.isDestroyed()) {
        bgWin.webContents.send('retune-crx-ext:event', {
          type: 'action-clicked',
          tab: { id: tabId || 0 }
        });
      }
      return { ok: true, triggeredClickedEvent: true };
    }

    if (this.popupWindow && !this.popupWindow.isDestroyed()) {
      this.popupWindow.close();
    }

    const preloadPath = path.join(this.repoRoot, 'src', 'desktop', 'chromium-ext-preload.js');
    const win = new BrowserWindow({
      width: 380,
      height: 480,
      title: `${ext.name}`,
      backgroundColor: '#07090F',
      autoHideMenuBar: true,
      parent: this.windowManager?.shellWindow || undefined,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    });

    const wcId = win.webContents.id;
    this.webContentsToExt.set(wcId, extId);
    this.popupWindow = win;
    win.on('closed', () => {
      this.webContentsToExt.delete(wcId);
      if (this.popupWindow === win) this.popupWindow = null;
    });
    win.loadURL(`retune-ext://${extId}/${ext.popupPage}`);
    return { ok: true };
  }

  openOptions(extId) {
    const ext = this.manager.getExtension(extId);
    if (!ext || !ext.optionsPage) return { ok: false, error: 'Extension does not define an options page.' };
    if (ext.enabled) this.startExtension(extId);
    const existing = this.optionsWindows.get(extId);
    if (existing && !existing.isDestroyed()) {
      existing.focus();
      return { ok: true };
    }

    const preloadPath = path.join(this.repoRoot, 'src', 'desktop', 'chromium-ext-preload.js');
    const win = new BrowserWindow({
      width: 680,
      height: 540,
      title: `${ext.name} — Options`,
      backgroundColor: '#07090F',
      autoHideMenuBar: true,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    });
    const wcId = win.webContents.id;
    this.webContentsToExt.set(wcId, extId);
    this.optionsWindows.set(extId, win);
    win.on('closed', () => {
      this.webContentsToExt.delete(wcId);
      this.optionsWindows.delete(extId);
    });
    win.loadURL(`retune-ext://${extId}/${ext.optionsPage}`);
    return { ok: true };
  }

  async injectMatchingContentScripts(webContents, app, safeMode = false) {
    if (!webContents || webContents.isDestroyed() || safeMode || !app) return 0;
    const url = webContents.getURL() || '';
    if (!url || url === 'about:blank') return 0;

    const bundles = this.manager.getContentScriptsForContext({ appId: app.id, url, safeMode });
    if (bundles.length === 0) return 0;

    const shimPath = path.join(this.repoRoot, 'src', 'runtime', 'chromium-ext-shim.js');
    if (!webContents.__retuneCrxShimInjected && fs.existsSync(shimPath)) {
      await webContents.executeJavaScript(fs.readFileSync(shimPath, 'utf8'), true);
      webContents.__retuneCrxShimInjected = true;
    }

    const count = await webContents.executeJavaScript(
      `window.__retuneCrxRunner ? window.__retuneCrxRunner.runBundles(${JSON.stringify(bundles)}) : 0`,
      true
    );
    return Number(count) || 0;
  }

  _sendRuntimeMessageToExt(extId, message, sender = {}) {
    const bgWin = this.bgWindows.get(extId);
    if (!bgWin || bgWin.isDestroyed()) return Promise.resolve(undefined);
    const replyId = `r-${++this.replySeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingReplies.delete(replyId);
        resolve(undefined);
      }, 1500);
      this.pendingReplies.set(replyId, { resolve, timer });
      bgWin.webContents.send('retune-crx-ext:event', {
        type: 'runtime-message',
        replyId,
        message,
        sender
      });
    });
  }

  _broadcastStorageChange(extId, area, changes) {
    if (!changes || Object.keys(changes).length === 0) return;
    const bgWin = this.bgWindows.get(extId);
    if (bgWin && !bgWin.isDestroyed()) {
      bgWin.webContents.send('retune-crx-ext:event', { type: 'storage-changed', area, changes });
    }
    if (this.popupWindow && !this.popupWindow.isDestroyed() && this.webContentsToExt.get(this.popupWindow.webContents.id) === extId) {
      this.popupWindow.webContents.send('retune-crx-ext:event', { type: 'storage-changed', area, changes });
    }
    for (const [, entry] of this.windowManager.tabViews) {
      if (this.manager.isExtensionAuthorizedForApp(extId, entry.appId) && !entry.view.webContents.isDestroyed()) {
        entry.view.webContents.send('retune-crx-guest:event', {
          kind: 'storage-changed',
          extId,
          area,
          changes
        });
      }
    }
  }

  registerIpc(ipcMain) {
    const resolveExtSender = (event) => {
      const extId = this.webContentsToExt.get(event.sender.id);
      if (!extId) throw new Error('Unauthorized CRX extension IPC sender.');
      return extId;
    };

    ipcMain.on('retune-crx-ext:get-boot-sync', (event) => {
      const extId = this.webContentsToExt.get(event.sender.id);
      if (!extId) {
        event.returnValue = null;
        return;
      }
      event.returnValue = {
        extId,
        manifest: this.manager.getManifest(extId) || {}
      };
    });

    ipcMain.on('retune-crx-ext:i18n-sync', (event, key) => {
      const extId = this.webContentsToExt.get(event.sender.id);
      event.returnValue = extId ? this.manager.getI18nMessage(extId, String(key || '')) : '';
    });

    ipcMain.on('retune-crx-ext:message-reply', (event, data) => {
      if (!this.webContentsToExt.has(event.sender.id) || !data?.replyId) return;
      const pending = this.pendingReplies.get(data.replyId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingReplies.delete(data.replyId);
        pending.resolve(data.reply);
      }
    });

    ipcMain.handle('retune-crx-ext:storage-get', (event, area, keys) => {
      const extId = resolveExtSender(event);
      return this.manager.storageGet(extId, area, keys);
    });

    ipcMain.handle('retune-crx-ext:storage-set', (event, area, items) => {
      const extId = resolveExtSender(event);
      const changes = this.manager.storageSet(extId, area, items);
      this._broadcastStorageChange(extId, area, changes);
      return true;
    });

    ipcMain.handle('retune-crx-ext:storage-remove', (event, area, keys) => {
      const extId = resolveExtSender(event);
      const changes = this.manager.storageRemove(extId, area, keys);
      this._broadcastStorageChange(extId, area, changes);
      return true;
    });

    ipcMain.handle('retune-crx-ext:storage-clear', (event, area) => {
      const extId = resolveExtSender(event);
      const changes = this.manager.storageClear(extId, area);
      this._broadcastStorageChange(extId, area, changes);
      return true;
    });

    ipcMain.handle('retune-crx-ext:set-badge', (event, patch) => {
      const extId = resolveExtSender(event);
      const res = this.manager.setBadge(extId, patch);
      this.windowManager.broadcastState();
      return res;
    });

    ipcMain.handle('retune-crx-ext:get-badge', (event) => {
      const extId = resolveExtSender(event);
      return this.manager.badgeState.get(extId) || { text: '', color: '#00E5FF', title: '' };
    });

    ipcMain.handle('retune-crx-ext:send-message', (event, message) => {
      const extId = resolveExtSender(event);
      return this._sendRuntimeMessageToExt(extId, message, { id: extId });
    });

    ipcMain.handle('retune-crx-ext:open-options', (event) => {
      const extId = resolveExtSender(event);
      return this.openOptions(extId);
    });

    ipcMain.handle('retune-crx-ext:tabs-query', (event) => {
      const extId = resolveExtSender(event);
      const ext = this.manager.getExtension(extId);
      if (!ext || !ext.enabled) return [];
      return this._collectAllTabsForExt(extId).map((item, idx) => ({
        id: idx + 1,
        retuneTabId: item.tab.id,
        windowId: item.windowId,
        appId: item.tab.appId,
        title: item.tab.title,
        url: item.tab.url,
        active: item.active
      }));
    });

    ipcMain.handle('retune-crx-ext:tabs-send-message', async (event, tabId, message) => {
      const extId = resolveExtSender(event);
      const ext = this.manager.getExtension(extId);
      if (!ext || !ext.enabled) return undefined;
      const authorizedTabs = this._collectAllTabsForExt(extId);
      const hit = typeof tabId === 'number'
        ? authorizedTabs[tabId - 1]
        : authorizedTabs.find((item) => item.tab.id === tabId);
      if (!hit) return undefined;
      const tab = hit.tab;
      const entry = this.windowManager.tabViews.get(tab.id);
      if (!entry || entry.view.webContents.isDestroyed()) return undefined;
      entry.view.webContents.send('retune-crx-guest:event', {
        kind: 'runtime-message',
        extId,
        message,
        senderTab: { id: tabId, url: tab.url, title: tab.title }
      });
      return { delivered: true };
    });

    ipcMain.handle('retune-crx-ext:register-webrequest', (event, info) => {
      const extId = resolveExtSender(event);
      return { ok: true, scopedToExt: extId, urls: info?.urls || [] };
    });

    // --- Guest Content-Script Scoped IPC (enforces appId, origin, frame & schema authorization!) ---
    const ALLOWED_STORAGE_AREAS = new Set(['local', 'sync', 'session']);
    const resolveGuestAuthorizedExt = (event, extId, area = null) => {
      const cleanExtId = assertValidString(extId, 128);
      if (!cleanExtId) return null;
      if (area !== null && !ALLOWED_STORAGE_AREAS.has(String(area))) return null;
      const ctx = authorizeGuestEvent(event, this.windowManager);
      if (!ctx || !this.manager.isExtensionAuthorizedForApp(cleanExtId, ctx.appId)) {
        return null;
      }
      return ctx;
    };

    ipcMain.handle('retune-crx-guest:send-message', (event, extId, message) => {
      const ctx = resolveGuestAuthorizedExt(event, extId);
      if (!ctx || hasForbiddenObjectKeys(message)) return undefined;
      return this._sendRuntimeMessageToExt(extId, message, {
        id: extId,
        tab: { id: 1, retuneTabId: ctx.tabId, appId: ctx.appId, url: ctx.frameUrl || event.sender.getURL() }
      });
    });

    ipcMain.handle('retune-crx-guest:storage-get', (event, extId, area, keys) => {
      if (!resolveGuestAuthorizedExt(event, extId, area)) return {};
      return this.manager.storageGet(extId, area, keys);
    });

    ipcMain.handle('retune-crx-guest:storage-set', (event, extId, area, items) => {
      if (!resolveGuestAuthorizedExt(event, extId, area) || hasForbiddenObjectKeys(items)) return false;
      const changes = this.manager.storageSet(extId, area, items);
      this._broadcastStorageChange(extId, area, changes);
      return true;
    });

    ipcMain.handle('retune-crx-guest:storage-remove', (event, extId, area, keys) => {
      if (!resolveGuestAuthorizedExt(event, extId, area)) return false;
      const changes = this.manager.storageRemove(extId, area, keys);
      this._broadcastStorageChange(extId, area, changes);
      return true;
    });

    ipcMain.handle('retune-crx-guest:storage-clear', (event, extId, area) => {
      if (!resolveGuestAuthorizedExt(event, extId, area)) return false;
      const changes = this.manager.storageClear(extId, area);
      this._broadcastStorageChange(extId, area, changes);
      return true;
    });
  }

  shutdown() {
    for (const [extId] of this.bgWindows) {
      this.stopExtension(extId);
    }
    if (this.popupWindow && !this.popupWindow.isDestroyed()) {
      this.popupWindow.close();
    }
    for (const [, p] of this.pendingReplies) {
      clearTimeout(p.timer);
      p.resolve(undefined);
    }
    this.pendingReplies.clear();
  }
}

module.exports = { ChromiumExtensionHost };
