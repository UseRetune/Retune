'use strict';

(() => {
  const api = window.retuneDetached;
  if (!api) return;

  const strip = document.getElementById('sec-tab-strip');
  const btn = document.getElementById('btn-detached-return');
  let curState = { windowId: null, tabs: [], activeTabId: null };
  let suppressClickTabId = null;

  function renderTabs() {
    if (!strip) return;
    strip.innerHTML = '';
    const tabs = curState.tabs || [];
    tabs.forEach((tab, idx) => {
      const el = document.createElement('div');
      el.className = `sec-tab${tab.id === curState.activeTabId ? ' is-active' : ''}`;
      el.dataset.tabId = tab.id;
      el.dataset.tabIndex = String(idx);
      el.setAttribute('role', 'tab');

      const title = document.createElement('span');
      title.className = 'sec-tab-title';
      title.textContent = tab.title || tab.appId;
      el.appendChild(title);

      if (tab.playingAudio && !tab.muted) {
        const eq = document.createElement('span');
        eq.className = 'sec-eq';
        eq.innerHTML = '<span></span><span></span><span></span>';
        el.appendChild(eq);
      }

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'sec-tab-close';
      close.innerHTML = '&times;';
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        api.closeTab(tab.id);
      });
      el.appendChild(close);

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

      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('.sec-tab-close')) return;
        const startX = e.clientX;
        const startY = e.clientY;
        let dragging = false;
        let escalated = false;
        let dropIndex = idx;

        const onMove = async (ev) => {
          const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (!dragging && dist < 6) return;
          dragging = true;
          const stripRect = strip.getBoundingClientRect();
          const outY = ev.clientY < stripRect.top - 32 || ev.clientY > stripRect.bottom + 38;
          if (!escalated && outY && curState.windowId) {
            escalated = true;
            await api.startCrossWindowDrag({
              tabId: tab.id,
              sourceWindowId: curState.windowId,
              cursorScreenX: ev.screenX,
              cursorScreenY: ev.screenY,
              offsetX: Math.round(e.clientX - el.getBoundingClientRect().left + 12),
              offsetY: Math.round(e.clientY)
            });
            return;
          }
          if (escalated) {
            api.updateCrossWindowDrag({ x: ev.screenX, y: ev.screenY });
            return;
          }
          const sibs = Array.from(strip.querySelectorAll('.sec-tab'));
          sibs.forEach((s) => s.classList.remove('drop-before', 'drop-after'));
          for (let s = 0; s < sibs.length; s++) {
            const r = sibs[s].getBoundingClientRect();
            if (ev.clientX >= r.left - 8 && ev.clientX <= r.right + 8) {
              const after = ev.clientX > r.left + r.width / 2;
              if (sibs[s] !== el) sibs[s].classList.add(after ? 'drop-after' : 'drop-before');
              dropIndex = after ? (s > idx ? s : s + 1) : (s < idx ? s : Math.max(0, s - 1));
              break;
            }
          }
        };

        const onKey = (kev) => {
          if (kev.key === 'Escape' && escalated) {
            cleanup();
            api.cancelCrossWindowDrag();
          }
        };

        const cleanup = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          window.removeEventListener('keydown', onKey);
          strip.querySelectorAll('.sec-tab').forEach((s) => s.classList.remove('drop-before', 'drop-after'));
        };

        const onUp = () => {
          cleanup();
          if (dragging) {
            suppressClickTabId = tab.id;
            if (escalated) {
              api.completeCrossWindowDrag();
            } else if (dropIndex !== idx) {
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
        if (suppressClickTabId === tab.id) {
          suppressClickTabId = null;
          return;
        }
        api.switchTab(tab.id);
      });

      strip.appendChild(el);
    });
  }

  btn?.addEventListener('click', () => {
    api.returnToWorkspace();
  });

  api.onMeta((meta) => {
    if (meta?.title) document.title = `${meta.title} — Retune`;
    if (meta?.windowId) curState.windowId = meta.windowId;
  });

  api.onState((st) => {
    if (!st) return;
    if (st.theme) document.documentElement.setAttribute('data-shell-theme', st.theme);
    if (st.visualQuality) document.documentElement.setAttribute('data-visual-quality', st.visualQuality);
    curState = st;
    document.title = st.tabs?.[0] ? `${st.tabs.find((t) => t.id === st.activeTabId)?.title || st.tabs[0].title} — Retune` : 'Retune Window';
    renderTabs();
  });

  api.onDragPreview((preview) => {
    if (!strip) return;
    strip.classList.toggle('is-drop-target', Boolean(preview?.active));
    const tabs = Array.from(strip.querySelectorAll('.sec-tab'));
    tabs.forEach((n) => n.classList.remove('drop-before', 'drop-after'));
    if (preview?.active && tabs.length > 0) {
      const idx = Math.max(0, Math.min(tabs.length, Number(preview.insertIndex) || 0));
      if (idx < tabs.length) tabs[idx].classList.add('drop-before');
      else tabs[tabs.length - 1].classList.add('drop-after');
    }
  });
})();
