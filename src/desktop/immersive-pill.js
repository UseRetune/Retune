'use strict';

(() => {
  const api = window.retuneImmersivePill;
  if (!api) return;
  const pill = document.getElementById('edge-pill');
  const btnReturn = document.getElementById('btn-edge-return');
  const btnLauncher = document.getElementById('btn-edge-launcher');

  btnReturn?.addEventListener('click', () => api.returnToWorkspace());
  btnLauncher?.addEventListener('click', () => api.openLauncher());

  pill?.addEventListener('mouseenter', () => api.notifyHover(true));
  pill?.addEventListener('mouseleave', () => api.notifyHover(false));
  window.addEventListener('focusin', () => api.notifyFocus(true));
  window.addEventListener('focusout', () => api.notifyFocus(false));

  api.onState((st) => {
    if (!st) return;
    if (st.theme) document.documentElement.setAttribute('data-shell-theme', st.theme);
    if (st.visualQuality) document.documentElement.setAttribute('data-visual-quality', st.visualQuality);
    if (pill) {
      pill.classList.toggle('is-visible', Boolean(st.visible));
    }
  });
})();
