/**
 * YTM CyberNeon — Standalone Desktop & MV3 UI/UX Engine (content.js)
 *
 * Architecture:
 * 1. Native Windows 11 WCO Draggable Title Bar & Cross-Environment Storage Bridge
 * 2. Native Discord Rich Presence (RPC) IPC Telemetry Engine (Track, Artist, Album Art, Timestamps)
 * 3. Deep Shadow-DOM Piercing, Polymer UI Overhaul & Bulletproof Native "Lyrics" Tab Hijack
 * 4. Authoritative LRCLIB Synced Lyrics Engine + Manual Search & Track Binding UI
 * 5. Smooth Cross-Fading Ambient Cover Art Background (z-index: -999, blur(100px) brightness(0.3) grayscale(0.5))
 * 6. Bottom-Anchored 240Hz Web Audio API Reactive Neon Aura Visualizer (non-destructive captureStream)
 * 7. Reactive Button Click Pulse/Flash Micro-Interactions & Hybrid PiP Engine
 */

(() => {
  'use strict';

  if (window.__YTM_CYBER_NEON_INITIALIZED__) return;
  window.__YTM_CYBER_NEON_INITIALIZED__ = true;

  // --- Constants & DOM IDs ---
  const TITLEBAR_ID = 'ytm-cyber-desktop-titlebar';
  const TITLEBAR_RPC_BADGE_ID = 'ytm-cyber-rpc-badge';
  const TITLEBAR_LASTFM_BADGE_ID = 'ytm-cyber-lastfm-badge';
  const TITLEBAR_DREAMCOD_BADGE_ID = 'ytm-cyber-dreamcod-badge';
  const NAV_HUB_ID = 'ytm-cyber-nav-hub';
  const NAV_LASTFM_BTN_ID = 'ytm-cyber-lastfm-nav-btn';
  const NAV_PLUGINS_BTN_ID = 'ytm-cyber-plugins-nav-btn';
  const NAV_TELEMETRY_ID = 'ytm-cyber-nav-telemetry';
  const LASTFM_MODAL_ID = 'ytm-cyber-lastfm-modal';
  const DREAMCOD_MODAL_ID = 'ytm-cyber-dreamcod-modal';
  const PIP_BTN_ID = 'ytm-cyber-pip-btn';
  const LYRICS_BTN_ID = 'ytm-cyber-lyrics-btn';
  const VIS_BTN_ID = 'ytm-cyber-vis-btn';
  const FX_BTN_ID = 'ytm-cyber-fx-btn';
  const FX_PANEL_ID = 'ytm-cyber-fx-panel';
  const THEME_BTN_ID = 'ytm-cyber-theme-btn';
  const THEME_PANEL_ID = 'ytm-cyber-theme-panel';
  const LRCLIB_CONTRIBUTE_MODAL_ID = 'ytm-cyber-lrclib-contribute-modal';
  const LYRICS_OVERLAY_ID = 'ytm-cyber-lyrics-overlay';
  const SIDE_LYRICS_HOST_ID = 'ytm-cyber-side-lyrics-host';
  const PLAYER_VIS_CANVAS_ID = 'ytm-cyber-visualizer-canvas';
  const LYRICS_VIS_CANVAS_ID = 'ytm-cyber-lyrics-visualizer-canvas';
  const WALLPAPER_ID = 'ytm-cyber-ambient-wallpaper';
  const TOAST_ID = 'ytm-cyber-toast';
  const SHADOW_STYLE_ID = 'ytm-cyber-shadow-hijack-style';
  const SHADOW_UI_STYLE_ID = 'ytm-cyber-shadow-ui-overhaul';

  const LRCLIB_CACHE_PREFIX = 'lrclib_cache::';
  const LRCLIB_TRACK_PREFIX = 'lrclib_track::';

  const DEFAULT_SETTINGS = {
    cyberThemeEnabled: true,
    glowIntensity: 'cyber', // 'subtle' | 'cyber' | 'overdrive'
    pipButtonEnabled: true
  };

  let currentSettings = { ...DEFAULT_SETTINGS };

  // --- PiP & Live Media State ---
  let trackedVideoElement = null;
  const boundVideoElements = new WeakSet();
  let playerBarObserver = null;
  let lastTrackChangeTimestamp = 0;
  let fallbackVideoElement = null;
  let fallbackCanvas = null;
  let fallbackAnimFrameId = null;
  let fallbackArtworkImg = null;
  let fallbackArtworkUrl = '';

  // --- Ambient Wallpaper State ---
  let activeWallpaperLayer = 0;
  let lastWallpaperArtworkUrl = '';

  // --- Discord RPC Telemetry State ---
  let lastDiscordDispatchSig = '';
  let lastDiscordDispatchTime = 0;

  // --- Generic Desktop Playback Telemetry State ---
  let lastPluginPlaybackSig = '';
  let lastPluginStartedAtMs = 0;
  let lastPluginPositionMs = 0;
  let pluginPlaybackWasActive = false;

  // --- Optional Dreamcod Connect Plugin UI State ---
  let dreamcodUiInitialized = false;
  let isDreamcodModalOpen = false;
  let dreamcodPluginState = null;
  let dreamcodPreviewTimer = null;

  // --- Last.fm Scrobbler State ---
  let lastfmInitialized = false;
  let isLastfmModalOpen = false;
  let lastfmConfig = {
    enabled: false,
    apiKey: '',
    apiSecret: '',
    sessionKey: '',
    username: '',
    hasCredentials: false
  };
  let scrobbleState = {
    trackSig: '',
    title: '',
    artist: '',
    album: '',
    duration: 0,
    startTimestamp: 0,
    accumulatedSeconds: 0,
    lastTickTime: 0,
    nowPlayingSent: false,
    scrobbled: false
  };

  // --- LRCLIB & Bulletproof Native Lyrics Tab Hijack State ---
  let isLyricsOverlayOpen = false;
  let isNativeLyricsTabActive = false;
  let forcedLyricsTabHijack = false;
  let nativeLyricsTabObserver = null;
  const boundPaperTabs = new WeakSet();
  const hiddenNativeElements = new Set();

  let lastTrackSignature = '';
  let lastFetchedTrackId = '';
  let lastObservedVideoTime = 0;
  let lyricsFetchSeq = 0;
  const playbackMetaTracker =
    typeof globalThis.__YTMPlaybackMetadata?.createMetadataTracker === 'function'
      ? globalThis.__YTMPlaybackMetadata.createMetadataTracker()
      : null;
  let currentTrackMeta = {
    generation: 0,
    trackId: '',
    title: '',
    artist: '',
    album: '',
    duration: 0,
    mediaType: 'song',
    artwork: ''
  };
  let parsedLrcLines = []; // Array of { time: number, text: string }
  let plainLyricsText = '';
  let lyricsMode = 'idle'; // 'idle' | 'loading' | 'synced' | 'plain' | 'search'
  let activeLyricIndex = -1;
  let lrclibFetchController = null;
  let manualSearchSeq = 0;
  let manualSearchController = null;
  let lastManualSearchQuery = '';
  let lastManualSearchResults = [];
  let isManualSearchLoading = false;
  let manualSearchStatusMessage = '';

  // --- Web Audio API Opt-In Visualizer State ---
  let isVisualizerActive = false; // Explicitly OFF by default; only runs when user toggles it ON
  let currentVisualizerStyle = 'bars'; // 'bars' | 'spectrum-wave' | 'radial-halo' | 'oscilloscope'
  const boundAudioElements = new WeakMap();
  let audioCtx = null;
  let analyserNode = null;
  let frequencyData = null;
  let timeDomainData = null;
  let smoothedBars = null;
  let visualizerRafId = null;
  let lastFrameTimestamp = 0;

  let playerVisCanvas = null;
  let playerVisCtx = null;
  let playerVisWidth = 0;
  let playerVisHeight = 0;
  let playerVisGradient = null;

  let lyricsVisCanvas = null;
  let lyricsVisCtx = null;
  let lyricsVisWidth = 0;
  let lyricsVisHeight = 0;
  let lyricsVisGradient = null;

  let toastTimeoutId = null;
  let buttonPulseInitialized = false;

  // ===========================================================================
  // 1. DESKTOP WRAPPER TITLE BAR, DISCORD RPC BRIDGE & STORAGE
  // ===========================================================================

  function isDesktopEnvironment() {
    return Boolean(window.ytmCyberDesktop && window.ytmCyberDesktop.isDesktopApp);
  }

  function isRetuneModernPresentation() {
    const root = document.documentElement;
    if (!root) return false;
    return (
      root.getAttribute('data-retune-era') === 'reconstruction' ||
      root.getAttribute('data-retune-safe-mode') === 'true' ||
      root.getAttribute('data-retune-theme-mode') === 'native' ||
      root.getAttribute('data-ytm-cyber-theme') === 'disabled'
    );
  }

  function cleanupLegacyModernDom() {
    try {
      const navBar = document.querySelector('ytmusic-nav-bar');
      const center = navBar?.querySelector('.center-content');
      const searchDock = document.getElementById('ytm-cyber-search-dock');
      const relocatedSearch = document.querySelector('ytmusic-search-box[data-ytm-relocated-search="true"]');
      if (relocatedSearch && center) {
        relocatedSearch.removeAttribute('data-ytm-relocated-search');
        center.appendChild(relocatedSearch);
      }
      searchDock?.remove();
      document.getElementById(NAV_HUB_ID)?.remove();
      document.getElementById(NAV_TELEMETRY_ID)?.remove();
      document.getElementById(WALLPAPER_ID)?.remove();
      document.getElementById(TITLEBAR_ID)?.remove();
      document.getElementById('ytm-framer-deck-card')?.remove();
      document.getElementById('ytm-framer-tab-pill')?.remove();
      document.querySelectorAll('.ytm-framer-orbital-ring, .ytm-sidebar-resize-handle, .ytm-playerbar-resize-handle, .ytm-side-panel-resize-handle, .ytm-search-resize-handle').forEach((n) => n.remove());
      querySelectorAllDeep(`#${SHADOW_UI_STYLE_ID}`).forEach((s) => s.remove());
      document.documentElement?.removeAttribute('data-ytm-custom-theme');
      const playerBar = document.querySelector('ytmusic-player-bar');
      if (playerBar && document.documentElement?.getAttribute('data-retune-safe-mode') === 'true') {
        playerBar.querySelectorAll(`#${PIP_BTN_ID}, #${LYRICS_BTN_ID}, #${VIS_BTN_ID}, #${FX_BTN_ID}, #${THEME_BTN_ID}`).forEach((n) => n.remove());
      }
    } catch {}
  }

  window.addEventListener('retune:era-changed', () => {
    if (isRetuneModernPresentation()) cleanupLegacyModernDom();
  });

  window.addEventListener('retune:media-session-changed', () => {
    try {
      if (isDesktopEnvironment()) emitDesktopPlaybackTelemetry(false, 'media-session');
    } catch {}
  });

  async function universalStorageGet(keys) {
    try {
      if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.storageGet === 'function') {
        return (await window.ytmCyberDesktop.storageGet(keys)) || {};
      }
      if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
        return await chrome.storage.local.get(keys);
      }
    } catch {
      // Fallback to localStorage below
    }

    const result = {};
    try {
      const keyList = Array.isArray(keys)
        ? keys
        : typeof keys === 'string'
          ? [keys]
          : Object.keys(keys || {});
      for (const k of keyList) {
        const raw = window.localStorage.getItem(k);
        if (raw !== null) {
          result[k] = JSON.parse(raw);
        } else if (typeof keys === 'object' && !Array.isArray(keys)) {
          result[k] = keys[k];
        }
      }
    } catch {
      // Ignore localStorage errors
    }
    return result;
  }

  async function universalStorageSet(items) {
    if (!items || typeof items !== 'object') return;
    try {
      if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.storageSet === 'function') {
        await window.ytmCyberDesktop.storageSet(items);
        return;
      }
      if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
        await chrome.storage.local.set(items);
        return;
      }
    } catch {
      // Fallback to localStorage below
    }

    try {
      for (const [k, v] of Object.entries(items)) {
        window.localStorage.setItem(k, JSON.stringify(v));
      }
    } catch {
      // Ignore quota errors
    }
  }

  function injectDesktopTitleBar() {
    if (!isDesktopEnvironment() || !document.body) return;
    if (window.retuneApp?.hostedInShell || document.documentElement.getAttribute('data-retune-shell') === 'true') {
      return;
    }
    document.documentElement.setAttribute('data-ytm-desktop', 'true');

    if (document.getElementById(TITLEBAR_ID)) return;

    const titlebar = document.createElement('header');
    titlebar.id = TITLEBAR_ID;

    const brand = document.createElement('div');
    brand.className = 'ytm-titlebar-brand';

    const led = document.createElement('span');
    led.className = 'ytm-titlebar-led';

    const title = document.createElement('span');
    title.className = 'ytm-titlebar-title';
    title.textContent = 'YouTube Music';

    const tag = document.createElement('span');
    tag.className = 'ytm-titlebar-tag';
    tag.textContent = 'Desktop';

    const rpcBadge = document.createElement('span');
    rpcBadge.id = TITLEBAR_RPC_BADGE_ID;
    rpcBadge.className = 'ytm-titlebar-rpc-status';
    rpcBadge.textContent = 'Discord • Standby';

    const lastfmBadge = document.createElement('button');
    lastfmBadge.type = 'button';
    lastfmBadge.id = TITLEBAR_LASTFM_BADGE_ID;
    lastfmBadge.className = 'ytm-titlebar-lastfm-status';
    lastfmBadge.textContent = 'Last.fm • Setup';
    lastfmBadge.title = 'Configure Optional Last.fm Scrobbling';
    lastfmBadge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openLastfmModal();
    });

    const dreamcodBadge = document.createElement('button');
    dreamcodBadge.type = 'button';
    dreamcodBadge.id = TITLEBAR_DREAMCOD_BADGE_ID;
    dreamcodBadge.className = 'ytm-titlebar-dreamcod-status';
    dreamcodBadge.textContent = 'Dreamcod • Optional';
    dreamcodBadge.title = 'Configure Optional Dreamcod Connect Plugin';
    dreamcodBadge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openDreamcodModal();
    });

    brand.appendChild(led);
    brand.appendChild(title);
    brand.appendChild(tag);
    brand.appendChild(rpcBadge);

    titlebar.appendChild(brand);
    titlebar.appendChild(lastfmBadge);
    titlebar.appendChild(dreamcodBadge);

    document.body.prepend(titlebar);
    updateLastfmBadges();
    updateDreamcodBadges();
  }

  // ===========================================================================
  // 1B. OPTIONAL LAST.FM SCROBBLER ENGINE & CREDENTIALS MODAL
  // ===========================================================================

  function extractPrimaryArtistName(rawArtist) {
    if (!rawArtist) return '';
    return String(rawArtist)
      .split(/\s*(?:,|&|•|\bfeat\.?|\bft\.?|\bwith\b)\s*/i)[0]
      .trim();
  }

  function updateLastfmBadges(customStatus = '') {
    const titlebarBadge = document.getElementById(TITLEBAR_LASTFM_BADGE_ID);
    const navBtn = document.getElementById(NAV_LASTFM_BTN_ID);

    const isConnected = Boolean(lastfmConfig.enabled && lastfmConfig.hasCredentials);
    const userLabel = lastfmConfig.username ? `@${lastfmConfig.username}` : 'Active';

    let badgeText = 'Last.fm • Off';
    if (customStatus) {
      badgeText = `Last.fm • ${customStatus}`;
    } else if (isConnected) {
      badgeText = scrobbleState.scrobbled
        ? `Last.fm • Scrobbled (${userLabel})`
        : `Last.fm • ${userLabel}`;
    } else if (lastfmConfig.hasCredentials && !lastfmConfig.enabled) {
      badgeText = 'Last.fm • Paused';
    } else {
      badgeText = 'Last.fm • Setup';
    }

    if (titlebarBadge) {
      setTextIfChanged(titlebarBadge, badgeText);
      titlebarBadge.classList.toggle('is-connected', isConnected);
      titlebarBadge.classList.toggle('is-scrobbled', Boolean(isConnected && scrobbleState.scrobbled));
    }

    if (navBtn) {
      const navLabel = navBtn.querySelector('.ytm-nav-lastfm-label');
      if (navLabel) {
        setTextIfChanged(
          navLabel,
          isConnected
            ? scrobbleState.scrobbled
              ? `Scrobbled • ${userLabel}`
              : `Last.fm • ${userLabel}`
            : 'Last.fm'
        );
      }
      navBtn.classList.toggle('is-connected', isConnected);
      navBtn.classList.toggle('is-scrobbled', Boolean(isConnected && scrobbleState.scrobbled));
    }
  }

  async function initLastfmScrobbler() {
    if (lastfmInitialized) return;
    lastfmInitialized = true;

    try {
      if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.lastfmGetConfig === 'function') {
        const cfg = await window.ytmCyberDesktop.lastfmGetConfig();
        if (cfg && typeof cfg === 'object') {
          const normalized = cfg.config || cfg;
          lastfmConfig = {
            ...lastfmConfig,
            enabled: Boolean(normalized.enabled),
            apiKey: normalized.apiKey || '',
            apiSecret: '',
            sessionKey: '',
            username: normalized.username || '',
            scrobbleCount: Number(normalized.scrobbleCount) || 0,
            hasApiSecret: Boolean(normalized.hasApiSecret),
            hasSessionKey: Boolean(normalized.hasSessionKey),
            secretPreview: normalized.secretPreview || '',
            sessionPreview: normalized.sessionPreview || '',
            hasCredentials: Boolean(normalized.hasCredentials || normalized.isAuthenticated)
          };
        }
        if (typeof window.ytmCyberDesktop.onLastfmAuthUpdate === 'function') {
          window.ytmCyberDesktop.onLastfmAuthUpdate((updatedPayload) => {
            if (updatedPayload && typeof updatedPayload === 'object') {
              const updatedCfg = updatedPayload.config || updatedPayload;
              lastfmConfig = {
                ...lastfmConfig,
                enabled: Boolean(updatedCfg.enabled),
                apiKey: updatedCfg.apiKey || lastfmConfig.apiKey || '',
                apiSecret: '',
                sessionKey: '',
                username: updatedCfg.username || lastfmConfig.username || '',
                scrobbleCount: Number(updatedCfg.scrobbleCount) || 0,
                hasApiSecret: Boolean(updatedCfg.hasApiSecret ?? lastfmConfig.hasApiSecret),
                hasSessionKey: Boolean(updatedCfg.hasSessionKey ?? true),
                secretPreview: updatedCfg.secretPreview || lastfmConfig.secretPreview || '',
                sessionPreview: updatedCfg.sessionPreview || lastfmConfig.sessionPreview || '',
                hasCredentials: Boolean(updatedCfg.hasCredentials || updatedCfg.isAuthenticated)
              };
              updateLastfmBadges();
              syncLastfmModalFields();
              showCyberToast(
                `Last.fm Connected${lastfmConfig.username ? ` as @${lastfmConfig.username}` : ''}!`
              );
              tickLastfmScrobbler();
            }
          });
        }
      } else {
        const stored = await universalStorageGet({
          lastfmEnabled: false,
          lastfmApiKey: '',
          lastfmApiSecret: '',
          lastfmSessionKey: '',
          lastfmUsername: ''
        });
        lastfmConfig = {
          enabled: Boolean(stored.lastfmEnabled),
          apiKey: stored.lastfmApiKey || '',
          apiSecret: stored.lastfmApiSecret || '',
          sessionKey: stored.lastfmSessionKey || '',
          username: stored.lastfmUsername || '',
          hasCredentials: Boolean(
            stored.lastfmApiKey && stored.lastfmApiSecret && stored.lastfmSessionKey
          )
        };
      }
    } catch {
      // Ignore config bootstrap error
    }

    updateLastfmBadges();
  }

  async function tickLastfmScrobbler() {
    if (!lastfmConfig.enabled || !lastfmConfig.hasCredentials) {
      return;
    }

    const meta = getNowPlayingMeta();
    if (!meta.title) return;

    const liveState = getLivePlaybackState();
    const isPlaying = liveState.isPlaying;
    const primaryArtist = extractPrimaryArtistName(meta.artist) || meta.artist || 'YouTube Music';
    const trackSig = `${normalizeKeySegment(meta.title)}::${normalizeKeySegment(primaryArtist)}`;
    const now = Date.now();

    if (trackSig && trackSig !== scrobbleState.trackSig) {
      scrobbleState = {
        trackSig,
        title: meta.title,
        artist: primaryArtist,
        album: meta.album || '',
        duration: meta.duration || 0,
        startTimestamp: Math.floor(now / 1000),
        accumulatedSeconds: 0,
        lastTickTime: now,
        nowPlayingSent: false,
        scrobbled: false
      };
      updateLastfmBadges();
    }

    if (meta.duration > 0 && scrobbleState.duration === 0) {
      scrobbleState.duration = meta.duration;
    }

    if (!isPlaying) {
      scrobbleState.lastTickTime = now;
      return;
    }

    const elapsedSec = scrobbleState.lastTickTime
      ? Math.min(2.5, Math.max(0, (now - scrobbleState.lastTickTime) / 1000))
      : 1;
    scrobbleState.lastTickTime = now;
    scrobbleState.accumulatedSeconds += elapsedSec;

    // 1. Send Now Playing after 2.5 seconds of active playback
    if (!scrobbleState.nowPlayingSent && scrobbleState.accumulatedSeconds >= 2.5) {
      scrobbleState.nowPlayingSent = true;
      if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.lastfmNowPlaying === 'function') {
        window.ytmCyberDesktop
          .lastfmNowPlaying({
            artist: scrobbleState.artist,
            title: scrobbleState.title,
            track: scrobbleState.title,
            album: scrobbleState.album,
            duration: scrobbleState.duration
          })
          .then((res) => {
            if (res?.ok) {
              updateLastfmBadges('NOW PLAYING');
            }
          })
          .catch(() => {});
      }
    }

    // 2. Scrobble once played for >= 50% of duration (or >= 240s, or >= 45s if duration unknown)
    const dur = scrobbleState.duration || meta.duration || 0;
    const scrobbleThreshold = dur >= 30 ? Math.min(240, Math.max(24, dur * 0.5)) : 45;

    if (
      !scrobbleState.scrobbled &&
      (dur === 0 || dur >= 30) &&
      scrobbleState.accumulatedSeconds >= scrobbleThreshold
    ) {
      scrobbleState.scrobbled = true;
      if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.lastfmScrobble === 'function') {
        window.ytmCyberDesktop
          .lastfmScrobble({
            artist: scrobbleState.artist,
            title: scrobbleState.title,
            track: scrobbleState.title,
            album: scrobbleState.album,
            duration: dur,
            timestamp: scrobbleState.startTimestamp
          })
          .then((res) => {
            if (res?.ok) {
              updateLastfmBadges();
              showCyberToast(`Scrobbled to Last.fm: ${scrobbleState.title}`);
            } else {
              scrobbleState.scrobbled = false;
            }
          })
          .catch(() => {
            scrobbleState.scrobbled = false;
          });
      }
    }
  }

  function ensureLastfmModalDOM() {
    let modal = document.getElementById(LASTFM_MODAL_ID);
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = LASTFM_MODAL_ID;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Last.fm Scrobbler Configuration');

    const stopKeys = (e) => e.stopPropagation();
    modal.addEventListener('keydown', stopKeys);
    modal.addEventListener('keyup', stopKeys);
    modal.addEventListener('keypress', stopKeys);

    const card = document.createElement('div');
    card.className = 'ytm-lastfm-modal-card';
    card.addEventListener('click', (e) => e.stopPropagation());

    window.__retuneSetHtml?.(card, `
      <div class="ytm-lastfm-modal-header">
        <div class="ytm-lastfm-modal-title-wrap">
          <span class="ytm-lastfm-pulse-dot"></span>
          <div>
            <div class="ytm-lastfm-modal-title">LAST.FM // SCROBBLER ENGINE</div>
            <div class="ytm-lastfm-modal-subtitle">Drop in your Last.fm API credentials to automatically scrobble tracks & Now Playing status</div>
          </div>
        </div>
        <button type="button" class="ytm-lastfm-close-btn" aria-label="Close Last.fm Settings">✕</button>
      </div>

      <div class="ytm-lastfm-status-banner" id="ytm-lastfm-status-banner">
        <span class="ytm-lastfm-status-text" id="ytm-lastfm-status-text">Status: Not Connected</span>
        <label class="ytm-lastfm-toggle-wrap">
          <input type="checkbox" id="ytm-lastfm-enabled-input" />
          <span class="ytm-lastfm-toggle-label">Enable Scrobbling</span>
        </label>
      </div>

      <div class="ytm-lastfm-form-grid">
        <div class="ytm-lastfm-field">
          <label for="ytm-lastfm-apikey-input">Last.fm API Key <span>(from last.fm/api/account/create)</span></label>
          <input type="text" id="ytm-lastfm-apikey-input" placeholder="Paste your 32-character Last.fm API Key..." autocomplete="off" />
        </div>
        <div class="ytm-lastfm-field">
          <label for="ytm-lastfm-secret-input">Last.fm Shared Secret</label>
          <input type="password" id="ytm-lastfm-secret-input" placeholder="Paste your 32-character Shared Secret..." autocomplete="off" />
        </div>
      </div>

      <div class="ytm-lastfm-auth-section">
        <div class="ytm-lastfm-section-heading">AUTHENTICATE SESSION (CHOOSE ANY METHOD)</div>
        <div class="ytm-lastfm-auth-methods">
          <div class="ytm-lastfm-method-box">
            <div class="ytm-lastfm-method-title">1. Browser 1-Click Auth (Recommended)</div>
            <div class="ytm-lastfm-method-desc">Opens Last.fm in your browser and automatically captures your session key once you click "Yes, Allow Access".</div>
            <button type="button" class="ytm-cyber-mini-btn is-accent" id="ytm-lastfm-webauth-btn">Authorize in Browser</button>
          </div>
          <div class="ytm-lastfm-method-box">
            <div class="ytm-lastfm-method-title">2. Direct Username & Password</div>
            <div class="ytm-lastfm-inline-inputs">
              <input type="text" id="ytm-lastfm-user-input" placeholder="Last.fm Username" autocomplete="off" />
              <input type="password" id="ytm-lastfm-pass-input" placeholder="Password" autocomplete="off" />
            </div>
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-lastfm-passauth-btn">Sign In & Get Session</button>
          </div>
        </div>
      </div>

      <div class="ytm-lastfm-field ytm-lastfm-session-field">
        <label for="ytm-lastfm-session-input">Session Key <span>(Auto-filled after auth, or paste directly / via config.json)</span></label>
        <input type="text" id="ytm-lastfm-session-input" placeholder="Session Key (sk)..." autocomplete="off" />
      </div>

      <div class="ytm-lastfm-modal-footer">
        <div class="ytm-lastfm-footer-hint">Tip: You can also drop credentials into <code>config.json</code> next to the app executable.</div>
        <div class="ytm-lastfm-footer-actions">
          <button type="button" class="ytm-cyber-mini-btn" id="ytm-lastfm-save-btn">Save Configuration</button>
        </div>
      </div>
    `);

    modal.appendChild(card);
    modal.addEventListener('click', () => closeLastfmModal());

    card.querySelector('.ytm-lastfm-close-btn')?.addEventListener('click', () => closeLastfmModal());

    const setBannerStatus = (msg, isError = false) => {
      const statusEl = card.querySelector('#ytm-lastfm-status-text');
      const bannerEl = card.querySelector('#ytm-lastfm-status-banner');
      if (statusEl) statusEl.textContent = msg;
      if (bannerEl) {
        bannerEl.classList.toggle('is-error', Boolean(isError));
        bannerEl.classList.toggle(
          'is-connected',
          !isError && Boolean(lastfmConfig.enabled && lastfmConfig.hasCredentials)
        );
      }
    };

    card.querySelector('#ytm-lastfm-webauth-btn')?.addEventListener('click', async () => {
      const apiKey = card.querySelector('#ytm-lastfm-apikey-input')?.value?.trim() || lastfmConfig.apiKey || '';
      const apiSecret = card.querySelector('#ytm-lastfm-secret-input')?.value?.trim() || '';
      if (!apiKey || (!apiSecret && !lastfmConfig.hasApiSecret)) {
        setBannerStatus('Please enter your Last.fm API Key & Shared Secret first.', true);
        return;
      }
      setBannerStatus('Opening Last.fm in browser — approve access in the browser tab...');
      if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.lastfmStartWebAuth === 'function') {
        const payload = { apiKey };
        if (apiSecret) payload.apiSecret = apiSecret;
        const res = await window.ytmCyberDesktop.lastfmStartWebAuth(payload);
        if (!res?.ok) {
          setBannerStatus(res?.error || 'Failed to start browser auth.', true);
        } else {
          setBannerStatus('Waiting for browser approval... (Automatically polling Last.fm)');
        }
      }
    });

    card.querySelector('#ytm-lastfm-passauth-btn')?.addEventListener('click', async () => {
      const apiKey = card.querySelector('#ytm-lastfm-apikey-input')?.value?.trim() || lastfmConfig.apiKey || '';
      const apiSecret = card.querySelector('#ytm-lastfm-secret-input')?.value?.trim() || '';
      const username = card.querySelector('#ytm-lastfm-user-input')?.value?.trim() || '';
      const password = card.querySelector('#ytm-lastfm-pass-input')?.value || '';
      if (!apiKey || (!apiSecret && !lastfmConfig.hasApiSecret) || !username || !password) {
        setBannerStatus('Enter API Key, Shared Secret, Username, and Password.', true);
        return;
      }
      setBannerStatus('Authenticating with Last.fm...');
      if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.lastfmLoginPassword === 'function') {
        const payload = { apiKey, username, password };
        if (apiSecret) payload.apiSecret = apiSecret;
        const res = await window.ytmCyberDesktop.lastfmLoginPassword(payload);
        if (res?.ok && res.config) {
          lastfmConfig = {
            ...lastfmConfig,
            enabled: Boolean(res.config.enabled),
            apiKey: res.config.apiKey || apiKey,
            apiSecret: '',
            sessionKey: '',
            username: res.config.username || username,
            scrobbleCount: Number(res.config.scrobbleCount) || 0,
            hasApiSecret: Boolean(res.config.hasApiSecret ?? true),
            hasSessionKey: Boolean(res.config.hasSessionKey ?? true),
            secretPreview: res.config.secretPreview || '',
            sessionPreview: res.config.sessionPreview || '',
            hasCredentials: Boolean(res.config.hasCredentials || res.config.isAuthenticated)
          };
          const passEl = card.querySelector('#ytm-lastfm-pass-input');
          if (passEl) passEl.value = '';
          scrobbleState.nowPlayingSent = false;
          syncLastfmModalFields();
          updateLastfmBadges();
          setBannerStatus(`Connected & Enabled as @${lastfmConfig.username || username}!`);
          showCyberToast(`Last.fm Connected as @${lastfmConfig.username || username}`);
          tickLastfmScrobbler();
        } else {
          setBannerStatus(res?.error || 'Last.fm authentication failed.', true);
        }
      }
    });

    card.querySelector('#ytm-lastfm-save-btn')?.addEventListener('click', async () => {
      const enabled = Boolean(card.querySelector('#ytm-lastfm-enabled-input')?.checked);
      const apiKey = card.querySelector('#ytm-lastfm-apikey-input')?.value?.trim() || '';
      const apiSecret = card.querySelector('#ytm-lastfm-secret-input')?.value?.trim() || '';
      const sessionKey = card.querySelector('#ytm-lastfm-session-input')?.value?.trim() || '';
      const username = card.querySelector('#ytm-lastfm-user-input')?.value?.trim() || lastfmConfig.username || '';

      if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.lastfmSaveConfig === 'function') {
        const payload = { enabled, apiKey, username };
        if (apiSecret) payload.apiSecret = apiSecret;
        if (sessionKey) payload.sessionKey = sessionKey;
        const res = await window.ytmCyberDesktop.lastfmSaveConfig(payload);
        if (res?.ok && res.config) {
          lastfmConfig = {
            ...lastfmConfig,
            enabled: Boolean(res.config.enabled),
            apiKey: res.config.apiKey || '',
            apiSecret: '',
            sessionKey: '',
            username: res.config.username || '',
            scrobbleCount: Number(res.config.scrobbleCount) || 0,
            hasApiSecret: Boolean(res.config.hasApiSecret),
            hasSessionKey: Boolean(res.config.hasSessionKey),
            secretPreview: res.config.secretPreview || '',
            sessionPreview: res.config.sessionPreview || '',
            hasCredentials: Boolean(res.config.hasCredentials || res.config.isAuthenticated)
          };
        }
      } else {
        await universalStorageSet({
          lastfmEnabled: enabled,
          lastfmApiKey: apiKey,
          lastfmApiSecret: apiSecret,
          lastfmSessionKey: sessionKey,
          lastfmUsername: username
        });
        lastfmConfig = {
          enabled,
          apiKey,
          apiSecret,
          sessionKey,
          username,
          hasCredentials: Boolean(apiKey && apiSecret && sessionKey)
        };
      }

      scrobbleState.nowPlayingSent = false;
      syncLastfmModalFields();
      updateLastfmBadges();
      showCyberToast('Last.fm Scrobbler Settings Saved');
      tickLastfmScrobbler();
    });

    document.body.appendChild(modal);
    return modal;
  }

  function syncLastfmModalFields() {
    const modal = document.getElementById(LASTFM_MODAL_ID);
    if (!modal) return;

    const enabledEl = modal.querySelector('#ytm-lastfm-enabled-input');
    const apiKeyEl = modal.querySelector('#ytm-lastfm-apikey-input');
    const secretEl = modal.querySelector('#ytm-lastfm-secret-input');
    const sessionEl = modal.querySelector('#ytm-lastfm-session-input');
    const userEl = modal.querySelector('#ytm-lastfm-user-input');
    const statusTextEl = modal.querySelector('#ytm-lastfm-status-text');
    const bannerEl = modal.querySelector('#ytm-lastfm-status-banner');

    if (enabledEl) enabledEl.checked = Boolean(lastfmConfig.enabled);
    if (apiKeyEl && lastfmConfig.apiKey) apiKeyEl.value = lastfmConfig.apiKey;
    if (secretEl) {
      secretEl.value = '';
      secretEl.placeholder = lastfmConfig.hasApiSecret
        ? `Saved securely in OS store (${lastfmConfig.secretPreview || '••••'}) — leave blank to keep`
        : 'Paste your 32-character Shared Secret...';
    }
    if (sessionEl) {
      sessionEl.value = '';
      sessionEl.placeholder = lastfmConfig.hasSessionKey
        ? `Saved securely in OS store (${lastfmConfig.sessionPreview || '••••'}) — leave blank to keep`
        : 'Session Key (sk)...';
    }
    if (userEl && lastfmConfig.username) userEl.value = lastfmConfig.username;

    const isReady = Boolean(lastfmConfig.enabled && lastfmConfig.hasCredentials);
    if (statusTextEl) {
      statusTextEl.textContent = isReady
        ? `CONNECTED // Scrobbling active${lastfmConfig.username ? ` as @${lastfmConfig.username}` : ''}`
        : lastfmConfig.hasCredentials
          ? 'READY // Toggle "Enable Scrobbling" & Save to activate'
          : 'STANDBY // Enter API Key, Secret & authenticate session';
    }
    if (bannerEl) {
      bannerEl.classList.remove('is-error');
      bannerEl.classList.toggle('is-connected', isReady);
    }
  }

  function openLastfmModal() {
    const modal = ensureLastfmModalDOM();
    syncLastfmModalFields();
    isLastfmModalOpen = true;
    modal.classList.add('is-open');
  }

  function closeLastfmModal() {
    const modal = document.getElementById(LASTFM_MODAL_ID);
    isLastfmModalOpen = false;
    if (modal) {
      modal.classList.remove('is-open');
    }
  }

  // ===========================================================================
  // 1C. YOUTUBE MUSIC LOGO REMOVAL, CYBER NAV HUB & SEARCH BAR RELOCATION
  // ===========================================================================

  let searchShortcutBound = false;
  const navBarResizeObserved = new WeakSet();
  let lastNavbarHeightPx = 0;

  function enhanceNavAndRelocateSearch(precomputedMeta = null) {
    if (!currentSettings.cyberThemeEnabled || isRetuneModernPresentation()) {
      if (isRetuneModernPresentation()) cleanupLegacyModernDom();
      return;
    }

    const navBar = queryCached('navBar', 'ytmusic-nav-bar');
    if (!navBar) return;

    // Dynamically sync navbar height CSS variable via ResizeObserver (avoids layout thrashing on ticks)
    if (typeof ResizeObserver === 'function' && !navBarResizeObserved.has(navBar)) {
      navBarResizeObserved.add(navBar);
      const ro = new ResizeObserver((entries) => {
        const h = Math.round(entries[0]?.contentRect?.height || navBar.offsetHeight || 0);
        if (h >= 40 && h !== lastNavbarHeightPx) {
          lastNavbarHeightPx = h;
          document.documentElement.style.setProperty('--cyber-navbar-height', `${h}px`);
        }
      });
      ro.observe(navBar);
      const initialH = Math.round(navBar.offsetHeight || 0);
      if (initialH >= 40 && initialH !== lastNavbarHeightPx) {
        lastNavbarHeightPx = initialH;
        document.documentElement.style.setProperty('--cyber-navbar-height', `${initialH}px`);
      }
    }

    // 1. Completely purge/hide all YouTube Music logos in nav-bar and guide-renderer (scoped light-DOM)
    const guideRenderer = document.querySelector('ytmusic-guide-renderer');
    const navLeft = navBar.querySelector('.left-content');
    const logoTargets = [];
    if (navLeft) {
      navLeft.querySelectorAll('a.yt-simple-endpoint, picture, img').forEach((n) => logoTargets.push(n));
    }
    navBar.querySelectorAll('a.logo, .logo').forEach((n) => logoTargets.push(n));
    if (guideRenderer) {
      guideRenderer.querySelectorAll('.logo, #header a.yt-simple-endpoint').forEach((n) => logoTargets.push(n));
    }
    for (const node of logoTargets) {
      if (node.closest(`#${NAV_HUB_ID}`)) continue;
      if (node.style.display !== 'none') {
        node.style.setProperty('display', 'none', 'important');
        node.style.setProperty('width', '0px', 'important');
        node.style.setProperty('opacity', '0', 'important');
        node.style.setProperty('pointer-events', 'none', 'important');
      }
    }

    const leftContent = navLeft;
    const centerContent = navBar.querySelector('.center-content');
    const rightContent = navBar.querySelector('.right-content');

    // 2. Inject Spotify-style Back/Forward Arrows + Custom Studio Hub + Last.fm Pill in .left-content
    if (leftContent && !document.getElementById(NAV_HUB_ID)) {
      const hub = document.createElement('div');
      hub.id = NAV_HUB_ID;

      const arrowsWrap = document.createElement('div');
      arrowsWrap.className = 'ytm-cyber-nav-arrows';

      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.id = 'ytm-cyber-nav-back';
      backBtn.className = 'ytm-cyber-nav-arrow-btn';
      backBtn.title = 'Go back (Alt+Left)';
      backBtn.setAttribute('aria-label', 'Go back');
      window.__retuneSetHtml?.(backBtn, '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round"/></svg>');

      const forwardBtn = document.createElement('button');
      forwardBtn.type = 'button';
      forwardBtn.id = 'ytm-cyber-nav-forward';
      forwardBtn.className = 'ytm-cyber-nav-arrow-btn';
      forwardBtn.title = 'Go forward (Alt+Right)';
      forwardBtn.setAttribute('aria-label', 'Go forward');
      window.__retuneSetHtml?.(forwardBtn, '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18l6-6-6-6" stroke-linecap="round" stroke-linejoin="round"/></svg>');

      const updateNavArrowButtons = (state) => {
        if (state && typeof state === 'object') {
          backBtn.disabled = !state.canGoBack;
          forwardBtn.disabled = !state.canGoForward;
        }
      };

      const refreshNavArrowState = () => {
        if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.navGetState === 'function') {
          window.ytmCyberDesktop.navGetState().then(updateNavArrowButtons).catch(() => {});
        }
      };

      backBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.navBack === 'function') {
          window.ytmCyberDesktop.navBack().then(() => refreshNavArrowState()).catch(() => {});
        } else {
          window.history.back();
        }
      });

      forwardBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.navForward === 'function') {
          window.ytmCyberDesktop.navForward().then(() => refreshNavArrowState()).catch(() => {});
        } else {
          window.history.forward();
        }
      });

      if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.onNavStateChange === 'function') {
        window.ytmCyberDesktop.onNavStateChange(updateNavArrowButtons);
      }
      window.addEventListener('popstate', refreshNavArrowState);
      window.addEventListener('yt-navigate-finish', refreshNavArrowState);
      refreshNavArrowState();

      arrowsWrap.appendChild(backBtn);
      arrowsWrap.appendChild(forwardBtn);
      hub.appendChild(arrowsWrap);

      const homeChip = document.createElement('button');
      homeChip.type = 'button';
      homeChip.className = 'ytm-cyber-home-chip';
      homeChip.title = 'Return to Home Feed';
      window.__retuneSetHtml?.(homeChip, `
        <span class="ytm-cyber-home-orb"></span>
        <span class="ytm-cyber-home-text">Home</span>
      `);
      homeChip.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const homePivot = querySelectorDeep(
          'ytmusic-guide-entry-renderer a[href="/"], ytmusic-pivot-bar-item-renderer[tab-id="FEmusic_home"]'
        );
        if (homePivot) {
          homePivot.click();
        } else {
          window.location.href = 'https://music.youtube.com/';
        }
      });

      const lastfmNavBtn = document.createElement('button');
      lastfmNavBtn.type = 'button';
      lastfmNavBtn.id = NAV_LASTFM_BTN_ID;
      lastfmNavBtn.className = 'ytm-cyber-nav-lastfm-btn';
      lastfmNavBtn.title = 'Configure Last.fm Scrobbling';
      window.__retuneSetHtml?.(lastfmNavBtn, `
        <span class="ytm-nav-lastfm-dot"></span>
        <span class="ytm-nav-lastfm-label">Last.fm</span>
      `);
      lastfmNavBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openLastfmModal();
      });

      const pluginsNavBtn = document.createElement('button');
      pluginsNavBtn.type = 'button';
      pluginsNavBtn.id = NAV_PLUGINS_BTN_ID;
      pluginsNavBtn.className = 'ytm-cyber-nav-dreamcod-btn';
      pluginsNavBtn.title = 'Official Plugins • Dreamcod Connect';
      window.__retuneSetHtml?.(pluginsNavBtn, `
        <span class="ytm-nav-dreamcod-dot"></span>
        <span class="ytm-nav-dreamcod-label">Dreamcod</span>
      `);
      pluginsNavBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDreamcodModal();
      });

      bindFramerSpringButton(homeChip, 3);
      bindFramerSpringButton(lastfmNavBtn, 3);
      bindFramerSpringButton(pluginsNavBtn, 3);

      hub.appendChild(homeChip);
      hub.appendChild(lastfmNavBtn);
      hub.appendChild(pluginsNavBtn);
      leftContent.appendChild(hub);
      updateLastfmBadges();
      updateDreamcodBadges();
    }

    // 3. Relocate ytmusic-search-box out of .center-content into a sleek Top-Right Command Dock in .right-content
    const searchBox = navBar.querySelector('ytmusic-search-box') || querySelectorDeep('ytmusic-search-box', navBar);
    if (searchBox && rightContent) {
      let searchDock = document.getElementById('ytm-cyber-search-dock');
      if (!searchDock) {
        searchDock = document.createElement('div');
        searchDock.id = 'ytm-cyber-search-dock';

        const kbdBadge = document.createElement('span');
        kbdBadge.className = 'ytm-cyber-search-kbd';
        kbdBadge.textContent = 'Ctrl K';
        kbdBadge.title = 'Press Ctrl+K anywhere to search';
        kbdBadge.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          focusRelocatedSearchBox();
        });

        searchDock.appendChild(kbdBadge);
        rightContent.insertBefore(searchDock, rightContent.firstChild);
      }

      if (searchBox.parentElement !== searchDock) {
        searchBox.setAttribute('data-ytm-relocated-search', 'true');
        searchDock.insertBefore(searchBox, searchDock.firstChild);
      }

      const searchInput =
        querySelectorDeep('input#input', searchBox) || querySelectorDeep('input', searchBox);
      if (searchInput && searchInput.getAttribute('placeholder') !== 'Search songs, artists...') {
        searchInput.setAttribute('placeholder', 'Search songs, artists...');
      }
    }

    // 4. Inject Live Now-Playing Telemetry Pill in .center-content (where the search box used to be)
    if (centerContent && !document.getElementById(NAV_TELEMETRY_ID)) {
      const telemetry = document.createElement('button');
      telemetry.type = 'button';
      telemetry.id = NAV_TELEMETRY_ID;
      telemetry.title = 'Toggle Fullscreen Synced Lyrics';
      window.__retuneSetHtml?.(telemetry, `
        <span class="ytm-nav-telemetry-bars">
          <i></i><i></i><i></i>
        </span>
        <span class="ytm-nav-telemetry-track">Ready to Play</span>
        <span class="ytm-nav-telemetry-pill">Lyrics</span>
      `);
      telemetry.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleLyricsOverlay();
      });
      centerContent.prepend(telemetry);
    }

    // Update live telemetry text
    const telemetryEl = document.getElementById(NAV_TELEMETRY_ID);
    if (telemetryEl) {
      const meta = precomputedMeta || getNowPlayingMeta();
      const trackSpan = telemetryEl.querySelector('.ytm-nav-telemetry-track');
      if (trackSpan) {
        const text = meta.title
          ? `${meta.title}${meta.artist ? ` — ${extractPrimaryArtistName(meta.artist)}` : ''}`
          : 'Ready to Play';
        setTextIfChanged(trackSpan, text);
      }
    }

    if (!searchShortcutBound) {
      searchShortcutBound = true;
      document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          e.stopPropagation();
          focusRelocatedSearchBox();
        } else if (e.key === 'Escape' && isLastfmModalOpen) {
          closeLastfmModal();
        } else if (e.key === 'Escape' && isDreamcodModalOpen) {
          closeDreamcodModal();
        } else if (e.key === 'Escape' && isLrclibContributeOpen) {
          closeLrclibContributeModal();
        } else if (e.key === 'Escape' && isThemePanelOpen) {
          toggleThemePanel(false);
        } else if (e.key === 'Escape' && isFxPanelOpen) {
          toggleFxPanel(false);
        } else if (e.altKey && e.key === 'ArrowLeft') {
          e.preventDefault();
          document.getElementById('ytm-cyber-nav-back')?.click();
        } else if (e.altKey && e.key === 'ArrowRight') {
          e.preventDefault();
          document.getElementById('ytm-cyber-nav-forward')?.click();
        }
      });
    }
  }

  function focusRelocatedSearchBox() {
    const searchBox = querySelectorDeep('ytmusic-search-box');
    if (!searchBox) return;
    try {
      searchBox.setAttribute('opened', '');
      const input =
        querySelectorDeep('input#input', searchBox) ||
        querySelectorDeep('input', searchBox);
      if (input) {
        input.focus();
        input.select?.();
      } else {
        searchBox.click();
      }
    } catch {
      // Ignore focus errors
    }
  }

  /**
   * Dispatches real-time playback metadata (Title, Artist, Album Art URL, Start/End Timestamps)
   * through the secure preload.js IPC bridge (`ytm-discord:update`) to the Electron Main Process.
   */
  function dispatchDiscordPresence(force = false, reason = '', precomputedMeta = null, precomputedLiveState = null) {
    if (!isDesktopEnvironment()) return;

    const meta = precomputedMeta || getNowPlayingMeta();
    const rpcBadge = document.getElementById(TITLEBAR_RPC_BADGE_ID);

    if (!meta.title) {
      if (rpcBadge) {
        setTextIfChanged(rpcBadge, 'DISCORD RPC // IDLE');
      }
      emitDesktopPlaybackTelemetry(force, reason || 'idle', meta, precomputedLiveState);
      return;
    }

    const liveState = precomputedLiveState || getLivePlaybackState();
    const isPlaying = liveState.isPlaying;
    const currentTime = liveState.currentTime;
    const duration = liveState.duration > 0 ? liveState.duration : meta.duration || 0;

    const now = Date.now();
    const startTimestamp = Math.round(now - currentTime * 1000);
    const endTimestamp = duration > 0 ? Math.round(startTimestamp + duration * 1000) : 0;
    const mediaType = meta.mediaType || 'song';

    const sig = `${meta.trackId}::${meta.title}::${meta.artist}::${meta.album || ''}::${isPlaying}::${mediaType}::${duration > 0 ? 1 : 0}`;
    if (!force && sig === lastDiscordDispatchSig && now - lastDiscordDispatchTime < 900) {
      return;
    }

    lastDiscordDispatchSig = sig;
    lastDiscordDispatchTime = now;

    const trackUrl = meta.trackId
      ? `https://music.youtube.com/watch?v=${encodeURIComponent(meta.trackId)}`
      : 'https://music.youtube.com';

    const payload = {
      force: Boolean(force),
      trackId: meta.trackId,
      title: meta.title,
      artist: meta.artist || 'YouTube Music',
      album: meta.album || '',
      artwork: meta.artwork || '',
      trackUrl,
      mediaType,
      isVideo: mediaType === 'video',
      isPlaying,
      currentTime: Math.round(currentTime),
      duration,
      startTimestamp,
      endTimestamp
    };

    if (typeof window.ytmCyberDesktop.sendDiscordPresence === 'function') {
      window.ytmCyberDesktop.sendDiscordPresence(payload);
    } else if (typeof window.ytmCyberDesktop.send === 'function') {
      window.ytmCyberDesktop.send('ytm-discord:update', payload);
    }

    if (rpcBadge) {
      const modeVerb = mediaType === 'video' ? 'Watching' : 'Listening';
      setTextIfChanged(
        rpcBadge,
        isPlaying ? `Discord • ${modeVerb}: ${meta.title.slice(0, 24)}` : `Discord • Paused`
      );
    }
    emitDesktopPlaybackTelemetry(force, reason || (force ? 'event' : 'tick'), meta, liveState);
  }

  /**
   * Emits normalized, provider-independent playback state to the main-process PluginHost.
   * Contains zero Dreamcod-specific logic so core playback never depends on any plugin.
   */
  function emitDesktopPlaybackTelemetry(force = false, reason = 'tick', precomputedMeta = null, precomputedLiveState = null) {
    if (!isDesktopEnvironment() || typeof window.ytmCyberDesktop.emitPlaybackState !== 'function') {
      return;
    }

    const moviePlayer = document.getElementById('movie_player') || queryCached('moviePlayer', '#movie_player');
    const isAdShowing = Boolean(
      moviePlayer?.classList?.contains('ad-showing') ||
      moviePlayer?.classList?.contains('ad-interrupting')
    );

    const meta = precomputedMeta || getNowPlayingMeta();
    if (isAdShowing || meta.isAd || /video will play after ad/i.test(meta.artist || '')) {
      if (pluginPlaybackWasActive) {
        pluginPlaybackWasActive = false;
        lastPluginPlaybackSig = '';
        lastPluginStartedAtMs = 0;
        window.ytmCyberDesktop.clearPlaybackState?.();
      }
      return;
    }
    if (!meta.title) {
      if (pluginPlaybackWasActive) {
        pluginPlaybackWasActive = false;
        lastPluginPlaybackSig = '';
        lastPluginStartedAtMs = 0;
        window.ytmCyberDesktop.clearPlaybackState?.();
      }
      return;
    }

    const liveState = precomputedLiveState || getLivePlaybackState();
    const isPlaying = Boolean(liveState.isPlaying);
    const currentTime = Math.max(0, Number(liveState.currentTime) || 0);
    const duration = liveState.duration > 0 ? liveState.duration : meta.duration || 0;
    const now = Date.now();
    const positionMs = Math.round(currentTime * 1000);
    const durationMs = duration > 0 ? Math.round(duration * 1000) : undefined;
    const startedAtMs = isPlaying ? Math.max(0, Math.round(now - positionMs)) : undefined;
    const mediaType = meta.mediaType === 'video' ? 'video' : 'song';

    const msSnap = window.__retuneMediaSession?.getSnapshot?.() || null;
    const queueItems = Array.isArray(msSnap?.queueItems) ? msSnap.queueItems.slice(0, 40) : [];
    if (queueItems.length === 0) {
      try {
        const qEls = document.querySelectorAll('ytmusic-player-queue-item');
        for (let qi = 0; qi < qEls.length && queueItems.length < 40; qi++) {
          const q = qEls[qi];
          const qt = q.querySelector('.song-title')?.textContent?.trim() || '';
          const qa = q.querySelector('.byline')?.textContent?.trim() || '';
          const qd = q.querySelector('.duration')?.textContent?.trim() || '';
          if (qt) {
            queueItems.push({ index: qi, title: qt, artist: qa, duration: qd, selected: q.hasAttribute('selected') });
          }
        }
      } catch {
        // ignore queue scrape error
      }
    }

    const repeatMode = msSnap?.repeatMode || 'off';
    const shuffleActive = Boolean(msSnap?.shuffle);
    const queueHash = msSnap?.queueHash || `${queueItems.length}:${queueItems.findIndex((q) => q.selected)}`;
    const queueStatus = msSnap?.queueStatus || (queueItems.length > 0 ? 'ready' : 'unavailable');

    const sig = `${meta.generation || 0}::${meta.trackId || ''}::${mediaType}::${meta.title}::${meta.artist || ''}::${meta.album || ''}::${meta.artwork || ''}::${isPlaying ? 'playing' : 'paused'}::${durationMs || 0}::${parsedLrcLines.length}::${lyricsMode}::${repeatMode}::${shuffleActive ? 1 : 0}::${queueHash}`;
    const driftMs = isPlaying && lastPluginStartedAtMs > 0 ? Math.abs((startedAtMs || 0) - lastPluginStartedAtMs) : 0;
    const pausedMoved = !isPlaying && Math.abs(positionMs - lastPluginPositionMs) > 1000;
    const isExplicitSeekOrRepeat = reason === 'seeked' || reason === 'repeat-one' || reason === 'lyrics-updated';

    if (!force && !isExplicitSeekOrRepeat && sig === lastPluginPlaybackSig && driftMs < 2500 && !pausedMoved) {
      return;
    }

    lastPluginPlaybackSig = sig;
    lastPluginStartedAtMs = startedAtMs || 0;
    lastPluginPositionMs = positionMs;
    pluginPlaybackWasActive = true;

    const cleanTrackId = meta.trackId && /^[a-zA-Z0-9_-]{6,32}$/.test(meta.trackId) ? meta.trackId : '';
    const listenUrl = cleanTrackId
      ? `https://music.youtube.com/watch?v=${encodeURIComponent(cleanTrackId)}`
      : 'https://music.youtube.com/';

    window.ytmCyberDesktop.emitPlaybackState({
      providerId: 'youtube-music',
      providerName: 'YouTube Music',
      generation: meta.generation || 0,
      trackId: meta.trackId || '',
      title: meta.title,
      artist: meta.artist || 'YouTube Music',
      album: meta.album || '',
      artworkUrl: meta.artwork || '',
      listenUrl,
      mediaType,
      status: isPlaying ? 'playing' : 'paused',
      durationMs,
      positionMs,
      startedAtMs,
      pausedAtMs: isPlaying ? undefined : now,
      volume: Number.isFinite(msSnap?.volume) ? msSnap.volume : (liveState.video && Number.isFinite(liveState.video.volume) ? Math.round(liveState.video.volume * 100) : 100),
      muted: typeof msSnap?.muted === 'boolean' ? msSnap.muted : Boolean(liveState.video?.muted),
      repeatMode,
      shuffle: shuffleActive,
      lyricsSynced: lyricsMode === 'synced' && Array.isArray(parsedLrcLines) && parsedLrcLines.length > 0,
      lyricsTrackKey: `${meta.trackId || ''}|${meta.title || ''}|${meta.artist || ''}`,
      lyricsLines: Array.isArray(parsedLrcLines) && parsedLrcLines.length > 0 ? parsedLrcLines.slice(0, 600) : undefined,
      plainLyricsText: lyricsMode === 'plain' ? plainLyricsText : undefined,
      lyricsSourceLabel: currentLyricsSourceMeta.sourceLabel,
      lyricsSyncType: currentLyricsSourceMeta.syncType,
      lyricsProvenance: currentLyricsSourceMeta.provenance,
      lyricsOffsetMs: window.__retuneLyricsOffset?.getOffset?.() || 0,
      pipelineLatencyMs: Math.round(Number(window.__retuneAudioEngine?.getPipelineLatencyMs?.()) || 0),
      queueStatus,
      queueHash,
      activeQueueIndex: msSnap?.activeQueueIndex ?? queueItems.findIndex((q) => q.selected),
      queueItems,
      reason
    });
  }

  // ===========================================================================
  // 1D. OFFICIAL OPTIONAL DREAMCOD CONNECT PLUGIN UI (PROJECT RESONANCE)
  // ===========================================================================

  function escapePluginHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatPluginClock(ms) {
    const safe = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  let isDreamcodAdvancedOpen = false;

  function getDreamcodStatusSummary(plugin) {
    if (!plugin || !plugin.installed) {
      return { pillText: 'Dreamcod • Optional', navText: 'Dreamcod', tone: 'idle' };
    }
    if (!plugin.enabled) {
      return { pillText: 'Dreamcod • Disabled', navText: 'Dreamcod • Off', tone: 'idle' };
    }
    const pub = plugin.publisher || {};
    const acc = plugin.activeAccount;
    const caps = pub.capabilities || {};
    if (pub.connectionState === 'revoked' || acc?.status === 'revoked') {
      return { pillText: 'Dreamcod • Revoked', navText: 'Revoked', tone: 'error' };
    }
    if (!acc && pub.transport !== 'local_rpc') {
      return { pillText: 'Dreamcod • Connect', navText: 'Connect', tone: 'standby' };
    }
    if (pub.connectionState === 'offline' || pub.connectionState === 'reconnecting') {
      return { pillText: 'Dreamcod • Reconnecting', navText: 'Reconnecting', tone: 'warn' };
    }
    if (pub.connectionState === 'error' || pub.localRpc?.accountMismatch) {
      return { pillText: 'Dreamcod • Action Needed', navText: 'Action Needed', tone: 'warn' };
    }
    if (pub.publishedActivity?.title) {
      const prefix = pub.publishedActivity.status === 'paused' ? 'Paused' : 'Live';
      return {
        pillText: `Dreamcod • ${prefix}: ${String(pub.publishedActivity.title).slice(0, 20)}`,
        navText: acc?.username ? `@${acc.username}` : 'Native RPC',
        tone: 'live'
      };
    }
    if (caps.musicWidget?.actionRequired || caps.richPresence?.actionRequired) {
      return {
        pillText: `Dreamcod • Setup Needed`,
        navText: acc?.username ? `@${acc.username}` : 'Setup',
        tone: 'warn'
      };
    }
    return {
      pillText: acc?.username ? `Dreamcod • @${acc.username}` : 'Dreamcod • Native RPC',
      navText: acc?.username ? `@${acc.username}` : 'Dreamcod',
      tone: 'connected'
    };
  }

  function updateDreamcodBadges() {
    const titlebarBadge = document.getElementById(TITLEBAR_DREAMCOD_BADGE_ID);
    const navBtn = document.getElementById(NAV_PLUGINS_BTN_ID);
    const summary = getDreamcodStatusSummary(dreamcodPluginState);

    if (titlebarBadge) {
      setTextIfChanged(titlebarBadge, summary.pillText);
      titlebarBadge.classList.toggle('is-connected', summary.tone === 'connected' || summary.tone === 'live');
      titlebarBadge.classList.toggle('is-live', summary.tone === 'live');
      titlebarBadge.classList.toggle('is-error', summary.tone === 'error');
      titlebarBadge.classList.toggle('is-warn', summary.tone === 'warn');
    }

    if (navBtn) {
      const label = navBtn.querySelector('.ytm-nav-dreamcod-label');
      if (label) {
        setTextIfChanged(label, summary.navText);
      }
      navBtn.classList.toggle('is-connected', summary.tone === 'connected' || summary.tone === 'live');
      navBtn.classList.toggle('is-live', summary.tone === 'live');
      navBtn.classList.toggle('is-error', summary.tone === 'error');
      navBtn.classList.toggle('is-warn', summary.tone === 'warn');
    }
  }

  async function refreshDreamcodPluginState() {
    if (!isDesktopEnvironment() || typeof window.ytmCyberDesktop.pluginsGet !== 'function') return null;
    try {
      const res = await window.ytmCyberDesktop.pluginsGet('dreamcod-connect');
      if (res?.ok && res.plugin) {
        dreamcodPluginState = res.plugin;
        updateDreamcodBadges();
        if (isDreamcodModalOpen) {
          syncDreamcodModalUI();
        }
        return res.plugin;
      }
    } catch {
      // Ignore IPC errors
    }
    return null;
  }

  function initDreamcodConnectUi() {
    if (dreamcodUiInitialized || !isDesktopEnvironment()) return;
    dreamcodUiInitialized = true;
    if (typeof window.ytmCyberDesktop.onPluginsStateChange === 'function') {
      window.ytmCyberDesktop.onPluginsStateChange((evt) => {
        if (evt?.pluginId === 'dreamcod-connect' && evt.plugin) {
          dreamcodPluginState = evt.plugin;
          updateDreamcodBadges();
          if (isDreamcodModalOpen) {
            syncDreamcodModalUI();
          }
        }
      });
    }
    void refreshDreamcodPluginState();
  }

  function ensureDreamcodModalDOM() {
    let modal = document.getElementById(DREAMCOD_MODAL_ID);
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = DREAMCOD_MODAL_ID;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Dreamcod Connect');

    const stopKeys = (e) => e.stopPropagation();
    modal.addEventListener('keydown', stopKeys);
    modal.addEventListener('keyup', stopKeys);
    modal.addEventListener('keypress', stopKeys);

    const card = document.createElement('div');
    card.className = 'ytm-dreamcod-modal-card';
    card.addEventListener('click', (e) => e.stopPropagation());

    window.__retuneSetHtml?.(card, `
      <div class="ytm-dreamcod-modal-header">
        <div class="ytm-dreamcod-title-wrap">
          <span class="ytm-dreamcod-orb"></span>
          <div>
            <div class="ytm-dreamcod-title-row">
              <span class="ytm-dreamcod-modal-title">DREAMCOD CONNECT</span>
              <span class="ytm-dreamcod-badge">OFFICIAL OPTIONAL PLUGIN</span>
            </div>
            <div class="ytm-dreamcod-modal-subtitle">Project Resonance Rich Presence &amp; Persistent Living Profile Music Widget</div>
          </div>
        </div>
        <button type="button" class="ytm-dreamcod-close-btn" aria-label="Close Dreamcod Connect">✕</button>
      </div>
      <div id="ytm-dreamcod-feedback" class="ytm-dreamcod-feedback" style="display:none"></div>
      <div id="ytm-dreamcod-modal-body" class="ytm-dreamcod-modal-body"></div>
    `);

    modal.appendChild(card);
    modal.addEventListener('click', () => closeDreamcodModal());
    card.querySelector('.ytm-dreamcod-close-btn')?.addEventListener('click', () => closeDreamcodModal());

    document.body.appendChild(modal);
    return modal;
  }

  function setDreamcodModalMessage(msg, tone = 'info') {
    const el = document.getElementById('ytm-dreamcod-feedback');
    if (!el) return;
    if (!msg) {
      el.textContent = '';
      el.style.display = 'none';
      el.className = 'ytm-dreamcod-feedback';
      return;
    }
    el.textContent = msg;
    el.style.display = 'block';
    el.className = `ytm-dreamcod-feedback is-${tone}`;
  }

  function updateDreamcodLivePreviewClock() {
    const el = document.getElementById('ytm-dreamcod-preview-progress');
    const barEl = document.getElementById('ytm-dreamcod-preview-bar');
    const pub = dreamcodPluginState?.publisher?.publishedActivity;
    if (!el || !pub) return;
    const durationMs = Number(pub.durationMs) || 0;
    let posMs = Number(pub.positionMs) || 0;
    if (pub.status === 'playing' && pub.startedAtMs) {
      posMs = Math.max(0, Date.now() - Number(pub.startedAtMs));
    }
    if (durationMs > 0) {
      posMs = Math.min(durationMs, posMs);
      const pct = Math.max(0, Math.min(100, (posMs / durationMs) * 100));
      setTextIfChanged(el, `${formatPluginClock(posMs)} / ${formatPluginClock(durationMs)}`);
      if (barEl) barEl.style.width = `${pct.toFixed(1)}%`;
    } else {
      setTextIfChanged(el, formatPluginClock(posMs));
      if (barEl) barEl.style.width = '0%';
    }
  }

  function formatWidgetModeLabel(mode) {
    const map = {
      now_playing: 'Now Playing',
      last_played: 'Last Played',
      pinned: 'Featured Track',
      hidden_when_inactive: 'Hidden When Inactive'
    };
    return map[mode] || 'Configured';
  }

  function getCapabilityBadgeInfo(kind, cap) {
    if (!cap) return { text: 'Unknown', tone: 'idle' };
    const status = cap.status;
    if (status === 'disabled') return { text: 'Off', tone: 'idle' };
    if (status === 'not_connected') return { text: 'Connect Account', tone: 'idle' };
    if (status === 'revoked') return { text: 'Revoked', tone: 'error' };
    if (status === 'missing_scope') return { text: 'Permission Needed', tone: 'warn' };
    if (status === 'permission_denied_on_server') return { text: 'Blocked by Grant', tone: 'warn' };
    if (status === 'not_configured_on_server') return { text: 'Enable on Dreamcod', tone: 'warn' };
    if (status === 'disabled_on_server') return { text: 'Disabled on Dreamcod', tone: 'warn' };
    if (status === 'paused_offline') return { text: 'Paused Offline', tone: 'warn' };
    if (status === 'connecting') return { text: 'Connecting...', tone: 'warn' };
    if (status === 'error') return { text: 'Error', tone: 'error' };
    if (status === 'active') {
      if (kind === 'widget' && cap.serverMode) {
        return { text: `Synced · ${formatWidgetModeLabel(cap.serverMode)}`, tone: 'live' };
      }
      if (kind === 'rich' && cap.transport === 'local_rpc') {
        return { text: 'Active · Native RPC', tone: 'live' };
      }
      return { text: 'Active', tone: 'live' };
    }
    if (status === 'active_unverified') {
      return { text: 'Syncing (Read Scope Missing)', tone: 'warn' };
    }
    if (kind === 'widget' && cap.serverMode) {
      return { text: `Ready · ${formatWidgetModeLabel(cap.serverMode)}`, tone: 'connected' };
    }
    return { text: 'Ready', tone: 'connected' };
  }

  function syncDreamcodModalUI() {
    const body = document.getElementById('ytm-dreamcod-modal-body');
    if (!body) return;

    // Avoid interrupting user typing inside Advanced Developer inputs
    const activeEl = document.activeElement;
    if (
      activeEl &&
      (activeEl.id === 'ytm-dc-baseurl-input' || activeEl.id === 'ytm-dc-clientid-input') &&
      body.contains(activeEl)
    ) {
      return;
    }

    const p = dreamcodPluginState;
    if (!p) {
      window.__retuneSetHtml?.(body, `<div class="ytm-dreamcod-card"><p class="ytm-dreamcod-muted">Loading Dreamcod Connect...</p></div>`);
      return;
    }

    if (!p.installed) {
      window.__retuneSetHtml?.(body, `
        <div class="ytm-dreamcod-card ytm-dreamcod-hero-card">
          <div class="ytm-dreamcod-hero-title">Share Your Music on Dreamcod</div>
          <p class="ytm-dreamcod-desc">
            Automatically show what you're listening to on Dreamcod Rich Presence and keep your Living Profile Music Widget synced — even when Dreamcod is closed.
          </p>
          <ul class="ytm-dreamcod-feature-list">
            <li>Completely optional — ordinary YouTube Music playback works identically without it.</li>
            <li>Uses scoped OAuth &amp; OS-encrypted tokens; never touches your password or cookies.</li>
            <li>Independent toggles for Rich Presence, Persistent Music Widget, and offline publishing.</li>
          </ul>
          <div class="ytm-dreamcod-actions-row">
            <button type="button" class="ytm-cyber-mini-btn is-accent" id="ytm-dc-install-enable-btn">Enable Dreamcod Connect</button>
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-install-only-btn">Install Disabled</button>
          </div>
        </div>
      `);
      body.querySelector('#ytm-dc-install-enable-btn')?.addEventListener('click', async () => {
        const res = await window.ytmCyberDesktop.pluginsInstall('dreamcod-connect', { enable: true });
        if (res?.ok) {
          dreamcodPluginState = res.plugin;
          updateDreamcodBadges();
          syncDreamcodModalUI();
          showCyberToast('Dreamcod Connect Enabled');
        }
      });
      body.querySelector('#ytm-dc-install-only-btn')?.addEventListener('click', async () => {
        const res = await window.ytmCyberDesktop.pluginsInstall('dreamcod-connect', { enable: false });
        if (res?.ok) {
          dreamcodPluginState = res.plugin;
          updateDreamcodBadges();
          syncDreamcodModalUI();
          showCyberToast('Dreamcod Connect Installed (Disabled)');
        }
      });
      return;
    }

    const cfg = p.config || {};
    const pub = p.publisher || {};
    const accounts = Array.isArray(p.accounts) ? p.accounts : [];
    const active = p.activeAccount || null;
    const authFlow = p.authFlow || {};
    const serverState = pub.serverState || null;
    const activeActivity = pub.publishedActivity || null;
    const caps = pub.capabilities || {};
    const perms = pub.permissions || {};
    const localRpc = pub.localRpc || caps.localRpc || {};
    const richCap = caps.richPresence || {};
    const widgetCap = caps.musicWidget || {};

    const connLabelMap = {
      idle: active ? 'Ready' : 'Not Connected',
      connecting: 'Connecting...',
      connected:
        pub.transport === 'local_rpc'
          ? 'Connected · Dreamcod Desktop'
          : pub.transport === 'ws'
            ? 'Connected · Remote Resonance'
            : 'Connected · REST',
      rest_fallback: 'Connected · Remote REST',
      reconnecting: 'Reconnecting...',
      offline: 'Dreamcod Unreachable',
      revoked: 'Authorization Revoked',
      error: 'Needs Attention'
    };
    let connText = connLabelMap[pub.connectionState] || 'Ready';
    let connToneClass = pub.connectionState || 'idle';
    if (!p.enabled) {
      connText = 'Plugin Disabled';
      connToneClass = 'idle';
    } else if (widgetCap.actionRequired || richCap.actionRequired) {
      if (pub.connectionState === 'connected') {
        connToneClass = 'reconnecting';
      }
    }

    const richBadge = getCapabilityBadgeInfo('rich', richCap);
    const widgetBadge = getCapabilityBadgeInfo('widget', widgetCap);
    const encBadge = p.encryptionBackend === 'os-keychain' ? 'OS Keychain Encrypted' : 'Local Encrypted Store';

    const needsAccountAuth = !active || active.status === 'revoked';
    const missingClientId = !String(cfg.clientId || '').trim();
    const currentBaseUrl = String(cfg.baseUrl || 'https://dreamcod.now').trim();
    const currentHost = (() => {
      try {
        return new URL(currentBaseUrl).host;
      } catch {
        return 'dreamcod.now';
      }
    })();
    const isLocalLoopbackServer = /^(localhost|127\.0\.0\.1|\[::1\]|::1)(:\d+)?$/i.test(currentHost);

    const serverSwitchAlertHtml = isLocalLoopbackServer
      ? `<div class="ytm-dreamcod-inline-alert is-info" role="status">
          <span>Currently targeting local dev server (<code>${escapePluginHtml(currentHost)}</code>).</span>
          <button type="button" class="ytm-cyber-mini-btn is-accent" id="ytm-dc-switch-prod-inline-btn">Switch to dreamcod.now</button>
         </div>`
      : '';

    const accountSummaryHtml = active && active.status !== 'revoked'
      ? `
        <div class="ytm-dreamcod-consumer-account">
          <div class="ytm-dreamcod-account-meta">
            <div class="ytm-dreamcod-account-name">
              <span>${escapePluginHtml(active.nickname || active.username || active.accountId)}</span>
              <code>@${escapePluginHtml(active.username || active.accountId)}</code>
              <span class="ytm-dreamcod-chip is-cyan">Connected · ${escapePluginHtml(currentHost)}</span>
            </div>
            <div class="ytm-dreamcod-account-scopes">
              ${
                localRpc.status === 'connected'
                  ? `Native Desktop RPC active on port ${escapePluginHtml(localRpc.port)}`
                  : serverState?.isDreamcodOnline
                    ? 'Dreamcod Desktop / Web online'
                    : 'Publishing independently while Dreamcod is closed (stays Offline)'
              }
            </div>
          </div>
          <button type="button" class="ytm-cyber-mini-btn" data-dc-disconnect="${escapePluginHtml(active.accountId)}">Disconnect</button>
        </div>
      `
      : `
        <div class="ytm-dreamcod-connect-cta">
          <div>
            <div class="ytm-dreamcod-toggle-title">${active?.status === 'revoked' ? `Reconnect on ${escapePluginHtml(currentHost)}` : `Connect Your Dreamcod Account (${escapePluginHtml(currentHost)})`}</div>
            <div class="ytm-dreamcod-toggle-sub">
              ${
                missingClientId
                  ? `Enter a public Application Client ID for ${escapePluginHtml(currentHost)} in Advanced Developer Settings or create one in Dreamcod Integrations.`
                  : `One-click browser authorization on ${escapePluginHtml(currentHost)} — no passwords or developer tokens required.`
              }
            </div>
          </div>
          <button type="button" class="ytm-cyber-mini-btn is-accent" id="ytm-dc-pkce-btn">
            ${active?.status === 'revoked' ? 'Reconnect Dreamcod' : 'Connect Dreamcod Account'}
          </button>
        </div>
      `;

    const localRpcAlertHtml =
      localRpc.accountMismatch
        ? `<div class="ytm-dreamcod-inline-alert is-warn" role="alert">
            <span>Dreamcod Desktop is signed into a different account than Remote Resonance. Local RPC paused to prevent publishing to the wrong profile.</span>
           </div>`
        : localRpc.status === 'auth_required'
          ? `<div class="ytm-dreamcod-inline-alert is-info">
              <span>Dreamcod Desktop detected on port ${escapePluginHtml(localRpc.port)}. Pair to enable native local RPC.</span>
              <button type="button" class="ytm-cyber-mini-btn is-accent" id="ytm-dc-pair-local-btn">Pair Desktop App</button>
             </div>`
          : '';

    const widgetActionHtml = (() => {
      if (widgetCap.status === 'missing_scope' || widgetCap.status === 'permission_denied_on_server') {
        return `
          <div class="ytm-dreamcod-inline-alert is-warn" role="alert">
            <span>${escapePluginHtml(widgetCap.reason || 'Music Widget permission (widget:music:write) is required.')}</span>
            <button type="button" class="ytm-cyber-mini-btn is-accent" id="ytm-dc-grant-widget-btn">Grant Music Widget Permission</button>
          </div>
        `;
      }
      if (widgetCap.status === 'not_configured_on_server') {
        return `
          <div class="ytm-dreamcod-inline-alert is-warn" role="status">
            <span>Your Persistent Music Widget is turned off on Dreamcod. Enable it in Integrations (e.g. Now Playing or Last Played), then click Re-check.</span>
            <div class="ytm-dreamcod-actions-row">
              <button type="button" class="ytm-cyber-mini-btn is-accent" id="ytm-dc-open-widget-settings-btn">Enable Widget on Dreamcod</button>
              <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-recheck-widget-btn">Re-check</button>
            </div>
          </div>
        `;
      }
      if (widgetCap.status === 'active_unverified') {
        return `
          <div class="ytm-dreamcod-inline-alert is-info">
            <span>${escapePluginHtml(widgetCap.reason)}</span>
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-grant-widget-btn">Grant Read Permission</button>
          </div>
        `;
      }
      if (widgetCap.status === 'error' && widgetCap.reason) {
        return `<div class="ytm-dreamcod-inline-alert is-error" role="alert"><span>${escapePluginHtml(widgetCap.reason)}</span></div>`;
      }
      return '';
    })();

    const richActionHtml =
      richCap.status === 'missing_scope'
        ? `<div class="ytm-dreamcod-inline-alert is-warn" role="alert">
            <span>${escapePluginHtml(richCap.reason)}</span>
            <button type="button" class="ytm-cyber-mini-btn is-accent" id="ytm-dc-grant-rich-btn">Grant Rich Presence Permission</button>
           </div>`
        : richCap.status === 'disabled_on_server'
          ? `<div class="ytm-dreamcod-inline-alert is-warn" role="status">
              <span>${escapePluginHtml(richCap.reason)}</span>
              <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-open-integrations-btn-inline">Open Dreamcod Settings</button>
             </div>`
          : '';

    const authPendingHtml =
      authFlow.status === 'pending'
        ? `
        <div class="ytm-dreamcod-auth-pending" role="status">
          <div class="ytm-dreamcod-auth-pending-title">
            ${authFlow.flow === 'device' ? 'Approve Device Code in Dreamcod' : 'Waiting for Dreamcod Approval'}
          </div>
          ${authFlow.reason ? `<div class="ytm-dreamcod-muted">${escapePluginHtml(authFlow.reason)}</div>` : ''}
          ${
            authFlow.userCode
              ? `<div class="ytm-dreamcod-device-code">${escapePluginHtml(authFlow.userCode)}</div>
                 <div class="ytm-dreamcod-muted">Enter this code in Dreamcod (/oauth/device or Settings &gt; Integrations).</div>`
              : `<div class="ytm-dreamcod-muted">Approve the requested permissions in your browser window to finish connecting.</div>`
          }
          <div class="ytm-dreamcod-actions-row">
            ${
              authFlow.verificationUriComplete || authFlow.authorizeUrl
                ? `<button type="button" class="ytm-cyber-mini-btn is-accent" id="ytm-dc-reopen-auth-btn">Open Auth Page</button>`
                : ''
            }
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-cancel-auth-btn">Cancel</button>
          </div>
        </div>
      `
        : authFlow.status === 'error' && authFlow.error
          ? `<div class="ytm-dreamcod-feedback is-error" role="alert" style="display:block">${escapePluginHtml(authFlow.error)}</div>`
          : '';

    const previewHtml = activeActivity
      ? `
        <div class="ytm-dreamcod-preview-card">
          ${
            activeActivity.artworkUrl
              ? `<img class="ytm-dreamcod-preview-art" src="${escapePluginHtml(activeActivity.artworkUrl)}" alt="" />`
              : `<div class="ytm-dreamcod-preview-art is-placeholder">♪</div>`
          }
          <div class="ytm-dreamcod-preview-meta">
            <div class="ytm-dreamcod-preview-top">
              <span class="ytm-dreamcod-chip ${activeActivity.status === 'playing' ? 'is-cyan' : ''}">${activeActivity.status === 'paused' ? 'PAUSED' : 'PLAYING'}</span>
              <span class="ytm-dreamcod-chip">${activeActivity.mediaType === 'video' ? 'Music Video' : 'Song'}</span>
              ${activeActivity.richPresenceActive ? '<span class="ytm-dreamcod-chip is-emerald">Rich Presence</span>' : ''}
              ${activeActivity.widgetSyncActive ? '<span class="ytm-dreamcod-chip is-emerald">Music Widget</span>' : ''}
            </div>
            <div class="ytm-dreamcod-preview-title">${escapePluginHtml(activeActivity.title)}</div>
            <div class="ytm-dreamcod-preview-artist">${escapePluginHtml(activeActivity.artist)}${activeActivity.album && activeActivity.album !== 'Music Video' ? ` · ${escapePluginHtml(activeActivity.album)}` : ''}</div>
            <div class="ytm-dreamcod-progress-wrap">
              <div class="ytm-dreamcod-progress-track"><div class="ytm-dreamcod-progress-fill" id="ytm-dreamcod-preview-bar"></div></div>
              <span class="ytm-dreamcod-progress-clock" id="ytm-dreamcod-preview-progress">0:00</span>
            </div>
          </div>
        </div>
      `
      : `<div class="ytm-dreamcod-muted">No track is currently published. Play a song or music video to sync.</div>`;

    const accountsDevHtml = accounts.length
      ? accounts
          .map(
            (acc) => `
          <div class="ytm-dreamcod-account-row ${acc.isActive ? 'is-active' : ''} ${acc.status === 'revoked' ? 'is-revoked' : ''}">
            <div class="ytm-dreamcod-account-meta">
              <div class="ytm-dreamcod-account-name">
                <span>${escapePluginHtml(acc.nickname || acc.username || acc.accountId)}</span>
                <code>@${escapePluginHtml(acc.username || acc.accountId)}</code>
                ${acc.isActive ? '<span class="ytm-dreamcod-chip is-cyan">Active</span>' : ''}
                ${acc.status === 'revoked' ? '<span class="ytm-dreamcod-chip is-danger">Revoked</span>' : ''}
              </div>
              <div class="ytm-dreamcod-account-scopes">
                Server: ${escapePluginHtml(acc.baseUrl || currentBaseUrl)} · Granted Scopes: ${escapePluginHtml((acc.scopes || []).join(', ') || 'none')}
              </div>
            </div>
            <div class="ytm-dreamcod-account-btns">
              ${!acc.isActive && acc.status !== 'revoked' ? `<button type="button" class="ytm-cyber-mini-btn" data-dc-switch="${escapePluginHtml(acc.accountId)}">Use</button>` : ''}
              <button type="button" class="ytm-cyber-mini-btn" data-dc-disconnect="${escapePluginHtml(acc.accountId)}">Disconnect</button>
            </div>
          </div>
        `
          )
          .join('')
      : `<div class="ytm-dreamcod-muted">No accounts stored.</div>`;

    window.__retuneSetHtml?.(body, `
      <div class="ytm-dreamcod-card ytm-dreamcod-status-card">
        <div class="ytm-dreamcod-status-left">
          <div class="ytm-dreamcod-status-line">
            <span class="ytm-dreamcod-conn-pill is-${escapePluginHtml(connToneClass)}">${escapePluginHtml(connText)}</span>
            <span class="ytm-dreamcod-chip">${escapePluginHtml(encBadge)}</span>
          </div>
          ${pub.lastError ? `<div class="ytm-dreamcod-error-text" role="alert">${escapePluginHtml(pub.lastError)}</div>` : ''}
        </div>
        <div class="ytm-dreamcod-status-right">
          <label class="ytm-lastfm-toggle-wrap">
            <input type="checkbox" id="ytm-dc-enabled-toggle" ${p.enabled ? 'checked' : ''} aria-label="Enable Dreamcod Connect plugin" />
            <span class="ytm-lastfm-toggle-label">${p.enabled ? 'Enabled' : 'Disabled'}</span>
          </label>
          <button type="button" class="ytm-cyber-mini-btn is-danger" id="ytm-dc-uninstall-btn">Uninstall</button>
        </div>
      </div>

      <div class="ytm-dreamcod-card">
        ${accountSummaryHtml}
        ${serverSwitchAlertHtml}
        ${localRpcAlertHtml}
        ${authPendingHtml}
      </div>

      <div class="ytm-dreamcod-card">
        <div class="ytm-dreamcod-section-heading">PLAYBACK &amp; PROFILE SYNC</div>
        <div class="ytm-dreamcod-toggles-grid">
          <label class="ytm-dreamcod-toggle-row">
            <div class="ytm-dreamcod-toggle-info">
              <div class="ytm-dreamcod-toggle-title-row">
                <span class="ytm-dreamcod-toggle-title">Rich Presence</span>
                <span class="ytm-dreamcod-status-chip is-${escapePluginHtml(richBadge.tone)}">${escapePluginHtml(richBadge.text)}</span>
              </div>
              <div class="ytm-dreamcod-toggle-sub">Show your live listening activity on Dreamcod</div>
            </div>
            <input type="checkbox" id="ytm-dc-rich-toggle" ${cfg.publishRichPresence !== false ? 'checked' : ''} aria-label="Enable Rich Presence" />
          </label>
          ${richActionHtml}

          <label class="ytm-dreamcod-toggle-row">
            <div class="ytm-dreamcod-toggle-info">
              <div class="ytm-dreamcod-toggle-title-row">
                <span class="ytm-dreamcod-toggle-title">Persistent Music Widget</span>
                <span class="ytm-dreamcod-status-chip is-${escapePluginHtml(widgetBadge.tone)}">${escapePluginHtml(widgetBadge.text)}</span>
              </div>
              <div class="ytm-dreamcod-toggle-sub">Keep your Now Playing or Last Played card synced on your profile</div>
            </div>
            <input type="checkbox" id="ytm-dc-widget-toggle" ${cfg.syncMusicWidget !== false ? 'checked' : ''} aria-label="Enable Persistent Music Widget synchronization" />
          </label>
          ${widgetActionHtml}

          <label class="ytm-dreamcod-toggle-row">
            <div class="ytm-dreamcod-toggle-info">
              <div class="ytm-dreamcod-toggle-title-row">
                <span class="ytm-dreamcod-toggle-title">Publish while Dreamcod is closed</span>
              </div>
              <div class="ytm-dreamcod-toggle-sub">Use Remote Resonance when Dreamcod Desktop isn't running (never marks you online)</div>
            </div>
            <input type="checkbox" id="ytm-dc-offline-toggle" ${cfg.allowOfflinePublishing !== false ? 'checked' : ''} aria-label="Allow publishing while Dreamcod is closed" />
          </label>
        </div>
      </div>

      <div class="ytm-dreamcod-card">
        <div class="ytm-dreamcod-section-heading">NOW PUBLISHING</div>
        ${previewHtml}
      </div>

      <details class="ytm-dreamcod-advanced" id="ytm-dc-advanced-details" ${isDreamcodAdvancedOpen || missingClientId ? 'open' : ''}>
        <summary class="ytm-dreamcod-advanced-summary">Advanced Developer Settings</summary>
        <div class="ytm-dreamcod-advanced-body">
          <div class="ytm-lastfm-form-grid">
            <div class="ytm-lastfm-field">
              <label for="ytm-dc-baseurl-input">Dreamcod Server URL <span>(HTTPS or loopback, never port 8080)</span></label>
              <input type="text" id="ytm-dc-baseurl-input" value="${escapePluginHtml(cfg.baseUrl || '')}" placeholder="https://dreamcod.now" autocomplete="off" />
            </div>
            <div class="ytm-lastfm-field">
              <label for="ytm-dc-clientid-input">Public App Client ID <span>(dca_..., no secret needed)</span></label>
              <input type="text" id="ytm-dc-clientid-input" value="${escapePluginHtml(cfg.clientId || '')}" placeholder="dca_..." autocomplete="off" />
            </div>
          </div>
          <div class="ytm-dreamcod-actions-row">
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-save-endpoints-btn">Save Endpoints</button>
            ${currentBaseUrl !== 'https://dreamcod.now' ? `<button type="button" class="ytm-cyber-mini-btn is-accent" id="ytm-dc-use-prod-btn">Use dreamcod.now</button>` : ''}
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-open-integrations-btn">Open Dreamcod Integrations</button>
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-export-config-btn">Copy Safe Config</button>
          </div>

          <div class="ytm-dreamcod-policy-grid">
            <span>Local RPC: <strong>${escapePluginHtml(localRpc.status || 'idle')}${localRpc.port ? ` (:${localRpc.port})` : ''}</strong></span>
            <span>Remote Transport: <strong>${escapePluginHtml(pub.transport || 'none')}</strong></span>
            <span>Dreamcod Client: <strong>${serverState ? (serverState.isDreamcodOnline ? 'Online' : 'Offline') : 'Unknown'}</strong></span>
            <span>Widget Mode: <strong>${escapePluginHtml(serverState?.musicWidget?.mode || 'not configured')}</strong></span>
            <span>Granted Scopes: <strong>${escapePluginHtml((perms.grantedScopes || []).join(', ') || 'none')}</strong></span>
          </div>

          <div class="ytm-dreamcod-actions-row">
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-device-btn">Connect with Device Code</button>
            ${!needsAccountAuth ? `<button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-pkce-switch-btn">Switch / Reauthorize Account</button>` : ''}
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-probe-local-btn">Probe Local RPC</button>
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-reconnect-btn">Reconnect</button>
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-dc-refresh-btn">Refresh Status</button>
          </div>

          ${accountsDevHtml}
        </div>
      </details>
    `);

    updateDreamcodLivePreviewClock();

    const advDetails = body.querySelector('#ytm-dc-advanced-details');
    advDetails?.addEventListener('toggle', () => {
      isDreamcodAdvancedOpen = Boolean(advDetails.open);
    });

    body.querySelector('#ytm-dc-enabled-toggle')?.addEventListener('change', async (e) => {
      const checked = Boolean(e.target.checked);
      const res = checked
        ? await window.ytmCyberDesktop.pluginsEnable('dreamcod-connect')
        : await window.ytmCyberDesktop.pluginsDisable('dreamcod-connect');
      if (res?.ok) {
        dreamcodPluginState = res.plugin;
        updateDreamcodBadges();
        syncDreamcodModalUI();
        showCyberToast(checked ? 'Dreamcod Connect Enabled' : 'Dreamcod Connect Disabled');
      } else if (res?.error) {
        setDreamcodModalMessage(res.error, 'error');
      }
    });

    body.querySelector('#ytm-dc-uninstall-btn')?.addEventListener('click', async () => {
      const res = await window.ytmCyberDesktop.pluginsUninstall('dreamcod-connect');
      if (res?.ok) {
        dreamcodPluginState = res.plugin;
        updateDreamcodBadges();
        syncDreamcodModalUI();
        showCyberToast('Dreamcod Connect Uninstalled & Credentials Cleared');
      } else if (res?.error) {
        setDreamcodModalMessage(res.error, 'error');
      }
    });

    const readEndpointInputs = () => ({
      baseUrl: body.querySelector('#ytm-dc-baseurl-input')?.value?.trim() || '',
      clientId: body.querySelector('#ytm-dc-clientid-input')?.value?.trim() || ''
    });

    body.querySelector('#ytm-dc-save-endpoints-btn')?.addEventListener('click', async () => {
      const patch = readEndpointInputs();
      const res = await window.ytmCyberDesktop.pluginsConfigure('dreamcod-connect', patch);
      if (res?.ok) {
        dreamcodPluginState = res.plugin;
        syncDreamcodModalUI();
        setDreamcodModalMessage('Dreamcod server & Client ID saved.', 'success');
      } else {
        setDreamcodModalMessage(res?.error || 'Invalid server URL or Client ID.', 'error');
      }
    });

    const switchToDreamcodNow = async () => {
      const res = await window.ytmCyberDesktop.pluginsConfigure('dreamcod-connect', { baseUrl: 'https://dreamcod.now' });
      if (res?.ok) {
        dreamcodPluginState = res.plugin;
        updateDreamcodBadges();
        syncDreamcodModalUI();
        setDreamcodModalMessage('Switched Dreamcod Connect server to https://dreamcod.now.', 'success');
      } else {
        setDreamcodModalMessage(res?.error || 'Could not switch to https://dreamcod.now.', 'error');
      }
    };
    body.querySelector('#ytm-dc-use-prod-btn')?.addEventListener('click', switchToDreamcodNow);
    body.querySelector('#ytm-dc-switch-prod-inline-btn')?.addEventListener('click', switchToDreamcodNow);

    const openIntegrations = async () => {
      const { baseUrl } = readEndpointInputs();
      const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'openDreamcodIntegrations', { baseUrl });
      if (!res?.ok) setDreamcodModalMessage(res?.error || 'Could not open Dreamcod.', 'error');
    };
    body.querySelector('#ytm-dc-open-integrations-btn')?.addEventListener('click', openIntegrations);
    body.querySelector('#ytm-dc-open-integrations-btn-inline')?.addEventListener('click', openIntegrations);

    body.querySelector('#ytm-dc-open-widget-settings-btn')?.addEventListener('click', async () => {
      const { baseUrl } = readEndpointInputs();
      const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'openWidgetSettings', { baseUrl });
      if (!res?.ok) setDreamcodModalMessage(res?.error || 'Could not open Dreamcod widget settings.', 'error');
      else setDreamcodModalMessage('Opened Dreamcod Music Widget settings. Enable it there, then click Re-check.', 'info');
    });

    const refreshAllStatus = async () => {
      const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'refreshStatus', {});
      if (!res?.ok) setDreamcodModalMessage(res?.error || 'Refresh failed.', 'error');
      else setDreamcodModalMessage('Refreshed Dreamcod permissions and widget status.', 'success');
    };
    body.querySelector('#ytm-dc-refresh-btn')?.addEventListener('click', refreshAllStatus);
    body.querySelector('#ytm-dc-recheck-widget-btn')?.addEventListener('click', refreshAllStatus);

    body.querySelector('#ytm-dc-export-config-btn')?.addEventListener('click', async () => {
      const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'exportSafeConfig', {});
      if (res?.ok && res.result) {
        await navigator.clipboard?.writeText(JSON.stringify(res.result, null, 2)).catch(() => {});
        setDreamcodModalMessage('Sanitized config copied (credentials excluded).', 'success');
      }
    });

    const startPkce = async () => {
      const { baseUrl, clientId } = readEndpointInputs();
      const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'startPkceAuth', { baseUrl, clientId });
      if (!res?.ok) {
        if (/client\s*id|invalid_client|Unknown application/i.test(res?.error || '')) {
          isDreamcodAdvancedOpen = true;
          syncDreamcodModalUI();
        }
        setDreamcodModalMessage(res?.error || 'Could not start authorization.', 'error');
      } else {
        setDreamcodModalMessage('Opened Dreamcod authorization in your browser...', 'info');
      }
    };
    body.querySelector('#ytm-dc-pkce-btn')?.addEventListener('click', startPkce);
    body.querySelector('#ytm-dc-pkce-switch-btn')?.addEventListener('click', startPkce);

    body.querySelector('#ytm-dc-device-btn')?.addEventListener('click', async () => {
      const { baseUrl, clientId } = readEndpointInputs();
      const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'startDeviceAuth', { baseUrl, clientId });
      if (!res?.ok) setDreamcodModalMessage(res?.error || 'Could not start device authorization.', 'error');
    });

    const authorizeMissing = async (reason) => {
      const { baseUrl, clientId } = readEndpointInputs();
      const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'authorizeMissingScopes', {
        baseUrl,
        clientId,
        reason
      });
      if (!res?.ok) setDreamcodModalMessage(res?.error || 'Could not start permission authorization.', 'error');
      else setDreamcodModalMessage('Opened Dreamcod in your browser to grant the missing permission...', 'info');
    };
    body.querySelector('#ytm-dc-grant-widget-btn')?.addEventListener('click', () =>
      authorizeMissing('Grant Persistent Music Widget permission (widget:music:write) on Dreamcod.')
    );
    body.querySelector('#ytm-dc-grant-rich-btn')?.addEventListener('click', () =>
      authorizeMissing('Grant Rich Presence permission (activity:write) on Dreamcod.')
    );

    body.querySelector('#ytm-dc-pair-local-btn')?.addEventListener('click', async () => {
      const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'authorizeLocalRpc', {});
      if (!res?.ok) setDreamcodModalMessage(res?.error || 'Local RPC pairing failed.', 'error');
      else setDreamcodModalMessage('Paired with Dreamcod Desktop RPC.', 'success');
    });

    body.querySelector('#ytm-dc-probe-local-btn')?.addEventListener('click', async () => {
      const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'probeLocalRpc', {});
      if (!res?.ok) setDreamcodModalMessage(res?.error || 'Local RPC probe failed.', 'error');
      else if (res.result?.connected) setDreamcodModalMessage('Connected to Dreamcod Desktop Local RPC.', 'success');
      else setDreamcodModalMessage(res.result?.localRpc?.detail || 'Dreamcod Desktop Local RPC not active.', 'info');
    });

    body.querySelector('#ytm-dc-reconnect-btn')?.addEventListener('click', async () => {
      const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'reconnect', {});
      if (!res?.ok) setDreamcodModalMessage(res?.error || 'Reconnect failed.', 'error');
      else setDreamcodModalMessage('Reconnection attempted.', 'info');
    });

    body.querySelector('#ytm-dc-reopen-auth-btn')?.addEventListener('click', async () => {
      const targetUrl = authFlow.verificationUriComplete || authFlow.authorizeUrl;
      if (targetUrl) {
        window.open(targetUrl, '_blank', 'noopener');
      }
    });

    body.querySelector('#ytm-dc-cancel-auth-btn')?.addEventListener('click', async () => {
      await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'cancelAuth', {});
    });

    body.querySelectorAll('[data-dc-switch]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const accountId = btn.getAttribute('data-dc-switch');
        const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'switchAccount', { accountId });
        if (!res?.ok) setDreamcodModalMessage(res?.error || 'Account switch failed.', 'error');
      });
    });

    body.querySelectorAll('[data-dc-disconnect]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const accountId = btn.getAttribute('data-dc-disconnect');
        const res = await window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'disconnectAccount', { accountId });
        if (res?.ok) showCyberToast('Dreamcod account disconnected');
        else setDreamcodModalMessage(res?.error || 'Disconnect failed.', 'error');
      });
    });

    const bindConfigToggle = (sel, key) => {
      body.querySelector(sel)?.addEventListener('change', async (e) => {
        const res = await window.ytmCyberDesktop.pluginsConfigure('dreamcod-connect', {
          [key]: Boolean(e.target.checked)
        });
        if (res?.ok) {
          dreamcodPluginState = res.plugin;
          updateDreamcodBadges();
          syncDreamcodModalUI();
        } else if (res?.error) {
          setDreamcodModalMessage(res.error, 'error');
        }
      });
    };
    bindConfigToggle('#ytm-dc-rich-toggle', 'publishRichPresence');
    bindConfigToggle('#ytm-dc-widget-toggle', 'syncMusicWidget');
    bindConfigToggle('#ytm-dc-offline-toggle', 'allowOfflinePublishing');
  }

  function openDreamcodModal() {
    const modal = ensureDreamcodModalDOM();
    isDreamcodModalOpen = true;
    modal.classList.add('is-open');
    syncDreamcodModalUI();
    void refreshDreamcodPluginState().then((plugin) => {
      if (plugin?.installed && plugin?.enabled && plugin?.activeAccount) {
        void window.ytmCyberDesktop.pluginsAction('dreamcod-connect', 'refreshStatus', {}).catch(() => {});
      }
    });
    if (!dreamcodPreviewTimer) {
      dreamcodPreviewTimer = setInterval(() => {
        if (isDreamcodModalOpen) updateDreamcodLivePreviewClock();
      }, 1000);
    }
  }

  function closeDreamcodModal() {
    const modal = document.getElementById(DREAMCOD_MODAL_ID);
    isDreamcodModalOpen = false;
    if (modal) modal.classList.remove('is-open');
    if (dreamcodPreviewTimer) {
      clearInterval(dreamcodPreviewTimer);
      dreamcodPreviewTimer = null;
    }
  }

  function applySettingsToDOM(settings) {
    const root = document.documentElement;
    const suppressCyber = isRetuneModernPresentation();
    root.setAttribute(
      'data-ytm-cyber-theme',
      suppressCyber ? 'disabled' : (settings.cyberThemeEnabled ? 'enabled' : 'disabled')
    );
    if (suppressCyber) {
      cleanupLegacyModernDom();
    }
    root.setAttribute('data-ytm-glow-mode', settings.glowIntensity || 'cyber');
    root.setAttribute(
      'data-ytm-pip-enabled',
      settings.pipButtonEnabled ? 'true' : 'false'
    );
  }

  async function loadSettings() {
    try {
      if (typeof chrome !== 'undefined' && chrome?.storage?.sync) {
        const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
        currentSettings = { ...DEFAULT_SETTINGS, ...stored };
      } else {
        const stored = await universalStorageGet(DEFAULT_SETTINGS);
        currentSettings = { ...DEFAULT_SETTINGS, ...stored };
      }
      applySettingsToDOM(currentSettings);
    } catch {
      applySettingsToDOM(currentSettings);
    }
  }

  if (typeof chrome !== 'undefined' && chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      let updated = false;
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (changes[key] !== undefined) {
          currentSettings[key] = changes[key].newValue;
          updated = true;
        }
      }
      if (updated) {
        applySettingsToDOM(currentSettings);
      }
    });
  }

  if (typeof chrome !== 'undefined' && chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === 'YTM_CYBER_TOGGLE_PIP') {
        togglePictureInPicture()
          .then((active) => sendResponse({ ok: true, active }))
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;
      }
      if (message?.type === 'YTM_CYBER_TOGGLE_LYRICS') {
        toggleLyricsOverlay();
        sendResponse({ ok: true, active: isLyricsOverlayOpen });
        return false;
      }
      if (message?.type === 'YTM_CYBER_GET_STATUS') {
        sendResponse({
          ok: true,
          pipActive: Boolean(document.pictureInPictureElement),
          lyricsActive: isLyricsOverlayOpen,
          nativeLyricsHijacked: isNativeLyricsTabActive,
          settings: currentSettings
        });
        return false;
      }
      return false;
    });
  }

  // ===========================================================================
  // 2. DEEP SHADOW-DOM PIERCING & POLYMER SHADOW STYLE INJECTION
  // ===========================================================================

  const domQueryCache = new Map();

  function queryCached(key, selector, root = document) {
    const cached = domQueryCache.get(key);
    if (cached && cached.isConnected && (!root || root === document || root.contains?.(cached))) {
      return cached;
    }
    const found = querySelectorDeep(selector, root);
    if (found) {
      domQueryCache.set(key, found);
    } else {
      domQueryCache.delete(key);
    }
    return found;
  }

  function collectShadowRoots(rootNode, outRoots) {
    const stack = [];
    const start = rootNode?.documentElement || rootNode;
    if (!start) return;
    let cur = start.firstElementChild;
    while (cur) {
      if (cur.shadowRoot) {
        outRoots.push(cur.shadowRoot);
      }
      if (cur.firstElementChild) {
        stack.push(cur.firstElementChild);
      }
      cur = cur.nextElementSibling;
    }
    while (stack.length > 0) {
      let node = stack.pop();
      while (node) {
        if (node.shadowRoot) {
          outRoots.push(node.shadowRoot);
        }
        if (node.firstElementChild) {
          stack.push(node.firstElementChild);
        }
        node = node.nextElementSibling;
      }
    }
  }

  /**
   * Queries elements matching `selector` across both standard DOM and open Shadow Roots.
   */
  function querySelectorAllDeep(selector, root = document) {
    const results = [];
    const visited = new Set();
    const queue = [root];

    while (queue.length > 0) {
      const node = queue.pop();
      if (!node || visited.has(node)) continue;
      visited.add(node);

      if (typeof node.querySelectorAll === 'function') {
        try {
          const matched = node.querySelectorAll(selector);
          for (const el of matched) {
            results.push(el);
          }
        } catch {
          // Ignore invalid selector in specific root
        }
      }
      collectShadowRoots(node, queue);
    }

    return results;
  }

  function setTextIfChanged(el, text) {
    if (!el) return;
    const next = String(text ?? '');
    if (el.textContent !== next) {
      el.textContent = next;
    }
  }

  function querySelectorDeep(selector, root = document) {
    if (!root) return null;
    if (typeof root.querySelector === 'function') {
      try {
        const direct = root.querySelector(selector);
        if (direct) return direct;
      } catch {
        // Ignore invalid selector in specific root
      }
    }
    const visited = new Set([root]);
    const queue = [];
    collectShadowRoots(root, queue);
    while (queue.length > 0) {
      const sr = queue.pop();
      if (!sr || visited.has(sr)) continue;
      visited.add(sr);
      if (typeof sr.querySelector === 'function') {
        try {
          const match = sr.querySelector(selector);
          if (match) return match;
        } catch {
          // Ignore invalid selector in specific root
        }
      }
      collectShadowRoots(sr, queue);
    }
    return null;
  }

  let lastShadowThemeInjectTime = 0;
  const styledShadowRootChecksums = new WeakMap();

  /**
   * Injects Cyberpunk glassmorphism, neon scrollbars, search focus glow, and hollow-to-filled
   * filter chip styles into any open Polymer ShadowRoots that encapsulate their inner elements.
   */
  function injectCyberThemeIntoShadowRoots(force = false) {
    if (!currentSettings.cyberThemeEnabled || isRetuneModernPresentation()) return;
    const now = performance.now();
    if (!force && now - lastShadowThemeInjectTime < 1500) return;
    lastShadowThemeInjectTime = now;

    const shadowHosts = querySelectorAllDeep(
      'tp-yt-app-drawer, ytmusic-search-box, ytmusic-chip-cloud-renderer, ytmusic-chip-cloud-chip-renderer, ytmusic-menu-popup-renderer, tp-yt-paper-dialog, tp-yt-paper-toast, ytmusic-notification-action-renderer, ytmusic-notification-text-renderer, tp-yt-paper-listbox, ytmusic-menu-navigation-item-renderer, ytmusic-menu-service-item-renderer, ytmusic-toggle-menu-service-item-renderer, tp-yt-paper-icon-button, ytmusic-player-queue-item, ytmusic-tab-renderer'
    );

    const baseShadowCss = `
      * {
        scrollbar-width: unset !important;
        scrollbar-color: unset !important;
      }
      iron-selector#chips, #chips {
        scrollbar-width: none !important;
        -ms-overflow-style: none !important;
      }
      iron-selector#chips::-webkit-scrollbar, #chips::-webkit-scrollbar {
        display: none !important;
        width: 0 !important;
        height: 0 !important;
      }
      ::-webkit-scrollbar {
        width: 8px !important;
        height: 8px !important;
        background: transparent !important;
      }
      ::-webkit-scrollbar-button {
        display: none !important;
        width: 0 !important;
        height: 0 !important;
      }
      ::-webkit-scrollbar-track {
        background: transparent !important;
      }
      ::-webkit-scrollbar-thumb {
        background: linear-gradient(180deg, #00f3ff, #ff007f, #8a2be2) !important;
        border-radius: 999px !important;
      }
      .search-container {
        position: relative !important;
        inset: auto !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        background: transparent !important;
        border: none !important;
        box-shadow: none !important;
        backdrop-filter: none !important;
        overflow: visible !important;
        box-sizing: border-box !important;
      }
      .search-box {
        display: flex !important;
        align-items: center !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        height: 38px !important;
        padding: 0 12px 0 6px !important;
        margin: 0 !important;
        box-sizing: border-box !important;
        overflow: hidden !important;
        background: rgba(14, 18, 29, 0.86) !important;
        backdrop-filter: none !important;
        border: 1px solid rgba(255, 255, 255, 0.14) !important;
        border-radius: 999px !important;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35) !important;
        transition: border-color 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s cubic-bezier(0.22, 1, 0.36, 1), background 0.22s cubic-bezier(0.22, 1, 0.36, 1) !important;
      }
      :host([opened]) .search-box, :host(:focus-within) .search-box {
        border-color: rgba(56, 189, 248, 0.55) !important;
        box-shadow: 0 0 16px rgba(56, 189, 248, 0.22), 0 6px 20px rgba(0, 0, 0, 0.5) !important;
      }
      input, #input {
        flex: 1 1 0% !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        margin: 0 !important;
        padding: 0 6px !important;
        box-sizing: border-box !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
      }
      #suggestion-list {
        left: auto !important;
        right: 0 !important;
        width: max(100%, 320px) !important;
        max-width: calc(100vw - 24px) !important;
      }
      yt-icon, iron-icon, svg {
        transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), color 0.2s ease !important;
      }
    `;

    const drawerOnlyCss = `
      :host {
        contain: none !important;
      }
      #contentContainer {
        position: relative !important;
        inset: auto !important;
        width: 100% !important;
        height: 100% !important;
        transform: none !important;
        overflow: hidden !important;
      }
    `;

    const chipOnlyCss = `
      a.yt-simple-endpoint, .chip-box {
        border: 1px solid rgba(255, 255, 255, 0.1) !important;
        border-radius: 999px !important;
        background: rgba(255, 255, 255, 0.05) !important;
        color: #cbd5e1 !important;
        transition: all 0.22s cubic-bezier(0.22, 1, 0.36, 1) !important;
      }
      :host(:hover) a.yt-simple-endpoint, :host(:hover) .chip-box {
        background: rgba(255, 255, 255, 0.12) !important;
        border-color: rgba(255, 255, 255, 0.22) !important;
        color: #ffffff !important;
        box-shadow: none !important;
      }
      :host([is-selected]) a.yt-simple-endpoint, :host([is-selected]) .chip-box {
        background: #f8fafc !important;
        border-color: #f8fafc !important;
        color: #090b12 !important;
        font-weight: 700 !important;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3) !important;
      }
    `;

    const toastOnlyCss = `
      :host {
        --yt-spec-text-primary-inverse: #f8fafc !important;
        --yt-spec-text-secondary-inverse: #cbd5e1 !important;
        --yt-spec-call-to-action-inverse: #e0f2fe !important;
        --yt-spec-text-primary: #f8fafc !important;
        --yt-spec-text-secondary: #cbd5e1 !important;
        --ytmusic-text-primary: #f8fafc !important;
        --ytmusic-text-secondary: #cbd5e1 !important;
        --paper-toast-color: #f8fafc !important;
        --paper-toast-background-color: transparent !important;
        color: #f8fafc !important;
      }
      #label, #text, yt-formatted-string, span {
        color: #f8fafc !important;
        opacity: 1 !important;
        font-size: 13px !important;
        font-weight: 500 !important;
        line-height: 1.4 !important;
        margin: 0 !important;
      }
      #label:empty, #text:empty {
        display: none !important;
      }
      #sub-text {
        color: #cbd5e1 !important;
        font-size: 12px !important;
      }
    `;

    for (const host of shadowHosts) {
      if (!host.shadowRoot) continue;
      if (styledShadowRootChecksums.get(host.shadowRoot)) continue;
      const tag = host.tagName ? host.tagName.toLowerCase() : '';
      const isChip = tag === 'ytmusic-chip-cloud-chip-renderer';
      const isDrawer = tag === 'tp-yt-app-drawer';
      const isToast =
        tag === 'tp-yt-paper-toast' ||
        tag === 'ytmusic-notification-action-renderer' ||
        tag === 'ytmusic-notification-text-renderer';
      const targetCss = isChip
        ? baseShadowCss + chipOnlyCss
        : isDrawer
          ? baseShadowCss + drawerOnlyCss
          : isToast
            ? baseShadowCss + toastOnlyCss
            : baseShadowCss;
      let styleEl = host.shadowRoot.getElementById(SHADOW_UI_STYLE_ID);
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = SHADOW_UI_STYLE_ID;
        styleEl.textContent = targetCss;
        host.shadowRoot.appendChild(styleEl);
      } else if (styleEl.textContent !== targetCss) {
        styleEl.textContent = targetCss;
      }
      styledShadowRootChecksums.set(host.shadowRoot, true);
    }

    // Ensure the player bar cover art fills its 48x48 rounded container edge-to-edge
    // even when yt-img-shadow encapsulates #img inside a ShadowRoot or sets width="40" height="40".
    const playerBarThumbWrap = document.querySelector('ytmusic-player-bar .thumbnail-image-wrapper');
    if (playerBarThumbWrap) {
      const ytImgShadow = playerBarThumbWrap.querySelector('yt-img-shadow');
      if (ytImgShadow && ytImgShadow.dataset.ytmThumbFit !== 'true') {
        ytImgShadow.dataset.ytmThumbFit = 'true';
        ytImgShadow.style.setProperty('width', '100%', 'important');
        ytImgShadow.style.setProperty('height', '100%', 'important');
        ytImgShadow.style.setProperty('display', 'block', 'important');
        if (ytImgShadow.shadowRoot && !ytImgShadow.shadowRoot.getElementById('ytm-cyber-thumb-fit')) {
          const thumbStyle = document.createElement('style');
          thumbStyle.id = 'ytm-cyber-thumb-fit';
          thumbStyle.textContent = `
            :host {
              width: 100% !important;
              height: 100% !important;
              display: block !important;
            }
            img, #img {
              width: 100% !important;
              height: 100% !important;
              min-width: 100% !important;
              min-height: 100% !important;
              max-width: none !important;
              max-height: none !important;
              object-fit: cover !important;
              object-position: center !important;
              display: block !important;
              border-radius: inherit !important;
            }
          `;
          ytImgShadow.shadowRoot.appendChild(thumbStyle);
        }
      }
      const thumbImgEl =
        playerBarThumbWrap.querySelector('img') ||
        ytImgShadow?.shadowRoot?.querySelector('img');
      if (thumbImgEl && thumbImgEl.dataset.ytmThumbFit !== 'true') {
        thumbImgEl.dataset.ytmThumbFit = 'true';
        thumbImgEl.style.setProperty('width', '100%', 'important');
        thumbImgEl.style.setProperty('height', '100%', 'important');
        thumbImgEl.style.setProperty('min-width', '100%', 'important');
        thumbImgEl.style.setProperty('min-height', '100%', 'important');
        thumbImgEl.style.setProperty('max-width', 'none', 'important');
        thumbImgEl.style.setProperty('max-height', 'none', 'important');
        thumbImgEl.style.setProperty('object-fit', 'cover', 'important');
        thumbImgEl.style.setProperty('object-position', 'center', 'important');
        thumbImgEl.style.setProperty('display', 'block', 'important');
      }
    }
  }

  /**
   * Injects hijack hiding rules directly inside any open ShadowRoot of YTM's side-panel
   * Web Components so Shadow DOM encapsulation cannot block our Lyrics tab takeover.
   */
  function injectHijackStyleIntoShadowRoots(shouldHijack) {
    const playerPage = document.querySelector('ytmusic-player-page') || document;
    const hostSelector = [
      'ytmusic-player-page',
      'ytmusic-tab-renderer',
      'ytmusic-engagement-panel-section-list-renderer',
      'ytmusic-section-list-renderer'
    ].join(', ');

    const hosts = querySelectorAllDeep(hostSelector, playerPage);
    if (playerPage !== document && playerPage.shadowRoot) {
      hosts.unshift(playerPage);
    }

    const nextCss = shouldHijack
      ? `
        ytmusic-tab-renderer,
        #tab-renderer,
        ytmusic-timed-lyrics-renderer,
        ytmusic-description-shelf-renderer,
        ytmusic-message-renderer,
        ytmusic-section-list-renderer,
        ytmusic-player-queue,
        #queue,
        #contents > *:not(#${SIDE_LYRICS_HOST_ID}) {
          display: none !important;
          visibility: hidden !important;
          pointer-events: none !important;
          height: 0 !important;
        }
        #${SIDE_LYRICS_HOST_ID} {
          display: flex !important;
          flex-direction: column !important;
          flex: 1 1 auto !important;
          width: 100% !important;
          height: 100% !important;
          min-height: 0 !important;
          pointer-events: auto !important;
        }
      `
      : '';

    for (const host of hosts) {
      if (!host.shadowRoot) continue;
      let styleEl = host.shadowRoot.getElementById(SHADOW_STYLE_ID);
      if (!styleEl) {
        if (!shouldHijack) continue;
        styleEl = document.createElement('style');
        styleEl.id = SHADOW_STYLE_ID;
        host.shadowRoot.appendChild(styleEl);
      }
      if (styleEl.textContent !== nextCss) {
        styleEl.textContent = nextCss;
      }
    }
  }

  // ===========================================================================
  // 3. REACTIVE BUTTON CLICK FLASH MICRO-INTERACTIONS & TOAST HELPER
  // ===========================================================================

  function initButtonPulseMicroInteractions() {
    if (buttonPulseInitialized) return;
    buttonPulseInitialized = true;

    const interactiveSelector = [
      '#play-pause-button',
      '.previous-button',
      '.next-button',
      '.shuffle',
      '.repeat',
      'ytmusic-like-button-renderer tp-yt-paper-icon-button',
      `#${PIP_BTN_ID}`,
      `#${LYRICS_BTN_ID}`,
      `#${VIS_BTN_ID}`,
      '.ytm-cyber-mini-btn',
      '.ytm-manual-search-submit'
    ].join(', ');

    document.addEventListener(
      'click',
      (event) => {
        if (!currentSettings.cyberThemeEnabled) return;
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
        for (const node of path) {
          if (node && node.nodeType === 1 && typeof node.matches === 'function') {
            if (node.matches(interactiveSelector)) {
              node.classList.remove('is-cyber-pulsing');
              // Trigger reflow so rapid clicks re-fire the neon shockwave animation
              void node.offsetWidth;
              node.classList.add('is-cyber-pulsing');
              setTimeout(() => {
                node.classList.remove('is-cyber-pulsing');
              }, 480);
              break;
            }
          }
        }
      },
      true
    );

    // Cursor-Tracked Specular Neon Spotlight (throttled to ~30fps to avoid layout thrashing)
    let spotlightRafPending = false;
    let lastPointerEvent = null;
    let lastSpotlightAt = 0;
    let lastSpotlightX = -9999;
    let lastSpotlightY = -9999;

    document.addEventListener(
      'pointermove',
      (event) => {
        if (!currentSettings.cyberThemeEnabled) return;
        if (Math.abs(event.clientX - lastSpotlightX) + Math.abs(event.clientY - lastSpotlightY) < 3) {
          return;
        }
        lastPointerEvent = event;
        if (spotlightRafPending) return;
        const now = performance.now();
        if (now - lastSpotlightAt < 32) return;
        spotlightRafPending = true;

        requestAnimationFrame(() => {
          spotlightRafPending = false;
          lastSpotlightAt = performance.now();
          const ev = lastPointerEvent;
          if (!ev) return;
          lastSpotlightX = ev.clientX;
          lastSpotlightY = ev.clientY;

          const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [ev.target];
          for (const node of path) {
            if (
              node &&
              node.nodeType === 1 &&
              typeof node.matches === 'function' &&
              node.matches(
                'ytmusic-two-row-item-renderer, ytmusic-player-queue-item, ytmusic-responsive-list-item-renderer, #ytm-cyber-side-lyrics-host'
              )
            ) {
              const rect = node.getBoundingClientRect();
              const x = Math.round(ev.clientX - rect.left);
              const y = Math.round(ev.clientY - rect.top);
              node.style.setProperty('--mouse-x', `${x}px`);
              node.style.setProperty('--mouse-y', `${y}px`);
              break;
            }
          }
        });
      },
      { passive: true }
    );
  }

  function showCyberToast(message) {
    let toast = document.getElementById(TOAST_ID);
    if (!toast) {
      toast = document.createElement('div');
      toast.id = TOAST_ID;
      toast.title = 'Click to dismiss';

      const dot = document.createElement('span');
      dot.className = 'ytm-toast-accent';

      const label = document.createElement('span');
      label.className = 'ytm-toast-text';

      toast.appendChild(dot);
      toast.appendChild(label);
      toast.addEventListener('click', () => {
        toast.classList.remove('is-visible');
        if (toastTimeoutId) clearTimeout(toastTimeoutId);
      });
      document.body.appendChild(toast);
    }

    const label = toast.querySelector('.ytm-toast-text');
    if (label) label.textContent = message;

    toast.classList.add('is-visible');
    if (toastTimeoutId) clearTimeout(toastTimeoutId);
    toastTimeoutId = setTimeout(() => {
      toast.classList.remove('is-visible');
    }, 3200);
  }

  // Provider playback restrictions are preserved unmodified.
  let lastActivePlayingAt = 0;

  const observedPopupContainers = new WeakSet();
  let popupElevateScheduled = false;

  function setStyleIfChanged(el, prop, val, priority = 'important') {
    if (!el || !el.style) return;
    if (el.style.getPropertyValue(prop) !== val) {
      el.style.setProperty(prop, val, priority);
    }
  }

  /**
   * Ensures all native YouTube Music modals (tp-yt-paper-dialog, ytmusic-dialog),
   * context dropdowns (tp-yt-iron-dropdown), and native toast notifications (tp-yt-paper-toast)
   * sit above tp-yt-iron-overlay-backdrop and ytmusic-player-bar and remain 100% interactive.
   */
  function elevateNativeModalsAndToasts() {
    const ytmApp = queryCached('ytmApp', 'ytmusic-app');
    if (ytmApp) {
      setStyleIfChanged(ytmApp, 'z-index', 'auto');
    }

    const popupContainer = queryCached('popupContainer', 'ytmusic-popup-container');
    if (popupContainer) {
      setStyleIfChanged(popupContainer, 'z-index', '99990');
      if (!observedPopupContainers.has(popupContainer)) {
        observedPopupContainers.add(popupContainer);
        const popupObserver = new MutationObserver(() => {
          if (popupElevateScheduled) return;
          popupElevateScheduled = true;
          requestAnimationFrame(() => {
            popupElevateScheduled = false;
            elevateNativeModalsAndToasts();
          });
        });
        popupObserver.observe(popupContainer, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['opened', 'class']
        });
      }
    }

    const backdrops = document.querySelectorAll('tp-yt-iron-overlay-backdrop');
    for (const backdrop of backdrops) {
      setStyleIfChanged(backdrop, 'z-index', '9600');
    }

    const dialogsAndDropdowns = document.querySelectorAll(
      'tp-yt-paper-dialog, ytmusic-dialog, tp-yt-iron-dropdown, ytmusic-add-to-playlist-renderer, ytmusic-multi-page-menu-renderer'
    );
    for (const el of dialogsAndDropdowns) {
      setStyleIfChanged(el, 'z-index', '99995');
      setStyleIfChanged(el, 'pointer-events', 'auto');
    }

    const toasts = document.querySelectorAll(
      'tp-yt-paper-toast, ytmusic-notification-action-renderer, ytmusic-notification-text-renderer, ytmusic-mealbar-promo-renderer'
    );
    for (const toast of toasts) {
      if (toast.tagName.toLowerCase() === 'tp-yt-paper-toast') {
        const isOpen =
          toast.hasAttribute('opened') || toast.classList.contains('paper-toast-open');
        if (isOpen) {
          setStyleIfChanged(toast, 'top', 'auto');
          setStyleIfChanged(toast, 'height', 'auto');
          setStyleIfChanged(toast, 'max-height', '160px');
        }
        setStyleIfChanged(toast, 'z-index', '99996');
        setStyleIfChanged(toast, 'pointer-events', isOpen ? 'auto' : 'none');
      } else {
        setStyleIfChanged(toast, 'z-index', '99996');
        setStyleIfChanged(toast, 'pointer-events', 'auto');
      }
    }
  }

  // ===========================================================================
  // 4. TRACK METADATA, YTM TRACK ID & HIGH-RES ARTWORK EXTRACTION
  // ===========================================================================

  function upgradeArtworkResolution(url) {
    if (!url || typeof url !== 'string') return '';
    if (url.startsWith('data:')) return '';
    return url.replace(/=w\d+-h\d+[^&?]*/g, '=w1200-h1200-l90-rj');
  }

  function extractCurrentTrackId(expectedTitle = '') {
    const playerBar = queryCached('playerBar', 'ytmusic-player-bar');
    // 1. Check the player bar title anchor (most reliable during queue auto-advance)
    const titleAnchor = playerBar
      ? queryCached('pbTitleAnchor', '.content-info-wrapper a[href*="watch?v="], .title a[href*="watch?v="]', playerBar)
      : querySelectorDeep('ytmusic-player-bar .content-info-wrapper a[href*="watch?v="], ytmusic-player-bar .title a[href*="watch?v="]');
    if (titleAnchor) {
      const href = titleAnchor.getAttribute('href') || '';
      const match = href.match(/[?&]v=([^&]+)/);
      if (match?.[1]) return match[1].trim();
    }

    // 2. Extract video ID from the active player bar / player thumbnail URL (e.g. https://i.ytimg.com/vi/<VIDEO_ID>/...)
    const ytmPlayer = queryCached('ytmPlayer', 'ytmusic-player');
    const thumbImg =
      (playerBar && queryCached('pbThumbImg', '.thumbnail-image-wrapper img', playerBar)) ||
      (ytmPlayer && queryCached('playerSongImg', '#song-image img', ytmPlayer));
    if (thumbImg?.src) {
      const viMatch = thumbImg.src.match(/\/vi(?:_webp)?\/([a-zA-Z0-9_-]{11})\//);
      if (viMatch?.[1]) return viMatch[1].trim();
    }

    // 3. Check #movie_player's getVideoData() API ONLY if it matches the player bar title (or if expectedTitle is empty)
    try {
      const moviePlayerEl = document.getElementById('movie_player') || queryCached('moviePlayer', '#movie_player');
      if (moviePlayerEl && typeof moviePlayerEl.getVideoData === 'function') {
        const vData = moviePlayerEl.getVideoData();
        if (vData?.video_id) {
          const vTitle = String(vData.title || '').trim();
          if (
            !expectedTitle ||
            !vTitle ||
            normalizeKeySegment(vTitle).includes(normalizeKeySegment(expectedTitle)) ||
            normalizeKeySegment(expectedTitle).includes(normalizeKeySegment(vTitle))
          ) {
            return String(vData.video_id).trim();
          }
        }
      }
    } catch {
      // Ignore if unavailable
    }

    // 4. Fallback to URL ?v= ONLY when no expectedTitle divergence exists
    if (!expectedTitle) {
      try {
        const urlParams = new URLSearchParams(window.location.search);
        const vParam = urlParams.get('v');
        if (vParam) return vParam.trim();
      } catch {
        // Ignore URL parsing errors
      }
    }

    return '';
  }

  /**
   * Detects whether YouTube Music is currently playing a "video" (Music Video / OMV / UGC)
   * or a "song" (Audio Track / ATV) so Discord RPC switches between "Watching" and "Listening".
   */
  function detectMediaContentType(rawByline = '') {
    // 1. Check ytmusic-player-page[video-mode] attribute
    const playerPage = queryCached('playerPage', 'ytmusic-player-page');
    if (playerPage && playerPage.hasAttribute('video-mode')) {
      return 'video';
    }

    // 2. Check ytmusic-player[playback-mode] attribute (ATV_PREFERRED = Song, OMV_PREFERRED / UGC = Video)
    const ytmPlayer = queryCached('ytmPlayer', 'ytmusic-player');
    if (ytmPlayer) {
      if (ytmPlayer.hasAttribute('video-mode')) {
        return 'video';
      }
      const playbackMode = (ytmPlayer.getAttribute('playback-mode') || '').toUpperCase();
      if (playbackMode.includes('OMV') || playbackMode.includes('UGC') || playbackMode === 'VIDEO') {
        return 'video';
      }
      if (playbackMode.includes('ATV') || playbackMode === 'AUDIO') {
        return 'song';
      }

      // 3. Check #song-image vs #song-video visibility inside ytmusic-player (avoid getComputedStyle if inline/attr settles it)
      const songImage = queryCached('playerSongImage', '#song-image', ytmPlayer);
      const songVideo = queryCached('playerSongVideo', '#song-video', ytmPlayer);
      if (songImage && songVideo) {
        if (songImage.style.display === 'none' && songVideo.style.display !== 'none') {
          return 'video';
        }
        const imgStyle = window.getComputedStyle(songImage);
        const vidStyle = window.getComputedStyle(songVideo);
        if (imgStyle.display === 'none' && vidStyle.display !== 'none') {
          return 'video';
        }
      }
    }

    // 4. Fallback: In YouTube Music's player bar byline, videos show view counts (e.g. "1.4M views")
    if (rawByline && /\b[\d.,]+\s*[KMB]?\s*views\b/i.test(rawByline)) {
      return 'video';
    }

    return 'song';
  }

  function collectBylineLinks(rootEl) {
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return [];
    const links = [];
    rootEl.querySelectorAll('a[href]').forEach((a) => {
      const text = (a.textContent || '').trim();
      const href = a.getAttribute('href') || '';
      if (text) links.push({ text, href });
    });
    return links;
  }

  function getNowPlayingMeta() {
    const moviePlayerEl = document.getElementById('movie_player') || queryCached('moviePlayer', '#movie_player');
    const isAd = Boolean(
      moviePlayerEl?.classList?.contains('ad-showing') ||
      moviePlayerEl?.classList?.contains('ad-interrupting')
    );

    const playerBar = queryCached('playerBar', 'ytmusic-player-bar');
    const ytmPlayer = queryCached('ytmPlayer', 'ytmusic-player');
    const titleEl = playerBar
      ? queryCached('pbTitle', '.middle-controls .content-info-wrapper yt-formatted-string.title, yt-formatted-string.title, .title', playerBar)
      : querySelectorDeep('ytmusic-player-bar .middle-controls .content-info-wrapper yt-formatted-string.title, ytmusic-player-bar yt-formatted-string.title, ytmusic-player-bar .title');
    const subtitleEl = playerBar
      ? queryCached('pbSubtitle', '.middle-controls .content-info-wrapper .byline, .byline, .subtitle yt-formatted-string', playerBar)
      : querySelectorDeep('ytmusic-player-bar .middle-controls .content-info-wrapper .byline, ytmusic-player-bar .byline, ytmusic-player-bar .subtitle yt-formatted-string');
    const thumbImg =
      (playerBar && (queryCached('pbThumbImg', '.thumbnail-image-wrapper img', playerBar) || queryCached('pbThumbImgFallback', 'img.image', playerBar))) ||
      (ytmPlayer && queryCached('playerSongImg', '#song-image img', ytmPlayer));

    const rawTitle = (titleEl?.textContent || titleEl?.getAttribute?.('title') || '').trim();
    const rawByline = (subtitleEl?.textContent || subtitleEl?.getAttribute?.('title') || '').trim();
    const bylineLinks = collectBylineLinks(subtitleEl);

    const titleAnchor = playerBar
      ? queryCached('pbTitleAnchor', '.content-info-wrapper a[href*="watch?v="], .title a[href*="watch?v="]', playerBar)
      : null;
    const titleVideoMatch = (titleAnchor?.getAttribute?.('href') || '').match(/[?&]v=([^&]+)/);
    const titleVideoId = titleVideoMatch?.[1] ? titleVideoMatch[1].trim() : '';

    // Only use active playing queue item as fallback if player bar text is empty
    const playerPage = queryCached('playerPage', 'ytmusic-player-page');
    let queueTitle = '';
    let queueByline = '';
    let queueLinks = [];
    if (!rawTitle || !rawByline) {
      const queueRoot = playerPage || document;
      const activeQueueItem = queueRoot.querySelector(
        'ytmusic-player-queue-item[play-button-state="playing"], ytmusic-player-queue-item[play-button-state="loading"]'
      );
      if (activeQueueItem) {
        queueTitle = (
          activeQueueItem.querySelector('.song-title, yt-formatted-string.song-title')?.textContent || ''
        ).trim();
        const queueBylineEl = activeQueueItem.querySelector('.byline, yt-formatted-string.byline');
        queueByline = queueBylineEl ? (queueBylineEl.textContent || '').trim() : '';
        queueLinks = collectBylineLinks(queueBylineEl);
      }
    }

    let playerVideoId = '';
    let playerVideoTitle = '';
    let playerVideoAuthor = '';
    let playerDuration = 0;
    try {
      if (moviePlayerEl && typeof moviePlayerEl.getVideoData === 'function') {
        const vData = moviePlayerEl.getVideoData();
        if (vData) {
          playerVideoId = String(vData.video_id || '').trim();
          playerVideoTitle = String(vData.title || '').trim();
          playerVideoAuthor = String(vData.author || '')
            .replace(/\s*-\s*Topic$/i, '')
            .trim();
        }
      }
      if (moviePlayerEl && typeof moviePlayerEl.getDuration === 'function') {
        const d = Number(moviePlayerEl.getDuration());
        if (Number.isFinite(d) && d > 0) playerDuration = Math.round(d);
      }
    } catch {
      // Ignore if unavailable
    }

    const effectiveByline = rawByline || queueByline || '';
    const mediaType = detectMediaContentType(effectiveByline);

    let barDuration = 0;
    const timeInfoEl = playerBar ? queryCached('pbTimeInfo', '.time-info', playerBar) : null;
    if (timeInfoEl?.textContent) {
      const parts = timeInfoEl.textContent.split('/');
      if (parts[1]) {
        barDuration = parseDurationText(parts[1].trim());
      }
    }

    const videoEl = queryActiveVideoElement();
    const videoDuration =
      videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? Math.round(videoEl.duration)
        : 0;

    let urlVideoId = '';
    try {
      urlVideoId = new URLSearchParams(window.location.search).get('v')?.trim() || '';
    } catch {}

    const msMeta = navigator.mediaSession?.metadata;
    const msArtworks = msMeta?.artwork;
    const msArtworkUrl = Array.isArray(msArtworks) && msArtworks.length > 0
      ? msArtworks[msArtworks.length - 1]?.src || ''
      : '';

    if (playbackMetaTracker) {
      const result = playbackMetaTracker.reconcile({
        isAd,
        mediaType,
        urlVideoId,
        playerBar: {
          title: rawTitle,
          byline: rawByline,
          links: bylineLinks,
          titleVideoId,
          thumbUrl: thumbImg?.src || '',
          duration: barDuration
        },
        queueItem: {
          title: queueTitle,
          byline: queueByline,
          links: queueLinks
        },
        moviePlayer: {
          videoId: playerVideoId,
          title: playerVideoTitle,
          author: playerVideoAuthor,
          duration: playerDuration
        },
        mediaSession: {
          title: msMeta?.title || '',
          artist: msMeta?.artist || '',
          album: msMeta?.album || '',
          artworkUrl: msArtworkUrl
        },
        videoElement: {
          duration: videoDuration
        }
      });
      if (!result.snapshot) {
        return {
          isAd: Boolean(result.isAd),
          generation: result.generation,
          trackId: '',
          title: '',
          artist: '',
          album: '',
          duration: 0,
          mediaType,
          artwork: ''
        };
      }
      return {
        isAd: false,
        ...result.snapshot
      };
    }

    // Fallback when standalone without playback-metadata helper
    if (isAd || /video will play after ad/i.test(effectiveByline)) {
      return { isAd: true, generation: 0, trackId: '', title: '', artist: '', album: '', duration: 0, mediaType, artwork: '' };
    }
    const bylineParts = effectiveByline.split('•').map((p) => p.trim()).filter(Boolean);
    const rawArtist = bylineParts[0] || effectiveByline || '';
    const rawAlbum =
      mediaType !== 'video' && bylineParts[1] && !/\bviews\b|\blikes\b/i.test(bylineParts[1])
        ? bylineParts[1]
        : '';
    const title = rawTitle || queueTitle || msMeta?.title || playerVideoTitle || '';
    const msMatches = Boolean(msMeta?.title && normalizeKeySegment(msMeta.title) === normalizeKeySegment(title));
    const artist = rawArtist || (msMatches ? msMeta?.artist : '') || playerVideoAuthor || '';
    const album = rawAlbum || (mediaType !== 'video' && msMatches ? msMeta?.album : '') || '';
    const rawThumb = thumbImg?.src || (msMatches ? msArtworkUrl : '');
    const duration = barDuration || videoDuration || playerDuration || 0;
    const trackId = extractCurrentTrackId(title) || playerVideoId;

    return {
      isAd: false,
      generation: 0,
      trackId,
      title,
      artist,
      album,
      duration,
      mediaType,
      artwork: upgradeArtworkResolution(rawThumb)
    };
  }

  function parseDurationText(text, allowZero = false) {
    if (!text || typeof text !== 'string') return allowZero ? null : 0;
    const segments = text.split(':').map((n) => parseInt(n.trim(), 10));
    if (segments.some((n) => Number.isNaN(n))) return allowZero ? null : 0;
    if (segments.length === 2) {
      return segments[0] * 60 + segments[1];
    }
    if (segments.length === 3) {
      return segments[0] * 3600 + segments[1] * 60 + segments[2];
    }
    return allowZero ? null : 0;
  }

  // ===========================================================================
  // 5. AMBIENT COVER ART BACKGROUND (z-index: -999, Blur 100px & Smooth Crossfade)
  // ===========================================================================

  function ensureAmbientWallpaperContainer() {
    if (isRetuneModernPresentation()) return null;
    let container = document.getElementById(WALLPAPER_ID);
    if (container) return container;

    container = document.createElement('div');
    container.id = WALLPAPER_ID;
    container.setAttribute('aria-hidden', 'true');

    const layer0 = document.createElement('div');
    layer0.className = 'ytm-ambient-layer is-active';
    layer0.dataset.layer = '0';

    const layer1 = document.createElement('div');
    layer1.className = 'ytm-ambient-layer';
    layer1.dataset.layer = '1';

    container.appendChild(layer0);
    container.appendChild(layer1);

    if (document.body.firstChild) {
      document.body.insertBefore(container, document.body.firstChild);
    } else {
      document.body.appendChild(container);
    }
    return container;
  }

  let preblurredWallpaperCache = { rawUrl: '', dataUrl: '', preblurred: false };

  function buildPreblurredAmbientDataUrl(imgEl) {
    try {
      const size = 128;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return null;
      ctx.fillStyle = '#05060b';
      ctx.fillRect(0, 0, size, size);
      ctx.filter = 'blur(16px) brightness(0.32) saturate(0.6)';
      // Draw slightly oversized so blur edge fade doesn't darken borders
      ctx.drawImage(imgEl, -16, -16, size + 32, size + 32);
      return canvas.toDataURL('image/jpeg', 0.82);
    } catch {
      return null;
    }
  }

  function applyPreblurredAmbientToLyricsBg() {
    const overlay = document.getElementById(LYRICS_OVERLAY_ID);
    const ambientNode = overlay?.querySelector('.ytm-lyrics-ambient-bg');
    if (!ambientNode || !preblurredWallpaperCache.dataUrl) return;
    const targetBg = `url("${preblurredWallpaperCache.dataUrl}")`;
    if (ambientNode.style.backgroundImage !== targetBg) {
      ambientNode.style.backgroundImage = targetBg;
    }
    if (preblurredWallpaperCache.preblurred) {
      ambientNode.setAttribute('data-preblurred', 'true');
    } else {
      ambientNode.removeAttribute('data-preblurred');
    }
  }

  function syncAmbientWallpaper(precomputedMeta = null) {
    if (!document.body || isRetuneModernPresentation()) return;
    const container = ensureAmbientWallpaperContainer();
    const meta = precomputedMeta || getNowPlayingMeta();
    const artUrl = meta.artwork;

    if (!artUrl || artUrl === lastWallpaperArtworkUrl) return;
    lastWallpaperArtworkUrl = artUrl;

    const preload = new Image();
    preload.crossOrigin = 'anonymous';
    preload.onload = () => {
      const layers = container.querySelectorAll('.ytm-ambient-layer');
      if (layers.length < 2) return;

      const preblurredUrl = buildPreblurredAmbientDataUrl(preload);
      const effectiveUrl = preblurredUrl || artUrl;
      const isPreblurred = Boolean(preblurredUrl);
      preblurredWallpaperCache = { rawUrl: artUrl, dataUrl: effectiveUrl, preblurred: isPreblurred };

      const nextIdx = activeWallpaperLayer === 0 ? 1 : 0;
      const nextLayer = layers[nextIdx];
      const currentLayer = layers[activeWallpaperLayer];

      if (isPreblurred) {
        nextLayer.setAttribute('data-preblurred', 'true');
      } else {
        nextLayer.removeAttribute('data-preblurred');
      }
      nextLayer.style.backgroundImage = `url("${effectiveUrl}")`;
      nextLayer.classList.add('is-active');
      currentLayer.classList.remove('is-active');
      activeWallpaperLayer = nextIdx;
      applyPreblurredAmbientToLyricsBg();
    };
    preload.src = artUrl;
  }

  // ===========================================================================
  // 6. OPT-IN, ULTRA-LIGHTWEIGHT WEB AUDIO API VISUALIZER
  // ===========================================================================

  function ensureVisualizerCanvases() {
    if (!isVisualizerActive || !document.body) return;

    let pCanvas = document.getElementById(PLAYER_VIS_CANVAS_ID);
    if (!pCanvas) {
      pCanvas = document.createElement('canvas');
      pCanvas.id = PLAYER_VIS_CANVAS_ID;
      pCanvas.setAttribute('aria-hidden', 'true');
      document.body.appendChild(pCanvas);
    }
    if (playerVisCanvas !== pCanvas) {
      playerVisCanvas = pCanvas;
      playerVisCtx = pCanvas.getContext('2d', {
        alpha: true,
        desynchronized: true
      });
      resizePlayerVisualizerCanvas();
    }

    const overlay = document.getElementById(LYRICS_OVERLAY_ID);
    if (overlay) {
      let lCanvas = document.getElementById(LYRICS_VIS_CANVAS_ID);
      if (!lCanvas) {
        lCanvas = document.createElement('canvas');
        lCanvas.id = LYRICS_VIS_CANVAS_ID;
        lCanvas.setAttribute('aria-hidden', 'true');
      }
      if (lCanvas.parentElement !== overlay) {
        overlay.appendChild(lCanvas);
      }
      if (lyricsVisCanvas !== lCanvas) {
        lyricsVisCanvas = lCanvas;
        lyricsVisCtx = lCanvas.getContext('2d', {
          alpha: true,
          desynchronized: true
        });
        resizeLyricsVisualizerCanvas();
      }
    }
  }

  function resizePlayerVisualizerCanvas() {
    if (!playerVisCanvas || !playerVisCtx) return;
    const rect = playerVisCanvas.getBoundingClientRect();
    // Use dpr = 1 to avoid 4x Retina pixel fillrate overhead
    const w = Math.max(300, Math.floor(rect.width || window.innerWidth * 0.92));
    const h = Math.max(48, Math.floor(rect.height || 58));

    if (w === playerVisWidth && h === playerVisHeight) return;
    playerVisWidth = w;
    playerVisHeight = h;

    playerVisCanvas.width = w;
    playerVisCanvas.height = h;

    playerVisGradient = playerVisCtx.createLinearGradient(0, h, 0, 2);
    playerVisGradient.addColorStop(0, 'rgba(138, 43, 226, 0.35)');
    playerVisGradient.addColorStop(0.55, 'rgba(255, 0, 127, 0.78)');
    playerVisGradient.addColorStop(1, 'rgba(0, 243, 255, 0.95)');
  }

  function resizeLyricsVisualizerCanvas() {
    if (!lyricsVisCanvas || !lyricsVisCtx) return;
    const rect = lyricsVisCanvas.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width || window.innerWidth * 0.92));
    const h = Math.max(54, Math.floor(rect.height || 72));

    if (w === lyricsVisWidth && h === lyricsVisHeight) return;
    lyricsVisWidth = w;
    lyricsVisHeight = h;

    lyricsVisCanvas.width = w;
    lyricsVisCanvas.height = h;

    lyricsVisGradient = lyricsVisCtx.createLinearGradient(0, h, 0, 2);
    lyricsVisGradient.addColorStop(0, 'rgba(138, 43, 226, 0.32)');
    lyricsVisGradient.addColorStop(0.55, 'rgba(255, 0, 127, 0.78)');
    lyricsVisGradient.addColorStop(1, 'rgba(0, 243, 255, 0.95)');
  }

  function stopVisualizerLoop() {
    if (visualizerRafId !== null) {
      cancelAnimationFrame(visualizerRafId);
      visualizerRafId = null;
    }
    lastFrameTimestamp = 0;

    if (playerVisCtx && playerVisWidth > 0) {
      playerVisCtx.clearRect(0, 0, playerVisWidth, playerVisHeight);
    }
    if (lyricsVisCtx && lyricsVisWidth > 0) {
      lyricsVisCtx.clearRect(0, 0, lyricsVisWidth, lyricsVisHeight);
    }
    if (window.__retuneAudioEngine) {
      window.__retuneAudioEngine.releaseVisualizerContextIfIdle();
    } else if (audioCtx && audioCtx.state === 'running' && !dspNodes) {
      audioCtx.suspend().catch(() => {});
    }
  }

  function updateVisualizerButtonState() {
    document.documentElement.setAttribute(
      'data-ytm-visualizer',
      isVisualizerActive ? 'enabled' : 'disabled'
    );
    const btn = document.getElementById(VIS_BTN_ID);
    if (btn) {
      btn.classList.toggle('is-vis-active', isVisualizerActive);
      btn.setAttribute('aria-pressed', isVisualizerActive ? 'true' : 'false');
      btn.setAttribute(
        'data-tooltip',
        isVisualizerActive ? 'Hide Audio Visualizer' : 'Show Audio Visualizer'
      );
    }
  }

  function toggleVisualizer() {
    isVisualizerActive = !isVisualizerActive;
    updateVisualizerButtonState();

    if (isVisualizerActive) {
      ensureVisualizerCanvases();
      resizePlayerVisualizerCanvas();
      resizeLyricsVisualizerCanvas();
      const video = trackedVideoElement || queryActiveVideoElement();
      if (video) {
        connectVideoToWebAudio(video);
      }
      startVisualizerLoop();
      showCyberToast('Audio Visualizer Enabled');
    } else {
      stopVisualizerLoop();
      showCyberToast('Audio Visualizer Disabled');
    }
  }

  function connectVideoToWebAudio(video) {
    // Only connect Web Audio & start the render loop if the user explicitly enabled the visualizer!
    if (!isVisualizerActive || !video) return;

    ensureVisualizerCanvases();
    startVisualizerLoop();

    if (video.paused || video.readyState < 2) return;

    if (window.__retuneAudioEngine) {
      try {
        const sharedAnalyser = window.__retuneAudioEngine.ensureAnalyserForMedia(video);
        if (sharedAnalyser) {
          analyserNode = sharedAnalyser;
          audioCtx = window.__retuneAudioEngine.getAudioContext();
          if (!frequencyData || frequencyData.length !== analyserNode.frequencyBinCount) {
            frequencyData = new Uint8Array(analyserNode.frequencyBinCount);
            smoothedBars = new Float32Array(48);
          }
          return;
        }
      } catch {
        // Fallback to reactive visualizer wave
      }
    }

    try {
      if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        audioCtx = new AudioContextClass({ latencyHint: 'playback' });
      }

      if (!analyserNode) {
        analyserNode = audioCtx.createAnalyser();
        analyserNode.fftSize = 128; // Lightweight 64-bin FFT
        analyserNode.smoothingTimeConstant = 0.78;
        analyserNode.minDecibels = -85;
        analyserNode.maxDecibels = -14;

        const binCount = analyserNode.frequencyBinCount;
        frequencyData = new Uint8Array(binCount);
        smoothedBars = new Float32Array(48); // 48 sleek bars instead of 96
      }

      if (!boundAudioElements.has(video)) {
        const captureFn = video.captureStream || video.mozCaptureStream;
        if (typeof captureFn === 'function') {
          const mediaStream = captureFn.call(video);
          if (mediaStream && mediaStream.getAudioTracks().length > 0) {
            const sourceNode = audioCtx.createMediaStreamSource(mediaStream);
            sourceNode.connect(analyserNode);
            boundAudioElements.set(video, sourceNode);
          }
        }
      }

      if (audioCtx.state === 'suspended' && !video.paused) {
        audioCtx.resume().catch(() => {});
      }
    } catch {
      // Fallback reactive visualizer wave continues smoothly if stream capture is restricted
    }
  }

  // ===========================================================================
  // 6B. REAL-TIME SPEED (UP TO 5X), PITCH & AUDIO / VIDEO FX ENGINE
  // ===========================================================================

  const FX_STORAGE_KEY = 'ytm_cyber_fx_state';
  const DEFAULT_FX_STATE = {
    speed: 1,
    extendedSpeedUnlocked: false,
    preservesPitch: true,
    reverb: 0,
    echo: 0,
    bass: 0,
    treble: 0,
    eq60: 0,
    eq250: 0,
    eq1k: 0,
    eq4k: 0,
    eq12k: 0,
    lowpass: 20000,
    orbit8d: false,
    balance: 0,
    limiterEnabled: true,
    bypass: false,
    vBrightness: 100,
    vContrast: 100,
    vSaturation: 100,
    vHue: 0,
    vBlur: 0,
    vMirror: false
  };

  let fxState = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(FX_STORAGE_KEY) || 'null');
      return saved && typeof saved === 'object'
        ? { ...DEFAULT_FX_STATE, ...saved }
        : { ...DEFAULT_FX_STATE };
    } catch {
      return { ...DEFAULT_FX_STATE };
    }
  })();

  let isFxPanelOpen = false;
  let isApplyingFxRate = false;
  const mediaElementSources = new WeakMap();
  let dspNodes = null;
  let orbit8dRafId = null;

  let ytmAudioEngineSubscribed = false;

  function toEngineAudioState(s = fxState) {
    return {
      speed: Number(s.speed) || 1,
      extendedSpeedUnlocked: Boolean(s.extendedSpeedUnlocked),
      preservesPitch: s.preservesPitch !== false,
      eq: {
        band60: Number(s.eq60) || 0,
        band250: Number(s.eq250) || 0,
        band1k: Number(s.eq1k) || 0,
        band4k: Number(s.eq4k) || 0,
        band12k: Number(s.eq12k) || 0
      },
      bass: Number(s.bass) || 0,
      treble: Number(s.treble) || 0,
      reverb: Number(s.reverb) || 0,
      echo: Number(s.echo) || 0,
      lowpass: Number(s.lowpass) || 20000,
      orbit8d: Boolean(s.orbit8d),
      balance: Number(s.balance) || 0,
      limiterEnabled: s.limiterEnabled !== false,
      bypass: Boolean(s.bypass)
    };
  }

  function mergeEngineStateIntoFx(engineState = {}) {
    const eq = engineState.eq || {};
    Object.assign(fxState, {
      speed: Number(engineState.speed ?? fxState.speed) || 1,
      extendedSpeedUnlocked: Boolean(engineState.extendedSpeedUnlocked),
      preservesPitch: engineState.preservesPitch !== false,
      reverb: Number(engineState.reverb ?? fxState.reverb) || 0,
      echo: Number(engineState.echo ?? fxState.echo) || 0,
      bass: Number(engineState.bass ?? fxState.bass) || 0,
      treble: Number(engineState.treble ?? fxState.treble) || 0,
      eq60: Number(eq.band60 ?? fxState.eq60) || 0,
      eq250: Number(eq.band250 ?? fxState.eq250) || 0,
      eq1k: Number(eq.band1k ?? fxState.eq1k) || 0,
      eq4k: Number(eq.band4k ?? fxState.eq4k) || 0,
      eq12k: Number(eq.band12k ?? fxState.eq12k) || 0,
      lowpass: Number(engineState.lowpass ?? fxState.lowpass) || 20000,
      orbit8d: Boolean(engineState.orbit8d),
      balance: Number(engineState.balance ?? fxState.balance) || 0,
      limiterEnabled: engineState.limiterEnabled !== false,
      bypass: Boolean(engineState.bypass)
    });
  }

  function ensureYtmAudioEngineSubscription() {
    if (ytmAudioEngineSubscribed || !window.__retuneAudioEngine || typeof window.__retuneAudioEngine.subscribe !== 'function') {
      return;
    }
    ytmAudioEngineSubscribed = true;
    window.__retuneAudioEngine.subscribe((engineState, meta = {}) => {
      if (meta.source === 'ytm-fx') return;
      mergeEngineStateIntoFx(engineState);
      try {
        localStorage.setItem(FX_STORAGE_KEY, JSON.stringify(fxState));
      } catch {
        // Ignore storage errors
      }
      updateFxButtonState();
      const fxPanel = document.getElementById(FX_PANEL_ID);
      if (fxPanel && typeof fxPanel._syncUiFromState === 'function') {
        fxPanel._syncUiFromState();
      }
    });
  }

  function saveFxState() {
    try {
      localStorage.setItem(FX_STORAGE_KEY, JSON.stringify(fxState));
    } catch {
      // Ignore storage errors
    }
    universalStorageSet({ [FX_STORAGE_KEY]: fxState }).catch(() => {});
  }

  async function hydrateFxStateFromDisk() {
    ensureYtmAudioEngineSubscription();
    try {
      const res = await universalStorageGet([FX_STORAGE_KEY]);
      const diskFx = res?.[FX_STORAGE_KEY];
      if (diskFx && typeof diskFx === 'object') {
        fxState = { ...DEFAULT_FX_STATE, ...diskFx };
        localStorage.setItem(FX_STORAGE_KEY, JSON.stringify(fxState));
        if (window.__retuneAudioEngine) {
          window.__retuneAudioEngine.hydrateInitial(toEngineAudioState(fxState), { source: 'ytm-disk' });
        }
        applyAllFx();
      }
    } catch {
      // Ignore
    }
  }

  function hasActiveAudioDsp() {
    if (fxState.bypass) return false;
    if (window.__retuneAudioEngine?.hasActiveDsp?.()) return true;
    return (
      fxState.reverb > 0 ||
      fxState.echo > 0 ||
      fxState.bass !== 0 ||
      fxState.treble !== 0 ||
      (fxState.eq60 || 0) !== 0 ||
      (fxState.eq250 || 0) !== 0 ||
      (fxState.eq1k || 0) !== 0 ||
      (fxState.eq4k || 0) !== 0 ||
      (fxState.eq12k || 0) !== 0 ||
      (fxState.balance || 0) !== 0 ||
      fxState.lowpass < 19900 ||
      Boolean(fxState.orbit8d)
    );
  }

  function hasAnyActiveFx() {
    return (
      Math.abs((Number(fxState.speed) || 1) - 1) > 0.01 ||
      !fxState.preservesPitch ||
      hasActiveAudioDsp() ||
      fxState.vBrightness !== 100 ||
      fxState.vContrast !== 100 ||
      fxState.vSaturation !== 100 ||
      fxState.vHue !== 0 ||
      fxState.vBlur > 0 ||
      Boolean(fxState.vMirror)
    );
  }

  function createReverbImpulseResponse(ctx, seconds = 2.2, decay = 2.6) {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const channelData = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        channelData[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    return impulse;
  }

  function stopOrbit8dLoop() {
    if (orbit8dRafId !== null) {
      cancelAnimationFrame(orbit8dRafId);
      orbit8dRafId = null;
    }
    if (dspNodes?.panner) {
      dspNodes.panner.pan.value = 0;
    }
  }

  function startOrbit8dLoop() {
    if (orbit8dRafId !== null || !fxState.orbit8d) return;
    const step = (now) => {
      if (!fxState.orbit8d || !dspNodes?.panner) {
        stopOrbit8dLoop();
        return;
      }
      dspNodes.panner.pan.value = Math.sin(now * 0.0012) * 0.85;
      orbit8dRafId = requestAnimationFrame(step);
    };
    orbit8dRafId = requestAnimationFrame(step);
  }

  function ensureAudioDspChain(video) {
    if (!video) return null;
    if (window.__retuneAudioEngine) {
      ensureYtmAudioEngineSubscription();
      window.__retuneAudioEngine.bindMediaElement(video);
      return window.__retuneAudioEngine;
    }
    try {
      if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return null;
        audioCtx = new AudioContextClass({ latencyHint: 'playback' });
      }

      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      if (!dspNodes) {
        const bassFilter = audioCtx.createBiquadFilter();
        bassFilter.type = 'lowshelf';
        bassFilter.frequency.value = 110;

        const eq250Filter = audioCtx.createBiquadFilter();
        eq250Filter.type = 'peaking';
        eq250Filter.frequency.value = 250;
        eq250Filter.Q.value = 1.0;

        const eq1kFilter = audioCtx.createBiquadFilter();
        eq1kFilter.type = 'peaking';
        eq1kFilter.frequency.value = 1000;
        eq1kFilter.Q.value = 1.0;

        const eq4kFilter = audioCtx.createBiquadFilter();
        eq4kFilter.type = 'peaking';
        eq4kFilter.frequency.value = 4000;
        eq4kFilter.Q.value = 1.0;

        const trebleFilter = audioCtx.createBiquadFilter();
        trebleFilter.type = 'highshelf';
        trebleFilter.frequency.value = 4500;

        const lowpassFilter = audioCtx.createBiquadFilter();
        lowpassFilter.type = 'lowpass';
        lowpassFilter.frequency.value = 20000;
        lowpassFilter.Q.value = 0.7;

        const panner = audioCtx.createStereoPanner();
        const dryGain = audioCtx.createGain();
        const masterGain = audioCtx.createGain();
        masterGain.gain.value = 1;

        const limiterNode = audioCtx.createDynamicsCompressor();
        limiterNode.threshold.value = -1.5;
        limiterNode.knee.value = 6;
        limiterNode.ratio.value = 12;
        limiterNode.attack.value = 0.003;
        limiterNode.release.value = 0.12;

        const convolver = audioCtx.createConvolver();
        convolver.buffer = createReverbImpulseResponse(audioCtx, 2.2, 2.6);
        const reverbWetGain = audioCtx.createGain();

        const delayNode = audioCtx.createDelay(1.0);
        delayNode.delayTime.value = 0.28;
        const echoFeedback = audioCtx.createGain();
        echoFeedback.gain.value = 0.36;
        const echoWetGain = audioCtx.createGain();

        bassFilter.connect(eq250Filter);
        eq250Filter.connect(eq1kFilter);
        eq1kFilter.connect(eq4kFilter);
        eq4kFilter.connect(trebleFilter);
        trebleFilter.connect(lowpassFilter);
        lowpassFilter.connect(panner);

        panner.connect(dryGain);
        dryGain.connect(masterGain);

        panner.connect(convolver);
        convolver.connect(reverbWetGain);
        reverbWetGain.connect(masterGain);

        panner.connect(delayNode);
        delayNode.connect(echoFeedback);
        echoFeedback.connect(delayNode);
        delayNode.connect(echoWetGain);
        echoWetGain.connect(masterGain);

        masterGain.connect(limiterNode);
        limiterNode.connect(audioCtx.destination);
        if (analyserNode) {
          limiterNode.connect(analyserNode);
        }

        dspNodes = {
          bassFilter,
          eq250Filter,
          eq1kFilter,
          eq4kFilter,
          trebleFilter,
          lowpassFilter,
          panner,
          dryGain,
          reverbWetGain,
          delayNode,
          echoWetGain,
          masterGain,
          limiterNode
        };
      }

      if (!mediaElementSources.has(video)) {
        const sourceNode = audioCtx.createMediaElementSource(video);
        sourceNode.connect(dspNodes.bassFilter);
        mediaElementSources.set(video, sourceNode);
      }

      return dspNodes;
    } catch {
      return null;
    }
  }

  function applyAudioFxToGraph() {
    if (window.__retuneAudioEngine) {
      ensureYtmAudioEngineSubscription();
      const video = trackedVideoElement || queryActiveVideoElement();
      window.__retuneAudioEngine.applyState(toEngineAudioState(fxState), {
        source: 'ytm-fx',
        media: video || undefined
      });
      return;
    }

    if (hasActiveAudioDsp()) {
      const video = trackedVideoElement || queryActiveVideoElement();
      if (video) ensureAudioDspChain(video);
    }

    if (!dspNodes) return;

    const bypassed = Boolean(fxState.bypass);
    const reverbRatio = bypassed ? 0 : Math.max(0, Math.min(1, (Number(fxState.reverb) || 0) / 100));
    const echoRatio = bypassed ? 0 : Math.max(0, Math.min(1, (Number(fxState.echo) || 0) / 100));

    dspNodes.bassFilter.gain.value = bypassed ? 0 : (Number(fxState.bass) || 0) + (Number(fxState.eq60) || 0);
    if (dspNodes.eq250Filter) dspNodes.eq250Filter.gain.value = bypassed ? 0 : Number(fxState.eq250) || 0;
    if (dspNodes.eq1kFilter) dspNodes.eq1kFilter.gain.value = bypassed ? 0 : Number(fxState.eq1k) || 0;
    if (dspNodes.eq4kFilter) dspNodes.eq4kFilter.gain.value = bypassed ? 0 : Number(fxState.eq4k) || 0;
    dspNodes.trebleFilter.gain.value = bypassed ? 0 : (Number(fxState.treble) || 0) + (Number(fxState.eq12k) || 0);
    dspNodes.lowpassFilter.frequency.value = bypassed ? 20000 : Math.max(400, Math.min(20000, Number(fxState.lowpass) || 20000));
    dspNodes.dryGain.gain.value = Math.max(0.45, 1 - reverbRatio * 0.35);
    dspNodes.reverbWetGain.gain.value = reverbRatio * 0.95;
    dspNodes.echoWetGain.gain.value = echoRatio * 0.7;
    if (dspNodes.limiterNode) {
      dspNodes.limiterNode.ratio.value = fxState.limiterEnabled === false ? 1 : 12;
    }

    if (!bypassed && fxState.orbit8d) {
      startOrbit8dLoop();
    } else {
      stopOrbit8dLoop();
      if (dspNodes.panner) {
        dspNodes.panner.pan.value = bypassed ? 0 : Math.max(-1, Math.min(1, Number(fxState.balance) || 0));
      }
    }
  }

  function applyPlaybackSpeedAndPitch(video = null) {
    const targetVideo = video || trackedVideoElement || queryActiveVideoElement();
    if (!targetVideo) return;

    if (window.__retuneAudioEngine) {
      ensureYtmAudioEngineSubscription();
      window.__retuneAudioEngine.bindMediaElement(targetVideo);
      return;
    }

    const maxSpeed = fxState.extendedSpeedUnlocked ? 16 : 5;
    const speed = fxState.bypass ? 1 : Math.max(0.25, Math.min(maxSpeed, Number(fxState.speed) || 1));
    const preserve = fxState.bypass ? true : Boolean(fxState.preservesPitch);

    isApplyingFxRate = true;
    try {
      if ('preservesPitch' in targetVideo) targetVideo.preservesPitch = preserve;
      if ('mozPreservesPitch' in targetVideo) targetVideo.mozPreservesPitch = preserve;
      if ('webkitPreservesPitch' in targetVideo) targetVideo.webkitPreservesPitch = preserve;
      if (Math.abs(targetVideo.playbackRate - speed) > 0.005) {
        targetVideo.playbackRate = speed;
      }
    } finally {
      setTimeout(() => {
        isApplyingFxRate = false;
      }, 0);
    }
  }

  function applyVideoFx() {
    const root = document.documentElement;
    const filters = [];
    if (fxState.vBrightness !== 100) filters.push(`brightness(${fxState.vBrightness}%)`);
    if (fxState.vContrast !== 100) filters.push(`contrast(${fxState.vContrast}%)`);
    if (fxState.vSaturation !== 100) filters.push(`saturate(${fxState.vSaturation}%)`);
    if (fxState.vHue !== 0) filters.push(`hue-rotate(${fxState.vHue}deg)`);
    if (fxState.vBlur > 0) filters.push(`blur(${fxState.vBlur}px)`);

    root.style.setProperty('--ytm-vfx-filter', filters.length > 0 ? filters.join(' ') : 'none');
    root.style.setProperty('--ytm-vfx-transform', fxState.vMirror ? 'scaleX(-1)' : 'none');
  }

  function updateFxButtonState() {
    const btn = document.getElementById(FX_BTN_ID);
    const active = hasAnyActiveFx() || isFxPanelOpen;
    if (btn) {
      btn.classList.toggle('is-fx-active', active);
      btn.setAttribute('aria-pressed', isFxPanelOpen ? 'true' : 'false');
    }
  }

  function applyAllFx() {
    applyPlaybackSpeedAndPitch();
    applyAudioFxToGraph();
    applyVideoFx();
    updateFxButtonState();
    saveFxState();
  }

  window.__retuneAudioBridge = {
    getState() {
      return window.__retuneAudioEngine ? window.__retuneAudioEngine.getState() : { ...fxState };
    },
    applyState(cfg = {}) {
      if (window.__retuneAudioEngine) {
        ensureYtmAudioEngineSubscription();
        const res = window.__retuneAudioEngine.applyState(cfg, { source: 'retune-shell' });
        mergeEngineStateIntoFx(res?.state || cfg);
        saveFxState();
        updateFxButtonState();
        document.getElementById(FX_PANEL_ID)?._syncUiFromState?.();
        return res;
      }
      mergeEngineStateIntoFx(cfg);
      applyAllFx();
      return { ok: true, attached: true, drmBlocked: false };
    },
    reset() {
      fxState = { ...DEFAULT_FX_STATE };
      if (window.__retuneAudioEngine) {
        window.__retuneAudioEngine.reset({ source: 'ytm-fx' });
      }
      applyAllFx();
      document.getElementById(FX_PANEL_ID)?._syncUiFromState?.();
      return { ok: true };
    }
  };

  function drawBarsOnSurface(ctx, width, height, gradient, barCount) {
    if (!ctx || width <= 0 || height <= 0) return;
    ctx.clearRect(0, 0, width, height);

    if (currentVisualizerStyle === 'oscilloscope') {
      const len = timeDomainData ? timeDomainData.length : barCount;
      ctx.save();
      ctx.strokeStyle = gradient || '#00e5ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < len; i++) {
        const sample = timeDomainData ? (timeDomainData[i] - 128) / 128 : (smoothedBars[i % barCount] - 0.35) * 0.8;
        const x = (i / Math.max(1, len - 1)) * width;
        const y = height * 0.5 + sample * (height * 0.42);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (currentVisualizerStyle === 'radial-halo') {
      const cx = width * 0.5;
      const cy = height * 0.52;
      const baseR = Math.min(width, height) * 0.24;
      const maxSpan = Math.min(width, height) * 0.22;
      ctx.save();
      ctx.strokeStyle = gradient || '#00e5ff';
      ctx.lineWidth = 2;
      for (let i = 0; i < barCount; i++) {
        const ang = (i / barCount) * Math.PI * 2 - Math.PI * 0.5;
        const amp = smoothedBars[i] || 0;
        const r1 = baseR;
        const r2 = baseR + amp * maxSpan + 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        ctx.lineTo(cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (currentVisualizerStyle === 'spectrum-wave') {
      const pad = 12;
      const usableW = Math.max(20, width - pad * 2);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pad, height);
      for (let i = 0; i < barCount; i++) {
        const x = pad + (i / Math.max(1, barCount - 1)) * usableW;
        const y = height - Math.max(2, (smoothedBars[i] || 0) * (height - 6));
        if (i === 0) ctx.lineTo(x, y);
        else {
          const prevX = pad + ((i - 1) / Math.max(1, barCount - 1)) * usableW;
          const prevY = height - Math.max(2, (smoothedBars[i - 1] || 0) * (height - 6));
          const midX = (prevX + x) * 0.5;
          ctx.quadraticCurveTo(prevX, prevY, midX, (prevY + y) * 0.5);
        }
      }
      ctx.lineTo(pad + usableW, height);
      ctx.closePath();
      ctx.fillStyle = gradient || 'rgba(0, 229, 255, 0.35)';
      ctx.globalAlpha = 0.72;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
      return;
    }

    const horizontalPad = 14;
    const usableWidth = width - horizontalPad * 2;
    if (usableWidth <= 0) return;

    const step = usableWidth / barCount;
    const barWidth = Math.max(3, Math.floor(step * 0.68));
    const maxBarHeight = height - 4;

    // Pass 1: Batch all bar bodies with a single fillStyle assignment
    ctx.fillStyle = gradient || '#00f3ff';
    for (let i = 0; i < barCount; i++) {
      const normalized = smoothedBars[i];
      if (normalized < 0.01) continue;

      const barHeight = Math.max(2, (normalized * maxBarHeight) | 0);
      const x = (horizontalPad + i * step) | 0;
      const y = height - barHeight;
      ctx.fillRect(x, y, barWidth, barHeight);
    }

    // Pass 2: Batch all cyan peak caps with a single fillStyle assignment
    ctx.fillStyle = '#00f3ff';
    for (let i = 0; i < barCount; i++) {
      const normalized = smoothedBars[i];
      if (normalized < 0.01) continue;

      const barHeight = Math.max(2, (normalized * maxBarHeight) | 0);
      const x = (horizontalPad + i * step) | 0;
      const y = Math.max(0, height - barHeight - 2);
      ctx.fillRect(x, y, barWidth, 2);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (visualizerRafId !== null) {
        cancelAnimationFrame(visualizerRafId);
        visualizerRafId = null;
      }
    } else if (isVisualizerActive) {
      startVisualizerLoop();
    }
  });

  window.__retuneMediaUi = {
    setVisualizerStyle(style) {
      if (['bars', 'spectrum-wave', 'radial-halo', 'oscilloscope'].includes(style)) {
        currentVisualizerStyle = style;
      }
      return currentVisualizerStyle;
    },
    getVisualizerStyle() {
      return currentVisualizerStyle;
    }
  };

  function startVisualizerLoop() {
    if (!isVisualizerActive || visualizerRafId !== null || document.hidden) return;

    const renderFrame = (timestamp) => {
      if (!isVisualizerActive || !currentSettings.cyberThemeEnabled || document.hidden) {
        stopVisualizerLoop();
        return;
      }

      // Throttle to ~60 FPS (~16ms interval) so high-refresh-rate monitors never waste GPU cycles
      const elapsedMs = timestamp - lastFrameTimestamp;
      if (lastFrameTimestamp && elapsedMs < 15.5) {
        visualizerRafId = requestAnimationFrame(renderFrame);
        return;
      }

      const dt = lastFrameTimestamp ? Math.min(elapsedMs / 1000, 0.05) : 1 / 60;
      lastFrameTimestamp = timestamp;

      const video = trackedVideoElement;
      const isPlaying = Boolean(video && !video.paused && !video.ended);

      if (analyserNode && frequencyData && isPlaying) {
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        analyserNode.getByteFrequencyData(frequencyData);
        if (currentVisualizerStyle === 'oscilloscope') {
          if (!timeDomainData || timeDomainData.length !== analyserNode.frequencyBinCount) {
            timeDomainData = new Uint8Array(analyserNode.frequencyBinCount);
          }
          analyserNode.getByteTimeDomainData(timeDomainData);
        }
      }

      if (!smoothedBars) {
        smoothedBars = new Float32Array(48);
      }

      const barCount = smoothedBars.length;
      const riseRate = 1 - Math.exp(-dt * 26);
      const fallRate = 1 - Math.exp(-dt * 11);

      let hasVisibleEnergy = false;
      for (let i = 0; i < barCount; i++) {
        let target = 0;
        if (isPlaying && frequencyData) {
          const binIndex = Math.min(
            frequencyData.length - 1,
            Math.floor(Math.pow(i / barCount, 1.3) * (frequencyData.length * 0.78))
          );
          target = frequencyData[binIndex] / 255;

          if (target === 0 && video && !video.muted) {
            const wave =
              Math.sin(timestamp * 0.006 + i * 0.35) * 0.5 +
              Math.cos(timestamp * 0.011 - i * 0.22) * 0.5;
            target = Math.max(0.05, (wave + 1) * 0.2);
          }
        }

        const current = smoothedBars[i];
        const alpha = target > current ? riseRate : fallRate;
        const next = current + (target - current) * alpha;
        smoothedBars[i] = next < 0.005 ? 0 : next;

        if (smoothedBars[i] > 0.01) {
          hasVisibleEnergy = true;
        }
      }

      // If paused and bars have decayed to 0, clear canvas and stop the RAF loop until playback resumes
      if (!hasVisibleEnergy && !isPlaying) {
        stopVisualizerLoop();
        return;
      }

      if (isLyricsOverlayOpen) {
        if (lyricsVisCanvas && lyricsVisCtx) {
          if (lyricsVisWidth === 0) resizeLyricsVisualizerCanvas();
          drawBarsOnSurface(
            lyricsVisCtx,
            lyricsVisWidth,
            lyricsVisHeight,
            lyricsVisGradient,
            barCount
          );
        }
      } else if (playerVisCanvas && playerVisCtx) {
        if (playerVisWidth === 0) resizePlayerVisualizerCanvas();
        drawBarsOnSurface(
          playerVisCtx,
          playerVisWidth,
          playerVisHeight,
          playerVisGradient,
          barCount
        );
      }

      visualizerRafId = requestAnimationFrame(renderFrame);
    };

    visualizerRafId = requestAnimationFrame(renderFrame);
  }

  window.addEventListener(
    'resize',
    () => {
      if (!isVisualizerActive) return;
      resizePlayerVisualizerCanvas();
      resizeLyricsVisualizerCanvas();
    },
    { passive: true }
  );

  // ===========================================================================
  // 7. THE LRCLIB DICTATORSHIP, TRACK-ID / COMPOSITE CACHING & LRC PARSER
  // ===========================================================================

  function normalizeKeySegment(str) {
    return (str || '')
      .toLowerCase()
      .replace(/\s*\((?:official|lyric|audio|video|visualizer|remaster|feat|ft)[^)]*\)/gi, '')
      .replace(/\s*\[(?:official|lyric|audio|video|visualizer|remaster|feat|ft)[^\]]*\]/gi, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '');
  }

  function cleanTrackTitleForLrclib(rawTitle) {
    if (!rawTitle) return '';
    return String(rawTitle)
      .replace(/\s*\((?:feat\.?|ft\.?|with|prod\.?|official|lyric|audio|video|visualizer|remaster|explicit|clean)[^)]*\)/gi, '')
      .replace(/\s*\[(?:feat\.?|ft\.?|with|prod\.?|official|lyric|audio|video|visualizer|remaster|explicit|clean)[^\]]*\]/gi, '')
      .replace(/\s+-\s+(?:official\s+video|official\s+audio|lyric\s+video|visualizer|remastered.*)$/i, '')
      .trim();
  }

  function buildTrackSignature(meta) {
    if (!meta || !meta.title) return '';
    const normTitle = normalizeKeySegment(meta.title) || meta.title.trim().toLowerCase();
    const normArtist = normalizeKeySegment(meta.artist) || (meta.artist || '').trim().toLowerCase();
    const normAlbum = normalizeKeySegment(meta.album) || (meta.album || '').trim().toLowerCase();
    const mediaType = meta.mediaType === 'video' ? 'video' : 'song';
    const trackId = String(meta.trackId || '').trim();
    return `${trackId}::${mediaType}::${normTitle}::${normArtist}::${normAlbum}`;
  }

  function buildCompositeCacheKey(title, artist) {
    const normTitle = normalizeKeySegment(title) || (title || '').trim().toLowerCase();
    const normArtist = normalizeKeySegment(artist) || (artist || '').trim().toLowerCase();
    if (!normTitle) return '';
    return `${LRCLIB_CACHE_PREFIX}${normTitle}-${normArtist}`;
  }

  function buildTrackIdCacheKey(trackId) {
    if (!trackId) return '';
    return `${LRCLIB_TRACK_PREFIX}${trackId}`;
  }

  async function readLrclibCache(trackId, title, artist) {
    try {
      const normTitle = normalizeKeySegment(title) || (title || '').trim().toLowerCase();
      const normArtist = normalizeKeySegment(artist) || (artist || '').trim().toLowerCase();
      if (!normTitle) return null;

      const keysToCheck = [];
      const compositeKey = buildCompositeCacheKey(title, artist);
      const trackKey = buildTrackIdCacheKey(trackId);
      if (compositeKey) keysToCheck.push(compositeKey);
      if (trackKey) keysToCheck.push(trackKey);

      if (keysToCheck.length === 0) return null;
      const stored = await universalStorageGet(keysToCheck);

      // Always prefer composite (title + artist) key so a stale URL ?v= trackId
      // from the previous track in a queue can NEVER poison the next track's lyrics.
      if (
        compositeKey &&
        stored?.[compositeKey] &&
        (stored[compositeKey].syncedLyrics || stored[compositeKey].plainLyrics)
      ) {
        return stored[compositeKey];
      }

      if (
        trackKey &&
        stored?.[trackKey] &&
        (stored[trackKey].syncedLyrics || stored[trackKey].plainLyrics)
      ) {
        const cachedRecord = stored[trackKey];
        const cachedNormTitle =
          cachedRecord.normTitle ||
          normalizeKeySegment(cachedRecord.sourceTitle || cachedRecord.trackName || '');
        const cachedNormArtist =
          cachedRecord.normArtist ||
          normalizeKeySegment(cachedRecord.sourceArtist || cachedRecord.artistName || '');
        if (cachedNormTitle === normTitle && (!normArtist || !cachedNormArtist || cachedNormArtist === normArtist)) {
          return cachedRecord;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  async function writeLrclibCache(trackId, title, artist, payload) {
    try {
      const normTitle = normalizeKeySegment(title) || (title || '').trim().toLowerCase();
      const normArtist = normalizeKeySegment(artist) || (artist || '').trim().toLowerCase();
      const record = {
        syncedLyrics: payload.syncedLyrics || null,
        plainLyrics: payload.plainLyrics || null,
        trackName: payload.trackName || title,
        artistName: payload.artistName || artist,
        albumName: payload.albumName || '',
        sourceTitle: title || '',
        sourceArtist: artist || '',
        normTitle,
        normArtist,
        cachedAt: Date.now()
      };
      const toStore = {};
      const trackKey = buildTrackIdCacheKey(trackId);
      const compositeKey = buildCompositeCacheKey(title, artist);
      if (trackKey) toStore[trackKey] = record;
      if (compositeKey) toStore[compositeKey] = record;

      if (Object.keys(toStore).length > 0) {
        await universalStorageSet(toStore);
      }
    } catch {
      // Fail gracefully
    }
  }

  function parseLrcTimestampToken(mm, ss, fracRaw) {
    const minutes = parseInt(mm, 10);
    const seconds = parseInt(ss, 10);
    let fraction = 0;
    if (fracRaw) {
      const fracStr = String(fracRaw).padEnd(3, '0').slice(0, 3);
      fraction = parseInt(fracStr, 10) / 1000;
    }
    return minutes * 60 + seconds + fraction;
  }

  function hasWordSyncTags(lrcText) {
    return typeof lrcText === 'string' && /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(lrcText);
  }

  function hasWordSyncedLyrics(lines = parsedLrcLines) {
    return Array.isArray(lines) && lines.some((l) => Array.isArray(l.words) && l.words.length > 0);
  }

  function parseEnhancedWords(rawBody) {
    const wordTagRegex = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;
    if (!wordTagRegex.test(rawBody)) return null;
    wordTagRegex.lastIndex = 0;

    const words = [];
    let match;
    let lastTime = null;
    let lastIndex = 0;

    while ((match = wordTagRegex.exec(rawBody)) !== null) {
      if (lastTime !== null) {
        const chunk = rawBody.slice(lastIndex, match.index).trim();
        if (chunk) {
          chunk.split(/\s+/).forEach((w) => {
            if (w) words.push({ time: lastTime, text: w });
          });
        }
      }
      lastTime = parseLrcTimestampToken(match[1], match[2], match[3]);
      lastIndex = wordTagRegex.lastIndex;
    }

    if (lastTime !== null) {
      const tail = rawBody.slice(lastIndex).trim();
      if (tail) {
        tail.split(/\s+/).forEach((w) => {
          if (w) words.push({ time: lastTime, text: w });
        });
      }
    }

    return words.length > 0 ? words : null;
  }

  function parseLrcString(lrcText) {
    if (!lrcText || typeof lrcText !== 'string') return [];

    const lines = lrcText.split(/\r?\n/);
    const entries = [];
    const timeRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

    for (const rawLine of lines) {
      timeRegex.lastIndex = 0;
      const timestamps = [];
      let match;

      while ((match = timeRegex.exec(rawLine)) !== null) {
        timestamps.push(parseLrcTimestampToken(match[1], match[2], match[3]));
      }

      if (timestamps.length === 0) continue;

      const bodyWithoutLineTags = rawLine.replace(/\[[^\]]*\]/g, '').trim();
      const parsedWords = parseEnhancedWords(bodyWithoutLineTags);
      const cleanText = bodyWithoutLineTags
        .replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const displayLine = cleanText.length > 0 ? cleanText : '♪';

      for (const t of timestamps) {
        entries.push({
          time: t,
          text: displayLine,
          words: parsedWords ? parsedWords.map((w) => ({ ...w })) : null
        });
      }
    }

    entries.sort((a, b) => a.time - b.time);
    return entries;
  }

  // --- SYLLABLE Acoustic Word-by-Word Alignment Controller ---
  const SYLLABLE_PREF_KEY = 'retune_neural_lyrics_enabled';
  const SYLLABLE_STYLE_KEY = 'retune_living_lyrics_style';
  let currentLyricsSourceMeta = {
    sourceLabel: 'LRCLIB',
    sourceKind: 'lrclib',
    syncType: 'none',
    provenance: 'none',
    lrclibId: null,
    externalWordSync: false,
    pinned: false,
    canRestoreOriginal: false,
    canRestorePrevious: false
  };
  let syllableState = {
    enabled: (() => {
      try { return localStorage.getItem(SYLLABLE_PREF_KEY) !== '0'; } catch { return true; }
    })(),
    modelInstalled: false,
    externalWordSync: false,
    provenance: '',
    status: 'idle', // idle | external-word-sync | checking-cache | buffering | ad-playing | silence | waiting-vocals | aligning | active | low-confidence | model-missing | error
    detail: '',
    progressPct: 0,
    coveragePct: 0,
    meanConfidence: 0,
    cacheHit: false,
    backend: '',
    vocalSource: '',
    error: '',
    attempts: 0,
    livingStyle: (() => {
      try { return localStorage.getItem(SYLLABLE_STYLE_KEY) || 'liquid-fill'; } catch { return 'liquid-fill'; }
    })()
  };
  let syllablePollTimer = null;
  let activeResonanceBudget = 'balanced';
  function getSyllablePollMs() {
    if (activeResonanceBudget === 'gaming') return 2200;
    if (activeResonanceBudget === 'full') return 550;
    return 700;
  }
  let syllableInFlight = false;
  let syllableExistingAligned = [];
  let syllableTrackSig = '';
  let syllableLastAlignedWindowEndMs = -1;
  let syllableLearner = null;
  const syllableLineAttempts = new Map(); // `${lineIdx}:${sourceKind}` -> attempts (capped at 2 per source)

  function ensureSyllableLearner() {
    if (!syllableLearner && window.__retuneSyllablePredictor?.RecordingCadenceLearner) {
      syllableLearner = new window.__retuneSyllablePredictor.RecordingCadenceLearner();
    }
    return syllableLearner;
  }

  function applyPredictiveWordTimings(reason = 'predicted') {
    const pred = window.__retuneSyllablePredictor;
    if (!pred || lyricsMode !== 'synced' || parsedLrcLines.length === 0) return false;
    const learner = ensureSyllableLearner();
    const baseLines = parsedLrcLines.map((l, i) => {
      const next = parsedLrcLines[i + 1];
      const sMs = Math.round((Number(l.time) || 0) * 1000);
      const eMs = next ? Math.max(sMs + 400, Math.round((Number(next.time) || 0) * 1000)) : sMs + 4000;
      const existing = syllableExistingAligned[i];
      if (existing && (existing.verifiedByHuman || existing.timingState === 'manual' || existing.timingState === 'verified' || existing.timingState === 'cached')) {
        return existing;
      }
      return { id: `line-${i + 1}`, startMs: sMs, endMs: eMs, text: l.text || '' };
    });
    const predicted = pred.predictTrackWordTimings(baseLines, learner);
    syllableExistingAligned = predicted;
    const changed = mergeAlignedLinesIntoParsed(predicted);
    if (changed) {
      if (syllableState.coveragePct <= 0 && reason === 'predicted') {
        syllableState.status = 'predicted';
        syllableState.detail = 'Predictive cadence · Refining live';
      }
      renderAllLyricsViews();
      syncActiveLyricLineToVideoTime(false);
    }
    return changed;
  }

  function stopSyllableLoop() {
    if (syllablePollTimer) {
      clearInterval(syllablePollTimer);
      syllablePollTimer = null;
    }
    try { window.__retuneAudioEngine?.setSyllableCaptureEnabled?.(false); } catch {}
  }

  function buildSyllableKeyParams(meta = currentTrackMeta) {
    const recId = meta?.trackId || `${meta?.title || ''}-${meta?.artist || ''}`.trim() || 'unknown';
    const liveDurMs = Math.round((getLivePlaybackState()?.duration || 0) * 1000);
    return {
      recordingId: recId,
      recordingVersion: 'album',
      lines: parsedLrcLines.map((l, i) => ({
        id: `line-${i + 1}`,
        startMs: Math.round((Number(l.time) || 0) * 1000),
        text: l.text || ''
      })),
      expectedDurationMs: liveDurMs > 0 ? liveDurMs : 0,
      modelId: 'wav2vec2-base-960h',
      vocalSource: 'original-mix'
    };
  }

  function mergeAlignedLinesIntoParsed(alignedLines) {
    if (!Array.isArray(alignedLines) || alignedLines.length === 0) return false;
    let changed = false;
    for (let i = 0; i < Math.min(parsedLrcLines.length, alignedLines.length); i += 1) {
      const al = alignedLines[i];
      if (!al || al.fallbackToLine || !Array.isArray(al.words) || al.words.length === 0) continue;
      parsedLrcLines[i].words = al.words.map((w, wi) => ({
        wordId: w.wordId || `${al.id || `line-${i + 1}`}:w${wi}`,
        text: w.text,
        time: (Number(w.startMs) || 0) / 1000,
        endTime: (Number(w.endMs) || Number(w.startMs) + 120) / 1000,
        confidence: Number(w.confidence) || 0,
        predicted: Boolean(w.predicted),
        verified: Boolean(w.verified),
        timingState: String(w.timingState || al.timingState || (al.predicted ? 'predicted' : 'verified')),
        syllables: Array.isArray(w.syllables) ? w.syllables : []
      }));
      parsedLrcLines[i].confidence = Number(al.confidence) || 0;
      parsedLrcLines[i].fallbackToLine = false;
      parsedLrcLines[i].predicted = Boolean(al.predicted);
      parsedLrcLines[i].verified = Boolean(al.verified || (!al.predicted && !al.fallbackToLine));
      parsedLrcLines[i].timingState = String(al.timingState || (al.predicted ? 'predicted' : 'verified'));
      parsedLrcLines[i].provenance = al.provenance || (al.predicted ? 'predictive-cadence' : 'verified-neural-ctc');
      changed = true;
    }
    return changed;
  }

  function parseLyricsfileYamlClient(yamlText) {
    const src = String(yamlText || '');
    if (!src.trim() || src.length > 2 * 1024 * 1024) return null;
    const unq = (v) => {
      const s = String(v ?? '').trim();
      if (s === '' || s === 'null' || s === '~') return '';
      if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1).replace(/''/g, "'");
      if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      return /^-?\d+(?:\.\d+)?$/.test(s) ? Number(s) : s;
    };
    const rawLines = [];
    let section = '';
    let curLine = null;
    let curWord = null;
    let inWords = false;
    let lineIndent = -1;
    let wordIndent = -1;
    let offsetMs = 0;
    const flushWord = () => { if (curWord && curLine) curLine.words.push(curWord); curWord = null; };
    const flushLine = () => { flushWord(); if (curLine) rawLines.push(curLine); curLine = null; inWords = false; wordIndent = -1; };
    for (const raw of src.split(/\r?\n/)) {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') continue;
      const indent = raw.match(/^(\s*)/)[1].length;
      if (indent === 0) {
        const top = trimmed.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
        if (top) {
          flushLine();
          section = top[1] === 'lines' ? 'lines' : top[1] === 'metadata' ? 'metadata' : '';
          continue;
        }
      }
      if (section === 'metadata') {
        const kv = trimmed.match(/^offset_ms:\s*(.*)$/);
        if (kv) offsetMs = Number(unq(kv[1])) || 0;
        continue;
      }
      if (section === 'lines') {
        const li = trimmed.match(/^-\s+([a-zA-Z0-9_-]+):\s*(.*)$/);
        if (li && (lineIndent < 0 || indent <= lineIndent)) {
          flushLine();
          lineIndent = indent;
          curLine = { text: '', startMs: 0, endMs: null, words: [] };
          const v = unq(li[2]);
          if (li[1] === 'text') curLine.text = String(v);
          else if (li[1] === 'start_ms') curLine.startMs = Number(v) || 0;
          else if (li[1] === 'end_ms' && v !== '') curLine.endMs = Number(v) || 0;
          continue;
        }
        if (curLine && inWords && li && indent > lineIndent) {
          flushWord();
          wordIndent = indent;
          curWord = { text: '', startMs: curLine.startMs, endMs: null };
          const v = unq(li[2]);
          if (li[1] === 'text') curWord.text = String(v);
          else if (li[1] === 'start_ms') curWord.startMs = Number(v) || 0;
          else if (li[1] === 'end_ms' && v !== '') curWord.endMs = Number(v) || 0;
          continue;
        }
        const kv = trimmed.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
        if (kv && curLine) {
          const v = unq(kv[2]);
          if (inWords && curWord && wordIndent >= 0 && indent > wordIndent) {
            if (kv[1] === 'text') curWord.text = String(v);
            else if (kv[1] === 'start_ms') curWord.startMs = Number(v) || 0;
            else if (kv[1] === 'end_ms' && v !== '') curWord.endMs = Number(v) || 0;
          } else if (kv[1] === 'words' && indent > lineIndent) {
            inWords = kv[2].trim() !== '[]';
            wordIndent = -1;
          } else if (indent > lineIndent) {
            inWords = false;
            wordIndent = -1;
            if (kv[1] === 'text') curLine.text = String(v);
            else if (kv[1] === 'start_ms') curLine.startMs = Number(v) || 0;
            else if (kv[1] === 'end_ms' && v !== '') curLine.endMs = Number(v) || 0;
          }
        }
      }
    }
    flushLine();
    const out = [];
    for (let i = 0; i < rawLines.length; i += 1) {
      const ln = rawLines[i];
      const text = String(ln.text || '').trim();
      if (!text) continue;
      const sMs = Math.max(0, Math.round((Number(ln.startMs) || 0) + offsetMs));
      const nextS = i + 1 < rawLines.length ? Math.max(sMs + 200, Math.round((Number(rawLines[i + 1].startMs) || 0) + offsetMs)) : sMs + 3500;
      const eMs = ln.endMs != null && ln.endMs + offsetMs > sMs ? Math.round(ln.endMs + offsetMs) : nextS;
      const words = [];
      for (let w = 0; w < ln.words.length; w += 1) {
        const wd = ln.words[w];
        const wt = String(wd.text || '').trim();
        if (!wt) continue;
        const ws = Math.max(0, Math.round((Number(wd.startMs) || sMs) + offsetMs));
        const nws = w + 1 < ln.words.length ? Math.round((Number(ln.words[w + 1].startMs) || ws + 120) + offsetMs) : eMs;
        const we = wd.endMs != null && wd.endMs + offsetMs > ws ? Math.round(wd.endMs + offsetMs) : Math.max(ws + 40, nws);
        words.push({ text: wt, time: ws / 1000, endTime: we / 1000, confidence: 0.95, timingState: 'community-word-sync', syllables: [] });
      }
      out.push({
        time: sMs / 1000,
        text,
        words: words.length > 0 ? words : null,
        fallbackToLine: words.length === 0,
        timingState: words.length > 0 ? 'community-word-sync' : 'verified',
        provenance: words.length > 0 ? 'lrclib-lyricsfile' : 'lrclib'
      });
    }
    return out.length > 0 ? out : null;
  }

  function convertStoredLinesToParsed(lines = [], provenance = 'imported') {
    const out = [];
    for (let i = 0; i < lines.length; i += 1) {
      const ln = lines[i];
      if (!ln || !String(ln.text || '').trim()) continue;
      const sSec = ln.time != null ? Number(ln.time) : (Number(ln.startMs) || 0) / 1000;
      const words = Array.isArray(ln.words) && ln.words.length > 0 && !ln.fallbackToLine
        ? ln.words.map((w) => {
            const ws = w.time != null ? Number(w.time) : (Number(w.startMs) || 0) / 1000;
            const we = w.endTime != null ? Number(w.endTime) : (w.endMs != null ? Number(w.endMs) / 1000 : ws + 0.22);
            return { text: String(w.text || '').trim(), time: ws, endTime: Math.max(ws + 0.02, we), confidence: Number(w.confidence) || 0.95, timingState: ln.verifiedByHuman ? 'manual' : 'community-word-sync', syllables: Array.isArray(w.syllables) ? w.syllables : [] };
          }).filter((w) => w.text)
        : null;
      out.push({
        time: Math.max(0, sSec),
        text: String(ln.text).trim(),
        words,
        verifiedByHuman: Boolean(ln.verifiedByHuman),
        fallbackToLine: !words,
        timingState: ln.verifiedByHuman ? 'manual' : (words ? 'community-word-sync' : 'verified'),
        provenance: ln.provenance || provenance
      });
    }
    out.sort((a, b) => a.time - b.time);
    return out;
  }

  function buildRecordingVersionKey(meta = currentTrackMeta) {
    const id = meta?.trackId || `${meta?.title || ''}-${meta?.artist || ''}`.trim() || 'unknown';
    return `youtube-music:${id}`;
  }

  function applyExternalWordSyncState(provenance = 'community') {
    stopSyllableLoop();
    syllableState.externalWordSync = true;
    syllableState.provenance = provenance;
    syllableState.status = 'external-word-sync';
    syllableState.coveragePct = 100;
    syllableState.progressPct = 100;
    syllableState.meanConfidence = 0.95;
    syllableState.cacheHit = false;
    syllableState.error = '';
    syllableState.detail = provenance === 'user-manual' ? 'Manual Word Sync (No AI)' : 'Community Word Sync (No AI)';
    refreshSyllableButtons();
  }

  function openLyricsSourceSelector(anchorEl = null, initialTab = 'search') {
    const sel = window.__retuneLyricsSourceSelector;
    if (!sel || typeof sel.open !== 'function') {
      lastManualSearchQuery = `${currentTrackMeta.title} ${currentTrackMeta.artist}`.trim();
      enterManualSearchMode('Search LRCLIB manually to bind synced lyrics to this track:');
      if (lastManualSearchResults.length === 0 && lastManualSearchQuery) executeManualLrclibSearch(lastManualSearchQuery);
      return;
    }
    const meta = getNowPlayingMeta();
    currentTrackMeta = meta;
    const live = getLivePlaybackState();
    sel.open({
      anchorEl,
      initialTab,
      recording: {
        provider: 'youtube-music',
        trackId: meta.trackId || '',
        recordingKey: buildRecordingVersionKey(meta),
        title: meta.title || '',
        artist: meta.artist || '',
        album: meta.album || '',
        durationSec: Math.round(Number(live?.duration) || Number(meta.duration) || 0)
      },
      currentSource: {
        ...currentLyricsSourceMeta,
        lines: parsedLrcLines.map((l) => ({
          startMs: Math.round((Number(l.time) || 0) * 1000),
          text: l.text || '',
          words: l.words || []
        }))
      },
      callbacks: {
        onSelectSource: async (payload) => {
          applyLyricsPayloadToEngine(payload, payload.label || 'Selected Source', { explicitOverride: true });
        },
        onOpenStudio: () => {
          window.retuneApp?.openLyricsStudio?.({
            recording: {
              provider: 'youtube-music',
              trackId: meta.trackId || '',
              recordingKey: buildRecordingVersionKey(meta),
              title: meta.title || '',
              artist: meta.artist || '',
              durationSec: Math.round(Number(live?.duration) || Number(meta.duration) || 0)
            },
            recordingKey: buildRecordingVersionKey(meta),
            lyricRevisionHash: currentLyricsSourceMeta.lyricRevisionHash || computeRendererRevisionHash(parsedLrcLines),
            presentationOffsetMs: window.__retuneLyricsOffset?.getOffset?.() || 0,
            lines: parsedLrcLines
          });
        },
        onGenerateAiSync: () => {
          syllableState.externalWordSync = false;
          syllableState.enabled = true;
          try { localStorage.setItem(SYLLABLE_PREF_KEY, '1'); } catch {}
          initSyllableForCurrentTrack();
        },
        onContribute: () => {
          openLrclibContributeModal();
        }
      }
    });
  }

  function formatSyllableButtonLabel() {
    if (syllableState.externalWordSync || syllableState.status === 'external-word-sync') {
      return syllableState.provenance === 'user-manual' ? 'Manual Word Sync' : 'Word Sync (No AI)';
    }
    if (!syllableState.modelInstalled) return 'Setup Word Sync';
    if (!syllableState.enabled) return 'Word Sync Off';
    if (syllableState.status === 'cache-hit' || (syllableState.cacheHit && syllableState.coveragePct > 0)) {
      return `Cached ${Math.round(syllableState.coveragePct)}%`;
    }
    if (syllableState.status === 'aligning' || syllableState.status === 'refining') {
      return syllableState.coveragePct > 0 ? `Refining ${Math.round(syllableState.coveragePct)}%` : 'Refining...';
    }
    if (syllableState.status === 'active' && syllableState.coveragePct > 0) {
      return `Verified ${Math.round(syllableState.coveragePct)}%`;
    }
    if (syllableState.status === 'predicted') return 'Predicted';
    if (syllableState.status === 'waiting-vocals') return 'Predicted';
    if (syllableState.status === 'low-confidence') return 'Line Fallback';
    if (syllableState.status === 'ad-playing') return 'Ad Playing';
    if (syllableState.status === 'silence') return 'Audio Silent';
    if (syllableState.status === 'buffering') return 'Buffering Sync';
    if (syllableState.status === 'error') return 'Word Sync Err';
    return 'Word Sync On';
  }

  function refreshSyllableButtons() {
    const label = formatSyllableButtonLabel();
    const isActive = syllableState.enabled && syllableState.modelInstalled && ['active', 'cache-hit', 'predicted', 'refining', 'aligning', 'buffering', 'waiting-vocals'].includes(syllableState.status);
    document.querySelectorAll('.ytm-syllable-sync-btn').forEach((btn) => {
      btn.textContent = label;
      btn.classList.toggle('is-active', isActive);
      const tipParts = [
        syllableState.modelInstalled ? 'SYLLABLE acoustic word-by-word alignment (wav2vec2 CTC)' : 'Click to open Models & Diag and import wav2vec2-base-960h.onnx',
        syllableState.detail || '',
        syllableState.backend ? `Backend: ${syllableState.backend}` : '',
        syllableState.coveragePct > 0 ? `Coverage: ${syllableState.coveragePct}%` : '',
        syllableState.meanConfidence > 0 ? `Conf: ${syllableState.meanConfidence}` : '',
        syllableState.cacheHit ? 'Cached' : '',
        syllableState.error || ''
      ].filter(Boolean);
      btn.title = tipParts.join(' · ');
    });
  }

  async function runSyllableAlignTick(mySeq, force = false) {
    if (syllableInFlight || mySeq !== lyricsFetchSeq) return;
    if (!syllableState.enabled || !syllableState.modelInstalled || lyricsMode !== 'synced' || parsedLrcLines.length === 0) return;
    const win = window.__retuneAudioEngine?.getSyllableAudioWindow?.();
    const adShowing = Boolean(window.__retuneAudioEngine?.getResonanceDiagnostics?.()?.signalPath?.adShowing);
    if (!win || !win.mono || win.durationMs < 2000) {
      if (syllableState.status !== 'active') {
        if (adShowing) {
          syllableState.status = 'ad-playing';
          syllableState.detail = 'Waiting for ad to finish';
        } else {
          syllableState.status = 'buffering';
          syllableState.detail = win ? `Buffering ${(win.durationMs / 1000).toFixed(1)}s...` : 'Waiting for playback audio...';
        }
        refreshSyllableButtons();
        publishLyricsSnapshotEvent();
      }
      return;
    }
    if (!win.nonSilent && (win.peak || 0) < 1e-4) {
      if (syllableState.status !== 'active') {
        syllableState.status = 'silence';
        syllableState.detail = 'Audio tap receiving silence';
        refreshSyllableButtons();
        publishLyricsSnapshotEvent();
      }
      return;
    }
    if (!force && Math.abs(win.endMs - syllableLastAlignedWindowEndMs) < 700) return;

    const lineInputs = parsedLrcLines.map((l, i) => {
      const next = parsedLrcLines[i + 1];
      const sMs = Math.round((Number(l.time) || 0) * 1000);
      const eMs = next ? Math.max(sMs + 400, Math.round((Number(next.time) || 0) * 1000)) : sMs + 4000;
      return { id: `line-${i + 1}`, startMs: sMs, endMs: eMs, text: l.text || '' };
    });
    const resDiag = window.__retuneAudioEngine?.getResonanceDiagnostics?.();
    const curSourceKey = resDiag?.signalPath?.realWetActive ? 'isolated-vocals' : 'original-mix';
    const readyUnaligned = lineInputs.filter((ln, i) => {
      const prev = syllableExistingAligned[i];
      const alreadyVerified = Boolean(prev && !prev.predicted && !prev.fallbackToLine && (prev.verified || prev.verifiedByHuman || prev.timingState === 'verified' || prev.timingState === 'cached' || prev.timingState === 'manual'));
      if (alreadyVerified) return false;
      const lineDur = Math.max(400, ln.endMs - ln.startMs);
      const isGaming = activeResonanceBudget === 'gaming';
      const partialReady = !isGaming && lineDur > 3500 && ln.startMs + 1800 <= win.endMs + 250;
      const fullReady = Math.min(ln.endMs, ln.startMs + 6000) <= win.endMs + 250;
      const inWin = ln.startMs >= win.startMs - 500 && (fullReady || partialReady);
      if (!inWin) return false;
      const tries = syllableLineAttempts.get(`${i}:${curSourceKey}`) || 0;
      return force || tries < (isGaming ? 1 : 2);
    });
    if (!force && readyUnaligned.length === 0) {
      if (syllableState.status !== 'active' && syllableState.status !== 'predicted' && syllableState.status !== 'low-confidence') {
        const nextLine = lineInputs.find((ln) => ln.startMs > win.endMs - 250);
        syllableState.status = syllableExistingAligned.some((l) => l?.predicted) ? 'predicted' : 'waiting-vocals';
        syllableState.detail = nextLine
          ? `Predictive active · Next verify @ ${formatTimestampForPill(nextLine.startMs / 1000)}`
          : `Buffered ${(win.durationMs / 1000).toFixed(1)}s · Waiting for line window`;
        refreshSyllableButtons();
        publishLyricsSnapshotEvent();
      }
      return;
    }

    readyUnaligned.forEach((ln) => {
      const idx = lineInputs.indexOf(ln);
      if (idx >= 0) {
        const k = `${idx}:${curSourceKey}`;
        syllableLineAttempts.set(k, (syllableLineAttempts.get(k) || 0) + 1);
      }
    });
    syllableInFlight = true;
    syllableLastAlignedWindowEndMs = win.endMs;
    syllableState.attempts += 1;
    syllableState.status = 'refining';
    const minReqMs = Math.max(0, Math.min(...readyUnaligned.map((l) => l.startMs)) - 500);
    const maxReqMs = Math.min(win.endMs, Math.max(...readyUnaligned.map((l) => l.endMs)) + 600);
    const sliced = window.__retuneAudioEngine?.getSyllableAudioSlice?.(minReqMs, maxReqMs);
    const sendWin = sliced && sliced.mono && sliced.durationMs >= 1200 ? sliced : win;
    syllableState.detail = `Refining ${(sendWin.durationMs / 1000).toFixed(1)}s (${readyUnaligned.length} line${readyUnaligned.length === 1 ? '' : 's'})...`;
    syllableState.error = '';
    refreshSyllableButtons();
    publishLyricsSnapshotEvent();

    try {
      const res = await window.retuneApp?.syllableAlignPcm?.({
        keyParams: buildSyllableKeyParams(currentTrackMeta),
        lines: lineInputs,
        mode: 'buffered',
        mono: sendWin.mono,
        sampleRate: sendWin.sampleRate || 16000,
        windowOffsetMs: sendWin.startMs,
        analyzedUpToMs: sendWin.endMs,
        existingLines: syllableExistingAligned
      });
      if (mySeq !== lyricsFetchSeq) return;
      if (res?.modelMissing) {
        syllableState.modelInstalled = false;
        syllableState.status = 'model-missing';
        syllableState.detail = 'Aligner model not installed';
        syllableState.error = res.error || 'Aligner model not installed.';
        stopSyllableLoop();
      } else if (res?.ok && !res.skipped && Array.isArray(res.lines)) {
        const pred = window.__retuneSyllablePredictor;
        const audibleMs = Number(window.__retuneMediaClock?.nowAudibleMs?.()) || 0;
        if (pred && typeof pred.mergeAcousticRefinement === 'function') {
          const mergedRef = pred.mergeAcousticRefinement(syllableExistingAligned, res.lines, {
            audibleMs,
            learner: ensureSyllableLearner()
          });
          syllableExistingAligned = mergedRef.lines;
        } else {
          syllableExistingAligned = res.lines;
        }
        syllableState.coveragePct = Number(res.coveragePct) || 0;
        syllableState.meanConfidence = Number(res.meanConfidence) || 0;
        syllableState.backend = res.backend || syllableState.backend;
        syllableState.vocalSource = res.vocalSource || syllableState.vocalSource;
        syllableState.cacheHit = false;
        if (syllableState.coveragePct > 0) {
          syllableState.status = 'active';
          syllableState.detail = '';
        } else if (syllableExistingAligned.some((l) => l?.predicted)) {
          syllableState.status = 'predicted';
          syllableState.detail = `Predicted · Refining (${syllableState.attempts} run${syllableState.attempts === 1 ? '' : 's'})`;
        } else {
          syllableState.status = 'low-confidence';
          syllableState.detail = `Line Fallback (low vocal conf · ${syllableState.attempts} run${syllableState.attempts === 1 ? '' : 's'})`;
        }
        syllableState.progressPct = syllableState.coveragePct;
        const merged = mergeAlignedLinesIntoParsed(syllableExistingAligned);
        if (merged) {
          renderAllLyricsViews();
          syncActiveLyricLineToVideoTime(false);
        }
      } else if (res && !res.ok) {
        syllableState.status = 'error';
        syllableState.detail = res.error || 'Alignment error';
        syllableState.error = res.error || 'Alignment error';
      } else if (res?.skipped) {
        if (syllableState.status !== 'active') {
          syllableState.status = 'waiting-vocals';
          syllableState.detail = res.reason || 'Waiting for lyric window';
        }
      }
    } catch (err) {
      if (mySeq === lyricsFetchSeq) {
        syllableState.status = 'error';
        syllableState.detail = err?.message || 'Alignment failed';
        syllableState.error = err?.message || 'Alignment failed';
      }
    } finally {
      syllableInFlight = false;
      refreshSyllableButtons();
      publishLyricsSnapshotEvent();
    }
  }

  async function initSyllableForCurrentTrack() {
    const mySeq = lyricsFetchSeq;
    const sig = buildTrackSignature(currentTrackMeta);
    if (sig !== syllableTrackSig) {
      syllableTrackSig = sig;
      syllableExistingAligned = [];
      syllableLastAlignedWindowEndMs = -1;
      syllableLearner = null;
      syllableLineAttempts.clear();
      syllableState.coveragePct = 0;
      syllableState.vocalSource = '';
      syllableState.meanConfidence = 0;
      syllableState.cacheHit = false;
      syllableState.error = '';
    }
    stopSyllableLoop();

    if (lyricsMode !== 'synced' || parsedLrcLines.length === 0 || !window.retuneApp?.syllableStatus) {
      syllableState.status = 'idle';
      refreshSyllableButtons();
      return;
    }

    // ZERO-AI GATE: if lyrics already contain valid external/community/manual word timings,
    // never enable PCM capture or spawn any neural worker!
    if (currentLyricsSourceMeta.externalWordSync || hasWordSyncedLyrics(parsedLrcLines)) {
      applyExternalWordSyncState(currentLyricsSourceMeta.provenance || 'community');
      publishLyricsSnapshotEvent();
      return;
    }

    try {
      const st = await window.retuneApp.syllableStatus();
      if (mySeq !== lyricsFetchSeq) return;
      syllableState.modelInstalled = Boolean(st?.modelInstalled);
      syllableState.backend = st?.backend || '';
      if (!syllableState.modelInstalled) {
        syllableState.status = 'model-missing';
        refreshSyllableButtons();
        publishLyricsSnapshotEvent();
        return;
      }
    } catch {
      return;
    }

    if (!syllableState.enabled) {
      syllableState.status = 'idle';
      refreshSyllableButtons();
      publishLyricsSnapshotEvent();
      return;
    }

    // Step 1: Immediately provide predictive word timings (honestly marked `predicted`) while checking cache
    if (syllableExistingAligned.length === 0) {
      applyPredictiveWordTimings('predicted');
    }
    try {
      const cached = await window.retuneApp.syllableGetCached?.(buildSyllableKeyParams(currentTrackMeta));
      if (mySeq !== lyricsFetchSeq) return;
      if (cached && Array.isArray(cached.lines) && cached.lines.length > 0) {
        if (cached.cadenceState && ensureSyllableLearner()) {
          syllableLearner.loadSnapshot(cached.cadenceState);
        }
        syllableExistingAligned = cached.lines.map((l) => (l?.analyzed && !l.fallbackToLine ? { ...l, timingState: l.verifiedByHuman ? 'manual' : 'cached', cacheHit: true } : l));
        const cov = Number(cached.coveragePct) || 0;
        if (cov > 0) {
          syllableState.coveragePct = cov;
          syllableState.meanConfidence = Number(cached.meanConfidence) || 0;
          syllableState.cacheHit = true;
          syllableState.progressPct = cov;
          syllableState.status = cov >= 80 ? 'cache-hit' : 'active';
          mergeAlignedLinesIntoParsed(syllableExistingAligned);
          applyPredictiveWordTimings('cache-fill');
          renderAllLyricsViews();
          syncActiveLyricLineToVideoTime(false);
        }
        if (cov >= 80) {
          refreshSyllableButtons();
          publishLyricsSnapshotEvent();
          return;
        }
      }
    } catch {}

    // Step 2: Enable passive audio capture & align incremental cropped slices every 700ms
    try { window.__retuneAudioEngine?.setSyllableCaptureEnabled?.(true); } catch {}
    if (syllableState.coveragePct <= 0 && !syllableExistingAligned.some((l) => l?.predicted)) {
      syllableState.status = 'buffering';
      syllableState.detail = 'Waiting for playback audio...';
    }
    refreshSyllableButtons();
    publishLyricsSnapshotEvent();
    const startPollLoop = () => {
      if (syllablePollTimer) clearInterval(syllablePollTimer);
      syllablePollTimer = setInterval(() => {
        if (mySeq !== lyricsFetchSeq) {
          clearInterval(syllablePollTimer);
          syllablePollTimer = null;
          return;
        }
        try {
          const nextBudget = window.__retuneAudioEngine?.getResonanceDiagnostics?.()?.resourceBudget || 'balanced';
          if (nextBudget !== activeResonanceBudget) {
            activeResonanceBudget = nextBudget;
            startPollLoop();
            return;
          }
        } catch {}
        runSyllableAlignTick(mySeq, false);
      }, getSyllablePollMs());
    };
    startPollLoop();
  }

  // Note: Do NOT eagerly invoke syllableStatus/detectHardware on startup unless user enables AI or opens Lyrics;
  // ipc-router guarantees zero worker spawns when wav2vec2-base-960h is not installed.
  try {
    window.retuneApp?.syllableStatus?.().then((st) => {
      if (st?.ok) {
        syllableState.modelInstalled = Boolean(st.modelInstalled);
        syllableState.backend = st.backend && st.backend !== 'none' ? st.backend : '';
        refreshSyllableButtons();
        publishLyricsSnapshotEvent();
      }
    }).catch(() => {});
  } catch {}

  function handleSyllableButtonClick(e) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!syllableState.modelInstalled) {
      showCyberToast('Import wav2vec2-base-960h.onnx in Resonance -> Models & Diag to enable Word Sync.');
      window.retuneApp?.openResonanceStudio?.();
      return;
    }
    syllableState.enabled = !syllableState.enabled;
    try { localStorage.setItem(SYLLABLE_PREF_KEY, syllableState.enabled ? '1' : '0'); } catch {}
    if (syllableState.enabled) {
      initSyllableForCurrentTrack();
      showCyberToast('SYLLABLE Neural Word Sync enabled');
    } else {
      stopSyllableLoop();
      syllableState.status = 'idle';
      refreshSyllableButtons();
      publishLyricsSnapshotEvent();
      showCyberToast('SYLLABLE Neural Word Sync paused (line sync active)');
    }
  }

  try {
    window.__retuneLyricsSourceBridge = {
      openSelector: (anchorEl, tab) => openLyricsSourceSelector(anchorEl, tab),
      applySourcePayload: (payload) => applyLyricsPayloadToEngine(payload, payload?.label || 'Selected Source', { explicitOverride: true }),
      getCurrentMeta: () => ({ ...currentLyricsSourceMeta })
    };
    window.__retuneSyllableControl = {
      getState: () => ({ ...syllableState }),
      toggle: () => handleSyllableButtonClick(),
      alignNow: () => runSyllableAlignTick(lyricsFetchSeq, true),
      openSetup: () => window.retuneApp?.openResonanceStudio?.(),
      setLivingStyle: (style) => {
        if (!style) return;
        syllableState.livingStyle = String(style);
        try { localStorage.setItem(SYLLABLE_STYLE_KEY, syllableState.livingStyle); } catch {}
        if (window.__retuneLyricsAppearance) window.__retuneLyricsAppearance.livingStyle = syllableState.livingStyle;
        publishLyricsSnapshotEvent();
      }
    };
  } catch {}

  function computeRendererRevisionHash(lines = []) {
    const canon = (Array.isArray(lines) ? lines : []).map((l) => String(l?.text || '').trim()).filter(Boolean).join('\n').toLowerCase();
    let h = 2166136261;
    for (let i = 0; i < canon.length; i += 1) {
      h ^= canon.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `fnv-${(h >>> 0).toString(16).padStart(8, '0')}`;
  }

  if (!window.__rtContentOffsetBound) {
    window.__rtContentOffsetBound = true;
    window.addEventListener('retune-lyrics-offset-changed', () => {
      syncActiveLyricLineToVideoTime(true);
      try { publishLyricsSnapshotEvent(); } catch {}
    });
  }

  function applyLyricsPayloadToEngine(data, sourceLabel, opts = {}) {
    syllableState.externalWordSync = false;
    syllableState.provenance = '';
    const recKey = buildRecordingVersionKey(currentTrackMeta);

    // 1. Prefer structured pre-parsed lines (imported TTML / Timing v1 / AudioMap v2 / LyricsVersionStore)
    if (Array.isArray(data?.lines) && data.lines.length > 0 && (opts.explicitOverride || data.externalWordSync || data.syncType === 'word')) {
      const converted = convertStoredLinesToParsed(data.lines, data.provenance || 'imported');
      if (converted.length > 0) {
        parsedLrcLines = converted;
        plainLyricsText = '';
        const hasWords = hasWordSyncedLyrics(parsedLrcLines);
        lyricsMode = data.syncType === 'plain' ? 'plain' : 'synced';
        if (lyricsMode === 'plain') {
          plainLyricsText = parsedLrcLines.map((l) => l.text).join('\n');
          parsedLrcLines = [];
        }
        activeLyricIndex = -1;
        const revHash = String(data.lyricRevisionHash || computeRendererRevisionHash(parsedLrcLines));
        currentLyricsSourceMeta = {
          sourceLabel: sourceLabel || data.label || 'Imported',
          sourceKind: data.source || 'imported',
          syncType: hasWords ? 'word' : (lyricsMode === 'synced' ? 'line' : 'plain'),
          provenance: data.provenance || data.source || 'imported',
          lrclibId: data.lrclibId || data.id || null,
          lyricRevisionHash: revHash,
          externalWordSync: hasWords,
          pinned: Boolean(data.pinned || opts.explicitOverride)
        };
        window.__retuneLyricsOffset?.setContext?.({ recordingKey: recKey, revisionHash: revHash });
        renderAllLyricsViews(currentLyricsSourceMeta.sourceLabel);
        syncActiveLyricLineToVideoTime(true);
        if (hasWords) {
          applyExternalWordSyncState(currentLyricsSourceMeta.provenance);
          publishLyricsSnapshotEvent();
        } else {
          syllableExistingAligned = [];
          syllableLineAttempts.clear();
          initSyllableForCurrentTrack();
        }
        return true;
      }
    }

    // 2. Check LRCLIB Lyricsfile YAML for native community word-level synchronization (Zero AI!)
    if (data?.lyricsfile && (data.hasWordSync || /\bwords:\s*$/m.test(String(data.lyricsfile)))) {
      const yfLines = parseLyricsfileYamlClient(data.lyricsfile);
      if (yfLines && hasWordSyncedLyrics(yfLines)) {
        parsedLrcLines = yfLines;
        plainLyricsText = '';
        lyricsMode = 'synced';
        activeLyricIndex = -1;
        const revHash = String(data.lyricRevisionHash || computeRendererRevisionHash(parsedLrcLines));
        currentLyricsSourceMeta = {
          sourceLabel: sourceLabel || (data.id ? `LRCLIB #${data.id}` : 'LRCLIB Word Sync'),
          sourceKind: data.source || 'lrclib',
          syncType: 'word',
          provenance: data.provenance || 'lrclib-lyricsfile',
          lrclibId: data.id || data.lrclibId || null,
          lyricRevisionHash: revHash,
          externalWordSync: true,
          pinned: Boolean(data.pinned || opts.explicitOverride)
        };
        window.__retuneLyricsOffset?.setContext?.({ recordingKey: recKey, revisionHash: revHash });
        renderAllLyricsViews(currentLyricsSourceMeta.sourceLabel);
        syncActiveLyricLineToVideoTime(true);
        applyExternalWordSyncState(currentLyricsSourceMeta.provenance);
        publishLyricsSnapshotEvent();
        return true;
      }
    }

    // 3. Check syncedLyrics (Enhanced LRC `<mm:ss.xx>` word sync OR standard LRC line sync)
    if (data?.syncedLyrics) {
      parsedLrcLines = parseLrcString(data.syncedLyrics);
      if (parsedLrcLines.length > 0) {
        const hasWords = hasWordSyncedLyrics(parsedLrcLines);
        plainLyricsText = '';
        lyricsMode = 'synced';
        activeLyricIndex = -1;
        const revHash = String(data.lyricRevisionHash || computeRendererRevisionHash(parsedLrcLines));
        currentLyricsSourceMeta = {
          sourceLabel: sourceLabel || (data.id ? `LRCLIB #${data.id}` : 'LRCLIB'),
          sourceKind: data.source || 'lrclib',
          syncType: hasWords ? 'word' : 'line',
          provenance: data.provenance || (hasWords ? 'lrclib-elrc' : 'lrclib'),
          lrclibId: data.id || data.lrclibId || null,
          lyricRevisionHash: revHash,
          externalWordSync: hasWords,
          pinned: Boolean(data.pinned || opts.explicitOverride)
        };
        window.__retuneLyricsOffset?.setContext?.({ recordingKey: recKey, revisionHash: revHash });
        renderAllLyricsViews(currentLyricsSourceMeta.sourceLabel);
        syncActiveLyricLineToVideoTime(true);
        if (hasWords) {
          applyExternalWordSyncState(currentLyricsSourceMeta.provenance);
          publishLyricsSnapshotEvent();
        } else {
          syllableExistingAligned = [];
          syllableLineAttempts.clear();
          initSyllableForCurrentTrack();
        }
        return true;
      }
    }

    stopSyllableLoop();
    if (data?.plainLyrics && data.plainLyrics.trim().length > 0) {
      parsedLrcLines = [];
      plainLyricsText = data.plainLyrics.trim();
      lyricsMode = 'plain';
      activeLyricIndex = -1;
      currentLyricsSourceMeta = {
        sourceLabel: `${sourceLabel || 'LRCLIB'} (Plain)`,
        sourceKind: data.source || 'lrclib',
        syncType: 'plain',
        provenance: data.provenance || 'lrclib',
        lrclibId: data.id || data.lrclibId || null,
        externalWordSync: false,
        pinned: Boolean(data.pinned || opts.explicitOverride)
      };
      renderAllLyricsViews(`${sourceLabel} (STATIC)`);
      return true;
    }

    return false;
  }

  function enterManualSearchMode(reasonMessage) {
    parsedLrcLines = [];
    plainLyricsText = '';
    lyricsMode = 'search';
    activeLyricIndex = -1;
    const defaultQuery = `${currentTrackMeta.title} ${currentTrackMeta.artist}`.trim();
    if (!lastManualSearchQuery) {
      lastManualSearchQuery = defaultQuery;
    }
    manualSearchStatusMessage =
      reasonMessage ||
      'Auto-fetch returned 404 on LRCLIB. Search & bind the exact track below:';
    renderAllLyricsViews('MANUAL SEARCH');
  }

  function pickBestLrclibSearchCandidate(candidates, targetTitle, targetArtist, targetDuration) {
    if (!Array.isArray(candidates) || candidates.length === 0) return null;

    const normTargetTitle = normalizeKeySegment(cleanTrackTitleForLrclib(targetTitle) || targetTitle);
    const normPrimaryArtist = normalizeKeySegment(extractPrimaryArtistName(targetArtist) || targetArtist);
    const normFullArtist = normalizeKeySegment(targetArtist);

    let bestItem = null;
    let bestScore = -1;

    for (const item of candidates) {
      if (!item || (!item.syncedLyrics && !item.plainLyrics)) continue;

      const itemTrack = normalizeKeySegment(
        cleanTrackTitleForLrclib(item.trackName || item.name || '') || item.trackName || ''
      );
      const itemArtist = normalizeKeySegment(item.artistName || '');
      if (!itemTrack) continue;

      let score = 0;

      // Title match
      if (itemTrack === normTargetTitle) {
        score += 70;
      } else if (
        normTargetTitle &&
        (itemTrack.includes(normTargetTitle) || normTargetTitle.includes(itemTrack))
      ) {
        score += 40;
      } else {
        continue; // Do not auto-bind if title is completely unrelated
      }

      // Artist match
      if (
        normPrimaryArtist &&
        (itemArtist === normPrimaryArtist ||
          itemArtist.includes(normPrimaryArtist) ||
          normPrimaryArtist.includes(itemArtist) ||
          (normFullArtist && normFullArtist.includes(itemArtist)))
      ) {
        score += 55;
      } else if (!normPrimaryArtist) {
        score += 15;
      }

      // Synced .lrc preference
      if (item.syncedLyrics) {
        score += 85;
      } else if (item.plainLyrics) {
        score += 20;
      }

      // Duration proximity
      if (targetDuration > 0 && item.duration > 0) {
        const diff = Math.abs(item.duration - targetDuration);
        if (diff <= 3) score += 35;
        else if (diff <= 10) score += 18;
        else if (diff > 45) score -= 35;
      }

      if (score > bestScore) {
        bestScore = score;
        bestItem = item;
      }
    }

    return bestScore >= 75 ? bestItem : null;
  }

  async function fetchLyricsFromLrclib(meta) {
    const mySeq = ++lyricsFetchSeq;
    if (lrclibFetchController) {
      lrclibFetchController.abort();
      lrclibFetchController = null;
    }
    if (manualSearchController) {
      manualSearchController.abort();
      manualSearchController = null;
    }
    isManualSearchLoading = false;

    const { trackId, title, artist, duration } = meta;
    if (!title) {
      enterManualSearchMode('Waiting for active track metadata — or search LRCLIB manually:');
      return;
    }

    const cleanTitle = cleanTrackTitleForLrclib(title) || title;
    const primaryArtist = extractPrimaryArtistName(artist) || artist || '';

    // Check persistent LyricsVersionStore first so user-selected / manual versions survive restarts
    try {
      const savedVer = await window.retuneApp?.lyricsVersionGet?.(buildRecordingVersionKey(meta));
      if (mySeq !== lyricsFetchSeq) return;
      if (savedVer?.selected && (savedVer.selected.pinned || savedVer.selected.source === 'manual-studio')) {
        if (applyLyricsPayloadToEngine(savedVer.selected, savedVer.selected.label || 'Pinned Source', { explicitOverride: true })) {
          return;
        }
      }
    } catch {}

    const cached =
      (await readLrclibCache(trackId, title, artist)) ||
      (cleanTitle !== title || primaryArtist !== artist
        ? await readLrclibCache(trackId, cleanTitle, primaryArtist)
        : null);
    if (mySeq !== lyricsFetchSeq) return;

    if (cached && (cached.syncedLyrics || cached.plainLyrics || cached.lyricsfile)) {
      if (applyLyricsPayloadToEngine(cached, 'LRCLIB CACHED')) {
        return;
      }
    }

    lrclibFetchController = new AbortController();
    const { signal } = lrclibFetchController;
    const reqTimer = setTimeout(() => {
      try {
        lrclibFetchController?.abort(new Error('LRCLIB request timed out'));
      } catch {}
    }, 12000);

    lyricsMode = 'loading';
    parsedLrcLines = [];
    plainLyricsText = '';
    activeLyricIndex = -1;
    try { renderAllLyricsViews('QUERYING LRCLIB...'); } catch {}

    const tryGetEndpoint = async (tName, aName, dur) => {
      if (window.retuneApp?.lyricsGetLrclib) {
        const ipcRes = await window.retuneApp.lyricsGetLrclib({
          trackName: tName,
          artistName: aName || '',
          duration: dur || 0
        });
        const json = ipcRes?.ok ? ipcRes.record : null;
        return json && (json.syncedLyrics || json.plainLyrics) ? json : null;
      }
      const p = new URLSearchParams();
      p.set('track_name', tName);
      p.set('artist_name', aName || '');
      if (dur && dur > 0) p.set('duration', String(dur));
      const res = await fetch(`https://lrclib.net/api/get?${p.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal
      });
      if (!res.ok) return null;
      const json = await res.json();
      return json && (json.syncedLyrics || json.plainLyrics) ? json : null;
    };

    try {
      // Stage 1: Exact title + artist + duration
      let data = await tryGetEndpoint(title, artist, duration);
      if (mySeq !== lyricsFetchSeq || signal.aborted) return;

      // Stage 2: Exact title + artist without duration
      if (!data && duration > 0) {
        data = await tryGetEndpoint(title, artist, 0);
        if (mySeq !== lyricsFetchSeq || signal.aborted) return;
      }

      // Stage 3: Cleaned title + primary artist (handles "feat." & multi-artist strings)
      if (!data && (cleanTitle !== title || primaryArtist !== artist)) {
        data = await tryGetEndpoint(cleanTitle, primaryArtist, duration);
        if (mySeq !== lyricsFetchSeq || signal.aborted) return;
        if (!data && duration > 0) {
          data = await tryGetEndpoint(cleanTitle, primaryArtist, 0);
          if (mySeq !== lyricsFetchSeq || signal.aborted) return;
        }
      }

      if (data && (data.syncedLyrics || data.plainLyrics)) {
        await writeLrclibCache(trackId, title, artist, data);
        if (mySeq !== lyricsFetchSeq) return;
        if (applyLyricsPayloadToEngine(data, 'LRCLIB LIVE SYNC')) {
          return;
        }
      }

      // Stage 4: Automatic LRCLIB /api/search smart resolution (main-process IPC when hosted)
      let searchCandidates = [];
      if (window.retuneApp?.lyricsSearchLrclib) {
        const ipcSearch = await window.retuneApp.lyricsSearchLrclib({
          title: cleanTitle,
          artist: primaryArtist,
          durationSec: Math.round(Number(duration) || 0)
        });
        if (mySeq !== lyricsFetchSeq || signal.aborted) return;
        if (ipcSearch?.ok && Array.isArray(ipcSearch.results)) {
          searchCandidates = ipcSearch.results;
        }
        if (searchCandidates.length === 0) {
          const qQuery = `${cleanTitle} ${primaryArtist}`.trim();
          const ipcQ = await window.retuneApp.lyricsSearchLrclib({
            query: qQuery,
            title: cleanTitle,
            artist: primaryArtist,
            durationSec: Math.round(Number(duration) || 0)
          });
          if (mySeq !== lyricsFetchSeq || signal.aborted) return;
          if (ipcQ?.ok && Array.isArray(ipcQ.results)) {
            searchCandidates = ipcQ.results;
          }
        }
      } else {
        const searchParams = new URLSearchParams({
          track_name: cleanTitle,
          artist_name: primaryArtist
        });
        const searchRes = await fetch(`https://lrclib.net/api/search?${searchParams.toString()}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal
        });
        if (mySeq !== lyricsFetchSeq || signal.aborted) return;
        if (searchRes.ok) {
          const arr = await searchRes.json();
          if (Array.isArray(arr)) searchCandidates = arr;
        }

        if (searchCandidates.length === 0) {
          const qQuery = `${cleanTitle} ${primaryArtist}`.trim();
          const qRes = await fetch(
            `https://lrclib.net/api/search?q=${encodeURIComponent(qQuery)}`,
            {
              method: 'GET',
              headers: { Accept: 'application/json' },
              signal
            }
          );
          if (mySeq !== lyricsFetchSeq || signal.aborted) return;
          if (qRes.ok) {
            const arr = await qRes.json();
            if (Array.isArray(arr)) searchCandidates = arr;
          }
        }
      }

      if (mySeq !== lyricsFetchSeq || signal.aborted) return;

      const bestCandidate = pickBestLrclibSearchCandidate(
        searchCandidates,
        title,
        artist,
        duration
      );

      if (bestCandidate) {
        await writeLrclibCache(trackId, title, artist, bestCandidate);
        if (mySeq !== lyricsFetchSeq) return;
        if (applyLyricsPayloadToEngine(bestCandidate, 'LRCLIB AUTO-MATCH')) {
          return;
        }
      }

      lastManualSearchQuery = `${cleanTitle} ${primaryArtist}`.trim();
      lastManualSearchResults = searchCandidates.filter(
        (item) => item && (item.syncedLyrics || item.plainLyrics || item.id)
      );
      enterManualSearchMode(
        lastManualSearchResults.length > 0
          ? `Select a matching LRCLIB track below (${lastManualSearchResults.length} candidates found):`
          : `No automatic match found on LRCLIB for "${cleanTitle}". Search & bind lyrics below:`
      );
    } catch (err) {
      if (err?.name === 'AbortError' || mySeq !== lyricsFetchSeq) return;
      lastManualSearchQuery = `${cleanTitle} ${primaryArtist}`.trim();
      enterManualSearchMode('LRCLIB auto-fetch failed. Use Manual Search below to locate lyrics:');
    } finally {
      clearTimeout(reqTimer);
      if (mySeq === lyricsFetchSeq && lyricsMode === 'loading') {
        enterManualSearchMode('LRCLIB search did not complete. Use Manual Search below:');
      }
    }
  }

  // ===========================================================================
  // 8. MANUAL LRCLIB SEARCH & BINDING UI
  // ===========================================================================

  async function executeManualLrclibSearch(queryText) {
    const cleanQuery = (queryText || '').trim();
    if (!cleanQuery) return;

    const myManualSeq = ++manualSearchSeq;
    const startTrackSeq = lyricsFetchSeq;
    if (manualSearchController) {
      try { manualSearchController.abort(); } catch {}
    }
    manualSearchController = new AbortController();
    const { signal } = manualSearchController;
    const timeoutId = setTimeout(() => {
      try { manualSearchController?.abort(new Error('timeout')); } catch {}
    }, 12000);

    lastManualSearchQuery = cleanQuery;
    isManualSearchLoading = true;
    manualSearchStatusMessage = `Searching LRCLIB for "${cleanQuery}"...`;
    try { renderAllLyricsViews('SEARCHING LRCLIB...'); } catch {}

    let nextBadge = 'MANUAL SEARCH';
    try {
      const idMatch =
        cleanQuery.match(/^(?:#|id\s*:?\s*)?(\d{1,10})$/i) ||
        cleanQuery.match(/lrclib\.net\/(?:api\/get\/|lyrics\/)(\d{1,10})/i);

      if (idMatch?.[1]) {
        let record = null;
        let ok = false;
        let statusCode = 0;
        if (window.retuneApp?.lyricsGetLrclib) {
          const ipcRes = await window.retuneApp.lyricsGetLrclib({ id: idMatch[1] });
          if (myManualSeq !== manualSearchSeq || startTrackSeq !== lyricsFetchSeq) return;
          ok = Boolean(ipcRes?.ok);
          record = ipcRes?.record || null;
        } else {
          const idRes = await fetch(`https://lrclib.net/api/get/${encodeURIComponent(idMatch[1])}`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal
          });
          if (myManualSeq !== manualSearchSeq || startTrackSeq !== lyricsFetchSeq) return;
          ok = idRes.ok;
          statusCode = idRes.status;
          if (idRes.ok) record = await idRes.json();
        }
        if (myManualSeq !== manualSearchSeq || startTrackSeq !== lyricsFetchSeq) return;
        if (record && (record.syncedLyrics || record.plainLyrics || record.id)) {
          lastManualSearchResults = [record];
          manualSearchStatusMessage = `Found LRCLIB ID #${idMatch[1]}. Click below to bind:`;
          return;
        }
        lastManualSearchResults = [];
        manualSearchStatusMessage = ok || !statusCode
          ? `No LRCLIB entry found for ID #${idMatch[1]}.`
          : `LRCLIB ID lookup returned HTTP ${statusCode}.`;
        return;
      }

      let results = [];
      if (window.retuneApp?.lyricsSearchLrclib) {
        const ipcRes = await window.retuneApp.lyricsSearchLrclib({ query: cleanQuery });
        if (myManualSeq !== manualSearchSeq || startTrackSeq !== lyricsFetchSeq) return;
        if (!ipcRes?.ok) {
          lastManualSearchResults = [];
          manualSearchStatusMessage = ipcRes?.error || 'LRCLIB search failed. Try another query.';
          return;
        }
        results = ipcRes.results || [];
      } else {
        const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(cleanQuery)}`;
        const response = await fetch(searchUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal
        });
        if (myManualSeq !== manualSearchSeq || startTrackSeq !== lyricsFetchSeq) return;

        if (!response.ok) {
          lastManualSearchResults = [];
          manualSearchStatusMessage = `LRCLIB search returned HTTP ${response.status}. Try another query.`;
          return;
        }

        results = await response.json();
      }
      if (myManualSeq !== manualSearchSeq || startTrackSeq !== lyricsFetchSeq) return;
      lastManualSearchResults = Array.isArray(results)
        ? results.filter((item) => item && (item.syncedLyrics || item.plainLyrics || item.id))
        : [];

      if (lastManualSearchResults.length === 0) {
        manualSearchStatusMessage = `No LRCLIB results found for "${cleanQuery}". Try simplifying the title or artist.`;
      } else {
        manualSearchStatusMessage = `Select a result below to bind & cache lyrics for this track (${lastManualSearchResults.length} found):`;
      }
    } catch (err) {
      if (myManualSeq !== manualSearchSeq || startTrackSeq !== lyricsFetchSeq) return;
      lastManualSearchResults = [];
      if (err?.name === 'AbortError') {
        manualSearchStatusMessage = 'LRCLIB search timed out or was cancelled. Try again.';
      } else {
        manualSearchStatusMessage = 'Network error querying LRCLIB search API.';
      }
    } finally {
      clearTimeout(timeoutId);
      if (myManualSeq === manualSearchSeq) {
        isManualSearchLoading = false;
        try { renderAllLyricsViews(nextBadge); } catch {}
      }
    }
  }

  async function bindManualSearchResult(resultItem) {
    if (!resultItem) return;

    try {
      let fullRecord = resultItem;

      if (!fullRecord.syncedLyrics && !fullRecord.plainLyrics && fullRecord.id) {
        manualSearchStatusMessage = 'Fetching .lrc data from LRCLIB...';
        renderAllLyricsViews('BINDING LYRICS...');
        if (window.retuneApp?.lyricsGetLrclib) {
          const ipcRes = await window.retuneApp.lyricsGetLrclib({ id: fullRecord.id });
          if (ipcRes?.ok && ipcRes.record) {
            fullRecord = ipcRes.record;
          }
        } else {
          const res = await fetch(`https://lrclib.net/api/get/${encodeURIComponent(fullRecord.id)}`, {
            method: 'GET',
            headers: { Accept: 'application/json' }
          });
          if (res.ok) {
            fullRecord = await res.json();
          }
        }
      }

      const meta = getNowPlayingMeta();
      currentTrackMeta = meta;

      await writeLrclibCache(meta.trackId, meta.title, meta.artist, fullRecord);
      const applied = applyLyricsPayloadToEngine(fullRecord, 'LRCLIB BOUND');
      if (applied) {
        showCyberToast(`Bound lyrics: ${fullRecord.trackName || meta.title}`);
      } else {
        manualSearchStatusMessage = 'Selected entry did not contain usable lyrics.';
        renderAllLyricsViews('MANUAL SEARCH');
      }
    } catch {
      showCyberToast('Failed to bind selected LRCLIB result');
    }
  }

  function formatSecondsAsTime(sec) {
    if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
    const mins = Math.floor(sec / 60);
    const rem = Math.round(sec % 60);
    return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
  }

  function createManualSearchDOM() {
    const panel = document.createElement('div');
    panel.className = 'ytm-manual-search-panel';

    const header = document.createElement('div');
    header.className = 'ytm-manual-search-header';

    const titleEl = document.createElement('div');
    titleEl.className = 'ytm-manual-search-title';
    titleEl.textContent = 'LRCLIB Manual Search & Track Binding';

    const subtitleEl = document.createElement('div');
    subtitleEl.className = 'ytm-manual-search-subtitle';
    subtitleEl.textContent =
      manualSearchStatusMessage ||
      'Search LRCLIB manually to bind synced .lrc timestamps to the current track.';

    header.appendChild(titleEl);
    header.appendChild(subtitleEl);

    const searchBar = document.createElement('div');
    searchBar.className = 'ytm-manual-search-bar';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ytm-manual-search-input';
    input.placeholder = 'Track, artist, or LRCLIB ID (e.g. #123456)...';
    const prefill =
      lastManualSearchQuery ||
      `${currentTrackMeta.title || ''} ${currentTrackMeta.artist || ''}`.trim();
    input.value = prefill;

    const stopPropagationHandler = (e) => {
      e.stopPropagation();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        executeManualLrclibSearch(input.value);
      }
    });
    input.addEventListener('keyup', stopPropagationHandler);
    input.addEventListener('keypress', stopPropagationHandler);
    input.addEventListener('input', (e) => {
      lastManualSearchQuery = e.target.value;
    });

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'ytm-manual-search-submit';
    submitBtn.textContent = isManualSearchLoading ? 'Searching...' : 'Search';
    submitBtn.disabled = isManualSearchLoading;
    submitBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      executeManualLrclibSearch(input.value);
    });

    searchBar.appendChild(input);
    searchBar.appendChild(submitBtn);

    panel.appendChild(header);
    panel.appendChild(searchBar);

    if (lastManualSearchResults.length > 0) {
      const resultsList = document.createElement('div');
      resultsList.className = 'ytm-manual-search-results';

      lastManualSearchResults.slice(0, 20).forEach((item) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'ytm-search-result-card';

        const metaCol = document.createElement('div');
        metaCol.className = 'ytm-search-result-meta';

        const trackLine = document.createElement('div');
        trackLine.className = 'ytm-search-result-track';
        trackLine.textContent = item.trackName || item.name || 'Untitled Track';

        const subLine = document.createElement('div');
        subLine.className = 'ytm-search-result-sub';
        const artistPart = item.artistName || 'Unknown Artist';
        const albumPart = item.albumName ? ` • ${item.albumName}` : '';
        const durPart = item.duration ? ` • ${formatSecondsAsTime(item.duration)}` : '';
        subLine.textContent = `${artistPart}${albumPart}${durPart}`;

        metaCol.appendChild(trackLine);
        metaCol.appendChild(subLine);

        const badgesCol = document.createElement('div');
        badgesCol.className = 'ytm-search-result-badges';

        if (item.id) {
          const idPill = document.createElement('span');
          idPill.className = 'ytm-search-pill';
          idPill.textContent = `#${item.id}`;
          badgesCol.appendChild(idPill);
        }

        const hasSynced = Boolean(item.syncedLyrics);
        const isWordSynced = hasWordSyncTags(item.syncedLyrics);
        if (isWordSynced) {
          const wsPill = document.createElement('span');
          wsPill.className = 'ytm-search-pill is-word-sync';
          wsPill.textContent = 'WORD SYNC';
          badgesCol.appendChild(wsPill);
        }

        const pill = document.createElement('span');
        pill.className = hasSynced ? 'ytm-search-pill' : 'ytm-search-pill is-plain';
        pill.textContent = hasSynced ? 'SYNCED .LRC' : 'STATIC';
        badgesCol.appendChild(pill);

        card.appendChild(metaCol);
        card.appendChild(badgesCol);

        card.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          bindManualSearchResult(item);
        });

        resultsList.appendChild(card);
      });

      panel.appendChild(resultsList);
    }

    return panel;
  }

  // ===========================================================================
  // 9. BULLETPROOF SHADOW-PIERCING NATIVE "LYRICS" TAB HIJACK
  // ===========================================================================

  function isTabElementLyricsTab(tab, indexInGroup, totalTabs) {
    if (!tab) return false;
    const text = (tab.textContent || '').trim();
    if (/lyrics|lyric|paroles|letras|songtext|текст|歌詞|가사/i.test(text)) {
      return true;
    }
    if (totalTabs === 3 && indexInGroup === 1) {
      return true;
    }
    return false;
  }

  let isEvaluatingLyricsHijack = false;
  let scheduledLyricsHijackRaf = null;

  function scheduleLyricsHijackEvaluation() {
    if (scheduledLyricsHijackRaf !== null) return;
    scheduledLyricsHijackRaf = requestAnimationFrame(() => {
      scheduledLyricsHijackRaf = null;
      evaluateNativeLyricsTabHijack();
    });
  }

  function getPlayerPageTabGroups() {
    const direct = document.querySelectorAll('ytmusic-player-page tp-yt-paper-tabs, ytmusic-player-page #tabs');
    if (direct.length > 0) return Array.from(direct);
    const playerPage = document.querySelector('ytmusic-player-page');
    if (!playerPage) return [];
    return querySelectorAllDeep('tp-yt-paper-tabs, #tabs', playerPage);
  }

  function unlockAndBindLyricsTabs() {
    const tabGroups = getPlayerPageTabGroups();
    for (const group of tabGroups) {
      const tabs = Array.from(group.querySelectorAll('tp-yt-paper-tab'));
      tabs.forEach((tab, idx) => {
        const isLyrics = isTabElementLyricsTab(tab, idx, tabs.length);

        if (isLyrics) {
          if (tab.hasAttribute('disabled')) tab.removeAttribute('disabled');
          if (tab.getAttribute('aria-disabled') === 'true') {
            tab.setAttribute('aria-disabled', 'false');
          }
          if ('disabled' in tab && tab.disabled) {
            try {
              tab.disabled = false;
            } catch {
              // Ignore read-only property
            }
          }
          if (tab.style.pointerEvents !== 'auto') tab.style.pointerEvents = 'auto';
          if (tab.style.opacity !== '1') tab.style.opacity = '1';
          if (tab.style.cursor !== 'pointer') tab.style.cursor = 'pointer';
        }

        // Keep the Lyrics tab visually selected across automatic track transitions
        // when the user is actively viewing the hijacked Lyrics tab — ONLY mutate if changed!
        if (forcedLyricsTabHijack) {
          if (tab.classList.contains('iron-selected') !== isLyrics) {
            tab.classList.toggle('iron-selected', isLyrics);
          }
          const targetAria = isLyrics ? 'true' : 'false';
          if (tab.getAttribute('aria-selected') !== targetAria) {
            tab.setAttribute('aria-selected', targetAria);
          }
        }

        if (!boundPaperTabs.has(tab)) {
          boundPaperTabs.add(tab);

          tab.addEventListener(
            'click',
            () => {
              const currentTabs = Array.from(group.querySelectorAll('tp-yt-paper-tab'));
              const currentIdx = currentTabs.indexOf(tab);
              const clickedLyrics = isTabElementLyricsTab(tab, currentIdx, currentTabs.length);

              if (clickedLyrics) {
                forcedLyricsTabHijack = true;
                currentTabs.forEach((t) => {
                  const selected = t === tab;
                  if (t.classList.contains('iron-selected') !== selected) {
                    t.classList.toggle('iron-selected', selected);
                  }
                  const targetAria = selected ? 'true' : 'false';
                  if (t.getAttribute('aria-selected') !== targetAria) {
                    t.setAttribute('aria-selected', targetAria);
                  }
                });
              } else {
                forcedLyricsTabHijack = false;
                currentTabs.forEach((t) => {
                  const selected = t === tab;
                  if (t.classList.contains('iron-selected') !== selected) {
                    t.classList.toggle('iron-selected', selected);
                  }
                  const targetAria = selected ? 'true' : 'false';
                  if (t.getAttribute('aria-selected') !== targetAria) {
                    t.setAttribute('aria-selected', targetAria);
                  }
                });
              }

              evaluateNativeLyricsTabHijack();
              syncFramerTabPill();
              setTimeout(() => {
                evaluateNativeLyricsTabHijack();
                syncFramerTabPill();
              }, 60);
            },
            true
          );
        }
      });
    }
  }

  function detectIfNativeLyricsTabSelected() {
    if (forcedLyricsTabHijack) return true;

    const tabGroups = getPlayerPageTabGroups();
    for (const group of tabGroups) {
      const tabs = Array.from(group.querySelectorAll('tp-yt-paper-tab'));
      for (let i = 0; i < tabs.length; i++) {
        const tab = tabs[i];
        if (!isTabElementLyricsTab(tab, i, tabs.length)) continue;
        const isSelected =
          tab.classList.contains('iron-selected') ||
          tab.getAttribute('aria-selected') === 'true' ||
          tab.hasAttribute('active');
        if (isSelected) return true;
      }
    }

    const tabRenderer = document.querySelector(
      'ytmusic-player-page ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]'
    );
    if (tabRenderer && tabRenderer.offsetParent !== null) {
      return true;
    }

    return false;
  }

  function enforceNativeChildrenVisibility(shouldHide) {
    if (!shouldHide) {
      if (hiddenNativeElements.size === 0) return;
      for (const el of hiddenNativeElements) {
        if (el && el.style) {
          el.style.removeProperty('display');
          el.style.removeProperty('pointer-events');
        }
      }
      hiddenNativeElements.clear();
      return;
    }

    const playerPage = document.querySelector('ytmusic-player-page');
    if (!playerPage) return;

    const hostEl = document.getElementById(SIDE_LYRICS_HOST_ID) || querySelectorDeep(`#${SIDE_LYRICS_HOST_ID}`, playerPage);
    const combinedSelector = [
      'ytmusic-tab-renderer',
      '#tab-renderer',
      'ytmusic-timed-lyrics-renderer',
      'ytmusic-description-shelf-renderer',
      'ytmusic-message-renderer',
      'ytmusic-tab-renderer ytmusic-section-list-renderer',
      'ytmusic-player-queue',
      '#queue'
    ].join(', ');

    const nodes = querySelectorAllDeep(combinedSelector, playerPage);
    for (const node of nodes) {
      if (node.id === SIDE_LYRICS_HOST_ID || (hostEl && node.contains(hostEl))) {
        continue;
      }
      if (node.style.getPropertyValue('display') !== 'none') {
        node.style.setProperty('display', 'none', 'important');
      }
      if (node.style.getPropertyValue('pointer-events') !== 'none') {
        node.style.setProperty('pointer-events', 'none', 'important');
      }
      hiddenNativeElements.add(node);
    }
  }

  function formatTimestampForPill(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const totalSeconds = Math.floor(sec);
    const mins = Math.floor(totalSeconds / 60);
    const rem = totalSeconds % 60;
    return `${mins < 10 ? '0' : ''}${mins}:${rem < 10 ? '0' : ''}${rem}`;
  }

  function ensureHijackedSideLyricsHost() {
    let host = document.getElementById(SIDE_LYRICS_HOST_ID);
    if (!host) {
      const playerPage = document.querySelector('ytmusic-player-page') || document;
      const allExisting = querySelectorAllDeep(`#${SIDE_LYRICS_HOST_ID}`, playerPage);
      host = allExisting[0] || null;
      if (allExisting.length > 1) {
        for (let i = 1; i < allExisting.length; i++) {
          allExisting[i].remove();
        }
      }
    }

    if (!host) {
      host = document.createElement('div');
      host.id = SIDE_LYRICS_HOST_ID;

      // Completely isolate pointer, mouse, touch, and Polymer gesture events so
      // clicking inside the side lyrics panel NEVER bubbles to ytmusic-player-queue
      // or ytmusic-tab-renderer (which previously jumped back to the prior song).
      const isolatedEvents = [
        'click',
        'dblclick',
        'mousedown',
        'mouseup',
        'pointerdown',
        'pointerup',
        'touchstart',
        'touchend',
        'tap'
      ];
      for (const evtName of isolatedEvents) {
        host.addEventListener(evtName, (e) => {
          e.stopPropagation();
        });
      }

      const toolbar = document.createElement('div');
      toolbar.className = 'ytm-side-lyrics-toolbar';

      const nowPlayingWrap = document.createElement('div');
      nowPlayingWrap.className = 'ytm-side-lyrics-nowplaying';

      const miniArt = document.createElement('img');
      miniArt.className = 'ytm-side-lyrics-mini-art';
      miniArt.alt = '';

      const miniTextCol = document.createElement('div');
      miniTextCol.className = 'ytm-side-lyrics-mini-text';

      const miniTitle = document.createElement('div');
      miniTitle.className = 'ytm-side-lyrics-mini-title';
      miniTitle.textContent = 'Waiting for track...';

      const miniSubRow = document.createElement('div');
      miniSubRow.className = 'ytm-side-lyrics-mini-sub';

      const miniArtist = document.createElement('span');
      miniArtist.className = 'ytm-side-lyrics-mini-artist';
      miniArtist.textContent = 'YouTube Music';

      const badge = document.createElement('span');
      badge.className = 'ytm-side-lyrics-badge';
      badge.textContent = 'LRCLIB SYNC';

      miniSubRow.appendChild(miniArtist);
      miniSubRow.appendChild(badge);
      miniTextCol.appendChild(miniTitle);
      miniTextCol.appendChild(miniSubRow);
      nowPlayingWrap.appendChild(miniArt);
      nowPlayingWrap.appendChild(miniTextCol);

      const actions = document.createElement('div');
      actions.className = 'ytm-side-lyrics-actions';

      const resyncBtn = document.createElement('button');
      resyncBtn.type = 'button';
      resyncBtn.className = 'ytm-cyber-mini-btn';
      resyncBtn.textContent = 'Resync';
      resyncBtn.title = 'Force re-fetch synced lyrics for the active song';
      resyncBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        refreshTrackAndLyrics(true);
        showCyberToast('Resyncing LRCLIB Lyrics...');
      });

      const searchToggleBtn = document.createElement('button');
      searchToggleBtn.type = 'button';
      searchToggleBtn.className = 'ytm-cyber-mini-btn';
      searchToggleBtn.textContent = 'Manual Search';
      searchToggleBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (lyricsMode === 'search') {
          refreshTrackAndLyrics(true);
        } else {
          lastManualSearchQuery = `${currentTrackMeta.title} ${currentTrackMeta.artist}`.trim();
          enterManualSearchMode('Search LRCLIB manually to bind synced lyrics to this track:');
          if (lastManualSearchResults.length === 0 && lastManualSearchQuery) {
            executeManualLrclibSearch(lastManualSearchQuery);
          }
        }
      });

      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'ytm-cyber-mini-btn';
      expandBtn.textContent = 'Fullscreen';
      expandBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleLyricsOverlay(true);
      });

      const contributeBtn = document.createElement('button');
      contributeBtn.type = 'button';
      contributeBtn.className = 'ytm-cyber-mini-btn';
      contributeBtn.textContent = 'Contribute';
      contributeBtn.title = 'Edit, time-sync & publish lyrics to LRCLIB';
      contributeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openLrclibContributeModal();
      });

      const syllableBtn = document.createElement('button');
      syllableBtn.type = 'button';
      syllableBtn.className = 'ytm-cyber-mini-btn ytm-syllable-sync-btn';
      syllableBtn.textContent = formatSyllableButtonLabel();
      syllableBtn.addEventListener('click', handleSyllableButtonClick);

      const sourceBtn = document.createElement('button');
      sourceBtn.type = 'button';
      sourceBtn.className = 'ytm-cyber-mini-btn rt-lyrics-source-btn';
      sourceBtn.textContent = 'Source ▾';
      sourceBtn.title = 'Search LRCLIB, compare versions, paste/import, or switch lyrics source';
      sourceBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openLyricsSourceSelector(sourceBtn);
      });

      actions.appendChild(sourceBtn);
      const sideOffsetCtrl = window.__retuneLyricsOffset?.createOffsetControl?.({ compact: true });
      if (sideOffsetCtrl) actions.appendChild(sideOffsetCtrl);
      actions.appendChild(syllableBtn);
      actions.appendChild(resyncBtn);
      actions.appendChild(searchToggleBtn);
      actions.appendChild(contributeBtn);
      actions.appendChild(expandBtn);

      toolbar.appendChild(nowPlayingWrap);
      toolbar.appendChild(actions);

      const viewport = document.createElement('div');
      viewport.className = 'ytm-side-lyrics-viewport';

      viewport.addEventListener(
        'wheel',
        (e) => {
          e.stopPropagation();
        },
        { passive: true }
      );

      host.appendChild(toolbar);
      host.appendChild(viewport);
    }

    // Mount directly inside #side-panel / .side-panel (sibling of ytmusic-tab-renderer)
    // so the lyrics host is completely outside ytmusic-tab-renderer and ytmusic-player-queue!
    const sidePanelContainer =
      document.querySelector('ytmusic-player-page #side-panel') ||
      document.querySelector('ytmusic-player-page .side-panel') ||
      querySelectorDeep('ytmusic-player-page #side-panel') ||
      querySelectorDeep('ytmusic-player-page .side-panel');

    if (sidePanelContainer && host.parentElement !== sidePanelContainer) {
      sidePanelContainer.appendChild(host);
    }

    return host;
  }

  let lastLyricsHijackState = null;

  function evaluateNativeLyricsTabHijack() {
    if (isEvaluatingLyricsHijack) return;
    isEvaluatingLyricsHijack = true;

    try {
      unlockAndBindLyricsTabs();

      const shouldHijack =
        currentSettings.cyberThemeEnabled && detectIfNativeLyricsTabSelected();

      if (shouldHijack || lastLyricsHijackState === true || hiddenNativeElements.size > 0) {
        injectHijackStyleIntoShadowRoots(shouldHijack);
        enforceNativeChildrenVisibility(shouldHijack);
      }
      lastLyricsHijackState = shouldHijack;

      if (shouldHijack) {
        if (document.documentElement.getAttribute('data-ytm-native-lyrics-hijacked') !== 'true') {
          document.documentElement.setAttribute('data-ytm-native-lyrics-hijacked', 'true');
        }
        ensureHijackedSideLyricsHost();
        if (!isNativeLyricsTabActive) {
          isNativeLyricsTabActive = true;
          refreshTrackAndLyrics(false);
          renderAllLyricsViews();
          requestAnimationFrame(() => syncActiveLyricLineToVideoTime(true));
        }
      } else {
        if (document.documentElement.hasAttribute('data-ytm-native-lyrics-hijacked')) {
          document.documentElement.removeAttribute('data-ytm-native-lyrics-hijacked');
        }
        isNativeLyricsTabActive = false;
      }
    } finally {
      isEvaluatingLyricsHijack = false;
    }
  }

  function initNativeLyricsTabObserver() {
    if (nativeLyricsTabObserver) return;

    nativeLyricsTabObserver = new MutationObserver((mutations) => {
      const playerPage = queryCached('playerPage', 'ytmusic-player-page');
      for (const m of mutations) {
        const target = m.target;
        if (!target || target.nodeType !== 1) continue;
        if (
          target.id === SIDE_LYRICS_HOST_ID ||
          target.id === LYRICS_OVERLAY_ID ||
          target.id === 'ytm-framer-tab-pill' ||
          target.closest?.(`#${SIDE_LYRICS_HOST_ID}, #${LYRICS_OVERLAY_ID}, #movie_player, ytmusic-player-bar`)
        ) {
          continue;
        }
        if (playerPage && !playerPage.contains(target) && target !== playerPage && m.type === 'attributes') {
          continue;
        }
        scheduleLyricsHijackEvaluation();
        break;
      }
    });

    const observeTarget = document.querySelector('ytmusic-player-page') || document.body;
    nativeLyricsTabObserver.observe(observeTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'aria-selected', 'page-type', 'disabled', 'aria-disabled', 'selected']
    });
  }

  // ===========================================================================
  // 10. UNIFIED LYRICS RENDERER (HIJACKED SIDE PANEL + FULLSCREEN OVERLAY)
  // ===========================================================================

  function ensureLyricsOverlayDOM() {
    let overlay = document.getElementById(LYRICS_OVERLAY_ID);
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = LYRICS_OVERLAY_ID;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Fullscreen Synced Lyrics');
    const lyrApp = window.__retuneLyricsAppearance || {};
    overlay.setAttribute('data-lyrics-surface-mode', lyrApp.surfaceMode || 'canvas');
    overlay.setAttribute('data-lyrics-bg-mode', lyrApp.bgMode || 'solid');

    const ambientBg = document.createElement('div');
    ambientBg.className = 'ytm-lyrics-ambient-bg';

    const header = document.createElement('div');
    header.className = 'ytm-lyrics-header';

    const metaWrap = document.createElement('div');
    metaWrap.className = 'ytm-lyrics-track-meta';

    const artImg = document.createElement('img');
    artImg.className = 'ytm-lyrics-art';
    artImg.alt = '';

    const titlesWrap = document.createElement('div');
    const songTitle = document.createElement('div');
    songTitle.className = 'ytm-lyrics-song-title';
    songTitle.textContent = 'No Track Playing';

    const songArtist = document.createElement('div');
    songArtist.className = 'ytm-lyrics-song-artist';
    songArtist.textContent = 'YouTube Music · LRCLIB';

    titlesWrap.appendChild(songTitle);
    titlesWrap.appendChild(songArtist);
    metaWrap.appendChild(artImg);
    metaWrap.appendChild(titlesWrap);

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'ytm-lyrics-header-actions';

    const modeSwitchWrap = document.createElement('div');
    modeSwitchWrap.className = 'ytm-lyrics-mode-switch';
    const curMode = lyrApp.surfaceMode || 'canvas';
    for (const [mId, mLabel] of [['canvas', 'Canvas'], ['immersive', 'Immersive'], ['fullscreen', 'Fullscreen']]) {
      const mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = `ytm-lyrics-surface-btn${curMode === mId ? ' is-active' : ''}`;
      mBtn.dataset.surfaceMode = mId;
      mBtn.textContent = mLabel;
      mBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        overlay.setAttribute('data-lyrics-surface-mode', mId);
        modeSwitchWrap.querySelectorAll('.ytm-lyrics-surface-btn').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.surfaceMode === mId);
        });
        const fsBar = overlay.querySelector('.ytm-lyrics-fs-transport');
        if (fsBar) fsBar.classList.toggle('hidden', mId !== 'fullscreen');
        if (mId === 'fullscreen') {
          overlay.requestFullscreen?.().catch(() => {});
        } else if (document.fullscreenElement === overlay) {
          document.exitFullscreen?.().catch(() => {});
        }
      });
      modeSwitchWrap.appendChild(mBtn);
    }
    actionsWrap.appendChild(modeSwitchWrap);

    const resyncBtn = document.createElement('button');
    resyncBtn.type = 'button';
    resyncBtn.className = 'ytm-cyber-mini-btn';
    resyncBtn.textContent = 'Resync';
    resyncBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      refreshTrackAndLyrics(true);
      showCyberToast('Resyncing LRCLIB Lyrics...');
    });

    const manualSearchBtn = document.createElement('button');
    manualSearchBtn.type = 'button';
    manualSearchBtn.className = 'ytm-cyber-mini-btn';
    manualSearchBtn.textContent = 'Manual Search';
    manualSearchBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (lyricsMode === 'search') {
        refreshTrackAndLyrics(true);
      } else {
        lastManualSearchQuery = `${currentTrackMeta.title} ${currentTrackMeta.artist}`.trim();
        enterManualSearchMode('Search LRCLIB manually to bind synced lyrics to this track:');
        if (lastManualSearchResults.length === 0 && lastManualSearchQuery) {
          executeManualLrclibSearch(lastManualSearchQuery);
        }
      }
    });

    const badge = document.createElement('span');
    badge.className = 'ytm-lyrics-mode-badge';
    badge.textContent = 'LRCLIB SYNC';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ytm-lyrics-close-btn';
    closeBtn.setAttribute('aria-label', 'Close Fullscreen Lyrics (Esc)');

    const closeSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    closeSvg.setAttribute('viewBox', '0 0 24 24');
    const closePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    closePath.setAttribute('d', 'M18 6L6 18M6 6l12 12');
    closePath.setAttribute('stroke-linecap', 'round');
    closePath.setAttribute('stroke-linejoin', 'round');
    closeSvg.appendChild(closePath);
    closeBtn.appendChild(closeSvg);

    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleLyricsOverlay(false);
    });

    const contributeBtn = document.createElement('button');
    contributeBtn.type = 'button';
    contributeBtn.className = 'ytm-cyber-mini-btn';
    contributeBtn.textContent = 'Contribute';
    contributeBtn.title = 'Edit, time-sync & publish lyrics to LRCLIB';
    contributeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openLrclibContributeModal();
    });

    const syllableOverlayBtn = document.createElement('button');
    syllableOverlayBtn.type = 'button';
    syllableOverlayBtn.className = 'ytm-cyber-mini-btn ytm-syllable-sync-btn';
    syllableOverlayBtn.textContent = formatSyllableButtonLabel();
    syllableOverlayBtn.addEventListener('click', handleSyllableButtonClick);

    const sourceOverlayBtn = document.createElement('button');
    sourceOverlayBtn.type = 'button';
    sourceOverlayBtn.className = 'ytm-cyber-mini-btn rt-lyrics-source-btn';
    sourceOverlayBtn.textContent = 'Source ▾';
    sourceOverlayBtn.title = 'Search LRCLIB, compare versions, paste/import, or switch lyrics source';
    sourceOverlayBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openLyricsSourceSelector(sourceOverlayBtn);
    });

    actionsWrap.appendChild(sourceOverlayBtn);
    const fsOffsetCtrl = window.__retuneLyricsOffset?.createOffsetControl?.({ compact: true });
    if (fsOffsetCtrl) actionsWrap.appendChild(fsOffsetCtrl);
    actionsWrap.appendChild(syllableOverlayBtn);
    actionsWrap.appendChild(resyncBtn);
    actionsWrap.appendChild(manualSearchBtn);
    actionsWrap.appendChild(contributeBtn);
    actionsWrap.appendChild(badge);
    actionsWrap.appendChild(closeBtn);

    header.appendChild(metaWrap);
    header.appendChild(actionsWrap);

    const viewport = document.createElement('div');
    viewport.className = 'ytm-lyrics-scroll-viewport';

    const fsTransport = document.createElement('div');
    fsTransport.className = `ytm-lyrics-fs-transport${(overlay.getAttribute('data-lyrics-surface-mode') || 'canvas') === 'fullscreen' ? '' : ' hidden'}`;
    for (const [act, label] of [['prev', 'Prev'], ['playPause', 'Play / Pause'], ['next', 'Next']]) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.className = 'ytm-cyber-mini-btn';
      tb.textContent = label;
      tb.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.__retuneMediaSession?.dispatchCommand?.(act);
      });
      fsTransport.appendChild(tb);
    }
    const exitFsBtn = document.createElement('button');
    exitFsBtn.type = 'button';
    exitFsBtn.className = 'ytm-cyber-mini-btn';
    exitFsBtn.textContent = 'Exit Fullscreen';
    exitFsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (document.fullscreenElement === overlay) document.exitFullscreen?.().catch(() => {});
      overlay.setAttribute('data-lyrics-surface-mode', 'canvas');
      fsTransport.classList.add('hidden');
      overlay.querySelectorAll('.ytm-lyrics-surface-btn').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.surfaceMode === 'canvas');
      });
    });
    fsTransport.appendChild(exitFsBtn);

    overlay.appendChild(ambientBg);
    overlay.appendChild(header);
    overlay.appendChild(viewport);
    overlay.appendChild(fsTransport);

    document.body.appendChild(overlay);
    ensureLyricsViewportScrollAssist(viewport, null);
    ensureVisualizerCanvases();
    return overlay;
  }

  let isLrclibContributeOpen = false;
  let contributeLines = []; // [{ time: number | null, text: string, words?: [{ time: number | null, text: string }] }]
  let contributeCursorIndex = 0;
  let contributeWordCursor = { lineIdx: 0, wordIdx: 0 };
  let contributeTabMode = 'sync'; // 'sync' | 'words' | 'text'

  function formatWordLrcTimestamp(sec) {
    const clamped = Math.max(0, Number(sec) || 0);
    const mins = Math.floor(clamped / 60);
    const secs = Math.floor(clamped % 60);
    const hundredths = Math.floor((clamped - Math.floor(clamped)) * 100);
    return `<${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}>`;
  }

  function formatLrcTimestamp(sec) {
    const clamped = Math.max(0, Number(sec) || 0);
    const mins = Math.floor(clamped / 60);
    const secs = Math.floor(clamped % 60);
    const hundredths = Math.floor((clamped - Math.floor(clamped)) * 100);
    return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}]`;
  }

  function formatCleanTime(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(sec)) return '--:--';
    const clamped = Math.max(0, Number(sec));
    const mins = Math.floor(clamped / 60);
    const secs = Math.floor(clamped % 60);
    const hundredths = Math.floor((clamped - Math.floor(clamped)) * 100);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
  }

  function parseFlexibleTimecode(raw) {
    const str = String(raw || '').trim().replace(/^\[|\]$/g, '');
    if (!str || str === '--:--') return null;
    if (/^\d+(?:\.\d+)?$/.test(str)) {
      const n = Number(str);
      return Number.isFinite(n) ? Math.max(0, n) : null;
    }
    const parts = str.split(':').map((p) => Number(p.trim()));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 2) return Math.max(0, parts[0] * 60 + parts[1]);
    if (parts.length === 3) return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
    return null;
  }

  function ensureLrclibContributeModalDOM() {
    let modal = document.getElementById(LRCLIB_CONTRIBUTE_MODAL_ID);
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = LRCLIB_CONTRIBUTE_MODAL_ID;
    modal.setAttribute('role', 'region');
    modal.setAttribute('aria-label', 'LRCLIB Sync Studio');

    window.__retuneSetHtml?.(modal, `
      <div class="ytm-lrclib-contribute-card">
        <div class="ytm-lastfm-modal-header">
          <div>
            <div class="ytm-fx-title">LRCLIB Sync Studio</div>
            <div class="ytm-fx-subtitle">Sync lines live alongside the video or tag as Music Video</div>
          </div>
          <button type="button" class="ytm-lastfm-close-btn" id="ytm-lrclib-contribute-close" aria-label="Close">✕</button>
        </div>

        <div class="ytm-lrclib-meta-grid">
          <div class="ytm-lastfm-field">
            <label>Track</label>
            <input type="text" id="ytm-lrclib-c-track" placeholder="Song title...">
          </div>
          <div class="ytm-lastfm-field">
            <label>Artist</label>
            <input type="text" id="ytm-lrclib-c-artist" placeholder="Artist...">
          </div>
          <div class="ytm-lastfm-field">
            <label>Album</label>
            <input type="text" id="ytm-lrclib-c-album" placeholder="Album">
          </div>
          <div class="ytm-lastfm-field">
            <label>Sec</label>
            <input type="number" id="ytm-lrclib-c-duration" min="1" step="1" placeholder="180">
          </div>
        </div>

        <label class="ytm-fx-toggle-row">
          <span>Music Video Tag (helps others find MV-specific timings)</span>
          <input type="checkbox" id="ytm-lrclib-c-mv-tag">
        </label>

        <div class="ytm-lrclib-sync-toolbar">
          <div class="ytm-lrclib-sync-group">
            <button type="button" class="ytm-fx-chip is-active" id="ytm-lrclib-c-tab-sync">Sync Lines</button>
            <button type="button" class="ytm-fx-chip" id="ytm-lrclib-c-tab-words">Sync Words</button>
            <button type="button" class="ytm-fx-chip" id="ytm-lrclib-c-tab-text">Edit Text</button>
          </div>
          <div class="ytm-lrclib-sync-group" id="ytm-lrclib-c-sync-controls">
            <button type="button" class="ytm-fx-chip is-active" id="ytm-lrclib-c-stamp">Sync Line</button>
            <button type="button" class="ytm-fx-chip" id="ytm-lrclib-c-from-cursor" title="When ON, Push/Align/Nudge only affect the selected line and everything after it">From Selected ↓</button>
            <button type="button" class="ytm-fx-chip" id="ytm-lrclib-c-align-now" title="Shift lyrics so the 1st (or selected) synced line starts at the current playback time">Align 1st to Now</button>
            <input type="number" step="0.5" class="ytm-mm-offset-input" id="ytm-lrclib-c-push-sec" value="20" title="Seconds to delay/push lyrics">
            <button type="button" class="ytm-fx-chip" id="ytm-lrclib-c-push-btn" title="Delay/push lyrics by the entered seconds">Push s</button>
            <button type="button" class="ytm-fx-chip" data-shift="-1">-1s</button>
            <button type="button" class="ytm-fx-chip" data-shift="-0.25">-0.25s</button>
            <button type="button" class="ytm-fx-chip" data-shift="0.25">+0.25s</button>
            <button type="button" class="ytm-fx-chip" data-shift="1">+1s</button>
          </div>
        </div>

        <div class="ytm-mm-lines-list" id="ytm-lrclib-c-lines-list"></div>
        <textarea class="ytm-lrclib-editor-textarea" id="ytm-lrclib-c-textarea" style="display:none;" placeholder="Paste or edit plain lyrics (one line per lyric)..."></textarea>

        <div class="ytm-lastfm-modal-footer">
          <div class="ytm-lrclib-contribute-status" id="ytm-lrclib-c-status">Ready to sync.</div>
          <div class="ytm-lrclib-sync-group">
            <button type="button" class="ytm-cyber-mini-btn" id="ytm-lrclib-c-apply-local">Apply Locally</button>
            <button type="button" class="ytm-manual-search-submit" id="ytm-lrclib-c-publish">Publish</button>
          </div>
        </div>
      </div>
    `);

    const trackInput = modal.querySelector('#ytm-lrclib-c-track');
    const artistInput = modal.querySelector('#ytm-lrclib-c-artist');
    const albumInput = modal.querySelector('#ytm-lrclib-c-album');
    const durInput = modal.querySelector('#ytm-lrclib-c-duration');
    const mvCheck = modal.querySelector('#ytm-lrclib-c-mv-tag');
    const linesListEl = modal.querySelector('#ytm-lrclib-c-lines-list');
    const textarea = modal.querySelector('#ytm-lrclib-c-textarea');
    const syncControlsEl = modal.querySelector('#ytm-lrclib-c-sync-controls');
    const tabSyncBtn = modal.querySelector('#ytm-lrclib-c-tab-sync');
    const tabWordsBtn = modal.querySelector('#ytm-lrclib-c-tab-words');
    const tabTextBtn = modal.querySelector('#ytm-lrclib-c-tab-text');
    const statusEl = modal.querySelector('#ytm-lrclib-c-status');
    const publishBtn = modal.querySelector('#ytm-lrclib-c-publish');

    const setStatus = (msg, kind = '') => {
      if (!statusEl) return;
      statusEl.textContent = msg;
      statusEl.classList.remove('is-error', 'is-success');
      if (kind === 'error') statusEl.classList.add('is-error');
      if (kind === 'success') statusEl.classList.add('is-success');
    };

    const seekPlayerTo = (sec) => {
      if (!Number.isFinite(sec)) return;
      const clamped = Math.max(0, sec);
      const moviePlayerEl = document.getElementById('movie_player') || querySelectorDeep('#movie_player');
      if (moviePlayerEl && typeof moviePlayerEl.seekTo === 'function') {
        moviePlayerEl.seekTo(clamped, true);
      }
      const v = queryActiveVideoElement();
      if (v) v.currentTime = clamped;
    };

    const renderContributeLines = () => {
      if (!linesListEl) return;
      linesListEl.replaceChildren();

      if (contributeLines.length === 0) {
        contributeLines.push({ time: null, text: '' });
      }
      contributeCursorIndex = Math.max(0, Math.min(contributeCursorIndex, contributeLines.length - 1));

      contributeLines.forEach((line, idx) => {
        const row = document.createElement('div');
        row.className = 'ytm-mm-line-row';
        if (idx === contributeCursorIndex) row.classList.add('is-cursor');

        const timeInput = document.createElement('input');
        timeInput.type = 'text';
        timeInput.className = `ytm-mm-time-pill ${line.time !== null ? 'is-synced' : ''}`.trim();
        timeInput.value = formatCleanTime(line.time);
        timeInput.title = 'Type timecode (mm:ss.xx or seconds) • Enter to apply';
        const commitTimeInput = () => {
          const parsed = parseFlexibleTimecode(timeInput.value);
          line.time = parsed;
          timeInput.value = formatCleanTime(parsed);
          timeInput.classList.toggle('is-synced', parsed !== null);
        };
        timeInput.addEventListener('focus', () => {
          contributeCursorIndex = idx;
          linesListEl.querySelectorAll('.ytm-mm-line-row').forEach((r, i) => {
            r.classList.toggle('is-cursor', i === idx);
          });
          timeInput.select();
        });
        timeInput.addEventListener('blur', commitTimeInput);
        timeInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitTimeInput();
            timeInput.blur();
          }
        });

        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'ytm-mm-mini-btn';
        jumpBtn.textContent = '▶';
        jumpBtn.title = 'Jump playback to this line';
        jumpBtn.addEventListener('click', () => {
          contributeCursorIndex = idx;
          if (line.time !== null) seekPlayerTo(line.time);
          renderContributeLines();
        });

        const nudgeMinus = document.createElement('button');
        nudgeMinus.type = 'button';
        nudgeMinus.className = 'ytm-mm-mini-btn';
        nudgeMinus.textContent = '−';
        nudgeMinus.title = 'Nudge -0.25s';
        nudgeMinus.addEventListener('click', () => {
          line.time = Math.max(0, (line.time ?? 0) - 0.25);
          renderContributeLines();
        });

        const nudgePlus = document.createElement('button');
        nudgePlus.type = 'button';
        nudgePlus.className = 'ytm-mm-mini-btn';
        nudgePlus.textContent = '+';
        nudgePlus.title = 'Nudge +0.25s';
        nudgePlus.addEventListener('click', () => {
          line.time = (line.time ?? 0) + 0.25;
          renderContributeLines();
        });

        const textInput = document.createElement('input');
        textInput.type = 'text';
        textInput.className = 'ytm-mm-line-input';
        textInput.value = line.text;
        textInput.placeholder = 'Lyric line...';
        textInput.addEventListener('focus', () => {
          contributeCursorIndex = idx;
          linesListEl.querySelectorAll('.ytm-mm-line-row').forEach((r, i) => {
            r.classList.toggle('is-cursor', i === idx);
          });
        });
        textInput.addEventListener('input', () => {
          line.text = textInput.value;
        });

        const syncRowBtn = document.createElement('button');
        syncRowBtn.type = 'button';
        syncRowBtn.className = 'ytm-mm-mini-btn ytm-mm-sync-btn';
        syncRowBtn.textContent = 'Sync Now';
        syncRowBtn.title = 'Sync this line to current playback timecode & advance';
        syncRowBtn.addEventListener('click', () => {
          const live = getLivePlaybackState();
          line.time = Math.max(0, live.currentTime);
          contributeCursorIndex = Math.min(contributeLines.length - 1, idx + 1);
          renderContributeLines();
          linesListEl.children[contributeCursorIndex]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          setStatus(`Synced line ${idx + 1} at ${formatCleanTime(line.time)}`);
        });

        const addRowBtn = document.createElement('button');
        addRowBtn.type = 'button';
        addRowBtn.className = 'ytm-mm-mini-btn';
        addRowBtn.textContent = '+';
        addRowBtn.title = 'Insert line below (for spoken/skit transcription)';
        addRowBtn.addEventListener('click', () => {
          contributeLines.splice(idx + 1, 0, { time: null, text: '' });
          contributeCursorIndex = idx + 1;
          renderContributeLines();
          linesListEl.children[contributeCursorIndex]?.querySelector('.ytm-mm-line-input')?.focus();
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ytm-mm-mini-btn';
        delBtn.textContent = '×';
        delBtn.title = 'Remove line';
        delBtn.addEventListener('click', () => {
          contributeLines.splice(idx, 1);
          renderContributeLines();
        });

        row.appendChild(timeInput);
        row.appendChild(jumpBtn);
        row.appendChild(nudgeMinus);
        row.appendChild(nudgePlus);
        row.appendChild(textInput);
        row.appendChild(syncRowBtn);
        row.appendChild(addRowBtn);
        row.appendChild(delBtn);
        linesListEl.appendChild(row);
      });
    };

    const ensureLineWords = (line) => {
      const tokens = (line.text || '').trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0) {
        line.words = [];
        return line.words;
      }
      if (!Array.isArray(line.words) || line.words.length !== tokens.length) {
        const prev = Array.isArray(line.words) ? line.words : [];
        line.words = tokens.map((tok, wi) => ({
          time: prev[wi]?.text === tok ? prev[wi].time : null,
          text: tok
        }));
      }
      return line.words;
    };

    const advanceWordCursor = () => {
      let { lineIdx, wordIdx } = contributeWordCursor;
      const curWords = contributeLines[lineIdx]?.words || [];
      if (wordIdx + 1 < curWords.length) {
        contributeWordCursor = { lineIdx, wordIdx: wordIdx + 1 };
        return;
      }
      for (let li = lineIdx + 1; li < contributeLines.length; li++) {
        const w = ensureLineWords(contributeLines[li]);
        if (w.length > 0) {
          contributeWordCursor = { lineIdx: li, wordIdx: 0 };
          return;
        }
      }
    };

    const renderWordSyncView = () => {
      if (!linesListEl) return;
      linesListEl.replaceChildren();
      if (contributeLines.length === 0) {
        contributeLines.push({ time: null, text: '', words: [] });
      }
      contributeLines.forEach((line, lIdx) => {
        const words = ensureLineWords(line);
        const card = document.createElement('div');
        card.className = 'ytm-mm-word-line-card';

        const wrap = document.createElement('div');
        wrap.className = 'ytm-mm-words-wrap';
        if (words.length === 0) {
          const empty = document.createElement('span');
          empty.className = 'ytm-lrclib-contribute-status';
          empty.textContent = '(Instrumental / empty line)';
          wrap.appendChild(empty);
        } else {
          words.forEach((w, wIdx) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            const isCursor =
              contributeWordCursor.lineIdx === lIdx && contributeWordCursor.wordIdx === wIdx;
            chip.className = `ytm-mm-word-chip ${w.time !== null ? 'is-word-synced' : ''} ${isCursor ? 'is-word-cursor' : ''}`.trim();
            window.__retuneSetHtml?.(chip, `<span>${w.text.replace(/</g, '&lt;')}</span>${w.time !== null ? `<span class="ytm-mm-word-chip-time">${formatCleanTime(w.time)}</span>` : ''}`);
            chip.title = 'Click to sync this word to current playback time';
            chip.addEventListener('click', () => {
              const live = getLivePlaybackState();
              const t = Math.max(0, live.currentTime);
              w.time = t;
              if (wIdx === 0 || line.time === null) {
                line.time = t;
              }
              contributeCursorIndex = lIdx;
              contributeWordCursor = { lineIdx: lIdx, wordIdx: wIdx };
              advanceWordCursor();
              renderWordSyncView();
              linesListEl.children[contributeWordCursor.lineIdx]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
              setStatus(`Synced "${w.text}" at ${formatCleanTime(t)}`);
            });
            wrap.appendChild(chip);
          });
        }
        card.appendChild(wrap);
        linesListEl.appendChild(card);
      });
    };

    modal._renderContributeLines = () => {
      if (contributeTabMode === 'words') {
        renderWordSyncView();
      } else {
        renderContributeLines();
      }
    };

    const switchTab = (mode) => {
      if (mode === contributeTabMode) return;
      if (contributeTabMode === 'text') {
        const rawLines = (textarea.value || '').split(/\r?\n/);
        contributeLines = rawLines.map((txt, i) => ({
          time: contributeLines[i]?.time ?? null,
          text: txt,
          words: contributeLines[i]?.words || null
        }));
      }
      if (mode === 'text') {
        textarea.value = contributeLines.map((l) => l.text).join('\n');
        linesListEl.style.display = 'none';
        textarea.style.display = 'block';
        syncControlsEl.style.display = 'none';
      } else if (mode === 'words') {
        textarea.style.display = 'none';
        linesListEl.style.display = 'flex';
        syncControlsEl.style.display = 'flex';
        contributeTabMode = mode;
        renderWordSyncView();
      } else {
        textarea.style.display = 'none';
        linesListEl.style.display = 'flex';
        syncControlsEl.style.display = 'flex';
        contributeTabMode = mode;
        renderContributeLines();
      }
      contributeTabMode = mode;
      tabSyncBtn?.classList.toggle('is-active', mode === 'sync');
      tabWordsBtn?.classList.toggle('is-active', mode === 'words');
      tabTextBtn?.classList.toggle('is-active', mode === 'text');
    };

    modal._switchTab = switchTab;
    tabSyncBtn?.addEventListener('click', () => switchTab('sync'));
    tabWordsBtn?.addEventListener('click', () => switchTab('words'));
    tabTextBtn?.addEventListener('click', () => switchTab('text'));

    mvCheck?.addEventListener('change', () => {
      const checked = Boolean(mvCheck.checked);
      const title = (trackInput?.value || '').trim();
      if (checked) {
        if (title && !/\(\s*music\s*video\s*\)|\[\s*music\s*video\s*\]/i.test(title)) {
          trackInput.value = `${title} (Music Video)`;
        }
        if (albumInput && !albumInput.value.trim()) {
          albumInput.value = 'Music Video';
        }
      } else {
        trackInput.value = title.replace(/\s*[\(\[]\s*music\s*video\s*[\)\]]/gi, '').trim();
        if (albumInput && albumInput.value.trim().toLowerCase() === 'music video') {
          albumInput.value = currentTrackMeta.album || '';
        }
      }
    });

    modal.querySelector('#ytm-lrclib-c-stamp')?.addEventListener('click', () => {
      if (contributeTabMode === 'text') switchTab('sync');
      const live = getLivePlaybackState();
      const t = Math.max(0, live.currentTime);
      if (contributeTabMode === 'words') {
        const line = contributeLines[contributeWordCursor.lineIdx];
        const words = line ? ensureLineWords(line) : [];
        const w = words[contributeWordCursor.wordIdx];
        if (!w) return;
        w.time = t;
        if (contributeWordCursor.wordIdx === 0 || line.time === null) {
          line.time = t;
        }
        advanceWordCursor();
        renderWordSyncView();
        linesListEl.children[contributeWordCursor.lineIdx]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        setStatus(`Synced "${w.text}" at ${formatCleanTime(t)}`);
        return;
      }
      const target = contributeLines[contributeCursorIndex];
      if (!target) return;
      target.time = t;
      const stampedIdx = contributeCursorIndex;
      contributeCursorIndex = Math.min(contributeLines.length - 1, contributeCursorIndex + 1);
      renderContributeLines();
      linesListEl.children[contributeCursorIndex]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      setStatus(`Synced line ${stampedIdx + 1} at ${formatCleanTime(target.time)}`);
    });

    let shiftFromCursorOnly = false;
    const fromCursorBtn = modal.querySelector('#ytm-lrclib-c-from-cursor');
    const alignNowBtn = modal.querySelector('#ytm-lrclib-c-align-now');
    fromCursorBtn?.addEventListener('click', () => {
      shiftFromCursorOnly = !shiftFromCursorOnly;
      fromCursorBtn.classList.toggle('is-active', shiftFromCursorOnly);
      if (alignNowBtn) {
        alignNowBtn.textContent = shiftFromCursorOnly ? 'Align Selected to Now' : 'Align 1st to Now';
      }
      setStatus(
        shiftFromCursorOnly
          ? `Scope: delaying from line ${contributeCursorIndex + 1} onward`
          : 'Scope: shifting all synced lines'
      );
    });

    const shiftSyncedLines = (delta) => {
      const startIdx = shiftFromCursorOnly ? contributeCursorIndex : 0;
      let shiftedCount = 0;
      contributeLines.forEach((l, i) => {
        if (i >= startIdx) {
          if (l.time !== null) {
            l.time = Math.max(0, l.time + delta);
            shiftedCount++;
          }
          if (Array.isArray(l.words)) {
            l.words.forEach((w) => {
              if (w.time !== null) w.time = Math.max(0, w.time + delta);
            });
          }
        }
      });
      modal._renderContributeLines?.();
      setStatus(
        shiftedCount > 0
          ? `Shifted ${shiftedCount} line${shiftedCount === 1 ? '' : 's'} ${shiftFromCursorOnly ? `(from #${startIdx + 1} ↓) ` : ''}by ${delta >= 0 ? '+' : ''}${delta.toFixed(2)}s`
          : 'No synced lines in target range.'
      );
    };

    alignNowBtn?.addEventListener('click', () => {
      if (contributeTabMode !== 'sync') switchTab('sync');
      const startIdx = shiftFromCursorOnly ? contributeCursorIndex : 0;
      const anchorLine = contributeLines.slice(startIdx).find((l) => l.time !== null);
      if (!anchorLine) {
        setStatus('Sync or type a timecode on the target line first.', 'error');
        return;
      }
      const live = getLivePlaybackState();
      const delta = live.currentTime - anchorLine.time;
      shiftSyncedLines(delta);
      setStatus(
        `Aligned ${shiftFromCursorOnly ? `line #${startIdx + 1}+` : '1st lyric'} to ${formatCleanTime(live.currentTime)} (${delta >= 0 ? '+' : ''}${delta.toFixed(2)}s)`,
        'success'
      );
    });

    modal.querySelector('#ytm-lrclib-c-push-btn')?.addEventListener('click', () => {
      if (contributeTabMode !== 'sync') switchTab('sync');
      const pushInput = modal.querySelector('#ytm-lrclib-c-push-sec');
      const delta = parseFloat(pushInput?.value || '0');
      if (!Number.isFinite(delta) || delta === 0) return;
      shiftSyncedLines(delta);
    });

    modal.querySelectorAll('[data-shift]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = parseFloat(btn.dataset.shift) || 0;
        shiftSyncedLines(delta);
      });
    });

    const buildPayloadFromEditor = () => {
      if (contributeTabMode === 'text') {
        const rawLines = (textarea.value || '').split(/\r?\n/);
        contributeLines = rawLines.map((txt, i) => ({
          time: contributeLines[i]?.time ?? null,
          text: txt
        }));
      }
      const cleanLines = contributeLines.filter((l) => l.text.trim().length > 0 || l.time !== null);
      const plainLyrics = cleanLines.map((l) => l.text.trim()).join('\n').trim();
      const timedLinesWithWords = cleanLines
        .filter((l) => l.time !== null && l.text.trim().length > 0)
        .sort((a, b) => a.time - b.time);
      const syncedLines = timedLinesWithWords
        .map((l) => `${formatLrcTimestamp(l.time)} ${l.text.trim()}`);
      const syncedLyrics = syncedLines.join('\n').trim();
      const hasAnyWordTiming = timedLinesWithWords.some((l) => Array.isArray(l.words) && l.words.some((w) => w.time !== null));
      let lyricsfile = '';
      if (hasAnyWordTiming) {
        const q = (s) => `'${String(s || '').replace(/'/g, "''")}'`;
        const yf = [
          "version: '1.0'",
          'metadata:',
          `  title: ${q((trackInput?.value || '').trim())}`,
          `  artist: ${q((artistInput?.value || '').trim())}`,
          `  duration_ms: ${Math.max(1000, Math.round((Number(durInput?.value) || 0) * 1000))}`,
          '  instrumental: false',
          'lines:'
        ];
        timedLinesWithWords.forEach((l, idx) => {
          const sMs = Math.max(0, Math.round(l.time * 1000));
          const next = timedLinesWithWords[idx + 1];
          const eMs = next ? Math.max(sMs + 200, Math.round(next.time * 1000)) : sMs + 3500;
          yf.push(`- text: ${q(l.text.trim())}`, `  start_ms: ${sMs}`, `  end_ms: ${eMs}`);
          if (Array.isArray(l.words) && l.words.some((w) => w.time !== null)) {
            yf.push('  words:');
            l.words.forEach((w, wi) => {
              const ws = Math.max(sMs, Math.round((w.time != null ? w.time : l.time) * 1000));
              const nw = l.words[wi + 1];
              const we = nw && nw.time != null ? Math.max(ws + 40, Math.round(nw.time * 1000)) : Math.max(ws + 120, eMs);
              const suf = wi < l.words.length - 1 ? ' ' : '';
              yf.push(`  - text: ${q(`${w.text}${suf}`)}`, `    start_ms: ${ws}`, `    end_ms: ${we}`);
            });
          }
        });
        lyricsfile = yf.join('\n');
      }

      return {
        trackName: (trackInput?.value || '').trim(),
        artistName: (artistInput?.value || '').trim(),
        albumName: (albumInput?.value || '').trim(),
        duration: Math.max(1, Math.round(Number(durInput?.value) || 0)),
        plainLyrics,
        syncedLyrics,
        ...(lyricsfile ? { lyricsfile } : {})
      };
    };

    const applyLocally = async (payload) => {
      const meta = getNowPlayingMeta();
      await writeLrclibCache(
        meta.trackId || currentTrackMeta.trackId,
        meta.title || payload.trackName,
        meta.artist || payload.artistName,
        {
          syncedLyrics: payload.syncedLyrics || null,
          plainLyrics: payload.plainLyrics || null,
          lyricsfile: payload.lyricsfile || null,
          trackName: payload.trackName,
          artistName: payload.artistName,
          albumName: payload.albumName
        }
      );
      applyLyricsPayloadToEngine(
        { ...payload, provenance: 'user-manual', source: 'manual-studio' },
        'CUSTOM SYNC',
        { explicitOverride: true }
      );
    };

    modal.querySelector('#ytm-lrclib-c-apply-local')?.addEventListener('click', async () => {
      const payload = buildPayloadFromEditor();
      if (!payload.plainLyrics && !payload.syncedLyrics) {
        setStatus('Add some lyrics first.', 'error');
        return;
      }
      await applyLocally(payload);
      setStatus('Applied locally!', 'success');
      showCyberToast('Custom lyrics applied locally');
    });

    publishBtn?.addEventListener('click', async () => {
      const payload = buildPayloadFromEditor();
      if (!payload.trackName || !payload.artistName || (!payload.plainLyrics && !payload.syncedLyrics)) {
        setStatus('Track, Artist, and Lyrics are required.', 'error');
        return;
      }
      publishBtn.disabled = true;
      setStatus('Publishing to LRCLIB...');
      try {
        await applyLocally(payload);
        if (isDesktopEnvironment() && typeof window.ytmCyberDesktop.lrclibPublish === 'function') {
          const res = await window.ytmCyberDesktop.lrclibPublish(payload);
          if (res?.ok) {
            setStatus('Published to LRCLIB! Thank you.', 'success');
            showCyberToast('Published lyrics to LRCLIB!');
          } else {
            setStatus(res?.error || 'Publish failed.', 'error');
          }
        } else {
          setStatus('Desktop IPC unavailable for LRCLIB publish.', 'error');
        }
      } finally {
        publishBtn.disabled = false;
      }
    });

    modal.querySelector('#ytm-lrclib-contribute-close')?.addEventListener('click', closeLrclibContributeModal);
    document.body.appendChild(modal);
    return modal;
  }

  function openLrclibContributeModal() {
    const modal = ensureLrclibContributeModalDOM();
    const meta = getNowPlayingMeta();
    const liveState = getLivePlaybackState();

    const trackInput = modal.querySelector('#ytm-lrclib-c-track');
    const artistInput = modal.querySelector('#ytm-lrclib-c-artist');
    const albumInput = modal.querySelector('#ytm-lrclib-c-album');
    const durInput = modal.querySelector('#ytm-lrclib-c-duration');
    const mvCheck = modal.querySelector('#ytm-lrclib-c-mv-tag');
    const statusEl = modal.querySelector('#ytm-lrclib-c-status');

    const isVideo = meta.mediaType === 'video';
    let initialTitle = meta.title || currentTrackMeta.title || '';
    if (isVideo && initialTitle && !/\(\s*music\s*video\s*\)|\[\s*music\s*video\s*\]/i.test(initialTitle)) {
      initialTitle = `${initialTitle} (Music Video)`;
    }

    if (trackInput) trackInput.value = initialTitle;
    if (artistInput) artistInput.value = extractPrimaryArtistName(meta.artist || currentTrackMeta.artist || '');
    if (albumInput) albumInput.value = meta.album || (isVideo ? 'Music Video' : '');
    if (durInput) durInput.value = String(Math.max(1, Math.round(meta.duration || liveState.duration || 180)));
    if (mvCheck) mvCheck.checked = isVideo;

    if (parsedLrcLines.length > 0) {
      contributeLines = parsedLrcLines.map((l) => ({
        time: l.time,
        text: l.text,
        words: l.words ? l.words.map((w) => ({ ...w })) : null
      }));
    } else if (plainLyricsText) {
      contributeLines = plainLyricsText.split(/\r?\n/).map((txt) => ({ time: null, text: txt, words: null }));
    } else {
      contributeLines = [{ time: null, text: '', words: null }];
    }
    contributeCursorIndex = 0;
    contributeWordCursor = { lineIdx: 0, wordIdx: 0 };

    if (contributeTabMode === 'text') {
      modal._switchTab?.('sync');
    } else {
      modal._renderContributeLines?.();
    }

    if (statusEl) {
      statusEl.textContent = parsedLrcLines.length > 0
        ? 'Loaded found synced lyrics — click Sync Line or nudge times.'
        : plainLyricsText
          ? 'Loaded found plain lyrics — tap Sync Line as it plays.'
          : 'Switch to Edit Text to paste lyrics, then Sync Lines!';
      statusEl.classList.remove('is-error', 'is-success');
    }

    isLrclibContributeOpen = true;
    modal.classList.add('is-open');
  }

  function closeLrclibContributeModal() {
    isLrclibContributeOpen = false;
    document.getElementById(LRCLIB_CONTRIBUTE_MODAL_ID)?.classList.remove('is-open');
  }

  function updateLyricsOverlayHeader(precomputedMeta = null) {
    const overlay = ensureLyricsOverlayDOM();
    const meta = precomputedMeta || getNowPlayingMeta();
    currentTrackMeta = meta;

    const titleNode = overlay.querySelector('.ytm-lyrics-song-title');
    const artistNode = overlay.querySelector('.ytm-lyrics-song-artist');
    const artNode = overlay.querySelector('.ytm-lyrics-art');
    const ambientNode = overlay.querySelector('.ytm-lyrics-ambient-bg');

    setTextIfChanged(titleNode, meta.title || 'Unknown Track');
    setTextIfChanged(artistNode, meta.artist || 'YouTube Music');

    if (artNode) {
      if (meta.artwork) {
        if (artNode.getAttribute('src') !== meta.artwork) {
          artNode.src = meta.artwork;
        }
        if (artNode.style.display !== 'block') artNode.style.display = 'block';
      } else if (artNode.style.display !== 'none') {
        artNode.style.display = 'none';
      }
    }

    if (ambientNode) {
      const usePreblurred =
        meta.artwork &&
        preblurredWallpaperCache.rawUrl === meta.artwork &&
        preblurredWallpaperCache.dataUrl;
      const effectiveBgUrl = usePreblurred ? preblurredWallpaperCache.dataUrl : meta.artwork;
      const nextBg = effectiveBgUrl ? `url("${effectiveBgUrl}")` : 'none';
      if (ambientNode.style.backgroundImage !== nextBg) {
        ambientNode.style.backgroundImage = nextBg;
      }
      if (usePreblurred && preblurredWallpaperCache.preblurred) {
        ambientNode.setAttribute('data-preblurred', 'true');
      } else {
        ambientNode.removeAttribute('data-preblurred');
      }
    }

    const sideHost =
      document.getElementById(SIDE_LYRICS_HOST_ID) || querySelectorDeep(`#${SIDE_LYRICS_HOST_ID}`);
    if (sideHost) {
      const miniTitle = sideHost.querySelector('.ytm-side-lyrics-mini-title');
      const miniArtist = sideHost.querySelector('.ytm-side-lyrics-mini-artist');
      const miniArt = sideHost.querySelector('.ytm-side-lyrics-mini-art');
      setTextIfChanged(miniTitle, meta.title || 'Unknown Track');
      setTextIfChanged(miniArtist, meta.artist || 'YouTube Music');
      if (miniArt) {
        if (meta.artwork) {
          if (miniArt.getAttribute('src') !== meta.artwork) {
            miniArt.src = meta.artwork;
          }
          if (miniArt.style.display !== 'block') miniArt.style.display = 'block';
        } else if (miniArt.style.display !== 'none') {
          miniArt.style.display = 'none';
        }
      }
    }
  }

  function applyLyricLineDepthClasses(node, idx, activeIdx) {
    node.classList.remove('is-past', 'is-prev', 'is-active', 'is-next', 'is-upcoming');
    if (activeIdx < 0) {
      node.classList.add('is-upcoming');
      return;
    }
    if (idx === activeIdx) {
      node.classList.add('is-active');
    } else if (idx === activeIdx - 1) {
      node.classList.add('is-prev');
    } else if (idx < activeIdx - 1) {
      node.classList.add('is-past');
    } else if (idx === activeIdx + 1) {
      node.classList.add('is-next');
    } else {
      node.classList.add('is-upcoming');
    }
  }

  function populateLyricsViewport(viewport, listClassName) {
    if (!viewport) return;
    viewport.replaceChildren();

    if (lyricsMode === 'search') {
      viewport.classList.add('is-manual-search-mode');
      viewport.appendChild(createManualSearchDOM());
      return;
    }

    viewport.classList.remove('is-manual-search-mode');

    if (lyricsMode === 'loading') {
      const box = document.createElement('div');
      box.className = 'ytm-lyrics-static-container';
      const textEl = document.createElement('div');
      textEl.className = 'ytm-lyrics-static-text';
      textEl.textContent = `Fetching synced lyrics from LRCLIB for "${currentTrackMeta.title || 'current track'}"...`;
      box.appendChild(textEl);
      viewport.appendChild(box);
      return;
    }

    if (lyricsMode === 'synced' && parsedLrcLines.length > 0) {
      const list = document.createElement('div');
      list.className = listClassName;

      parsedLrcLines.forEach((entry, index) => {
        const lineEl = document.createElement('div');
        lineEl.className = 'ytm-cyber-lyric-line';
        applyLyricLineDepthClasses(lineEl, index, activeLyricIndex);
        lineEl.dataset.index = String(index);
        lineEl.dataset.time = String(entry.time);
        lineEl.dataset.timeFormatted = formatTimestampForPill(entry.time);
        lineEl.setAttribute('role', 'button');
        lineEl.setAttribute('tabindex', '0');
        lineEl.setAttribute('aria-label', `Seek to ${formatTimestampForPill(entry.time)}: ${entry.text}`);
        if (Array.isArray(entry.words) && entry.words.length > 0) {
          const wordsWrap = document.createElement('span');
          wordsWrap.className = 'ytm-cyber-lyric-line-words';
          entry.words.forEach((w, wi) => {
            const wSpan = document.createElement('span');
            wSpan.className = 'ytm-lyric-word';
            wSpan.dataset.time = String(w.time);
            wSpan.dataset.wordId = String(w.wordId || `line-${index + 1}:w${wi}`);
            wSpan.dataset.timingState = String(w.timingState || entry.timingState || (w.predicted ? 'predicted' : 'verified'));
            const nextW = entry.words[wi + 1];
            const endT = Number(w.endTime) > Number(w.time) ? Number(w.endTime) : (nextW ? Number(nextW.time) : Number(w.time) + 0.35);
            wSpan.dataset.endTime = String(endT);
            wSpan.textContent = w.text;
            wSpan.addEventListener('click', (we) => {
              we.preventDefault();
              we.stopPropagation();
              const targetMs = window.__retuneMediaClock?.computeSeekTargetMs
                ? window.__retuneMediaClock.computeSeekTargetMs(Number(w.time) * 1000)
                : Math.max(0, Math.round(Number(w.time) * 1000));
              const ls = getLivePlaybackState();
              const clamped = ls.duration > 0 ? Math.min(targetMs / 1000, Math.max(0, ls.duration - 0.25)) : targetMs / 1000;
              try {
                const mp = document.getElementById('movie_player') || querySelectorDeep('#movie_player');
                if (mp && typeof mp.seekTo === 'function') mp.seekTo(clamped, true);
              } catch {}
              if (ls.video) {
                try { ls.video.currentTime = clamped; } catch {}
              }
              try { window.__retuneMediaClock?.seekReset?.(clamped * 1000, { exactAudibleTarget: true }); } catch {}
              syncActiveLyricLineToVideoTime(true);
              showCyberToast(`Seeked to "${w.text}" (${formatTimestampForPill(clamped)})`);
            });
            wordsWrap.appendChild(wSpan);
          });
          lineEl.appendChild(wordsWrap);
        } else {
          lineEl.textContent = entry.text;
        }
        if (window.__retuneResonanceParticipantAccents !== false) {
          const aMap = window.__retuneActiveAudioMap;
          const aAnns = Array.isArray(aMap?.annotations) ? aMap.annotations : (Array.isArray(aMap?.segments) ? aMap.segments : []);
          if (aMap && aAnns.length > 0) {
            const tMs = Number(entry.time) * 1000 - (Number(aMap.recording?.offsetMs) || 0);
            const pLookup = new Map((Array.isArray(aMap.participants) ? aMap.participants : []).map((p) => [p.id, p]));
            const seg = aAnns.find((s) => tMs >= Number(s.startMs) && tMs <= Number(s.endMs));
            const part = seg ? pLookup.get(seg.participantId) : null;
            if (part) {
              const pName = part.displayName || part.label || part.id;
              lineEl.classList.add('rt-lyric-has-participant');
              lineEl.style.setProperty('--rt-lyric-participant-color', part.color || '#d8b66a');
              lineEl.title = `${pName} (Approximate interval match)`;
              const pChip = document.createElement('span');
              pChip.className = 'rt-lyric-participant-chip';
              pChip.style.setProperty('--rt-lyric-participant-color', part.color || '#d8b66a');
              pChip.title = 'Approximate interval match';
              pChip.textContent = pName;
              lineEl.appendChild(pChip);
            }
          }
        }

        const swallowPointerEvent = (e) => {
          e.stopPropagation();
        };
        lineEl.addEventListener('mousedown', swallowPointerEvent);
        lineEl.addEventListener('mouseup', swallowPointerEvent);
        lineEl.addEventListener('pointerdown', swallowPointerEvent);
        lineEl.addEventListener('pointerup', swallowPointerEvent);

        lineEl.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();

          // Verify we are synced to the currently playing track before seeking
          const liveMeta = getNowPlayingMeta();
          const liveSig = buildTrackSignature(liveMeta);
          if (liveSig && liveSig !== lastTrackSignature) {
            refreshTrackAndLyrics(true);
            return;
          }

          const liveState = getLivePlaybackState();
          const video = liveState.video;
          const dur = liveState.duration;
          const clampedTime = dur > 0 ? Math.min(entry.time, Math.max(0, dur - 0.25)) : entry.time;

          let seeked = false;
          try {
            const moviePlayerEl = document.getElementById('movie_player') || querySelectorDeep('#movie_player');
            if (moviePlayerEl && typeof moviePlayerEl.seekTo === 'function') {
              moviePlayerEl.seekTo(clampedTime, true);
              seeked = true;
            }
          } catch {
            // Fallback to video.currentTime below
          }
          if (video) {
            try {
              video.currentTime = clampedTime;
              seeked = true;
            } catch {
              // Ignore media seek error
            }
          }
          if (seeked) {
            viewport.dataset.manualBrowse = 'false';
            const resyncBtn = viewport.parentElement?.querySelector('.ytm-lyrics-resync-pill');
            if (resyncBtn) resyncBtn.classList.add('hidden');
            syncActiveLyricLineToVideoTime(true);
            dispatchDiscordPresence(true);
            showCyberToast(`Seeked to ${formatTimestampForPill(clampedTime)}`);
          }
        });

        lineEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            lineEl.click();
          }
        });

        list.appendChild(lineEl);
      });

      viewport.appendChild(list);
      return;
    }

    if (lyricsMode === 'plain' && plainLyricsText) {
      const box = document.createElement('div');
      box.className = 'ytm-lyrics-static-container';

      const textEl = document.createElement('div');
      textEl.className = 'ytm-lyrics-static-text';
      textEl.textContent = plainLyricsText;

      const footer = document.createElement('div');
      footer.className = 'ytm-lyrics-source-footer';
      footer.textContent = 'Source: LRCLIB Authoritative Lyrics Engine';

      box.appendChild(textEl);
      box.appendChild(footer);
      viewport.appendChild(box);
      return;
    }

    viewport.classList.add('is-manual-search-mode');
    viewport.appendChild(createManualSearchDOM());
  }

  function publishLyricsSnapshotEvent() {
    try {
      const payload = {
        mode: lyricsMode,
        synced: lyricsMode === 'synced',
        activeIndex: activeLyricIndex,
        lines: parsedLrcLines.slice(0, 600),
        plainText: plainLyricsText,
        isManualSearchLoading,
        statusMessage: manualSearchStatusMessage,
        results: lastManualSearchResults.slice(0, 20),
        query: lastManualSearchQuery,
        trackMeta: { ...currentTrackMeta },
        sourceLabel: currentLyricsSourceMeta.sourceLabel,
        syncType: currentLyricsSourceMeta.syncType,
        provenance: currentLyricsSourceMeta.provenance,
        externalWordSync: Boolean(currentLyricsSourceMeta.externalWordSync),
        syllable: { ...syllableState }
      };
      window.__retuneLyricsState = payload;
      window.dispatchEvent(new CustomEvent('retune:lyrics-state-changed', { detail: payload }));
    } catch {}
  }

  function renderAllLyricsViews(badgeLabelOverride) {
    const isWordSynced = lyricsMode === 'synced' && hasWordSyncedLyrics();
    const modeLabel = isWordSynced
      ? 'WORD SYNC'
      : badgeLabelOverride ||
        (lyricsMode === 'synced'
          ? 'Synced Lyrics'
          : lyricsMode === 'plain'
            ? 'Plain Lyrics'
            : lyricsMode === 'search'
              ? 'Search Lyrics'
              : 'Lyrics');

    try { updateLyricsOverlayHeader(); } catch {}

    try {
      const overlay = ensureLyricsOverlayDOM();
      const overlayBadge = overlay?.querySelector('.ytm-lyrics-mode-badge');
      if (overlayBadge) {
        overlayBadge.textContent = modeLabel;
        overlayBadge.classList.toggle('is-static', lyricsMode !== 'synced');
        overlayBadge.classList.toggle('is-word-synced', isWordSynced);
      }
      const overlayViewport = overlay?.querySelector('.ytm-lyrics-scroll-viewport');
      populateLyricsViewport(overlayViewport, 'ytm-lyrics-lines-list');
    } catch {}

    try {
      const sideHost = ensureHijackedSideLyricsHost();
      if (sideHost) {
        const sideBadge = sideHost.querySelector('.ytm-side-lyrics-badge');
        if (sideBadge) {
          sideBadge.textContent = modeLabel;
          sideBadge.classList.toggle('is-word-synced', isWordSynced);
        }
        const sideViewport = sideHost.querySelector('.ytm-side-lyrics-viewport');
        populateLyricsViewport(sideViewport, 'ytm-side-lyrics-viewport-list');
      }
    } catch {}

    publishLyricsSnapshotEvent();
    try {
      emitDesktopPlaybackTelemetry(true, 'lyrics-updated');
    } catch {}
  }

  try {
    window.__retuneLrclibEngine = {
      getState: () => ({
        mode: lyricsMode,
        isManualSearchLoading,
        statusMessage: manualSearchStatusMessage,
        query: lastManualSearchQuery,
        resultsCount: lastManualSearchResults.length,
        linesCount: parsedLrcLines.length,
        lyricsFetchSeq,
        manualSearchSeq
      }),
      fetchLyrics: (meta) => fetchLyricsFromLrclib(meta || getNowPlayingMeta()),
      searchManual: (q) => executeManualLrclibSearch(q),
      bindResult: (item) => bindManualSearchResult(item),
      renderViews: (label) => renderAllLyricsViews(label)
    };
  } catch {}

  function ensureLyricsViewportScrollAssist(viewport, lineEl) {
    if (!viewport) return;
    if (!viewport.dataset.manualBound) {
      viewport.dataset.manualBound = 'true';
      let programScroll = false;
      viewport.__markProgramScroll = () => {
        programScroll = true;
        clearTimeout(viewport.__programScrollTimer);
        viewport.__programScrollTimer = setTimeout(() => { programScroll = false; }, 420);
      };
      const markManual = () => {
        if (programScroll) return;
        viewport.dataset.manualBrowse = 'true';
        let pill = viewport.parentElement?.querySelector('.ytm-lyrics-resync-pill');
        if (!pill && viewport.parentElement) {
          pill = document.createElement('button');
          pill.type = 'button';
          pill.className = 'ytm-lyrics-resync-pill';
          pill.setAttribute('aria-label', 'Resume synchronized lyrics');
          pill.textContent = 'Resume Sync';
          pill.addEventListener('click', () => {
            viewport.dataset.manualBrowse = 'false';
            pill.classList.add('hidden');
            syncActiveLyricLineToVideoTime(true);
          });
          viewport.parentElement.appendChild(pill);
        } else if (pill) {
          pill.classList.remove('hidden');
        }
      };
      viewport.addEventListener('wheel', markManual, { passive: true });
      viewport.addEventListener('touchstart', markManual, { passive: true });
    }
    if (viewport.dataset.manualBrowse === 'true') return;
    const viewportHeight = viewport.clientHeight;
    if (viewportHeight <= 0 || !lineEl) return;
    viewport.__markProgramScroll?.();
    const lineTop = lineEl.offsetTop;
    const lineHeight = lineEl.offsetHeight;
    const targetScrollTop = Math.max(0, lineTop - viewportHeight / 2 + lineHeight / 2);
    viewport.scrollTo({
      top: targetScrollTop,
      behavior: 'smooth'
    });
  }

  function centerActiveLineInViewport(viewport, lineEl) {
    ensureLyricsViewportScrollAssist(viewport, lineEl);
  }

  function syncActiveLyricLineToVideoTime(forceScroll = false) {
    if (lyricsMode !== 'synced' || parsedLrcLines.length === 0) return;
    const liveState = getLivePlaybackState();
    const audibleMs = window.__retuneMediaClock?.nowAudibleMs?.();
    const currentTime = Number.isFinite(audibleMs) ? audibleMs / 1000 : liveState.currentTime;

    let newIndex = -1;
    let low = 0;
    let high = parsedLrcLines.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      if (parsedLrcLines[mid].time <= currentTime) {
        newIndex = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const hasWords = hasWordSyncedLyrics();
    const lineChanged = newIndex !== activeLyricIndex;
    if (!lineChanged && !forceScroll && !hasWords) return;
    activeLyricIndex = newIndex;

    const updateWordsInLine = (lineNode) => {
      if (!lineNode || !hasWords) return;
      let cache = lineNode.__rtWordCache;
      if (!cache || !cache.spans.length || !cache.spans[0].isConnected) {
        const spans = Array.from(lineNode.querySelectorAll('.ytm-lyric-word'));
        cache = {
          spans,
          times: spans.map((el) => ({
            s: Number(el.dataset.time),
            e: Number(el.dataset.endTime) || (Number(el.dataset.time) + 0.35),
            st: -1,
            pct: -1
          }))
        };
        lineNode.__rtWordCache = cache;
      }
      const { spans, times } = cache;
      if (spans.length === 0) return;
      let activeWordIdx = -1;
      for (let i = 0; i < times.length; i++) {
        const wt = times[i].s;
        if (Number.isFinite(wt) && wt <= currentTime) activeWordIdx = i;
      }
      for (let i = 0; i < times.length; i++) {
        const meta = times[i];
        const isPast = i < activeWordIdx || (Number.isFinite(meta.e) && currentTime >= meta.e);
        const isCur = i === activeWordIdx && !isPast;
        const nextSt = isPast ? 2 : (isCur ? 1 : 0);
        const pct = isPast ? 100 : isCur ? Math.max(0, Math.min(100, Math.round(((currentTime - meta.s) / Math.max(0.05, meta.e - meta.s)) * 100))) : 0;
        if (meta.st !== nextSt) {
          spans[i].classList.toggle('is-word-past', isPast);
          spans[i].classList.toggle('is-word-active', isCur);
          meta.st = nextSt;
        }
        if (meta.pct !== pct) {
          spans[i].style.setProperty('--rt-word-progress', `${pct}%`);
          meta.pct = pct;
        }
      }
    };

    const overlay = document.getElementById(LYRICS_OVERLAY_ID);
    if (overlay) {
      const overlayViewport = overlay.querySelector('.ytm-lyrics-scroll-viewport');
      const overlayLines = overlayViewport?.querySelectorAll('.ytm-cyber-lyric-line');
      if (overlayLines && overlayLines.length > 0) {
        let activeOverlayEl = null;
        overlayLines.forEach((node, idx) => {
          if (lineChanged || forceScroll) {
            applyLyricLineDepthClasses(node, idx, activeLyricIndex);
          }
          if (idx === activeLyricIndex) {
            activeOverlayEl = node;
            updateWordsInLine(node);
          }
        });
        if (isLyricsOverlayOpen && (lineChanged || forceScroll)) {
          if (activeOverlayEl) {
            centerActiveLineInViewport(overlayViewport, activeOverlayEl);
          } else if (activeLyricIndex < 0) {
            overlayViewport.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }
      }
    }

    const sideHost =
      document.getElementById(SIDE_LYRICS_HOST_ID) || querySelectorDeep(`#${SIDE_LYRICS_HOST_ID}`);
    if (sideHost) {
      const sideViewport = sideHost.querySelector('.ytm-side-lyrics-viewport');
      const sideLines = sideViewport?.querySelectorAll('.ytm-cyber-lyric-line');
      if (sideLines && sideLines.length > 0) {
        let activeSideEl = null;
        sideLines.forEach((node, idx) => {
          if (lineChanged || forceScroll) {
            applyLyricLineDepthClasses(node, idx, activeLyricIndex);
          }
          if (idx === activeLyricIndex) {
            activeSideEl = node;
            updateWordsInLine(node);
          }
        });
        if (isNativeLyricsTabActive && (lineChanged || forceScroll)) {
          if (activeSideEl) {
            centerActiveLineInViewport(sideViewport, activeSideEl);
          } else if (activeLyricIndex < 0) {
            sideViewport.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }
      }
    }
  }

  function refreshTrackAndLyrics(force = false, precomputedMeta = null) {
    const meta = precomputedMeta || getNowPlayingMeta();
    const signature = buildTrackSignature(meta);
    if (!meta.title || !signature) return;

    if (!force && signature === lastTrackSignature) {
      // If trackId, artwork, or duration resolved shortly after the initial title transition
      // within the same media generation, update currentTrackMeta and re-sync headers & RPC.
      let metaEnriched = false;
      if (meta.trackId && meta.trackId !== currentTrackMeta.trackId) {
        currentTrackMeta.trackId = meta.trackId;
        lastFetchedTrackId = meta.trackId;
        metaEnriched = true;
      }
      if (meta.artwork !== currentTrackMeta.artwork) {
        currentTrackMeta.artwork = meta.artwork;
        metaEnriched = true;
      }
      if (meta.duration > 0 && currentTrackMeta.duration === 0) {
        currentTrackMeta.duration = meta.duration;
        metaEnriched = true;
      }
      if (metaEnriched) {
        updateLyricsOverlayHeader(meta);
        dispatchDiscordPresence(true, '', meta);
      }
      return;
    }

    lastTrackSignature = signature;
    lastTrackChangeTimestamp = Date.now();
    lastFetchedTrackId = meta.trackId || '';
    currentTrackMeta = { ...meta };
    lastManualSearchQuery = `${cleanTrackTitleForLrclib(meta.title) || meta.title} ${extractPrimaryArtistName(meta.artist) || meta.artist}`.trim();
    lastManualSearchResults = [];

    // Immediately purge previous song's lyrics state and reset scroll position
    parsedLrcLines = [];
    plainLyricsText = '';
    activeLyricIndex = -1;

    const overlay = document.getElementById(LYRICS_OVERLAY_ID);
    overlay?.querySelector('.ytm-lyrics-scroll-viewport')?.scrollTo({ top: 0, behavior: 'auto' });
    const sideHost =
      document.getElementById(SIDE_LYRICS_HOST_ID) || querySelectorDeep(`#${SIDE_LYRICS_HOST_ID}`);
    sideHost?.querySelector('.ytm-side-lyrics-viewport')?.scrollTo({ top: 0, behavior: 'auto' });

    updateLyricsOverlayHeader(meta);
    enhanceNavAndRelocateSearch(meta);
    fetchLyricsFromLrclib(meta);
    dispatchDiscordPresence(true, '', meta);
    tickLastfmScrobbler();
  }

  function toggleLyricsOverlay(forceState) {
    const overlay = ensureLyricsOverlayDOM();
    const nextState = typeof forceState === 'boolean' ? forceState : !isLyricsOverlayOpen;
    isLyricsOverlayOpen = nextState;

    const lyrApp = window.__retuneLyricsAppearance || {};
    if (isLyricsOverlayOpen) {
      const mode = overlay.getAttribute('data-lyrics-surface-mode') || lyrApp.surfaceMode || 'canvas';
      const bgMode = lyrApp.bgMode || 'solid';
      overlay.setAttribute('data-lyrics-surface-mode', mode);
      overlay.setAttribute('data-lyrics-bg-mode', bgMode);
    } else if (document.fullscreenElement === overlay) {
      document.exitFullscreen?.().catch(() => {});
    }

    overlay.classList.toggle('is-open', isLyricsOverlayOpen);
    document.documentElement.setAttribute('data-retune-lyrics-open', isLyricsOverlayOpen ? 'true' : 'false');

    const btn = document.getElementById(LYRICS_BTN_ID);
    if (btn) {
      btn.classList.toggle('is-lyrics-active', isLyricsOverlayOpen);
      btn.setAttribute('aria-pressed', isLyricsOverlayOpen ? 'true' : 'false');
    }

    if (isLyricsOverlayOpen) {
      resizeLyricsVisualizerCanvas();
      updateLyricsOverlayHeader();
      refreshTrackAndLyrics(false);
      requestAnimationFrame(() => syncActiveLyricLineToVideoTime(true));
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isLyricsOverlayOpen) {
      toggleLyricsOverlay(false);
    }
  });

  // ===========================================================================
  // 11. HYBRID PICTURE-IN-PICTURE (PiP) ENGINE + CANVAS STREAM FALLBACK
  // ===========================================================================

  function queryActiveVideoElement() {
    if (
      trackedVideoElement &&
      trackedVideoElement.isConnected &&
      trackedVideoElement.id !== 'ytm-cyber-pip-fallback-video' &&
      (!trackedVideoElement.paused || trackedVideoElement.readyState >= 1)
    ) {
      return trackedVideoElement;
    }

    const directList = document.querySelectorAll(
      'ytmusic-player #movie_player video.html5-main-video, #movie_player video.html5-main-video, ytmusic-player video, #movie_player video, video, audio'
    );
    const candidates =
      directList.length > 0
        ? directList
        : querySelectorAllDeep(
            'ytmusic-player #movie_player video.html5-main-video, #movie_player video.html5-main-video, ytmusic-player video, #movie_player video, video, audio'
          );
    let bestVideo = null;
    let bestScore = -1;

    for (const v of candidates) {
      if (!v || v.id === 'ytm-cyber-pip-fallback-video') continue;
      let score = 0;
      if (v.isConnected) score += 20;
      if (v.classList?.contains('html5-main-video')) score += 30;
      if (v.closest?.('#movie_player, ytmusic-player')) score += 25;
      if (!v.paused && !v.ended) score += 50;
      if (v.readyState >= 2) score += 15;
      if (v.currentSrc || v.src) score += 10;
      if (Number.isFinite(v.duration) && v.duration > 0) score += 10;

      if (score > bestScore) {
        bestScore = score;
        bestVideo = v;
      }
    }

    if (bestVideo && (!boundVideoElements.has(bestVideo) || bestVideo !== trackedVideoElement)) {
      bindVideoListeners(bestVideo);
    }
    return bestVideo;
  }

  /**
   * Authoritative playback telemetry combiner: cross-checks the active <video> element,
   * #movie_player's native API (getCurrentTime / getDuration / getPlayerState), and
   * ytmusic-player-bar's .time-info / #progress-bar so gapless track transitions can NEVER
   * leave Lyrics or Discord RPC stuck on a finished track's timestamp (e.g. 03:21) or STANDBY state.
   */
  function getLivePlaybackState(precomputedVideo = null) {
    const video = precomputedVideo || queryActiveVideoElement();
    const moviePlayer = document.getElementById('movie_player') || queryCached('moviePlayer', '#movie_player');
    const playerBar = queryCached('playerBar', 'ytmusic-player-bar');

    // 1. Parse player bar .time-info ("0:50 / 3:29") & #progress-bar
    let barCurrent = null;
    let barDuration = 0;
    const timeInfoEl = playerBar ? queryCached('pbTimeInfo', '.time-info', playerBar) : null;
    if (timeInfoEl?.textContent) {
      const parts = timeInfoEl.textContent.split('/');
      if (parts.length >= 2) {
        const parsedCur = parseDurationText(parts[0].trim(), true);
        const parsedDur = parseDurationText(parts[1].trim(), true);
        if (parsedCur !== null && parsedCur >= 0) barCurrent = parsedCur;
        if (parsedDur !== null && parsedDur > 0) barDuration = parsedDur;
      }
    }

    const progressBar = playerBar ? queryCached('pbProgressBar', '#progress-bar', playerBar) : null;
    if (progressBar) {
      const sliderVal = Number(progressBar.value ?? progressBar.getAttribute('value'));
      if (Number.isFinite(sliderVal) && sliderVal >= 0) {
        if (barCurrent === null || Math.abs(sliderVal - barCurrent) <= 2) {
          barCurrent = sliderVal;
        }
      }
    }

    // 2. Query #movie_player native API if available
    let apiCurrent = null;
    let apiDuration = 0;
    let apiPlayerState = null;
    if (moviePlayer) {
      try {
        if (typeof moviePlayer.getCurrentTime === 'function') {
          const c = Number(moviePlayer.getCurrentTime());
          if (Number.isFinite(c) && c >= 0) apiCurrent = c;
        }
        if (typeof moviePlayer.getDuration === 'function') {
          const d = Number(moviePlayer.getDuration());
          if (Number.isFinite(d) && d > 0) apiDuration = d;
        }
        if (typeof moviePlayer.getPlayerState === 'function') {
          apiPlayerState = moviePlayer.getPlayerState();
        }
      } catch {
        // Ignore API errors
      }
    }

    // 3. Query HTMLMediaElement (<video>)
    const videoCurrent =
      video && Number.isFinite(video.currentTime) && video.currentTime >= 0
        ? video.currentTime
        : null;
    const videoDuration =
      video && Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : 0;

    // 4. Authoritative duration
    let duration = videoDuration || apiDuration || barDuration || 0;
    if (barDuration > 0 && Math.abs(duration - barDuration) > 5) {
      duration = barDuration;
    }

    // 5. Authoritative currentTime
    let currentTime = videoCurrent ?? apiCurrent ?? barCurrent ?? 0;

    // If videoCurrent disagrees with the visible player bar time by > 2.5s
    // (e.g. <video> is stuck at 03:21 from the previous song while player bar is at 0:50),
    // prefer apiCurrent (if close to barCurrent) or barCurrent — UNLESS both <video> and
    // #movie_player agree with each other (which happens right after a user seek before the DOM text repaints).
    const videoAndApiAgree =
      videoCurrent !== null && apiCurrent !== null && Math.abs(videoCurrent - apiCurrent) <= 2.5;
    if (!videoAndApiAgree && barCurrent !== null && Math.abs(currentTime - barCurrent) > 2.5) {
      if (apiCurrent !== null && Math.abs(apiCurrent - barCurrent) <= 2.5) {
        currentTime = apiCurrent;
      } else {
        currentTime = barCurrent;
      }
    } else if (barCurrent === null && apiCurrent !== null && Math.abs(currentTime - apiCurrent) > 2.5) {
      currentTime = apiCurrent;
    }

    // Guard against transition race: right after a track change (< 3.5s), if currentTime
    // still holds the end of the previous track (> 12s while barCurrent is <= 4s or null),
    // clamp to 0 so lyrics and Discord RPC start cleanly at 00:00!
    if (
      Date.now() - lastTrackChangeTimestamp < 3500 &&
      currentTime > 12 &&
      (barCurrent === null || barCurrent <= 4)
    ) {
      currentTime = barCurrent !== null ? barCurrent : 0;
    }

    // 6. Authoritative isPlaying state
    let isPlaying = Boolean(video && !video.paused && !video.ended && video.readyState > 0);
    if (apiPlayerState === 1) {
      isPlaying = true;
    } else if (apiPlayerState === 2 || apiPlayerState === 0) {
      isPlaying = false;
    } else if (moviePlayer?.classList) {
      if (moviePlayer.classList.contains('playing-mode')) isPlaying = true;
      else if (moviePlayer.classList.contains('paused-mode') || moviePlayer.classList.contains('ended-mode')) {
        isPlaying = false;
      }
    } else {
      const playPauseBtn = playerBar ? queryCached('pbPlayPauseBtn', '#play-pause-button', playerBar) : null;
      const btnLabel = (
        playPauseBtn?.getAttribute('aria-label') ||
        playPauseBtn?.getAttribute('title') ||
        ''
      ).toLowerCase();
      if (btnLabel.includes('pause')) isPlaying = true;
      else if (btnLabel.includes('play')) isPlaying = false;
    }

    return {
      video,
      currentTime,
      duration: Math.round(duration),
      isPlaying
    };
  }

  function ensureFallbackPipMedia() {
    if (!fallbackCanvas) {
      fallbackCanvas = document.createElement('canvas');
      fallbackCanvas.width = 720;
      fallbackCanvas.height = 720;
    }

    if (!fallbackVideoElement) {
      fallbackVideoElement = document.createElement('video');
      fallbackVideoElement.id = 'ytm-cyber-pip-fallback-video';
      fallbackVideoElement.muted = true;
      fallbackVideoElement.playsInline = true;
      fallbackVideoElement.autoplay = true;
      fallbackVideoElement.style.cssText =
        'position:fixed;width:2px;height:2px;bottom:0;right:0;opacity:0.001;pointer-events:none;z-index:-9999;';
      document.body.appendChild(fallbackVideoElement);

      fallbackVideoElement.addEventListener('enterpictureinpicture', () => {
        updatePipButtonState(true);
      });
      fallbackVideoElement.addEventListener('leavepictureinpicture', () => {
        updatePipButtonState(false);
        stopFallbackCanvasLoop();
      });
    }

    if (!fallbackArtworkImg) {
      fallbackArtworkImg = new Image();
      fallbackArtworkImg.crossOrigin = 'anonymous';
    }
  }

  function stopFallbackCanvasLoop() {
    if (fallbackAnimFrameId) {
      cancelAnimationFrame(fallbackAnimFrameId);
      fallbackAnimFrameId = null;
    }
  }

  function renderFallbackCanvasFrame(timestamp = 0) {
    if (!fallbackCanvas) return;
    const ctx = fallbackCanvas.getContext('2d');
    if (!ctx) return;

    const w = fallbackCanvas.width;
    const h = fallbackCanvas.height;
    const meta = getNowPlayingMeta();

    if (meta.artwork && meta.artwork !== fallbackArtworkUrl) {
      fallbackArtworkUrl = meta.artwork;
      fallbackArtworkImg.src = meta.artwork;
    }

    ctx.fillStyle = '#05060b';
    ctx.fillRect(0, 0, w, h);

    const pulse = (Math.sin(timestamp / 850) + 1) * 0.5;
    const grad = ctx.createRadialGradient(w * 0.5, h * 0.42, 40, w * 0.5, h * 0.5, w * 0.68);
    grad.addColorStop(0, `rgba(0, 243, 255, ${0.2 + pulse * 0.14})`);
    grad.addColorStop(0.55, 'rgba(138, 43, 226, 0.16)');
    grad.addColorStop(1, 'rgba(255, 0, 127, 0.08)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const artSize = 420;
    const artX = (w - artSize) / 2;
    const artY = 76;

    ctx.save();
    ctx.shadowColor = '#00f3ff';
    ctx.shadowBlur = 24 + pulse * 14;
    ctx.strokeStyle = 'rgba(0, 243, 255, 0.85)';
    ctx.lineWidth = 3;
    ctx.strokeRect(artX - 3, artY - 3, artSize + 6, artSize + 6);

    if (
      fallbackArtworkImg &&
      fallbackArtworkImg.complete &&
      fallbackArtworkImg.naturalWidth > 0
    ) {
      try {
        ctx.drawImage(fallbackArtworkImg, artX, artY, artSize, artSize);
      } catch {
        // Ignore CORS taint
      }
    }
    ctx.restore();

    ctx.fillStyle = '#f4f9ff';
    ctx.font = "700 28px 'Plus Jakarta Sans', 'Inter', sans-serif";
    ctx.textAlign = 'center';
    const titleStr = (meta.title || 'YouTube Music').slice(0, 34);
    ctx.fillText(titleStr, w / 2, 566);

    ctx.fillStyle = '#00f3ff';
    ctx.font = "600 20px 'Plus Jakarta Sans', 'Inter', sans-serif";
    const artistStr = (meta.artist || 'Retune for YouTube Music').slice(0, 42);
    ctx.fillText(artistStr, w / 2, 604);

    if (document.pictureInPictureElement === fallbackVideoElement) {
      fallbackAnimFrameId = requestAnimationFrame(renderFallbackCanvasFrame);
    }
  }

  async function launchCanvasFallbackPiP() {
    ensureFallbackPipMedia();
    renderFallbackCanvasFrame(performance.now());

    if (!fallbackVideoElement.srcObject) {
      fallbackVideoElement.srcObject = fallbackCanvas.captureStream(30);
    }

    await fallbackVideoElement.play();
    await fallbackVideoElement.requestPictureInPicture();
    stopFallbackCanvasLoop();
    fallbackAnimFrameId = requestAnimationFrame(renderFallbackCanvasFrame);
  }

  async function togglePictureInPicture() {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        updatePipButtonState(false);
        return false;
      }

      const nativeVideo = queryActiveVideoElement();
      if (nativeVideo) {
        bindVideoListeners(nativeVideo);
        if (nativeVideo.hasAttribute('disablepictureinpicture')) {
          nativeVideo.removeAttribute('disablepictureinpicture');
        }
        if ('disablePictureInPicture' in nativeVideo) {
          nativeVideo.disablePictureInPicture = false;
        }

        if (nativeVideo.readyState >= 1 && nativeVideo.videoWidth > 0) {
          await nativeVideo.requestPictureInPicture();
          updatePipButtonState(true);
          showCyberToast('Retune Native Video PiP Engaged');
          return true;
        }
      }

      await launchCanvasFallbackPiP();
      updatePipButtonState(true);
      showCyberToast('Retune Mini Player Engaged');
      return true;
    } catch {
      try {
        await launchCanvasFallbackPiP();
        updatePipButtonState(true);
        showCyberToast('Retune Mini Player Engaged');
        return true;
      } catch {
        showCyberToast('Start playing a track to open Mini Player');
        return false;
      }
    }
  }

  function updatePipButtonState(isActive) {
    const btn = document.getElementById(PIP_BTN_ID);
    if (!btn) return;
    btn.classList.toggle('is-pip-active', Boolean(isActive));
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    btn.setAttribute('data-tooltip', isActive ? 'Close Mini Player' : 'Open Mini Player');
  }

  function syncDocumentPlaybackState(precomputedLiveState = null) {
    const liveState = precomputedLiveState || getLivePlaybackState();
    const nextState = liveState.isPlaying ? 'playing' : 'paused';
    if (document.documentElement.getAttribute('data-ytm-playback-state') !== nextState) {
      document.documentElement.setAttribute('data-ytm-playback-state', nextState);
    }
  }

  let lastTimeupdateMetaCheck = 0;

  function scheduleTrackTransitionChecks() {
    refreshTrackAndLyrics(false);
    evaluateNativeLyricsTabHijack();
    const delays = [80, 250, 600, 1200, 2200];
    for (const ms of delays) {
      setTimeout(() => {
        refreshTrackAndLyrics(false);
        evaluateNativeLyricsTabHijack();
        if (isLyricsOverlayOpen || isNativeLyricsTabActive) {
          syncActiveLyricLineToVideoTime(false);
        }
      }, ms);
    }
  }

  let lastForcedQualityKey = '';
  let lastSeamlessLoopAt = 0;

  function isRepeatOneActive() {
    const playerBar = queryCached('playerBar', 'ytmusic-player-bar');
    if (playerBar) {
      const propMode = String(playerBar.repeatMode || '').toUpperCase();
      if (propMode === 'ONE') return true;
      if (propMode === 'NONE' || propMode === 'ALL') return false;

      const attrMode = (
        playerBar.getAttribute('repeat-mode') ||
        playerBar.getAttribute('repeat-mode_') ||
        ''
      ).toUpperCase();
      if (attrMode === 'ONE') return true;
      if (attrMode === 'NONE' || attrMode === 'ALL') return false;
    }
    const repeatBtn = playerBar
      ? queryCached('pbRepeatBtn', '.repeat, tp-yt-paper-icon-button.repeat', playerBar)
      : null;
    if (repeatBtn) {
      const label = (
        repeatBtn.getAttribute('aria-label') ||
        repeatBtn.getAttribute('title') ||
        repeatBtn.getAttribute('data-tooltip') ||
        ''
      ).toLowerCase();
      if (/\brepeat\s*(?:one|1)\b/.test(label)) return true;
      const iconEl = repeatBtn.querySelector('yt-icon, tp-yt-iron-icon');
      const iconName = (iconEl?.getAttribute('icon') || '').toLowerCase();
      if (iconName.includes('repeat_one')) return true;
    }
    return false;
  }

  function performSeamlessRepeatOneLoop(video) {
    if (!video) return false;
    const now = performance.now();
    if (now - lastSeamlessLoopAt < 650) return false;
    lastSeamlessLoopAt = now;

    try {
      const moviePlayer = document.getElementById('movie_player') || querySelectorDeep('#movie_player');
      if (moviePlayer && typeof moviePlayer.seekTo === 'function') {
        moviePlayer.seekTo(0, true);
      }
      video.currentTime = 0;
      if (video.paused) {
        video.play().catch(() => {});
      }
      lastObservedVideoTime = 0;
      activeLyricIndex = -1;
      if (isLyricsOverlayOpen || isNativeLyricsTabActive) {
        syncActiveLyricLineToVideoTime(true);
      }
      dispatchDiscordPresence(true, 'repeat-one');
      return true;
    } catch {
      return false;
    }
  }

  function checkRepeatOnePreEndLoop(video) {
    if (!video || video.paused || !isRepeatOneActive()) return false;
    let dur = video.duration;
    try {
      const moviePlayer = document.getElementById('movie_player') || querySelectorDeep('#movie_player');
      if (moviePlayer && typeof moviePlayer.getDuration === 'function') {
        const apiDur = Number(moviePlayer.getDuration());
        if (Number.isFinite(apiDur) && apiDur > 3 && (!Number.isFinite(dur) || apiDur < dur)) {
          dur = apiDur;
        }
      }
    } catch {
      // Ignore
    }
    if (!Number.isFinite(dur) || dur <= 3) return false;
    const lead = Math.max(0.55, 0.55 * (video.playbackRate || 1));
    if (video.currentTime >= dur - lead) {
      return performSeamlessRepeatOneLoop(video);
    }
    return false;
  }

  function enforceHighestVideoQuality() {
    try {
      const moviePlayer = document.getElementById('movie_player') || querySelectorDeep('#movie_player');
      if (!moviePlayer || typeof moviePlayer.getAvailableQualityLevels !== 'function') return;

      const levels = moviePlayer.getAvailableQualityLevels();
      if (!Array.isArray(levels) || levels.length === 0) return;

      const validLevels = levels.filter((q) => q && q !== 'auto');
      if (validLevels.length === 0) return;

      const bestQuality = validLevels[0];
      const vData = typeof moviePlayer.getVideoData === 'function' ? moviePlayer.getVideoData() : null;
      const videoId = vData?.video_id || '';
      const key = `${videoId}:${bestQuality}`;
      const currentQuality =
        typeof moviePlayer.getPlaybackQuality === 'function' ? moviePlayer.getPlaybackQuality() : '';

      if (lastForcedQualityKey === key && currentQuality === bestQuality) return;
      lastForcedQualityKey = key;

      if (typeof moviePlayer.setPlaybackQualityRange === 'function') {
        moviePlayer.setPlaybackQualityRange(bestQuality, bestQuality);
      }
      if (typeof moviePlayer.setPlaybackQuality === 'function') {
        moviePlayer.setPlaybackQuality(bestQuality);
      }
    } catch {
      // Ignore player API errors
    }
  }

  function bindVideoListeners(video) {
    if (!video) return;
    trackedVideoElement = video;
    if (boundVideoElements.has(video)) return;
    boundVideoElements.add(video);

    video.addEventListener('enterpictureinpicture', () => {
      updatePipButtonState(true);
    });

    video.addEventListener('leavepictureinpicture', () => {
      updatePipButtonState(false);
    });

    video.addEventListener('loadedmetadata', () => {
      syncAmbientWallpaper();
      connectVideoToWebAudio(video);
      syncDocumentPlaybackState();
      enforceHighestVideoQuality();
      applyPlaybackSpeedAndPitch(video);
      if (hasActiveAudioDsp()) ensureAudioDspChain(video);
      scheduleTrackTransitionChecks();
      dispatchDiscordPresence(true);
      updatePipButtonState(document.pictureInPictureElement === video);
    });

    video.addEventListener('loadeddata', () => {
      syncDocumentPlaybackState();
      enforceHighestVideoQuality();
      applyPlaybackSpeedAndPitch(video);
      scheduleTrackTransitionChecks();
    });

    video.addEventListener('durationchange', () => {
      scheduleTrackTransitionChecks();
      dispatchDiscordPresence(true);
    });

    video.addEventListener('play', () => {
      lastActivePlayingAt = performance.now();
      syncDocumentPlaybackState();
      connectVideoToWebAudio(video);
      enforceHighestVideoQuality();
      applyPlaybackSpeedAndPitch(video);
      if (hasActiveAudioDsp()) ensureAudioDspChain(video);
      scheduleTrackTransitionChecks();
      dispatchDiscordPresence(true);
      const activeAudioCtx = window.__retuneAudioEngine?.getAudioContext() || audioCtx;
      if (activeAudioCtx && activeAudioCtx.state === 'suspended') {
        activeAudioCtx.resume().catch(() => {});
      }
    });

    video.addEventListener('playing', () => {
      lastActivePlayingAt = performance.now();
      syncDocumentPlaybackState();
      enforceHighestVideoQuality();
      applyPlaybackSpeedAndPitch(video);
      scheduleTrackTransitionChecks();
    });

    video.addEventListener('ratechange', () => {
      if (isApplyingFxRate) return;
      if (Math.abs((Number(fxState.speed) || 1) - 1) > 0.01 || !fxState.preservesPitch) {
        applyPlaybackSpeedAndPitch(video);
      }
    });

    video.addEventListener('pause', () => {
      lastActivePlayingAt = 0;
      syncDocumentPlaybackState();
      dispatchDiscordPresence(true);
    });

    video.addEventListener('ended', (e) => {
      if (isRepeatOneActive()) {
        e.stopImmediatePropagation();
        performSeamlessRepeatOneLoop(video);
        return;
      }
      syncDocumentPlaybackState();
      activeLyricIndex = -1;
      scheduleTrackTransitionChecks();
      dispatchDiscordPresence(true);
    }, true);

    video.addEventListener('emptied', () => {
      syncDocumentPlaybackState();
      activeLyricIndex = -1;
      scheduleTrackTransitionChecks();
    });

    video.addEventListener('timeupdate', () => {
      if (checkRepeatOnePreEndLoop(video)) {
        return;
      }
      const liveState = getLivePlaybackState();
      const cur = liveState.currentTime;
      const wrappedToStart = lastObservedVideoTime > 5 && cur < 2.2;
      lastObservedVideoTime = cur;

      const now = performance.now();
      if (wrappedToStart || now - lastTimeupdateMetaCheck > 350) {
        lastTimeupdateMetaCheck = now;
        const liveMeta = getNowPlayingMeta();
        const liveSig = buildTrackSignature(liveMeta);
        if (liveMeta.title && liveSig && liveSig !== lastTrackSignature) {
          refreshTrackAndLyrics(false);
        } else if (wrappedToStart) {
          activeLyricIndex = -1;
          scheduleTrackTransitionChecks();
          dispatchDiscordPresence(true);
          if (isLyricsOverlayOpen || isNativeLyricsTabActive) {
            syncActiveLyricLineToVideoTime(true);
          }
        }
      }

      if (isLyricsOverlayOpen || isNativeLyricsTabActive) {
        syncActiveLyricLineToVideoTime(false);
      }
    });

    video.addEventListener('seeked', () => {
      if (isLyricsOverlayOpen || isNativeLyricsTabActive) {
        syncActiveLyricLineToVideoTime(true);
      }
      dispatchDiscordPresence(true, 'seeked');
    });

    // ~60 FPS clock-locked lyric highlight ticker (paced on 240 Hz displays; stops completely on hidden/pause)
    let lyricRafId = null;
    let lastLyricTickTs = 0;
    const stopLyricRaf = () => {
      if (lyricRafId != null) {
        cancelAnimationFrame(lyricRafId);
        lyricRafId = null;
      }
    };
    const startLyricRaf = () => {
      if (lyricRafId != null || document.hidden || video.paused) return;
      const tick = (ts) => {
        lyricRafId = null;
        if (!video.isConnected || document.hidden || video.paused) return;
        const now = typeof ts === 'number' ? ts : performance.now();
        if (now - lastLyricTickTs >= 15) {
          lastLyricTickTs = now;
          if ((isLyricsOverlayOpen || isNativeLyricsTabActive) && hasWordSyncedLyrics()) {
            syncActiveLyricLineToVideoTime(false);
          }
        }
        lyricRafId = requestAnimationFrame(tick);
      };
      lyricRafId = requestAnimationFrame(tick);
    };
    const onVisChange = () => {
      if (document.hidden) stopLyricRaf();
      else if (!video.paused) startLyricRaf();
    };
    document.addEventListener('visibilitychange', onVisChange, { passive: true });
    video.addEventListener('play', startLyricRaf);
    video.addEventListener('playing', startLyricRaf);
    video.addEventListener('pause', stopLyricRaf);
    video.addEventListener('ended', stopLyricRaf);
    if (!video.paused && !document.hidden) startLyricRaf();

    syncDocumentPlaybackState();
    connectVideoToWebAudio(video);
  }

  // ===========================================================================
  // 12. PLAYER BAR BUTTON INJECTION (PiP + FULLSCREEN LYRICS)
  // ===========================================================================

  function createPipButton() {
    const btn = document.createElement('button');
    btn.id = PIP_BTN_ID;
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Open Retune Mini Player');
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('data-tooltip', 'Open Mini Player');

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');

    const framePath = document.createElementNS(svgNS, 'path');
    framePath.setAttribute(
      'd',
      'M19 7h-8v6h8V7zm2-4H3c-1.1 0-2 .9-2 2v14c0 1.1.9 1.98 2 1.98h18c1.1 0 2-.88 2-1.98V5c0-1.1-.9-2-2-2zm0 16.01H3V4.98h18v14.03z'
    );
    framePath.setAttribute('stroke-linecap', 'round');
    framePath.setAttribute('stroke-linejoin', 'round');

    const pipRect = document.createElementNS(svgNS, 'rect');
    pipRect.setAttribute('class', 'ytm-pip-window-rect');
    pipRect.setAttribute('x', '11');
    pipRect.setAttribute('y', '11');
    pipRect.setAttribute('width', '8');
    pipRect.setAttribute('height', '6');
    pipRect.setAttribute('rx', '1.5');

    svg.appendChild(framePath);
    svg.appendChild(pipRect);

    const dot = document.createElement('span');
    dot.className = 'ytm-pip-dot';

    btn.appendChild(svg);
    btn.appendChild(dot);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.shiftKey && window.retuneApp && typeof window.retuneApp.toggleMiniPlayer === 'function') {
        window.retuneApp.toggleMiniPlayer();
      } else {
        togglePictureInPicture();
      }
    });

    return btn;
  }

  function createLyricsButton() {
    const btn = document.createElement('button');
    btn.id = LYRICS_BTN_ID;
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Toggle Fullscreen Synced Lyrics');
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('data-tooltip', 'Fullscreen LRCLIB Lyrics');

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');

    const micPath = document.createElementNS(svgNS, 'path');
    micPath.setAttribute(
      'd',
      'M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z'
    );
    micPath.setAttribute('stroke-linecap', 'round');
    micPath.setAttribute('stroke-linejoin', 'round');

    const standPath = document.createElementNS(svgNS, 'path');
    standPath.setAttribute('d', 'M19 10v1a7 7 0 0 1-14 0v-1M12 18v4M8 22h8');
    standPath.setAttribute('stroke-linecap', 'round');
    standPath.setAttribute('stroke-linejoin', 'round');

    svg.appendChild(micPath);
    svg.appendChild(standPath);

    const dot = document.createElement('span');
    dot.className = 'ytm-lyrics-dot';

    btn.appendChild(svg);
    btn.appendChild(dot);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleLyricsOverlay();
    });

    return btn;
  }

  function createVisualizerButton() {
    const btn = document.createElement('button');
    btn.id = VIS_BTN_ID;
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Toggle Audio Visualizer');
    btn.setAttribute('aria-pressed', isVisualizerActive ? 'true' : 'false');
    btn.setAttribute(
      'data-tooltip',
      isVisualizerActive ? 'Hide Audio Visualizer' : 'Show Audio Visualizer'
    );
    if (isVisualizerActive) {
      btn.classList.add('is-vis-active');
    }

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');

    const barsPath = document.createElementNS(svgNS, 'path');
    barsPath.setAttribute(
      'd',
      'M4 18v-5M8 18V9M12 18V4M16 18v-7M20 18v-3'
    );
    barsPath.setAttribute('stroke-linecap', 'round');
    barsPath.setAttribute('stroke-linejoin', 'round');

    svg.appendChild(barsPath);

    const dot = document.createElement('span');
    dot.className = 'ytm-vis-dot';

    btn.appendChild(svg);
    btn.appendChild(dot);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleVisualizer();
    });

    return btn;
  }

  function createFxButton() {
    const btn = document.createElement('button');
    btn.id = FX_BTN_ID;
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Open Speed, Pitch & Audio/Video FX Studio');
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('data-tooltip', 'Speed & Audio/Video FX');

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');

    const slidersPath = document.createElementNS(svgNS, 'path');
    slidersPath.setAttribute(
      'd',
      'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6'
    );
    slidersPath.setAttribute('stroke-linecap', 'round');
    slidersPath.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(slidersPath);

    const dot = document.createElement('span');
    dot.className = 'ytm-fx-dot';

    btn.appendChild(svg);
    btn.appendChild(dot);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFxPanel();
    });

    return btn;
  }

  function ensureFxPanelDOM() {
    let panel = document.getElementById(FX_PANEL_ID);
    if (panel) return panel;

    panel = document.createElement('div');
    panel.id = FX_PANEL_ID;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Speed, Pitch & Audio/Video FX Studio');

    window.__retuneSetHtml?.(panel, `
      <div class="ytm-fx-header">
        <div>
          <div class="ytm-fx-title">Speed &amp; FX Studio</div>
          <div class="ytm-fx-subtitle">Real-time playback speed (up to 5x), pitch &amp; audio/video DSP</div>
        </div>
        <div class="ytm-fx-header-btns">
          <button type="button" class="ytm-cyber-mini-btn" id="ytm-fx-reset-all">Reset All</button>
          <button type="button" class="ytm-cyber-mini-btn" id="ytm-fx-close">Close</button>
        </div>
      </div>

      <div class="ytm-fx-section">
        <div class="ytm-fx-section-title">
          <span>Playback Speed &amp; Pitch</span>
          <span class="ytm-fx-row-val" id="ytm-fx-speed-val">1.00x</span>
        </div>
        <div class="ytm-fx-row">
          <input type="range" class="ytm-fx-slider" id="ytm-fx-speed-slider" min="0.25" max="5.00" step="0.05" value="1">
        </div>
        <div class="ytm-fx-chips" id="ytm-fx-speed-presets">
          <button type="button" class="ytm-fx-chip" data-speed="0.5">0.5x</button>
          <button type="button" class="ytm-fx-chip" data-speed="0.85">0.85x</button>
          <button type="button" class="ytm-fx-chip" data-speed="1">1.0x</button>
          <button type="button" class="ytm-fx-chip" data-speed="1.25">1.25x</button>
          <button type="button" class="ytm-fx-chip" data-speed="1.5">1.5x</button>
          <button type="button" class="ytm-fx-chip" data-speed="2">2.0x</button>
          <button type="button" class="ytm-fx-chip" data-speed="3">3.0x</button>
          <button type="button" class="ytm-fx-chip" data-speed="5">5.0x</button>
        </div>
        <label class="ytm-fx-toggle-row">
          <span>Preserve Original Pitch (Uncheck for Vinyl / Slowed / Nightcore Pitch)</span>
          <input type="checkbox" id="ytm-fx-preserve-pitch" checked>
        </label>
      </div>

      <div class="ytm-fx-section">
        <div class="ytm-fx-section-title">
          <span>Real-Time Audio FX</span>
          <div class="ytm-fx-chips" id="ytm-fx-audio-presets">
            <button type="button" class="ytm-fx-chip" data-preset="normal">Clean</button>
            <button type="button" class="ytm-fx-chip" data-preset="slowed-reverb">Slowed+Reverb</button>
            <button type="button" class="ytm-fx-chip" data-preset="nightcore">Nightcore</button>
            <button type="button" class="ytm-fx-chip" data-preset="8d">8D Hall</button>
            <button type="button" class="ytm-fx-chip" data-preset="bass">Bass Boost</button>
            <button type="button" class="ytm-fx-chip" data-preset="lofi">Lo-Fi</button>
          </div>
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Reverb</span><span class="ytm-fx-row-val" id="ytm-fx-reverb-val">0%</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-fx-reverb-slider" min="0" max="100" step="1" value="0">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Echo / Delay</span><span class="ytm-fx-row-val" id="ytm-fx-echo-val">0%</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-fx-echo-slider" min="0" max="100" step="1" value="0">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Bass Boost</span><span class="ytm-fx-row-val" id="ytm-fx-bass-val">0 dB</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-fx-bass-slider" min="-12" max="15" step="1" value="0">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Treble / Air</span><span class="ytm-fx-row-val" id="ytm-fx-treble-val">0 dB</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-fx-treble-slider" min="-12" max="15" step="1" value="0">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Low-Pass Filter (Muffler)</span><span class="ytm-fx-row-val" id="ytm-fx-lowpass-val">20000 Hz</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-fx-lowpass-slider" min="400" max="20000" step="100" value="20000">
        </div>
        <label class="ytm-fx-toggle-row">
          <span>8D Spatial Orbit Pan</span>
          <input type="checkbox" id="ytm-fx-orbit8d">
        </label>
      </div>

      <div class="ytm-fx-section">
        <div class="ytm-fx-section-title">
          <span>Real-Time Video FX</span>
          <div class="ytm-fx-chips" id="ytm-fx-video-presets">
            <button type="button" class="ytm-fx-chip" data-vpreset="clean">Clean</button>
            <button type="button" class="ytm-fx-chip" data-vpreset="cinema">Cinema</button>
            <button type="button" class="ytm-fx-chip" data-vpreset="noir">B&amp;W Noir</button>
            <button type="button" class="ytm-fx-chip" data-vpreset="vapor">Vaporwave</button>
          </div>
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Brightness</span><span class="ytm-fx-row-val" id="ytm-fx-vbright-val">100%</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-fx-vbright-slider" min="50" max="180" step="2" value="100">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Contrast</span><span class="ytm-fx-row-val" id="ytm-fx-vcontrast-val">100%</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-fx-vcontrast-slider" min="50" max="200" step="2" value="100">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Saturation</span><span class="ytm-fx-row-val" id="ytm-fx-vsat-val">100%</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-fx-vsat-slider" min="0" max="250" step="5" value="100">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Hue Shift</span><span class="ytm-fx-row-val" id="ytm-fx-vhue-val">0°</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-fx-vhue-slider" min="0" max="360" step="5" value="0">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Blur</span><span class="ytm-fx-row-val" id="ytm-fx-vblur-val">0px</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-fx-vblur-slider" min="0" max="12" step="0.5" value="0">
        </div>
        <label class="ytm-fx-toggle-row">
          <span>Mirror / Flip Horizontal</span>
          <input type="checkbox" id="ytm-fx-vmirror">
        </label>
      </div>
    `);

    const syncUiFromState = () => {
      const setVal = (id, val) => {
        const el = panel.querySelector(id);
        if (el) el.value = String(val);
      };
      const setTxt = (id, txt) => {
        const el = panel.querySelector(id);
        if (el) el.textContent = txt;
      };
      const setChk = (id, chk) => {
        const el = panel.querySelector(id);
        if (el) el.checked = Boolean(chk);
      };

      setVal('#ytm-fx-speed-slider', fxState.speed);
      setTxt('#ytm-fx-speed-val', `${Number(fxState.speed).toFixed(2)}x`);
      setChk('#ytm-fx-preserve-pitch', fxState.preservesPitch);

      panel.querySelectorAll('#ytm-fx-speed-presets .ytm-fx-chip').forEach((chip) => {
        chip.classList.toggle('is-active', Math.abs(Number(chip.dataset.speed) - Number(fxState.speed)) < 0.02);
      });

      setVal('#ytm-fx-reverb-slider', fxState.reverb);
      setTxt('#ytm-fx-reverb-val', `${fxState.reverb}%`);
      setVal('#ytm-fx-echo-slider', fxState.echo);
      setTxt('#ytm-fx-echo-val', `${fxState.echo}%`);
      setVal('#ytm-fx-bass-slider', fxState.bass);
      setTxt('#ytm-fx-bass-val', `${fxState.bass > 0 ? '+' : ''}${fxState.bass} dB`);
      setVal('#ytm-fx-treble-slider', fxState.treble);
      setTxt('#ytm-fx-treble-val', `${fxState.treble > 0 ? '+' : ''}${fxState.treble} dB`);
      setVal('#ytm-fx-lowpass-slider', fxState.lowpass);
      setTxt('#ytm-fx-lowpass-val', `${fxState.lowpass} Hz`);
      setChk('#ytm-fx-orbit8d', fxState.orbit8d);

      setVal('#ytm-fx-vbright-slider', fxState.vBrightness);
      setTxt('#ytm-fx-vbright-val', `${fxState.vBrightness}%`);
      setVal('#ytm-fx-vcontrast-slider', fxState.vContrast);
      setTxt('#ytm-fx-vcontrast-val', `${fxState.vContrast}%`);
      setVal('#ytm-fx-vsat-slider', fxState.vSaturation);
      setTxt('#ytm-fx-vsat-val', `${fxState.vSaturation}%`);
      setVal('#ytm-fx-vhue-slider', fxState.vHue);
      setTxt('#ytm-fx-vhue-val', `${fxState.vHue}°`);
      setVal('#ytm-fx-vblur-slider', fxState.vBlur);
      setTxt('#ytm-fx-vblur-val', `${fxState.vBlur}px`);
      setChk('#ytm-fx-vmirror', fxState.vMirror);
    };

    panel._syncUiFromState = syncUiFromState;

    const bindRange = (id, key, parseFn = Number) => {
      panel.querySelector(id)?.addEventListener('input', (e) => {
        fxState[key] = parseFn(e.target.value);
        syncUiFromState();
        applyAllFx();
      });
    };

    bindRange('#ytm-fx-speed-slider', 'speed', parseFloat);
    bindRange('#ytm-fx-reverb-slider', 'reverb', parseInt);
    bindRange('#ytm-fx-echo-slider', 'echo', parseInt);
    bindRange('#ytm-fx-bass-slider', 'bass', parseInt);
    bindRange('#ytm-fx-treble-slider', 'treble', parseInt);
    bindRange('#ytm-fx-lowpass-slider', 'lowpass', parseInt);
    bindRange('#ytm-fx-vbright-slider', 'vBrightness', parseInt);
    bindRange('#ytm-fx-vcontrast-slider', 'vContrast', parseInt);
    bindRange('#ytm-fx-vsat-slider', 'vSaturation', parseInt);
    bindRange('#ytm-fx-vhue-slider', 'vHue', parseInt);
    bindRange('#ytm-fx-vblur-slider', 'vBlur', parseFloat);

    panel.querySelector('#ytm-fx-preserve-pitch')?.addEventListener('change', (e) => {
      fxState.preservesPitch = Boolean(e.target.checked);
      applyAllFx();
    });
    panel.querySelector('#ytm-fx-orbit8d')?.addEventListener('change', (e) => {
      fxState.orbit8d = Boolean(e.target.checked);
      applyAllFx();
    });
    panel.querySelector('#ytm-fx-vmirror')?.addEventListener('change', (e) => {
      fxState.vMirror = Boolean(e.target.checked);
      applyAllFx();
    });

    panel.querySelectorAll('#ytm-fx-speed-presets .ytm-fx-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        fxState.speed = parseFloat(chip.dataset.speed) || 1;
        syncUiFromState();
        applyAllFx();
      });
    });

    panel.querySelectorAll('#ytm-fx-audio-presets .ytm-fx-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const p = chip.dataset.preset;
        if (p === 'normal') {
          Object.assign(fxState, { speed: 1, preservesPitch: true, reverb: 0, echo: 0, bass: 0, treble: 0, lowpass: 20000, orbit8d: false });
        } else if (p === 'slowed-reverb') {
          Object.assign(fxState, { speed: 0.85, preservesPitch: false, reverb: 58, echo: 12, bass: 3, treble: -2, lowpass: 14000, orbit8d: false });
        } else if (p === 'nightcore') {
          Object.assign(fxState, { speed: 1.25, preservesPitch: false, reverb: 10, echo: 0, bass: 2, treble: 4, lowpass: 20000, orbit8d: false });
        } else if (p === '8d') {
          Object.assign(fxState, { speed: 1, preservesPitch: true, reverb: 45, echo: 15, bass: 2, treble: 1, lowpass: 20000, orbit8d: true });
        } else if (p === 'bass') {
          Object.assign(fxState, { reverb: 0, echo: 0, bass: 12, treble: 0, lowpass: 20000, orbit8d: false });
        } else if (p === 'lofi') {
          Object.assign(fxState, { speed: 0.92, preservesPitch: false, reverb: 35, echo: 10, bass: 4, treble: -6, lowpass: 1400, orbit8d: false });
        }
        syncUiFromState();
        applyAllFx();
      });
    });

    panel.querySelectorAll('#ytm-fx-video-presets .ytm-fx-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const p = chip.dataset.vpreset;
        if (p === 'clean') {
          Object.assign(fxState, { vBrightness: 100, vContrast: 100, vSaturation: 100, vHue: 0, vBlur: 0, vMirror: false });
        } else if (p === 'cinema') {
          Object.assign(fxState, { vBrightness: 96, vContrast: 122, vSaturation: 118, vHue: 0, vBlur: 0 });
        } else if (p === 'noir') {
          Object.assign(fxState, { vBrightness: 104, vContrast: 135, vSaturation: 0, vHue: 0, vBlur: 0 });
        } else if (p === 'vapor') {
          Object.assign(fxState, { vBrightness: 105, vContrast: 116, vSaturation: 175, vHue: 290, vBlur: 0 });
        }
        syncUiFromState();
        applyAllFx();
      });
    });

    panel.querySelector('#ytm-fx-reset-all')?.addEventListener('click', () => {
      fxState = { ...DEFAULT_FX_STATE };
      syncUiFromState();
      applyAllFx();
      showCyberToast('All Speed & FX Reset');
    });

    panel.querySelector('#ytm-fx-close')?.addEventListener('click', () => {
      toggleFxPanel(false);
    });

    syncUiFromState();
    document.body.appendChild(panel);
    return panel;
  }

  function toggleFxPanel(forceState = null) {
    const panel = ensureFxPanelDOM();
    isFxPanelOpen = forceState !== null ? Boolean(forceState) : !isFxPanelOpen;
    panel.classList.toggle('is-open', isFxPanelOpen);
    updateFxButtonState();
  }

  // ===========================================================================
  // 12B. THEME TEMPLATES, CUSTOM THEME BUILDER & LAYOUT EDIT STUDIO
  // ===========================================================================

  const THEME_STORAGE_KEY = 'ytm_cyber_custom_theme';
  const LAYOUT_OFFSETS_KEY = 'ytm_cyber_layout_offsets';
  const THEME_TEMPLATES = {
    aurora: {
      name: 'Midnight Aurora',
      primary: '#38bdf8',
      secondary: '#f43f5e',
      tertiary: '#8b5cf6',
      bg: '#06080f',
      surface: '#0d101a',
      glassOpacity: 72,
      blur: 26,
      radius: 20,
      wallpaperOpacity: 80
    },
    cyberneon: {
      name: 'Retune Signature (Classic)',
      primary: '#00f3ff',
      secondary: '#ff007f',
      tertiary: '#8a2be2',
      bg: '#05060b',
      surface: '#0a0c18',
      glassOpacity: 78,
      blur: 28,
      radius: 18,
      wallpaperOpacity: 82
    },
    emerald: {
      name: 'Spotify Emerald',
      primary: '#1db954',
      secondary: '#1ed760',
      tertiary: '#10b981',
      bg: '#090b0a',
      surface: '#121614',
      glassOpacity: 86,
      blur: 20,
      radius: 14,
      wallpaperOpacity: 55
    },
    vapor: {
      name: 'Sunset Vapor',
      primary: '#ff9e00',
      secondary: '#ff007f',
      tertiary: '#7b2cbf',
      bg: '#0d0614',
      surface: '#180c24',
      glassOpacity: 76,
      blur: 28,
      radius: 22,
      wallpaperOpacity: 85
    },
    crimson: {
      name: 'Crimson Noir',
      primary: '#ef4444',
      secondary: '#fb7185',
      tertiary: '#991b1b',
      bg: '#090507',
      surface: '#16090d',
      glassOpacity: 82,
      blur: 24,
      radius: 16,
      wallpaperOpacity: 65
    },
    ice: {
      name: 'Minimal Ice',
      primary: '#e2e8f0',
      secondary: '#94a3b8',
      tertiary: '#64748b',
      bg: '#0b0f14',
      surface: '#141a23',
      glassOpacity: 80,
      blur: 32,
      radius: 16,
      wallpaperOpacity: 45
    }
  };

  let themeState = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) || 'null');
      return saved && typeof saved === 'object'
        ? { template: 'aurora', ...THEME_TEMPLATES.aurora, ...saved }
        : { template: 'aurora', ...THEME_TEMPLATES.aurora };
    } catch {
      return { template: 'aurora', ...THEME_TEMPLATES.aurora };
    }
  })();

  let layoutOffsets = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LAYOUT_OFFSETS_KEY) || 'null');
      return saved && typeof saved === 'object' ? saved : {};
    } catch {
      return {};
    }
  })();

  let isThemePanelOpen = false;
  let isLayoutEditMode = false;

  function hexToRgba(hex, alpha01) {
    const clean = String(hex || '#0d101a').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
    const num = parseInt(full, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${Math.max(0.15, Math.min(0.98, alpha01)).toFixed(2)})`;
  }

  function applyCustomTheme() {
    if (isRetuneModernPresentation()) return;
    const root = document.documentElement;
    root.setAttribute('data-ytm-custom-theme', 'true');
    root.style.setProperty('--neon-cyan', themeState.primary);
    root.style.setProperty('--neon-magenta', themeState.secondary);
    root.style.setProperty('--neon-violet', themeState.tertiary);
    root.style.setProperty('--ytm-theme-bg', themeState.bg);
    root.style.setProperty('--ytm-theme-surface', hexToRgba(themeState.surface, (themeState.glassOpacity ?? 72) / 100));
    root.style.setProperty('--ytm-theme-blur', `${themeState.blur ?? 26}px`);
    root.style.setProperty('--ytm-theme-radius', `${themeState.radius ?? 20}px`);
    root.style.setProperty('--ytm-wallpaper-opacity', String(((themeState.wallpaperOpacity ?? 80) / 100).toFixed(2)));
    playerVisGradient = null;
    lyricsVisGradient = null;
  }

  function saveThemeState() {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(themeState));
    } catch {
      // Ignore
    }
    universalStorageSet({ [THEME_STORAGE_KEY]: themeState }).catch(() => {});
    if (window.retuneApp && typeof window.retuneApp.syncThemeState === 'function') {
      window.retuneApp.syncThemeState({ ...themeState });
    }
  }

  function saveLayoutOffsets() {
    try {
      localStorage.setItem(LAYOUT_OFFSETS_KEY, JSON.stringify(layoutOffsets));
    } catch {
      // Ignore
    }
    universalStorageSet({ [LAYOUT_OFFSETS_KEY]: layoutOffsets }).catch(() => {});
  }

  function computeClampedTranslation(el, savedEntry) {
    if (!el || !savedEntry) return null;
    const curX = parseFloat(el.style.getPropertyValue('--ytm-move-x')) || 0;
    const curY = parseFloat(el.style.getPropertyValue('--ytm-move-y')) || 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const baseLeft = rect.left - curX;
    const baseTop = rect.top - curY;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const padX = 10;
    const minTop = isDesktopEnvironment() ? 40 : 8;
    const maxLeft = Math.max(padX, vw - rect.width - padX);
    const maxTop = Math.max(minTop, vh - rect.height - 10);

    const rawX = Number(savedEntry.x) || 0;
    const rawY = Number(savedEntry.y) || 0;
    const targetLeft = rawX === 0 ? baseLeft : Math.max(padX, Math.min(maxLeft, baseLeft + rawX));
    const targetTop = rawY === 0 ? baseTop : Math.max(minTop, Math.min(maxTop, baseTop + rawY));

    return {
      dx: Math.round(targetLeft - baseLeft),
      dy: Math.round(targetTop - baseTop)
    };
  }

  function applyAllLayoutOffsets() {
    document.querySelectorAll('[data-ytm-movable]').forEach((el) => {
      const id = el.getAttribute('data-ytm-movable');
      const pos = id ? layoutOffsets[id] : null;
      if (!pos) {
        el.style.removeProperty('--ytm-move-x');
        el.style.removeProperty('--ytm-move-y');
        el.removeAttribute('data-ytm-moved');
        return;
      }
      const computed = computeClampedTranslation(el, pos);
      if (computed && (computed.dx !== 0 || computed.dy !== 0)) {
        el.style.setProperty('--ytm-move-x', `${computed.dx}px`);
        el.style.setProperty('--ytm-move-y', `${computed.dy}px`);
        el.setAttribute('data-ytm-moved', 'true');
      } else {
        el.style.removeProperty('--ytm-move-x');
        el.style.removeProperty('--ytm-move-y');
        el.removeAttribute('data-ytm-moved');
      }
    });
  }

  function createThemeButton() {
    const btn = document.createElement('button');
    btn.id = THEME_BTN_ID;
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Open Theme & Layout Studio');
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('data-tooltip', 'Theme & Layout Studio');

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute(
      'd',
      'M12 2a10 10 0 0 0-1 19.95c1.1.1 1.5-.75 1.5-1.5 0-.7-.02-1.45-.02-2.2 0-1.1.9-2 2-2h2.3A5.2 5.2 0 0 0 22 11.1C22 6.08 17.52 2 12 2Zm-4.5 9a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Zm3-3.5a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Zm4.5 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Zm2.5 3.5a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Z'
    );
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);

    const dot = document.createElement('span');
    dot.className = 'ytm-theme-dot';

    btn.appendChild(svg);
    btn.appendChild(dot);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleThemePanel();
    });

    return btn;
  }

  function ensureThemePanelDOM() {
    let panel = document.getElementById(THEME_PANEL_ID);
    if (panel) return panel;

    panel = document.createElement('div');
    panel.id = THEME_PANEL_ID;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Theme & Layout Studio');

    const templateChipsHtml = Object.entries(THEME_TEMPLATES)
      .map(([key, tpl]) => `<button type="button" class="ytm-fx-chip" data-template="${key}">${tpl.name}</button>`)
      .join('');

    window.__retuneSetHtml?.(panel, `
      <div class="ytm-fx-header">
        <div>
          <div class="ytm-fx-title">Theme &amp; Layout Studio</div>
          <div class="ytm-fx-subtitle">Templates, custom colors, glass &amp; free-move layout</div>
        </div>
        <div class="ytm-fx-header-btns">
          <button type="button" class="ytm-cyber-mini-btn" id="ytm-theme-close">Close</button>
        </div>
      </div>

      <div class="ytm-fx-section">
        <div class="ytm-fx-section-title"><span>Theme Templates</span></div>
        <div class="ytm-fx-chips" id="ytm-theme-templates">${templateChipsHtml}</div>
      </div>

      <div class="ytm-fx-section">
        <div class="ytm-fx-section-title"><span>Custom Theme Builder</span></div>
        <div class="ytm-theme-color-grid">
          <label class="ytm-theme-color-item"><span>Primary</span><input type="color" id="ytm-t-primary"></label>
          <label class="ytm-theme-color-item"><span>Secondary</span><input type="color" id="ytm-t-secondary"></label>
          <label class="ytm-theme-color-item"><span>Tertiary</span><input type="color" id="ytm-t-tertiary"></label>
          <label class="ytm-theme-color-item"><span>Surface</span><input type="color" id="ytm-t-surface"></label>
          <label class="ytm-theme-color-item"><span>Backdrop</span><input type="color" id="ytm-t-bg"></label>
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Glass Opacity</span><span class="ytm-fx-row-val" id="ytm-t-opacity-val">72%</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-t-opacity" min="25" max="96" step="1">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Glass Blur</span><span class="ytm-fx-row-val" id="ytm-t-blur-val">26px</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-t-blur" min="0" max="48" step="1">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Corner Radius</span><span class="ytm-fx-row-val" id="ytm-t-radius-val">20px</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-t-radius" min="0" max="32" step="1">
        </div>
        <div class="ytm-fx-row">
          <div class="ytm-fx-row-label"><span>Ambient Art Opacity</span><span class="ytm-fx-row-val" id="ytm-t-wall-val">80%</span></div>
          <input type="range" class="ytm-fx-slider" id="ytm-t-wall" min="0" max="100" step="2">
        </div>
      </div>

      <div class="ytm-fx-section">
        <div class="ytm-fx-section-title"><span>Move &amp; Resize Elements</span></div>
        <label class="ytm-fx-toggle-row">
          <span>Layout Edit Mode (Drag any panel/bar anywhere!)</span>
          <input type="checkbox" id="ytm-t-layout-edit">
        </label>
        <div class="ytm-fx-chips">
          <button type="button" class="ytm-cyber-mini-btn" id="ytm-t-reset-positions">Reset All Positions</button>
          <button type="button" class="ytm-cyber-mini-btn" id="ytm-t-reset-sizes">Reset All Sizes</button>
          <button type="button" class="ytm-cyber-mini-btn" id="ytm-t-reset-theme">Reset Theme</button>
        </div>
      </div>
    `);

    const syncThemeUi = () => {
      const setV = (sel, v) => { const el = panel.querySelector(sel); if (el) el.value = String(v); };
      const setT = (sel, t) => { const el = panel.querySelector(sel); if (el) el.textContent = t; };
      setV('#ytm-t-primary', themeState.primary);
      setV('#ytm-t-secondary', themeState.secondary);
      setV('#ytm-t-tertiary', themeState.tertiary);
      setV('#ytm-t-surface', themeState.surface);
      setV('#ytm-t-bg', themeState.bg);
      setV('#ytm-t-opacity', themeState.glassOpacity);
      setT('#ytm-t-opacity-val', `${themeState.glassOpacity}%`);
      setV('#ytm-t-blur', themeState.blur);
      setT('#ytm-t-blur-val', `${themeState.blur}px`);
      setV('#ytm-t-radius', themeState.radius);
      setT('#ytm-t-radius-val', `${themeState.radius}px`);
      setV('#ytm-t-wall', themeState.wallpaperOpacity);
      setT('#ytm-t-wall-val', `${themeState.wallpaperOpacity}%`);

      const editChk = panel.querySelector('#ytm-t-layout-edit');
      if (editChk) editChk.checked = isLayoutEditMode;

      panel.querySelectorAll('#ytm-theme-templates .ytm-fx-chip').forEach((chip) => {
        chip.classList.toggle('is-active', chip.dataset.template === themeState.template);
      });
    };

    panel.querySelectorAll('#ytm-theme-templates .ytm-fx-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const key = chip.dataset.template;
        if (!THEME_TEMPLATES[key]) return;
        themeState = { template: key, ...THEME_TEMPLATES[key] };
        applyCustomTheme();
        saveThemeState();
        syncThemeUi();
        showCyberToast(`Theme: ${THEME_TEMPLATES[key].name}`);
      });
    });

    const bindThemeInput = (sel, key, parseFn = (v) => v) => {
      panel.querySelector(sel)?.addEventListener('input', (e) => {
        themeState.template = 'custom';
        themeState[key] = parseFn(e.target.value);
        applyCustomTheme();
        saveThemeState();
        syncThemeUi();
      });
    };

    bindThemeInput('#ytm-t-primary', 'primary');
    bindThemeInput('#ytm-t-secondary', 'secondary');
    bindThemeInput('#ytm-t-tertiary', 'tertiary');
    bindThemeInput('#ytm-t-surface', 'surface');
    bindThemeInput('#ytm-t-bg', 'bg');
    bindThemeInput('#ytm-t-opacity', 'glassOpacity', parseInt);
    bindThemeInput('#ytm-t-blur', 'blur', parseInt);
    bindThemeInput('#ytm-t-radius', 'radius', parseInt);
    bindThemeInput('#ytm-t-wall', 'wallpaperOpacity', parseInt);

    panel.querySelector('#ytm-t-layout-edit')?.addEventListener('change', (e) => {
      isLayoutEditMode = Boolean(e.target.checked);
      if (isLayoutEditMode) {
        document.documentElement.setAttribute('data-ytm-layout-edit', 'true');
        showCyberToast('Layout Edit Mode ON — Drag any highlighted panel!');
      } else {
        document.documentElement.removeAttribute('data-ytm-layout-edit');
        showCyberToast('Layout Edit Mode OFF');
      }
    });

    panel.querySelector('#ytm-t-reset-positions')?.addEventListener('click', () => {
      layoutOffsets = {};
      saveLayoutOffsets();
      applyAllLayoutOffsets();
      showCyberToast('All panel positions reset');
    });

    panel.querySelector('#ytm-t-reset-sizes')?.addEventListener('click', () => {
      const sizeKeys = [
        'ytm_cyber_player_size',
        'ytm_cyber_side_panel_size',
        'ytm_cyber_sidebar_size',
        'ytm_cyber_playerbar_size',
        'ytm_cyber_deck_size',
        'ytm_cyber_telemetry_size',
        'ytm_cyber_search_size',
        'ytm_cyber_theme_panel_size'
      ];
      const diskReset = {};
      sizeKeys.forEach((k) => {
        diskReset[k] = null;
        try { localStorage.removeItem(k); } catch {}
      });
      universalStorageSet(diskReset).catch(() => {});
      const root = document.documentElement;
      [
        '--ytm-player-custom-width', '--ytm-player-custom-height',
        '--ytm-side-panel-width', '--ytm-side-panel-max-width', '--ytm-side-panel-height',
        '--ytm-sidebar-width', '--ytm-sidebar-height', '--ytm-sidebar-bottom',
        '--ytm-playerbar-width', '--ytm-playerbar-max-width', '--ytm-playerbar-height',
        '--ytm-deck-width', '--ytm-deck-height',
        '--ytm-telemetry-width', '--ytm-search-width',
        '--ytm-theme-panel-width', '--ytm-theme-panel-height'
      ].forEach((p) => root.style.removeProperty(p));
      [
        'data-ytm-player-resized', 'data-ytm-sidebar-resized',
        'data-ytm-deck-resized', 'data-ytm-telemetry-resized', 'data-ytm-search-resized'
      ].forEach((a) => root.removeAttribute(a));
      showCyberToast('All panel sizes reset');
    });

    panel.querySelector('#ytm-t-reset-theme')?.addEventListener('click', () => {
      themeState = { template: 'aurora', ...THEME_TEMPLATES.aurora };
      applyCustomTheme();
      saveThemeState();
      syncThemeUi();
      showCyberToast('Theme reset to Midnight Aurora');
    });

    panel.querySelector('#ytm-theme-close')?.addEventListener('click', () => toggleThemePanel(false));

    // Make Theme & Layout Studio itself draggable by its header anytime + resizable from bottom-right corner
    panel.setAttribute('data-ytm-movable', 'theme-panel');
    const savedPos = layoutOffsets['theme-panel'];
    if (savedPos) {
      const computed = computeClampedTranslation(panel, savedPos);
      if (computed && (computed.dx !== 0 || computed.dy !== 0)) {
        panel.style.setProperty('--ytm-move-x', `${computed.dx}px`);
        panel.style.setProperty('--ytm-move-y', `${computed.dy}px`);
        panel.setAttribute('data-ytm-moved', 'true');
      }
    }

    const headerEl = panel.querySelector('.ytm-fx-header');
    headerEl?.addEventListener('pointerdown', (e) => {
      if (e.target.closest?.('button')) return;
      e.preventDefault();
      e.stopPropagation();
      const curX = parseFloat(panel.style.getPropertyValue('--ytm-move-x')) || 0;
      const curY = parseFloat(panel.style.getPropertyValue('--ytm-move-y')) || 0;
      const rect = panel.getBoundingClientRect();
      const baseLeft = rect.left - curX;
      const baseTop = rect.top - curY;
      const startX = e.clientX;
      const startY = e.clientY;
      let lastComputed = { dx: curX, dy: curY, rx: 0, ry: 0 };

      panel.setAttribute('data-ytm-moved', 'true');
      const onMove = (ev) => {
        const padX = 10;
        const minTop = isDesktopEnvironment() ? 40 : 8;
        const maxLeft = Math.max(padX, window.innerWidth - rect.width - padX);
        const maxTop = Math.max(minTop, window.innerHeight - rect.height - 10);
        const spanX = Math.max(0, maxLeft - padX);
        const spanY = Math.max(0, maxTop - minTop);
        const clampedLeft = Math.max(padX, Math.min(maxLeft, baseLeft + curX + (ev.clientX - startX)));
        const clampedTop = Math.max(minTop, Math.min(maxTop, baseTop + curY + (ev.clientY - startY)));
        lastComputed = {
          dx: Math.round(clampedLeft - baseLeft),
          dy: Math.round(clampedTop - baseTop),
          rx: spanX > 0 ? (clampedLeft - padX) / spanX : 0,
          ry: spanY > 0 ? (clampedTop - minTop) / spanY : 0
        };
        panel.style.setProperty('--ytm-move-x', `${lastComputed.dx}px`);
        panel.style.setProperty('--ytm-move-y', `${lastComputed.dy}px`);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        layoutOffsets['theme-panel'] = {
          x: lastComputed.dx,
          y: lastComputed.dy,
          rx: Number(lastComputed.rx.toFixed(5)),
          ry: Number(lastComputed.ry.toFixed(5))
        };
        saveLayoutOffsets();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    const THEME_PANEL_SIZE_KEY = 'ytm_cyber_theme_panel_size';
    const applyThemePanelSize = (w, h) => {
      const root = document.documentElement;
      if (!w || !h) {
        root.style.removeProperty('--ytm-theme-panel-width');
        root.style.removeProperty('--ytm-theme-panel-height');
        return null;
      }
      const cw = Math.round(Math.max(320, Math.min(window.innerWidth - 24, w)));
      const ch = Math.round(Math.max(260, Math.min(window.innerHeight - 110, h)));
      root.style.setProperty('--ytm-theme-panel-width', `${cw}px`);
      root.style.setProperty('--ytm-theme-panel-height', `${ch}px`);
      return { w: cw, h: ch };
    };
    try {
      const rawTp = localStorage.getItem(THEME_PANEL_SIZE_KEY);
      if (rawTp) {
        const parsed = JSON.parse(rawTp);
        if (parsed?.w && parsed?.h) applyThemePanelSize(parsed.w, parsed.h);
      }
    } catch {}
    universalStorageGet([THEME_PANEL_SIZE_KEY]).then((res) => {
      const d = res?.[THEME_PANEL_SIZE_KEY];
      if (d?.w && d?.h) applyThemePanelSize(d.w, d.h);
    }).catch(() => {});

    const tpResize = document.createElement('button');
    tpResize.type = 'button';
    tpResize.className = 'ytm-theme-panel-resize-handle';
    tpResize.title = 'Drag to resize Theme Studio • Double-click to reset';
    window.__retuneSetHtml?.(tpResize, '<svg viewBox="0 0 24 24"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" stroke-linecap="round" stroke-linejoin="round"/></svg>');
    tpResize.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      applyThemePanelSize(null, null);
      try { localStorage.removeItem(THEME_PANEL_SIZE_KEY); } catch {}
      universalStorageSet({ [THEME_PANEL_SIZE_KEY]: null }).catch(() => {});
      showCyberToast('Theme Studio size reset');
    });
    tpResize.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      tpResize.classList.add('is-dragging');
      const rect = panel.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const startW = rect.width;
      const startH = rect.height;
      let lastSize = { w: startW, h: startH };
      const onMove = (ev) => {
        lastSize = applyThemePanelSize(startW + (ev.clientX - startX), startH + (ev.clientY - startY)) || lastSize;
      };
      const onUp = () => {
        tpResize.classList.remove('is-dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        try { localStorage.setItem(THEME_PANEL_SIZE_KEY, JSON.stringify(lastSize)); } catch {}
        universalStorageSet({ [THEME_PANEL_SIZE_KEY]: lastSize }).catch(() => {});
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
    panel.appendChild(tpResize);

    syncThemeUi();
    document.body.appendChild(panel);
    return panel;
  }

  function toggleThemePanel(forceState = null) {
    const panel = ensureThemePanelDOM();
    isThemePanelOpen = forceState !== null ? Boolean(forceState) : !isThemePanelOpen;
    panel.classList.toggle('is-open', isThemePanelOpen);
    const btn = document.getElementById(THEME_BTN_ID);
    if (btn) {
      btn.classList.toggle('is-theme-active', isThemePanelOpen || isLayoutEditMode);
      btn.setAttribute('aria-pressed', isThemePanelOpen ? 'true' : 'false');
    }
  }

  function injectCustomPlayerBarControls() {
    if (isRetuneModernPresentation()) return;
    const playerBar = querySelectorDeep('ytmusic-player-bar');
    if (!playerBar) return;

    const rightControlsGroup =
      playerBar.querySelector('.right-controls-buttons') ||
      playerBar.querySelector('.right-controls');
    if (!rightControlsGroup) return;

    const expandButton = rightControlsGroup.querySelector(
      '.toggle-player-page-button, tp-yt-paper-icon-button.toggle-player-page-button'
    );

    if (!document.getElementById(LYRICS_BTN_ID)) {
      const lyricsBtn = createLyricsButton();
      if (expandButton && expandButton.parentNode === rightControlsGroup) {
        rightControlsGroup.insertBefore(lyricsBtn, expandButton);
      } else {
        rightControlsGroup.appendChild(lyricsBtn);
      }
    }

    if (!document.getElementById(PIP_BTN_ID)) {
      const pipBtn = createPipButton();
      if (expandButton && expandButton.parentNode === rightControlsGroup) {
        rightControlsGroup.insertBefore(pipBtn, expandButton);
      } else {
        rightControlsGroup.appendChild(pipBtn);
      }
    }

    // Group secondary FX / Visualizer / Theme triggers into progressive-disclosure overflow popover
    let popover = document.getElementById('retune-media-quick-popover');
    if (!popover && document.body) {
      popover = document.createElement('div');
      popover.id = 'retune-media-quick-popover';
      popover.className = 'hidden';
      popover.setAttribute('role', 'menu');
      popover.setAttribute('aria-label', 'Retune Media Tools');
      document.body.appendChild(popover);
    }

    if (popover) {
      const ensureMenuRow = (id, label, createFn) => {
        if (document.getElementById(id)) return;
        const btn = createFn();
        const span = document.createElement('span');
        span.textContent = label;
        btn.appendChild(span);
        popover.appendChild(btn);
      };
      ensureMenuRow(VIS_BTN_ID, 'Audio Visualizer', createVisualizerButton);
      ensureMenuRow(FX_BTN_ID, 'Speed & Audio FX', createFxButton);
      ensureMenuRow(THEME_BTN_ID, 'Theme & Layout Studio', createThemeButton);
    }

    if (!document.getElementById('retune-media-more-btn')) {
      const moreBtn = document.createElement('button');
      moreBtn.id = 'retune-media-more-btn';
      moreBtn.type = 'button';
      moreBtn.setAttribute('aria-label', 'More Retune Tools');
      moreBtn.setAttribute('aria-haspopup', 'menu');
      moreBtn.setAttribute('aria-expanded', 'false');
      moreBtn.setAttribute('data-tooltip', 'Retune Tools');
      window.__retuneSetHtml?.(moreBtn, '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>');

      const closePopover = () => {
        const pop = document.getElementById('retune-media-quick-popover');
        if (pop) pop.classList.add('hidden');
        moreBtn.classList.remove('is-open');
        moreBtn.setAttribute('aria-expanded', 'false');
      };

      moreBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const pop = document.getElementById('retune-media-quick-popover');
        if (!pop) return;
        const nextOpen = pop.classList.contains('hidden');
        if (nextOpen) {
          const r = moreBtn.getBoundingClientRect();
          const popW = 224;
          const clampedLeft = Math.max(12, Math.min(window.innerWidth - popW - 12, r.left));
          pop.style.left = `${Math.round(clampedLeft)}px`;
          pop.style.right = 'auto';
          pop.style.bottom = `${Math.max(76, Math.round(window.innerHeight - r.top + 10))}px`;
        }
        pop.classList.toggle('hidden', !nextOpen);
        moreBtn.classList.toggle('is-open', nextOpen);
        moreBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
      });

      if (!window.__retuneMediaPopoverDismissBound) {
        window.__retuneMediaPopoverDismissBound = true;
        document.addEventListener('click', (ev) => {
          const pop = document.getElementById('retune-media-quick-popover');
          const mBtn = document.getElementById('retune-media-more-btn');
          if (!pop || pop.classList.contains('hidden')) return;
          if (!pop.contains(ev.target) && ev.target !== mBtn && !mBtn?.contains(ev.target)) {
            pop.classList.add('hidden');
            mBtn?.classList.remove('is-open');
            mBtn?.setAttribute('aria-expanded', 'false');
          }
        });
        document.addEventListener('keydown', (ev) => {
          if (ev.key === 'Escape') {
            closePopover();
          }
        });
      }

      if (expandButton && expandButton.parentNode === rightControlsGroup) {
        rightControlsGroup.insertBefore(moreBtn, expandButton);
      } else {
        rightControlsGroup.appendChild(moreBtn);
      }
    }

    updateVisualizerButtonState();
    updatePipButtonState(Boolean(document.pictureInPictureElement));
    updateFxButtonState();
  }

  // ===========================================================================
  // 13. FRAMER-MOTION SPRING PHYSICS ENGINE & HOLOGRAPHIC PLAYER HUD
  // ===========================================================================

  const springStates = new WeakMap();
  const magneticBoundButtons = new WeakSet();
  let framerStageBoundPlayer = null;
  let framerTabPillHoveredTab = null;
  let lastDeckTrackSig = '';

  /**
   * Real Hooke's Law damped harmonic oscillator spring physics (Framer Motion core equation).
   * Only schedules requestAnimationFrame while the spring has non-zero displacement/velocity.
   */
  function animateSpring(el, targets, config = {}, onUpdate) {
    if (!el) return;
    const stiffness = config.stiffness || 320;
    const damping = config.damping || 24;
    const mass = config.mass || 1;

    let state = springStates.get(el);
    if (!state) {
      state = {
        values: {},
        velocities: {},
        targets: {},
        rafId: null
      };
      springStates.set(el, state);
    }

    let needsStep = false;
    let initializedAny = false;
    for (const key of Object.keys(targets)) {
      if (!(key in state.values)) {
        state.values[key] = targets[key];
        state.velocities[key] = 0;
        initializedAny = true;
      }
      state.targets[key] = targets[key];
      if (
        Math.abs(state.values[key] - targets[key]) > 0.04 ||
        Math.abs(state.velocities[key] || 0) > 0.08
      ) {
        needsStep = true;
      }
    }

    if (initializedAny && !needsStep && typeof onUpdate === 'function') {
      onUpdate(state.values);
    }

    if (!needsStep || state.rafId) return;

    let lastTime = performance.now();
    const step = (now) => {
      const dt = Math.min((now - lastTime) / 1000, 0.032) || 0.016;
      lastTime = now;
      let stillMoving = false;

      for (const key of Object.keys(state.targets)) {
        const current = state.values[key];
        const target = state.targets[key];
        const velocity = state.velocities[key] || 0;

        const displacement = current - target;
        const springForce = -stiffness * displacement;
        const dampingForce = -damping * velocity;
        const acceleration = (springForce + dampingForce) / mass;

        const nextVelocity = velocity + acceleration * dt;
        const nextValue = current + nextVelocity * dt;

        if (Math.abs(nextVelocity) > 0.08 || Math.abs(target - nextValue) > 0.04) {
          stillMoving = true;
          state.values[key] = nextValue;
          state.velocities[key] = nextVelocity;
        } else {
          state.values[key] = target;
          state.velocities[key] = 0;
        }
      }

      if (typeof onUpdate === 'function') {
        onUpdate(state.values);
      }

      if (stillMoving) {
        state.rafId = requestAnimationFrame(step);
      } else {
        state.rafId = null;
      }
    };

    state.rafId = requestAnimationFrame(step);
  }

  function bindFramerSpringButton(btn, maxPull = 5) {
    if (!btn || magneticBoundButtons.has(btn)) return;
    magneticBoundButtons.add(btn);

    const applyTransform = (vals) => {
      const x = vals.x || 0;
      const y = vals.y || 0;
      const scale = vals.scale ?? 1;
      if (Math.abs(x) < 0.05 && Math.abs(y) < 0.05 && Math.abs(scale - 1) < 0.005) {
        btn.style.transform = '';
      } else {
        btn.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(3)})`;
      }
    };

    btn.addEventListener('pointermove', (e) => {
      if (!currentSettings.cyberThemeEnabled) return;
      const r = btn.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const relX = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      const relY = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      animateSpring(
        btn,
        { x: relX * maxPull, y: relY * maxPull - 1.5, scale: 1.08 },
        { stiffness: 360, damping: 20, mass: 0.7 },
        applyTransform
      );
    });

    btn.addEventListener('pointerdown', () => {
      if (!currentSettings.cyberThemeEnabled) return;
      animateSpring(
        btn,
        { x: 0, y: 1, scale: 0.88 },
        { stiffness: 520, damping: 22, mass: 0.6 },
        applyTransform
      );
    });

    btn.addEventListener('pointerup', () => {
      if (!currentSettings.cyberThemeEnabled) return;
      animateSpring(
        btn,
        { x: 0, y: -2, scale: 1.08 },
        { stiffness: 380, damping: 16, mass: 0.7 },
        applyTransform
      );
    });

    btn.addEventListener('pointerleave', () => {
      animateSpring(
        btn,
        { x: 0, y: 0, scale: 1 },
        { stiffness: 280, damping: 20, mass: 0.8 },
        applyTransform
      );
    });
  }

  function syncFramerTabPill() {
    if (isRetuneModernPresentation()) return;
    const tabGroup = querySelectorDeep('ytmusic-player-page tp-yt-paper-tabs');
    if (!tabGroup) return;

    let pill = tabGroup.querySelector('#ytm-framer-tab-pill');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'ytm-framer-tab-pill';
      tabGroup.insertBefore(pill, tabGroup.firstChild);
    }

    const tabs = Array.from(tabGroup.querySelectorAll('tp-yt-paper-tab'));
    if (tabs.length === 0) return;

    tabs.forEach((tab) => {
      if (!tab.dataset.framerTabBound) {
        tab.dataset.framerTabBound = 'true';
        tab.addEventListener('pointerenter', () => {
          framerTabPillHoveredTab = tab;
          syncFramerTabPill();
        });
        tab.addEventListener('pointerleave', () => {
          if (framerTabPillHoveredTab === tab) {
            framerTabPillHoveredTab = null;
            syncFramerTabPill();
          }
        });
      }
    });

    const selectedTab =
      framerTabPillHoveredTab ||
      tabs.find(
        (t) =>
          t.classList.contains('iron-selected') || t.getAttribute('aria-selected') === 'true'
      ) ||
      tabs[0];

    if (!selectedTab) return;
    const groupRect = tabGroup.getBoundingClientRect();
    const tabRect = selectedTab.getBoundingClientRect();
    if (groupRect.width <= 0 || tabRect.width <= 0) return;

    const targetX = tabRect.left - groupRect.left;
    const targetW = tabRect.width;

    animateSpring(
      pill,
      { x: targetX, w: targetW },
      { stiffness: 420, damping: 28, mass: 0.75 },
      (vals) => {
        pill.style.transform = `translate3d(${(vals.x || 0).toFixed(1)}px, 0, 0)`;
        pill.style.width = `${Math.max(40, vals.w || targetW).toFixed(1)}px`;
      }
    );
  }

  function updateFramerDeckMeta(precomputedMeta = null, precomputedLiveState = null) {
    const deck = document.getElementById('ytm-framer-deck-card');
    if (!deck) return;

    const meta = precomputedMeta || getNowPlayingMeta();
    const titleEl = deck.querySelector('.ytm-framer-deck-title');
    const artistEl = deck.querySelector('.ytm-framer-deck-artist');
    const eqLabel = deck.querySelector('.ytm-framer-eq-label');
    const playBtn = deck.querySelector('[data-framer-action="play-pause"]');

    const liveState = precomputedLiveState || getLivePlaybackState();
    const isPlaying = liveState.isPlaying;

    setTextIfChanged(titleEl, meta.title || 'Ready to Vibe');
    if (artistEl) {
      const albumSuffix = meta.album ? ` • ${meta.album}` : '';
      setTextIfChanged(artistEl, (meta.artist || 'Retune Audio Engine') + albumSuffix);
    }
    setTextIfChanged(eqLabel, isPlaying ? 'LIVE AUDIO' : 'STANDBY');
    setTextIfChanged(playBtn, isPlaying ? 'Pause' : 'Play');

    const sig = buildTrackSignature(meta);
    if (sig && sig !== lastDeckTrackSig) {
      lastDeckTrackSig = sig;
      const metaBox = deck.querySelector('.ytm-framer-deck-meta');
      if (metaBox) {
        const st = springStates.get(metaBox);
        if (st) {
          st.values.y = 14;
          st.values.scale = 0.94;
          st.values.opacity = 0.2;
        }
        animateSpring(
          metaBox,
          { y: 0, scale: 1, opacity: 1 },
          { stiffness: 320, damping: 22, mass: 0.8 },
          (vals) => {
            metaBox.style.transform = `translate3d(0, ${(vals.y || 0).toFixed(2)}px, 0) scale(${(vals.scale ?? 1).toFixed(3)})`;
            metaBox.style.opacity = String((vals.opacity ?? 1).toFixed(2));
          }
        );
      }
    }
  }

  let lastFramerEnsureTime = 0;

  function ensureFramerMotionPlayerElements(force = false, precomputedMeta = null, precomputedLiveState = null) {
    if (!currentSettings.cyberThemeEnabled || isRetuneModernPresentation()) return;
    const now = performance.now();
    if (!force && now - lastFramerEnsureTime < 450) {
      updateFramerDeckMeta(precomputedMeta, precomputedLiveState);
      return;
    }
    lastFramerEnsureTime = now;

    const mainPanel = queryCached('mainPanel', 'ytmusic-player-page #main-panel');
    const player = queryCached('ytmPlayerOrId', 'ytmusic-player-page ytmusic-player, ytmusic-player-page #player');

    // Strip YouTube Music's inline padding on #main-panel so #player NEVER drifts behind #side-panel
    if (mainPanel) {
      if (mainPanel.style.padding && mainPanel.style.padding !== '0px') {
        mainPanel.style.padding = '0px';
      }

      if (!mainPanel.querySelector('.ytm-framer-orbital-ring.ring-outer')) {
        const outerRing = document.createElement('div');
        outerRing.className = 'ytm-framer-orbital-ring ring-outer';
        const innerRing = document.createElement('div');
        innerRing.className = 'ytm-framer-orbital-ring ring-inner';
        mainPanel.insertBefore(innerRing, mainPanel.firstChild);
        mainPanel.insertBefore(outerRing, mainPanel.firstChild);
      }

      if (!document.getElementById('ytm-framer-deck-card')) {
        const deck = document.createElement('div');
        deck.id = 'ytm-framer-deck-card';

        const topRow = document.createElement('div');
        topRow.className = 'ytm-framer-deck-top';

        const metaCol = document.createElement('div');
        metaCol.className = 'ytm-framer-deck-meta';

        const titleEl = document.createElement('div');
        titleEl.className = 'ytm-framer-deck-title';
        titleEl.textContent = 'Ready to Vibe';

        const artistEl = document.createElement('div');
        artistEl.className = 'ytm-framer-deck-artist';
        artistEl.textContent = 'Retune Audio Engine';

        metaCol.appendChild(titleEl);
        metaCol.appendChild(artistEl);

        const eqPill = document.createElement('div');
        eqPill.className = 'ytm-framer-eq-pill';

        const eqBars = document.createElement('div');
        eqBars.className = 'ytm-framer-eq-bars';
        for (let i = 0; i < 5; i++) {
          const bar = document.createElement('span');
          bar.className = 'ytm-framer-eq-bar';
          eqBars.appendChild(bar);
        }

        const eqLabel = document.createElement('span');
        eqLabel.className = 'ytm-framer-eq-label';
        eqLabel.textContent = 'LIVE AUDIO';

        eqPill.appendChild(eqBars);
        eqPill.appendChild(eqLabel);

        topRow.appendChild(metaCol);
        topRow.appendChild(eqPill);

        const actionsRow = document.createElement('div');
        actionsRow.className = 'ytm-framer-deck-actions';

        const makeDeckBtn = (label, actionId, extraClass = '') => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `ytm-framer-action-btn ${extraClass}`.trim();
          b.dataset.framerAction = actionId;
          b.textContent = label;
          bindFramerSpringButton(b, 4);
          return b;
        };

        const rewindBtn = makeDeckBtn('-10s', 'rewind');
        rewindBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const v = queryActiveVideoElement();
          if (v) {
            v.currentTime = Math.max(0, v.currentTime - 10);
            dispatchDiscordPresence(true);
            showCyberToast(`Rewound to ${formatTimestampForPill(v.currentTime)}`);
          }
        });

        const playPauseBtn = makeDeckBtn('Pause', 'play-pause', 'is-primary');
        playPauseBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const v = queryActiveVideoElement();
          if (v) {
            if (v.paused) v.play();
            else v.pause();
          } else {
            querySelectorDeep('#play-pause-button')?.click();
          }
        });

        const forwardBtn = makeDeckBtn('+10s', 'forward');
        forwardBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const v = queryActiveVideoElement();
          if (v) {
            v.currentTime = Math.min(v.duration || v.currentTime + 10, v.currentTime + 10);
            dispatchDiscordPresence(true);
            showCyberToast(`Skipped to ${formatTimestampForPill(v.currentTime)}`);
          }
        });

        const lyricsDeckBtn = makeDeckBtn('Lyrics', 'lyrics');
        lyricsDeckBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleLyricsOverlay();
        });

        const visDeckBtn = makeDeckBtn('Wave', 'visualizer');
        visDeckBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleVisualizer();
        });

        const fxDeckBtn = makeDeckBtn('FX / Speed', 'fx');
        fxDeckBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleFxPanel();
        });

        document.documentElement.removeAttribute('data-ytm-prism-mode');

        actionsRow.appendChild(rewindBtn);
        actionsRow.appendChild(playPauseBtn);
        actionsRow.appendChild(forwardBtn);
        actionsRow.appendChild(lyricsDeckBtn);
        actionsRow.appendChild(visDeckBtn);
        actionsRow.appendChild(fxDeckBtn);

        deck.appendChild(topRow);
        deck.appendChild(actionsRow);
        mainPanel.appendChild(deck);
      }
    }

    // Bind Framer-Motion 3D spring tilt + specular glare layer + drag-to-resize handle on #player
    const PLAYER_SIZE_STORAGE_KEY = 'ytm_cyber_player_size';
    const applySavedPlayerSize = (widthPx, heightPx) => {
      const root = document.documentElement;
      root.removeAttribute('data-ytm-video-theater');
      if (!widthPx || !heightPx || !Number.isFinite(widthPx) || !Number.isFinite(heightPx)) {
        root.style.removeProperty('--ytm-player-custom-width');
        root.style.removeProperty('--ytm-player-custom-height');
        root.removeAttribute('data-ytm-player-resized');
        return;
      }
      const maxW = Math.max(280, Math.min(window.innerWidth - 390, 1280));
      const maxH = Math.max(180, Math.min(window.innerHeight - 280, 900));
      const clampedW = Math.round(Math.max(280, Math.min(maxW, widthPx)));
      const clampedH = Math.round(Math.max(180, Math.min(maxH, heightPx)));
      root.style.setProperty('--ytm-player-custom-width', `${clampedW}px`);
      root.style.setProperty('--ytm-player-custom-height', `${clampedH}px`);
      root.setAttribute('data-ytm-player-resized', 'true');
      const videoEl = querySelectorDeep('ytmusic-player video.html5-main-video, ytmusic-player #movie_player video');
      if (videoEl) {
        videoEl.style.setProperty('width', '100%', 'important');
        videoEl.style.setProperty('height', '100%', 'important');
        videoEl.style.setProperty('left', '0px', 'important');
        videoEl.style.setProperty('top', '0px', 'important');
        videoEl.style.setProperty('object-fit', 'contain', 'important');
      }
      window.dispatchEvent(new Event('resize'));
    };

    if (!window.__ytmFullscreenSyncBound) {
      window.__ytmFullscreenSyncBound = true;
      document.addEventListener('fullscreenchange', () => {
        const isFs = Boolean(document.fullscreenElement);
        document.documentElement.setAttribute('data-ytm-fullscreen', isFs ? 'true' : 'false');
        if (isFs && framerStageBoundPlayer) {
          framerStageBoundPlayer.style.transform = '';
        }
      });
    }

    if (player && player !== framerStageBoundPlayer) {
      framerStageBoundPlayer = player;
      try {
        const rawSize = localStorage.getItem(PLAYER_SIZE_STORAGE_KEY);
        if (rawSize) {
          const parsed = JSON.parse(rawSize);
          if (parsed?.w >= 280 && parsed?.h >= 180) {
            applySavedPlayerSize(parsed.w, parsed.h);
          }
        }
      } catch {
        // Ignore storage errors
      }
      universalStorageGet([PLAYER_SIZE_STORAGE_KEY])
        .then((res) => {
          const diskSize = res?.[PLAYER_SIZE_STORAGE_KEY];
          if (diskSize && diskSize.w >= 280 && diskSize.h >= 180) {
            applySavedPlayerSize(diskSize.w, diskSize.h);
            try {
              localStorage.setItem(PLAYER_SIZE_STORAGE_KEY, JSON.stringify(diskSize));
            } catch {
              // Ignore
            }
          }
        })
        .catch(() => {});

      if (!player.querySelector('.ytm-framer-glare-layer')) {
        const glare = document.createElement('div');
        glare.className = 'ytm-framer-glare-layer';
        player.appendChild(glare);
      }

      let isResizingPlayer = false;
      if (!player.querySelector('.ytm-player-resize-handle')) {
        const handle = document.createElement('button');
        handle.type = 'button';
        handle.className = 'ytm-player-resize-handle';
        handle.title = 'Drag to resize freely • Double-click to reset';
        handle.setAttribute('aria-label', 'Resize video player');
        window.__retuneSetHtml?.(handle, '<svg viewBox="0 0 24 24"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" stroke-linecap="round" stroke-linejoin="round"/></svg>');

        handle.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });

        handle.addEventListener('dblclick', (e) => {
          e.preventDefault();
          e.stopPropagation();
          applySavedPlayerSize(null, null);
          try {
            localStorage.removeItem(PLAYER_SIZE_STORAGE_KEY);
          } catch {
            // Ignore
          }
          universalStorageSet({ [PLAYER_SIZE_STORAGE_KEY]: null }).catch(() => {});
          showCyberToast('Video size reset to default');
        });

        handle.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          isResizingPlayer = true;
          handle.classList.add('is-dragging');
          player.style.transform = '';

          const rect = player.getBoundingClientRect();
          const startX = e.clientX;
          const startY = e.clientY;
          const startWidth = rect.width || 540;
          const startHeight = rect.height || 304;

          const onPointerMove = (moveEvent) => {
            if (!isResizingPlayer) return;
            const nextW = startWidth + (moveEvent.clientX - startX);
            const nextH = startHeight + (moveEvent.clientY - startY);
            applySavedPlayerSize(nextW, nextH);
          };

          const onPointerUp = () => {
            isResizingPlayer = false;
            handle.classList.remove('is-dragging');
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            try {
              const w = parseInt(
                document.documentElement.style.getPropertyValue('--ytm-player-custom-width'),
                10
              );
              const h = parseInt(
                document.documentElement.style.getPropertyValue('--ytm-player-custom-height'),
                10
              );
              if (Number.isFinite(w) && Number.isFinite(h) && w >= 280 && h >= 180) {
                const payload = { w, h };
                localStorage.setItem(PLAYER_SIZE_STORAGE_KEY, JSON.stringify(payload));
                universalStorageSet({ [PLAYER_SIZE_STORAGE_KEY]: payload }).catch(() => {});
              }
            } catch {
              // Ignore
            }
          };

          window.addEventListener('pointermove', onPointerMove);
          window.addEventListener('pointerup', onPointerUp);
        });

        player.appendChild(handle);
      }

      const isPlayerFullscreen = () =>
        player.getAttribute('player-ui-state') === 'FULLSCREEN' ||
        Boolean(document.fullscreenElement) ||
        document.documentElement.getAttribute('data-ytm-fullscreen') === 'true' ||
        Boolean(queryCached('playerPage', 'ytmusic-player-page')?.hasAttribute('player-fullscreened'));

      const applyStageSpring = (vals) => {
        if (
          player.getAttribute('player-ui-state') === 'MINIPLAYER' ||
          isPlayerFullscreen() ||
          isResizingPlayer
        ) {
          player.style.transform = '';
          return;
        }
        const rx = vals.rx || 0;
        const ry = vals.ry || 0;
        const sc = vals.scale ?? 1;
        if (Math.abs(rx) < 0.05 && Math.abs(ry) < 0.05 && Math.abs(sc - 1) < 0.004) {
          player.style.transform = '';
        } else {
          player.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(${sc.toFixed(3)})`;
        }
      };

      player.addEventListener('pointermove', (e) => {
        if (
          !currentSettings.cyberThemeEnabled ||
          player.getAttribute('player-ui-state') === 'MINIPLAYER' ||
          isPlayerFullscreen() ||
          isResizingPlayer
        ) {
          return;
        }
        const r = player.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        const px = (e.clientX - r.left) / r.width;
        const py = (e.clientY - r.top) / r.height;
        player.style.setProperty('--glare-x', `${Math.round(px * 100)}%`);
        player.style.setProperty('--glare-y', `${Math.round(py * 100)}%`);

        const rotateY = (px - 0.5) * 14;
        const rotateX = (0.5 - py) * 14;
        animateSpring(
          player,
          { rx: rotateX, ry: rotateY, scale: 1.028 },
          { stiffness: 260, damping: 20, mass: 0.9 },
          applyStageSpring
        );
      });

      player.addEventListener('pointerleave', () => {
        if (isPlayerFullscreen()) {
          player.style.transform = '';
          return;
        }
        animateSpring(
          player,
          { rx: 0, ry: 0, scale: 1 },
          { stiffness: 220, damping: 18, mass: 1 },
          applyStageSpring
        );
      });
    }

    // Bind reusable drag-to-resize handles for Right Side Panel, Left Sidebar & Bottom Player Bar
    const bindSurfaceResize = ({
      targetEl,
      handleClass,
      storageKey,
      titleText,
      showIcon = true,
      invertY = false,
      widthOnly = false,
      applySize,
      resetLabel
    }) => {
      if (!targetEl || isRetuneModernPresentation()) return;
      if (!window.__ytmRestoredResizeKeys) window.__ytmRestoredResizeKeys = new Set();
      if (!window.__ytmRestoredResizeKeys.has(storageKey)) {
        window.__ytmRestoredResizeKeys.add(storageKey);
        try {
          const raw = localStorage.getItem(storageKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && Number.isFinite(parsed.w)) {
              applySize(parsed.w, parsed.h);
            }
          }
        } catch {
          // Ignore storage errors
        }
        universalStorageGet([storageKey])
          .then((res) => {
            const diskVal = res?.[storageKey];
            if (diskVal && Number.isFinite(diskVal.w)) {
              applySize(diskVal.w, diskVal.h);
              try {
                localStorage.setItem(storageKey, JSON.stringify(diskVal));
              } catch {
                // Ignore
              }
            }
          })
          .catch(() => {});
      }

      if (targetEl.querySelector(`.${handleClass}`)) return;
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = handleClass;
      handle.title = titleText;
      handle.setAttribute('aria-label', titleText);
      if (showIcon) {
        window.__retuneSetHtml?.(handle, '<svg viewBox="0 0 24 24"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" stroke-linecap="round" stroke-linejoin="round"/></svg>');
      }

      handle.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });

      handle.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        applySize(null, null);
        try {
          localStorage.removeItem(storageKey);
        } catch {
          // Ignore
        }
        universalStorageSet({ [storageKey]: null }).catch(() => {});
        showCyberToast(resetLabel);
      });

      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        handle.classList.add('is-dragging');
        const rect = targetEl.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const startW = rect.width;
        const startH = rect.height;
        let lastSize = { w: startW, h: startH };

        const onMove = (ev) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          const nextW = startW + (invertY ? dx * 2 : dx);
          const nextH = widthOnly ? startH : startH + (invertY ? -dy : dy);
          lastSize = applySize(nextW, nextH) || lastSize;
        };

        const onUp = () => {
          handle.classList.remove('is-dragging');
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          try {
            if (lastSize && Number.isFinite(lastSize.w)) {
              localStorage.setItem(storageKey, JSON.stringify(lastSize));
              universalStorageSet({ [storageKey]: lastSize }).catch(() => {});
            }
          } catch {
            // Ignore
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      targetEl.appendChild(handle);
    };

    // 1) Right-Side Panel (#side-panel)
    const sidePanelEl = querySelectorDeep('ytmusic-player-page #side-panel, ytmusic-player-page .side-panel');
    bindSurfaceResize({
      targetEl: sidePanelEl,
      handleClass: 'ytm-side-panel-resize-handle',
      storageKey: 'ytm_cyber_side_panel_size',
      titleText: 'Drag to resize panel • Double-click to reset',
      resetLabel: 'Side panel size reset to default',
      applySize: (w, h) => {
        const root = document.documentElement;
        if (!w || !h) {
          root.style.removeProperty('--ytm-side-panel-width');
          root.style.removeProperty('--ytm-side-panel-max-width');
          root.style.removeProperty('--ytm-side-panel-height');
          return null;
        }
        const cw = Math.round(Math.max(300, Math.min(window.innerWidth * 0.65, w)));
        const ch = Math.round(Math.max(260, Math.min(window.innerHeight * 0.85, h)));
        root.style.setProperty('--ytm-side-panel-width', `${cw}px`);
        root.style.setProperty('--ytm-side-panel-max-width', `${cw}px`);
        root.style.setProperty('--ytm-side-panel-height', `${ch}px`);
        syncFramerTabPill();
        return { w: cw, h: ch };
      }
    });

    // 2) Left Sidebar (#guide) — X & Y axis
    const guideEl = querySelectorDeep('tp-yt-app-drawer#guide, ytmusic-app-layout #guide');
    bindSurfaceResize({
      targetEl: guideEl,
      handleClass: 'ytm-sidebar-resize-handle',
      storageKey: 'ytm_cyber_sidebar_size',
      titleText: 'Drag to resize sidebar (X & Y) • Double-click to reset',
      resetLabel: 'Sidebar size reset to default',
      applySize: (w, h) => {
        const root = document.documentElement;
        if (!w || !h) {
          root.style.removeProperty('--ytm-sidebar-width');
          root.style.removeProperty('--ytm-sidebar-height');
          root.style.removeProperty('--ytm-sidebar-bottom');
          root.removeAttribute('data-ytm-sidebar-resized');
          return null;
        }
        const cw = Math.round(Math.max(180, Math.min(480, w)));
        const ch = Math.round(Math.max(220, Math.min(window.innerHeight - 132, h)));
        root.style.setProperty('--ytm-sidebar-width', `${cw}px`);
        root.style.setProperty('--ytm-sidebar-height', `${ch}px`);
        root.style.setProperty('--ytm-sidebar-bottom', 'auto');
        root.setAttribute('data-ytm-sidebar-resized', 'true');
        return { w: cw, h: ch };
      }
    });

    // 3) Bottom Player Bar (ytmusic-player-bar)
    const playerBarEl = querySelectorDeep('ytmusic-player-bar');
    bindSurfaceResize({
      targetEl: playerBarEl,
      handleClass: 'ytm-playerbar-resize-handle',
      storageKey: 'ytm_cyber_playerbar_size',
      titleText: 'Drag to resize player bar • Double-click to reset',
      invertY: true,
      resetLabel: 'Player bar size reset to default',
      applySize: (w, h) => {
        const root = document.documentElement;
        if (!w || !h) {
          root.style.removeProperty('--ytm-playerbar-width');
          root.style.removeProperty('--ytm-playerbar-max-width');
          root.style.removeProperty('--ytm-playerbar-height');
          return null;
        }
        const cw = Math.round(Math.max(620, Math.min(window.innerWidth * 0.98, w)));
        const ch = Math.round(Math.max(64, Math.min(156, h)));
        root.style.setProperty('--ytm-playerbar-width', `${cw}px`);
        root.style.setProperty('--ytm-playerbar-max-width', `${cw}px`);
        root.style.setProperty('--ytm-playerbar-height', `${ch}px`);
        return { w: cw, h: ch };
      }
    });

    // 4) Now-Playing Deck Card (#ytm-framer-deck-card)
    const deckEl = document.getElementById('ytm-framer-deck-card');
    bindSurfaceResize({
      targetEl: deckEl,
      handleClass: 'ytm-deck-resize-handle',
      storageKey: 'ytm_cyber_deck_size',
      titleText: 'Drag to resize deck • Double-click to reset',
      resetLabel: 'Deck card size reset',
      applySize: (w, h) => {
        const root = document.documentElement;
        if (!w || !h) {
          root.style.removeProperty('--ytm-deck-width');
          root.style.removeProperty('--ytm-deck-height');
          root.removeAttribute('data-ytm-deck-resized');
          return null;
        }
        const cw = Math.round(Math.max(300, Math.min(window.innerWidth * 0.65, w)));
        const ch = Math.round(Math.max(88, Math.min(240, h)));
        root.style.setProperty('--ytm-deck-width', `${cw}px`);
        root.style.setProperty('--ytm-deck-height', `${ch}px`);
        root.setAttribute('data-ytm-deck-resized', 'true');
        return { w: cw, h: ch };
      }
    });

    // 5) Center Nav Telemetry Pill (#ytm-cyber-nav-telemetry)
    const telemetryEl = document.getElementById(NAV_TELEMETRY_ID);
    bindSurfaceResize({
      targetEl: telemetryEl,
      handleClass: 'ytm-telemetry-resize-handle',
      storageKey: 'ytm_cyber_telemetry_size',
      titleText: 'Drag to resize now-playing pill • Double-click to reset',
      showIcon: false,
      widthOnly: true,
      resetLabel: 'Now-playing pill size reset',
      applySize: (w) => {
        const root = document.documentElement;
        if (!w) {
          root.style.removeProperty('--ytm-telemetry-width');
          root.removeAttribute('data-ytm-telemetry-resized');
          return null;
        }
        const cw = Math.round(Math.max(160, Math.min(620, w)));
        root.style.setProperty('--ytm-telemetry-width', `${cw}px`);
        root.setAttribute('data-ytm-telemetry-resized', 'true');
        return { w: cw, h: 0 };
      }
    });

    // 6) Top-Right Search Dock (#ytm-cyber-search-dock)
    const searchDockEl = document.getElementById('ytm-cyber-search-dock');
    bindSurfaceResize({
      targetEl: searchDockEl,
      handleClass: 'ytm-search-resize-handle',
      storageKey: 'ytm_cyber_search_size',
      titleText: 'Drag to resize search bar • Double-click to reset',
      showIcon: false,
      widthOnly: true,
      resetLabel: 'Search bar width reset',
      applySize: (w) => {
        const root = document.documentElement;
        if (!w) {
          root.style.removeProperty('--ytm-search-width');
          root.removeAttribute('data-ytm-search-resized');
          return null;
        }
        const cw = Math.round(Math.max(150, Math.min(440, w)));
        root.style.setProperty('--ytm-search-width', `${cw}px`);
        root.setAttribute('data-ytm-search-resized', 'true');
        return { w: cw, h: 0 };
      }
    });

    // Bind Free-Move Dragging (active when Layout Edit Mode is ON — viewport-clamped & ratio-anchored)
    const bindMovableElement = (el, id) => {
      if (!el) return;
      if (el.getAttribute('data-ytm-movable') !== id) {
        el.setAttribute('data-ytm-movable', id);
      }
      if (el.dataset.ytmMoveBound === 'true') return;
      el.dataset.ytmMoveBound = 'true';

      const saved = layoutOffsets[id];
      if (saved) {
        const computed = computeClampedTranslation(el, saved);
        if (computed && (computed.dx !== 0 || computed.dy !== 0)) {
          el.style.setProperty('--ytm-move-x', `${computed.dx}px`);
          el.style.setProperty('--ytm-move-y', `${computed.dy}px`);
          el.setAttribute('data-ytm-moved', 'true');
        }
      }

      el.addEventListener('pointerdown', (e) => {
        if (!isLayoutEditMode) return;
        if (e.target.closest?.('button.ytm-player-resize-handle, button.ytm-side-panel-resize-handle, button.ytm-sidebar-resize-handle, button.ytm-playerbar-resize-handle, button.ytm-deck-resize-handle, button.ytm-telemetry-resize-handle, button.ytm-search-resize-handle')) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const curX = parseFloat(el.style.getPropertyValue('--ytm-move-x')) || 0;
        const curY = parseFloat(el.style.getPropertyValue('--ytm-move-y')) || 0;
        const rect = el.getBoundingClientRect();
        const baseLeft = rect.left - curX;
        const baseTop = rect.top - curY;
        const startX = e.clientX;
        const startY = e.clientY;
        let lastComputed = { dx: curX, dy: curY, rx: 0, ry: 0 };

        el.setAttribute('data-ytm-moved', 'true');
        const onMove = (ev) => {
          const padX = 10;
          const minTop = isDesktopEnvironment() ? 40 : 8;
          const maxLeft = Math.max(padX, window.innerWidth - rect.width - padX);
          const maxTop = Math.max(minTop, window.innerHeight - rect.height - 10);
          const spanX = Math.max(0, maxLeft - padX);
          const spanY = Math.max(0, maxTop - minTop);

          const rawLeft = baseLeft + curX + (ev.clientX - startX);
          const rawTop = baseTop + curY + (ev.clientY - startY);
          const clampedLeft = Math.max(padX, Math.min(maxLeft, rawLeft));
          const clampedTop = Math.max(minTop, Math.min(maxTop, rawTop));

          lastComputed = {
            dx: Math.round(clampedLeft - baseLeft),
            dy: Math.round(clampedTop - baseTop),
            rx: spanX > 0 ? (clampedLeft - padX) / spanX : 0,
            ry: spanY > 0 ? (clampedTop - minTop) / spanY : 0
          };
          el.style.setProperty('--ytm-move-x', `${lastComputed.dx}px`);
          el.style.setProperty('--ytm-move-y', `${lastComputed.dy}px`);
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          if (lastComputed.dx === 0 && lastComputed.dy === 0) {
            el.removeAttribute('data-ytm-moved');
            delete layoutOffsets[id];
          } else {
            layoutOffsets[id] = {
              x: lastComputed.dx,
              y: lastComputed.dy
            };
          }
          saveLayoutOffsets();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      }, true);
    };

    bindMovableElement(player, 'player');
    bindMovableElement(deckEl, 'deck');
    bindMovableElement(sidePanelEl, 'side-panel');
    bindMovableElement(guideEl, 'sidebar');
    bindMovableElement(playerBarEl, 'playerbar');
    bindMovableElement(document.getElementById(NAV_HUB_ID), 'nav-hub');
    bindMovableElement(telemetryEl, 'nav-telemetry');
    bindMovableElement(searchDockEl, 'search-dock');

    // Bind Framer-Motion magnetic spring physics to transport bar controls
    const transportSelector =
      'ytmusic-player-bar #play-pause-button, ytmusic-player-bar .previous-button, ytmusic-player-bar .next-button, #ytm-cyber-vis-btn, #ytm-cyber-lyrics-btn, #ytm-cyber-pip-btn';
    const directTransport = document.querySelectorAll(transportSelector);
    const transportButtons =
      directTransport.length > 0 ? Array.from(directTransport) : querySelectorAllDeep(transportSelector);
    for (const btn of transportButtons) {
      bindFramerSpringButton(btn, 5);
    }

    syncFramerTabPill();
    updateFramerDeckMeta();
  }

  // ===========================================================================
  // 14. LIFECYCLE, DISCORD RPC HEARTBEAT & SPA MUTATION OBSERVER
  // ===========================================================================

  let scheduledReconcile = false;
  let lastReconcileAt = 0;
  let reconcileTimerId = null;

  function reconcileSpaState() {
    scheduledReconcile = false;
    reconcileTimerId = null;
    lastReconcileAt = performance.now();

    injectDesktopTitleBar();
    initLastfmScrobbler();
    initDreamcodConnectUi();

    const video = queryActiveVideoElement();
    const liveState = getLivePlaybackState(video);
    const meta = getNowPlayingMeta();

    enhanceNavAndRelocateSearch(meta);
    elevateNativeModalsAndToasts();
    injectCustomPlayerBarControls();
    initButtonPulseMicroInteractions();
    ensureAmbientWallpaperContainer();
    ensureVisualizerCanvases();
    syncAmbientWallpaper(meta);
    injectCyberThemeIntoShadowRoots();
    evaluateNativeLyricsTabHijack();
    ensureFramerMotionPlayerElements(false, meta, liveState);

    if (video) {
      bindVideoListeners(video);
      applyPlaybackSpeedAndPitch(video);
      if (hasActiveAudioDsp()) ensureAudioDspChain(video);
    }
    applyVideoFx();
    updateFxButtonState();
    syncDocumentPlaybackState(liveState);
    initPlayerBarObserver();

    const sig = buildTrackSignature(meta);
    if (meta.title && sig && sig !== lastTrackSignature) {
      refreshTrackAndLyrics(false, meta);
    }
  }

  let playerBarCheckScheduled = false;

  function initPlayerBarObserver() {
    if (playerBarObserver) return;
    const playerBar = queryCached('playerBar', 'ytmusic-player-bar');
    if (!playerBar) return;

    playerBarObserver = new MutationObserver((mutations) => {
      let relevant = false;
      for (const m of mutations) {
        const t = m.target;
        const el = t?.nodeType === 1 ? t : t?.parentElement;
        if (el?.closest?.('.time-info, #progress-bar, .volume-slider, tp-yt-paper-slider')) {
          continue;
        }
        relevant = true;
        break;
      }
      if (!relevant || playerBarCheckScheduled) return;
      playerBarCheckScheduled = true;
      requestAnimationFrame(() => {
        playerBarCheckScheduled = false;
        const meta = getNowPlayingMeta();
        const sig = buildTrackSignature(meta);
        if (meta.title && sig && sig !== lastTrackSignature) {
          refreshTrackAndLyrics(false, meta);
        }
      });
    });

    playerBarObserver.observe(playerBar, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['src', 'title', 'href']
    });
  }

  function scheduleReconcile() {
    if (scheduledReconcile || reconcileTimerId !== null) return;
    const elapsed = performance.now() - lastReconcileAt;
    if (elapsed >= 180) {
      scheduledReconcile = true;
      requestAnimationFrame(reconcileSpaState);
    } else {
      reconcileTimerId = setTimeout(() => {
        reconcileTimerId = null;
        if (!scheduledReconcile) {
          scheduledReconcile = true;
          requestAnimationFrame(reconcileSpaState);
        }
      }, Math.max(32, Math.round(180 - elapsed)));
    }
  }

  let repeatOneNearEndTimer = null;

  function scheduleRepeatOneNearEndGuard(video, liveState) {
    if (!video || video.paused || video.ended || !isRepeatOneActive()) {
      if (repeatOneNearEndTimer) {
        clearTimeout(repeatOneNearEndTimer);
        repeatOneNearEndTimer = null;
      }
      return;
    }
    const dur = liveState.duration || video.duration || 0;
    const cur = liveState.currentTime ?? video.currentTime ?? 0;
    const remaining = dur - cur;
    if (dur > 3 && remaining > 0 && remaining <= 3.0 && !repeatOneNearEndTimer) {
      const tickNearEnd = () => {
        repeatOneNearEndTimer = null;
        const v = trackedVideoElement;
        if (!v || v.paused || v.ended || !isRepeatOneActive()) return;
        if (checkRepeatOnePreEndLoop(v)) return;
        if (Number.isFinite(v.duration) && v.duration - v.currentTime <= 3.0) {
          repeatOneNearEndTimer = setTimeout(tickNearEnd, 80);
        }
      };
      repeatOneNearEndTimer = setTimeout(tickNearEnd, 80);
    }
  }

  function initObservers() {
    reconcileSpaState();
    initNativeLyricsTabObserver();
    initPlayerBarObserver();

    const appObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        const target = m.target;
        if (
          target &&
          target.nodeType === 1 &&
          (target.id === 'ytm-framer-deck-card' ||
            target.id === TITLEBAR_ID ||
            target.id === SIDE_LYRICS_HOST_ID ||
            target.id === LYRICS_OVERLAY_ID ||
            target.id === LASTFM_MODAL_ID ||
            target.id === DREAMCOD_MODAL_ID ||
            target.id === LRCLIB_CONTRIBUTE_MODAL_ID ||
            target.id === FX_PANEL_ID ||
            target.id === THEME_PANEL_ID ||
            target.id === NAV_HUB_ID ||
            target.id === NAV_TELEMETRY_ID ||
            target.id === 'ytm-cyber-search-dock' ||
            target.id === TOAST_ID ||
            target.id === 'ytm-framer-tab-pill' ||
            target.closest?.(
              `#ytm-framer-deck-card, #${TITLEBAR_ID}, #${SIDE_LYRICS_HOST_ID}, #${LYRICS_OVERLAY_ID}, #${LASTFM_MODAL_ID}, #${DREAMCOD_MODAL_ID}, #${LRCLIB_CONTRIBUTE_MODAL_ID}, #${FX_PANEL_ID}, #${THEME_PANEL_ID}, #${NAV_HUB_ID}, #${NAV_TELEMETRY_ID}, #ytm-cyber-search-dock, #${TOAST_ID}, #movie_player, tp-yt-paper-ripple, #progress-bar`
            ))
        ) {
          continue;
        }
        scheduleReconcile();
        break;
      }
    });

    appObserver.observe(document.documentElement, {
      childList: true,
      subtree: true
    });

    window.addEventListener(
      'resize',
      () => {
        syncFramerTabPill();
        applyAllLayoutOffsets();
      },
      { passive: true }
    );

    window.addEventListener('yt-navigate-finish', () => {
      elevateNativeModalsAndToasts();
      scheduleTrackTransitionChecks();
    });
    window.addEventListener('yt-page-data-updated', () => {
      elevateNativeModalsAndToasts();
      scheduleTrackTransitionChecks();
    });

    // 250ms Lyric Line & Gapless Wrap Sync Loop (idle-aware, skips work when paused & lyrics closed)
    setInterval(() => {
      const activeVideo = trackedVideoElement || queryActiveVideoElement();
      const isActivePlaying = Boolean(activeVideo && !activeVideo.paused && !activeVideo.ended);
      if (isActivePlaying) {
        lastActivePlayingAt = performance.now();
      }
      const needsLyricsTick = isLyricsOverlayOpen || isNativeLyricsTabActive || isLrclibContributeOpen;
      if (!isActivePlaying && !needsLyricsTick) {
        return;
      }

      if (activeVideo && checkRepeatOnePreEndLoop(activeVideo)) {
        return;
      }
      const liveState = getLivePlaybackState(activeVideo);
      if (isActivePlaying) {
        scheduleRepeatOneNearEndGuard(activeVideo, liveState);
      }

      const cur = liveState.currentTime;
      const wrappedToStart = lastObservedVideoTime > 5 && cur < 2.2;
      lastObservedVideoTime = cur;

      if (wrappedToStart) {
        const meta = getNowPlayingMeta();
        const sig = buildTrackSignature(meta);
        if (meta.title && sig && sig !== lastTrackSignature) {
          refreshTrackAndLyrics(false, meta);
        } else {
          activeLyricIndex = -1;
          dispatchDiscordPresence(true, '', meta, liveState);
          if (isLyricsOverlayOpen || isNativeLyricsTabActive) {
            syncActiveLyricLineToVideoTime(true);
          }
        }
      } else if (isLyricsOverlayOpen || isNativeLyricsTabActive) {
        syncActiveLyricLineToVideoTime(false);
      }
      if (isLrclibContributeOpen) {
        const stampBtn = document.getElementById('ytm-lrclib-c-stamp');
        if (stampBtn) {
          setTextIfChanged(stampBtn, `Sync Line (${formatCleanTime(cur)})`);
        }
      }
    }, 250);

    // 1-second Discord Rich Presence, Last.fm Scrobbler & Track Telemetry Heartbeat
    let heartbeatCount = 0;
    setInterval(() => {
      heartbeatCount++;
      initPlayerBarObserver();

      const video = queryActiveVideoElement();
      const liveState = getLivePlaybackState(video);
      const meta = getNowPlayingMeta();

      syncAmbientWallpaper(meta);
      syncDocumentPlaybackState(liveState);
      ensureFramerMotionPlayerElements(false, meta, liveState);
      dispatchDiscordPresence(false, '', meta, liveState);
      tickLastfmScrobbler();

      // Slow safety DOM reconciliation every 5s (mutation observers handle real-time changes)
      if (heartbeatCount % 5 === 0) {
        enhanceNavAndRelocateSearch(meta);
        elevateNativeModalsAndToasts();
        injectCyberThemeIntoShadowRoots();
        evaluateNativeLyricsTabHijack();
      }

      const sig = buildTrackSignature(meta);
      if (meta.title && sig) {
        refreshTrackAndLyrics(false, meta);
        if (isNativeLyricsTabActive || isLyricsOverlayOpen) {
          updateLyricsOverlayHeader(meta);
        }
      }
    }, 1000);
  }

  try {
    window.__retuneYtmServices = {
      openLastfmModal: () => openLastfmModal(),
      openDreamcodModal: () => openDreamcodModal(),
      openLyricsOverlay: () => toggleLyricsOverlay(),
      toggleLyricsOverlay: (flag) => toggleLyricsOverlay(flag),
      openFxPanel: () => toggleFxPanel(),
      cleanupLegacyModernDom
    };
  } catch {}

  loadSettings().finally(() => {
    applyCustomTheme();
    hydrateFxStateFromDisk();
    universalStorageGet([THEME_STORAGE_KEY, LAYOUT_OFFSETS_KEY])
      .then((res) => {
        if (res?.[THEME_STORAGE_KEY] && typeof res[THEME_STORAGE_KEY] === 'object') {
          themeState = { ...themeState, ...res[THEME_STORAGE_KEY] };
          applyCustomTheme();
        }
        if (res?.[LAYOUT_OFFSETS_KEY] && typeof res[LAYOUT_OFFSETS_KEY] === 'object') {
          layoutOffsets = res[LAYOUT_OFFSETS_KEY];
          applyAllLayoutOffsets();
        }
      })
      .catch(() => {});
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initObservers, { once: true });
    } else {
      initObservers();
    }
  });
})();
