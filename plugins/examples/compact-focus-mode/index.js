(function (retune) {
  let focused = false;
  const styleCleanup = retune.addStyle(`
    html[data-retune-focus="true"] aside,
    html[data-retune-focus="true"] #side-panel {
      opacity: 0.25 !important;
      transition: opacity 160ms ease !important;
    }
    html[data-retune-focus="true"] aside:hover,
    html[data-retune-focus="true"] #side-panel:hover {
      opacity: 1 !important;
    }
  `);

  const toggle = () => {
    focused = !focused;
    document.documentElement.setAttribute('data-retune-focus', focused ? 'true' : 'false');
    retune.toast(focused ? 'Focus Mode enabled' : 'Focus Mode disabled');
  };

  const shortcutCleanup = retune.registerShortcut('Alt+Shift+F', toggle);

  return function dispose() {
    document.documentElement.removeAttribute('data-retune-focus');
    styleCleanup();
    shortcutCleanup();
  };
})
