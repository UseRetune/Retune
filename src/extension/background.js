'use strict';

/**
 * Retune MV3 Service Worker (src/extension/background.js)
 * Injects packaged Retune runtime & layout CSS strictly into origins explicitly
 * authorized by the user via chrome.permissions. No remote code execution.
 */

const AUTHORIZED_ORIGINS_KEY = 'retune_authorized_origins';

function inferAdapterForHostname(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (h === 'music.youtube.com') return 'youtube-music';
  if (h === 'www.youtube.com' || h === 'youtube.com') return 'youtube';
  if (h === 'open.spotify.com') return 'spotify-web';
  if (h === 'music.apple.com') return 'apple-music';
  if (h === 'soundcloud.com' || h.endsWith('.soundcloud.com')) return 'soundcloud';
  if (h === 'x.com' || h === 'twitter.com') return 'x-social';
  if (h === 'www.instagram.com' || h === 'instagram.com') return 'instagram-social';
  return 'generic-web';
}

async function applyRetuneToTabIfAuthorized(tabId, urlStr) {
  if (!urlStr || !urlStr.startsWith('https://')) return;
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return;
  }
  if (parsed.hostname === 'music.youtube.com') {
    // Handled natively via manifest content_scripts; push stored Retune config
    const stored = await chrome.storage.sync.get({
      layoutPreset: 'original',
      themeMode: 'cyberneon',
      safeMode: false
    });
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (cfg) => {
          window.__retuneRuntime?.applyConfig(cfg);
        },
        args: [{
          appId: 'youtube-music',
          adapterId: 'youtube-music',
          layoutPreset: stored.layoutPreset,
          themeMode: stored.themeMode,
          safeMode: Boolean(stored.safeMode)
        }]
      });
    } catch {
      // Tab not ready
    }
    return;
  }

  const originPattern = `${parsed.origin}/*`;
  const hasPerm = await chrome.permissions.contains({ origins: [originPattern] });
  if (!hasPerm) return;

  const localData = await chrome.storage.local.get({ [AUTHORIZED_ORIGINS_KEY]: {} });
  const originCfg = localData[AUTHORIZED_ORIGINS_KEY]?.[parsed.origin];
  if (!originCfg || !originCfg.enabled) return;

  try {
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ['src/runtime/retune-layouts.css']
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/runtime/retune-runtime.js']
    });
    const adapterId = inferAdapterForHostname(parsed.hostname);
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (cfg) => {
        window.__retuneRuntime?.applyConfig(cfg);
      },
      args: [{
        appId: parsed.hostname,
        adapterId,
        layoutPreset: originCfg.layoutPreset || 'original',
        themeMode: originCfg.themeMode || 'retune',
        safeMode: Boolean(originCfg.safeMode)
      }]
    });
  } catch {
    // Ignore restricted pages
  }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab?.url) {
    applyRetuneToTabIfAuthorized(tabId, tab.url);
  }
});
