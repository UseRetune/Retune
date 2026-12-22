/**
 * Retune Dynamic Artwork & Atmosphere Engine (src/runtime/retune-atmosphere.js)
 *
 * Extracts a contrast-safe OLED palette from provider-authorized album artwork on a
 * single bounded 24x24 offscreen canvas, driving seamless ambient CSS custom properties
 * without abrupt rectangular clipping or excessive GPU texture allocation.
 */

(() => {
  'use strict';

  if (window.__retuneAtmosphere && window.__retuneAtmosphere.version >= 1) {
    return;
  }

  const SAMPLE_SIZE = 24;
  let canvas = null;
  let ctx = null;
  let lastArtUrl = '';
  let pollTimer = null;
  let activeLayerIdx = 0;
  let lastPaletteSig = '';

  let config = {
    enabled: false,
    intensity: 0.72,
    saturation: 0.85,
    blur: 42,
    oledPreservation: true,
    audioReactive: true
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function rgbToHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return [h * 360, s, l];
  }

  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s = clamp(s, 0, 1);
    l = clamp(l, 0, 1);
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0;
    let g = 0;
    let b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    const toHex = (n) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  function extractContrastSafePalette(imgEl) {
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = SAMPLE_SIZE;
      canvas.height = SAMPLE_SIZE;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!ctx) return null;

    ctx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    ctx.drawImage(imgEl, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const data = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;

    let bestR = 0;
    let bestG = 229;
    let bestB = 255;
    let bestScore = -1;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let count = 0;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const [, sat, lum] = rgbToHsl(r, g, b);
      sumR += r;
      sumG += g;
      sumB += b;
      count += 1;

      // Favor saturated mid-luminance pixels while ignoring blown-out white/near-black extremes
      const lumWeight = 1 - Math.abs(lum - 0.52) * 1.4;
      const score = sat * 2.2 + Math.max(0, lumWeight) * 0.8;
      if (score > bestScore && lum > 0.08 && lum < 0.92) {
        bestScore = score;
        bestR = r;
        bestG = g;
        bestB = b;
      }
    }

    if (count === 0) return null;

    const [h1, s1, l1] = rgbToHsl(bestR, bestG, bestB);
    const avgR = sumR / count;
    const avgG = sumG / count;
    const avgB = sumB / count;
    const [h2, s2, l2] = rgbToHsl(avgR, avgG, avgB);

    const satMult = clamp(Number(config.saturation ?? 0.85), 0.1, 1.3);
    // Clamp primary & secondary luminance for crisp foreground text legibility on dark OLED surfaces
    const primarySat = s1 < 0.08 ? 0.12 : clamp(s1 * satMult, 0.38, 0.86);
    const primaryLum = clamp(l1, 0.48, 0.66);
    const secondarySat = s2 < 0.08 ? 0.10 : clamp(s2 * satMult * 0.9, 0.28, 0.78);
    const secondaryLum = clamp(l2, 0.36, 0.56);

    const primary = hslToHex(h1, primarySat, primaryLum);
    const secondary = hslToHex(s2 < 0.08 ? (h1 + 38) : h2, secondarySat, secondaryLum);
    const surfaceTint = hslToHex(h1, clamp(primarySat * 0.45, 0.08, 0.35), config.oledPreservation ? 0.06 : 0.10);

    return {
      primary,
      secondary,
      surfaceTint,
      intensity: clamp(Number(config.intensity ?? 0.72), 0, 1),
      blurPx: Math.round(clamp(Number(config.blur ?? 42), 8, 96))
    };
  }

  function buildBackdropGradient(p) {
    const intensity = clamp(Number(p.intensity ?? config.intensity ?? 0.72), 0, 1);
    const a1 = Math.round(24 * intensity);
    const a2 = Math.round(18 * intensity);
    const a3 = Math.round(70 * intensity);
    return [
      `radial-gradient(ellipse 72% 58% at 18% 14%, color-mix(in srgb, ${p.primary} ${a1}%, transparent), transparent 72%)`,
      `radial-gradient(ellipse 64% 56% at 86% 22%, color-mix(in srgb, ${p.secondary} ${a2}%, transparent), transparent 74%)`,
      `radial-gradient(circle at 50% 88%, color-mix(in srgb, ${p.surfaceTint} ${a3}%, transparent), transparent 72%)`,
      '#020408'
    ].join(', ');
  }

  function applyPaletteVars(palette) {
    const root = document.documentElement;
    if (!config.enabled || root.getAttribute?.('data-retune-safe-mode') === 'true') {
      root.style?.removeProperty?.('--rt-art-primary');
      root.style?.removeProperty?.('--rt-art-secondary');
      root.style?.removeProperty?.('--rt-art-surface');
      root.style?.removeProperty?.('--rt-art-intensity');
      root.style?.removeProperty?.('--rt-art-blur');
      root.setAttribute?.('data-retune-atmosphere', 'off');
      const host = document.getElementById?.('retune-media-atmosphere');
      if (host) host.classList.add('is-disabled');
      return;
    }
    const p = palette || {
      primary: '#00e5ff',
      secondary: '#ff2e88',
      surfaceTint: '#070a12',
      intensity: clamp(Number(config.intensity ?? 0.72), 0, 1),
      blurPx: Math.round(clamp(Number(config.blur ?? 42), 8, 96))
    };
    root.style.setProperty('--rt-art-primary', p.primary);
    root.style.setProperty('--rt-art-secondary', p.secondary);
    root.style.setProperty('--rt-art-surface', p.surfaceTint);
    root.style.setProperty('--rt-art-intensity', String(p.intensity));
    root.style.setProperty('--rt-art-blur', `${p.blurPx}px`);
    root.setAttribute('data-retune-atmosphere', config.oledPreservation ? 'oled' : 'tinted');

    const sig = `${p.primary}|${p.secondary}|${p.surfaceTint}|${p.intensity}`;
    const host = document.getElementById('retune-media-atmosphere');
    if (host && sig !== lastPaletteSig) {
      lastPaletteSig = sig;
      const layers = host.querySelectorAll('.rt-atmo-layer');
      if (layers.length === 2) {
        const nextIdx = activeLayerIdx === 0 ? 1 : 0;
        const nextLayer = layers[nextIdx];
        const prevLayer = layers[activeLayerIdx];
        nextLayer.style.background = buildBackdropGradient(p);
        nextLayer.classList.add('is-active');
        prevLayer.classList.remove('is-active');
        activeLayerIdx = nextIdx;
      }
    }
  }

  function findArtworkUrl() {
    const msArt = navigator.mediaSession?.metadata?.artwork;
    if (Array.isArray(msArt) && msArt.length > 0 && msArt[msArt.length - 1]?.src) {
      return msArt[msArt.length - 1].src;
    }
    const img =
      document.querySelector('ytmusic-player-bar img.image') ||
      document.querySelector('ytmusic-player img') ||
      document.querySelector('ytmusic-immersive-header-renderer img.image, ytmusic-responsive-header-renderer img.image, ytmusic-card-shelf-renderer ytmusic-thumbnail-renderer img.image') ||
      document.querySelector('[data-retune-art-src]') ||
      document.querySelector('img[alt*="album" i], img.cover, img.artwork');
    const src = img?.currentSrc || img?.src || '';
    if (!src || src.startsWith('data:image/gif')) return '';
    return src;
  }

  function ensureBackdropLayer() {
    const root = document.documentElement;
    const isMedia = root.getAttribute('data-retune-media') === 'true';
    const isSafe = root.getAttribute('data-retune-safe-mode') === 'true';
    let el = document.getElementById('retune-media-atmosphere');
    if (!isMedia || isSafe || !config.enabled) {
      if (el) el.classList.add('is-disabled');
      return null;
    }
    if (!el && document.body) {
      el = document.createElement('div');
      el.id = 'retune-media-atmosphere';
      el.setAttribute('aria-hidden', 'true');
      const l0 = document.createElement('div');
      l0.className = 'rt-atmo-layer is-active';
      const l1 = document.createElement('div');
      l1.className = 'rt-atmo-layer';
      el.appendChild(l0);
      el.appendChild(l1);
      document.body.prepend(el);
    } else if (el && el.querySelectorAll('.rt-atmo-layer').length < 2) {
      el.replaceChildren();
      const l0 = document.createElement('div');
      l0.className = 'rt-atmo-layer is-active';
      const l1 = document.createElement('div');
      l1.className = 'rt-atmo-layer';
      el.appendChild(l0);
      el.appendChild(l1);
    }
    if (el) el.classList.remove('is-disabled');
    return el;
  }

  function updateFromArtwork(forceUrl = null) {
    ensureBackdropLayer();
    if (!config.enabled) {
      applyPaletteVars(null);
      return null;
    }
    const url = forceUrl || findArtworkUrl();
    if (!url) {
      applyPaletteVars(null);
      return null;
    }
    if (url === lastArtUrl && !forceUrl) return null;
    lastArtUrl = url;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const pal = extractContrastSafePalette(img);
        if (pal) applyPaletteVars(pal);
      } catch {
        applyPaletteVars(null);
      }
    };
    img.onerror = () => applyPaletteVars(null);
    img.src = url;
    return url;
  }

  function stopWatcher() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startWatcher() {
    if (!config.enabled) {
      stopWatcher();
      return;
    }
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (!config.enabled || document.hidden) return;
      if (document.documentElement.getAttribute('data-retune-media') !== 'true') return;
      const cur = findArtworkUrl();
      if (cur && cur !== lastArtUrl) {
        updateFromArtwork(cur);
      }
    }, 1200);
    if (pollTimer.unref) pollTimer.unref();
  }

  window.__retuneAtmosphere = {
    version: 1,
    setConfig(next = {}) {
      config = { ...config, ...(next || {}) };
      ensureBackdropLayer();
      if (!config.enabled) {
        stopWatcher();
        applyPaletteVars(null);
      } else {
        startWatcher();
        if (lastArtUrl) updateFromArtwork(lastArtUrl);
        else applyPaletteVars(null);
      }
    },
    updateFromArtwork,
    extractContrastSafePalette,
    getState() {
      return {
        ...config,
        lastArtUrl,
        primary: document.documentElement.style.getPropertyValue('--rt-art-primary') || '#00e5ff',
        secondary: document.documentElement.style.getPropertyValue('--rt-art-secondary') || '#ff2e88'
      };
    }
  };
  applyPaletteVars(null);
})();
