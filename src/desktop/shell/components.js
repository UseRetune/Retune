(() => {
  'use strict';

  let activePopoverCleanup = null;
  let activeMenuCleanup = null;
  let seq = 0;

  function dismissActivePopover() {
    if (typeof activePopoverCleanup === 'function') {
      activePopoverCleanup();
      activePopoverCleanup = null;
    }
  }

  function dismissActiveMenu() {
    if (typeof activeMenuCleanup === 'function') {
      activeMenuCleanup();
      activeMenuCleanup = null;
    }
  }

  function createRetuneSelect({
    id = '',
    options = [],
    value = '',
    placeholder = 'Select…',
    ariaLabel = 'Select option',
    minWidth = null,
    onChange = null
  }) {
    seq += 1;
    const listboxId = `rt-lb-${seq}`;
    const root = document.createElement('div');
    root.className = 'retune-select';
    if (id) root.id = id;
    if (minWidth) root.style.minWidth = minWidth;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'retune-select-trigger';
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', listboxId);
    trigger.setAttribute('aria-label', ariaLabel);

    const labelEl = document.createElement('span');
    labelEl.className = 'retune-select-label';

    const caret = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    caret.setAttribute('viewBox', '0 0 16 16');
    caret.setAttribute('class', 'retune-select-caret');
    caret.innerHTML = '<path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>';

    trigger.append(labelEl, caret);
    root.appendChild(trigger);

    let currentValue = value;
    let currentOptions = Array.isArray(options) ? options : [];
    let activeIdx = -1;
    let popoverEl = null;

    function syncLabel() {
      const match = currentOptions.find((o) => String(o.value) === String(currentValue));
      labelEl.textContent = match ? match.label : placeholder;
      root.dataset.value = String(currentValue ?? '');
    }

    function closePopover(restoreFocus = false) {
      if (!popoverEl) return;
      popoverEl.remove();
      popoverEl = null;
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-activedescendant');
      window.removeEventListener('pointerdown', onOutsidePointer, true);
      window.removeEventListener('resize', onViewportChange);
      if (restoreFocus) trigger.focus();
      if (activePopoverCleanup === closeRef) activePopoverCleanup = null;
    }

    const closeRef = () => closePopover(false);

    function onOutsidePointer(ev) {
      if (root.contains(ev.target)) return;
      if (popoverEl && popoverEl.contains(ev.target)) return;
      closePopover(false);
    }

    function onViewportChange() {
      closePopover(false);
    }

    function highlightIdx(idx) {
      if (!popoverEl || currentOptions.length === 0) return;
      const clamped = ((idx % currentOptions.length) + currentOptions.length) % currentOptions.length;
      activeIdx = clamped;
      const buttons = popoverEl.querySelectorAll('.retune-select-option');
      buttons.forEach((b, i) => {
        b.classList.toggle('is-active', i === clamped);
        if (i === clamped) {
          trigger.setAttribute('aria-activedescendant', b.id);
          b.scrollIntoView({ block: 'nearest' });
        }
      });
    }

    function selectIndex(idx) {
      const opt = currentOptions[idx];
      if (!opt) return;
      currentValue = opt.value;
      syncLabel();
      closePopover(true);
      if (typeof onChange === 'function') onChange(opt.value, opt);
    }

    function openPopover() {
      dismissActivePopover();
      dismissActiveMenu();
      if (currentOptions.length === 0) return;

      popoverEl = document.createElement('div');
      popoverEl.id = listboxId;
      popoverEl.className = 'retune-select-popover';
      popoverEl.setAttribute('role', 'listbox');
      popoverEl.setAttribute('aria-label', ariaLabel);

      currentOptions.forEach((opt, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = `${listboxId}-opt-${i}`;
        btn.className = 'retune-select-option';
        btn.setAttribute('role', 'option');
        const selected = String(opt.value) === String(currentValue);
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');

        const mainSpan = document.createElement('span');
        mainSpan.textContent = opt.label;
        btn.appendChild(mainSpan);

        if (opt.meta) {
          const metaSpan = document.createElement('span');
          metaSpan.className = 'retune-select-option-meta';
          metaSpan.textContent = opt.meta;
          btn.appendChild(metaSpan);
        }

        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          selectIndex(i);
        });
        popoverEl.appendChild(btn);
      });

      document.body.appendChild(popoverEl);

      // Position with viewport-aware upward / downward auto-flip
      const rect = trigger.getBoundingClientRect();
      const popWidth = Math.max(rect.width, popoverEl.offsetWidth || 180);
      const popHeight = Math.min(280, popoverEl.scrollHeight || 180);
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      const spaceAbove = rect.top - 8;
      const openUpward = spaceBelow < popHeight && spaceAbove > spaceBelow;

      let left = rect.left;
      if (left + popWidth > window.innerWidth - 10) {
        left = Math.max(10, window.innerWidth - popWidth - 10);
      }
      const top = openUpward
        ? Math.max(8, rect.top - popHeight - 6)
        : Math.min(window.innerHeight - popHeight - 8, rect.bottom + 6);

      popoverEl.style.left = `${Math.round(left)}px`;
      popoverEl.style.top = `${Math.round(top)}px`;
      popoverEl.style.minWidth = `${Math.round(rect.width)}px`;
      popoverEl.dataset.placement = openUpward ? 'top' : 'bottom';

      trigger.setAttribute('aria-expanded', 'true');
      const selIdx = currentOptions.findIndex((o) => String(o.value) === String(currentValue));
      highlightIdx(selIdx >= 0 ? selIdx : 0);

      activePopoverCleanup = closeRef;
      window.addEventListener('pointerdown', onOutsidePointer, true);
      window.addEventListener('resize', onViewportChange);
    }

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      if (popoverEl) closePopover(false);
      else openPopover();
    });

    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!popoverEl) openPopover();
        else highlightIdx(activeIdx + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!popoverEl) openPopover();
        else highlightIdx(activeIdx - 1);
      } else if (e.key === 'Home' && popoverEl) {
        e.preventDefault();
        highlightIdx(0);
      } else if (e.key === 'End' && popoverEl) {
        e.preventDefault();
        highlightIdx(currentOptions.length - 1);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!popoverEl) openPopover();
        else if (activeIdx >= 0) selectIndex(activeIdx);
      } else if (e.key === 'Escape' && popoverEl) {
        e.preventDefault();
        closePopover(true);
      } else if (e.key === 'Tab' && popoverEl) {
        closePopover(false);
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const ch = e.key.toLowerCase();
        const found = currentOptions.findIndex((o, idx) =>
          idx > activeIdx && String(o.label).toLowerCase().startsWith(ch)
        );
        const wrapFound = found >= 0
          ? found
          : currentOptions.findIndex((o) => String(o.label).toLowerCase().startsWith(ch));
        if (wrapFound >= 0) {
          if (!popoverEl) openPopover();
          highlightIdx(wrapFound);
        }
      }
    });

    syncLabel();

    return {
      el: root,
      getValue: () => currentValue,
      setValue(nextVal) {
        currentValue = nextVal;
        syncLabel();
      },
      setOptions(nextOpts, nextVal) {
        currentOptions = Array.isArray(nextOpts) ? nextOpts : [];
        if (nextVal !== undefined) currentValue = nextVal;
        syncLabel();
      }
    };
  }

  function openRetuneContextMenu({ x = 0, y = 0, items = [] }) {
    dismissActivePopover();
    dismissActiveMenu();

    const menu = document.createElement('div');
    menu.className = 'retune-context-menu';
    menu.setAttribute('role', 'menu');

    const close = () => {
      menu.remove();
      window.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('keydown', onKey, true);
      if (activeMenuCleanup === close) activeMenuCleanup = null;
    };

    const onOutside = (ev) => {
      if (!menu.contains(ev.target)) close();
    };

    const menuButtons = [];
    const onKey = (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        close();
      } else if (ev.key === 'ArrowDown' && menuButtons.length > 0) {
        ev.preventDefault();
        const cur = menuButtons.indexOf(document.activeElement);
        menuButtons[(cur + 1) % menuButtons.length].focus();
      } else if (ev.key === 'ArrowUp' && menuButtons.length > 0) {
        ev.preventDefault();
        const cur = menuButtons.indexOf(document.activeElement);
        menuButtons[(cur - 1 + menuButtons.length) % menuButtons.length].focus();
      }
    };

    for (const item of items) {
      if (!item) continue;
      if (item.separator) {
        const sep = document.createElement('div');
        sep.className = 'retune-menu-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `retune-menu-item${item.danger ? ' is-danger' : ''}`;
      btn.setAttribute('role', 'menuitem');
      if (item.disabled) btn.disabled = true;

      const label = document.createElement('span');
      label.textContent = item.label || '';
      btn.appendChild(label);

      if (item.hint) {
        const hint = document.createElement('span');
        hint.className = 'retune-menu-hint';
        hint.textContent = item.hint;
        btn.appendChild(hint);
      }

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        close();
        if (typeof item.onClick === 'function') item.onClick();
      });

      menu.appendChild(btn);
      if (!item.disabled) menuButtons.push(btn);
    }

    document.body.appendChild(menu);
    const mw = menu.offsetWidth || 220;
    const mh = menu.offsetHeight || 200;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 10, x));
    const top = Math.max(8, Math.min(window.innerHeight - mh - 10, y));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;

    if (menuButtons[0]) menuButtons[0].focus();
    activeMenuCleanup = close;
    window.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('keydown', onKey, true);
    return close;
  }

  function createRetuneSwitch({ checked = false, label = '', description = '', onChange = null }) {
    const row = document.createElement('label');
    row.className = 'retune-switch-row';

    const txt = document.createElement('div');
    txt.className = 'retune-switch-text';
    const titleEl = document.createElement('span');
    titleEl.className = 'retune-switch-title';
    titleEl.textContent = label;
    txt.appendChild(titleEl);
    if (description) {
      const sub = document.createElement('span');
      sub.className = 'retune-switch-sub';
      sub.textContent = description;
      txt.appendChild(sub);
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'retune-switch-btn';
    btn.setAttribute('role', 'switch');
    let state = Boolean(checked);
    btn.setAttribute('aria-checked', state ? 'true' : 'false');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      state = !state;
      btn.setAttribute('aria-checked', state ? 'true' : 'false');
      if (typeof onChange === 'function') onChange(state);
    });

    row.append(txt, btn);
    return {
      el: row,
      setChecked(flag) {
        state = Boolean(flag);
        btn.setAttribute('aria-checked', state ? 'true' : 'false');
      }
    };
  }

  function showToast(message, variant = 'info', action = null) {
    let stack = document.getElementById('retune-toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'retune-toast-stack';
      stack.className = 'retune-toast-stack';
      document.body.appendChild(stack);
    }
    const toast = document.createElement('div');
    toast.className = `retune-toast${variant === 'warn' ? ' is-warn' : ''}`;
    const msgSpan = document.createElement('span');
    msgSpan.className = 'retune-toast-msg';
    msgSpan.textContent = String(message || '');
    toast.appendChild(msgSpan);

    let ttlMs = 2800;
    if (action && typeof action === 'object' && typeof action.label === 'string' && typeof action.onClick === 'function') {
      ttlMs = Math.max(2800, Number(action.durationMs) || 5200);
      const actBtn = document.createElement('button');
      actBtn.type = 'button';
      actBtn.className = 'retune-toast-action';
      actBtn.textContent = action.label;
      actBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          action.onClick();
        } finally {
          toast.remove();
        }
      });
      toast.appendChild(actBtn);
    }

    stack.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, ttlMs);
  }

  window.RetuneUI = {
    createRetuneSelect,
    openRetuneContextMenu,
    createRetuneSwitch,
    showToast,
    dismissAllPopovers: () => {
      dismissActivePopover();
      dismissActiveMenu();
    }
  };
})();
