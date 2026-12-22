(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.RetuneTitlebarGeometry = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RTL_LANG_RE = /^(?:he|iw|ar|fa|ur|yi|ps|sd|ug|dv|ku-arab)(?:[-_]|$)/i;

  function isRtlLocale(localeStr) {
    if (!localeStr || typeof localeStr !== 'string') return false;
    return RTL_LANG_RE.test(localeStr.trim());
  }

  function computeTitlebarInsets(input = {}) {
    const {
      rect = null,
      viewportWidth = 0,
      overlayVisible = false,
      isFullscreen = false,
      isRtlFallback = false,
      basePad = 10,
      fallbackOverlayWidth = 144,
      gap = 6
    } = input || {};

    if (isFullscreen === true) {
      return {
        leftInset: basePad,
        rightInset: basePad,
        overlaySide: 'none',
        overlayWidth: 0,
        source: 'fullscreen'
      };
    }

    const vw = Number(viewportWidth) || 0;
    const rx = rect && Number.isFinite(Number(rect.x)) ? Number(rect.x) : NaN;
    const rw = rect && Number.isFinite(Number(rect.width)) ? Number(rect.width) : NaN;

    if (overlayVisible && rect && Number.isFinite(rx) && Number.isFinite(rw) && rw > 0 && vw > 0) {
      const rawLeft = Math.max(0, Math.round(rx));
      const rawRight = Math.max(0, Math.round(vw - (rx + rw)));
      const leftInset = rawLeft >= 24 ? rawLeft + gap : Math.max(basePad, rawLeft);
      const rightInset = rawRight >= 24 ? rawRight + gap : Math.max(basePad, rawRight);
      let overlaySide;
      if (rawLeft > rawRight && rawLeft >= 24) overlaySide = 'left';
      else if (rawRight >= 24) overlaySide = 'right';
      else overlaySide = isRtlFallback ? 'left' : 'right';
      const overlayWidth = overlaySide === 'left' ? rawLeft : rawRight;
      return {
        leftInset,
        rightInset,
        overlaySide,
        overlayWidth,
        source: 'wco'
      };
    }

    if (isRtlFallback) {
      return {
        leftInset: fallbackOverlayWidth,
        rightInset: basePad,
        overlaySide: 'left',
        overlayWidth: fallbackOverlayWidth,
        source: 'fallback-rtl'
      };
    }

    return {
      leftInset: basePad,
      rightInset: fallbackOverlayWidth,
      overlaySide: 'right',
      overlayWidth: fallbackOverlayWidth,
      source: 'fallback-ltr'
    };
  }

  return {
    isRtlLocale,
    computeTitlebarInsets
  };
});
