(() => {
  'use strict';

  const AUTHORIZED_ORIGINS_KEY = 'retune_authorized_origins';
  const DEFAULT_SETTINGS = {
    cyberThemeEnabled: true,
    pipButtonEnabled: true,
    glowIntensity: 'cyber',
    layoutPreset: 'original',
    themeMode: 'cyberneon',
    safeMode: false
  };

  const statusPill = document.getElementById('status-pill');
  const statusText = document.getElementById('status-text');
  const layoutSelect = document.getElementById('layout-select');
  const themeSelect = document.getElementById('theme-select');
  const glowSelect = document.getElementById('glow-select');
  const togglePipEl = document.getElementById('toggle-pip');
  const btnStudio = document.getElementById('btn-studio');
  const btnPip = document.getElementById('btn-pip');
  const btnEnableSite = document.getElementById('btn-enable-site');
  const btnSafeReset = document.getElementById('btn-safe-reset');

  async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab || null;
  }

  function inferAdapter(hostname) {
    const h = String(hostname || '').toLowerCase();
    if (h === 'music.youtube.com') return 'youtube-music';
    if (h === 'www.youtube.com' || h === 'youtube.com') return 'youtube';
    if (h === 'x.com' || h === 'twitter.com') return 'x-social';
    if (h === 'www.instagram.com' || h === 'instagram.com') return 'instagram-social';
    return 'generic-web';
  }

  async function syncToActiveTab(settings) {
    const tab = await getActiveTab();
    if (!tab?.id || !tab.url?.startsWith('https://')) return;
    const host = new URL(tab.url).hostname;
    const adapterId = inferAdapter(host);
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (cfg) => {
          window.__retuneRuntime?.applyConfig(cfg);
        },
        args: [{
          appId: host,
          adapterId,
          layoutPreset: settings.layoutPreset,
          themeMode: settings.themeMode,
          safeMode: Boolean(settings.safeMode)
        }]
      });
    } catch {
      // Tab not authorized or still loading
    }
  }

  async function saveSettings(patch) {
    const cur = await chrome.storage.sync.get(DEFAULT_SETTINGS);
    const next = { ...cur, ...patch };
    next.cyberThemeEnabled = next.themeMode !== 'native' && !next.safeMode;
    await chrome.storage.sync.set(next);
    render(next);
    await syncToActiveTab(next);
  }

  function render(settings) {
    layoutSelect.value = settings.layoutPreset || 'original';
    themeSelect.value = settings.themeMode || 'cyberneon';
    glowSelect.value = settings.glowIntensity || 'cyber';
    togglePipEl.checked = Boolean(settings.pipButtonEnabled);
  }

  async function refreshStatus() {
    const tab = await getActiveTab();
    if (!tab?.url) {
      statusPill.classList.remove('is-online');
      statusText.textContent = 'No Tab';
      return;
    }
    try {
      const u = new URL(tab.url);
      if (u.hostname === 'music.youtube.com') {
        statusPill.classList.add('is-online');
        statusText.textContent = 'YTM Connected';
        btnEnableSite.textContent = 'Site Authorized';
        btnEnableSite.disabled = true;
        return;
      }
      if (u.protocol === 'https:') {
        const granted = await chrome.permissions.contains({ origins: [`${u.origin}/*`] });
        statusPill.classList.toggle('is-online', granted);
        statusText.textContent = granted ? u.hostname : 'Site Not Granted';
        btnEnableSite.textContent = granted ? 'Site Authorized' : 'Enable on This Site';
        btnEnableSite.disabled = granted;
      }
    } catch {
      statusText.textContent = 'Restricted Page';
    }
  }

  layoutSelect.addEventListener('change', () => saveSettings({ layoutPreset: layoutSelect.value, safeMode: false }));
  themeSelect.addEventListener('change', () => saveSettings({ themeMode: themeSelect.value, safeMode: false }));
  glowSelect.addEventListener('change', () => saveSettings({ glowIntensity: glowSelect.value }));
  togglePipEl.addEventListener('change', () => saveSettings({ pipButtonEnabled: togglePipEl.checked }));

  btnStudio.addEventListener('click', async () => {
    const tab = await getActiveTab();
    if (!tab?.id) return;
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.__retuneRuntime?.toggleStudioMode()
    }).catch(() => {});
  });

  btnPip.addEventListener('click', async () => {
    const tab = await getActiveTab();
    if (!tab?.id) return;
    chrome.tabs.sendMessage(tab.id, { type: 'YTM_CYBER_TOGGLE_PIP' }).catch(() => {});
  });

  btnEnableSite.addEventListener('click', async () => {
    const tab = await getActiveTab();
    if (!tab?.url?.startsWith('https://')) return;
    const u = new URL(tab.url);
    const ok = await chrome.permissions.request({ origins: [`${u.origin}/*`] });
    if (!ok) return;
    const localData = await chrome.storage.local.get({ [AUTHORIZED_ORIGINS_KEY]: {} });
    const map = localData[AUTHORIZED_ORIGINS_KEY] || {};
    map[u.origin] = { enabled: true, layoutPreset: layoutSelect.value, themeMode: themeSelect.value };
    await chrome.storage.local.set({ [AUTHORIZED_ORIGINS_KEY]: map });
    await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['src/runtime/retune-layouts.css'] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/runtime/retune-runtime.js'] });
    await refreshStatus();
    const cur = await chrome.storage.sync.get(DEFAULT_SETTINGS);
    await syncToActiveTab(cur);
  });

  btnSafeReset.addEventListener('click', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, themeMode: 'native', layoutPreset: 'original', safeMode: true });
    statusText.textContent = 'Safe Mode';
  });

  document.addEventListener('DOMContentLoaded', async () => {
    const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
    render(stored);
    await refreshStatus();
  });
})();
