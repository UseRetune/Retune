(() => {
  'use strict';

  const api = window.retuneShell;
  const UI = window.RetuneUI;
  const Icons = window.RetuneAppIcons;
  if (!api || !UI) return;

  let shellState = null;
  let currentFilter = 'all';
  let currentSearch = '';
  let launcherSection = 'apps'; // 'apps' | 'playlists' | 'identity'
  let launcherOpen = true;
  let inspectorOpen = false;
  let inspectorTab = 'studio';
  let inspectorRenderSeq = 0;
  let inspectorLastKey = '';
  let inspectorInFlightKey = '';
  let inspectorHasRenderedContent = false;

  function withIpcTimeout(promise, ms = 4000, fallback = null) {
    if (!promise || typeof promise.then !== 'function') return Promise.resolve(promise ?? fallback);
    let timer = null;
    return Promise.race([
      promise.catch(() => fallback),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      })
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  function makeInspectorCardMessage(title, detail, actions = [], isError = false) {
    const card = document.createElement('div');
    card.className = isError ? 'insp-error-card' : 'insp-loading-card';
    const heading = document.createElement('strong');
    heading.textContent = title;
    const body = document.createElement('div');
    body.className = 'muted small-meta';
    body.textContent = detail;
    card.append(heading, body);
    if (actions.length > 0) {
      const row = document.createElement('div');
      row.className = 'chip-grid';
      for (const act of actions) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = act.className || 'btn-secondary';
        b.textContent = act.label;
        b.addEventListener('click', act.onClick);
        row.appendChild(b);
      }
      card.appendChild(row);
    }
    return card;
  }

  function computeInspectorStateKey() {
    const app = shellState?.activeApp;
    const prof = shellState?.activeProfile;
    const prefs = shellState?.prefs || {};
    const exp = shellState?.experienceState;
    return JSON.stringify([
      inspectorTab,
      app?.id || '',
      prof?.id || '',
      prof?.updatedAt || '',
      shellState?.activeTab?.id || '',
      prefs.presentationMode || '',
      prefs.shellTheme || '',
      prefs.shellPaletteMode || '',
      prefs.visualQuality || '',
      prefs.typographyPreset || '',
      prefs.playbackBarStyle || '',
      prefs.visualizerStyle || '',
      prefs.windowMaterial || '',
      prefs.safeMode ? 1 : 0,
      prefs.miniPlayerCompatibility || 'none',
      prefs.chrome?.tabPosition || '',
      prefs.chrome?.tabStyle || '',
      prefs.chrome?.density || '',
      prefs.atmosphere?.enabled ? 1 : 0,
      prefs.presentation?.deckArrangement || '',
      prefs.presentation?.panelOpen ? 1 : 0,
      exp?.activeExperienceId || '',
      exp?.undoCount || 0,
      exp?.redoCount || 0,
      (shellState?.savedLayouts || []).length,
      (shellState?.savedEnvironments || []).length,
      (shellState?.chromiumExtensions || []).length
    ]);
  }
  let modalEditAppId = null;
  let workspaceDrawerOpen = false;
  let modeDrawerOpen = false;
  let renamingWorkspaceId = null;
  let suppressTabClickId = null;
  let cmdPaletteOpen = false;
  let cmdPaletteItems = [];
  let cmdPaletteIndex = 0;
  let cmdPalettePrevFocus = null;
  let lastWindowGeoHint = { isFullscreen: false, isMaximized: false, isSystemRtl: false, systemLocale: 'en-US' };
  let wcoSyncRaf = 0;

  function syncWindowControlsGeometry(hint = null) {
    if (hint && typeof hint === 'object') {
      lastWindowGeoHint = { ...lastWindowGeoHint, ...hint };
    }
    const geo = window.RetuneTitlebarGeometry;
    if (!geo || typeof geo.computeTitlebarInsets !== 'function') return;
    const wco = typeof navigator !== 'undefined' ? navigator.windowControlsOverlay : null;
    const overlayVisible = Boolean(wco && wco.visible);
    let rect = null;
    if (overlayVisible && typeof wco.getTitlebarAreaRect === 'function') {
      try { rect = wco.getTitlebarAreaRect(); } catch { rect = null; }
    }
    const isSystemRtl = Boolean(
      lastWindowGeoHint.isSystemRtl ||
      shellState?.isSystemRtl ||
      (geo.isRtlLocale && geo.isRtlLocale(shellState?.systemLocale || navigator?.language || ''))
    );
    const insets = geo.computeTitlebarInsets({
      rect,
      viewportWidth: window.innerWidth,
      overlayVisible,
      isFullscreen: Boolean(lastWindowGeoHint.isFullscreen || document.fullscreenElement),
      isRtlFallback: isSystemRtl
    });
    const root = document.documentElement;
    root.style.setProperty('--rt-wco-pad-left', `${insets.leftInset}px`);
    root.style.setProperty('--rt-wco-pad-right', `${insets.rightInset}px`);
    root.setAttribute('data-wco-side', insets.overlaySide);
    root.setAttribute('data-wco-source', insets.source);
  }

  function scheduleWindowControlsSync(hint = null) {
    if (hint && typeof hint === 'object') {
      lastWindowGeoHint = { ...lastWindowGeoHint, ...hint };
    }
    if (wcoSyncRaf) return;
    wcoSyncRaf = requestAnimationFrame(() => {
      wcoSyncRaf = 0;
      syncWindowControlsGeometry();
    });
  }

  const $ = (id) => document.getElementById(id);

  // Modal RetuneSelect instances
  const modalSelects = {
    category: null,
    session: null,
    nav: null,
    presentation: null
  };

  // Footer Startup RetuneSelect instances
  const footerSelects = {
    mode: null,
    target: null,
    presentation: null
  };

  function getChromeMetrics() {
    if (!shellState) {
      return { topChromeHeight: 36, leftRailWidth: 0, inspectorWidth: 0, overlayOpen: launcherOpen };
    }
    const mode = shellState.effectivePresentationMode || 'workspace';
    const chrome = shellState.prefs?.chrome || {};
    const bar = $('chrome-bar');
    const wsDrawer = $('workspace-drawer');
    const mDrawer = $('mode-drawer');
    const immBar = $('immersive-recovery-bar');
    const barHeight = bar && !bar.classList.contains('hidden') ? Math.round(bar.getBoundingClientRect().height || 36) : 0;
    const wsHeight = wsDrawer && !wsDrawer.classList.contains('hidden') ? Math.round(wsDrawer.getBoundingClientRect().height || 44) : 0;
    const modeHeight = mDrawer && !mDrawer.classList.contains('hidden') ? Math.round(mDrawer.getBoundingClientRect().height || 44) : 0;
    const immHeight = immBar && !immBar.classList.contains('hidden') ? Math.round(immBar.getBoundingClientRect().height || 38) : 0;

    let topChromeHeight = barHeight + wsHeight + modeHeight;
    let leftRailWidth = 0;

    if (!launcherOpen) {
      if (mode === 'immersive') {
        topChromeHeight = shellState.immersiveRecoveryRevealed ? Math.max(38, immHeight) : 0;
        leftRailWidth = 0;
      } else if (mode === 'auto-hide') {
        topChromeHeight = shellState.autoHideRevealed ? Math.max(36, barHeight + wsHeight + modeHeight) : 4;
        leftRailWidth = 0;
      } else if (mode === 'workspace' && chrome.tabPosition === 'vertical' && chrome.showTabs !== false) {
        leftRailWidth = 210;
      }
    }

    const ws = shellState.workspaces.find((w) => w.id === shellState.activeWorkspaceId) || shellState.workspaces[0];
    const emptyWs = !launcherOpen && (!ws || ws.tabs.length === 0 || !ws.activeTabId);

    return {
      topChromeHeight,
      leftRailWidth,
      inspectorWidth: inspectorOpen ? 380 : 0,
      overlayOpen:
        launcherOpen ||
        emptyWs ||
        cmdPaletteOpen ||
        !$('command-palette-modal')?.classList.contains('hidden') ||
        !$('add-app-modal').classList.contains('hidden') ||
        !$('crx-access-modal').classList.contains('hidden') ||
        !$('lyrics-timeline-studio-modal')?.classList.contains('hidden')
    };
  }

  function syncLayoutMetrics() {
    api.setLayoutMetrics(getChromeMetrics());
  }
  window.addEventListener('retune:sync-layout', syncLayoutMetrics);

  function initStaticSelectors() {
    footerSelects.mode = UI.createRetuneSelect({
      id: 'startup-mode-select',
      ariaLabel: 'Startup Behavior',
      minWidth: '175px',
      options: [
        { value: 'launcher', label: 'Open Retune Launcher' },
        { value: 'app', label: 'Launch App Directly' },
        { value: 'restore-workspace', label: 'Restore Last Workspace' },
        { value: 'workspace', label: 'Open Saved Workspace' }
      ],
      value: 'launcher',
      onChange: (val) => {
        api.updateShellPrefs({ startup: { mode: val } });
      }
    });
    $('mount-startup-mode-select').appendChild(footerSelects.mode.el);

    footerSelects.target = UI.createRetuneSelect({
      id: 'startup-target-select',
      ariaLabel: 'Startup Target Application or Workspace',
      minWidth: '170px',
      options: [],
      value: 'youtube-music',
      onChange: (val) => {
        const mode = shellState?.prefs?.startup?.mode || 'launcher';
        if (mode === 'workspace') {
          api.updateShellPrefs({ startup: { targetWorkspaceId: val } });
        } else {
          api.updateShellPrefs({ startup: { mode: 'app', targetAppId: val } });
        }
      }
    });
    $('mount-startup-target-select').appendChild(footerSelects.target.el);

    footerSelects.presentation = UI.createRetuneSelect({
      id: 'startup-presentation-select',
      ariaLabel: 'Startup Presentation Mode',
      minWidth: '126px',
      options: [
        { value: 'workspace', label: 'Workspace' },
        { value: 'standalone', label: 'Standalone' },
        { value: 'immersive', label: 'Immersive' },
        { value: 'auto-hide', label: 'Auto-hide' }
      ],
      value: 'workspace',
      onChange: (val) => {
        api.updateShellPrefs({ startup: { presentationMode: val } });
      }
    });
    $('mount-startup-mode-pres').appendChild(footerSelects.presentation.el);

    modalSelects.category = UI.createRetuneSelect({
      id: 'app-category-input',
      ariaLabel: 'Application Category',
      options: [
        { value: 'web', label: 'General Web' },
        { value: 'media', label: 'Media & Streaming' },
        { value: 'social', label: 'Social & Community' },
        { value: 'productivity', label: 'Productivity' },
        { value: 'custom', label: 'Custom Tooling' }
      ],
      value: 'web'
    });
    $('mount-app-category-select').appendChild(modalSelects.category.el);

    modalSelects.session = UI.createRetuneSelect({
      id: 'app-session-mode',
      ariaLabel: 'Session Isolation',
      options: [
        { value: 'isolated', label: 'Isolated Session (Recommended)' },
        { value: 'default', label: 'Shared Default Session' }
      ],
      value: 'isolated'
    });
    $('mount-app-session-select').appendChild(modalSelects.session.el);

    modalSelects.nav = UI.createRetuneSelect({
      id: 'app-nav-policy',
      ariaLabel: 'Navigation Policy',
      options: [
        { value: 'same-origin', label: 'Keep within primary origin' },
        { value: 'trusted-origins', label: 'Allow configured origins' }
      ],
      value: 'same-origin'
    });
    $('mount-app-nav-select').appendChild(modalSelects.nav.el);

    modalSelects.presentation = UI.createRetuneSelect({
      id: 'app-presentation-input',
      ariaLabel: 'Default Presentation Mode',
      options: [
        { value: 'inherit', label: 'Follow Global Mode' },
        { value: 'workspace', label: 'Workspace' },
        { value: 'standalone', label: 'Standalone' },
        { value: 'immersive', label: 'Immersive' },
        { value: 'auto-hide', label: 'Auto-hide' }
      ],
      value: 'inherit'
    });
    $('mount-app-pres-select').appendChild(modalSelects.presentation.el);
  }

  function formatDomain(url) {
    try {
      return new URL(url).host;
    } catch {
      return url || '';
    }
  }

  function renderTabStrip() {
    const strip = $('tab-strip');
    const rail = $('vertical-rail');
    const ws = shellState.workspaces.find((w) => w.id === shellState.activeWorkspaceId) || shellState.workspaces[0];
    const chrome = shellState.prefs?.chrome || {};
    const mode = shellState.effectivePresentationMode || 'workspace';
    const isVertical = mode === 'workspace' && chrome.tabPosition === 'vertical';
    const showTabs = mode === 'workspace' && chrome.showTabs !== false && chrome.tabPosition !== 'hidden';

    strip.innerHTML = '';
    rail.innerHTML = '';

    strip.classList.toggle('hidden', !showTabs || isVertical);
    rail.classList.toggle('hidden', !showTabs || !isVertical || launcherOpen);
    $('btn-new-tab').classList.toggle('hidden', mode !== 'workspace' || !showTabs);

    const target = isVertical ? rail : strip;
    const isCompact = chrome.tabPosition === 'compact';

    if (!showTabs) return;

    const detachedSet = new Set(shellState.detachedTabIds || []);
    const visibleTabs = ws.tabs.filter((t) => !detachedSet.has(t.id));

    for (let idx = 0; idx < visibleTabs.length; idx += 1) {
      const tab = visibleTabs[idx];
      const app = shellState.apps.find((a) => a.id === tab.appId) || { id: tab.appId, url: tab.url, name: tab.title };
      const el = document.createElement('div');
      el.className = `tab-item${tab.id === ws.activeTabId && !launcherOpen ? ' is-active' : ''}${isCompact ? ' is-compact' : ''}${tab.pinned ? ' is-pinned' : ''}${tab.muted ? ' is-muted' : ''}`;
      el.dataset.tabId = tab.id;
      el.dataset.tabIndex = String(idx);
      el.setAttribute('role', 'tab');
      el.setAttribute('aria-selected', tab.id === ws.activeTabId ? 'true' : 'false');
      el.title = `${tab.title}${tab.suspended ? ' (Paused)' : ''}`;

      const iconSlot = document.createElement('span');
      iconSlot.className = 'tab-icon-slot';
      Icons.renderAppIcon(iconSlot, app, 15);
      el.appendChild(iconSlot);

      if (tab.pinned) {
        const pinEl = document.createElement('span');
        pinEl.className = 'tab-pin-mark';
        pinEl.innerHTML = '<svg viewBox="0 0 12 12" width="10" height="10" fill="currentColor" aria-hidden="true"><circle cx="6" cy="6" r="2.6"/></svg>';
        el.appendChild(pinEl);
      }

      const title = document.createElement('span');
      title.className = 'tab-title';
      title.textContent = tab.title || tab.appId;
      el.appendChild(title);

      if (tab.playingAudio || tab.muted) {
        const eq = document.createElement('span');
        eq.className = `tab-audio-eq${tab.muted ? ' is-muted' : ''}`;
        eq.title = tab.muted ? 'Audio muted (click context menu to unmute)' : 'Playing audio';
        eq.innerHTML = '<span></span><span></span><span></span>';
        el.appendChild(eq);
      }

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'tab-close';
      close.innerHTML = '&times;';
      close.title = 'Close Tab (Middle-click or Ctrl+W)';
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        api.closeTab(tab.id);
      });
      el.appendChild(close);

      // Middle-click closes without activating or scrolling
      el.addEventListener('mousedown', (e) => {
        if (e.button === 1) {
          e.preventDefault();
          e.stopPropagation();
        }
      });
      el.addEventListener('auxclick', (e) => {
        if (e.button === 1) {
          e.preventDefault();
          e.stopPropagation();
          api.closeTab(tab.id);
        }
      });

      // Pointer-driven smooth drag-and-drop reordering + cross-window tear-off
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('.tab-close')) return;
        const startX = e.clientX;
        const startY = e.clientY;
        const origIndex = idx;
        let dragging = false;
        let escalatedCrossWindow = false;
        let dropIndex = origIndex;

        const clearIndicators = () => {
          target.querySelectorAll('.tab-item').forEach((n) => {
            n.classList.remove('drop-before', 'drop-after', 'is-dragging');
          });
        };

        const onMove = async (ev) => {
          const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (!dragging && dist < 6) return;
          if (!dragging) {
            dragging = true;
            el.classList.add('is-dragging');
            try {
              el.setPointerCapture(ev.pointerId);
            } catch {
              // synthetic pointer events without active pointerId
            }
          }

          // Cross-window browser-grade tear-off when dragged clearly outside horizontal tab strip
          const stripRect = target.getBoundingClientRect();
          const outsideStripY = !isVertical && (ev.clientY < stripRect.top - 28 || ev.clientY > stripRect.bottom + 42);
          if (!escalatedCrossWindow && outsideStripY && typeof api.startCrossWindowDrag === 'function') {
            escalatedCrossWindow = true;
            clearIndicators();
            const r = el.getBoundingClientRect();
            await api.startCrossWindowDrag({
              tabId: tab.id,
              sourceWindowId: 'main',
              cursorScreenX: ev.screenX,
              cursorScreenY: ev.screenY,
              offsetX: Math.round(e.clientX - r.left + 12),
              offsetY: Math.round(e.clientY)
            });
            return;
          }
          if (escalatedCrossWindow) {
            api.updateCrossWindowDrag?.({ x: ev.screenX, y: ev.screenY });
            return;
          }

          const siblings = Array.from(target.querySelectorAll('.tab-item'));
          siblings.forEach((n) => n.classList.remove('drop-before', 'drop-after'));
          dropIndex = origIndex;
          for (let s = 0; s < siblings.length; s += 1) {
            const sib = siblings[s];
            const rect = sib.getBoundingClientRect();
            const mid = isVertical ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
            const coord = isVertical ? ev.clientY : ev.clientX;
            const inSpan = isVertical
              ? coord >= rect.top - 8 && coord <= rect.bottom + 8
              : coord >= rect.left - 8 && coord <= rect.right + 8;
            if (inSpan) {
              const after = coord > mid;
              if (sib !== el) {
                sib.classList.add(after ? 'drop-after' : 'drop-before');
              }
              dropIndex = after ? (s > origIndex ? s : s + 1) : (s < origIndex ? s : Math.max(0, s - 1));
              break;
            }
          }
        };

        const onKey = (kev) => {
          if (kev.key === 'Escape' && escalatedCrossWindow) {
            cleanup();
            clearIndicators();
            api.cancelCrossWindowDrag?.();
          }
        };

        const cleanup = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          window.removeEventListener('keydown', onKey);
        };

        const onUp = () => {
          cleanup();
          if (dragging) {
            suppressTabClickId = tab.id;
            clearIndicators();
            if (escalatedCrossWindow) {
              api.completeCrossWindowDrag?.();
            } else if (dropIndex !== origIndex) {
              api.reorderTab(tab.id, dropIndex);
            }
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        window.addEventListener('keydown', onKey);
      });

      el.addEventListener('click', () => {
        if (suppressTabClickId === tab.id) {
          suppressTabClickId = null;
          return;
        }
        launcherOpen = false;
        api.switchTab(tab.id);
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        api.showTabContextMenu(tab.id);
      });

      target.appendChild(el);
    }
  }

  function renderCrxToolbarActions() {
    const holder = $('crx-toolbar-actions');
    if (!holder) return;
    holder.innerHTML = '';
    const chrome = shellState.prefs?.chrome || {};
    if (chrome.showExtensionActions === false || launcherOpen || !shellState.activeApp) return;

    const isExtActiveOnApp = (ext, appId) => {
      if (!ext?.enabled || !appId) return false;
      if (Array.isArray(ext.disabledAppIds) && ext.disabledAppIds.includes(appId)) return false;
      return ext.accessMode === 'all-except' || (Array.isArray(ext.allowedAppIds) && ext.allowedAppIds.includes(appId));
    };

    const list = (shellState.chromiumExtensions || []).filter(
      (ext) => isExtActiveOnApp(ext, shellState.activeApp.id) && ext.hasAction
    );

    for (const ext of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'crx-action-btn';
      btn.title = `${ext.name}${ext.badgeText ? ` (${ext.badgeText})` : ''}`;

      const label = document.createElement('span');
      label.textContent = ext.shortName || ext.name.slice(0, 10);
      btn.appendChild(label);

      if (ext.badgeText) {
        const badge = document.createElement('span');
        badge.className = 'crx-badge';
        badge.textContent = ext.badgeText;
        btn.appendChild(badge);
      }

      btn.addEventListener('click', () => {
        if (typeof api.crxTriggerAction === 'function') {
          api.crxTriggerAction(ext.id, shellState.activeTab?.id || null);
        }
      });
      holder.appendChild(btn);
    }
  }

  function openAppContextMenu(app, x, y) {
    const items = [
      {
        label: 'Open in Tab',
        onClick: () => {
          launcherOpen = false;
          api.openTab(app.id, { reuseExisting: false });
        }
      },
      {
        label: 'Open Standalone',
        onClick: () => {
          launcherOpen = false;
          api.openTab(app.id, { reuseExisting: true, presentationMode: 'standalone' });
        }
      },
      {
        label: 'Open Immersive',
        hint: 'Ctrl+Shift+M exit',
        onClick: () => {
          launcherOpen = false;
          api.openTab(app.id, { reuseExisting: true, presentationMode: 'immersive' });
        }
      },
      {
        label: 'Open Dedicated Window',
        onClick: () => api.openInWindow(app.id)
      },
      { separator: true },
      {
        label: 'Create Isolated Instance',
        onClick: async () => {
          const created = await api.createAppInstance(app.id, { isolatedSession: true });
          if (created) UI.showToast(`Created isolated instance "${created.name}"`);
        }
      },
      {
        label: app.favorite ? 'Remove from Favorites' : 'Pin to Favorites',
        onClick: () => api.toggleFavorite(app.id)
      },
      {
        label: 'Edit App Settings…',
        onClick: () => openAppModal(app)
      },
      {
        label: `Session Details (${app.sessionId === 'default' ? 'Shared' : 'Isolated'})`,
        onClick: async () => {
          launcherOpen = false;
          await api.openTab(app.id, { reuseExisting: true });
          inspectorOpen = true;
          inspectorTab = 'system';
          render();
        }
      }
    ];

    if (!app.builtin) {
      items.push({ separator: true });
      items.push({
        label: 'Remove Application',
        danger: true,
        onClick: () => api.deleteApp(app.id, { clearSessionData: false })
      });
    }

    UI.openRetuneContextMenu({ x, y, items });
  }

  async function renderPlaylistsView() {
    const host = $('launcher-playlists-view');
    if (!host) return;
    host.innerHTML = '';

    const createPanel = document.createElement('div');
    createPanel.className = 'sov-panel';
    const hdr = document.createElement('div');
    hdr.className = 'sov-row';
    const hTitle = document.createElement('strong');
    hTitle.textContent = 'Retune Playlists (Local & Provider-Independent)';
    const form = document.createElement('div');
    form.className = 'inline-row';
    const nameIn = document.createElement('input');
    nameIn.type = 'text';
    nameIn.className = 'text-input';
    nameIn.placeholder = 'New playlist name…';
    const visBtn = document.createElement('button');
    visBtn.type = 'button';
    visBtn.className = 'btn-secondary';
    visBtn.dataset.vis = 'private';
    visBtn.textContent = 'Visibility: Private';
    visBtn.addEventListener('click', () => {
      visBtn.dataset.vis = visBtn.dataset.vis === 'public' ? 'private' : 'public';
      visBtn.textContent = visBtn.dataset.vis === 'public' ? 'Visibility: Public' : 'Visibility: Private';
    });
    const bCreate = document.createElement('button');
    bCreate.type = 'button';
    bCreate.className = 'btn-primary';
    bCreate.textContent = '+ Create Playlist';
    bCreate.addEventListener('click', async () => {
      if (!nameIn.value.trim()) return;
      await api.createPlaylist({ name: nameIn.value.trim(), visibility: visBtn.dataset.vis });
      UI.showToast('Playlist created locally');
      renderPlaylistsView();
    });
    form.append(nameIn, visBtn, bCreate);
    hdr.append(hTitle, form);
    createPanel.appendChild(hdr);
    host.appendChild(createPanel);

    const playlists = (await api.listPlaylists?.()) || [];
    const grid = document.createElement('div');
    grid.className = 'sov-grid';
    for (const pl of playlists) {
      const card = document.createElement('div');
      card.className = 'sov-panel';
      const top = document.createElement('div');
      top.className = 'sov-row';
      const titleBox = document.createElement('div');
      const t = document.createElement('strong');
      t.textContent = pl.name;
      const meta = document.createElement('div');
      meta.className = 'muted small-meta';
      meta.textContent = `${pl.tracks.length} tracks · ${pl.visibility === 'public' ? 'Public (publishable)' : 'Private (local only)'} · ${pl.collection || 'Favorites'}`;
      titleBox.append(t, meta);

      const act = document.createElement('div');
      act.className = 'chip-grid';
      const bVis = document.createElement('button');
      bVis.type = 'button';
      bVis.className = 'btn-secondary';
      bVis.textContent = pl.visibility === 'public' ? 'Make Private' : 'Make Public';
      bVis.addEventListener('click', async () => {
        await api.updatePlaylist(pl.id, { visibility: pl.visibility === 'public' ? 'private' : 'public' });
        renderPlaylistsView();
      });
      const bExp = document.createElement('button');
      bExp.type = 'button';
      bExp.className = 'btn-secondary';
      bExp.textContent = 'Copy JSON';
      bExp.addEventListener('click', async () => {
        const json = await api.exportPlaylistJson(pl.id);
        await navigator.clipboard?.writeText(json).catch(() => {});
        UI.showToast('Playlist JSON copied to clipboard');
      });
      act.append(bVis, bExp);
      top.append(titleBox, act);
      card.appendChild(top);

      for (const trk of pl.tracks || []) {
        const trRow = document.createElement('div');
        trRow.className = 'sov-track-row';
        const info = document.createElement('div');
        const tt = document.createElement('div');
        tt.textContent = `${trk.title} (${trk.variant || 'original'})`;
        const ts = document.createElement('div');
        ts.className = 'muted small-meta';
        ts.textContent = `${trk.artist}${trk.references?.length ? ' · ' + trk.references.map((r) => r.providerId).join(', ') : ''}`;
        info.append(tt, ts);
        const rBtns = document.createElement('div');
        rBtns.className = 'chip-grid';
        const prefRef = trk.references?.find((r) => r.providerId === trk.preferredProviderId) || trk.references?.[0];
        if (prefRef?.uri) {
          const bPlay = document.createElement('button');
          bPlay.type = 'button';
          bPlay.className = 'btn-secondary';
          bPlay.textContent = 'Play';
          bPlay.addEventListener('click', () => api.openPlaylistTrackRef(prefRef));
          rBtns.appendChild(bPlay);
        }
        const bDel = document.createElement('button');
        bDel.type = 'button';
        bDel.className = 'btn-danger';
        bDel.textContent = 'Remove';
        bDel.addEventListener('click', async () => {
          await api.removePlaylistTrack(pl.id, trk.id);
          renderPlaylistsView();
        });
        rBtns.appendChild(bDel);
        trRow.append(info, rBtns);
        card.appendChild(trRow);
      }
      grid.appendChild(card);
    }
    host.appendChild(grid);
  }

  async function renderIdentityView() {
    const host = $('launcher-identity-view');
    if (!host) return;
    host.innerHTML = '';

    const [ident, pubCfg, bookmarks] = await Promise.all([
      api.getIdentity?.(),
      api.getPublishConfig?.(),
      api.listProfileBookmarks?.()
    ]);

    const cols = document.createElement('div');
    cols.className = 'sov-grid';

    // 1. Local Public Identity Editor & Optional GitHub Publishing
    const myCard = document.createElement('div');
    myCard.className = 'sov-panel';
    const bnr = document.createElement('div');
    bnr.className = 'sov-banner';
    const av = document.createElement('div');
    av.className = 'sov-avatar';
    if (ident?.avatarUrl) {
      const img = document.createElement('img');
      img.src = ident.avatarUrl;
      img.alt = ident.displayName || 'Avatar';
      av.appendChild(img);
    } else {
      av.textContent = (ident?.displayName || 'R').slice(0, 1).toUpperCase();
    }
    const idTxt = document.createElement('div');
    const dn = document.createElement('strong');
    dn.textContent = `${ident?.displayName || 'Retune Listener'} (@${ident?.handle || 'listener'})`;
    const bioEl = document.createElement('div');
    bioEl.className = 'muted small-meta';
    bioEl.textContent = ident?.bio || 'Optional decentralized public identity — Retune works with zero account.';
    idTxt.append(dn, bioEl);
    bnr.append(av, idTxt);
    myCard.appendChild(bnr);

    const dnIn = document.createElement('input');
    dnIn.type = 'text';
    dnIn.className = 'text-input';
    dnIn.placeholder = 'Display Name';
    dnIn.value = ident?.displayName || '';
    const hIn = document.createElement('input');
    hIn.type = 'text';
    hIn.className = 'text-input';
    hIn.placeholder = 'Public Handle';
    hIn.value = ident?.handle || '';
    const bioIn = document.createElement('input');
    bioIn.type = 'text';
    bioIn.className = 'text-input';
    bioIn.placeholder = 'Short Bio';
    bioIn.value = ident?.bio || '';
    const saveIdBtn = document.createElement('button');
    saveIdBtn.type = 'button';
    saveIdBtn.className = 'btn-secondary';
    saveIdBtn.textContent = 'Save Local Identity';
    saveIdBtn.addEventListener('click', async () => {
      await api.updateIdentity({ displayName: dnIn.value, handle: hIn.value, bio: bioIn.value });
      UI.showToast('Local public identity saved');
      renderIdentityView();
    });
    myCard.append(dnIn, hIn, bioIn, saveIdBtn);

    // GitHub Publishing Controls
    const repoIn = document.createElement('input');
    repoIn.type = 'text';
    repoIn.className = 'text-input';
    repoIn.placeholder = 'GitHub Repo (owner/repo)';
    repoIn.value = pubCfg?.githubRepo || '';
    const patIn = document.createElement('input');
    patIn.type = 'password';
    patIn.className = 'text-input';
    patIn.placeholder = pubCfg?.auth?.configured ? `Token stored securely (${pubCfg.auth.maskedPreview})` : 'Fine-grained GitHub PAT (stored in OS vault)';
    const pubRow = document.createElement('div');
    pubRow.className = 'chip-grid';
    const bSavePub = document.createElement('button');
    bSavePub.type = 'button';
    bSavePub.className = 'btn-secondary';
    bSavePub.textContent = 'Save GitHub Target';
    bSavePub.addEventListener('click', async () => {
      await api.updatePublishConfig({ githubRepo: repoIn.value, ...(patIn.value.trim() ? { token: patIn.value.trim() } : {}) });
      UI.showToast('GitHub publisher settings saved to OS secret store');
      renderIdentityView();
    });
    const bPreview = document.createElement('button');
    bPreview.type = 'button';
    bPreview.className = 'btn-primary';
    bPreview.textContent = 'Preview & Export Bundle';
    const previewBox = document.createElement('pre');
    previewBox.className = 'mono small-meta muted hidden';
    previewBox.style.whiteSpace = 'pre-wrap';
    const bPublishNow = document.createElement('button');
    bPublishNow.type = 'button';
    bPublishNow.className = 'btn-primary hidden';
    bPublishNow.textContent = 'Confirm & Push to GitHub';
    bPreview.addEventListener('click', async () => {
      const prev = await api.previewPublication({ repo: repoIn.value });
      previewBox.textContent = `Public Playlists: ${prev.publicPlaylistCount} | Private Excluded: ${prev.excludedPrivatePlaylistCount}\nFiles:\n${prev.files.map((f) => ` - ${f.path} (${f.bytes} B)`).join('\n')}`;
      previewBox.classList.remove('hidden');
      if (repoIn.value.trim()) bPublishNow.classList.remove('hidden');
    });
    bPublishNow.addEventListener('click', async () => {
      try {
        const res = await api.publishToGitHub({ repo: repoIn.value.trim(), confirmPublic: true });
        UI.showToast(`Published ${res.publishedFiles.length} file(s) to ${res.repo}`);
      } catch (err) {
        UI.showToast(err?.message || 'GitHub publish failed', 'warn');
      }
    });
    const bExportPortable = document.createElement('button');
    bExportPortable.type = 'button';
    bExportPortable.className = 'btn-secondary';
    bExportPortable.textContent = 'Export .retune-profile.json…';
    bExportPortable.addEventListener('click', () => api.exportPortableIdentityDialog?.());
    pubRow.append(bSavePub, bPreview, bPublishNow, bExportPortable);
    myCard.append(repoIn, patIn, pubRow, previewBox);

    // 2. Discover & Open Remote/Local Profiles Safely
    const discCard = document.createElement('div');
    discCard.className = 'sov-panel';
    const discHdr = document.createElement('strong');
    discHdr.textContent = 'Open & Follow Public Profiles (Offline Cached)';
    const refIn = document.createElement('input');
    refIn.type = 'text';
    refIn.className = 'text-input';
    refIn.placeholder = 'github:owner/repo, https://... URL, or local .json path';
    const bOpenProf = document.createElement('button');
    bOpenProf.type = 'button';
    bOpenProf.className = 'btn-primary';
    bOpenProf.textContent = 'Open Public Profile';
    const viewerBox = document.createElement('div');
    viewerBox.className = 'sov-panel hidden';
    bOpenProf.addEventListener('click', async () => {
      try {
        const res = await api.openPublicProfile(refIn.value.trim());
        viewerBox.innerHTML = '';
        viewerBox.classList.remove('hidden');
        const p = res.profile;
        const vt = document.createElement('strong');
        vt.textContent = `${p.displayName} (@${p.handle})${res.fromCache ? ' · OFFLINE CACHE' : ''}`;
        const vb = document.createElement('div');
        vb.className = 'muted small-meta';
        vb.textContent = p.bio || '';
        const vp = document.createElement('div');
        vp.className = 'muted small-meta';
        vp.textContent = `Public Playlists: ${p.playlists?.length || 0} · Provenance: ${p.provenance?.repoRef || p.provenance?.provider || 'local'}`;
        const bBm = document.createElement('button');
        bBm.type = 'button';
        bBm.className = 'btn-secondary';
        bBm.textContent = 'Bookmark Locally';
        bBm.addEventListener('click', async () => {
          await api.bookmarkPublicProfile(res.sourceRef, p);
          UI.showToast(`Bookmarked ${p.displayName}`);
          renderIdentityView();
        });
        viewerBox.append(vt, vb, vp, bBm);
      } catch (err) {
        UI.showToast(err?.message || 'Could not load profile manifest', 'warn');
      }
    });
    discCard.append(discHdr, refIn, bOpenProf, viewerBox);

    if (Array.isArray(bookmarks) && bookmarks.length > 0) {
      const bmTitle = document.createElement('div');
      bmTitle.className = 'section-caption';
      bmTitle.textContent = 'Saved Profile Bookmarks';
      discCard.appendChild(bmTitle);
      for (const b of bookmarks) {
        const row = document.createElement('div');
        row.className = 'sov-track-row';
        const nm = document.createElement('span');
        nm.textContent = `${b.displayName} (@${b.handle}) · ${b.sourceRef}`;
        const openBm = document.createElement('button');
        openBm.type = 'button';
        openBm.className = 'btn-secondary';
        openBm.textContent = 'View';
        openBm.addEventListener('click', () => { refIn.value = b.sourceRef; bOpenProf.click(); });
        row.append(nm, openBm);
        discCard.appendChild(row);
      }
    }

    cols.append(myCard, discCard);
    host.appendChild(cols);
  }

  function renderLauncher() {
    const overlay = $('retune-launcher');
    overlay.classList.toggle('hidden', !launcherOpen);

    document.querySelectorAll('#launcher-section-tabs .filter-pill').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.lsection === launcherSection);
    });
    const isApps = launcherSection === 'apps';
    $('launcher-pinned-section')?.classList.toggle('hidden', !isApps);
    document.querySelector('.launcher-filter-bar')?.classList.toggle('hidden', !isApps);
    $('launcher-apps')?.classList.toggle('hidden', !isApps);
    $('launcher-playlists-view')?.classList.toggle('hidden', launcherSection !== 'playlists');
    $('launcher-identity-view')?.classList.toggle('hidden', launcherSection !== 'identity');
    if (launcherSection === 'playlists') { renderPlaylistsView(); return; }
    if (launcherSection === 'identity') { renderIdentityView(); return; }

    const notice = $('startup-notice-banner');
    if (shellState.startupNotice) {
      notice.textContent = shellState.startupNotice;
      notice.classList.remove('hidden');
    } else {
      notice.classList.add('hidden');
    }

    const activeWs = shellState.workspaces.find((w) => w.id === shellState.activeWorkspaceId) || shellState.workspaces[0];
    $('launcher-active-ws-badge').textContent = `${activeWs.name} · ${activeWs.tabs.length} open`;

    // Pinned Dock
    const pinnedSec = $('launcher-pinned-section');
    const pinnedDock = $('launcher-pinned-dock');
    pinnedDock.innerHTML = '';
    const favorites = shellState.apps.filter((a) => Boolean(a.favorite));
    pinnedSec.classList.toggle('hidden', favorites.length === 0);
    for (const app of favorites) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'dock-pill';
      const iconBox = document.createElement('span');
      iconBox.style.width = '24px';
      iconBox.style.height = '24px';
      iconBox.style.display = 'inline-flex';
      Icons.renderAppIcon(iconBox, app, 24);
      const lbl = document.createElement('span');
      lbl.textContent = app.name;
      pill.append(iconBox, lbl);
      pill.addEventListener('click', () => {
        launcherOpen = false;
        api.openTab(app.id, { reuseExisting: true });
      });
      pill.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openAppContextMenu(app, e.clientX, e.clientY);
      });
      pinnedDock.appendChild(pill);
    }

    // Filtered library tiles
    const container = $('launcher-apps');
    container.innerHTML = '';

    let apps = shellState.apps.slice();
    if (currentFilter === 'favorites') apps = apps.filter((a) => a.favorite);
    else if (currentFilter === 'recent') apps = apps.filter((a) => Number(a.lastUsedAt) > 0).sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
    else if (currentFilter === 'media') apps = apps.filter((a) => a.category === 'media');
    else if (currentFilter === 'social') apps = apps.filter((a) => a.category === 'social' || a.category === 'web');
    else if (currentFilter === 'custom') apps = apps.filter((a) => !a.builtin);

    if (currentSearch.trim()) {
      const q = currentSearch.trim().toLowerCase();
      apps = apps.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.url.toLowerCase().includes(q) ||
          String(a.adapterId || '').toLowerCase().includes(q)
      );
    }

    if (apps.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted';
      empty.textContent = 'No matching applications. Click "+ Add App" to transform any website.';
      container.appendChild(empty);
    }

    for (const app of apps) {
      const tile = document.createElement('div');
      tile.className = 'app-tile';
      tile.tabIndex = 0;

      const iconBox = document.createElement('div');
      iconBox.className = 'app-tile-icon';
      Icons.renderAppIcon(iconBox, app, 40);

      const meta = document.createElement('div');
      meta.className = 'app-tile-meta';
      const nameEl = document.createElement('div');
      nameEl.className = 'app-tile-name';
      nameEl.textContent = app.name;
      const domEl = document.createElement('div');
      domEl.className = 'app-tile-domain';
      domEl.textContent = formatDomain(app.url);
      meta.append(nameEl, domEl);

      const actions = document.createElement('div');
      actions.className = 'app-tile-actions';

      const favBtn = document.createElement('button');
      favBtn.type = 'button';
      favBtn.className = `app-action-btn${app.favorite ? ' is-fav' : ''}`;
      favBtn.title = app.favorite ? 'Unpin Favorite' : 'Pin Favorite';
      favBtn.innerHTML = app.favorite ? '&#9733;' : '&#9734;';
      favBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        api.toggleFavorite(app.id);
      });

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'app-action-btn';
      moreBtn.title = 'More Actions';
      moreBtn.textContent = '⋯';
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const r = moreBtn.getBoundingClientRect();
        openAppContextMenu(app, r.right - 210, r.bottom + 6);
      });

      actions.append(favBtn, moreBtn);
      tile.append(iconBox, meta, actions);

      tile.addEventListener('click', () => {
        launcherOpen = false;
        api.openTab(app.id, { reuseExisting: true });
      });
      tile.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          launcherOpen = false;
          api.openTab(app.id, { reuseExisting: true });
        }
      });
      tile.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openAppContextMenu(app, e.clientX, e.clientY);
      });

      container.appendChild(tile);
    }

    // Universal Startup Footer Controls
    const startup = shellState.prefs?.startup || {
      mode: 'launcher',
      targetAppId: 'youtube-music',
      targetWorkspaceId: 'main',
      presentationMode: 'workspace'
    };

    footerSelects.mode.setValue(startup.mode || 'launcher');
    footerSelects.presentation.setValue(startup.presentationMode || 'workspace');

    if (startup.mode === 'app') {
      footerSelects.target.el.classList.remove('hidden');
      footerSelects.target.setOptions(
        shellState.apps.map((a) => ({
          value: a.id,
          label: a.name,
          meta: a.builtin ? '' : 'Custom'
        })),
        startup.targetAppId
      );
    } else if (startup.mode === 'workspace') {
      footerSelects.target.el.classList.remove('hidden');
      footerSelects.target.setOptions(
        shellState.workspaces.map((w) => ({
          value: w.id,
          label: w.name,
          meta: `${w.tabs.length} tabs`
        })),
        startup.targetWorkspaceId
      );
    } else {
      footerSelects.target.el.classList.add('hidden');
    }

    // Theme Dots
    const activeTheme = shellState.prefs?.shellTheme || 'champagne';
    document.querySelectorAll('#launcher-theme-dots .theme-dot').forEach((dot) => {
      dot.classList.toggle('is-active', dot.dataset.theme === activeTheme);
    });
  }

  function renderWorkspaceDrawer() {
    const list = $('workspace-drawer-list');
    if (!list || !shellState) return;
    list.innerHTML = '';
    const workspaces = shellState.workspaces || [];
    for (const ws of workspaces) {
      const chip = document.createElement('div');
      chip.className = `ws-chip${ws.id === shellState.activeWorkspaceId ? ' is-active' : ''}`;
      chip.dataset.workspaceId = ws.id;

      if (renamingWorkspaceId === ws.id) {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'text-input';
        inp.style.width = '120px';
        inp.style.height = '22px';
        inp.value = ws.name;
        const commitRename = async () => {
          const nextName = inp.value.trim();
          renamingWorkspaceId = null;
          if (nextName && nextName !== ws.name) {
            await api.renameWorkspace(ws.id, nextName);
          } else {
            renderWorkspaceDrawer();
          }
        };
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') commitRename();
          if (e.key === 'Escape') {
            renamingWorkspaceId = null;
            renderWorkspaceDrawer();
          }
        });
        inp.addEventListener('blur', commitRename);
        chip.appendChild(inp);
        list.appendChild(chip);
        requestAnimationFrame(() => inp.focus());
        continue;
      }

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'ws-chip-main';
      mainBtn.innerHTML = `<span>${ws.name}</span><span class="badge-pill">${ws.tabs.length}</span>`;
      mainBtn.addEventListener('click', () => {
        launcherOpen = false;
        workspaceDrawerOpen = false;
        api.switchWorkspace(ws.id);
      });
      chip.appendChild(mainBtn);

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'ws-chip-act';
      renameBtn.title = `Rename ${ws.name}`;
      renameBtn.innerHTML = '&#9998;';
      renameBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        renamingWorkspaceId = ws.id;
        renderWorkspaceDrawer();
      });
      chip.appendChild(renameBtn);

      if (workspaces.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ws-chip-act';
        delBtn.title = ws.tabs.length ? `Delete ${ws.name} (close tabs first or Shift+Click)` : `Delete ${ws.name}`;
        delBtn.innerHTML = '&times;';
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const res = await api.deleteWorkspace(ws.id, { force: e.shiftKey });
          if (res && res.ok === false && res.reason === 'workspace-not-empty') {
            UI.showToast(`${ws.name} has open tabs — Shift+Click × to force delete`);
          }
        });
        chip.appendChild(delBtn);
      }

      list.appendChild(chip);
    }
  }

  const SHELL_SYNC_VARS = [
    '--rt-accent',
    '--rt-accent-bright',
    '--rt-accent-2',
    '--rt-on-accent',
    '--rt-bg',
    '--rt-surface',
    '--rt-surface-primary',
    '--rt-surface-2',
    '--rt-surface-secondary',
    '--rt-surface-3',
    '--rt-surface-elevated',
    '--rt-text',
    '--rt-text-primary',
    '--rt-text-secondary',
    '--rt-muted',
    '--rt-border',
    '--rt-border-strong'
  ];

  function applyShellPaletteSync(paletteMode, activeAppTheme, isLauncherOpen) {
    const rootStyle = document.documentElement.style;
    for (const v of SHELL_SYNC_VARS) rootStyle.removeProperty(v);
    const t = activeAppTheme?.tokens;
    if (isLauncherOpen || !t) return;
    if (paletteMode !== 'follow-active-app' && paletteMode !== 'neutral-with-app-accent') return;
    if (t.accent) rootStyle.setProperty('--rt-accent', t.accent);
    if (t.accentBright) rootStyle.setProperty('--rt-accent-bright', t.accentBright);
    if (t.accentSecondary) rootStyle.setProperty('--rt-accent-2', t.accentSecondary);
    if (t.onAccent) rootStyle.setProperty('--rt-on-accent', t.onAccent);
    if (paletteMode === 'follow-active-app') {
      if (t.bg) rootStyle.setProperty('--rt-bg', t.bg);
      if (t.surface || t.surfacePrimary) {
        const s1 = t.surface || t.surfacePrimary;
        rootStyle.setProperty('--rt-surface', s1);
        rootStyle.setProperty('--rt-surface-primary', s1);
      }
      if (t.surfaceSecondary) {
        rootStyle.setProperty('--rt-surface-2', t.surfaceSecondary);
        rootStyle.setProperty('--rt-surface-secondary', t.surfaceSecondary);
      }
      if (t.surfaceElevated) {
        rootStyle.setProperty('--rt-surface-3', t.surfaceElevated);
        rootStyle.setProperty('--rt-surface-elevated', t.surfaceElevated);
      }
      if (t.text || t.textPrimary) {
        const tx = t.text || t.textPrimary;
        rootStyle.setProperty('--rt-text', tx);
        rootStyle.setProperty('--rt-text-primary', tx);
      }
      if (t.textSecondary) rootStyle.setProperty('--rt-text-secondary', t.textSecondary);
      if (t.textMuted) rootStyle.setProperty('--rt-muted', t.textMuted);
      if (t.border) rootStyle.setProperty('--rt-border', t.border);
      if (t.borderStrong) rootStyle.setProperty('--rt-border-strong', t.borderStrong);
    }
  }

  function renderChromeHeader() {
    const prefs = shellState.prefs || {};
    const chrome = prefs.chrome || {};
    const mode = shellState.effectivePresentationMode || 'workspace';
    const theme = prefs.shellTheme || 'champagne';
    const paletteMode = prefs.shellPaletteMode || 'independent';
    const vq = prefs.visualQuality || 'pizzazz';
    const fx = prefs.visualEffects || {};
    const ws = shellState.workspaces.find((w) => w.id === shellState.activeWorkspaceId) || shellState.workspaces[0];

    document.documentElement.setAttribute('data-shell-theme', theme);
    document.documentElement.setAttribute('data-shell-palette-mode', paletteMode);
    applyShellPaletteSync(paletteMode, shellState.activeAppTheme, launcherOpen);
    document.documentElement.setAttribute('data-presentation', mode);
    document.documentElement.setAttribute('data-density', chrome.density || 'compact');
    syncWindowControlsGeometry();
    document.documentElement.setAttribute('data-tab-style', chrome.tabStyle || 'inverted');
    document.documentElement.style.setProperty('--rt-tab-height', `${Math.max(24, Math.min(40, Number(chrome.tabHeightPx) || 32))}px`);
    document.documentElement.style.setProperty('--rt-tab-min-w', `${Math.max(64, Math.min(180, Number(chrome.tabMinWidthPx) || 112))}px`);
    document.documentElement.style.setProperty('--rt-tab-max-w', `${Math.max(120, Math.min(360, Number(chrome.tabMaxWidthPx) || 224))}px`);
    document.documentElement.style.setProperty('--rt-tab-radius', `${Math.max(0, Math.min(18, Number(chrome.tabRadiusPx ?? 10)))}px`);
    document.documentElement.style.setProperty('--rt-tab-gap', `${Math.max(0, Math.min(12, Number(chrome.tabGapPx ?? 2)))}px`);
    document.documentElement.setAttribute('data-typography', prefs.typographyPreset || 'retune-signature');
    document.documentElement.setAttribute('data-visual-quality', vq);
    document.documentElement.setAttribute('data-fx-glow', fx.glow !== false && vq !== 'minimal' ? 'true' : 'false');
    document.documentElement.setAttribute('data-fx-transitions', fx.transitions !== false && vq !== 'minimal' ? 'true' : 'false');
    document.documentElement.setAttribute('data-fx-sheen', fx.pointerSheen !== false && vq === 'pizzazz' ? 'true' : fx.pointerSheen === true ? 'true' : 'false');
    document.documentElement.setAttribute('data-fx-eq', fx.animatedEq !== false && fx.audioReactive !== false && vq !== 'minimal' ? 'true' : 'false');
    document.documentElement.setAttribute('data-fx-micro', fx.microPress !== false && vq !== 'minimal' ? 'true' : 'false');
    const anyPlaying = (ws.tabs || []).some((t) => t.playingAudio && !t.muted);
    document.documentElement.setAttribute('data-audio-playing', anyPlaying ? 'true' : 'false');

    const hotzone = $('autohide-hotzone');
    hotzone.classList.toggle('hidden', mode !== 'auto-hide' || Boolean(shellState.autoHideRevealed) || launcherOpen);

    const bar = $('chrome-bar');
    const hideEntireBar =
      !launcherOpen &&
      (mode === 'immersive' || (mode === 'auto-hide' && !shellState.autoHideRevealed));
    bar.classList.toggle('hidden', hideEntireBar);

    const isStandalone = mode === 'standalone' && !launcherOpen;
    const isAutoHideRevealed = mode === 'auto-hide' && Boolean(shellState.autoHideRevealed) && !launcherOpen;
    $('btn-launcher').classList.toggle('hidden', chrome.showLauncherButton === false && isStandalone);
    $('chrome-nav-group').classList.toggle('hidden', chrome.showNavButtons === false);

    // Navigation Context Isolation: Launcher / empty overlay never leaks navigation to hidden background tabs
    const navCtx = launcherOpen
      ? { context: 'launcher', canGoBack: false, canGoForward: false, canReload: false, appName: 'Retune Launcher' }
      : (shellState.navigationContext || {
          context: shellState.activeTab ? 'app' : 'empty',
          tabId: shellState.activeTab?.id || null,
          appName: shellState.activeApp?.name || 'Application',
          canGoBack: Boolean(shellState.activeTab),
          canGoForward: Boolean(shellState.activeTab),
          canReload: Boolean(shellState.activeTab)
        });
    const backBtn = $('btn-nav-back');
    const fwdBtn = $('btn-nav-forward');
    const relBtn = $('btn-nav-reload');
    const navCtxLabel = navCtx.context === 'launcher'
      ? 'Unavailable in Retune Launcher'
      : navCtx.context === 'app'
        ? `in ${navCtx.appName || 'Application'}${navCtx.isSplitPane ? ' (Focused Split Pane)' : ''}`
        : 'No active application';
    if (backBtn) {
      const enabled = navCtx.context === 'app' && Boolean(navCtx.canGoBack);
      backBtn.disabled = !enabled;
      backBtn.classList.toggle('is-disabled', !enabled);
      backBtn.setAttribute('aria-disabled', enabled ? 'false' : 'true');
      backBtn.title = navCtx.context === 'launcher' ? 'Back (Unavailable in Retune Launcher)' : `Back ${navCtxLabel}`;
    }
    if (fwdBtn) {
      const enabled = navCtx.context === 'app' && Boolean(navCtx.canGoForward);
      fwdBtn.disabled = !enabled;
      fwdBtn.classList.toggle('is-disabled', !enabled);
      fwdBtn.setAttribute('aria-disabled', enabled ? 'false' : 'true');
      fwdBtn.title = navCtx.context === 'launcher' ? 'Forward (Unavailable in Retune Launcher)' : `Forward ${navCtxLabel}`;
    }
    if (relBtn) {
      const enabled = navCtx.context === 'app' && Boolean(navCtx.canReload);
      relBtn.disabled = !enabled;
      relBtn.classList.toggle('is-disabled', !enabled);
      relBtn.setAttribute('aria-disabled', enabled ? 'false' : 'true');
      relBtn.title = navCtx.context === 'launcher' ? 'Reload (Unavailable in Retune Launcher)' : `Reload ${navCtxLabel}`;
    }

    const standalonePill = $('standalone-app-pill');
    standalonePill.classList.toggle('hidden', !isStandalone || !shellState.activeApp);
    if (isStandalone && shellState.activeApp) {
      Icons.renderAppIcon($('standalone-app-icon'), shellState.activeApp, 16);
      $('standalone-app-title').textContent = shellState.activeApp.name;
    }

    // Discoverable Return to Workspace button in Standalone & revealed Auto-hide modes
    const returnBtn = $('btn-return-to-workspace');
    returnBtn.classList.toggle('hidden', !(isStandalone || isAutoHideRevealed));

    // Immersive revealable recovery bar (Alt+R)
    const immBar = $('immersive-recovery-bar');
    const showImmRecovery = !launcherOpen && mode === 'immersive' && Boolean(shellState.immersiveRecoveryRevealed);
    immBar.classList.toggle('hidden', !showImmRecovery);
    if (showImmRecovery && shellState.activeApp) {
      $('immersive-recovery-app').textContent = shellState.activeApp.name;
    }

    const wsBtn = $('btn-workspace-cycle');
    const wsLabelEl = wsBtn.querySelector('.ws-label');
    if (wsLabelEl) wsLabelEl.textContent = ws.name;
    else wsBtn.textContent = ws.name;
    wsBtn.classList.toggle('hidden', isStandalone || chrome.showWorkspaceSelector === false);
    wsBtn.classList.toggle('is-active', workspaceDrawerOpen);
    wsBtn.setAttribute('aria-expanded', workspaceDrawerOpen ? 'true' : 'false');

    const modeLabels = { workspace: 'Workspace', standalone: 'Standalone', immersive: 'Immersive', 'auto-hide': 'Auto-hide' };
    const modeBtn = $('btn-mode-pill');
    const modeLabelEl = modeBtn.querySelector('.mode-label');
    if (modeLabelEl) modeLabelEl.textContent = modeLabels[mode] || 'Workspace';
    else modeBtn.textContent = modeLabels[mode] || 'Workspace';
    modeBtn.classList.toggle('is-active', modeDrawerOpen);
    modeBtn.setAttribute('aria-expanded', modeDrawerOpen ? 'true' : 'false');

    const miniBtn = $('btn-miniplayer-toggle');
    const isMiniVis = Boolean(shellState.miniPlayerVisible ?? shellState.miniPlayerOpen);
    if (miniBtn) {
      const canAudio = Boolean(shellState.activeAdapter?.capabilities?.media?.audioProcessing || shellState.activeApp?.category === 'media');
      miniBtn.classList.toggle('hidden', !shellState.activeApp || !canAudio);
      miniBtn.classList.toggle('is-active', isMiniVis);
      miniBtn.setAttribute('aria-pressed', isMiniVis ? 'true' : 'false');
      miniBtn.title = isMiniVis ? 'Mini Player Open (Click to Close)' : 'Open Retune Mini Player (Always-on-Top)';
    }
    if (typeof window.__retunePrevMiniVisible === 'boolean' && window.__retunePrevMiniVisible !== isMiniVis) {
      if (shellState.prefs?.miniPlayerNotifications !== false) {
        if (isMiniVis) {
          const action = shellState.miniPlayerOnDifferentDisplay && typeof api.bringMiniPlayerHere === 'function'
            ? { label: 'Bring Here', onClick: () => api.bringMiniPlayerHere() }
            : null;
          UI.showToast(
            shellState.miniPlayerOnDifferentDisplay ? 'Mini Player opened on another display' : 'Mini Player opened',
            'info',
            action
          );
        } else {
          UI.showToast('Mini Player closed', 'info');
        }
      }
    }
    window.__retunePrevMiniVisible = isMiniVis;

    $('workspace-drawer').classList.toggle('hidden', !workspaceDrawerOpen || hideEntireBar || isStandalone);
    $('mode-drawer').classList.toggle('hidden', !modeDrawerOpen || hideEntireBar);
    if (workspaceDrawerOpen && !hideEntireBar && !isStandalone) renderWorkspaceDrawer();

    document.querySelectorAll('#mode-drawer .mode-option-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.presMode === mode);
    });

    const audioBtn = $('btn-audio-pill');
    const supportsAudio = Boolean(shellState.activeAdapter?.capabilities?.media);
    audioBtn.classList.toggle('hidden', !supportsAudio || chrome.showAudioPill === false || launcherOpen);

    $('btn-split-toggle').classList.toggle('hidden', isStandalone || chrome.showWorkspaceSelector === false);
    $('btn-split-toggle').classList.toggle('is-active', Boolean(ws.splitView?.enabled));

    $('btn-studio-toggle').classList.toggle('hidden', chrome.showStudioButton === false);
    $('btn-inspector-toggle').classList.toggle('hidden', chrome.showInspectorButton === false);
    $('btn-inspector-toggle').classList.toggle('is-active', inspectorOpen);

    const safeBtn = $('btn-safe-mode');
    safeBtn.classList.toggle('hidden', !prefs.safeMode && chrome.showSafeModeButton !== true);
    safeBtn.classList.toggle('is-active', Boolean(prefs.safeMode));

    $('safe-mode-banner').classList.toggle('hidden', !prefs.safeMode);

    const isSuspended = Boolean(shellState.activeTab?.suspended && !launcherOpen);
    $('suspended-overlay').classList.toggle('hidden', !isSuspended);
    if (isSuspended) {
      $('suspended-title').textContent = `${shellState.activeTab.title} — Paused`;
    }

    const emptyView = $('empty-workspace-view');
    const isEmptyWs = !launcherOpen && (!ws || ws.tabs.length === 0 || !ws.activeTabId);
    emptyView.classList.toggle('hidden', !isEmptyWs);
    if (isEmptyWs && ws) {
      $('empty-ws-eyebrow').textContent = `${ws.tabs.length} TABS IN WORKSPACE`;
      $('empty-ws-name').textContent = ws.name;
      $('btn-empty-reopen-tab').classList.toggle('hidden', !(ws.closedTabs && ws.closedTabs.length > 0));
    }

    renderTabStrip();
    renderCrxToolbarActions();
  }

  // --- Inspector Renderers ---
  function makeCard(titleText) {
    const c = document.createElement('div');
    c.className = 'insp-card';
    if (titleText) {
      const h = document.createElement('h3');
      h.textContent = titleText;
      c.appendChild(h);
    }
    return c;
  }

  function makeSliderRow(label, min, max, step, value, fmt, onChange) {
    const row = document.createElement('div');
    row.className = 'range-row';
    const lbl = document.createElement('div');
    lbl.className = 'range-label';
    const nameEl = document.createElement('span');
    nameEl.textContent = label;
    const valEl = document.createElement('span');
    valEl.className = 'mono muted';
    valEl.textContent = fmt(value);
    lbl.append(nameEl, valEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'range-slider';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.addEventListener('input', () => {
      const num = parseFloat(input.value);
      valEl.textContent = fmt(num);
      onChange(num);
    });
    row.append(lbl, input);
    return row;
  }

  let studioSearchQuery = '';
  let studioCategoryFilter = 'all';
  let studioDisclosureMode = 'all'; // 'quick' | 'all' | 'advanced'
  let studioComponentTarget = 'playbackDeck';
  let firstRunDismissed = false;

  function parseHexClient(hex) {
    const clean = String(hex || '').trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{3,8}$/.test(clean)) return null;
    const full = clean.length <= 4
      ? clean.slice(0, 3).split('').map((c) => c + c).join('')
      : clean.slice(0, 6);
    const num = parseInt(full, 16);
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  }
  function calcContrastClient(hexA, hexB) {
    const a = parseHexClient(hexA);
    const b = parseHexClient(hexB);
    if (!a || !b) return 1;
    const lum = (rgb) => {
      const n = [rgb.r, rgb.g, rgb.b].map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * n[0] + 0.7152 * n[1] + 0.0722 * n[2];
    };
    const l1 = lum(a);
    const l2 = lum(b);
    return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
  }
  function makeColorRow(label, value, fallbackHex, onCommit) {
    const row = document.createElement('div');
    row.className = 'chroma-color-row';
    const lbl = document.createElement('span');
    lbl.className = 'chroma-color-label';
    lbl.textContent = label;
    const inputs = document.createElement('div');
    inputs.className = 'chroma-color-inputs';
    const normalized = /^#[0-9a-fA-F]{6}$/.test(String(value || '').trim()) ? String(value).trim() : fallbackHex;
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.className = 'env-color-input';
    picker.value = normalized;
    const hex = document.createElement('input');
    hex.type = 'text';
    hex.className = 'text-input chroma-hex-input';
    hex.value = String(value || normalized);
    picker.addEventListener('input', () => {
      hex.value = picker.value;
    });
    picker.addEventListener('change', () => onCommit(picker.value));
    hex.addEventListener('change', () => {
      const v = hex.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(v)) picker.value = v;
      onCommit(v);
    });
    inputs.append(picker, hex);
    row.append(lbl, inputs);
    return row;
  }

  function applyStudioFilter(container) {
    const q = studioSearchQuery.trim().toLowerCase();
    const cat = studioCategoryFilter || 'all';
    const quickCats = new Set(['experiences', 'layout', 'palette', 'environments', 'stage']);
    const advCats = new Set(['components', 'motion', 'lyrics', 'visibility', 'volume']);
    container.querySelectorAll('.insp-card[data-studio-cat]').forEach((card) => {
      const cardCat = card.getAttribute('data-studio-cat') || 'all';
      const catOk = cat === 'all' || cardCat === cat;
      const modeOk = studioDisclosureMode === 'all'
        || (studioDisclosureMode === 'quick' && quickCats.has(cardCat))
        || (studioDisclosureMode === 'advanced' && advCats.has(cardCat));
      const textOk = !q || (card.textContent || '').toLowerCase().includes(q);
      card.classList.toggle('hidden', !(catOk && modeOk && textOk));
    });
  }

  async function renderStudioInspector(root, seq) {
    const app = shellState.activeApp;
    const profile = shellState.activeProfile;
    const adapter = shellState.activeAdapter;
    const prefs = shellState.prefs || {};
    if (!app || !profile) {
      const emptyCard = makeCard('Application Studio');
      const p = document.createElement('p');
      p.className = 'muted small-meta';
      p.textContent = 'Open an application from the Library to tune its layout, theme, and Studio rules.';
      emptyCard.appendChild(p);
      root.appendChild(emptyCard);
      return;
    }

    const toolbar = document.createElement('div');
    toolbar.className = 'studio-toolbar';
    const searchInp = document.createElement('input');
    searchInp.id = 'studio-search-input';
    searchInp.type = 'search';
    searchInp.className = 'text-input';
    searchInp.placeholder = 'Search Studio, Environments, Stage, Density...';
    searchInp.value = studioSearchQuery;
    const catWrap = document.createElement('div');
    catWrap.className = 'studio-cat-pills';
    const catsList = [
      ['all', 'All'],
      ['experiences', 'Experiences'],
      ['palette', 'Palette'],
      ['volume', 'Volume'],
      ['components', 'Components'],
      ['lyrics', 'Lyrics'],
      ['layout', 'Layout'],
      ['motion', 'Motion'],
      ['environments', 'Environments'],
      ['stage', 'Stage'],
      ['visibility', 'Visibility']
    ];
    for (const [cId, cLbl] of catsList) {
      const cb = document.createElement('button');
      cb.type = 'button';
      cb.className = `studio-cat-pill${studioCategoryFilter === cId ? ' is-active' : ''}`;
      cb.dataset.studioFilter = cId;
      cb.textContent = cLbl;
      cb.addEventListener('click', () => {
        studioCategoryFilter = cId;
        catWrap.querySelectorAll('.studio-cat-pill').forEach((p) => p.classList.toggle('is-active', p.dataset.studioFilter === cId));
        applyStudioFilter(root);
      });
      catWrap.appendChild(cb);
    }
    searchInp.addEventListener('input', () => {
      studioSearchQuery = searchInp.value;
      applyStudioFilter(root);
    });
    const discBar = document.createElement('div');
    discBar.className = 'studio-disclosure-bar';
    const discLbl = document.createElement('span');
    discLbl.className = 'small-meta muted';
    discLbl.textContent = 'View Depth';
    const discPills = document.createElement('div');
    discPills.className = 'studio-disclosure-pills';
    for (const [mId, mLbl] of [['quick', 'Quick'], ['all', 'All'], ['advanced', 'Advanced']]) {
      const mb = document.createElement('button');
      mb.type = 'button';
      mb.className = `studio-cat-pill${studioDisclosureMode === mId ? ' is-active' : ''}`;
      mb.dataset.studioDisclosure = mId;
      mb.textContent = mLbl;
      mb.addEventListener('click', () => {
        studioDisclosureMode = mId;
        discPills.querySelectorAll('[data-studio-disclosure]').forEach((p) => p.classList.toggle('is-active', p.dataset.studioDisclosure === mId));
        applyStudioFilter(root);
      });
      discPills.appendChild(mb);
    }
    discBar.append(discLbl, discPills);
    toolbar.append(searchInp, discBar, catWrap);
    root.appendChild(toolbar);

    // 0. Retune Experience Studio (Coordinated Curated + Custom Experiences, per-app isolated)
    const expCard = makeCard(`Retune Experience Studio · ${app.name}`);
    expCard.setAttribute('data-studio-cat', 'experiences');
    const expNote = document.createElement('div');
    expNote.className = 'muted small-meta';
    expNote.textContent = 'Switch complete visual identity, materials, motion & scene presets safely per app. Audio stays untouched unless opted in.';
    expCard.appendChild(expNote);

    const expState = shellState.experienceState && shellState.experienceState.appId === app.id
      ? shellState.experienceState
      : (typeof api.listExperiences === 'function'
          ? await withIpcTimeout(api.listExperiences(app.id), 4000, { experiences: [], activeExperienceId: null, canUndo: false })
          : { experiences: [], activeExperienceId: null, canUndo: false });
    if (seq !== inspectorRenderSeq) return;

    const EXP_SWATCHES = {
      'obsidian-zen': ['#000000', '#0b0c10', '#e2e8f0', '#94a3b8'],
      'spatial-cinema': ['#06070c', '#12151f', '#f0cf8e', '#38bdf8'],
      'chromatic-pulse': ['#07070c', '#161124', '#5eead4', '#f472b6'],
      'mastering-console': ['#080a0e', '#171920', '#d8b66a', '#5eead4'],
      'champagne-noir': ['#070709', '#14151a', '#e6c88a', '#f6f3ec'],
      'absolute-oled': ['#000000', '#060608', '#ffffff', '#c8ccd4'],
      'euphoria': ['#060609', '#121118', '#f0cf8e', '#8ce0d2'],
      'after-hours': ['#08070c', '#14111d', '#d8a6ff', '#f3ecff'],
      'liquid-glass': ['#070b12', '#101826', '#72d6ff', '#eef7ff'],
      'analog-studio': ['#0c0907', '#181310', '#e8a864', '#f7efe6'],
      'resonance': ['#050508', '#14111d', '#d8b66a', '#5eead4'],
      'syllable': ['#020306', '#10131c', '#f0cf8e', '#5eead4']
    };

    let includeAudioExp = false;
    expCard.appendChild(
      UI.createRetuneSwitch({
        label: 'Include Optional Audio Preset',
        description: 'Opt-in only. Never modifies your playback volume.',
        checked: false,
        onChange: (flag) => { includeAudioExp = Boolean(flag); }
      }).el
    );

    const expList = Array.isArray(expState?.experiences) ? expState.experiences : [];
    const expGrid = document.createElement('div');
    expGrid.className = 'experience-grid';
    for (const exp of expList) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isAct = expState?.activeExperienceId === exp.id;
      btn.className = `experience-card${isAct ? ' is-active' : ''}`;
      btn.dataset.experienceId = exp.id;
      const swRow = document.createElement('div');
      swRow.className = 'exp-swatch-bar';
      const tk = exp.appearance?.themeTokens || {};
      const swatches = EXP_SWATCHES[exp.id] || [tk.bg || '#070709', tk.surface || '#121318', tk.accent || '#e6c88a', tk.text || '#f5f2ea'];
      for (const hex of swatches.slice(0, 4)) {
        const d = document.createElement('span');
        d.className = 'exp-swatch-dot';
        d.style.background = hex;
        swRow.appendChild(d);
      }
      const head = document.createElement('div');
      head.className = 'exp-card-head';
      const nm = document.createElement('span');
      nm.className = 'exp-card-name';
      nm.textContent = exp.name;
      head.appendChild(nm);
      if (exp.id === 'euphoria' || isAct || !exp.builtIn) {
        const bdg = document.createElement('span');
        bdg.className = 'exp-badge';
        bdg.textContent = isAct ? 'Active' : (exp.id === 'euphoria' ? 'Flagship' : 'Custom');
        head.appendChild(bdg);
      }
      const sub = document.createElement('div');
      sub.className = 'exp-card-sub';
      sub.textContent = exp.tagline || `${exp.appearance?.themeId || 'custom'} · ${exp.appearance?.environment?.presetId || 'pure-oled'}`;
      btn.append(swRow, head, sub);
      btn.addEventListener('click', async () => {
        const res = await api.applyExperience(app.id, exp.id, { includeAudio: includeAudioExp });
        if (res?.ok !== false) UI.showToast(`Applied experience "${exp.name}"`);
      });
      expGrid.appendChild(btn);
    }
    expCard.appendChild(expGrid);

    // Independent Structural Layout Layer (Layout x Theme x Environment)
    const archHeader = document.createElement('div');
    archHeader.className = 'exp-card-head';
    archHeader.style.marginTop = '12px';
    const archTitle = document.createElement('span');
    archTitle.className = 'exp-card-name';
    archTitle.textContent = 'Structural Layout (Independent of Theme & Environment)';
    const bOpenLyricsStudio = document.createElement('button');
    bOpenLyricsStudio.type = 'button';
    bOpenLyricsStudio.id = 'btn-open-lyrics-studio-2';
    bOpenLyricsStudio.className = 'btn-secondary';
    bOpenLyricsStudio.textContent = 'Open Lyrics Studio 2.0';
    bOpenLyricsStudio.addEventListener('click', () => {
      const modal = document.getElementById('lyrics-timeline-studio-modal');
      if (window.RetuneLyricsTimelineStudio && modal) {
        window.RetuneLyricsTimelineStudio.open({
          modalEl: modal,
          api,
          initialMap: null,
          UI,
          onSaved: () => {},
          onClose: () => window.dispatchEvent(new CustomEvent('retune:sync-layout'))
        });
        window.dispatchEvent(new CustomEvent('retune:sync-layout'));
      } else {
        UI.showToast('Lyrics Studio 2.0 modal unavailable.');
      }
    });
    archHeader.append(archTitle, bOpenLyricsStudio);
    expCard.appendChild(archHeader);

    const isYouTube = adapter?.id === 'youtube';
    const isYtm = !adapter?.id || adapter.id === 'youtube-music';
    const YT_ARCH_LIST = [
      { id: 'signature-video', name: 'Signature Video', sub: 'Refined floating masthead & 16:9 canvas', svg: '<rect x="1" y="1" width="36" height="5" rx="1.2" fill="currentColor" opacity="0.6"/><rect x="1" y="8" width="24" height="14" rx="2" fill="currentColor" opacity="0.24"/><rect x="27" y="8" width="10" height="14" rx="2" fill="currentColor" opacity="0.4"/>' },
      { id: 'cinema', name: 'Cinema', sub: 'Full-bleed theater & auto-receding bar', svg: '<rect x="1" y="1" width="36" height="3.5" rx="1" fill="currentColor" opacity="0.22"/><rect x="1" y="6" width="36" height="13.5" rx="2" fill="currentColor" opacity="0.3"/><rect x="6" y="21" width="26" height="2" rx="1" fill="currentColor" opacity="0.4"/>' },
      { id: 'focus', name: 'Focus', sub: 'Centered watch, hides Up Next & Shorts', svg: '<rect x="5" y="2" width="28" height="15" rx="2" fill="currentColor" opacity="0.28"/><rect x="8" y="19" width="22" height="3.5" rx="1.2" fill="currentColor" opacity="0.42"/>' },
      { id: 'studio', name: 'Studio', sub: 'Split video + docked Transcript/Audio', svg: '<rect x="1" y="2" width="22" height="20" rx="2" fill="currentColor" opacity="0.24"/><rect x="25" y="2" width="12" height="20" rx="2" fill="currentColor" opacity="0.52"/>' },
      { id: 'gallery', name: 'Gallery', sub: 'Editorial hero card & wide discovery grid', svg: '<rect x="1" y="1.5" width="22" height="11" rx="2" fill="currentColor" opacity="0.32"/><rect x="25" y="1.5" width="12" height="11" rx="2" fill="currentColor" opacity="0.45"/><rect x="1" y="14.5" width="11" height="8" rx="1.5" fill="currentColor" opacity="0.25"/><rect x="14" y="14.5" width="11" height="8" rx="1.5" fill="currentColor" opacity="0.25"/><rect x="27" y="14.5" width="10" height="8" rx="1.5" fill="currentColor" opacity="0.25"/>' },
      { id: 'original', name: 'Original', sub: 'Unmodified official YouTube web layout', svg: '<rect x="1" y="1" width="36" height="22" rx="2" fill="none" stroke="currentColor" stroke-width="1.6" opacity="0.45"/>' }
    ];
    const YTM_ARCH_LIST = [
      { id: 'signature', name: 'Signature', sub: 'Approved vertical rail & bottom deck', svg: '<rect x="1" y="1" width="6" height="22" rx="1.5" fill="currentColor" opacity="0.65"/><rect x="9" y="1" width="28" height="16" rx="2" fill="currentColor" opacity="0.2"/><rect x="9" y="19" width="28" height="4" rx="1.2" fill="currentColor" opacity="0.5"/>' },
      { id: 'horizon', name: 'Horizon', sub: 'Top horizontal bar & wide deck', svg: '<rect x="1" y="1" width="36" height="5" rx="1.2" fill="currentColor" opacity="0.68"/><rect x="1" y="8" width="36" height="10" rx="2" fill="currentColor" opacity="0.2"/><rect x="1" y="20" width="36" height="3" rx="0.8" fill="currentColor" opacity="0.5"/>' },
      { id: 'orbit', name: 'Orbit', sub: 'Floating capsule & centered dock', svg: '<rect x="2" y="4" width="4" height="13" rx="2" fill="currentColor" opacity="0.65"/><rect x="8" y="1" width="29" height="15" rx="3" fill="currentColor" opacity="0.2"/><rect x="8" y="18" width="22" height="4.5" rx="2.2" fill="currentColor" opacity="0.6"/>' },
      { id: 'focus', name: 'Focus', sub: 'Auto-dim rail & minimal column', svg: '<rect x="1" y="1" width="3.5" height="22" rx="1" fill="currentColor" opacity="0.28"/><rect x="8" y="2" width="22" height="14" rx="2" fill="currentColor" opacity="0.22"/><rect x="10" y="18.5" width="18" height="3.8" rx="1.8" fill="currentColor" opacity="0.48"/>' },
      { id: 'gallery', name: 'Gallery', sub: 'Editorial rail & artwork deck', svg: '<rect x="1.5" y="1.5" width="5.5" height="14.5" rx="2" fill="currentColor" opacity="0.55"/><rect x="9" y="1.5" width="28" height="14.5" rx="2.5" fill="currentColor" opacity="0.22"/><rect x="1.5" y="18" width="35.5" height="5" rx="1.5" fill="currentColor" opacity="0.52"/><rect x="3" y="18.9" width="3.4" height="3.2" rx="0.7" fill="currentColor"/>' },
      { id: 'console', name: 'Console', sub: 'Mastering desk & docked panel', svg: '<rect x="1" y="1" width="4.5" height="22" rx="1" fill="currentColor" opacity="0.55"/><rect x="7" y="1" width="19" height="17" rx="1" fill="currentColor" opacity="0.2"/><rect x="27.5" y="1" width="9.5" height="22" rx="1" fill="currentColor" opacity="0.45"/><rect x="7" y="19.5" width="19" height="3.5" rx="1" fill="currentColor" opacity="0.52"/>' }
    ];
    const ARCH_LIST = isYouTube
      ? YT_ARCH_LIST
      : isYtm
        ? YTM_ARCH_LIST
        : (adapter?.layoutPresets || []).map((p) => ({
            id: p.id,
            name: p.name,
            sub: p.description || '',
            svg: '<rect x="1" y="1" width="36" height="22" rx="2" fill="currentColor" opacity="0.22"/>'
          }));
    const activeArch = isYtm
      ? (profile?.portable?.studioLayout?.canvas?.layoutArchitecture || 'signature')
      : (profile?.portable?.layoutPreset || 'original');
    const archGrid = document.createElement('div');
    archGrid.className = 'experience-grid';
    archGrid.id = 'retune-layout-arch-grid';
    for (const arch of ARCH_LIST) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `experience-card${activeArch === arch.id ? ' is-active' : ''}`;
      btn.dataset.layoutArch = arch.id;
      const wire = document.createElement('div');
      wire.style.cssText = 'display:flex;align-items:center;margin-bottom:4px;color:var(--accent,#d8b66a);';
      wire.innerHTML = `<svg width="38" height="24" viewBox="0 0 38 24" aria-hidden="true">${arch.svg}</svg>`;
      const head = document.createElement('div');
      head.className = 'exp-card-head';
      const nm = document.createElement('span');
      nm.className = 'exp-card-name';
      nm.textContent = arch.name;
      head.appendChild(nm);
      if (activeArch === arch.id) {
        const bdg = document.createElement('span');
        bdg.className = 'exp-badge';
        bdg.textContent = 'Active';
        head.appendChild(bdg);
      }
      const sub = document.createElement('div');
      sub.className = 'exp-card-sub';
      sub.textContent = arch.sub;
      btn.append(wire, head, sub);
      btn.addEventListener('click', async () => {
        if (isYtm) {
          await api.updateStudioLayout(app.id, { canvas: { layoutArchitecture: arch.id } });
          if (profile?.portable) {
            profile.portable.studioLayout = profile.portable.studioLayout || {};
            profile.portable.studioLayout.canvas = profile.portable.studioLayout.canvas || {};
            profile.portable.studioLayout.canvas.layoutArchitecture = arch.id;
          }
        } else {
          await api.applyLayoutPreset(app.id, arch.id);
          if (profile?.portable) {
            profile.portable.layoutPreset = arch.id;
          }
        }
        UI.showToast(`Switched structural layout to "${arch.name}"`);
        archGrid.querySelectorAll('.experience-card').forEach((c) => {
          const on = c.dataset.layoutArch === arch.id;
          c.classList.toggle('is-active', on);
          const existing = c.querySelector('.exp-badge');
          if (on && !existing) {
            const bdg = document.createElement('span');
            bdg.className = 'exp-badge';
            bdg.textContent = 'Active';
            c.querySelector('.exp-card-head')?.appendChild(bdg);
          } else if (!on && existing) {
            existing.remove();
          }
        });
      });
      archGrid.appendChild(btn);
    }
    expCard.appendChild(archGrid);

    const expActions = document.createElement('div');
    expActions.className = 'exp-actions-row';
    const bExpUndo = document.createElement('button');
    bExpUndo.type = 'button';
    bExpUndo.id = 'btn-exp-undo';
    bExpUndo.className = 'btn-secondary';
    bExpUndo.textContent = expState?.undoCount > 1 ? `Undo (${expState.undoCount})` : '1-Click Undo';
    bExpUndo.disabled = !expState?.canUndo;
    bExpUndo.addEventListener('click', async () => {
      const res = await api.undoExperience(app.id);
      if (res?.ok) UI.showToast('Restored previous Experience snapshot');
      else UI.showToast(res?.error || 'Nothing to undo');
    });
    const bExpRedo = document.createElement('button');
    bExpRedo.type = 'button';
    bExpRedo.id = 'btn-exp-redo';
    bExpRedo.className = 'btn-secondary';
    bExpRedo.textContent = expState?.redoCount > 1 ? `Redo (${expState.redoCount})` : 'Redo';
    bExpRedo.disabled = !expState?.canRedo;
    bExpRedo.addEventListener('click', async () => {
      const res = await api.redoExperience?.(app.id);
      if (res?.ok) UI.showToast('Re-applied next Experience snapshot');
      else UI.showToast(res?.reason || 'Nothing to redo');
    });
    const bExpImp = document.createElement('button');
    bExpImp.type = 'button';
    bExpImp.className = 'btn-secondary';
    bExpImp.textContent = 'Import .retune-exp';
    bExpImp.addEventListener('click', async () => {
      const res = await api.importExperienceDialog(app.id);
      if (res?.ok) UI.showToast(`Imported experience "${res.experience?.name || 'Custom'}"`);
      else if (res && !res.canceled) UI.showToast(res.error || 'Import rejected');
    });
    expActions.append(bExpUndo, bExpRedo, bExpImp);
    if (expState?.activeExperienceId) {
      const bExpDup = document.createElement('button');
      bExpDup.type = 'button';
      bExpDup.className = 'btn-secondary';
      bExpDup.textContent = 'Duplicate Active';
      bExpDup.addEventListener('click', async () => {
        const res = await api.duplicateExperience(app.id, expState.activeExperienceId);
        if (res?.id || res?.ok) UI.showToast(`Duplicated "${res.name || res.experience?.name || 'Custom'}"`);
      });
      const bExpExp = document.createElement('button');
      bExpExp.type = 'button';
      bExpExp.className = 'btn-secondary';
      bExpExp.textContent = 'Export Active';
      bExpExp.addEventListener('click', async () => {
        const res = await api.exportExperienceDialog(app.id, expState.activeExperienceId);
        if (res?.ok) UI.showToast('Exported portable Experience file');
      });
      expActions.append(bExpDup, bExpExp);
      const actObj = expList.find((x) => x.id === expState.activeExperienceId);
      if (actObj && !actObj.builtIn) {
        const bExpDel = document.createElement('button');
        bExpDel.type = 'button';
        bExpDel.className = 'btn-danger';
        bExpDel.textContent = 'Delete Custom';
        bExpDel.addEventListener('click', () => api.deleteExperience(app.id, actObj.id));
        expActions.appendChild(bExpDel);
      }
    }
    expCard.appendChild(expActions);

    const expSaveRow = document.createElement('div');
    expSaveRow.className = 'preset-toolbar';
    const expNameInp = document.createElement('input');
    expNameInp.type = 'text';
    expNameInp.id = 'exp-save-name-input';
    expNameInp.className = 'text-input';
    expNameInp.placeholder = 'Save current style as custom Experience...';
    const bExpSave = document.createElement('button');
    bExpSave.type = 'button';
    bExpSave.id = 'btn-exp-save';
    bExpSave.className = 'btn-primary';
    bExpSave.textContent = 'Save Custom';
    bExpSave.addEventListener('click', async () => {
      const name = expNameInp.value.trim() || `Custom ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      const res = await api.saveExperience(app.id, { name });
      expNameInp.value = '';
      if (res?.id || res?.ok) UI.showToast(`Saved custom experience "${res.name || res.experience?.name || name}"`);
    });
    expSaveRow.append(expNameInp, bExpSave);
    expCard.appendChild(expSaveRow);
    root.appendChild(expCard);

    const headerCard = makeCard(`${app.name} · Layout & Presets`);
    headerCard.setAttribute('data-studio-cat', 'layout');
    const tierRow = document.createElement('div');
    tierRow.className = 'chip-grid';
    tierRow.innerHTML = `<span class="badge-pill is-accent">${app.supportTier || 'generic'}</span><span class="badge-pill">${adapter?.id || 'generic-web'}</span>`;
    headerCard.appendChild(tierRow);

    const presets = adapter?.layoutPresets || [
      { id: 'original', name: 'Original Interface' },
      { id: 'focused', name: 'Focused View' },
      { id: 'compact', name: 'Compact Density' }
    ];
    const presetGrid = document.createElement('div');
    presetGrid.className = 'chip-grid';
    for (const p of presets) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `chip-btn${profile.portable.layoutPreset === p.id ? ' is-active' : ''}`;
      b.textContent = p.experimental ? `${p.name} (Exp.)` : p.name;
      if (p.description) b.title = p.description;
      b.addEventListener('click', () => api.applyLayoutPreset(app.id, p.id));
      presetGrid.appendChild(b);
    }
    headerCard.appendChild(presetGrid);

    const studioRow = document.createElement('div');
    studioRow.className = 'chip-grid';
    const bToggle = document.createElement('button');
    bToggle.type = 'button';
    bToggle.className = 'btn-primary';
    bToggle.textContent = 'Visual Studio Editor';
    bToggle.addEventListener('click', () => api.toggleStudio());

    const bUndo = document.createElement('button');
    bUndo.type = 'button';
    bUndo.className = 'btn-secondary';
    bUndo.textContent = 'Undo';
    bUndo.addEventListener('click', () => api.studioCommand('studio-undo'));

    const bRedo = document.createElement('button');
    bRedo.type = 'button';
    bRedo.className = 'btn-secondary';
    bRedo.textContent = 'Redo';
    bRedo.addEventListener('click', () => api.studioCommand('studio-redo'));

    const bReset = document.createElement('button');
    bReset.type = 'button';
    bReset.className = 'btn-danger';
    bReset.textContent = 'Reset';
    bReset.addEventListener('click', () => api.resetLayout(app.id));

    studioRow.append(bToggle, bUndo, bRedo, bReset);
    headerCard.appendChild(studioRow);

    const savedLayouts = Array.isArray(shellState.savedLayouts) ? shellState.savedLayouts : [];
    const savedRow = document.createElement('div');
    savedRow.className = 'preset-toolbar';
    const saveInp = document.createElement('input');
    saveInp.type = 'text';
    saveInp.className = 'text-input';
    saveInp.placeholder = 'Layout name...';
    const bSaveLayout = document.createElement('button');
    bSaveLayout.type = 'button';
    bSaveLayout.className = 'btn-secondary';
    bSaveLayout.textContent = 'Save New';
    bSaveLayout.addEventListener('click', async () => {
      await api.saveCustomLayout(app.id, { name: saveInp.value.trim() || undefined });
      saveInp.value = '';
    });
    const bImpLayout = document.createElement('button');
    bImpLayout.type = 'button';
    bImpLayout.className = 'btn-secondary';
    bImpLayout.textContent = 'Import';
    bImpLayout.addEventListener('click', async () => {
      const res = await api.importLayoutDialog(app.id);
      if (res?.ok) UI.showToast(`Imported layout "${res.layout?.name || 'Custom'}"`);
    });
    const bExpLayout = document.createElement('button');
    bExpLayout.type = 'button';
    bExpLayout.className = 'btn-secondary';
    bExpLayout.textContent = 'Export';
    bExpLayout.addEventListener('click', async () => {
      const res = await api.exportLayoutDialog(app.id);
      if (res?.ok) UI.showToast('Layout package exported');
    });
    savedRow.append(saveInp, bSaveLayout, bImpLayout, bExpLayout);
    headerCard.appendChild(savedRow);

    if (savedLayouts.length > 0) {
      const slList = document.createElement('div');
      slList.className = 'studio-list';
      for (const sl of savedLayouts) {
        const row = document.createElement('div');
        row.className = 'studio-list-row';
        const nm = document.createElement('span');
        nm.className = 'studio-list-name';
        nm.textContent = `${sl.name} (${sl.layoutPreset || 'retune-canvas'})`;
        const bApply = document.createElement('button');
        bApply.type = 'button';
        bApply.className = 'studio-mini-btn';
        bApply.textContent = 'Apply';
        bApply.addEventListener('click', () => api.applySavedLayout(app.id, sl.id));
        const bDup = document.createElement('button');
        bDup.type = 'button';
        bDup.className = 'studio-mini-btn';
        bDup.textContent = 'Dup';
        bDup.title = 'Duplicate Layout';
        bDup.addEventListener('click', () => api.duplicateSavedLayout(app.id, sl.id));
        const bDel = document.createElement('button');
        bDel.type = 'button';
        bDel.className = 'studio-mini-btn is-danger';
        bDel.textContent = '×';
        bDel.title = 'Delete Saved Layout';
        bDel.addEventListener('click', () => api.deleteSavedLayout(app.id, sl.id));
        row.append(nm, bApply, bDup, bDel);
        slList.appendChild(row);
      }
      headerCard.appendChild(slList);
    }
    root.appendChild(headerCard);

    const studioLayout = profile.portable.studioLayout || {};
    const cvCfg = studioLayout.canvas || {};
    const visCfg = studioLayout.contentVisibility || { categories: {}, hiddenShelves: [] };

    if (adapter?.id === 'youtube-music') {
      const canvasCard = makeCard('Canvas Composition & Navigation Rail');
      canvasCard.setAttribute('data-studio-cat', 'layout');
      canvasCard.appendChild(
        UI.createRetuneSwitch({
          label: 'Expand Navigation Rail',
          description: 'Toggle between compact 72px icon rail and labeled workspace rail (Alt+B)',
          checked: Boolean(cvCfg.railExpanded),
          onChange: (checked) => api.updateStudioLayout(app.id, { canvas: { railExpanded: checked } })
        }).el
      );
      const densitySel = UI.createRetuneSelect({
        ariaLabel: 'Content Canvas Density',
        options: [
          { value: 'compact', label: 'Content Density: Compact' },
          { value: 'balanced', label: 'Content Density: Balanced (Default)' },
          { value: 'spacious', label: 'Content Density: Spacious' },
          { value: 'custom', label: 'Content Density: Custom Spacing' }
        ],
        value: cvCfg.contentDensity || 'balanced',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { contentDensity: val } })
      });
      canvasCard.appendChild(densitySel.el);
      if ((cvCfg.contentDensity || 'balanced') === 'custom') {
        canvasCard.appendChild(
          makeSliderRow('Header-to-Chip Gap', 4, 28, 2, Number(cvCfg.densityHeaderGapPx ?? 10), (v) => `${v}px`, (v) =>
            api.updateStudioLayout(app.id, { canvas: { densityHeaderGapPx: v } })
          )
        );
        canvasCard.appendChild(
          makeSliderRow('Chip-to-Shelf Gap', 6, 36, 2, Number(cvCfg.densityChipGapPx ?? 16), (v) => `${v}px`, (v) =>
            api.updateStudioLayout(app.id, { canvas: { densityChipGapPx: v } })
          )
        );
        canvasCard.appendChild(
          makeSliderRow('Shelf-to-Shelf Spacing', 16, 56, 2, Number(cvCfg.densitySectionGapPx ?? 28), (v) => `${v}px`, (v) =>
            api.updateStudioLayout(app.id, { canvas: { densitySectionGapPx: v } })
          )
        );
        canvasCard.appendChild(
          makeSliderRow('Track Row Height', 44, 68, 2, Number(cvCfg.densityRowHeightPx ?? 54), (v) => `${v}px`, (v) =>
            api.updateStudioLayout(app.id, { canvas: { densityRowHeightPx: v } })
          )
        );
        canvasCard.appendChild(
          makeSliderRow('Card Grid Gap', 10, 32, 2, Number(cvCfg.densityCardGapPx ?? 18), (v) => `${v}px`, (v) =>
            api.updateStudioLayout(app.id, { canvas: { densityCardGapPx: v } })
          )
        );
      }
      const railPosSel = UI.createRetuneSelect({
        ariaLabel: 'Navigation Rail Position',
        options: [
          { value: 'left', label: 'Rail Position: Left Edge' },
          { value: 'right', label: 'Rail Position: Right Edge' }
        ],
        value: cvCfg.railPosition || 'left',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { railPosition: val } })
      });
      const shelfHdrSel = UI.createRetuneSelect({
        ariaLabel: 'Shelf Controls Alignment',
        options: [
          { value: 'grouped-right', label: 'Shelf Header: Play All + Arrows Grouped Right (Default)' },
          { value: 'inline-title', label: 'Shelf Header: Play All Next to Title' }
        ],
        value: cvCfg.shelfHeaderLayout || 'grouped-right',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { shelfHeaderLayout: val } })
      });
      canvasCard.appendChild(shelfHdrSel.el);
      const surfSel = UI.createRetuneSelect({
        ariaLabel: 'Canvas Surface Tone',
        options: [
          { value: 'obsidian', label: 'Canvas Surface: Obsidian (#070709)' },
          { value: 'oled-black', label: 'Canvas Surface: True OLED Black (#000000)' },
          { value: 'graphite', label: 'Canvas Surface: Soft Graphite (#0c0d12)' }
        ],
        value: cvCfg.canvasSurface || 'obsidian',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { canvasSurface: val } })
      });
      const matSel = UI.createRetuneSelect({
        ariaLabel: 'Canvas Surface Material',
        options: [
          { value: 'solid-oled', label: 'Material: Solid OLED' },
          { value: 'matte', label: 'Material: Satin Matte (Default)' },
          { value: 'graphite', label: 'Material: Brushed Graphite' },
          { value: 'frosted', label: 'Material: Frosted Smoke' },
          { value: 'translucent', label: 'Material: Translucent Obsidian' },
          { value: 'reflective-accent', label: 'Material: Reflective Accent Rim' }
        ],
        value: cvCfg.material || 'matte',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { material: val } })
      });
      const borderSel = UI.createRetuneSelect({
        ariaLabel: 'Canvas Hairline Border',
        options: [
          { value: 'subtle', label: 'Border: Subtle Hairline' },
          { value: 'crisp', label: 'Border: Crisp Contrast' },
          { value: 'none', label: 'Border: Frameless' }
        ],
        value: cvCfg.canvasBorder || 'subtle',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { canvasBorder: val } })
      });
      const widthSel = UI.createRetuneSelect({
        ariaLabel: 'Content Canvas Width Policy',
        options: [
          { value: 'adaptive', label: 'Content Width: Adaptive Desktop' },
          { value: 'wide', label: 'Content Width: Full Wide Canvas' },
          { value: 'focused', label: 'Content Width: Focused Column' }
        ],
        value: cvCfg.contentWidthMode || 'adaptive',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { contentWidthMode: val } })
      });
      canvasCard.append(railPosSel.el, surfSel.el, matSel.el, borderSel.el, widthSel.el);
      canvasCard.appendChild(
        makeSliderRow('Expanded Rail Width', 200, 340, 4, Number(cvCfg.railWidthPx ?? 244), (v) => `${v}px`, (v) =>
          api.updateStudioLayout(app.id, { canvas: { railWidthPx: v } })
        )
      );
      canvasCard.appendChild(
        makeSliderRow('Canvas Outer Margin', 0, 24, 2, Number(cvCfg.canvasMarginPx ?? 10), (v) => `${v}px`, (v) =>
          api.updateStudioLayout(app.id, { canvas: { canvasMarginPx: v } })
        )
      );
      canvasCard.appendChild(
        makeSliderRow('Canvas Corner Radius', 0, 24, 2, Number(cvCfg.canvasRadiusPx ?? 14), (v) => `${v}px`, (v) =>
          api.updateStudioLayout(app.id, { canvas: { canvasRadiusPx: v } })
        )
      );

      // SIG-003..005 Header Composition Controls
      const hdrCfg = cvCfg.header || {};
      const hdrSub = document.createElement('div');
      hdrSub.className = 'studio-subhead';
      hdrSub.textContent = 'Canvas Header Composition';
      canvasCard.appendChild(hdrSub);
      const hdrOrderSel = UI.createRetuneSelect({
        ariaLabel: 'Header Layout Order',
        options: [
          { value: 'retune-default', label: 'Header Order: [⋯] [Search] [Cast] [Account]' },
          { value: 'search-first', label: 'Header Order: [Search] [⋯] [Cast] [Account]' },
          { value: 'classic-right', label: 'Header Order: [Search] [Cast] [Account] [⋯]' }
        ],
        value: hdrCfg.orderPreset || 'retune-default',
        onChange: (val) => api.updateStudioLayout(app.id, {
          canvas: { header: { orderPreset: val, overflowPosition: val === 'classic-right' ? 'right' : 'left' } }
        })
      });
      canvasCard.appendChild(hdrOrderSel.el);
      const castPlaceSel = UI.createRetuneSelect({
        ariaLabel: 'Cast Control Placement',
        options: [
          { value: 'deck', label: 'Cast Control: Playback Deck Devices (Default)' },
          { value: 'devices-menu', label: 'Cast Control: Devices Popover Only' },
          { value: 'context-menu', label: 'Cast Control: Context Menu Only' },
          { value: 'header', label: 'Cast Control: Top Search Header' },
          { value: 'hidden', label: 'Cast Control: Hidden' }
        ],
        value: hdrCfg.castPlacement || (hdrCfg.castVisible === true ? 'header' : 'deck'),
        onChange: (val) => api.updateStudioLayout(app.id, {
          canvas: { header: { castPlacement: val, castVisible: val === 'header' } }
        })
      });
      canvasCard.appendChild(castPlaceSel.el);
      canvasCard.appendChild(
        makeSliderRow('Header Height', 48, 76, 2, Number(hdrCfg.heightPx ?? 60), (v) => `${v}px`, (v) =>
          api.updateStudioLayout(app.id, { canvas: { header: { heightPx: v } } })
        )
      );
      canvasCard.appendChild(
        makeSliderRow('Search Input Height', 34, 48, 2, Number(hdrCfg.searchHeightPx ?? 40), (v) => `${v}px`, (v) =>
          api.updateStudioLayout(app.id, { canvas: { header: { searchHeightPx: v } } })
        )
      );

      // SIG-007 Kinetic Rail Customization
      const railCfg = cvCfg.rail || {};
      const railSub = document.createElement('div');
      railSub.className = 'studio-subhead';
      railSub.textContent = 'Retune Kinetic Rail';
      canvasCard.appendChild(railSub);
      const railIndSel = UI.createRetuneSelect({
        ariaLabel: 'Rail Active Indicator Style',
        options: [
          { value: 'pill-bar', label: 'Indicator: Sliding Champagne Pill Bar' },
          { value: 'full-pill', label: 'Indicator: Sliding Full Pill Highlight' },
          { value: 'dot', label: 'Indicator: Sliding Luminous Dot' },
          { value: 'none', label: 'Indicator: Text & Icon Accent Only' }
        ],
        value: railCfg.indicatorStyle || 'pill-bar',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { rail: { indicatorStyle: val } } })
      });
      const railAnimSel = UI.createRetuneSelect({
        ariaLabel: 'Rail Motion Intensity',
        options: [
          { value: 'expressive', label: 'Rail Motion: Expressive Kinetic' },
          { value: 'subtle', label: 'Rail Motion: Subtle Glide' },
          { value: 'off', label: 'Rail Motion: Off (Instant)' }
        ],
        value: railCfg.animationIntensity || 'expressive',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { rail: { animationIntensity: val } } })
      });
      canvasCard.append(railIndSel.el, railAnimSel.el);
      canvasCard.appendChild(
        makeSliderRow('Rail Item Height', 34, 52, 2, Number(railCfg.itemHeightPx ?? 40), (v) => `${v}px`, (v) =>
          api.updateStudioLayout(app.id, { canvas: { rail: { itemHeightPx: v } } })
        )
      );
      canvasCard.appendChild(
        makeSliderRow('Rail Icon Size', 16, 24, 1, Number(railCfg.iconSizePx ?? 18), (v) => `${v}px`, (v) =>
          api.updateStudioLayout(app.id, { canvas: { rail: { iconSizePx: v } } })
        )
      );

      const navSub = document.createElement('div');
      navSub.className = 'studio-subhead';
      navSub.textContent = 'Navigation Rail Destinations (Visibility & Order)';
      canvasCard.appendChild(navSub);

      const navItems = Array.isArray(cvCfg.navItems) ? cvCfg.navItems.map((x) => ({ ...x })) : [];
      const navList = document.createElement('div');
      navList.className = 'studio-list';
      navItems.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = 'studio-list-row';
        const nm = document.createElement('span');
        nm.className = 'studio-list-name';
        nm.textContent = item.kind === 'retune' ? `${item.label} · Retune` : item.label;
        const bVis = document.createElement('button');
        bVis.type = 'button';
        bVis.className = `studio-mini-btn${item.visible !== false ? ' is-on' : ''}`;
        bVis.textContent = item.visible !== false ? 'Shown' : 'Hidden';
        bVis.addEventListener('click', () => {
          const next = navItems.map((x, i) => (i === idx ? { ...x, visible: !(x.visible !== false) } : x));
          api.updateStudioLayout(app.id, { canvas: { navItems: next } });
        });
        const bUp = document.createElement('button');
        bUp.type = 'button';
        bUp.className = 'studio-mini-btn';
        bUp.textContent = '↑';
        bUp.disabled = idx === 0;
        bUp.addEventListener('click', () => {
          if (idx === 0) return;
          const next = navItems.slice();
          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
          api.updateStudioLayout(app.id, { canvas: { navItems: next } });
        });
        const bDn = document.createElement('button');
        bDn.type = 'button';
        bDn.className = 'studio-mini-btn';
        bDn.textContent = '↓';
        bDn.disabled = idx === navItems.length - 1;
        bDn.addEventListener('click', () => {
          if (idx >= navItems.length - 1) return;
          const next = navItems.slice();
          [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
          api.updateStudioLayout(app.id, { canvas: { navItems: next } });
        });
        row.append(nm, bVis, bUp, bDn);
        navList.appendChild(row);
      });
      canvasCard.appendChild(navList);
      root.appendChild(canvasCard);

      // AETHER Environment Studio Card
      const envCfg = profile.portable.environment || { enabled: false, presetId: 'pure-oled', background: {}, layers: [], regions: {}, audioReactivity: {}, performance: {} };
      const envCard = makeCard('Environment Studio · Scenes & Layers');
      envCard.setAttribute('data-studio-cat', 'environments');

      const envHeaderRow = document.createElement('div');
      envHeaderRow.className = 'preset-toolbar';
      const disableEnvBtn = document.createElement('button');
      disableEnvBtn.type = 'button';
      disableEnvBtn.id = 'btn-disable-env-pure-oled';
      disableEnvBtn.className = 'btn-secondary';
      disableEnvBtn.textContent = 'Disable Environment (Pure OLED)';
      disableEnvBtn.addEventListener('click', () => api.applyEnvironmentPreset(app.id, 'pure-oled'));
      const resetEnvBtn = document.createElement('button');
      resetEnvBtn.type = 'button';
      resetEnvBtn.className = 'btn-danger';
      resetEnvBtn.textContent = 'Reset';
      resetEnvBtn.addEventListener('click', () => api.resetEnvironment(app.id));
      envHeaderRow.append(disableEnvBtn, resetEnvBtn);
      envCard.appendChild(envHeaderRow);

      const envPresetGrid = document.createElement('div');
      envPresetGrid.className = 'chip-grid';
      for (const [pId, pLabel] of [
        ['pure-oled', 'Pure OLED'],
        ['sakura', 'Sakura'],
        ['deep-space', 'Deep Space'],
        ['rainfall', 'Rainfall'],
        ['album-world', 'Album World'],
        ['audio-reactive', 'Audio Reactive'],
        ['spectral-bloom', 'Spectral Bloom'],
        ['aurora-glass', 'Aurora Glass'],
        ['liquid-spectrum', 'Liquid Spectrum'],
        ['euphoria-prismatic', 'Euphoria Prismatic'],
        ['custom', 'Custom']
      ]) {
        const pb = document.createElement('button');
        pb.type = 'button';
        pb.className = `chip-btn${(envCfg.presetId || 'pure-oled') === pId ? ' is-active' : ''}`;
        pb.dataset.envPreset = pId;
        pb.textContent = pLabel;
        pb.addEventListener('click', () => api.applyEnvironmentPreset(app.id, pId));
        envPresetGrid.appendChild(pb);
      }
      envCard.appendChild(envPresetGrid);

      envCard.appendChild(
        UI.createRetuneSwitch({
          label: 'Enable Environment Rendering',
          description: 'Independent from Layout, Theme & Motion. When off, uses zero RAF loops & zero decoders.',
          checked: Boolean(envCfg.enabled && envCfg.presetId !== 'pure-oled'),
          onChange: (checked) => api.updateEnvironment(app.id, {
            enabled: checked,
            presetId: checked ? (envCfg.presetId === 'pure-oled' ? 'sakura' : envCfg.presetId) : 'pure-oled'
          })
        }).el
      );

      const bg = envCfg.background || {};
      const bgTypeSel = UI.createRetuneSelect({
        ariaLabel: 'Background Source',
        options: [
          { value: 'none', label: 'Background: Pure Black (None)' },
          { value: 'solid', label: 'Background: Solid OLED Tint' },
          { value: 'artwork', label: 'Background: Active Track Artwork' },
          { value: 'local-image', label: 'Background: Local Image' },
          { value: 'local-video', label: 'Background: Local Video (Muted Loop)' },
          { value: 'procedural', label: 'Background: Procedural Glow' }
        ],
        value: bg.type || 'none',
        onChange: (val) => api.updateEnvironment(app.id, { enabled: val !== 'none' || (envCfg.layers || []).length > 0, background: { type: val } })
      });
      envCard.appendChild(bgTypeSel.el);

      const mediaPickRow = document.createElement('div');
      mediaPickRow.className = 'preset-toolbar';
      const pickMediaBtn = document.createElement('button');
      pickMediaBtn.type = 'button';
      pickMediaBtn.className = 'btn-secondary';
      pickMediaBtn.textContent = bg.localAsset?.filename ? `Media: ${bg.localAsset.filename}` : 'Choose Local Image / Video...';
      pickMediaBtn.addEventListener('click', async () => {
        const res = await api.pickLocalEnvironmentMedia(app.id, 'any');
        if (res?.ok) UI.showToast(`Loaded local scene asset "${res.asset?.filename}"`);
        else if (res?.error) UI.showToast(res.error);
      });
      mediaPickRow.appendChild(pickMediaBtn);
      if (bg.localAsset) {
        const clearMediaBtn = document.createElement('button');
        clearMediaBtn.type = 'button';
        clearMediaBtn.className = 'btn-secondary';
        clearMediaBtn.textContent = 'Clear';
        clearMediaBtn.addEventListener('click', () => api.clearLocalEnvironmentMedia(app.id));
        mediaPickRow.appendChild(clearMediaBtn);
      }
      envCard.appendChild(mediaPickRow);

      const bgFitSel = UI.createRetuneSelect({
        ariaLabel: 'Background Fit',
        options: [
          { value: 'cover', label: 'Fit: Cover' },
          { value: 'contain', label: 'Fit: Contain' },
          { value: 'fill', label: 'Fit: Fill Stretch' }
        ],
        value: bg.fit || 'cover',
        onChange: (val) => api.updateEnvironment(app.id, { background: { fit: val } })
      });
      envCard.appendChild(bgFitSel.el);
      envCard.appendChild(makeSliderRow('Background Opacity', 0, 1, 0.05, Number(bg.opacity ?? 0.72), (v) => `${Math.round(v * 100)}%`, (v) => api.updateEnvironment(app.id, { background: { opacity: v } })));
      envCard.appendChild(makeSliderRow('Background Blur', 0, 80, 2, Number(bg.blurPx ?? 0), (v) => `${v}px`, (v) => api.updateEnvironment(app.id, { background: { blurPx: v } })));
      envCard.appendChild(makeSliderRow('Background Brightness', 0.2, 1.5, 0.05, Number(bg.brightness ?? 1), (v) => `${Math.round(v * 100)}%`, (v) => api.updateEnvironment(app.id, { background: { brightness: v } })));
      envCard.appendChild(makeSliderRow('Canvas Scrim Contrast', 0.25, 0.96, 0.04, Number(envCfg.canvasScrimOpacity ?? 0.74), (v) => `${Math.round(v * 100)}%`, (v) => api.updateEnvironment(app.id, { canvasScrimOpacity: v })));

      // Layers Editor
      const layersSub = document.createElement('div');
      layersSub.className = 'studio-subhead';
      layersSub.textContent = `Scene Layers (${(envCfg.layers || []).length} / 6)`;
      envCard.appendChild(layersSub);

      const addLayerRow = document.createElement('div');
      addLayerRow.className = 'chip-grid';
      for (const [lk, ll] of [['petals', '+ Petals'], ['stars', '+ Stars'], ['rain', '+ Rain'], ['snow', '+ Snow'], ['particles', '+ Particles'], ['audio-field', '+ Audio Field']]) {
        const bAddL = document.createElement('button');
        bAddL.type = 'button';
        bAddL.className = 'studio-mini-btn';
        bAddL.textContent = ll;
        bAddL.disabled = (envCfg.layers || []).length >= 6;
        bAddL.addEventListener('click', () => {
          const curLayers = Array.isArray(envCfg.layers) ? envCfg.layers.slice() : [];
          curLayers.push({ id: `${lk}-${Date.now().toString(36)}`, kind: lk, enabled: true });
          api.updateEnvironment(app.id, { enabled: true, presetId: 'custom', layers: curLayers });
        });
        addLayerRow.appendChild(bAddL);
      }
      envCard.appendChild(addLayerRow);

      if ((envCfg.layers || []).length > 0) {
        const layerList = document.createElement('div');
        layerList.className = 'studio-list';
        (envCfg.layers || []).forEach((layer, idx, arr) => {
          const lc = document.createElement('div');
          lc.className = 'env-layer-card';
          const lHead = document.createElement('div');
          lHead.className = 'env-layer-head';
          const lName = document.createElement('span');
          lName.className = 'studio-list-name';
          lName.textContent = `${layer.name || layer.kind} (${layer.count || 40})`;
          const bOn = document.createElement('button');
          bOn.type = 'button';
          bOn.className = `studio-mini-btn${layer.enabled !== false ? ' is-on' : ''}`;
          bOn.textContent = layer.enabled !== false ? 'On' : 'Off';
          bOn.addEventListener('click', () => {
            const next = arr.map((x, i) => (i === idx ? { ...x, enabled: !(x.enabled !== false) } : x));
            api.updateEnvironment(app.id, { layers: next });
          });
          const cInp = document.createElement('input');
          cInp.type = 'color';
          cInp.className = 'env-color-input';
          cInp.value = /^#[0-9a-fA-F]{6}$/.test(layer.color || '') ? layer.color : '#00e5ff';
          cInp.addEventListener('change', () => {
            const next = arr.map((x, i) => (i === idx ? { ...x, color: cInp.value } : x));
            api.updateEnvironment(app.id, { layers: next });
          });
          const bUp = document.createElement('button');
          bUp.type = 'button';
          bUp.className = 'studio-mini-btn';
          bUp.textContent = '↑';
          bUp.disabled = idx === 0;
          bUp.addEventListener('click', () => {
            const next = arr.slice();
            [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
            api.updateEnvironment(app.id, { layers: next });
          });
          const bRem = document.createElement('button');
          bRem.type = 'button';
          bRem.className = 'studio-mini-btn is-danger';
          bRem.textContent = '×';
          bRem.addEventListener('click', () => {
            const next = arr.filter((_, i) => i !== idx);
            api.updateEnvironment(app.id, { layers: next });
          });
          lHead.append(lName, cInp, bOn, bUp, bRem);
          lc.appendChild(lHead);
          lc.appendChild(makeSliderRow('Opacity', 0.1, 1, 0.05, Number(layer.opacity ?? 0.72), (v) => `${Math.round(v * 100)}%`, (v) => {
            const next = arr.map((x, i) => (i === idx ? { ...x, opacity: v } : x));
            api.updateEnvironment(app.id, { layers: next });
          }));
          lc.appendChild(makeSliderRow('Speed', 0.2, 3, 0.1, Number(layer.speed ?? 1), (v) => `${v.toFixed(1)}×`, (v) => {
            const next = arr.map((x, i) => (i === idx ? { ...x, speed: v } : x));
            api.updateEnvironment(app.id, { layers: next });
          }));
          layerList.appendChild(lc);
        });
        envCard.appendChild(layerList);
      }

      // Regions & Audio Reactivity
      const regSub = document.createElement('div');
      regSub.className = 'studio-subhead';
      regSub.textContent = 'Environment Region Assignment';
      envCard.appendChild(regSub);
      const regCfg = envCfg.regions || {};
      for (const [rk, rl] of [
        ['contentCanvas', 'Content Canvas Translucent Scrim'],
        ['cinematicStage', 'Cinematic Stage Surface'],
        ['navigationRail', 'Navigation Rail Translucency'],
        ['playbackDeck', 'Playback Deck Translucency'],
        ['contextPanel', 'Media Context Panel Translucency'],
        ['miniPlayer', 'Opt-in Mini Player Backdrop']
      ]) {
        envCard.appendChild(UI.createRetuneSwitch({
          label: rl,
          checked: Boolean(regCfg[rk]),
          onChange: (checked) => api.updateEnvironment(app.id, { regions: { [rk]: checked } })
        }).el);
      }

      const arCfg = envCfg.audioReactivity || {};
      envCard.appendChild(UI.createRetuneSwitch({
        label: 'Audio-Reactive Scene Modulation',
        description: 'Reuses active RetuneAudioEngine analyser (disabled cleanly on DRM/idle)',
        checked: Boolean(arCfg.enabled),
        onChange: (checked) => api.updateEnvironment(app.id, { audioReactivity: { enabled: checked } })
      }).el);
      if (arCfg.enabled) {
        const bandSel = UI.createRetuneSelect({
          ariaLabel: 'Reactive Frequency Band',
          options: [
            { value: 'amplitude', label: 'Band: Overall Amplitude' },
            { value: 'bass', label: 'Band: Bass Energy' },
            { value: 'midrange', label: 'Band: Midrange' },
            { value: 'treble', label: 'Band: Treble' }
          ],
          value: arCfg.band || 'bass',
          onChange: (val) => api.updateEnvironment(app.id, { audioReactivity: { band: val } })
        });
        envCard.appendChild(bandSel.el);
        envCard.appendChild(makeSliderRow('Reactive Sensitivity', 0.3, 2.5, 0.1, Number(arCfg.sensitivity ?? 1.0), (v) => `${v.toFixed(1)}×`, (v) => api.updateEnvironment(app.id, { audioReactivity: { sensitivity: v } })));
      }

      const pfCfg = envCfg.performance || {};
      const qualSel = UI.createRetuneSelect({
        ariaLabel: 'Scene Quality Budget',
        options: [
          { value: 'low', label: 'Performance Budget: Low / Battery Saver' },
          { value: 'balanced', label: 'Performance Budget: Balanced (60fps)' },
          { value: 'high', label: 'Performance Budget: High Detail' }
        ],
        value: pfCfg.quality || 'balanced',
        onChange: (val) => api.updateEnvironment(app.id, { performance: { quality: val, maxParticles: val === 'low' ? 60 : (val === 'high' ? 200 : 140) } })
      });
      envCard.appendChild(qualSel.el);

      // Saved Environments CRUD + Portable Packages
      const envSaveRow = document.createElement('div');
      envSaveRow.className = 'preset-toolbar';
      const envNameInp = document.createElement('input');
      envNameInp.type = 'text';
      envNameInp.className = 'text-input';
      envNameInp.placeholder = 'Environment name...';
      const bSaveEnv = document.createElement('button');
      bSaveEnv.type = 'button';
      bSaveEnv.className = 'btn-secondary';
      bSaveEnv.textContent = 'Save Scene';
      bSaveEnv.addEventListener('click', async () => {
        await api.saveEnvironment(app.id, { name: envNameInp.value.trim() || undefined });
        envNameInp.value = '';
      });
      const bImpEnv = document.createElement('button');
      bImpEnv.type = 'button';
      bImpEnv.className = 'btn-secondary';
      bImpEnv.textContent = 'Import';
      bImpEnv.addEventListener('click', async () => {
        const res = await api.importEnvironmentDialog(app.id);
        if (res?.ok) UI.showToast(`Imported environment "${res.environment?.name || 'Scene'}"`);
      });
      const bExpEnv = document.createElement('button');
      bExpEnv.type = 'button';
      bExpEnv.className = 'btn-secondary';
      bExpEnv.textContent = 'Export';
      bExpEnv.addEventListener('click', async () => {
        const res = await api.exportEnvironmentDialog(app.id);
        if (res?.ok) UI.showToast('Environment package exported (paths sanitized)');
      });
      envSaveRow.append(envNameInp, bSaveEnv, bImpEnv, bExpEnv);
      envCard.appendChild(envSaveRow);

      const savedEnvs = Array.isArray(shellState.savedEnvironments) ? shellState.savedEnvironments : [];
      if (savedEnvs.length > 0) {
        const seList = document.createElement('div');
        seList.className = 'studio-list';
        for (const se of savedEnvs) {
          const row = document.createElement('div');
          row.className = 'studio-list-row';
          const nm = document.createElement('span');
          nm.className = 'studio-list-name';
          nm.textContent = `${se.name} (${se.environment?.presetId || 'custom'})`;
          const bApply = document.createElement('button');
          bApply.type = 'button';
          bApply.className = 'studio-mini-btn';
          bApply.textContent = 'Apply';
          bApply.addEventListener('click', () => api.applySavedEnvironment(app.id, se.id));
          const bDup = document.createElement('button');
          bDup.type = 'button';
          bDup.className = 'studio-mini-btn';
          bDup.textContent = 'Dup';
          bDup.addEventListener('click', () => api.duplicateSavedEnvironment(app.id, se.id));
          const bDel = document.createElement('button');
          bDel.type = 'button';
          bDel.className = 'studio-mini-btn is-danger';
          bDel.textContent = '×';
          bDel.addEventListener('click', () => api.deleteSavedEnvironment(app.id, se.id));
          row.append(nm, bApply, bDup, bDel);
          seList.appendChild(row);
        }
        envCard.appendChild(seList);
      }
      root.appendChild(envCard);

      // AETHER Cinematic Stage Card
      const stageCfg = studioLayout.stage || { open: false, preset: 'album', orientation: 'horizontal', modules: {} };
      const stageCard = makeCard('Cinematic Stage · Listening Experiences');
      stageCard.setAttribute('data-studio-cat', 'stage');
      stageCard.appendChild(UI.createRetuneSwitch({
        label: 'Open Retune Cinematic Stage (Ctrl+Shift+C)',
        description: 'Combine Artwork, Video, Synced Lyrics, Visualizer & Queue inside Canvas',
        checked: Boolean(stageCfg.open),
        onChange: (checked) => api.updateStageConfig(app.id, { open: checked })
      }).el);
      const stPresetGrid = document.createElement('div');
      stPresetGrid.className = 'chip-grid';
      for (const [spId, spLabel] of [
        ['album', 'Album Experience'],
        ['video', 'Music Video'],
        ['karaoke', 'Karaoke'],
        ['audio', 'Audio Studio'],
        ['minimal', 'Minimal Listening']
      ]) {
        const sb = document.createElement('button');
        sb.type = 'button';
        sb.className = `chip-btn${stageCfg.preset === spId ? ' is-active' : ''}`;
        sb.textContent = spLabel;
        sb.addEventListener('click', () => api.updateStageConfig(app.id, { open: true, preset: spId }));
        stPresetGrid.appendChild(sb);
      }
      stageCard.appendChild(stPresetGrid);
      const stOrientSel = UI.createRetuneSelect({
        ariaLabel: 'Stage Split Orientation',
        options: [
          { value: 'horizontal', label: 'Stage Split: Side-by-Side' },
          { value: 'vertical', label: 'Stage Split: Stacked Vertical' }
        ],
        value: stageCfg.orientation || 'horizontal',
        onChange: (val) => api.updateStageConfig(app.id, { orientation: val })
      });
      stageCard.appendChild(stOrientSel.el);
      const watchPresSel = UI.createRetuneSelect({
        ariaLabel: 'Now Playing & Watch Presentation',
        options: [
          { value: 'stay-in-browse', label: 'Playback Route: Stay in Browse View (Default)' },
          { value: 'retune-now-playing', label: 'Playback Route: Retune Now Playing' },
          { value: 'native-player', label: 'Playback Route: Official Provider /watch' }
        ],
        value: cvCfg.playbackPresentation || 'stay-in-browse',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { playbackPresentation: val } })
      });
      const stVisSel = UI.createRetuneSelect({
        ariaLabel: 'Stage Visualizer Style',
        options: [
          { value: 'bars', label: 'Visualizer: Harmonic Bars' },
          { value: 'radial', label: 'Visualizer: Radial Halo' },
          { value: 'oscilloscope', label: 'Visualizer: Live Oscilloscope' },
          { value: 'waveform', label: 'Visualizer: Mirrored Waveform' },
          { value: 'spectral-ribbons', label: 'Visualizer: Spectral Ribbons' },
          { value: 'resonance-rings', label: 'Visualizer: Resonance Rings' }
        ],
        value: stageCfg.visualizerStyle || 'bars',
        onChange: (val) => api.updateStageConfig(app.id, { visualizerStyle: val })
      });
      const stAlignSel = UI.createRetuneSelect({
        ariaLabel: 'Now Playing Metadata Alignment',
        options: [
          { value: 'center', label: 'Metadata Align: Centered Stage' },
          { value: 'left', label: 'Metadata Align: Editorial Left' }
        ],
        value: stageCfg.metadataAlign || 'center',
        onChange: (val) => api.updateStageConfig(app.id, { metadataAlign: val })
      });
      const stCompSel = UI.createRetuneSelect({
        ariaLabel: 'Spatial Stage Composition',
        options: [
          { value: 'balanced', label: 'Composition: Balanced Split' },
          { value: 'asymmetric-gallery', label: 'Composition: Asymmetric Gallery' },
          { value: 'console-dock', label: 'Composition: Mastering Console Dock' },
          { value: 'floating-focus', label: 'Composition: Floating Focus' }
        ],
        value: stageCfg.composition || 'balanced',
        onChange: (val) => api.updateStageConfig(app.id, { composition: val })
      });
      stageCard.append(watchPresSel.el, stVisSel.el, stCompSel.el, stAlignSel.el);
      const snapRow = document.createElement('div');
      snapRow.className = 'chip-grid';
      for (const [rVal, rLabel] of [[0.35, 'Snap 35%'], [0.45, 'Snap 45%'], [0.54, 'Snap 54%'], [0.62, 'Snap 62%']]) {
        const snapBtn = document.createElement('button');
        snapBtn.type = 'button';
        snapBtn.className = `chip-btn${Math.abs(Number(stageCfg.splitRatio ?? 0.54) - rVal) < 0.03 ? ' is-active' : ''}`;
        snapBtn.textContent = rLabel;
        snapBtn.addEventListener('click', () => api.updateStageConfig(app.id, { splitRatio: rVal }));
        snapRow.appendChild(snapBtn);
      }
      stageCard.appendChild(snapRow);
      stageCard.appendChild(
        makeSliderRow('Artwork Scale', 0.75, 1.25, 0.05, Number(stageCfg.artworkScale ?? 1.0), (v) => `${Math.round(v * 100)}%`, (v) =>
          api.updateStageConfig(app.id, { artworkScale: v })
        )
      );
      stageCard.appendChild(
        makeSliderRow('Surface Opacity', 0.55, 1.0, 0.05, Number(stageCfg.surfaceOpacity ?? 0.96), (v) => `${Math.round(v * 100)}%`, (v) =>
          api.updateStageConfig(app.id, { surfaceOpacity: v })
        )
      );
      stageCard.appendChild(
        makeSliderRow('Typography Scale', 0.85, 1.35, 0.05, Number(stageCfg.typographyScale ?? 1.0), (v) => `${Math.round(v * 100)}%`, (v) =>
          api.updateStageConfig(app.id, { typographyScale: v })
        )
      );
      stageCard.appendChild(
        UI.createRetuneSwitch({
          label: 'Album-Art Dynamic Palette Tint',
          description: 'Subtly adapt Stage glow & accent tone to the active track cover',
          checked: Boolean(stageCfg.paletteFromArtwork),
          onChange: (checked) => api.updateStageConfig(app.id, { paletteFromArtwork: checked })
        }).el
      );
      stageCard.appendChild(
        UI.createRetuneSwitch({
          label: 'Show Neural Quick-Mix Dock in Stage',
          description: 'Compact Live/High/Studio & Stem Mute dock inside Cinematic Stage',
          checked: Boolean(stageCfg.modules?.neuralDock),
          onChange: (checked) => api.updateStageConfig(app.id, { modules: { neuralDock: checked } })
        }).el
      );
      stageCard.appendChild(
        UI.createRetuneSwitch({
          label: 'Show Context Badges in Now Playing',
          description: 'Display Song / Video mode badge and Spatial / DSP indicators',
          checked: stageCfg.showContextBadges !== false,
          onChange: (checked) => api.updateStageConfig(app.id, { showContextBadges: checked })
        }).el
      );
      stageCard.appendChild(
        UI.createRetuneSwitch({
          label: 'Enable Related Tab in Now Playing',
          description: 'Include related tracks & context inside unified Now Playing view',
          checked: Boolean(stageCfg.modules?.related),
          onChange: (checked) => api.updateStageConfig(app.id, { modules: { related: checked } })
        }).el
      );
      root.appendChild(stageCard);

      // Card 3: Content Visibility Engine
      const cvCard = makeCard('Content Visibility & Declutter');
      cvCard.setAttribute('data-studio-cat', 'visibility');
      const cvNote = document.createElement('div');
      cvNote.className = 'muted small-meta';
      cvNote.textContent = 'Reversible local visual hiding only. Never hides ads, consent dialogs, DRM notices, or header Sign-In.';
      cvCard.appendChild(cvNote);

      const cats = visCfg.categories || {};
      const catDefs = [
        ['artistOnboarding', 'Hide "Tell us which artists you like"', 'Collapses artist-picker onboarding shelf cleanly with zero empty gap'],
        ['signinPromo', 'Hide nonessential sign-in promo cards', 'Hides inline promo banners while keeping header Sign-In accessible'],
        ['moodChips', 'Hide Home mood & activity filter chips', 'Declutters browse header filter pills (keeps Search filter chips)'],
        ['podcasts', 'Hide podcast shelves', 'Hides podcast & episode browse shelves'],
        ['musicVideos', 'Hide music video shelves', 'Hides browse music-video shelves'],
        ['recommendations', 'Hide algorithmic discovery shelves', 'Hides Quick Picks, Mixed for You & recommendation rows'],
        ['related', 'Hide player Related section', 'Hides Related tab/shelves on /watch'],
        ['comments', 'Hide comments sections', 'Hides comment sections'],
        ['promos', 'Hide promotional upsell banners', 'Hides non-ad upsell banners']
      ];
      for (const [key, label, desc] of catDefs) {
        cvCard.appendChild(
          UI.createRetuneSwitch({
            label,
            description: desc,
            checked: Boolean(cats[key]),
            onChange: (checked) => api.updateStudioLayout(app.id, { contentVisibility: { categories: { [key]: checked } } })
          }).el
        );
      }
      const artModeSel = UI.createRetuneSelect({
        ariaLabel: 'Artwork Presentation',
        options: [
          { value: 'integrated', label: 'Corner Artwork: Integrated in Deck & Panel (Clean Canvas)' },
          { value: 'floating-pill', label: 'Corner Artwork: Compact Canvas Floating Pill' },
          { value: 'native-corner', label: 'Corner Artwork: Provider Corner Preview' }
        ],
        value: cvCfg.artworkMode || (profile.portable.showYtmCornerArt ? 'native-corner' : 'integrated'),
        onChange: (val) => {
          api.updateStudioLayout(app.id, { canvas: { artworkMode: val } });
          api.applyTheme(app.id, { showYtmCornerArt: val === 'native-corner' });
        }
      });
      cvCard.appendChild(artModeSel.el);
      cvCard.appendChild(
        UI.createRetuneSwitch({
          label: 'Show YTM corner artwork preview',
          description: 'Retired by default in favor of Retune Mini Player & Playback Deck',
          checked: cvCfg.artworkMode ? cvCfg.artworkMode === 'native-corner' : Boolean(profile.portable.showYtmCornerArt),
          onChange: (checked) => {
            api.applyTheme(app.id, { showYtmCornerArt: checked });
            api.updateStudioLayout(app.id, { canvas: { artworkMode: checked ? 'native-corner' : 'integrated' } });
          }
        }).el
      );
      const cpCfg = cvCfg.cornerPreview || {};
      const cpPosSel = UI.createRetuneSelect({
        ariaLabel: 'Corner Preview Position',
        options: [
          { value: 'bottom-right', label: 'Corner Preview Position: Bottom Right' },
          { value: 'bottom-left', label: 'Corner Preview Position: Bottom Left' },
          { value: 'top-right', label: 'Corner Preview Position: Top Right' }
        ],
        value: cpCfg.position || 'bottom-right',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { cornerPreview: { position: val } } })
      });
      const cpSizeSel = UI.createRetuneSelect({
        ariaLabel: 'Corner Preview Size',
        options: [
          { value: 'compact', label: 'Corner Preview Size: Compact' },
          { value: 'standard', label: 'Corner Preview Size: Standard' },
          { value: 'large', label: 'Corner Preview Size: Large' }
        ],
        value: cpCfg.size || 'standard',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { cornerPreview: { size: val } } })
      });
      const cpClearSel = UI.createRetuneSelect({
        ariaLabel: 'Corner Preview Clearance',
        options: [
          { value: 'floating', label: 'Clearance: Floating Inside Canvas' },
          { value: 'reserved-inset', label: 'Clearance: Reserved Bottom Inset' }
        ],
        value: cpCfg.placementBehavior || 'floating',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { cornerPreview: { placementBehavior: val } } })
      });
      cvCard.append(cpPosSel.el, cpSizeSel.el, cpClearSel.el);

      const hiddenShelves = Array.isArray(visCfg.hiddenShelves) ? visCfg.hiddenShelves : [];
      const hsSub = document.createElement('div');
      hsSub.className = 'studio-subhead';
      hsSub.textContent = `Individually Hidden Sections (${hiddenShelves.length})`;
      cvCard.appendChild(hsSub);
      if (hiddenShelves.length > 0) {
        const hsList = document.createElement('div');
        hsList.className = 'studio-list';
        for (const hs of hiddenShelves) {
          const row = document.createElement('div');
          row.className = 'studio-list-row';
          const nm = document.createElement('span');
          nm.className = 'studio-list-name';
          nm.textContent = `${hs.label || hs.id}`;
          const bRest = document.createElement('button');
          bRest.type = 'button';
          bRest.className = 'studio-mini-btn is-on';
          bRest.textContent = 'Restore';
          bRest.addEventListener('click', () => {
            const nextHidden = hiddenShelves.filter((x) => x.id !== hs.id);
            api.updateStudioLayout(app.id, { contentVisibility: { hiddenShelves: nextHidden } });
          });
          row.append(nm, bRest);
          hsList.appendChild(row);
        }
        cvCard.appendChild(hsList);
      }
      const bRestoreAllCv = document.createElement('button');
      bRestoreAllCv.type = 'button';
      bRestoreAllCv.className = 'btn-secondary';
      bRestoreAllCv.textContent = 'Restore All Hidden Content';
      bRestoreAllCv.addEventListener('click', () =>
        api.updateStudioLayout(app.id, {
          contentVisibility: {
            categories: Object.fromEntries(catDefs.map(([k]) => [k, false])),
            hiddenShelves: []
          }
        })
      );
      cvCard.appendChild(bRestoreAllCv);
      root.appendChild(cvCard);

      // Card 4: Playback Deck Composition
      const deckCard = makeCard('Playback Deck Composition');
      deckCard.setAttribute('data-studio-cat', 'layout');
      const deckModeSel = UI.createRetuneSelect({
        ariaLabel: 'Playback Deck Presentation',
        options: [
          { value: 'integrated', label: 'Deck Mode: Integrated into Canvas' },
          { value: 'floating', label: 'Deck Mode: Elevated Floating' }
        ],
        value: cvCfg.deckMode || 'integrated',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { deckMode: val } })
      });
      const deckDensitySel = UI.createRetuneSelect({
        ariaLabel: 'Playback Deck Density',
        options: [
          { value: 'comfortable', label: 'Deck Density: Comfortable (92px)' },
          { value: 'compact', label: 'Deck Density: Compact (72px)' }
        ],
        value: cvCfg.deckDensity || 'comfortable',
        onChange: (val) => api.updateStudioLayout(app.id, {
          canvas: { deckDensity: val, deckHeightPx: val === 'compact' ? 72 : 92 }
        })
      });
      const timelinePosSel = UI.createRetuneSelect({
        ariaLabel: 'Timeline Placement',
        options: [
          { value: 'top-edge', label: 'Timeline: Top Edge Scrubber' },
          { value: 'inline', label: 'Timeline: Inline Under Controls' },
          { value: 'below-controls', label: 'Timeline: Full-Width Bottom' }
        ],
        value: cvCfg.deckTimelinePos || 'top-edge',
        onChange: (val) => api.updateStudioLayout(app.id, { canvas: { deckTimelinePos: val } })
      });
      deckCard.append(deckModeSel.el, deckDensitySel.el, timelinePosSel.el);
      deckCard.appendChild(
        makeSliderRow('Deck Height', 60, 116, 2, Number(cvCfg.deckHeightPx ?? 92), (v) => `${v}px`, (v) =>
          api.updateStudioLayout(app.id, { canvas: { deckHeightPx: v } })
        )
      );

      const modSub = document.createElement('div');
      modSub.className = 'studio-subhead';
      modSub.textContent = 'Deck Modules (Visibility, Zone & Order)';
      deckCard.appendChild(modSub);

      const deckMods = Array.isArray(cvCfg.deckModules) ? cvCfg.deckModules.map((x) => ({ ...x })) : [];
      const modList = document.createElement('div');
      modList.className = 'studio-list';
      deckMods.forEach((m, idx) => {
        const row = document.createElement('div');
        row.className = 'studio-list-row';
        const nm = document.createElement('span');
        nm.className = 'studio-list-name';
        nm.textContent = m.id;
        const bZone = document.createElement('button');
        bZone.type = 'button';
        bZone.className = 'studio-mini-btn';
        bZone.textContent = m.zone === 'left' ? 'L' : m.zone === 'center' ? 'C' : 'R';
        bZone.title = 'Cycle zone (Left / Center / Right)';
        bZone.addEventListener('click', () => {
          const order = ['left', 'center', 'right'];
          const nextZone = order[(order.indexOf(m.zone) + 1) % order.length];
          const next = deckMods.map((x, i) => (i === idx ? { ...x, zone: nextZone } : x));
          api.updateStudioLayout(app.id, { canvas: { deckModules: next } });
        });
        const bVis = document.createElement('button');
        bVis.type = 'button';
        bVis.className = `studio-mini-btn${m.visible !== false ? ' is-on' : ''}`;
        bVis.textContent = m.visible !== false ? 'On' : 'Off';
        bVis.addEventListener('click', () => {
          const next = deckMods.map((x, i) => (i === idx ? { ...x, visible: !(x.visible !== false) } : x));
          api.updateStudioLayout(app.id, { canvas: { deckModules: next } });
        });
        const bUp = document.createElement('button');
        bUp.type = 'button';
        bUp.className = 'studio-mini-btn';
        bUp.textContent = '↑';
        bUp.disabled = idx === 0;
        bUp.addEventListener('click', () => {
          if (idx === 0) return;
          const next = deckMods.slice();
          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
          api.updateStudioLayout(app.id, { canvas: { deckModules: next } });
        });
        row.append(nm, bZone, bVis, bUp);
        modList.appendChild(row);
      });
      deckCard.appendChild(modList);
      root.appendChild(deckCard);
    }

    // Themes & Palette Studio Card (CHR-009 & CHR-010: Per-App Independence + Saved Palettes)
    const rawThemes = typeof api.listThemes === 'function'
      ? await withIpcTimeout(api.listThemes(), 4000, [])
      : [];
    const themes = Array.isArray(rawThemes) && rawThemes.length > 0
      ? rawThemes
      : [{ id: 'champagne', name: 'Champagne Noir', tokens: {} }];
    if (seq !== inspectorRenderSeq) return;
    const activeThemeObj = themes.find((t) => t.id === (profile.portable.themeId || 'champagne')) || themes[0] || { tokens: {} };
    const mergedTokens = { ...(activeThemeObj.tokens || {}), ...(profile.portable.themeTokens || {}) };

    const themeCard = makeCard(`Palette Studio · ${app.name}`);
    themeCard.setAttribute('data-studio-cat', 'palette');

    const palPresets = [
      { id: 'champagne', label: 'Champagne', accent: '#d8b66a', bg: '#0b0b0d' },
      { id: 'platinum', label: 'Platinum', accent: '#d4dae4', bg: '#0a0b0e' },
      { id: 'obsidian', label: 'Obsidian', accent: '#f0f0f2', bg: '#09090b' },
      { id: 'ivory', label: 'Ivory', accent: '#9a7428', bg: '#f5f4f0' },
      { id: 'crimson', label: 'Crimson', accent: '#e04f5f', bg: '#0c090a' },
      { id: 'amethyst', label: 'Amethyst', accent: '#a78bfa', bg: '#0a090e' }
    ];
    const swatchGrid = document.createElement('div');
    swatchGrid.className = 'palette-swatch-grid';
    for (const sw of palPresets) {
      const sb = document.createElement('button');
      sb.type = 'button';
      sb.className = `palette-swatch-btn${profile.portable.themeId === sw.id ? ' is-active' : ''}`;
      sb.innerHTML = `<span class="palette-swatch-dots"><span class="palette-swatch-dot" style="background:${sw.bg}"></span><span class="palette-swatch-dot" style="background:${sw.accent}"></span></span><span>${sw.label}</span>`;
      sb.addEventListener('click', () => api.applyTheme(app.id, { themeId: sw.id, resetTokens: true }));
      swatchGrid.appendChild(sb);
    }
    themeCard.appendChild(swatchGrid);

    const themeSelect = UI.createRetuneSelect({
      ariaLabel: 'Application Palette Preset',
      options: themes.map((t) => ({ value: t.id, label: t.name })),
      value: profile.portable.themeId || 'champagne',
      onChange: (themeId) => api.applyTheme(app.id, { themeId })
    });
    themeCard.appendChild(themeSelect.el);

    const textContrast = calcContrastClient(mergedTokens.textPrimary || mergedTokens.text || '#f5f5f5', mergedTokens.surfacePrimary || mergedTokens.surface || '#0b0b0d');
    const accentContrast = calcContrastClient(mergedTokens.accent || '#d8b66a', mergedTokens.onAccent || '#0b0b0d');
    const contrastRow = document.createElement('div');
    contrastRow.className = 'chip-grid';
    contrastRow.innerHTML = `
      <span class="contrast-badge ${textContrast >= 4.5 ? 'is-pass' : 'is-warn'}">Text AA ${textContrast}:1</span>
      <span class="contrast-badge ${accentContrast >= 3.0 ? 'is-pass' : 'is-warn'}">Accent ${accentContrast}:1</span>
    `;
    themeCard.appendChild(contrastRow);

    const updateAppToken = (key, val) => api.applyTheme(app.id, {
      themeId: profile.portable.themeId || 'champagne',
      themeTokens: { [key]: val }
    });
    themeCard.append(
      makeColorRow('Canvas Background', mergedTokens.bg, '#000000', (v) => updateAppToken('bg', v)),
      makeColorRow('Primary Surface', mergedTokens.surfacePrimary || mergedTokens.surface, '#0b0b0d', (v) => updateAppToken('surfacePrimary', v)),
      makeColorRow('Secondary Surface', mergedTokens.surfaceSecondary, '#171719', (v) => updateAppToken('surfaceSecondary', v)),
      makeColorRow('Elevated Surface', mergedTokens.surfaceElevated, '#202023', (v) => updateAppToken('surfaceElevated', v)),
      makeColorRow('Primary Text', mergedTokens.textPrimary || mergedTokens.text, '#f5f5f5', (v) => updateAppToken('textPrimary', v)),
      makeColorRow('Secondary Text', mergedTokens.textSecondary, '#a8a8ad', (v) => updateAppToken('textSecondary', v)),
      makeColorRow('Accent', mergedTokens.accent, '#d8b66a', (v) => updateAppToken('accent', v)),
      makeColorRow('Bright Accent', mergedTokens.accentBright, '#f3dda4', (v) => updateAppToken('accentBright', v)),
      makeColorRow('Volume Gradient Start', mergedTokens.volGradStart, '#c8c8ce', (v) => updateAppToken('volGradStart', v)),
      makeColorRow('Volume Gradient Mid', mergedTokens.volGradMid, '#d8b66a', (v) => updateAppToken('volGradMid', v)),
      makeColorRow('Volume Gradient End', mergedTokens.volGradEnd, '#f3dda4', (v) => updateAppToken('volGradEnd', v))
    );

    const palTools = document.createElement('div');
    palTools.className = 'preset-toolbar';
    const palNameInp = document.createElement('input');
    palNameInp.type = 'text';
    palNameInp.className = 'text-input';
    palNameInp.placeholder = 'Palette name...';
    const bSavePal = document.createElement('button');
    bSavePal.type = 'button';
    bSavePal.className = 'btn-secondary';
    bSavePal.textContent = 'Save Palette';
    bSavePal.addEventListener('click', async () => {
      await api.saveCustomPalette({
        name: palNameInp.value.trim() || `${app.name} Palette`,
        baseThemeId: profile.portable.themeId || 'champagne',
        tokens: mergedTokens
      });
      palNameInp.value = '';
    });
    const bImpPal = document.createElement('button');
    bImpPal.type = 'button';
    bImpPal.className = 'btn-secondary';
    bImpPal.textContent = 'Import';
    bImpPal.addEventListener('click', async () => {
      const res = await api.importPaletteDialog();
      if (res?.ok) UI.showToast(`Imported palette "${res.palette?.name || 'Custom'}"`);
    });
    const bGlobalPal = document.createElement('button');
    bGlobalPal.type = 'button';
    bGlobalPal.className = 'btn-secondary';
    bGlobalPal.textContent = 'Apply Globally';
    bGlobalPal.addEventListener('click', async () => {
      await api.applyPaletteGlobally(profile.portable.themeId || 'champagne', profile.portable.themeTokens || {});
      UI.showToast('Palette applied to all applications');
    });
    const bResetPal = document.createElement('button');
    bResetPal.type = 'button';
    bResetPal.className = 'btn-secondary';
    bResetPal.textContent = 'Reset App';
    bResetPal.addEventListener('click', () => api.applyTheme(app.id, { themeId: 'champagne', resetTokens: true }));
    palTools.append(palNameInp, bSavePal, bImpPal, bGlobalPal, bResetPal);
    themeCard.appendChild(palTools);

    const savedPalettes = Array.isArray(shellState.savedPalettes) ? shellState.savedPalettes : [];
    if (savedPalettes.length > 0) {
      const palList = document.createElement('div');
      palList.className = 'chip-grid';
      for (const sp of savedPalettes.slice(0, 8)) {
        const chip = document.createElement('div');
        chip.className = 'chip-btn';
        const nm = document.createElement('span');
        nm.textContent = sp.name;
        const bUse = document.createElement('button');
        bUse.type = 'button';
        bUse.className = 'btn-inline';
        bUse.textContent = 'Use';
        bUse.addEventListener('click', () => api.applyTheme(app.id, { themeId: sp.baseThemeId || 'champagne', themeTokens: sp.tokens || {} }));
        const bDup = document.createElement('button');
        bDup.type = 'button';
        bDup.className = 'btn-inline';
        bDup.textContent = 'Dup';
        bDup.addEventListener('click', () => api.duplicateSavedPalette(sp.id));
        const bExp = document.createElement('button');
        bExp.type = 'button';
        bExp.className = 'btn-inline';
        bExp.textContent = 'Exp';
        bExp.addEventListener('click', () => api.exportPaletteDialog(sp.id));
        const bDel = document.createElement('button');
        bDel.type = 'button';
        bDel.className = 'btn-inline';
        bDel.textContent = '×';
        bDel.addEventListener('click', () => api.deleteSavedPalette(sp.id));
        chip.append(nm, bUse, bDup, bExp, bDel);
        palList.appendChild(chip);
      }
      themeCard.appendChild(palList);
    }

    const cssArea = document.createElement('textarea');
    cssArea.className = 'code-input';
    cssArea.rows = 4;
    cssArea.placeholder = '/* Custom CSS scoped cleanly to this application */';
    cssArea.value = profile.portable.customCss || '';
    const cssBtn = document.createElement('button');
    cssBtn.type = 'button';
    cssBtn.className = 'btn-secondary';
    cssBtn.textContent = 'Apply Custom CSS';
    cssBtn.addEventListener('click', () => api.applyTheme(app.id, { customCss: cssArea.value }));
    themeCard.append(cssArea, cssBtn);
    root.appendChild(themeCard);

    // Volume Studio Card (CHR-011 & CHR-012: Liquid Volume + Isolated Preview + Provenance Diagnostics)
    const vcCfg = profile.portable.studioLayout?.volumeControl || {};
    const volCard = makeCard(`Volume Control & Liquid Icon · ${app.name}`);
    volCard.setAttribute('data-studio-cat', 'volume');

    let previewVol = 72;
    let previewMuted = false;
    const prevBox = document.createElement('div');
    prevBox.className = 'studio-vol-preview-box';
    prevBox.innerHTML = `
      <div class="muted small-meta">Isolated Live Preview (adjusts visual style only; never modifies active playback volume)</div>
      <div class="studio-vol-preview-stage">
        <button type="button" class="studio-vol-preview-trigger" id="studio-vol-prev-trig" data-pct-placement="${vcCfg.percentagePlacement || 'below'}" data-muted="false" title="Click to preview mute state">
          <svg viewBox="0 0 24 24" width="${vcCfg.iconSizePx || 20}" height="${vcCfg.iconSizePx || 20}">
            <defs>
              <linearGradient id="studio-vol-grad" x1="0" y1="1" x2="0.4" y2="0">
                <stop offset="0%" stop-color="${vcCfg.gradientStart || mergedTokens.volGradStart || '#c8c8ce'}" />
                <stop offset="52%" stop-color="${vcCfg.gradientMid || mergedTokens.volGradMid || '#d8b66a'}" />
                <stop offset="100%" stop-color="${vcCfg.gradientEnd || mergedTokens.volGradEnd || '#f3dda4'}" />
              </linearGradient>
              <clipPath id="studio-vol-clip"><rect id="studio-vol-clip-rect" x="0" y="8.48" width="24" height="11.52" /></clipPath>
            </defs>
            <g fill="none" stroke="rgba(200,200,206,0.44)" stroke-width="${vcCfg.iconStrokeWidth || 1.75}" stroke-linecap="round" stroke-linejoin="round">
              <path d="M11 5L6 9H3v6h3l5 4V5z" />
              <path d="M14.8 9.2a4.2 4.2 0 0 1 0 5.6" />
              <path d="M17.8 6.5a8.2 8.2 0 0 1 0 11" />
            </g>
            <g class="studio-vol-liquid" clip-path="url(#studio-vol-clip)" style="${vcCfg.liquidIcon === false ? 'opacity:0' : ''}">
              <path d="M11 5L6 9H3v6h3l5 4V5z" fill="url(#studio-vol-grad)" />
              <path d="M14.8 9.2a4.2 4.2 0 0 1 0 5.6" fill="none" stroke="url(#studio-vol-grad)" stroke-width="${vcCfg.iconStrokeWidth || 1.8}" stroke-linecap="round" />
              <path d="M17.8 6.5a8.2 8.2 0 0 1 0 11" fill="none" stroke="url(#studio-vol-grad)" stroke-width="${vcCfg.iconStrokeWidth || 1.8}" stroke-linecap="round" />
            </g>
            <path class="studio-vol-slash" d="M4 4l16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" style="display:none" />
          </svg>
          <span class="rt-vol-pct${vcCfg.showPercentage ? '' : ' hidden'}" id="studio-vol-prev-pct">72%</span>
        </button>
        <input type="range" id="studio-vol-prev-slider" class="range-slider" min="0" max="100" step="1" value="72" style="flex:1" aria-label="Isolated Volume Preview Slider" />
        <span class="mono small-meta" id="studio-vol-prev-val" style="min-width:42px;text-align:right;">72%</span>
      </div>
    `;
    const syncVolPreview = () => {
      const trig = prevBox.querySelector('#studio-vol-prev-trig');
      const rect = prevBox.querySelector('#studio-vol-clip-rect');
      const pct = prevBox.querySelector('#studio-vol-prev-pct');
      const val = prevBox.querySelector('#studio-vol-prev-val');
      const eff = previewMuted ? 0 : previewVol;
      const frac = eff / 100;
      if (trig) trig.setAttribute('data-muted', previewMuted ? 'true' : 'false');
      if (rect) {
        if (vcCfg.fillDirection === 'left-right') {
          rect.setAttribute('x', '0'); rect.setAttribute('y', '0');
          rect.setAttribute('width', (24 * frac).toFixed(2)); rect.setAttribute('height', '24');
        } else {
          const h = 16 * frac;
          rect.setAttribute('x', '0'); rect.setAttribute('y', (20 - h).toFixed(2));
          rect.setAttribute('width', '24'); rect.setAttribute('height', h.toFixed(2));
        }
      }
      if (pct) pct.textContent = `${previewVol}%`;
      if (val) val.textContent = previewMuted ? 'Muted' : `${previewVol}%`;
    };
    prevBox.querySelector('#studio-vol-prev-trig')?.addEventListener('click', () => {
      previewMuted = !previewMuted;
      syncVolPreview();
    });
    prevBox.querySelector('#studio-vol-prev-slider')?.addEventListener('input', (ev) => {
      previewVol = Number(ev.target.value) || 0;
      previewMuted = previewVol === 0;
      syncVolPreview();
    });
    volCard.appendChild(prevBox);

    const updateVolCfg = (patch) => api.updateStudioLayout(app.id, { volumeControl: patch });
    const volModeSel = UI.createRetuneSelect({
      ariaLabel: 'Volume Control Presentation',
      options: [
        { value: 'popover', label: 'Presentation: Liquid Icon + Popover' },
        { value: 'inline', label: 'Presentation: Liquid Icon + Inline Slider' }
      ],
      value: vcCfg.mode || 'popover',
      onChange: (val) => updateVolCfg({ mode: val })
    });
    const volDirSel = UI.createRetuneSelect({
      ariaLabel: 'Liquid Fill Direction',
      options: [
        { value: 'bottom-up', label: 'Liquid Fill: Bottom-Up' },
        { value: 'left-right', label: 'Liquid Fill: Left-to-Right' }
      ],
      value: vcCfg.fillDirection || 'bottom-up',
      onChange: (val) => updateVolCfg({ fillDirection: val })
    });
    const pctPlaceSel = UI.createRetuneSelect({
      ariaLabel: 'Volume Percentage Placement',
      options: [
        { value: 'below', label: 'Percentage Placement: Below Icon' },
        { value: 'right', label: 'Percentage Placement: Right of Icon' },
        { value: 'left', label: 'Percentage Placement: Left of Icon' },
        { value: 'popover-only', label: 'Percentage Placement: Popover Only' },
        { value: 'hidden', label: 'Percentage Placement: Hidden' }
      ],
      value: vcCfg.percentagePlacement || 'below',
      onChange: (val) => updateVolCfg({ percentagePlacement: val })
    });
    const popOrientSel = UI.createRetuneSelect({
      ariaLabel: 'Volume Popover Orientation',
      options: [
        { value: 'vertical', label: 'Popover Slider: Vertical' },
        { value: 'horizontal', label: 'Popover Slider: Horizontal' }
      ],
      value: vcCfg.popoverOrientation || 'vertical',
      onChange: (val) => updateVolCfg({ popoverOrientation: val })
    });
    volCard.append(
      volModeSel.el,
      UI.createRetuneSwitch({
        checked: vcCfg.liquidIcon !== false,
        label: 'Liquid Gradient Volume Icon',
        onChange: (flag) => updateVolCfg({ liquidIcon: flag })
      }).el,
      volDirSel.el,
      UI.createRetuneSwitch({
        checked: Boolean(vcCfg.showPercentage),
        label: 'Show Volume Percentage Next to Icon',
        onChange: (flag) => updateVolCfg({ showPercentage: flag })
      }).el,
      pctPlaceSel.el,
      popOrientSel.el,
      makeSliderRow('Icon Size', 16, 26, 1, Number(vcCfg.iconSizePx ?? 20), (v) => `${v}px`, (v) => updateVolCfg({ iconSizePx: v })),
      makeSliderRow('Icon Stroke Width', 1.2, 2.6, 0.05, Number(vcCfg.iconStrokeWidth ?? 1.75), (v) => `${v}px`, (v) => updateVolCfg({ iconStrokeWidth: v })),
      UI.createRetuneSwitch({
        checked: vcCfg.wheelEnabled !== false,
        label: 'Mouse Wheel Volume Adjust on Trigger',
        onChange: (flag) => updateVolCfg({ wheelEnabled: flag })
      }).el,
      makeSliderRow('Wheel Step', 1, 15, 1, Number(vcCfg.wheelStep ?? 5), (v) => `${v}%`, (v) => updateVolCfg({ wheelStep: v }))
    );

    // Volume Provenance Diagnostics (CHR-001, Opt-in Local Only)
    const provState = typeof api.getVolumeProvenanceState === 'function'
      ? (await withIpcTimeout(api.getVolumeProvenanceState(app.id), 2500, { enabled: false, events: [] })) || { enabled: false, events: [] }
      : { enabled: false, events: [] };
    if (seq !== inspectorRenderSeq) return;
    const provHeader = document.createElement('div');
    provHeader.className = 'preset-toolbar';
    const bRefreshProv = document.createElement('button');
    bRefreshProv.type = 'button';
    bRefreshProv.className = 'btn-secondary';
    bRefreshProv.textContent = 'Refresh Log';
    const bClearProv = document.createElement('button');
    bClearProv.type = 'button';
    bClearProv.className = 'btn-secondary';
    bClearProv.textContent = 'Clear';
    const bExportProv = document.createElement('button');
    bExportProv.type = 'button';
    bExportProv.className = 'btn-secondary';
    bExportProv.textContent = 'Export JSON';
    const provList = document.createElement('div');
    provList.className = 'provenance-list';
    const renderProvRows = (st) => {
      provList.innerHTML = '';
      const evs = Array.isArray(st?.events) ? st.events : [];
      if (evs.length === 0) {
        provList.innerHTML = '<div class="muted small-meta">No volume provenance events recorded.</div>';
        return;
      }
      for (const ev of evs.slice(-12).reverse()) {
        const row = document.createElement('div');
        const isSuspect = ev.source === 'provider-loudness-normalization' || ev.source === 'provider-native' || ev.source === 'unknown';
        row.className = `provenance-row${isSuspect ? ' is-suspect' : ''}`;
        const tm = new Date(ev.ts || Date.now()).toLocaleTimeString();
        row.innerHTML = `<strong>${tm} · ${ev.source || 'event'}</strong><span class="muted">cfg: ${ev.prevVolume}%→${ev.nextVolume}% · rawMedia: ${ev.rawMediaVolumePct ?? '-'}% · provider: ${ev.providerVolumePct ?? '-'}% · focus: ${ev.focused ? 'yes' : 'no'}</span>`;
        provList.appendChild(row);
      }
    };
    renderProvRows(provState);
    bRefreshProv.addEventListener('click', async () => renderProvRows(await api.getVolumeProvenanceState(app.id)));
    bClearProv.addEventListener('click', async () => { await api.clearVolumeProvenance(app.id); renderProvRows({ events: [] }); });
    bExportProv.addEventListener('click', () => api.exportVolumeProvenanceDialog(app.id));
    volCard.appendChild(
      UI.createRetuneSwitch({
        checked: Boolean(provState?.enabled),
        label: 'Volume Provenance Diagnostics (Local Ring Buffer)',
        description: 'Opt-in local diagnostic logging to diagnose unexpected external volume changes',
        onChange: async (flag) => renderProvRows(await api.toggleVolumeProvenance(app.id, flag))
      }).el
    );
    provHeader.append(bRefreshProv, bClearProv, bExportProv);
    volCard.append(provHeader, provList);
    root.appendChild(volCard);

    // Components Studio 2.0 Card (SIG-011: Extended Per-Application Component & Interaction Overrides)
    const compOverrides = profile.portable.componentOverrides || {};
    const compCard = makeCard(`Component Studio 2.0 · ${app.name}`);
    compCard.setAttribute('data-studio-cat', 'components');
    const compSel = UI.createRetuneSelect({
      ariaLabel: 'Component Target',
      options: [
        { value: 'header', label: 'Header: Canvas Top Bar' },
        { value: 'searchField', label: 'Header: Search Field' },
        { value: 'searchSuggestions', label: 'Header: Search Suggestions' },
        { value: 'headerOverflow', label: 'Header: Overflow Menu Button' },
        { value: 'castControl', label: 'Header: Cast Control' },
        { value: 'signInControl', label: 'Header: Sign-In / Account' },
        { value: 'navigationRail', label: 'Rail: Navigation Container' },
        { value: 'navigationItems', label: 'Rail: Navigation Items' },
        { value: 'activeIndicator', label: 'Rail: Kinetic Active Indicator' },
        { value: 'contentCanvas', label: 'Canvas: Content Frame' },
        { value: 'genreChips', label: 'Browse: Genre & Mood Chips' },
        { value: 'shelfHeaders', label: 'Browse: Shelf Headers' },
        { value: 'playAllButton', label: 'Browse: Play All Buttons' },
        { value: 'carouselArrows', label: 'Browse: Carousel Arrows' },
        { value: 'trackRows', label: 'Browse: Track Rows' },
        { value: 'albumCards', label: 'Browse: Album Cards' },
        { value: 'videoCards', label: 'Browse: Video Cards' },
        { value: 'artistCards', label: 'Browse: Artist Cards' },
        { value: 'playlistCards', label: 'Browse: Playlist Cards' },
        { value: 'playbackDeck', label: 'Deck: Playback Deck' },
        { value: 'playbackButtons', label: 'Deck: Playback Buttons' },
        { value: 'volumeControl', label: 'Deck: Volume Control' },
        { value: 'timeline', label: 'Deck: Seek Timeline' },
        { value: 'nowPlaying', label: 'Player: Retune Now Playing' },
        { value: 'cinematicStage', label: 'Player: Cinematic Stage' },
        { value: 'lyrics', label: 'Player: Lyrics Surface' },
        { value: 'queue', label: 'Player: Queue List' },
        { value: 'contextPanel', label: 'Panel: Context Side Panel' },
        { value: 'menus', label: 'Overlay: Deck Menus & Popovers' },
        { value: 'popovers', label: 'Overlay: Provider Popovers' },
        { value: 'miniPlayer', label: 'Window: Mini Player / Pill' }
      ],
      value: studioComponentTarget,
      onChange: (val) => {
        studioComponentTarget = val;
        renderInspector({ force: true });
      }
    });
    const curComp = compOverrides[studioComponentTarget] || {};
    const commitComp = (patch) => api.updateComponentOverrides(app.id, { [studioComponentTarget]: patch });
    compCard.append(
      compSel.el,
      makeColorRow('Component Background', curComp.bg, '#171719', (v) => commitComp({ bg: v })),
      makeColorRow('Component Accent', curComp.accent, mergedTokens.accent || '#d8b66a', (v) => commitComp({ accent: v })),
      makeColorRow('Component Border', curComp.border, '#2a2b32', (v) => commitComp({ border: v })),
      makeSliderRow('Corner Radius', 0, 28, 1, Number(curComp.radiusPx ?? 14), (v) => `${v}px`, (v) => commitComp({ radiusPx: v })),
      makeSliderRow('Height / Control Size', 32, 120, 2, Number(curComp.heightPx ?? curComp.sizePx ?? 64), (v) => `${v}px`, (v) =>
        commitComp(studioComponentTarget === 'playbackButtons' ? { sizePx: v } : { heightPx: v })
      ),
      UI.createRetuneSwitch({
        label: 'Enable Hover Lift Animation',
        description: 'Toggle interactive hover elevation for this component target',
        checked: curComp.hoverEnabled !== false,
        onChange: (checked) => commitComp({ hoverEnabled: checked })
      }).el,
      makeSliderRow('Motion Duration', 40, 400, 10, Number(curComp.motionDurationMs ?? 140), (v) => `${v}ms`, (v) =>
        commitComp({ motionDurationMs: v })
      ),
      makeSliderRow('Press Scale', 0.9, 1.0, 0.01, Number(curComp.pressScale ?? 0.97), (v) => `${v.toFixed(2)}×`, (v) =>
        commitComp({ pressScale: v })
      ),
      makeSliderRow('Artwork Hover Zoom', 1.0, 1.12, 0.01, Number(curComp.artworkZoom ?? 1.03), (v) => `${v.toFixed(2)}×`, (v) =>
        commitComp({ artworkZoom: v })
      )
    );
    const compBtns = document.createElement('div');
    compBtns.className = 'preset-toolbar';
    const bResetComp = document.createElement('button');
    bResetComp.type = 'button';
    bResetComp.className = 'btn-secondary';
    bResetComp.textContent = 'Reset Component';
    bResetComp.addEventListener('click', () => api.resetComponentOverride(app.id, studioComponentTarget));
    const bResetAllComp = document.createElement('button');
    bResetAllComp.type = 'button';
    bResetAllComp.className = 'btn-danger';
    bResetAllComp.textContent = 'Reset All Components';
    bResetAllComp.addEventListener('click', () => api.resetComponentOverride(app.id, null));
    compBtns.append(bResetComp, bResetAllComp);
    compCard.appendChild(compBtns);
    root.appendChild(compCard);

    // Lyrics Studio Card (CHR-002..005 & Lyrics Customization)
    const lyrCfg = profile.portable.studioLayout?.lyricsAppearance || {};
    const lyrCard = makeCard(`Lyrics Surface & Typography · ${app.name}`);
    lyrCard.setAttribute('data-studio-cat', 'lyrics');
    const updateLyr = (patch) => api.updateStudioLayout(app.id, { lyricsAppearance: patch });
    const lyrSurfaceSel = UI.createRetuneSelect({
      ariaLabel: 'Lyrics Surface Geometry Mode',
      options: [
        { value: 'canvas', label: 'Surface: Canvas Mode (Respects Rail & Deck)' },
        { value: 'immersive', label: 'Surface: Immersive Stage (Keeps Deck Visible)' },
        { value: 'fullscreen', label: 'Surface: True Fullscreen Lyrics' }
      ],
      value: lyrCfg.surfaceMode || 'canvas',
      onChange: (val) => updateLyr({ surfaceMode: val })
    });
    const lyrBgSel = UI.createRetuneSelect({
      ariaLabel: 'Lyrics Background Style',
      options: [
        { value: 'solid', label: 'Background: Solid Opaque' },
        { value: 'artwork', label: 'Background: Artwork Backdrop' },
        { value: 'translucent', label: 'Background: Translucent Charcoal Blur' },
        { value: 'environment', label: 'Background: Active Environment Layer' }
      ],
      value: lyrCfg.bgMode || 'solid',
      onChange: (val) => updateLyr({ bgMode: val })
    });
    const lyrAlignSel = UI.createRetuneSelect({
      ariaLabel: 'Lyrics Text Alignment',
      options: [
        { value: 'left', label: 'Align: Editorial Left' },
        { value: 'center', label: 'Align: Stage Center' }
      ],
      value: lyrCfg.align || 'left',
      onChange: (val) => updateLyr({ align: val })
    });
    const lyrLivingSel = UI.createRetuneSelect({
      ariaLabel: 'Living Lyrics Animation Style',
      options: [
        { value: 'liquid-fill', label: 'Living Style: Liquid Fill' },
        { value: 'kinetic-typography', label: 'Living Style: Kinetic Typography' },
        { value: 'vocal-bloom', label: 'Living Style: Vocal Bloom' },
        { value: 'spectral-ink', label: 'Living Style: Spectral Ink' },
        { value: 'phonetic-flow', label: 'Living Style: Phonetic Flow (Syllables)' },
        { value: 'polyphonic-duet', label: 'Living Style: Polyphonic Duet' }
      ],
      value: lyrCfg.livingStyle || 'liquid-fill',
      onChange: (val) => updateLyr({ livingStyle: val })
    });
    lyrCard.append(
      lyrSurfaceSel.el,
      lyrBgSel.el,
      lyrAlignSel.el,
      lyrLivingSel.el,
      makeSliderRow('Lyrics Font Size', 16, 40, 1, Number(lyrCfg.fontSizePx ?? 24), (v) => `${v}px`, (v) => updateLyr({ fontSizePx: v })),
      makeSliderRow('Line Height', 1.15, 1.9, 0.05, Number(lyrCfg.lineHeight ?? 1.45), (v) => `${v.toFixed(2)}`, (v) => updateLyr({ lineHeight: v })),
      makeSliderRow('Inactive Line Opacity', 0.2, 0.85, 0.05, Number(lyrCfg.inactiveOpacity ?? 0.56), (v) => `${Math.round(v * 100)}%`, (v) => updateLyr({ inactiveOpacity: v })),
      makeSliderRow('Transition Speed', 0, 320, 10, Number(lyrCfg.transitionMs ?? 180), (v) => `${v}ms`, (v) => updateLyr({ transitionMs: v })),
      makeSliderRow('Backdrop Scrim Opacity', 0.5, 1, 0.02, Number(lyrCfg.scrimOpacity ?? 0.86), (v) => `${Math.round(v * 100)}%`, (v) => updateLyr({ scrimOpacity: v })),
      UI.createRetuneSwitch({
        checked: lyrCfg.showArtwork !== false,
        label: 'Show Left Track Artwork Column',
        onChange: (flag) => updateLyr({ showArtwork: flag })
      }).el
    );
    root.appendChild(lyrCard);

    // 2b. Motion Precision & Expressive OLED Visual Quality (CHR-008 — completely decoupled from audio speed)
    const motCfg = profile.portable.studioLayout?.motionPrefs || {};
    const updateMotion = (patch) => api.updateStudioLayout(app.id, { motionPrefs: patch });
    const vqCard = makeCard('Motion Precision & Speed');
    vqCard.setAttribute('data-studio-cat', 'motion');
    const vqNote = document.createElement('div');
    vqNote.className = 'muted small-meta';
    vqNote.textContent = 'Fine-tune UI motion responsiveness and durations. Completely independent from audio playback speed.';
    vqCard.appendChild(vqNote);

    const motPresetRow = document.createElement('div');
    motPresetRow.className = 'chip-grid';
    for (const [label, patch] of [
      ['Snappy', { speedScale: 1.0, hoverMs: 85, pressMs: 75, iconMs: 120, popoverMs: 145, panelMs: 190, railMs: 200, stageMs: 240 }],
      ['Ultra-Crisp', { speedScale: 0.75, hoverMs: 65, pressMs: 55, iconMs: 90, popoverMs: 105, panelMs: 140, railMs: 150, stageMs: 180 }],
      ['Fluid', { speedScale: 1.25, hoverMs: 110, pressMs: 90, iconMs: 150, popoverMs: 180, panelMs: 230, railMs: 240, stageMs: 290 }],
      ['Instant', { speedScale: 0.25, hoverMs: 10, pressMs: 10, iconMs: 20, popoverMs: 20, panelMs: 25, railMs: 25, stageMs: 30 }]
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip-btn';
      b.textContent = label;
      b.addEventListener('click', () => updateMotion(patch));
      motPresetRow.appendChild(b);
    }
    vqCard.append(
      motPresetRow,
      makeSliderRow('Motion Speed Scale', 0.25, 1.6, 0.05, Number(motCfg.speedScale ?? 1.0), (v) => `${v.toFixed(2)}×`, (v) => updateMotion({ speedScale: v })),
      makeSliderRow('Popover Duration', 20, 260, 5, Number(motCfg.popoverMs ?? 145), (v) => `${v}ms`, (v) => updateMotion({ popoverMs: v })),
      makeSliderRow('Rail / Panel Duration', 20, 280, 10, Number(motCfg.railMs ?? 200), (v) => `${v}ms`, (v) => updateMotion({ railMs: v, panelMs: v })),
      makeSliderRow('Press Scale', 0.9, 1.0, 0.01, Number(motCfg.pressScale ?? 0.96), (v) => `${v.toFixed(2)}`, (v) => updateMotion({ pressScale: v })),
      UI.createRetuneSelect({
        ariaLabel: 'Magnetic Controls Intensity',
        options: [
          { value: 'off', label: 'Magnetic Controls: Off' },
          { value: 'subtle', label: 'Magnetic Controls: Subtle Tactile Pull' },
          { value: 'expressive', label: 'Magnetic Controls: Expressive Pull' }
        ],
        value: motCfg.magneticIntensity || 'subtle',
        onChange: (val) => updateMotion({ magneticIntensity: val })
      }).el,
      UI.createRetuneSwitch({
        label: 'Reactive Surface Illumination',
        description: 'Pointer-tracked hairline & warm champagne spotlight on active Studio surfaces',
        checked: motCfg.reactiveSurfaces !== false,
        onChange: (flag) => updateMotion({ reactiveSurfaces: flag })
      }).el
    );

    const curVq = prefs.visualQuality || 'pizzazz';
    const vqGrid = document.createElement('div');
    vqGrid.className = 'chip-grid';
    for (const [vId, vLabel] of [
      ['minimal', 'Minimal'],
      ['balanced', 'Balanced'],
      ['pizzazz', 'Pizzazz'],
      ['custom', 'Custom']
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `chip-btn${curVq === vId ? ' is-active' : ''}`;
      b.textContent = vLabel;
      b.addEventListener('click', () => api.updateShellPrefs({ visualQuality: vId }));
      vqGrid.appendChild(b);
    }
    vqCard.appendChild(vqGrid);

    if (curVq === 'custom') {
      const curFx = prefs.visualEffects || {};
      for (const [fxKey, fxLabel] of [
        ['glow', 'Controlled Luminous Focus Glow'],
        ['transitions', 'Fluid Tab & Drawer Transitions'],
        ['pointerSheen', 'Launcher Cursor Sheen'],
        ['animatedEq', 'Animated Audio Activity Bars'],
        ['ambientBackdrop', 'Ambient OLED Stage Glow'],
        ['microPress', 'Tactile Button Spring Press'],
        ['audioReactive', 'Audio-Reactive Chrome Indicators']
      ]) {
        vqCard.appendChild(
          UI.createRetuneSwitch({
            checked: curFx[fxKey] !== false,
            label: fxLabel,
            onChange: (flag) => api.updateShellPrefs({ visualQuality: 'custom', visualEffects: { [fxKey]: flag } })
          }).el
        );
      }
    }
    root.appendChild(vqCard);

    // 2c. Typography & Media Surface Atmosphere (REBIRTH)
    const typoCard = makeCard('Typography & Media Atmosphere');
    typoCard.setAttribute('data-studio-cat', 'palette');
    const typoSel = UI.createRetuneSelect({
      ariaLabel: 'Typography Preset',
      options: [
        { value: 'retune-signature', label: 'Retune Signature (Plus Jakarta + Inter + Geist)' },
        { value: 'editorial', label: 'Editorial Display' },
        { value: 'compact-mono', label: 'Studio Telemetry (Technical Sans + Mono)' },
        { value: 'system-native', label: 'System Native (OS Default)' }
      ],
      value: prefs.typographyPreset || 'retune-signature',
      onChange: (val) => api.updateShellPrefs({ typographyPreset: val })
    });
    typoCard.appendChild(typoSel.el);

    const isMediaSurface = app.category === 'media' || adapter?.domain === 'media';
    if (isMediaSurface) {
      const barSel = UI.createRetuneSelect({
        ariaLabel: 'Playback Bar Layout',
        options: [
          { value: 'floating', label: 'Playback Bar: Floating OLED' },
          { value: 'docked', label: 'Playback Bar: Docked Full-Width' },
          { value: 'compact', label: 'Playback Bar: Compact Minimal' }
        ],
        value: prefs.playbackBarStyle || 'floating',
        onChange: (val) => api.updateShellPrefs({ playbackBarStyle: val })
      });
      const visSel = UI.createRetuneSelect({
        ariaLabel: 'Audio Visualizer Style',
        options: [
          { value: 'bars', label: 'Visualizer: OLED Frequency Bars' },
          { value: 'spectrum-wave', label: 'Visualizer: Spectrum Ribbon Wave' },
          { value: 'radial-halo', label: 'Visualizer: Radial Artwork Halo' },
          { value: 'oscilloscope', label: 'Visualizer: Oscilloscope Trace' }
        ],
        value: prefs.visualizerStyle || 'bars',
        onChange: (val) => api.updateShellPrefs({ visualizerStyle: val })
      });
      typoCard.append(barSel.el, visSel.el);

      const atm = prefs.atmosphere || { enabled: false, intensity: 0.72 };
      typoCard.appendChild(
        UI.createRetuneSwitch({
          checked: atm.enabled === true,
          label: 'Dynamic Artwork Atmosphere',
          description: 'Optional opt-in background glow derived from track artwork (pure OLED black when off)',
          onChange: (flag) => api.updateShellPrefs({ atmosphere: { enabled: flag } })
        }).el
      );
      if (atm.enabled === true) {
        typoCard.appendChild(
          makeSliderRow('Atmosphere Intensity', 0, 1, 0.05, Number(atm.intensity ?? 0.72), (v) => `${Math.round(v * 100)}%`, (v) =>
            api.updateShellPrefs({ atmosphere: { intensity: v } })
          )
        );
      }
      const pres = prefs.presentation || {};
      const deckSel = UI.createRetuneSelect({
        ariaLabel: 'Playback Deck Arrangement',
        options: [
          { value: 'balanced', label: 'Deck: Balanced Three-Zone' },
          { value: 'centered-art', label: 'Deck: Wide Timeline & Artwork' },
          { value: 'compact-rail', label: 'Deck: Compact Rail' },
          { value: 'provider-native', label: 'Deck: Official YTM Bar' }
        ],
        value: pres.deckArrangement || 'balanced',
        onChange: (val) => api.updateShellPrefs({ presentation: { deckArrangement: val } })
      });
      const panelDockSel = UI.createRetuneSelect({
        ariaLabel: 'Now Playing Panel Dock',
        options: [
          { value: 'right', label: 'Now Playing Panel: Right Dock' },
          { value: 'left', label: 'Now Playing Panel: Left Dock' },
          { value: 'floating', label: 'Now Playing Panel: Floating' }
        ],
        value: pres.panelDock || 'right',
        onChange: (val) => api.updateShellPrefs({ presentation: { panelDock: val } })
      });
      const bTogglePanel = document.createElement('button');
      bTogglePanel.type = 'button';
      bTogglePanel.className = 'btn-secondary';
      bTogglePanel.textContent = pres.panelOpen ? 'Hide Persistent Now Playing Panel' : 'Show Persistent Now Playing Panel (Ctrl+Shift+P)';
      bTogglePanel.addEventListener('click', () => api.updateShellPrefs({ presentation: { panelOpen: !pres.panelOpen } }));
      typoCard.append(deckSel.el, panelDockSel.el, bTogglePanel);
    }
    const radiusPx = Number(profile.portable.studioLayout?.tokens?.radiusPx ?? 16);
    typoCard.appendChild(
      makeSliderRow('Surface Corner Radius', 8, 24, 2, radiusPx, (v) => `${v}px`, (v) =>
        api.studioCommand('update-tokens', { radiusPx: v })
      )
    );
    root.appendChild(typoCard);
    applyStudioFilter(root);
  }

  let audioToneOpen = false;
  let audioEqOpen = false;
  let spatialStudioOpen = false;
  let spatialAdvOpen = false;
  let fidelityDiagOpen = false;

  function drawSpatialStudioCanvas(canvas, fid) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const accent = getComputedStyle(document.documentElement).getPropertyValue('--rt-accent').trim() || '#d8b66a';
    const cx = w * 0.5;
    const cy = h * 0.62;
    const roomSize = Number(fid.roomSize ?? 0.6);
    const widthVal = Number(fid.width ?? 2.0);
    const centerFocus = Number(fid.centerFocus ?? 0.7);
    const listenerDist = Number(fid.listenerDistance ?? 0.42);
    const reflectionInt = Number(fid.reflectionIntensity ?? 0.56);
    const depth = Number(fid.spatialDepth ?? 0.62);
    const isSpeakers = fid.outputMode === 'speakers';

    // Virtual room outline scaled by roomSize & reflectionIntensity
    const rw = w * (0.44 + 0.44 * roomSize);
    const rh = h * (0.44 + 0.42 * roomSize);
    ctx.save();
    ctx.strokeStyle = `rgba(255,255,255,${(0.10 + 0.22 * reflectionInt).toFixed(2)})`;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect((w - rw) * 0.5, (h - rh) * 0.5 - 6, rw, rh);
    ctx.restore();

    // Radial soundstage envelope
    const radius = 34 + listenerDist * 56;
    const spreadRad = (0.28 + Math.min(2.0, widthVal) * 0.54);
    const angleL = -Math.PI * 0.5 - spreadRad;
    const angleR = -Math.PI * 0.5 + spreadRad;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, angleL, angleR);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.2;
    ctx.globalAlpha = 0.72;
    ctx.stroke();

    // Depth projection halo
    ctx.beginPath();
    ctx.ellipse(cx, cy - 12 - depth * 18, radius * (0.5 + widthVal * 0.32), radius * (0.36 + depth * 0.25), 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Center focus beam
    const beamH = 26 + centerFocus * 46;
    const grad = ctx.createLinearGradient(cx, cy, cx, cy - beamH);
    grad.addColorStop(0, accent);
    grad.addColorStop(1, 'transparent');
    ctx.fillStyle = grad;
    ctx.globalAlpha = 0.22 + centerFocus * 0.32;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx - 12 - (1 - centerFocus) * 14, cy - beamH);
    ctx.lineTo(cx + 12 + (1 - centerFocus) * 14, cy - beamH);
    ctx.closePath();
    ctx.fill();

    // Virtual Left/Right speaker emitters
    for (const [ang, tag] of [[angleL, 'L'], [angleR, 'R']]) {
      const sx = cx + Math.cos(ang) * radius;
      const sy = cy + Math.sin(ang) * radius;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(sx, sy, isSpeakers ? 6.5 : 5, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.fillStyle = '#05070b';
      ctx.font = 'bold 8px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, sx, sy + 0.5);
    }

    // Listener head / sweet spot
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#e8eef8';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(232,238,248,0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  async function renderAudioInspector(root, seq) {
    const app = shellState.activeApp;
    if (!app) {
      const emptyCard = makeCard('Retune Audio');
      const p = document.createElement('p');
      p.className = 'muted small-meta';
      p.textContent = 'Open an application to configure Retune Audio.';
      emptyCard.appendChild(p);
      root.appendChild(emptyCard);
      return;
    }
    const [rawAudio, rawPresets, rawSpatialPresets] = await Promise.all([
      typeof api.getAudioState === 'function' ? withIpcTimeout(api.getAudioState(app.id), 4000, {}) : Promise.resolve({}),
      typeof api.listAudioPresets === 'function' ? withIpcTimeout(api.listAudioPresets(), 4000, []) : Promise.resolve([]),
      typeof api.listSpatialPresets === 'function' ? withIpcTimeout(api.listSpatialPresets(app.id), 4000, []) : Promise.resolve([])
    ]);
    const audio = rawAudio && typeof rawAudio === 'object' ? rawAudio : {};
    const presets = Array.isArray(rawPresets) ? rawPresets : [];
    const spatialPresets = Array.isArray(rawSpatialPresets) ? rawSpatialPresets : [];
    if (seq !== inspectorRenderSeq) return;

    const presetCard = makeCard('Retune Audio · Single DSP Engine');
    const note = document.createElement('div');
    note.className = 'muted small-meta';
    note.textContent = 'Synced live with YouTube Music FX & universal playback speed/EQ. Never alters your volume.';
    presetCard.appendChild(note);

    const activeBadges = document.createElement('div');
    activeBadges.className = 'audio-active-badges';
    const eqNonZero = Array.isArray(audio.eqBands) && audio.eqBands.some((b) => Math.abs(Number(b?.gain || 0)) >= 0.25);
    const activeFlags = [];
    if (audio.trueBypass) activeFlags.push('True Bypass');
    if (audio.presetId && audio.presetId !== 'clean') activeFlags.push(`Preset: ${audio.presetId}`);
    if (eqNonZero) activeFlags.push('EQ Active');
    if (audio.spatialEnabled) activeFlags.push(`Spatial 2.0 (${audio.spatialPresetId || 'custom'})`);
    if (Math.abs((Number(audio.speed) || 1) - 1) >= 0.01) activeFlags.push(`Speed ${(Number(audio.speed) || 1).toFixed(2)}x`);
    if (activeFlags.length === 0) activeFlags.push('Clean Signal Path');
    for (const f of activeFlags) {
      const sp = document.createElement('span');
      sp.className = `badge-pill${f === 'Clean Signal Path' ? '' : ' is-accent'}`;
      sp.textContent = f;
      activeBadges.appendChild(sp);
    }
    presetCard.appendChild(activeBadges);

    const presetGrid = document.createElement('div');
    presetGrid.className = 'chip-grid';
    for (const p of presets) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `chip-btn${audio.presetId === p.id ? ' is-active' : ''}`;
      b.textContent = p.name;
      b.addEventListener('click', () => api.setAudioState(app.id, { presetId: p.id, applyPreset: true }));
      presetGrid.appendChild(b);
    }
    presetCard.appendChild(presetGrid);

    const maxSpeed = audio.extendedSpeedUnlocked ? 16 : 5;
    presetCard.appendChild(
      makeSliderRow('Playback Speed', 0.25, maxSpeed, 0.05, audio.speed || 1, (v) => `${v.toFixed(2)}x`, (v) =>
        api.setAudioState(app.id, { speed: v })
      )
    );
    presetCard.appendChild(
      UI.createRetuneSwitch({
        checked: audio.preservesPitch !== false,
        label: 'Preserve Original Pitch',
        description: 'Disable for classic Nightcore / Daycore pitch shift',
        onChange: (checked) => api.setAudioState(app.id, { preservesPitch: checked })
      }).el
    );
    presetCard.appendChild(
      UI.createRetuneSwitch({
        checked: Boolean(audio.extendedSpeedUnlocked),
        label: 'Unlock Extended Speed (up to 16x)',
        onChange: (checked) => api.setAudioState(app.id, { extendedSpeedUnlocked: checked })
      }).el
    );
    presetCard.appendChild(
      UI.createRetuneSwitch({
        checked: Boolean(audio.bypass),
        label: 'True Bypass (Unprocessed)',
        onChange: (checked) => api.setAudioState(app.id, { bypass: checked })
      }).el
    );
    root.appendChild(presetCard);

    const eqCard = makeCard('Tone, Spatial & Dynamics');
    const eqToggleBtn = document.createElement('button');
    eqToggleBtn.type = 'button';
    eqToggleBtn.className = `chip-btn${audioToneOpen ? ' is-active' : ''}`;
    eqToggleBtn.textContent = audioToneOpen ? 'Hide Tone & Dynamics' : 'Expand Tone, Reverb, Low-Pass & 8D';
    eqToggleBtn.addEventListener('click', () => {
      audioToneOpen = !audioToneOpen;
      renderInspector({ force: true });
    });
    eqCard.appendChild(eqToggleBtn);

    if (audioToneOpen) {
      eqCard.appendChild(
        makeSliderRow('Bass Boost', -12, 15, 1, audio.bass || 0, (v) => `${v > 0 ? '+' : ''}${v} dB`, (v) =>
          api.setAudioState(app.id, { bass: v })
        )
      );
      eqCard.appendChild(
        makeSliderRow('Treble / Air', -12, 15, 1, audio.treble || 0, (v) => `${v > 0 ? '+' : ''}${v} dB`, (v) =>
          api.setAudioState(app.id, { treble: v })
        )
      );
      eqCard.appendChild(
        makeSliderRow('Reverb Hall', 0, 100, 1, audio.reverb || 0, (v) => `${Math.round(v)}%`, (v) =>
          api.setAudioState(app.id, { reverb: v })
        )
      );
      eqCard.appendChild(
        makeSliderRow('Echo Delay', 0, 100, 1, audio.echo || 0, (v) => `${Math.round(v)}%`, (v) =>
          api.setAudioState(app.id, { echo: v })
        )
      );
      eqCard.appendChild(
        makeSliderRow('Low-Pass Cutoff', 400, 20000, 100, audio.lowpass || 20000, (v) => `${Math.round(v)} Hz`, (v) =>
          api.setAudioState(app.id, { lowpass: v })
        )
      );
      eqCard.appendChild(
        makeSliderRow('Stereo Balance', -1, 1, 0.05, audio.balance || 0, (v) => v.toFixed(2), (v) =>
          api.setAudioState(app.id, { balance: v })
        )
      );
      eqCard.appendChild(
        UI.createRetuneSwitch({
          checked: Boolean(audio.orbit8d),
          label: '8D Spatial Orbit Pan',
          onChange: (checked) => api.setAudioState(app.id, { orbit8d: checked })
        }).el
      );
      eqCard.appendChild(
        UI.createRetuneSwitch({
          checked: audio.limiterEnabled !== false,
          label: 'Output Limiter & Clipping Protection',
          onChange: (checked) => api.setAudioState(app.id, { limiterEnabled: checked })
        }).el
      );
    }

    const bandCard = makeCard('5-Band Graphic EQ');
    const bandToggleBtn = document.createElement('button');
    bandToggleBtn.type = 'button';
    bandToggleBtn.className = `chip-btn${audioEqOpen ? ' is-active' : ''}`;
    bandToggleBtn.textContent = audioEqOpen ? 'Hide 5-Band EQ' : 'Expand 5-Band Graphic EQ';
    bandToggleBtn.addEventListener('click', () => {
      audioEqOpen = !audioEqOpen;
      renderInspector({ force: true });
    });
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = 'Reset Audio to Clean Reference';
    resetBtn.addEventListener('click', () => api.setAudioState(app.id, { presetId: 'clean', applyPreset: true, bypass: false }));

    const eqBtnRow = document.createElement('div');
    eqBtnRow.className = 'chip-grid';
    eqBtnRow.append(bandToggleBtn, resetBtn);
    bandCard.appendChild(eqBtnRow);

    if (audioEqOpen) {
      const bands = [
        ['60 Hz', 'band60'],
        ['250 Hz', 'band250'],
        ['1 kHz', 'band1k'],
        ['4 kHz', 'band4k'],
        ['12 kHz', 'band12k']
      ];
      for (const [label, key] of bands) {
        const val = audio.eq?.[key] || 0;
        bandCard.appendChild(
          makeSliderRow(label, -12, 12, 1, val, (v) => `${v > 0 ? '+' : ''}${v} dB`, (v) =>
            api.setAudioState(app.id, { eq: { ...audio.eq, [key]: v } })
          )
        );
      }
    }

    // Retune Fidelity (AURORA Local Audio Intelligence & Spatial 2.0)
    const fid = audio.fidelity || {
      mode: 'disabled',
      restorationStage: 'off',
      spatialEnabled: false,
      spatialPresetId: 'cinema',
      outputMode: 'headphones',
      abBypass: false
    };
    const fidCard = makeCard('Retune Fidelity · Spatial 2.0 & Local Neural');
    const fidNote = document.createElement('div');
    fidNote.className = 'muted small-meta';
    fidNote.textContent =
      '100% local on-device DSP, Spatial 2.0 virtual acoustics, and SHA-256 verified weights. Disabled by default; never uploads audio or bypasses DRM.';
    fidCard.appendChild(fidNote);

    const fidModeGrid = document.createElement('div');
    fidModeGrid.className = 'chip-grid';
    for (const [mId, mLabel] of [
      ['disabled', 'Disabled'],
      ['spatial', 'Spatial 2.0'],
      ['dsp-only', 'DSP Restore'],
      ['neural-lite', 'Neural Lite v1'],
      ['neural-spectral-v2', 'Spectral BWE v2'],
      ['custom', 'Combined / Custom']
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `chip-btn${(fid.mode || 'disabled') === mId ? ' is-active' : ''}`;
      b.textContent = mLabel;
      b.addEventListener('click', () => {
        if (mId === 'disabled') {
          api.setAudioState(app.id, { fidelity: { mode: 'disabled', restorationStage: 'off', spatialEnabled: false } });
        } else if (mId === 'spatial') {
          api.setAudioState(app.id, { fidelity: { mode: 'spatial', restorationStage: 'off', spatialEnabled: true } });
        } else if (mId === 'dsp-only') {
          api.setAudioState(app.id, { fidelity: { mode: 'dsp-only', restorationStage: 'dsp', spatialEnabled: false } });
        } else if (mId === 'neural-lite') {
          api.setAudioState(app.id, { fidelity: { mode: 'neural-lite', restorationStage: 'neural-lite', spatialEnabled: false, neuralModelId: 'retune-bwe-lite-v1' } });
        } else if (mId === 'neural-spectral-v2') {
          api.setAudioState(app.id, { fidelity: { mode: 'neural-spectral-v2', restorationStage: 'neural-spectral-v2', spatialEnabled: false, neuralModelId: 'retune-spectral-bwe-v2' } });
        } else {
          api.setAudioState(app.id, {
            fidelity: {
              mode: 'custom',
              spatialEnabled: true,
              restorationStage: fid.restorationStage && fid.restorationStage !== 'off' ? fid.restorationStage : 'neural-spectral-v2'
            }
          });
        }
      });
      fidModeGrid.appendChild(b);
    }

    for (const rLabel of ['Neural High (Research Plan)', 'Experimental Studio (Research Plan)']) {
      const rb = document.createElement('button');
      rb.type = 'button';
      rb.className = 'chip-btn';
      rb.disabled = true;
      rb.style.opacity = '0.45';
      rb.style.cursor = 'not-allowed';
      rb.title = 'Unimplemented research plan (requires DirectML/ONNX backend — not active in this release)';
      rb.textContent = rLabel;
      fidModeGrid.appendChild(rb);
    }
    fidCard.appendChild(fidModeGrid);

    const isFidActive = fid.mode && fid.mode !== 'disabled';
    const isSpatialActive = Boolean(fid.spatialEnabled) || fid.mode === 'spatial' || (fid.mode === 'custom' && fid.customStages?.spatial !== false);
    const hasRestoration = (fid.restorationStage && fid.restorationStage !== 'off') || ['dsp-only', 'neural-lite', 'neural-spectral-v2'].includes(fid.mode) || (fid.mode === 'custom' && (fid.customStages?.dspRestore || fid.customStages?.neural));

    if (isFidActive) {
      if (fid.mode === 'custom') {
        const compLabel = document.createElement('div');
        compLabel.className = 'muted small-meta';
        compLabel.textContent = 'Composable Signal Chain (Restoration + Spatial 2.0):';
        fidCard.appendChild(compLabel);

        const stageSel = UI.createRetuneSelect({
          ariaLabel: 'Restoration Stage',
          options: [
            { value: 'off', label: 'Restoration: Off' },
            { value: 'dsp', label: 'Restoration: Classical HF & Transients' },
            { value: 'neural-lite', label: 'Restoration: Neural Lite v1 (1D Residual)' },
            { value: 'neural-spectral-v2', label: 'Restoration: Spectral BWE v2 (6-Band NN)' }
          ],
          value: fid.restorationStage || 'neural-spectral-v2',
          onChange: (val) => api.setAudioState(app.id, {
            fidelity: {
              mode: 'custom',
              restorationStage: val,
              neuralModelId: val === 'neural-lite' ? 'retune-bwe-lite-v1' : 'retune-spectral-bwe-v2'
            }
          })
        });
        fidCard.appendChild(stageSel.el);

        fidCard.appendChild(
          UI.createRetuneSwitch({
            checked: isSpatialActive,
            label: 'Spatial 2.0 Virtual Acoustics Stage',
            onChange: (v) => api.setAudioState(app.id, { fidelity: { mode: 'custom', spatialEnabled: v } })
          }).el
        );
      }

      const outRow = document.createElement('div');
      outRow.className = 'chip-grid';
      for (const [oId, oLabel] of [
        ['headphones', 'Headphones (Binaural ITD)'],
        ['speakers', 'Physical Speakers']
      ]) {
        const ob = document.createElement('button');
        ob.type = 'button';
        ob.className = `chip-btn${(fid.outputMode || 'headphones') === oId ? ' is-active' : ''}`;
        ob.textContent = oLabel;
        ob.addEventListener('click', () => api.setAudioState(app.id, { fidelity: { outputMode: oId } }));
        outRow.appendChild(ob);
      }
      fidCard.appendChild(outRow);

      fidCard.appendChild(
        UI.createRetuneSwitch({
          checked: Boolean(fid.abBypass),
          label: 'Instant A/B Compare (Loudness-Matched Bypass)',
          description: 'Zero-click instant comparison between unprocessed source and Retune Fidelity',
          onChange: (checked) => api.setAudioState(app.id, { fidelity: { abBypass: checked } })
        }).el
      );

      if (isSpatialActive) {
        if (Array.isArray(spatialPresets) && spatialPresets.length > 0) {
          const spSel = UI.createRetuneSelect({
            ariaLabel: 'Acoustic Environment Preset',
            options: spatialPresets.map((p) => ({
              value: p.id,
              label: p.name,
              meta: p.builtIn ? '' : 'Saved'
            })),
            value: fid.spatialPresetId || 'cinema',
            onChange: (presetId) => api.setAudioState(app.id, { fidelity: { applySpatialPresetId: presetId } })
          });
          fidCard.appendChild(spSel.el);
        }

        fidCard.appendChild(
          makeSliderRow('Spatial Width', 0, 2, 0.05, fid.width ?? 2, (v) => `${Math.round(v * 100)}%`, (v) =>
            api.setAudioState(app.id, { fidelity: { width: v, spatialPresetId: 'custom' } })
          )
        );
        fidCard.appendChild(
          makeSliderRow('Center Focus', 0, 1, 0.05, fid.centerFocus ?? 0.7, (v) => `${Math.round(v * 100)}%`, (v) =>
            api.setAudioState(app.id, { fidelity: { centerFocus: v, spatialPresetId: 'custom' } })
          )
        );
        fidCard.appendChild(
          makeSliderRow('Room Character', 0, 1, 0.05, fid.roomSize ?? 0.6, (v) => `${Math.round(v * 100)}%`, (v) =>
            api.setAudioState(app.id, { fidelity: { roomSize: v, spatialPresetId: 'custom' } })
          )
        );

        const studioToggleRow = document.createElement('div');
        studioToggleRow.className = 'chip-grid';
        const btnStudioViz = document.createElement('button');
        btnStudioViz.type = 'button';
        btnStudioViz.className = `chip-btn${spatialStudioOpen ? ' is-active' : ''}`;
        btnStudioViz.textContent = spatialStudioOpen ? 'Hide Spatial Studio Stage' : 'Spatial Studio Visualizer';
        btnStudioViz.addEventListener('click', () => {
          spatialStudioOpen = !spatialStudioOpen;
          renderInspector({ force: true });
        });
        const btnAdv = document.createElement('button');
        btnAdv.type = 'button';
        btnAdv.className = `chip-btn${spatialAdvOpen ? ' is-active' : ''}`;
        btnAdv.textContent = spatialAdvOpen ? 'Hide Fine Acoustics' : 'Fine Acoustic Controls';
        btnAdv.addEventListener('click', () => {
          spatialAdvOpen = !spatialAdvOpen;
          renderInspector({ force: true });
        });
        studioToggleRow.append(btnStudioViz, btnAdv);
        fidCard.appendChild(studioToggleRow);

        if (spatialStudioOpen) {
          const studioWrap = document.createElement('div');
          studioWrap.className = 'spatial-studio-wrap';
          const canvas = document.createElement('canvas');
          canvas.className = 'spatial-canvas';
          canvas.width = 340;
          canvas.height = 184;
          drawSpatialStudioCanvas(canvas, fid);
          let draggingStage = false;
          canvas.addEventListener('pointerdown', (ev) => {
            draggingStage = true;
            canvas.setPointerCapture(ev.pointerId);
          });
          canvas.addEventListener('pointermove', (ev) => {
            if (!draggingStage) return;
            const rect = canvas.getBoundingClientRect();
            const nx = Math.max(0, Math.min(1, Math.abs((ev.clientX - rect.left) / rect.width - 0.5) * 2));
            const ny = Math.max(0, Math.min(1, 1 - (ev.clientY - rect.top) / rect.height));
            const previewFid = { ...fid, width: Number((nx * 2).toFixed(2)), listenerDistance: Number(ny.toFixed(2)) };
            drawSpatialStudioCanvas(canvas, previewFid);
          });
          canvas.addEventListener('pointerup', (ev) => {
            if (!draggingStage) return;
            draggingStage = false;
            const rect = canvas.getBoundingClientRect();
            const nx = Math.max(0, Math.min(1, Math.abs((ev.clientX - rect.left) / rect.width - 0.5) * 2));
            const ny = Math.max(0, Math.min(1, 1 - (ev.clientY - rect.top) / rect.height));
            api.setAudioState(app.id, {
              fidelity: {
                width: Number((nx * 2).toFixed(2)),
                listenerDistance: Number(ny.toFixed(2)),
                spatialPresetId: 'custom'
              }
            });
          });
          const cap = document.createElement('div');
          cap.className = 'muted small-meta';
          cap.textContent = 'Drag emitters on stage to adjust Width & Listener Distance. White center beam = Center Focus.';

          const presetBar = document.createElement('div');
          presetBar.className = 'preset-toolbar';
          const nameIn = document.createElement('input');
          nameIn.type = 'text';
          nameIn.placeholder = 'Preset name or JSON…';
          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'chip-btn';
          saveBtn.textContent = 'Save Preset';
          saveBtn.addEventListener('click', () => {
            const nm = nameIn.value.trim();
            if (!nm) return UI.showToast('Enter a preset name first.', 'warn');
            api.setAudioState(app.id, { fidelity: { saveSpatialPreset: { name: nm } } });
            UI.showToast(`Saved Spatial preset "${nm}".`, 'info');
          });
          const dupBtn = document.createElement('button');
          dupBtn.type = 'button';
          dupBtn.className = 'chip-btn';
          dupBtn.textContent = 'Duplicate';
          dupBtn.addEventListener('click', () => {
            const activeSp = Array.isArray(spatialPresets) ? spatialPresets.find((p) => p.id === fid.spatialPresetId) : null;
            const curName = activeSp?.name || fid.spatialPresetId || 'Custom';
            const copyName = `${curName} Copy`.slice(0, 48);
            api.setAudioState(app.id, { fidelity: { saveSpatialPreset: { name: copyName } } });
            UI.showToast(`Duplicated "${copyName}".`, 'info');
          });
          const renameBtn = document.createElement('button');
          renameBtn.type = 'button';
          renameBtn.className = 'chip-btn';
          renameBtn.textContent = 'Rename';
          renameBtn.addEventListener('click', () => {
            const activeSp = Array.isArray(spatialPresets) ? spatialPresets.find((p) => p.id === fid.spatialPresetId) : null;
            if (!activeSp || activeSp.builtIn) {
              return UI.showToast('Select a saved user preset to rename (built-ins are locked).', 'warn');
            }
            const nm = nameIn.value.trim();
            if (!nm) return UI.showToast('Enter the new name in the text box first.', 'warn');
            api.setAudioState(app.id, { fidelity: { saveSpatialPreset: { id: activeSp.id, name: nm } } });
            UI.showToast(`Renamed preset to "${nm}".`, 'info');
          });
          const resetCin = document.createElement('button');
          resetCin.type = 'button';
          resetCin.className = 'chip-btn';
          resetCin.textContent = 'Reset Cinema';
          resetCin.addEventListener('click', () => api.setAudioState(app.id, { fidelity: { applySpatialPresetId: 'cinema' } }));
          const exportBtn = document.createElement('button');
          exportBtn.type = 'button';
          exportBtn.className = 'chip-btn';
          exportBtn.textContent = 'Copy Preset JSON';
          exportBtn.addEventListener('click', () => {
            navigator.clipboard?.writeText(JSON.stringify({ spatialPreset: fid.spatialPresetId, fidelity: fid }, null, 2)).catch(() => {});
            UI.showToast('Copied current Spatial 2.0 preset JSON to clipboard.', 'info');
          });
          const importBtn = document.createElement('button');
          importBtn.type = 'button';
          importBtn.className = 'chip-btn';
          importBtn.textContent = 'Import JSON';
          importBtn.addEventListener('click', async () => {
            try {
              let rawText = nameIn.value.trim();
              if (!rawText.startsWith('{') && navigator.clipboard?.readText) {
                rawText = (await navigator.clipboard.readText()).trim();
              }
              const parsed = JSON.parse(rawText);
              const src = parsed?.fidelity && typeof parsed.fidelity === 'object' ? parsed.fidelity : (parsed?.patch || parsed);
              const numericKeys = [
                'width', 'centerFocus', 'roomSize', 'spatialIntensity', 'reflectionIntensity',
                'reflectionTiming', 'reverbDecay', 'listenerDistance', 'spatialDepth', 'bassFocus', 'monoBassHz'
              ];
              const patch = { spatialEnabled: true, spatialPresetId: 'custom' };
              let count = 0;
              for (const k of numericKeys) {
                if (typeof src?.[k] === 'number' && Number.isFinite(src[k])) {
                  patch[k] = src[k];
                  count += 1;
                }
              }
              if (src?.outputMode === 'speakers' || src?.outputMode === 'headphones') {
                patch.outputMode = src.outputMode;
              }
              if (count === 0) throw new Error('No valid numeric Spatial 2.0 fields found.');
              api.setAudioState(app.id, { fidelity: patch });
              UI.showToast(`Imported ${count} Spatial 2.0 parameters.`, 'info');
            } catch (err) {
              UI.showToast(err?.message || 'Paste Spatial preset JSON in input or clipboard.', 'warn');
            }
          });
          presetBar.append(nameIn, saveBtn, dupBtn, renameBtn, resetCin, exportBtn, importBtn);

          studioWrap.append(canvas, cap, presetBar);
          fidCard.appendChild(studioWrap);
        }

        if (spatialAdvOpen) {
          fidCard.appendChild(
            UI.createRetuneSwitch({
              checked: Boolean(fid.harmonicsClassic),
              label: 'Classic Spatial 1.0 Topology',
              description: '4-tap early reflection spatial headphone curve',
              onChange: (v) => api.setAudioState(app.id, { fidelity: { harmonicsClassic: v } })
            }).el
          );
          for (const [label, key, min, max, step, fmt] of [
            ['Spatial Intensity', 'spatialIntensity', 0, 1.5, 0.05, (v) => `${Math.round(v * 100)}%`],
            ['Reflection Intensity', 'reflectionIntensity', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`],
            ['Reflection Timing', 'reflectionTiming', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`],
            ['Reverb Decay', 'reverbDecay', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`],
            ['Listener Distance', 'listenerDistance', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`],
            ['Spatial Depth (Front/Back)', 'spatialDepth', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`],
            ['Bass Focus (Mono-Low Lock)', 'bassFocus', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`],
            ['Mono-Bass Crossover', 'monoBassHz', 60, 250, 5, (v) => `${Math.round(v)} Hz`]
          ]) {
            fidCard.appendChild(
              makeSliderRow(label, min, max, step, fid[key] ?? 0.5, fmt, (v) =>
                api.setAudioState(app.id, { fidelity: { [key]: v, spatialPresetId: 'custom' } })
              )
            );
          }
        }
      }

      if (hasRestoration) {
        fidCard.appendChild(
          makeSliderRow('Harmonic Restoration', 0, 1, 0.05, fid.restorationAmount ?? 0.55, (v) => `${Math.round(v * 100)}%`, (v) =>
            api.setAudioState(app.id, { fidelity: { restorationAmount: v } })
          )
        );
        fidCard.appendChild(
          makeSliderRow('Transient Clarity', 0, 1, 0.05, fid.transientRestore ?? 0.35, (v) => `${Math.round(v * 100)}%`, (v) =>
            api.setAudioState(app.id, { fidelity: { transientRestore: v } })
          )
        );
        fidCard.appendChild(
          makeSliderRow('CPU Budget Guard (Max RTF)', 0.15, 0.9, 0.05, fid.computeBudgetRtf ?? 0.65, (v) => v.toFixed(2), (v) =>
            api.setAudioState(app.id, { fidelity: { computeBudgetRtf: v } })
          )
        );
        const budgetNote = document.createElement('div');
        budgetNote.className = 'muted small-meta';
        budgetNote.textContent = 'Max RTF permits higher CPU headroom before automatic fallback; it does not change neural model intelligence or target restoration.';
        fidCard.appendChild(budgetNote);
      }
    }

    // Signal-Path Verification Summary + Expandable Diagnostics
    const fidMeta = document.createElement('div');
    fidMeta.className = 'diag-summary-bar mono muted';
    fidMeta.textContent = 'Checking local signal path & verified models…';
    fidCard.appendChild(fidMeta);

    const modelActions = document.createElement('div');
    modelActions.className = 'chip-grid';
    const bInstallM = document.createElement('button');
    bInstallM.type = 'button';
    bInstallM.className = 'chip-btn';
    bInstallM.textContent = 'Install Local Model (.json)…';
    bInstallM.addEventListener('click', async () => {
      if (typeof api.fidelityInstallModelDialog === 'function') {
        const res = await api.fidelityInstallModelDialog();
        if (res && !res.canceled) {
          UI.showToast(res.ok ? `Verified & installed "${res.model.name}"` : res.error || 'Model rejected', res.ok ? 'info' : 'warn');
          renderInspector({ force: true });
        }
      }
    });
    const bDiagToggle = document.createElement('button');
    bDiagToggle.type = 'button';
    bDiagToggle.className = `chip-btn${fidelityDiagOpen ? ' is-active' : ''}`;
    bDiagToggle.textContent = fidelityDiagOpen ? 'Hide Signal-Path Diagnostics' : 'Signal-Path Diagnostics';
    bDiagToggle.addEventListener('click', () => {
      fidelityDiagOpen = !fidelityDiagOpen;
      renderInspector({ force: true });
    });
    modelActions.append(bInstallM, bDiagToggle);
    fidCard.appendChild(modelActions);

    const diagPanel = document.createElement('div');
    diagPanel.className = `diag-panel${fidelityDiagOpen ? '' : ' hidden'}`;
    fidCard.appendChild(diagPanel);

    const refreshDiagnostics = () => Promise.all([
      typeof api.fidelityListModels === 'function' ? api.fidelityListModels() : Promise.resolve(null),
      typeof api.fidelityGetDiagnostics === 'function' ? api.fidelityGetDiagnostics(shellState.activeTab?.id) : Promise.resolve(null)
    ]).then(([reg, diag]) => {
      if (seq !== inspectorRenderSeq) return;
      const fd = diag?.fidelity || {};
      const activeModelId = fd.modelId || fid.neuralModelId || 'retune-spectral-bwe-v2';
      const regModel = reg?.models?.find((m) => m.id === activeModelId) || reg?.models?.[0];
      const backend = fd.backend || (fid.mode === 'disabled' ? 'inactive (disabled by default)' : 'initializing');
      const rtfStr = fd.belowResolution
        ? 'RTF <0.003 (Below 1ms quantum)'
        : fd.rtf !== undefined
          ? `RTF ${Number(fd.rtf).toFixed(4)}`
          : 'RTF unavailable';
      const chStr = diag?.maxChannelCount ? `${diag.maxChannelCount}ch (${diag.sampleRate || 48000}Hz)` : 'Stereo (48000Hz)';
      const effMode = fd.effectiveMode || fid.mode || 'disabled';
      const drmNote = diag?.drmBlocked ? ' · EME/DRM Protected' : '';
      const fbNote = fd.autoFallbackTriggered ? ' · Budget Fallback Active' : '';

      fidMeta.textContent = `Effective: ${effMode} · Backend: ${backend} · ${chStr} · ${rtfStr}${drmNote}${fbNote} | Model: ${
        regModel?.installed ? `${regModel.id} (${Math.round((regModel.sizeBytes || 0) / 1024)}KB, ${regModel.verified ? 'SHA-256 OK' : 'Unverified'})` : 'Not Installed'
      }`;

      if (fidelityDiagOpen) {
        const kvPairs = [
          ['Selected Mode', fid.mode || 'disabled'],
          ['Effective Mode', effMode],
          ['Backend / Context', `${backend} · ${diag?.contextState || 'uninitialized'}`],
          ['Audio Format', chStr],
          ['Model Identity', regModel ? `${regModel.id} v${regModel.version || '1'}` : activeModelId],
          ['Model Integrity', regModel ? `${regModel.installed ? 'Installed' : 'Missing'} · ${regModel.verified ? 'SHA-256 OK' : 'Unverified'} · Loaded: ${fd.modelLoaded ? 'Yes' : 'No'}` : 'Unknown'],
          ['Processor Init', fd.processorInitialized ? 'AudioWorklet Ready' : (fd.cspFallback ? 'CSP Node Fallback' : 'Inactive')],
          ['Signal Path', `Input: ${fd.audioSignalPresent ? 'Active' : 'Silent'} · NN Active: ${fd.neuralInferenceActive ? 'Yes' : 'No'} · Contributing: ${fd.neuralContributing ? 'Yes' : 'No'}`],
          ['Processed Frames', `${fd.processedFrames || 0} (${fd.processedBlocks || 0} blocks)`],
          ['NN Executions', `${fd.inferenceExecutions || 0} · Underruns: ${fd.underrunCount || 0}`],
          ['Signal Levels', `In ${fd.inputRmsDb ?? -120} dB · Out ${fd.outputRmsDb ?? -120} dB`],
          ['Residual / Diff', `NN ${fd.neuralResidualRmsDb ?? -120} dB · Δ ${fd.deltaRmsDb ?? -120} dB`],
          ['RTF (Cur/Avg/Pk)', fd.belowResolution ? '<0.003 (Date.now <1ms)' : `${Number(fd.rtf || 0).toFixed(4)} / ${Number(fd.avgRtf || 0).toFixed(4)} / ${Number(fd.peakRtf || 0).toFixed(4)}`],
          ['Timing & Latency', `${fd.timingSource || 'n/a'} · Proc ${fd.latencyMs || 0}ms / Ctx ${fd.contextLatencyMs || 0}ms`],
          ['Guards', `Bypass: ${fd.bypassed ? 'Yes' : 'No'} · DRM: ${diag?.drmBlocked ? 'Blocked' : 'Clear'} · CSP: ${fd.cspFallback ? 'Fallback' : 'OK'}`]
        ];
        diagPanel.innerHTML = '';
        for (const [k, v] of kvPairs) {
          const item = document.createElement('div');
          item.className = 'diag-kv';
          const kEl = document.createElement('span');
          kEl.textContent = k;
          const vEl = document.createElement('span');
          vEl.textContent = String(v);
          item.append(kEl, vEl);
          diagPanel.appendChild(item);
        }
        const refBtn = document.createElement('button');
        refBtn.type = 'button';
        refBtn.className = 'chip-btn';
        refBtn.style.gridColumn = '1 / -1';
        refBtn.textContent = 'Refresh Live Counters';
        refBtn.addEventListener('click', refreshDiagnostics);
        diagPanel.appendChild(refBtn);
      }
    }).catch(() => {});
    refreshDiagnostics();

    root.append(eqCard, bandCard, fidCard);
  }

  async function renderExtensionsInspector(root, seq) {
    // 1. Third-Party Chromium Extensions (MV2 & MV3)
    const crxCard = makeCard('Chromium Extensions (MV2 & MV3)');
    const crxIntro = document.createElement('div');
    crxIntro.className = 'muted small-meta';
    crxIntro.textContent = 'Third-party browser extensions are isolated per app & session and disabled until explicitly authorized.';
    crxCard.appendChild(crxIntro);

    const crxBtns = document.createElement('div');
    crxBtns.className = 'chip-grid';
    const btnDir = document.createElement('button');
    btnDir.type = 'button';
    btnDir.className = 'btn-primary';
    btnDir.textContent = 'Load Unpacked…';
    btnDir.addEventListener('click', async () => {
      if (typeof api.crxInstallDirDialog === 'function') {
        const res = await api.crxInstallDirDialog();
        if (res && !res.canceled) {
          UI.showToast(res.ok ? `Installed "${res.extension.name}" (disabled until assigned)` : res.error || 'Install failed', res.ok ? 'info' : 'warn');
        }
      }
    });
    const btnPkg = document.createElement('button');
    btnPkg.type = 'button';
    btnPkg.className = 'btn-secondary';
    btnPkg.textContent = 'Install .zip / .crx…';
    btnPkg.addEventListener('click', async () => {
      if (typeof api.crxInstallArchiveDialog === 'function') {
        const res = await api.crxInstallArchiveDialog();
        if (res && !res.canceled) {
          UI.showToast(res.ok ? `Installed "${res.extension.name}" (disabled until assigned)` : res.error || 'Archive rejected', res.ok ? 'info' : 'warn');
        }
      }
    });
    crxBtns.append(btnDir, btnPkg);
    crxCard.appendChild(crxBtns);

    function getExtAppState(ext, appId) {
      if (!ext) return { label: 'Unknown', tone: '' };
      const excluded = Boolean(appId && Array.isArray(ext.disabledAppIds) && ext.disabledAppIds.includes(appId));
      const authorized = Boolean(
        appId && (ext.accessMode === 'all-except' || (Array.isArray(ext.allowedAppIds) && ext.allowedAppIds.includes(appId)))
      );
      if (!ext.enabled) return { label: 'Disabled Globally', tone: '', authorized, excluded, active: false };
      if (!appId) {
        const count = ext.accessMode === 'all-except' ? shellState.apps.length : (ext.allowedAppIds || []).length;
        return { label: `Active (${count} apps)`, tone: 'is-accent', authorized: false, excluded: false, active: true };
      }
      if (excluded) return { label: `Excluded on ${shellState.activeApp.name}`, tone: 'is-warn', authorized, excluded: true, active: false };
      if (authorized) return { label: `Active on ${shellState.activeApp.name}`, tone: 'is-accent', authorized: true, excluded: false, active: true };
      return { label: `Not Authorized on ${shellState.activeApp.name}`, tone: '', authorized: false, excluded: false, active: false };
    }

    function openCrxAccessModal(extId) {
      const ext = (shellState.chromiumExtensions || []).find((e) => e.id === extId);
      if (!ext) return;
      $('crx-access-title').textContent = `Manage Site Access — ${ext.name}`;
      const body = $('crx-access-body');
      body.innerHTML = '';

      const modeCap = document.createElement('div');
      modeCap.className = 'muted small-meta';
      modeCap.textContent = 'Control which applications can run this Chromium extension. Session cookies and storage remain strictly isolated.';
      body.appendChild(modeCap);

      const modeRow = document.createElement('div');
      modeRow.className = 'chip-grid';
      const curMode = ext.accessMode === 'all-except' ? 'all-except' : 'selected-apps';
      for (const [mId, mLabel] of [
        ['selected-apps', 'Selected Apps Only (Deny by Default)'],
        ['all-except', 'All Apps Except Excluded']
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `chip-btn${curMode === mId ? ' is-active' : ''}`;
        b.textContent = mLabel;
        b.addEventListener('click', async () => {
          await api.crxSetAccessMode(ext.id, mId);
          const refreshed = await api.crxList();
          shellState.chromiumExtensions = refreshed;
          openCrxAccessModal(ext.id);
        });
        modeRow.appendChild(b);
      }
      body.appendChild(modeRow);

      for (const app of shellState.apps || []) {
        const excluded = Array.isArray(ext.disabledAppIds) && ext.disabledAppIds.includes(app.id);
        const authorized = curMode === 'all-except' || (Array.isArray(ext.allowedAppIds) && ext.allowedAppIds.includes(app.id));
        const activeOnThis = Boolean(ext.enabled && authorized && !excluded);
        const desc = `${app.sessionId || 'default'} · ${
          !ext.enabled ? 'Extension globally off' : excluded ? 'Excluded on this app' : activeOnThis ? 'Active' : 'Not authorized'
        }`;
        if (curMode === 'selected-apps') {
          body.appendChild(
            UI.createRetuneSwitch({
              checked: authorized && !excluded,
              label: app.name,
              description: desc,
              onChange: async (grant) => {
                if (grant) await api.crxGrantApp(ext.id, app.id);
                else await api.crxRevokeApp(ext.id, app.id);
                shellState.chromiumExtensions = await api.crxList();
                openCrxAccessModal(ext.id);
              }
            }).el
          );
        } else {
          body.appendChild(
            UI.createRetuneSwitch({
              checked: excluded,
              label: `Disable on ${app.name}`,
              description: desc,
              onChange: async (disableFlag) => {
                await api.crxSetAppDisabled(ext.id, app.id, disableFlag);
                shellState.chromiumExtensions = await api.crxList();
                openCrxAccessModal(ext.id);
              }
            }).el
          );
        }
      }
      $('crx-access-modal').classList.remove('hidden');
      syncLayoutMetrics();
    }

    const crxRaw = typeof api.crxList === 'function'
      ? await withIpcTimeout(api.crxList(), 4000, shellState.chromiumExtensions || [])
      : (shellState.chromiumExtensions || []);
    const crxList = Array.isArray(crxRaw) ? crxRaw : [];
    if (seq !== inspectorRenderSeq) return;
    if (crxList.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted small-meta';
      empty.textContent = 'No Chromium extensions installed.';
      crxCard.appendChild(empty);
    } else {
      for (const ext of crxList) {
        const item = document.createElement('div');
        item.className = 'insp-card';
        const st = getExtAppState(ext, shellState.activeApp?.id || null);

        const top = document.createElement('div');
        top.className = 'range-label';
        top.innerHTML = `<strong>${ext.name}</strong><span class="badge-pill ${ext.manifestVersion === 3 ? 'is-accent' : ''}">MV${ext.manifestVersion}</span>`;
        item.appendChild(top);

        const statusRow = document.createElement('div');
        statusRow.className = 'chip-grid';
        const statusBadge = document.createElement('span');
        statusBadge.className = `badge-pill ${st.tone}`;
        statusBadge.textContent = st.label;
        statusRow.appendChild(statusBadge);
        item.appendChild(statusRow);

        const compat = ext.compatibility || {};
        const meta = document.createElement('div');
        meta.className = 'muted small-meta';
        const compatText = compat.unsupportedPermissions?.length
          ? `Unsupported: ${compat.unsupportedPermissions.join(', ')}`
          : compat.readonlyApis?.length
          ? `${compat.readonlyApis.join(', ')} · Supported APIs active`
          : 'All declared APIs supported';
        meta.textContent = `v${ext.version || '1.0'} · ${compatText}`;
        item.appendChild(meta);

        // 1. Global Enable Switch
        item.appendChild(
          UI.createRetuneSwitch({
            checked: Boolean(ext.enabled),
            label: 'Extension Enabled',
            description: ext.enabled ? 'Global host enabled for authorized apps' : 'Paused everywhere until re-enabled',
            onChange: (flag) => api.crxSetEnabled(ext.id, flag)
          }).el
        );

        // 2. Clear App-Specific Exclusion OR Explicit Authorization
        if (shellState.activeApp) {
          const activeId = shellState.activeApp.id;
          if (st.authorized) {
            item.appendChild(
              UI.createRetuneSwitch({
                checked: st.excluded,
                label: `Disable on ${shellState.activeApp.name}`,
                description: `Pause on this app without revoking session "${shellState.activeApp.sessionId}"`,
                onChange: (disableFlag) => api.crxSetAppDisabled(ext.id, activeId, disableFlag)
              }).el
            );
          } else {
            const grantRow = document.createElement('div');
            grantRow.className = 'inline-row';
            const grantBtn = document.createElement('button');
            grantBtn.type = 'button';
            grantBtn.className = 'btn-secondary';
            grantBtn.textContent = `Grant Access to ${shellState.activeApp.name}`;
            grantBtn.addEventListener('click', () => api.crxGrantApp(ext.id, activeId));
            grantRow.appendChild(grantBtn);
            item.appendChild(grantRow);
          }
        }

        const actRow = document.createElement('div');
        actRow.className = 'chip-grid';
        const bSite = document.createElement('button');
        bSite.type = 'button';
        bSite.className = 'chip-btn';
        bSite.textContent = 'Manage Site Access…';
        bSite.addEventListener('click', () => openCrxAccessModal(ext.id));
        actRow.appendChild(bSite);

        if (ext.hasAction && ext.enabled) {
          const bPop = document.createElement('button');
          bPop.type = 'button';
          bPop.className = 'chip-btn';
          bPop.textContent = 'Popup';
          bPop.addEventListener('click', () => api.crxTriggerAction(ext.id, shellState.activeTab?.id || null));
          actRow.appendChild(bPop);
        }
        if (ext.hasOptions && ext.enabled) {
          const bOpt = document.createElement('button');
          bOpt.type = 'button';
          bOpt.className = 'chip-btn';
          bOpt.textContent = 'Options';
          bOpt.addEventListener('click', () => api.crxOpenOptions(ext.id));
          actRow.appendChild(bOpt);
        }
        const bRm = document.createElement('button');
        bRm.type = 'button';
        bRm.className = 'btn-danger';
        bRm.textContent = 'Remove';
        bRm.addEventListener('click', () => api.crxRemove(ext.id));
        actRow.appendChild(bRm);
        item.appendChild(actRow);
        crxCard.appendChild(item);
      }
    }
    root.appendChild(crxCard);

    // 2. Native Retune SDK Plugins
    const [extData, fpRes] = await Promise.all([
      typeof api.listExtensions === 'function' ? withIpcTimeout(api.listExtensions(), 4000, { plugins: [] }) : Promise.resolve({ plugins: [] }),
      typeof api.pluginsList === 'function' ? withIpcTimeout(api.pluginsList(), 4000, []) : Promise.resolve([])
    ]);
    if (seq !== inspectorRenderSeq) return;
    const plugins = extData?.plugins || [];
    const fpPlugins = Array.isArray(fpRes) ? fpRes : fpRes?.plugins || [];
    const fpCard = makeCard('First-Party Integrations');
    for (const fp of fpPlugins || []) {
      const row = document.createElement('div');
      row.className = 'range-label';
      row.innerHTML = `<span>${fp.name || fp.id}</span><span class="badge-pill">${fp.enabled ? 'Enabled' : fp.installed ? 'Disabled' : 'Not Installed'}</span>`;
      fpCard.appendChild(row);
    }
    root.appendChild(fpCard);

    const sdkCard = makeCard('Retune SDK Plugins');
    const btnPlugDir = document.createElement('button');
    btnPlugDir.type = 'button';
    btnPlugDir.className = 'btn-secondary';
    btnPlugDir.textContent = 'Load Local Plugin Folder…';
    btnPlugDir.addEventListener('click', () => api.installLocalPluginDialog());
    sdkCard.appendChild(btnPlugDir);
    for (const p of plugins) {
      sdkCard.appendChild(
        UI.createRetuneSwitch({
          checked: Boolean(p.enabled),
          label: `${p.name} (v${p.version})`,
          description: `Apps: ${(p.targetApps || ['*']).join(', ')}`,
          onChange: (flag) => api.toggleSdkPlugin(p.id, flag, { trustScript: true })
        }).el
      );
    }
    root.appendChild(sdkCard);

    // 3. Community Decentralized Git/Archive Packages
    const pkgCard = makeCard('Decentralized Packages (Git / .retune)');
    const pkgInput = document.createElement('input');
    pkgInput.type = 'text';
    pkgInput.className = 'text-input';
    pkgInput.placeholder = 'Local directory, GitHub/GitLab URL, or .json index';
    const pkgBtn = document.createElement('button');
    pkgBtn.type = 'button';
    pkgBtn.className = 'btn-secondary';
    pkgBtn.textContent = 'Preview & Audit Source';
    const pkgResult = document.createElement('div');
    pkgResult.className = 'muted small-meta';
    pkgBtn.addEventListener('click', async () => {
      if (!pkgInput.value.trim()) return;
      try {
        const res = await api.previewPackage(pkgInput.value.trim());
        pkgResult.textContent = res.ok ? `Audited ${res.manifest?.name || 'package'} (${res.audit?.passed ? 'clean' : 'flagged'})` : res.error || 'Preview failed';
      } catch (e) {
        pkgResult.textContent = e?.message || 'Error previewing package';
      }
    });
    pkgCard.append(pkgInput, pkgBtn, pkgResult);
    root.appendChild(pkgCard);
  }

  function renderChromeInspector(root) {
    const prefs = shellState.prefs || {};
    const chrome = prefs.chrome || {};
    const mode = shellState.effectivePresentationMode || 'workspace';

    // 1. Independent Presentation Modes
    const presCard = makeCard('Presentation Mode (Zero-Reload)');
    const desc = document.createElement('div');
    desc.className = 'muted small-meta';
    desc.textContent = 'Switch presentation cleanly without reloading web pages or interrupting playback.';
    presCard.appendChild(desc);

    const modeGrid = document.createElement('div');
    modeGrid.className = 'chip-grid';
    for (const [id, label] of [
      ['workspace', 'Workspace'],
      ['standalone', 'Standalone'],
      ['immersive', 'Immersive (0px)'],
      ['auto-hide', 'Auto-hide']
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `chip-btn${mode === id ? ' is-active' : ''}`;
      b.textContent = label;
      b.addEventListener('click', () => {
        api.setPresentationMode(id, { persist: true });
        if (id === 'immersive') {
          UI.showToast('Immersive Mode — Press Ctrl+Shift+M or Alt+R anytime to restore controls');
        }
      });
      modeGrid.appendChild(b);
    }
    presCard.appendChild(modeGrid);
    root.appendChild(presCard);

    // 2. OLED Shell Theme
    const themeCard = makeCard('Retune Shell Theme');
    const tGrid = document.createElement('div');
    tGrid.className = 'chip-grid';
    for (const [id, label] of [
      ['champagne', 'Champagne (Default)'],
      ['platinum', 'Platinum Silver'],
      ['obsidian', 'Obsidian Neutral'],
      ['ivory', 'Ivory Archival (Light)'],
      ['crimson', 'Velvet Crimson'],
      ['amethyst', 'Royal Amethyst'],
      ['oled-cyan', 'OLED Cyan (Legacy)'],
      ['oled-violet', 'OLED Violet'],
      ['oled-magenta', 'OLED Magenta'],
      ['oled-mono', 'OLED Mono'],
      ['light', 'Clean Light']
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `chip-btn${prefs.shellTheme === id ? ' is-active' : ''}`;
      b.textContent = label;
      b.addEventListener('click', () => api.updateShellPrefs({ shellTheme: id }));
      tGrid.appendChild(b);
    }
    themeCard.appendChild(tGrid);
    const paletteSyncSel = UI.createRetuneSelect({
      ariaLabel: 'Shell Palette Sync Mode',
      options: [
        { value: 'independent', label: 'Palette Sync: Independent Shell Theme (Default)' },
        { value: 'follow-active-app', label: 'Palette Sync: Follow Active App Palette' },
        { value: 'neutral-with-app-accent', label: 'Palette Sync: Neutral Shell + App Accent' },
        { value: 'explicit', label: 'Palette Sync: Explicit Chrome Theme Only' }
      ],
      value: prefs.shellPaletteMode || 'independent',
      onChange: (val) => api.updateShellPrefs({ shellPaletteMode: val })
    });
    themeCard.appendChild(paletteSyncSel.el);
    root.appendChild(themeCard);

    // 2b. Expressive OLED Visual Quality Profile (Pizzazz Controls)
    const vqCard = makeCard('Visual Quality & Motion');
    vqCard.setAttribute('data-studio-cat', 'motion');
    const vqNote = document.createElement('div');
    vqNote.className = 'muted small-meta';
    vqNote.textContent = 'Adjust expressive transitions, OLED luminosity, and motion intensity. Always honors OS reduced-motion.';
    vqCard.appendChild(vqNote);

    const curVq = prefs.visualQuality || 'pizzazz';
    const vqGrid = document.createElement('div');
    vqGrid.className = 'chip-grid';
    for (const [vId, vLabel] of [
      ['minimal', 'Minimal'],
      ['balanced', 'Balanced'],
      ['pizzazz', 'Pizzazz'],
      ['custom', 'Custom']
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `chip-btn${curVq === vId ? ' is-active' : ''}`;
      b.textContent = vLabel;
      b.addEventListener('click', () => api.updateShellPrefs({ visualQuality: vId }));
      vqGrid.appendChild(b);
    }
    vqCard.appendChild(vqGrid);

    if (curVq === 'custom') {
      const curFx = prefs.visualEffects || {};
      for (const [fxKey, fxLabel] of [
        ['glow', 'Controlled Luminous Focus Glow'],
        ['transitions', 'Fluid Tab & Drawer Transitions'],
        ['pointerSheen', 'Launcher Cursor Sheen'],
        ['animatedEq', 'Animated Audio Activity Bars'],
        ['ambientBackdrop', 'Ambient OLED Stage Glow'],
        ['microPress', 'Tactile Button Spring Press'],
        ['audioReactive', 'Audio-Reactive Chrome Indicators']
      ]) {
        vqCard.appendChild(
          UI.createRetuneSwitch({
            checked: curFx[fxKey] !== false,
            label: fxLabel,
            onChange: (flag) => api.updateShellPrefs({ visualQuality: 'custom', visualEffects: { [fxKey]: flag } })
          }).el
        );
      }
    }
    root.appendChild(vqCard);

    // 3. Customizable Shell Elements
    const chromeCard = makeCard('Desktop Chrome & Layout');
    const tabSelect = UI.createRetuneSelect({
      ariaLabel: 'Tab Position',
      options: [
        { value: 'horizontal', label: 'Horizontal Top Strip' },
        { value: 'vertical', label: 'Vertical Left Rail' },
        { value: 'compact', label: 'Compact Strip' },
        { value: 'hidden', label: 'Hide Tabs' }
      ],
      value: chrome.tabPosition || 'horizontal',
      onChange: (val) => api.updateShellPrefs({ chrome: { tabPosition: val } })
    });
    const tabStyleSelect = UI.createRetuneSelect({
      ariaLabel: 'Tab Style',
      options: [
        { value: 'inverted', label: 'Tab Style: Inverted Chrome (Top-Connected)' },
        { value: 'classic', label: 'Tab Style: Classic Rounded' },
        { value: 'floating', label: 'Tab Style: Floating Pills' },
        { value: 'minimal', label: 'Tab Style: Minimal Underline' },
        { value: 'custom', label: 'Tab Style: Custom Dimensions' }
      ],
      value: chrome.tabStyle || 'inverted',
      onChange: (val) => api.updateShellPrefs({ chrome: { tabStyle: val } })
    });
    const densSelect = UI.createRetuneSelect({
      ariaLabel: 'Chrome Density',
      options: [
        { value: 'minimal', label: 'Minimal Chrome' },
        { value: 'compact', label: 'Compact Chrome' },
        { value: 'expanded', label: 'Expanded Chrome' }
      ],
      value: chrome.density || 'compact',
      onChange: (val) => api.updateShellPrefs({ chrome: { density: val } })
    });
    const matSelect = UI.createRetuneSelect({
      ariaLabel: 'Optional Window Material (Windows 11+)',
      options: [
        { value: 'opaque', label: 'Window Material: Pure Opaque OLED (Default)' },
        { value: 'mica', label: 'Window Material: Windows Mica (Optional)' },
        { value: 'acrylic', label: 'Window Material: Windows Acrylic (Optional)' },
        { value: 'tabbed', label: 'Window Material: Windows Tabbed (Optional)' }
      ],
      value: prefs.windowMaterial || 'opaque',
      onChange: (val) => api.updateShellPrefs({ windowMaterial: val })
    });
    chromeCard.append(tabSelect.el, tabStyleSelect.el, densSelect.el, matSelect.el);

    const makeTabSlider = (label, min, max, step, val, unit, onVal) => {
      const wrap = document.createElement('div');
      wrap.className = 'inspector-row';
      wrap.style.flexDirection = 'column';
      wrap.style.alignItems = 'stretch';
      const head = document.createElement('div');
      head.style.display = 'flex';
      head.style.justifyContent = 'space-between';
      const lEl = document.createElement('span');
      lEl.textContent = label;
      const vEl = document.createElement('span');
      vEl.textContent = `${val}${unit}`;
      head.append(lEl, vEl);
      const inp = document.createElement('input');
      inp.type = 'range';
      inp.className = 'rt-range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(val);
      inp.setAttribute('aria-label', label);
      inp.addEventListener('input', () => { vEl.textContent = `${inp.value}${unit}`; });
      inp.addEventListener('change', () => onVal(Number(inp.value)));
      wrap.append(head, inp);
      return wrap;
    };
    chromeCard.append(
      makeTabSlider('Tab Height', 24, 40, 1, Number(chrome.tabHeightPx) || 32, 'px', (v) => api.updateShellPrefs({ chrome: { tabHeightPx: v } })),
      makeTabSlider('Tab Radius', 0, 18, 1, Number(chrome.tabRadiusPx ?? 10), 'px', (v) => api.updateShellPrefs({ chrome: { tabRadiusPx: v } })),
      makeTabSlider('Tab Gap', 0, 12, 1, Number(chrome.tabGapPx ?? 2), 'px', (v) => api.updateShellPrefs({ chrome: { tabGapPx: v } })),
      makeTabSlider('Tab Max Width', 120, 360, 8, Number(chrome.tabMaxWidthPx) || 224, 'px', (v) => api.updateShellPrefs({ chrome: { tabMaxWidthPx: v } }))
    );

    for (const [key, label] of [
      ['showTabs', 'Show Tab Strip'],
      ['showNavButtons', 'Show Back / Forward / Reload'],
      ['showLauncherButton', 'Show Retune Launcher Button'],
      ['showWorkspaceSelector', 'Show Workspace & Split Buttons'],
      ['showStudioButton', 'Show Studio Button'],
      ['showAudioPill', 'Show Quick DSP Pill'],
      ['showExtensionActions', 'Show Chromium Extension Badges'],
      ['showSafeModeButton', 'Always Show Safe Mode Pill']
    ]) {
      chromeCard.appendChild(
        UI.createRetuneSwitch({
          checked: chrome[key] !== false && !(key === 'showSafeModeButton' && chrome[key] !== true),
          label,
          onChange: (flag) => api.updateShellPrefs({ chrome: { [key]: flag } })
        }).el
      );
    }
    root.appendChild(chromeCard);

    // 3b. Mini Player Companion Settings
    const miniCfg = prefs.miniPlayer || {};
    const miniCard = makeCard('Mini Player Companion');
    miniCard.appendChild(
      UI.createRetuneSwitch({
        checked: prefs.miniPlayerNotifications !== false,
        label: 'Open & Close Notifications',
        description: 'Show subtle feedback and a Bring Here action when on another monitor',
        onChange: (flag) => api.updateShellPrefs({ miniPlayerNotifications: flag })
      }).el
    );
    const badgeModeSel = UI.createRetuneSelect({
      ariaLabel: 'Video Transport Badge',
      options: [
        { value: 'hover', label: 'Video Badge: Hover Reveal (Restrained)' },
        { value: 'always', label: 'Video Badge: Always Visible' },
        { value: 'off', label: 'Video Badge: Off (Diagnostics Still Active)' }
      ],
      value: miniCfg.videoBadgeMode || 'hover',
      onChange: (val) => api.setMiniVideoBadgeMode?.(val)
    });
    miniCard.appendChild(badgeModeSel.el);
    const compatSel = UI.createRetuneSelect({
      ariaLabel: 'Experimental Mini Player Compatibility',
      options: [
        { value: 'none', label: 'Compat Mode: Neither Provider (Default)' },
        { value: 'youtube-music', label: 'Compat Mode: YouTube Music (Experimental)' },
        { value: 'youtube', label: 'Compat Mode: Regular YouTube (Experimental)' },
        { value: 'both', label: 'Compat Mode: Both Providers (Experimental)' }
      ],
      value: prefs.miniPlayerCompatibility || 'none',
      onChange: (val) => api.updateShellPrefs({ miniPlayerCompatibility: val })
    });
    const compatNote = document.createElement('div');
    compatNote.className = 'muted small-meta';
    compatNote.textContent = 'Experimental presentation preference. Keeps Retune Mini Player customization active on selected provider(s) where permitted, while respecting provider-enforced child-safety (Made-for-Kids), DRM, ad, age, and entitlement restrictions.';
    miniCard.append(compatSel.el, compatNote);
    miniCard.appendChild(
      UI.createRetuneSwitch({
        checked: Boolean(shellState?.miniPlayerSmartMode),
        label: 'Smart Mini Player Adaptation (Opt-In)',
        description: 'Adapts Mini Player composition automatically on track changes unless manually overridden.',
        onChange: (flag) => api.setMiniSmartMode?.(flag)
      }).el
    );
    const bBring = document.createElement('button');
    bBring.type = 'button';
    bBring.className = 'btn-secondary';
    bBring.textContent = 'Bring Mini Player to Current Display';
    bBring.addEventListener('click', () => api.bringMiniPlayerHere?.().then(() => UI.showToast('Mini Player moved to this display')));
    miniCard.appendChild(bBring);
    root.appendChild(miniCard);

    // 4. Universal Startup
    const startup = prefs.startup || {};
    const startCard = makeCard('Universal Startup');
    const startModeSel = UI.createRetuneSelect({
      ariaLabel: 'Startup Mode',
      options: [
        { value: 'launcher', label: 'Open Retune Launcher' },
        { value: 'app', label: 'Launch Application Directly' },
        { value: 'restore-workspace', label: 'Restore Last Workspace' },
        { value: 'workspace', label: 'Open Selected Workspace' }
      ],
      value: startup.mode || 'launcher',
      onChange: (val) => api.updateShellPrefs({ startup: { mode: val } })
    });
    startCard.appendChild(startModeSel.el);

    if (startup.mode === 'app') {
      const targetAppSel = UI.createRetuneSelect({
        ariaLabel: 'Startup Application',
        options: shellState.apps.map((a) => ({ value: a.id, label: a.name })),
        value: startup.targetAppId || 'youtube-music',
        onChange: (val) => api.updateShellPrefs({ startup: { mode: 'app', targetAppId: val } })
      });
      startCard.appendChild(targetAppSel.el);
    } else if (startup.mode === 'workspace') {
      const targetWsSel = UI.createRetuneSelect({
        ariaLabel: 'Startup Workspace',
        options: shellState.workspaces.map((w) => ({ value: w.id, label: w.name })),
        value: startup.targetWorkspaceId || 'main',
        onChange: (val) => api.updateShellPrefs({ startup: { mode: 'workspace', targetWorkspaceId: val } })
      });
      startCard.appendChild(targetWsSel.el);
    }

    const startPresSel = UI.createRetuneSelect({
      ariaLabel: 'Startup Presentation Mode',
      options: [
        { value: 'workspace', label: 'Start in Workspace Mode' },
        { value: 'standalone', label: 'Start in Standalone Mode' },
        { value: 'immersive', label: 'Start in Immersive Mode' },
        { value: 'auto-hide', label: 'Start in Auto-hide Mode' }
      ],
      value: startup.presentationMode || 'workspace',
      onChange: (val) => api.updateShellPrefs({ startup: { presentationMode: val } })
    });
    startCard.appendChild(startPresSel.el);
    root.appendChild(startCard);
  }

  async function renderSystemInspector(root, seq) {
    const app = shellState.activeApp;
    const diag = (typeof api.getDiagnostics === 'function'
      ? await withIpcTimeout(api.getDiagnostics(), 4000, {})
      : {}) || {};
    if (seq !== inspectorRenderSeq) return;

    if (app) {
      const [rawProfiles, rawIso] = await Promise.all([
        typeof api.listProfiles === 'function' ? withIpcTimeout(api.listProfiles(app.id), 4000, []) : Promise.resolve([]),
        typeof api.describeIsolation === 'function' ? withIpcTimeout(api.describeIsolation(app.id), 4000, {}) : Promise.resolve({})
      ]);
      const profiles = Array.isArray(rawProfiles) ? rawProfiles : [];
      const iso = rawIso && typeof rawIso === 'object' ? rawIso : {};
      if (seq !== inspectorRenderSeq) return;
      const profCard = makeCard('Portable Profiles (.retune)');
      const profSel = UI.createRetuneSelect({
        ariaLabel: 'Active Profile',
        options: profiles.map((p) => ({ value: p.id, label: p.name })),
        value: shellState.activeProfile?.id || '',
        onChange: (id) => api.switchProfile(app.id, id)
      });
      profCard.appendChild(profSel.el);

      const pBtns = document.createElement('div');
      pBtns.className = 'chip-grid';
      const bExp = document.createElement('button');
      bExp.type = 'button';
      bExp.className = 'btn-secondary';
      bExp.textContent = 'Export .retune…';
      bExp.addEventListener('click', () => shellState.activeProfile && api.exportProfileDialog(shellState.activeProfile.id));

      const bImp = document.createElement('button');
      bImp.type = 'button';
      bImp.className = 'btn-secondary';
      bImp.textContent = 'Import .retune…';
      bImp.addEventListener('click', async () => {
        const res = await api.openImportProfileFile(app.id);
        if (res?.ok && res.rawJson) {
          await api.importProfileCommit(res.rawJson, app.id, { trustScripts: false });
          UI.showToast('Profile imported cleanly (scripts require explicit consent)');
        }
      });
      pBtns.append(bExp, bImp);
      profCard.appendChild(pBtns);
      root.appendChild(profCard);

      const sessCard = makeCard('Session & Account Isolation');
      const sInfo = document.createElement('div');
      sInfo.className = 'muted small-meta';
      sInfo.textContent = `${iso.explanation || 'Isolated storage partition.'} Partition: ${iso.sessionId || app.sessionId}`;
      const bClr = document.createElement('button');
      bClr.type = 'button';
      bClr.className = 'btn-danger';
      bClr.textContent = 'Clear Session Cookies';
      bClr.addEventListener('click', () => api.clearSessionData(app.sessionId).then(() => UI.showToast('Session cookies cleared')));
      sessCard.append(sInfo, bClr);
      root.appendChild(sessCard);
    }

    const recCard = makeCard('Diagnostics, Memory & Recovery');
    const metrics = document.createElement('div');
    metrics.className = 'mono small-meta muted';
    metrics.textContent = `Startup ${diag.startupMs ?? '-'}ms · Memory ${diag.memoryRssMb ?? '-'}MB · Protected Tabs: ${shellState.protectedTabCount ?? 0} · Privacy Lock: ${shellState.presence?.privacyLockActive ? 'ON (non-media hidden)' : 'Ready'}`;
    recCard.appendChild(metrics);

    recCard.appendChild(
      UI.createRetuneSwitch({
        checked: shellState.prefs?.hibernateInactiveWorkspaces !== false,
        label: 'Hibernate Inactive Workspace Tabs',
        description: 'Releases hidden silent workspace renderers on workspace switch without touching playing media',
        onChange: (flag) => api.updateShellPrefs({ hibernateInactiveWorkspaces: flag })
      }).el
    );

    const recRow = document.createElement('div');
    recRow.className = 'chip-grid';
    const bTrim = document.createElement('button');
    bTrim.type = 'button';
    bTrim.className = 'btn-secondary';
    bTrim.textContent = 'Trim Idle Memory';
    bTrim.addEventListener('click', async () => {
      const res = await api.trimIdleMemory?.({ aggressive: false });
      UI.showToast(`Trimmed ${res?.releasedTabs || 0} idle tab(s); ${res?.activeLiveViews || 0} live view(s) active`);
    });
    recRow.appendChild(bTrim);
    const bSafe = document.createElement('button');
    bSafe.type = 'button';
    bSafe.className = 'btn-secondary';
    bSafe.textContent = shellState.prefs?.safeMode ? 'Exit Safe Mode' : 'Enter Safe Mode';
    bSafe.addEventListener('click', () => api.toggleSafeMode(!shellState.prefs?.safeMode));
    recRow.appendChild(bSafe);

    if (app) {
      const bRest = document.createElement('button');
      bRest.type = 'button';
      bRest.className = 'btn-danger';
      bRest.textContent = 'Restore Official Interface';
      bRest.addEventListener('click', () => api.restoreOfficialInterface(app.id));
      recRow.appendChild(bRest);
    }
    recCard.appendChild(recRow);
    root.appendChild(recCard);

    const ver = shellState?.appVersion || '0.0.1';
    const aboutCard = makeCard('About Retune');
    const aboutMeta = document.createElement('div');
    aboutMeta.className = 'muted small-meta';
    aboutMeta.textContent = `Retune v${ver} — Public Alpha · Open-source, local-first web application customization. Licensed under MIT. Zero mandatory accounts, zero telemetry.`;
    const aboutRow = document.createElement('div');
    aboutRow.className = 'chip-grid';
    const bWelcome = document.createElement('button');
    bWelcome.type = 'button';
    bWelcome.className = 'btn-secondary';
    bWelcome.textContent = 'Show Welcome Guide';
    bWelcome.addEventListener('click', () => openFirstRunModal());
    aboutRow.appendChild(bWelcome);
    aboutCard.append(aboutMeta, aboutRow);
    root.appendChild(aboutCard);
  }

  async function renderPresenceInspector(root, seq) {
    const st = typeof api.getDiscordRouterStatus === 'function'
      ? await withIpcTimeout(api.getDiscordRouterStatus(), 4000, null)
      : null;
    if (seq !== inspectorRenderSeq) return;
    const hdrCard = makeCard('Retune Discord Presence Router');
    hdrCard.appendChild(
      UI.createRetuneSwitch({
        checked: Boolean(st?.globalEnabled !== false),
        label: 'Enable Multi-Client Discord RPC Routing',
        description: 'Discovers live Discord Stable, PTB & Canary IPC endpoints dynamically by READY handshake',
        onChange: async (flag) => {
          await api.setDiscordRouterGlobal?.(flag);
          renderPresenceInspector(root, seq);
        }
      }).el
    );
    const btnRow = document.createElement('div');
    btnRow.className = 'chip-grid';
    const bScan = document.createElement('button');
    bScan.type = 'button';
    bScan.className = 'btn-secondary';
    bScan.textContent = 'Rescan Local Clients';
    bScan.addEventListener('click', async () => {
      await api.refreshDiscordRouter?.();
      renderInspector({ force: true });
    });
    const bClear = document.createElement('button');
    bClear.type = 'button';
    bClear.className = 'btn-secondary';
    bClear.textContent = 'Clear Activity Now';
    bClear.addEventListener('click', async () => {
      await api.clearAllDiscordPresence?.();
      UI.showToast('Cleared active Discord RPC across connected clients');
    });
    btnRow.append(bScan, bClear);
    hdrCard.appendChild(btnRow);
    root.appendChild(hdrCard);

    const idCard = makeCard('Discord Application IDs');
    const idHint = document.createElement('div');
    idHint.className = 'muted small-meta';
    idHint.style.marginBottom = '10px';
    idHint.textContent = `Active RPC App ID: ${st?.activeClientId || st?.effectiveDefaultClientId || ''} · Discord displays the "Listening to <Name>" label registered to each Application ID in Discord Developer Portal.`;
    idCard.appendChild(idHint);

    const defWrap = document.createElement('div');
    defWrap.style.marginBottom = '10px';
    const defLbl = document.createElement('label');
    defLbl.className = 'small-meta';
    defLbl.style.display = 'block';
    defLbl.style.marginBottom = '4px';
    defLbl.textContent = 'Default Application ID (All Services)';
    const defIn = document.createElement('input');
    defIn.type = 'text';
    defIn.className = 'text-input';
    defIn.dataset.discordDefaultId = '1';
    defIn.value = st?.defaultClientId || '';
    defIn.placeholder = `Inherits built-in Retune (${st?.fallbackClientId || '1583243219733315716'})`;
    defWrap.append(defLbl, defIn);
    idCard.appendChild(defWrap);

    const svcInputs = new Map();
    const appMap = new Map();
    for (const a of (shellState?.apps || [])) {
      if (a && a.id) appMap.set(String(a.id).toLowerCase(), a.name || a.id);
    }
    for (const k of Object.keys(st?.clientIdsByService || {})) {
      if (!appMap.has(k)) appMap.set(k, k);
    }
    const svcEntries = Array.from(appMap.entries());
    if (svcEntries.length > 0) {
      const svcHdr = document.createElement('div');
      svcHdr.className = 'small-meta';
      svcHdr.style.marginBottom = '6px';
      svcHdr.textContent = 'Per-Service Overrides (Optional — e.g., custom ID for YouTube Music, SoundCloud, Spotify)';
      idCard.appendChild(svcHdr);

      for (const [svcId, svcName] of svcEntries) {
        const row = document.createElement('div');
        row.style.marginBottom = '6px';
        const lbl = document.createElement('label');
        lbl.className = 'muted small-meta';
        lbl.style.display = 'block';
        lbl.style.marginBottom = '2px';
        lbl.textContent = `${svcName} (${svcId})`;
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'text-input';
        inp.dataset.discordServiceId = svcId;
        inp.value = st?.clientIdsByService?.[svcId] || '';
        inp.placeholder = `Inherits default (${st?.effectiveDefaultClientId || ''})`;
        row.append(lbl, inp);
        idCard.appendChild(row);
        svcInputs.set(svcId, inp);
      }
    }

    const saveClientIds = async () => {
      const byService = {};
      for (const [svcId, inp] of svcInputs.entries()) {
        byService[svcId] = inp.value.trim();
      }
      const res = await api.setDiscordRouterClientIds?.({
        defaultClientId: defIn.value.trim(),
        clientIdsByService: byService
      });
      if (!res?.ok) {
        UI.showToast(res?.error || 'Invalid Discord Application ID');
        return;
      }
      UI.showToast(`Discord Application IDs saved (active: ${res.status?.activeClientId || ''})`);
      renderInspector({ force: true });
    };

    const onKeyDownSave = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveClientIds();
      }
    };
    defIn.addEventListener('keydown', onKeyDownSave);
    for (const inp of svcInputs.values()) inp.addEventListener('keydown', onKeyDownSave);

    const idBtnRow = document.createElement('div');
    idBtnRow.className = 'chip-grid';
    idBtnRow.style.marginTop = '8px';
    const bSaveIds = document.createElement('button');
    bSaveIds.type = 'button';
    bSaveIds.className = 'btn-secondary';
    bSaveIds.textContent = 'Save Application IDs';
    bSaveIds.addEventListener('click', saveClientIds);

    const bResetIds = document.createElement('button');
    bResetIds.type = 'button';
    bResetIds.className = 'btn-secondary';
    bResetIds.textContent = 'Reset to Default';
    bResetIds.addEventListener('click', async () => {
      const cleared = Object.fromEntries(Array.from(svcInputs.keys()).map((k) => [k, '']));
      const res = await api.setDiscordRouterClientIds?.({
        defaultClientId: '',
        clientIdsByService: cleared
      });
      if (res?.ok) {
        UI.showToast(`Reset Discord Application IDs to Retune (${res.status?.activeClientId || ''})`);
        renderInspector({ force: true });
      }
    });
    idBtnRow.append(bSaveIds, bResetIds);
    idCard.appendChild(idBtnRow);
    root.appendChild(idCard);

    const clients = Array.isArray(st?.clients) ? st.clients : [];
    const listCard = makeCard(`Discovered Clients (${clients.length})`);
    if (clients.length === 0) {
      const none = document.createElement('div');
      none.className = 'muted small-meta';
      none.textContent = 'No running Discord desktop IPC pipes detected right now.';
      listCard.appendChild(none);
    } else {
      for (const c of clients) {
        const chCfg = st?.channels?.[c.channel] || {};
        listCard.appendChild(
          UI.createRetuneSwitch({
            checked: chCfg.enabled !== false,
            label: `${c.label} (ipc-${c.pipeId})`,
            description: `${c.connected ? 'Connected' : 'Disconnected'}${c.username ? ' · @' + c.username : ''} · ${c.apiEndpoint || ''}`,
            onChange: async (flag) => {
              await api.updateDiscordRouterClient?.(c.channel, { enabled: flag });
              renderInspector({ force: true });
            }
          }).el
        );
      }
    }
    root.appendChild(listCard);

    for (const ch of ['canary', 'ptb', 'stable']) {
      const chCfg = st?.channels?.[ch];
      if (!chCfg) continue;
      const cfgCard = makeCard(`${ch.toUpperCase()} Presence Details`);
      for (const [k, lbl] of [
        ['showArtwork', 'Include Track Artwork'],
        ['showTimestamps', 'Include Playback Timestamps'],
        ['showListenButton', 'Show Listen Button'],
        ['showGetRetuneButton', 'Show "Get Retune" Button'],
        ['privacyHideWhenPaused', 'Clear Activity When Paused']
      ]) {
        cfgCard.appendChild(
          UI.createRetuneSwitch({
            checked: Boolean(chCfg[k]),
            label: lbl,
            onChange: (flag) => api.updateDiscordRouterClient?.(ch, { [k]: flag })
          }).el
        );
      }
      root.appendChild(cfgCard);
    }
  }

  async function renderInspector(opts = {}) {
    const force = Boolean(opts && opts.force);
    const panel = $('inspector-panel');
    if (!panel) return;
    panel.classList.toggle('hidden', !inspectorOpen);
    if (!inspectorOpen) {
      inspectorLastKey = '';
      inspectorInFlightKey = '';
      inspectorHasRenderedContent = false;
      window.RetuneResonanceStudio?.dispose?.();
      return;
    }

    const content = $('inspector-content');
    if (!content) return;

    if (!shellState) {
      inspectorHasRenderedContent = false;
      content.replaceChildren(
        makeInspectorCardMessage(
          'Initializing Retune Inspector',
          'Loading local workspace state. Retune remains fully usable without optional AI models or GPU drivers.'
        )
      );
      return;
    }

    const nextKey = computeInspectorStateKey();
    if (!force && (nextKey === inspectorLastKey || nextKey === inspectorInFlightKey) && inspectorHasRenderedContent) {
      $('inspector-app-name').textContent = shellState.activeApp ? `${shellState.activeApp.name} — Inspector` : 'Retune Settings';
      document.querySelectorAll('.insp-tab').forEach((t) => {
        t.classList.toggle('is-active', t.dataset.tab === inspectorTab);
      });
      return;
    }

    const seq = ++inspectorRenderSeq;
    inspectorInFlightKey = nextKey;

    $('inspector-app-name').textContent = shellState.activeApp ? `${shellState.activeApp.name} — Inspector` : 'Retune Settings';
    document.querySelectorAll('.insp-tab').forEach((t) => {
      t.classList.toggle('is-active', t.dataset.tab === inspectorTab);
    });

    if (inspectorTab !== 'resonance') {
      window.RetuneResonanceStudio?.dispose?.();
    }

    // Show lightweight status only when changing tabs or empty (never blank wipe on live refreshes)
    const tabChanged = !inspectorLastKey.startsWith(`["${inspectorTab}"`);
    if (!inspectorHasRenderedContent || tabChanged) {
      content.replaceChildren(
        makeInspectorCardMessage(
          `Loading ${inspectorTab.charAt(0).toUpperCase() + inspectorTab.slice(1)}…`,
          'Preparing local settings and status.'
        )
      );
    }

    try {
      const stage = document.createDocumentFragment();
      if (inspectorTab === 'studio') await renderStudioInspector(stage, seq);
      else if (inspectorTab === 'audio') await renderAudioInspector(stage, seq);
      else if (inspectorTab === 'resonance' && window.RetuneResonanceStudio) {
        const resHost = document.createElement('div');
        resHost.className = 'res-host';
        await window.RetuneResonanceStudio.renderResonanceStudio({
          container: resHost,
          api,
          app: shellState.activeApp,
          activeTabId: shellState.activeTab?.id,
          UI,
          onRefresh: () => renderInspector({ force: true }),
          isStale: () => seq !== inspectorRenderSeq || !inspectorOpen || inspectorTab !== 'resonance'
        });
        if (seq !== inspectorRenderSeq) return;
        content.replaceChildren(resHost);
        inspectorLastKey = nextKey;
        inspectorInFlightKey = '';
        inspectorHasRenderedContent = true;
        return;
      } else if (inspectorTab === 'resonance') {
        stage.appendChild(
          makeInspectorCardMessage(
            'Resonance Panel Unavailable',
            'Optional neural controls failed to load. Ordinary playback, DSP presets, and community Word Sync remain available.',
            [{ label: 'Retry', onClick: () => renderInspector({ force: true }) }],
            true
          )
        );
      } else if (inspectorTab === 'extensions') await renderExtensionsInspector(stage, seq);
      else if (inspectorTab === 'presence') await renderPresenceInspector(stage, seq);
      else if (inspectorTab === 'chrome') renderChromeInspector(stage);
      else if (inspectorTab === 'system') await renderSystemInspector(stage, seq);

      if (seq !== inspectorRenderSeq) return;
      if (stage.childNodes.length === 0) {
        stage.appendChild(
          makeInspectorCardMessage(
            'No Settings Loaded',
            'This Inspector section returned no content. Click Retry to reload local state.',
            [{ label: 'Retry', onClick: () => renderInspector({ force: true }) }]
          )
        );
      }
      content.replaceChildren(stage);
      inspectorLastKey = nextKey;
      inspectorInFlightKey = '';
      inspectorHasRenderedContent = true;
    } catch (err) {
      if (seq !== inspectorRenderSeq) return;
      inspectorInFlightKey = '';
      inspectorHasRenderedContent = true;
      const msg = String(err?.message || err || 'Unexpected rendering error').slice(0, 240);
      content.replaceChildren(
        makeInspectorCardMessage(
          `Unable to load ${inspectorTab} Inspector`,
          `Local error: ${msg}. Retune playback is unaffected.`,
          [
            { label: 'Retry', className: 'btn-primary', onClick: () => renderInspector({ force: true }) },
            { label: 'Open Studio', onClick: () => { inspectorTab = 'studio'; renderInspector({ force: true }); } },
            { label: 'Safe Mode', onClick: () => api.toggleSafeMode?.(true) }
          ],
          true
        )
      );
    }
  }

  function openAppModal(editApp = null) {
    modalEditAppId = editApp ? editApp.id : null;
    $('add-app-title').textContent = editApp ? `Edit ${editApp.name}` : 'Add Web Application';
    $('btn-save-add-app').textContent = editApp ? 'Save Changes' : 'Create & Launch';
    $('app-url-input').value = editApp ? editApp.url : '';
    $('app-name-input').value = editApp ? editApp.name : '';
    $('app-icon-input').value = editApp?.iconUrl || '';
    $('app-custom-css').value = editApp?.customCss || '';
    $('app-perm-media').checked = editApp?.permissions?.media ?? true;
    $('app-perm-notif').checked = editApp?.permissions?.notifications ?? false;
    $('app-perm-fs').checked = editApp?.permissions?.fullscreen ?? true;

    modalSelects.category.setValue(editApp?.category || 'web');
    modalSelects.session.setValue(editApp?.sessionId === 'default' ? 'default' : 'isolated');
    modalSelects.nav.setValue(editApp?.navigationPolicy || 'same-origin');
    modalSelects.presentation.setValue(editApp?.presentationMode || 'inherit');

    $('add-app-error').classList.add('hidden');
    $('add-app-modal').classList.remove('hidden');
    syncLayoutMetrics();
  }

  function closeAppModal() {
    modalEditAppId = null;
    $('add-app-modal').classList.add('hidden');
    syncLayoutMetrics();
  }

  function render() {
    if (!shellState) return;
    if (!launcherOpen) {
      UI.dismissAllPopovers();
    }
    renderChromeHeader();
    renderLauncher();
    renderInspector();
    syncLayoutMetrics();
  }

  function bindEvents() {
    $('btn-launcher').addEventListener('click', () => {
      launcherOpen = !launcherOpen || !shellState?.activeTab;
      if (launcherOpen && shellState?.effectivePresentationMode === 'auto-hide') {
        api.setAutoHideRevealed(true);
      }
      render();
    });

    $('btn-new-tab').addEventListener('click', () => {
      launcherOpen = true;
      render();
    });

    $('btn-nav-back').addEventListener('click', () => {
      if (launcherOpen || $('btn-nav-back').disabled) return;
      const targetId = shellState?.navigationContext?.tabId || shellState?.activeTab?.id;
      if (targetId) api.navBackTab(targetId);
    });
    $('btn-nav-forward').addEventListener('click', () => {
      if (launcherOpen || $('btn-nav-forward').disabled) return;
      const targetId = shellState?.navigationContext?.tabId || shellState?.activeTab?.id;
      if (targetId) api.navForwardTab(targetId);
    });
    $('btn-nav-reload').addEventListener('click', () => {
      if (launcherOpen || $('btn-nav-reload').disabled) return;
      const targetId = shellState?.navigationContext?.tabId || shellState?.activeTab?.id;
      if (targetId) api.reloadTab(targetId);
    });

    $('btn-workspace-cycle').addEventListener('click', () => {
      if (!shellState) return;
      workspaceDrawerOpen = !workspaceDrawerOpen;
      modeDrawerOpen = false;
      render();
    });

    $('btn-ws-drawer-close').addEventListener('click', () => {
      workspaceDrawerOpen = false;
      render();
    });

    const createWorkspaceAction = async () => {
      const inp = $('ws-new-input');
      const name = inp.value.trim();
      if (!name) return;
      inp.value = '';
      workspaceDrawerOpen = false;
      launcherOpen = false;
      await api.createWorkspace(name);
    };
    $('btn-ws-create').addEventListener('click', createWorkspaceAction);
    $('ws-new-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') createWorkspaceAction();
      if (e.key === 'Escape') {
        workspaceDrawerOpen = false;
        render();
      }
    });

    $('btn-mode-pill').addEventListener('click', () => {
      modeDrawerOpen = !modeDrawerOpen;
      workspaceDrawerOpen = false;
      render();
    });

    $('btn-mode-drawer-close').addEventListener('click', () => {
      modeDrawerOpen = false;
      render();
    });

    document.querySelectorAll('#mode-drawer .mode-option-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = btn.dataset.presMode || 'workspace';
        modeDrawerOpen = false;
        await api.setPresentationMode(next, { persist: true });
        if (next === 'immersive') {
          UI.showToast('Immersive Mode — Press Alt+R to reveal Return to Workspace');
        } else if (next === 'auto-hide') {
          UI.showToast('Auto-hide Mode — Hover top edge or press Alt+R to reveal controls');
        }
      });
    });

    const handleReturnToWorkspace = async () => {
      workspaceDrawerOpen = false;
      modeDrawerOpen = false;
      launcherOpen = false;
      await api.returnToWorkspace({ persist: true });
    };
    $('btn-return-to-workspace').addEventListener('click', handleReturnToWorkspace);
    $('btn-immersive-return-ws').addEventListener('click', handleReturnToWorkspace);
    $('btn-immersive-launcher').addEventListener('click', () => {
      launcherOpen = true;
      api.setImmersiveRecoveryRevealed(false);
      render();
    });
    $('btn-immersive-hide').addEventListener('click', () => {
      api.setImmersiveRecoveryRevealed(false);
    });

    $('btn-empty-open-launcher').addEventListener('click', () => {
      launcherOpen = true;
      render();
    });
    $('btn-empty-reopen-tab').addEventListener('click', () => {
      api.reopenClosedTab();
    });
    $('btn-empty-switch-ws').addEventListener('click', () => {
      workspaceDrawerOpen = true;
      render();
    });

    // Horizontal wheel scroll on tab strip
    $('tab-strip').addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        $('tab-strip').scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });

    // Launcher Pizzazz radial cursor sheen (compositor-cheap CSS vars)
    let sheenRaf = null;
    $('launcher-apps').addEventListener('pointermove', (e) => {
      if (document.documentElement.getAttribute('data-fx-sheen') !== 'true') return;
      const tile = e.target.closest('.app-tile');
      if (!tile || sheenRaf) return;
      sheenRaf = requestAnimationFrame(() => {
        sheenRaf = null;
        const r = tile.getBoundingClientRect();
        tile.style.setProperty('--rt-mx', `${Math.round(e.clientX - r.left)}px`);
        tile.style.setProperty('--rt-my', `${Math.round(e.clientY - r.top)}px`);
      });
    });

    $('btn-close-crx-access').addEventListener('click', () => {
      $('crx-access-modal').classList.add('hidden');
      syncLayoutMetrics();
    });
    $('btn-done-crx-access').addEventListener('click', () => {
      $('crx-access-modal').classList.add('hidden');
      syncLayoutMetrics();
    });

    $('btn-miniplayer-toggle')?.addEventListener('click', () => {
      if (typeof api.toggleMiniPlayer === 'function') {
        api.toggleMiniPlayer({ tabId: shellState?.activeTab?.id });
      }
    });

    $('btn-audio-pill').addEventListener('click', () => {
      launcherOpen = false;
      inspectorOpen = true;
      inspectorTab = 'audio';
      render();
    });

    $('btn-split-toggle').addEventListener('click', () => {
      if (!shellState) return;
      const ws = shellState.workspaces.find((w) => w.id === shellState.activeWorkspaceId) || shellState.workspaces[0];
      if (ws.splitView?.enabled) {
        api.setSplitView({ enabled: false });
      } else if (ws.tabs.length >= 2) {
        const other = ws.tabs.find((t) => t.id !== ws.activeTabId);
        api.setSplitView({ enabled: true, primaryTabId: ws.activeTabId, secondaryTabId: other.id });
      } else {
        UI.showToast('Open at least 2 application tabs to use Split View');
      }
    });

    $('btn-studio-toggle').addEventListener('click', () => {
      launcherOpen = false;
      api.toggleStudio();
      inspectorOpen = true;
      inspectorTab = 'studio';
      render();
    });

    $('btn-inspector-toggle').addEventListener('click', () => {
      inspectorOpen = !inspectorOpen;
      render();
    });

    $('btn-close-inspector').addEventListener('click', () => {
      inspectorOpen = false;
      render();
    });

    $('btn-safe-mode').addEventListener('click', () => {
      api.toggleSafeMode(!shellState?.prefs?.safeMode);
    });
    $('btn-cmd-palette')?.addEventListener('click', () => toggleCommandPalette());
    $('btn-exit-safe-mode').addEventListener('click', () => api.toggleSafeMode(false));
    $('btn-resume-tab').addEventListener('click', () => shellState?.activeTab && api.resumeTab(shellState.activeTab.id));

    // Auto-hide hover reveal/hide
    let autoHideTimer = null;
    $('autohide-hotzone').addEventListener('mouseenter', () => {
      clearTimeout(autoHideTimer);
      api.setAutoHideRevealed(true);
    });
    $('chrome-bar').addEventListener('mouseenter', () => {
      clearTimeout(autoHideTimer);
    });
    $('chrome-bar').addEventListener('mouseleave', () => {
      if (shellState?.effectivePresentationMode === 'auto-hide' && !launcherOpen && !inspectorOpen) {
        clearTimeout(autoHideTimer);
        autoHideTimer = setTimeout(() => api.setAutoHideRevealed(false), 600);
      }
    });

    // Launcher controls
    $('launcher-search').addEventListener('input', (e) => {
      currentSearch = e.target.value;
      renderLauncher();
    });
    document.querySelectorAll('#launcher-section-tabs .filter-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        launcherSection = btn.dataset.lsection || 'apps';
        renderLauncher();
      });
    });

    document.querySelectorAll('#launcher-filters .filter-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        currentFilter = pill.dataset.filter || 'all';
        document.querySelectorAll('#launcher-filters .filter-pill').forEach((p) =>
          p.classList.toggle('is-active', p === pill)
        );
        renderLauncher();
      });
    });

    document.querySelectorAll('#launcher-theme-dots .theme-dot').forEach((dot) => {
      dot.addEventListener('click', () => api.updateShellPrefs({ shellTheme: dot.dataset.theme }));
    });

    $('btn-launcher-settings').addEventListener('click', () => {
      inspectorOpen = true;
      inspectorTab = 'chrome';
      render();
    });

    $('btn-add-app').addEventListener('click', () => openAppModal(null));
    $('btn-close-add-app').addEventListener('click', closeAppModal);
    $('btn-cancel-add-app').addEventListener('click', closeAppModal);

    $('btn-discover-meta').addEventListener('click', async () => {
      const urlVal = $('app-url-input').value.trim();
      const errEl = $('add-app-error');
      errEl.classList.add('hidden');
      const meta = await api.discoverSiteMeta(urlVal);
      if (!meta.ok) {
        errEl.textContent = meta.error || 'Unable to discover metadata.';
        errEl.classList.remove('hidden');
        return;
      }
      if (meta.title && !$('app-name-input').value.trim()) $('app-name-input').value = meta.title;
      if (meta.iconUrl && !$('app-icon-input').value.trim()) $('app-icon-input').value = meta.iconUrl;
    });

    $('btn-save-add-app').addEventListener('click', async () => {
      const errEl = $('add-app-error');
      errEl.classList.add('hidden');
      const payload = {
        url: $('app-url-input').value.trim(),
        name: $('app-name-input').value.trim(),
        iconUrl: $('app-icon-input').value.trim(),
        category: modalSelects.category.getValue(),
        navigationPolicy: modalSelects.nav.getValue(),
        presentationMode: modalSelects.presentation.getValue(),
        customCss: $('app-custom-css').value,
        permissions: {
          media: $('app-perm-media').checked,
          notifications: $('app-perm-notif').checked,
          fullscreen: $('app-perm-fs').checked
        }
      };
      const sessMode = modalSelects.session.getValue();
      if (sessMode === 'default') payload.sessionId = 'default';

      try {
        if (modalEditAppId) {
          await api.updateApp(modalEditAppId, payload);
          closeAppModal();
          UI.showToast('Application settings updated');
        } else {
          const created = await api.createApp(payload);
          closeAppModal();
          launcherOpen = false;
          await api.openTab(created.id, { reuseExisting: false });
        }
      } catch (err) {
        errEl.textContent = err?.message || 'Unable to save application.';
        errEl.classList.remove('hidden');
      }
    });

    document.querySelectorAll('.insp-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        inspectorTab = btn.dataset.tab || 'studio';
        renderInspector({ force: true });
      });
    });

    api.onStateChanged((next) => {
      shellState = next;
      launcherOpen = Boolean(next.overlayOpen);
      render();
    });

    api.onShellAction(({ action, payload }) => {
      if (action === 'toggle-launcher') {
        launcherOpen = !launcherOpen || !shellState?.activeTab;
        render();
      } else if (action === 'open-inspector-studio') {
        launcherOpen = false;
        inspectorOpen = true;
        inspectorTab = 'studio';
        render();
      } else if (action === 'open-resonance-studio') {
        launcherOpen = false;
        inspectorOpen = true;
        inspectorTab = 'resonance';
        render();
      } else if (action === 'open-lyrics-studio') {
        const modal = document.getElementById('lyrics-timeline-studio-modal');
        if (window.RetuneLyricsTimelineStudio && modal) {
          const rec = payload?.recording || {};
          const lines = Array.isArray(payload?.lines) ? payload.lines : [];
          const initialMap = lines.length > 0 || rec.title ? {
            schema: 'retune.audiomap.v2',
            schemaVersion: 2,
            id: `draft-${Date.now().toString(36)}`,
            version: '1.0.0',
            title: payload?.title || rec.title || 'Lyrics Draft',
            license: 'CC-BY-4.0',
            recording: {
              provider: rec.provider || 'youtube-music',
              providerId: rec.trackId || rec.providerId || 'current-track',
              title: rec.title || 'Current Track',
              artist: rec.artist || 'Artist',
              durationMs: Math.round((Number(rec.durationSec) || 0) * 1000) || Number(rec.durationMs) || 180000,
              versionKind: 'album',
              offsetMs: 0
            },
            participants: [{ id: 'lead', displayName: 'Lead Vocal', color: '#d8b66a' }],
            annotations: [],
            lyricTiming: {
              version: 2,
              lanes: [{
                id: 'lane-lead',
                participantId: 'lead',
                laneKind: 'lead',
                label: 'Lead Vocal',
                lines: lines.map((l, i) => ({
                  id: l.id || `line-${i + 1}`,
                  startMs: l.startMs != null ? Number(l.startMs) : Math.round((Number(l.time) || 0) * 1000),
                  endMs: l.endMs != null ? Number(l.endMs) : Math.round(((Number(l.time) || 0) + 3.5) * 1000),
                  text: String(l.text || ''),
                  confidence: Number.isFinite(Number(l.confidence)) ? Number(l.confidence) : 0,
                  timingState: l.timingState || (l.verifiedByHuman ? 'manual' : 'line-fallback'),
                  verifiedByHuman: Boolean(l.verifiedByHuman),
                  fallbackToLine: Boolean(l.fallbackToLine) || !Array.isArray(l.words) || l.words.length === 0,
                  words: Array.isArray(l.words) ? l.words.map((w) => ({
                    text: String(w.text || ''),
                    startMs: w.startMs != null ? Number(w.startMs) : Math.round((Number(w.time) || 0) * 1000),
                    endMs: w.endMs != null ? Number(w.endMs) : Math.round((Number(w.endTime || w.time || 0) + 0.25) * 1000),
                    confidence: Number.isFinite(Number(w.confidence)) ? Number(w.confidence) : 0,
                    syllables: Array.isArray(w.syllables) ? w.syllables : []
                  })) : []
                }))
              }]
            }
          } : null;
          window.RetuneLyricsTimelineStudio.open({
            modalEl: modal,
            api,
            initialMap,
            initialTab: payload?.initialTab || 'timeline',
            recordingKey: payload?.recordingKey || '',
            lyricRevisionHash: payload?.lyricRevisionHash || '',
            presentationOffsetMs: Number(payload?.presentationOffsetMs) || 0,
            UI
          });
        }
      } else if (action === 'open-playlists') {
        launcherOpen = true;
        launcherSection = 'playlists';
        render();
      } else if (action === 'open-chrome-recovery') {
        inspectorOpen = true;
        inspectorTab = 'chrome';
        render();
      } else if (action === 'toggle-command-palette') {
        toggleCommandPalette();
      }
    });

    const cmdModal = $('command-palette-modal');
    const cmdInput = $('cmd-palette-input');
    if (cmdModal && cmdInput) {
      cmdModal.addEventListener('click', (e) => {
        if (e.target === cmdModal) closeCommandPalette();
      });
      cmdInput.addEventListener('input', () => renderCommandPalette());
      cmdInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeCommandPalette();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (cmdPaletteItems.length > 0) {
            cmdPaletteIndex = (cmdPaletteIndex + 1) % cmdPaletteItems.length;
            updateCommandPaletteSelection();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (cmdPaletteItems.length > 0) {
            cmdPaletteIndex = (cmdPaletteIndex - 1 + cmdPaletteItems.length) % cmdPaletteItems.length;
            updateCommandPaletteSelection();
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const chosen = cmdPaletteItems[cmdPaletteIndex];
          if (chosen) executeCommandPaletteItem(chosen);
        }
      });
    }
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggleCommandPalette();
      }
    });

    if (typeof api.onDragPreview === 'function') {
      api.onDragPreview((preview) => {
        const strip = $('tab-strip');
        if (!strip) return;
        strip.classList.toggle('is-drop-target', Boolean(preview?.active));
        const items = Array.from(strip.querySelectorAll('.tab-item'));
        items.forEach((n) => n.classList.remove('drop-before', 'drop-after'));
        if (preview?.active && items.length > 0) {
          const idx = Math.max(0, Math.min(items.length, Number(preview.insertIndex) || 0));
          if (idx < items.length) items[idx].classList.add('drop-before');
          else items[items.length - 1].classList.add('drop-after');
        }
      });
    }

    document.addEventListener('visibilitychange', () => {
      document.documentElement.classList.toggle('is-window-hidden', document.hidden);
    });
  }

  function buildCommandPaletteCommands() {
    const cmds = [];
    const activeApp = shellState?.activeApp;
    const apps = Array.isArray(shellState?.apps) ? shellState.apps : [];
    const expList = Array.isArray(shellState?.experienceState?.experiences) ? shellState.experienceState.experiences : [];

    cmds.push(
      { id: 'ui:launcher', title: 'Toggle Retune Launcher', desc: 'Browse all apps, Retune Playlists & Identity', cat: 'Navigation', run: () => { launcherOpen = !launcherOpen; render(); } },
      { id: 'ui:studio', title: 'Open Retune Studio Inspector', desc: 'Customize Experiences, Layout, Materials & Visualizers', cat: 'Studio', run: () => { launcherOpen = false; inspectorOpen = true; inspectorTab = 'studio'; render(); } },
      { id: 'ui:audio', title: 'Open Retune Audio Inspector', desc: 'EQ, Nightcore/Daycore Speed, Spatial 2.0 & Fidelity', cat: 'Audio', run: () => { launcherOpen = false; inspectorOpen = true; inspectorTab = 'audio'; render(); } },
      { id: 'ui:mini', title: 'Toggle Retune Mini Player', desc: 'Open or close the floating modular Mini Player', cat: 'Media', run: () => api.toggleMiniPlayer?.({}) },
      { id: 'ui:mini-smart', title: `Toggle Smart Mini Player (${shellState?.miniPlayerSmartMode ? 'On' : 'Off'})`, desc: 'Opt-in track-aware Mini Player composition', cat: 'Media', run: () => api.setMiniSmartMode?.(!shellState?.miniPlayerSmartMode) },
      { id: 'ui:standalone', title: 'Enter Standalone Mode', desc: 'Focus the active app in a clean frameless titlebar', cat: 'Mode', run: () => api.setPresentationMode?.('standalone') },
      { id: 'ui:workspace', title: 'Return to Workspace Mode', desc: 'Restore full tab strip and workspace chrome', cat: 'Mode', run: () => api.returnToWorkspace?.() },
      { id: 'ui:trim', title: 'Trim Idle Background Memory', desc: 'Discard inactive background tab views to save RAM', cat: 'System', run: () => api.trimIdleMemory?.({ aggressive: false }) },
      { id: 'ui:safe', title: `${shellState?.prefs?.safeMode ? 'Exit' : 'Enter'} Safe Mode`, desc: 'Temporarily bypass custom presentation layers', cat: 'Recovery', run: () => api.toggleSafeMode?.(!shellState?.prefs?.safeMode) }
    );

    if (activeApp) {
      for (const exp of expList) {
        cmds.push({
          id: `exp:${exp.id}`,
          title: `Experience: ${exp.name}`,
          desc: exp.tagline || `Apply to ${activeApp.name} without touching volume`,
          cat: 'Experience',
          run: () => api.applyExperience?.(activeApp.id, exp.id, { includeAudio: false })
        });
      }
      for (const [sceneId, sceneLbl] of [
        ['pure-oled', 'Pure OLED'],
        ['euphoria-prismatic', 'Euphoria Prismatic'],
        ['spectral-bloom', 'Spectral Bloom'],
        ['aurora-glass', 'Aurora Glass'],
        ['liquid-spectrum', 'Liquid Spectrum']
      ]) {
        cmds.push({
          id: `scene:${sceneId}`,
          title: `Environment: ${sceneLbl}`,
          desc: `Apply dynamic OLED scene to ${activeApp.name}`,
          cat: 'Scene',
          run: () => api.applyEnvironmentPreset?.(activeApp.id, sceneId)
        });
      }
      for (const [layId, layLbl] of [
        ['retune-canvas', 'Retune Canvas'],
        ['original', 'Original Official Interface']
      ]) {
        cmds.push({
          id: `layout:${layId}`,
          title: `Layout: ${layLbl}`,
          desc: `Switch ${activeApp.name} layout preset`,
          cat: 'Layout',
          run: () => api.applyLayoutPreset?.(activeApp.id, layId)
        });
      }
    }

    for (const a of apps.slice(0, 12)) {
      cmds.push({
        id: `app:${a.id}`,
        title: `Open App: ${a.name}`,
        desc: a.origin || a.url || 'Launch application tab',
        cat: 'Apps',
        run: () => { launcherOpen = false; return api.openTab?.(a.id, { reuseExisting: true }); }
      });
    }
    return cmds;
  }

  function updateCommandPaletteSelection() {
    const list = $('cmd-palette-list');
    if (!list) return;
    list.querySelectorAll('.cmd-palette-item').forEach((el, i) => {
      el.classList.toggle('is-selected', i === cmdPaletteIndex);
      if (i === cmdPaletteIndex) el.scrollIntoView({ block: 'nearest' });
    });
  }

  function executeCommandPaletteItem(item) {
    closeCommandPalette();
    try { item?.run?.(); } catch {}
  }

  function renderCommandPalette() {
    const input = $('cmd-palette-input');
    const list = $('cmd-palette-list');
    if (!input || !list) return;
    const q = input.value.trim().toLowerCase();
    const all = buildCommandPaletteCommands();
    cmdPaletteItems = q
      ? all.filter((c) => c.title.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q) || c.cat.toLowerCase().includes(q))
      : all;
    cmdPaletteIndex = Math.max(0, Math.min(cmdPaletteIndex, Math.max(0, cmdPaletteItems.length - 1)));
    list.textContent = '';
    if (cmdPaletteItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cmd-palette-empty';
      empty.textContent = 'No matching commands or experiences.';
      list.appendChild(empty);
      return;
    }
    cmdPaletteItems.slice(0, 40).forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cmd-palette-item${idx === cmdPaletteIndex ? ' is-selected' : ''}`;
      btn.setAttribute('role', 'option');
      const main = document.createElement('div');
      main.className = 'cmd-palette-item-main';
      const ttl = document.createElement('span');
      ttl.className = 'cmd-palette-item-title';
      ttl.textContent = item.title;
      const dsc = document.createElement('span');
      dsc.className = 'cmd-palette-item-desc';
      dsc.textContent = item.desc;
      main.append(ttl, dsc);
      const cat = document.createElement('span');
      cat.className = 'cmd-palette-item-cat';
      cat.textContent = item.cat;
      btn.append(main, cat);
      btn.addEventListener('click', () => executeCommandPaletteItem(item));
      list.appendChild(btn);
    });
  }

  function openCommandPalette() {
    const modal = $('command-palette-modal');
    const input = $('cmd-palette-input');
    if (!modal || !input) return;
    cmdPalettePrevFocus = document.activeElement;
    cmdPaletteOpen = true;
    cmdPaletteIndex = 0;
    input.value = '';
    modal.classList.remove('hidden');
    syncLayoutMetrics();
    renderCommandPalette();
    input.focus();
  }

  function closeCommandPalette() {
    const modal = $('command-palette-modal');
    if (!modal || !cmdPaletteOpen) return;
    cmdPaletteOpen = false;
    modal.classList.add('hidden');
    syncLayoutMetrics();
    if (cmdPalettePrevFocus && typeof cmdPalettePrevFocus.focus === 'function') {
      try { cmdPalettePrevFocus.focus(); } catch {}
    }
    cmdPalettePrevFocus = null;
  }

  function toggleCommandPalette() {
    if (cmdPaletteOpen) closeCommandPalette();
    else openCommandPalette();
  }

  function openFirstRunModal() {
    $('first-run-modal')?.classList.remove('hidden');
  }

  async function closeFirstRunModal(markComplete = true) {
    firstRunDismissed = true;
    $('first-run-modal')?.classList.add('hidden');
    if (markComplete) {
      await api.updateShellPrefs?.({ firstRunCompleted: true });
    }
  }

  function syncFirstRunVisibility() {
    const modal = $('first-run-modal');
    if (!modal) return;
    if (shellState?.firstRunEligible && !firstRunDismissed) {
      modal.classList.remove('hidden');
    }
  }

  function bindFirstRunEvents() {
    const modal = $('first-run-modal');
    if (!modal) return;
    modal.querySelectorAll('[data-fr-theme]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        modal.querySelectorAll('[data-fr-theme]').forEach((b) => b.classList.toggle('is-active', b === btn));
        await api.updateShellPrefs?.({ shellTheme: btn.dataset.frTheme });
      });
    });
    modal.querySelectorAll('[data-fr-tabstyle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        modal.querySelectorAll('[data-fr-tabstyle]').forEach((b) => b.classList.toggle('is-active', b === btn));
        await api.updateShellPrefs?.({ chrome: { tabStyle: btn.dataset.frTabstyle } });
      });
    });
    modal.querySelectorAll('[data-fr-startup]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        modal.querySelectorAll('[data-fr-startup]').forEach((b) => b.classList.toggle('is-active', b === btn));
        await api.updateShellPrefs?.({ startup: { mode: btn.dataset.frStartup, targetAppId: 'youtube-music' } });
      });
    });
    $('btn-skip-first-run')?.addEventListener('click', () => closeFirstRunModal(true));
    $('btn-skip-first-run-x')?.addEventListener('click', () => closeFirstRunModal(true));
    $('btn-finish-first-run')?.addEventListener('click', () => closeFirstRunModal(true));
  }

  async function init() {
    initStaticSelectors();
    bindEvents();
    bindFirstRunEvents();
    syncWindowControlsGeometry();
    if (navigator?.windowControlsOverlay?.addEventListener) {
      navigator.windowControlsOverlay.addEventListener('geometrychange', () => scheduleWindowControlsSync());
    }
    window.addEventListener('resize', () => scheduleWindowControlsSync());
    if (typeof api.onWindowGeometrySync === 'function') {
      api.onWindowGeometrySync((geo) => scheduleWindowControlsSync(geo));
    }
    shellState = await api.getShellState();
    if (shellState) {
      lastWindowGeoHint.isSystemRtl = Boolean(shellState.isSystemRtl);
      lastWindowGeoHint.systemLocale = shellState.systemLocale || 'en-US';
    }
    launcherOpen = Boolean(shellState?.overlayOpen);
    render();
    syncWindowControlsGeometry();
    syncFirstRunVisibility();
  }

  init();
})();
