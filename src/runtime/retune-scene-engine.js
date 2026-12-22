/**
 * Retune Modular Scene Engine (src/runtime/retune-scene-engine.js)
 *
 * Declarative AETHER Environment Renderer:
 * - Zero-cost Pure OLED disabled state: stops RAF, clears canvases, unloads video decoders,
 *   releases audio analyser references, and removes DOM scene nodes cleanly.
 * - Strict P0 stacking guarantee: renders only at background layer z-index 0 (pointer-events: none).
 * - Single AudioContext invariant: reuses window.__retuneAudioEngine.ensureAnalyserForMedia().
 */
(() => {
  'use strict';

  if (window.__retuneSceneEngine && window.__retuneSceneEngine.version >= 1) {
    return;
  }

  const ROOT_ID = 'retune-aether-scene-root';

  let envCfg = null;
  let safeMode = false;
  let mediaSubUnsub = null;
  let currentArtworkUrl = '';
  let lastArtSlotSrc = '';

  let rafId = null;
  let lastFrameTs = 0;
  let lastFrameCostMs = 0;
  let droppedFrames = 0;
  let layersRuntime = [];
  let freqDataBuf = null;
  let activeAnalyser = null;
  let smoothedBand = { amplitude: 0, bass: 0, midrange: 0, treble: 0, transient: 0 };
  let stemTelemetry = { active: false, vocals: 0, drums: 0, bass: 0, other: 0, updatedTs: 0, participantColor: null };

  function setStemTelemetry(data = {}) {
    stemTelemetry = {
      active: Boolean(data.active),
      vocals: Math.max(0, Math.min(1, Number(data.vocals) || 0)),
      drums: Math.max(0, Math.min(1, Number(data.drums) || 0)),
      bass: Math.max(0, Math.min(1, Number(data.bass) || 0)),
      other: Math.max(0, Math.min(1, Number(data.other) || 0)),
      updatedTs: performance.now(),
      participantColor: typeof data.activeParticipantColor === 'string' ? data.activeParticipantColor : null
    };
  }

  function effectiveStemEnergy(key, fallbackBand) {
    const stale = !stemTelemetry.active || (performance.now() - stemTelemetry.updatedTs > 600);
    if (stale) return (fallbackBand || 0) * 0.35; // Calm low-amplitude idle fallback when neural stems inactive
    return stemTelemetry[key] ?? 0;
  }

  let resizeBound = false;
  let visibilityBound = false;
  let reducedMotionQuery = null;
  let hostVisible = true;

  function isEffectivelyHidden() {
    return Boolean(document.hidden || !hostVisible);
  }

  function applyVisibilitySuspension() {
    const paused = isEffectivelyHidden() && envCfg?.performance?.pauseWhenHidden !== false;
    const r = document.getElementById(ROOT_ID);
    if (r) syncBackgroundVisuals(r);
    if (!paused && isEnvironmentActive()) {
      const needsRaf = layersRuntime.length > 0 || Boolean(envCfg?.audioReactivity?.enabled);
      if (needsRaf && rafId === null) {
        lastFrameTs = 0;
        rafId = requestAnimationFrame(stepAndRenderFrame);
      }
    } else if (paused && rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function setHostVisible(vis) {
    hostVisible = Boolean(vis);
    applyVisibilitySuspension();
  }

  function isReducedMotionPreferred() {
    if (!envCfg?.performance?.respectReducedMotion) return false;
    try {
      if (!reducedMotionQuery && window.matchMedia) {
        reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      }
      return Boolean(reducedMotionQuery?.matches);
    } catch {
      return false;
    }
  }

  function isEnvironmentActive() {
    return Boolean(
      !safeMode &&
      envCfg &&
      envCfg.enabled === true &&
      envCfg.presetId !== 'pure-oled'
    );
  }

  function syncRootAttributes() {
    const root = document.documentElement;
    const active = isEnvironmentActive();
    root.setAttribute('data-retune-env-active', active ? 'true' : 'false');
    root.setAttribute('data-retune-environment', active ? (envCfg.presetId || 'custom') : 'pure-oled');
    const reg = envCfg?.regions || {};
    root.setAttribute('data-retune-env-canvas', active && reg.contentCanvas !== false ? 'true' : 'false');
    root.setAttribute('data-retune-env-rail', active && reg.navigationRail === true ? 'true' : 'false');
    root.setAttribute('data-retune-env-deck', active && reg.playbackDeck === true ? 'true' : 'false');
    root.setAttribute('data-retune-env-panel', active && reg.contextPanel === true ? 'true' : 'false');
    root.setAttribute('data-retune-env-stage', active && reg.cinematicStage !== false ? 'true' : 'false');
    if (active) {
      root.style.setProperty('--rt-scene-canvas-scrim', String(Number(envCfg.canvasScrimOpacity ?? 0.74)));
    } else {
      root.style.removeProperty('--rt-scene-canvas-scrim');
    }
  }

  function stopLoopAndReleaseResources() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameTs = 0;
    layersRuntime = [];
    freqDataBuf = null;
    activeAnalyser = null;
    smoothedBand = { amplitude: 0, bass: 0, midrange: 0, treble: 0, transient: 0 };

    const root = document.getElementById(ROOT_ID);
    if (root) {
      const vid = root.querySelector('video');
      if (vid) {
        try {
          vid.pause();
          vid.removeAttribute('src');
          vid.load();
        } catch {}
      }
      root.remove();
    }
    lastArtSlotSrc = '';

    try {
      window.__retuneAudioEngine?.releaseVisualizerContextIfIdle?.();
    } catch {}
  }

  function ensureSceneRootDom() {
    if (!isEnvironmentActive()) {
      stopLoopAndReleaseResources();
      return null;
    }
    if (!document.body) return null;
    let root = document.getElementById(ROOT_ID);
    if (!root) {
      root = document.createElement('div');
      root.id = ROOT_ID;
      root.setAttribute('aria-hidden', 'true');
      window.__retuneSetHtml?.(root, `
        <div class="rt-scene-bg-layer" id="rt-scene-bg"></div>
        <img class="rt-scene-media-el" id="rt-scene-img" alt="" style="opacity:0;" />
        <video class="rt-scene-media-el" id="rt-scene-video" muted playsinline autoplay loop style="opacity:0;"></video>
        <canvas class="rt-scene-canvas" id="rt-scene-canvas"></canvas>
        <div class="rt-scene-vignette"></div>
      `);
      document.body.prepend(root);
    }
    return root;
  }

  function syncBackgroundVisuals(root) {
    if (!root || !envCfg) return;
    const bg = envCfg.background || {};
    const bgEl = root.querySelector('#rt-scene-bg');
    const imgEl = root.querySelector('#rt-scene-img');
    const vidEl = root.querySelector('#rt-scene-video');

    const objectFit = bg.fit === 'contain' ? 'contain' : (bg.fit === 'fill' ? 'fill' : 'cover');
    const objPos = `${Number(bg.positionX ?? 50)}% ${Number(bg.positionY ?? 50)}%`;
    const filterStr = `blur(${Math.max(0, Number(bg.blurPx) || 0)}px) brightness(${Number(bg.brightness ?? 1)}) saturate(${Number(bg.saturation ?? 1)})`;
    const transformStr = `scale(${Number(bg.scale ?? 1)})`;
    const mediaOpacity = String(Number(bg.opacity ?? 0.72));

    if (bgEl) {
      if (bg.type === 'procedural' && envCfg.presetId === 'sakura') {
        bgEl.style.background = `radial-gradient(ellipse 80% 60% at 22% 18%, rgba(255, 130, 185, 0.12), transparent 65%), radial-gradient(ellipse 70% 55% at 82% 76%, rgba(120, 88, 255, 0.08), transparent 70%), ${bg.color || '#060409'}`;
      } else if (bg.type === 'procedural' && envCfg.presetId === 'spectral-bloom') {
        bgEl.style.background = `radial-gradient(ellipse 68% 58% at 50% 42%, rgba(216, 182, 106, 0.11), transparent 68%), radial-gradient(ellipse 60% 52% at 22% 80%, rgba(124, 92, 255, 0.08), transparent 70%), ${bg.color || '#030408'}`;
      } else if (bg.type === 'procedural' && envCfg.presetId === 'aurora-glass') {
        bgEl.style.background = `radial-gradient(ellipse 75% 50% at 25% 24%, rgba(94, 234, 212, 0.10), transparent 65%), radial-gradient(ellipse 72% 52% at 78% 72%, rgba(129, 140, 248, 0.09), transparent 68%), ${bg.color || '#02050a'}`;
      } else if (bg.type === 'procedural' && envCfg.presetId === 'liquid-spectrum') {
        bgEl.style.background = `radial-gradient(ellipse 70% 60% at 72% 28%, rgba(243, 221, 164, 0.10), transparent 68%), radial-gradient(ellipse 65% 55% at 30% 78%, rgba(167, 139, 250, 0.08), transparent 70%), ${bg.color || '#040407'}`;
      } else if (bg.type === 'procedural' && envCfg.presetId === 'euphoria-prismatic') {
        bgEl.style.background = `radial-gradient(ellipse 68% 54% at 28% 24%, rgba(216, 182, 106, 0.13), transparent 66%), radial-gradient(ellipse 66% 56% at 76% 74%, rgba(167, 139, 250, 0.11), transparent 68%), radial-gradient(ellipse 50% 44% at 50% 50%, rgba(94, 234, 212, 0.06), transparent 62%), ${bg.color || '#040308'}`;
      } else {
        bgEl.style.background = bg.color || '#000000';
      }
      bgEl.style.opacity = bg.type === 'none' ? '0' : '1';
    }

    let imgUrl = '';
    let vidUrl = '';
    if (bg.type === 'artwork' && currentArtworkUrl) {
      imgUrl = currentArtworkUrl;
    } else if (bg.type === 'local-image' && bg.localAsset?.assetId) {
      imgUrl = `retune-asset://local/${encodeURIComponent(bg.localAsset.assetId)}`;
    } else if (bg.type === 'local-video' && bg.localAsset?.assetId) {
      vidUrl = `retune-asset://local/${encodeURIComponent(bg.localAsset.assetId)}`;
    }

    if (imgEl) {
      if (imgUrl) {
        imgEl.style.objectFit = objectFit;
        imgEl.style.objectPosition = objPos;
        imgEl.style.filter = filterStr;
        imgEl.style.transform = transformStr;
        if (lastArtSlotSrc !== imgUrl) {
          lastArtSlotSrc = imgUrl;
          imgEl.style.opacity = '0';
          imgEl.onload = () => { imgEl.style.opacity = mediaOpacity; };
          imgEl.onerror = () => { imgEl.style.opacity = '0'; };
          imgEl.src = imgUrl;
          if (imgEl.complete && imgEl.naturalWidth > 0) imgEl.style.opacity = mediaOpacity;
        } else {
          imgEl.style.opacity = mediaOpacity;
        }
      } else {
        lastArtSlotSrc = '';
        imgEl.style.opacity = '0';
        imgEl.removeAttribute('src');
      }
    }

    if (vidEl) {
      vidEl.muted = true;
      vidEl.volume = 0;
      vidEl.loop = bg.loop !== false;
      vidEl.playbackRate = Math.max(0.25, Math.min(2, Number(bg.playbackSpeed) || 1));
      if (vidUrl) {
        vidEl.style.objectFit = objectFit;
        vidEl.style.objectPosition = objPos;
        vidEl.style.filter = filterStr;
        vidEl.style.transform = transformStr;
        if (vidEl.getAttribute('data-asset-url') !== vidUrl) {
          vidEl.setAttribute('data-asset-url', vidUrl);
          vidEl.src = vidUrl;
        }
        vidEl.style.opacity = mediaOpacity;
        if (!isEffectivelyHidden() || envCfg.performance?.pauseWhenHidden === false) {
          vidEl.play?.().catch(() => {});
        } else {
          vidEl.pause?.();
        }
      } else {
        if (vidEl.getAttribute('src') || vidEl.getAttribute('data-asset-url')) {
          vidEl.pause?.();
          vidEl.removeAttribute('src');
          vidEl.removeAttribute('data-asset-url');
          vidEl.load?.();
        }
        vidEl.style.opacity = '0';
      }
    }
  }

  function createParticlesForLayer(layer, w, h, budgetCount) {
    const out = [];
    for (let i = 0; i < budgetCount; i++) {
      const baseSize = layer.kind === 'petals' ? (5 + Math.random() * 6) : (3 + Math.random() * 5);
      out.push({
        x: Math.random() * w,
        y: Math.random() * h,
        depth: 0.35 + Math.random() * 0.65,
        size: baseSize * (layer.scale || 1),
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.03,
        twinkle: Math.random() * Math.PI * 2,
        vxSeed: 0.6 + Math.random() * 0.8,
        vySeed: 0.6 + Math.random() * 0.8
      });
    }
    return out;
  }

  function rebuildLayerParticles(w, h) {
    const enabledLayers = (envCfg?.layers || []).filter((l) => l && l.enabled !== false);
    if (enabledLayers.length === 0) {
      layersRuntime = [];
      return;
    }
    const maxTotal = Math.max(16, Number(envCfg.performance?.maxParticles) || 140);
    const qualityMult = envCfg.performance?.quality === 'low' ? 0.55 : (envCfg.performance?.quality === 'high' ? 1.15 : 1);
    const requestedTotal = enabledLayers.reduce((sum, l) => sum + Math.round((l.count || 40) * qualityMult), 0);
    const scaleFactor = requestedTotal > maxTotal ? maxTotal / requestedTotal : 1;

    layersRuntime = enabledLayers.map((layer) => {
      const targetCount = Math.max(4, Math.floor((layer.count || 40) * qualityMult * scaleFactor));
      return {
        spec: layer,
        items: createParticlesForLayer(layer, w, h, targetCount)
      };
    });
  }

  function sampleAudioBands() {
    const ar = envCfg?.audioReactivity;
    if (!ar?.enabled) {
      smoothedBand.amplitude *= 0.85;
      smoothedBand.bass *= 0.85;
      smoothedBand.midrange *= 0.85;
      smoothedBand.treble *= 0.85;
      smoothedBand.transient *= 0.82;
      return smoothedBand;
    }

    const media = document.querySelector('ytmusic-player video, #movie_player video, video, audio');
    if (media && !media.paused && !media.ended && window.__retuneAudioEngine?.ensureAnalyserForMedia) {
      try {
        activeAnalyser = window.__retuneAudioEngine.ensureAnalyserForMedia(media);
      } catch {
        activeAnalyser = null;
      }
    }

    if (activeAnalyser && activeAnalyser.frequencyBinCount) {
      if (!freqDataBuf || freqDataBuf.length !== activeAnalyser.frequencyBinCount) {
        freqDataBuf = new Uint8Array(activeAnalyser.frequencyBinCount);
      }
      activeAnalyser.getByteFrequencyData(freqDataBuf);
      const n = freqDataBuf.length;
      const bassEnd = Math.max(2, Math.floor(n * 0.12));
      const midEnd = Math.max(bassEnd + 2, Math.floor(n * 0.45));
      let bassSum = 0;
      let midSum = 0;
      let trebSum = 0;
      for (let i = 0; i < n; i++) {
        if (i < bassEnd) bassSum += freqDataBuf[i];
        else if (i < midEnd) midSum += freqDataBuf[i];
        else trebSum += freqDataBuf[i];
      }
      const rawBass = bassSum / (bassEnd * 255);
      const rawMid = midSum / (Math.max(1, midEnd - bassEnd) * 255);
      const rawTreb = trebSum / (Math.max(1, n - midEnd) * 255);
      const rawAmp = rawBass * 0.48 + rawMid * 0.34 + rawTreb * 0.18;
      const alpha = 1 - Math.max(0.1, Math.min(0.95, Number(ar.smoothing ?? 0.76)));
      const sens = Number(ar.sensitivity ?? 1.0);
      const maxAmp = Number(ar.maxAmplitude ?? 1.0);

      smoothedBand.bass = Math.min(maxAmp, smoothedBand.bass + (rawBass * sens - smoothedBand.bass) * alpha);
      smoothedBand.midrange = Math.min(maxAmp, smoothedBand.midrange + (rawMid * sens - smoothedBand.midrange) * alpha);
      smoothedBand.treble = Math.min(maxAmp, smoothedBand.treble + (rawTreb * sens - smoothedBand.treble) * alpha);
      const prevAmp = smoothedBand.amplitude;
      smoothedBand.amplitude = Math.min(maxAmp, smoothedBand.amplitude + (rawAmp * sens - smoothedBand.amplitude) * alpha);
      smoothedBand.transient = Math.max(0, Math.min(1, (smoothedBand.amplitude - prevAmp) * 6));
      return smoothedBand;
    }

    // Honest calm non-reactive fallback when paused/DRM-protected
    smoothedBand.amplitude *= 0.9;
    smoothedBand.bass *= 0.9;
    smoothedBand.midrange *= 0.9;
    smoothedBand.treble *= 0.9;
    smoothedBand.transient *= 0.85;
    return smoothedBand;
  }

  function stepAndRenderFrame(ts) {
    if (!isEnvironmentActive()) {
      stopLoopAndReleaseResources();
      return;
    }
    const perf = envCfg.performance || {};
    if (perf.pauseWhenHidden !== false && isEffectivelyHidden()) {
      // Zero-wakeup hidden suspension: do not re-schedule RAF while hidden
      rafId = null;
      return;
    }

    const budget = window.__retuneAudioEngine?.getResourceBudget?.() || 'balanced';
    const budgetCap = budget === 'gaming' ? 24 : budget === 'balanced' ? 45 : 60;
    const fpsCap = Math.min(budgetCap, Math.max(15, Math.min(120, Number(perf.fpsCap) || 60)));
    const minDeltaMs = 1000 / fpsCap;
    if (lastFrameTs && ts - lastFrameTs < minDeltaMs * 0.92) {
      rafId = requestAnimationFrame(stepAndRenderFrame);
      return;
    }

    const dt = lastFrameTs ? Math.min(0.06, (ts - lastFrameTs) / 1000) : 0.016;
    if (lastFrameTs && ts - lastFrameTs > minDeltaMs * 2.4) {
      droppedFrames += 1;
    }
    lastFrameTs = ts;
    const workStart = performance.now();

    const root = document.getElementById(ROOT_ID);
    const cvs = root?.querySelector('#rt-scene-canvas');
    if (cvs) {
      const dpr = (window.devicePixelRatio || 1) * (Number(perf.resolutionScale) || 1);
      const cssW = Math.max(320, window.innerWidth || 1280);
      const cssH = Math.max(240, window.innerHeight || 720);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (cvs.width !== targetW || cvs.height !== targetH) {
        cvs.width = targetW;
        cvs.height = targetH;
        if (layersRuntime.length === 0) rebuildLayerParticles(cssW, cssH);
      }

      const ctx = cvs.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        const audio = sampleAudioBands();
        const ar = envCfg.audioReactivity || {};
        const selectedBandVal = ar.enabled
          ? (ar.band === 'bass' ? audio.bass : ar.band === 'midrange' ? audio.midrange : ar.band === 'treble' ? audio.treble : audio.amplitude)
          : 0;
        const reactiveMult = ar.enabled ? (1 + selectedBandVal * (ar.intensity ?? 0.65) * 1.45) : 1;
        const reduced = isReducedMotionPreferred();

        for (const entry of layersRuntime) {
          const sp = entry.spec;
          const speedMult = reduced ? 0.12 : (sp.speed || 1) * (ar.enabled ? (1 + selectedBandVal * 0.55) : 1);
          const rad = ((Number(sp.directionDeg) || 0) * Math.PI) / 180;
          ctx.globalCompositeOperation = sp.blendMode === 'plus-lighter' ? 'lighter' : (sp.blendMode === 'lighten' ? 'lighten' : (sp.blendMode === 'screen' ? 'screen' : 'source-over'));

          if (sp.kind === 'prismatic-caustics') {
            const ribbonCount = 4;
            ctx.save();
            for (let r = 0; r < ribbonCount; r++) {
              const baseY = cssH * (0.2 + r * 0.2);
              const phase = ts * 0.00042 * speedMult * (r % 2 === 0 ? 1 : -1) + r * 1.1;
              const amp = (26 + audio.bass * 36 + audio.midrange * 22) * (sp.scale || 1);
              const grad = ctx.createLinearGradient(0, baseY - 40, cssW, baseY + 40);
              grad.addColorStop(0, 'rgba(0,0,0,0)');
              grad.addColorStop(0.25, sp.color || '#d8b66a');
              grad.addColorStop(0.55, sp.secondaryColor || '#a78bfa');
              grad.addColorStop(0.8, '#5eead4');
              grad.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.strokeStyle = grad;
              ctx.globalAlpha = Math.max(0.16, Math.min(0.48, (sp.opacity ?? 0.68) * (0.46 + selectedBandVal * 0.24)));
              ctx.lineWidth = 22 + r * 4;
              ctx.lineCap = 'round';
              ctx.beginPath();
              for (let step = 0; step <= 12; step++) {
                const x = (step / 12) * cssW;
                const y = baseY + Math.sin(step * 0.65 + phase) * amp + Math.cos(step * 0.38 - phase * 0.8) * (amp * 0.5);
                if (step === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            }
            ctx.restore();
            continue;
          }

          if (sp.kind === 'harmonic-rings') {
            const cx = cssW * 0.52;
            const cy = cssH * 0.48;
            const maxR = Math.min(cssW, cssH) * 0.42 * (sp.scale || 1);
            ctx.save();
            for (let ring = 0; ring < 4; ring++) {
              const bandVal = ring === 0 ? audio.bass : (ring === 1 ? audio.midrange : (ring === 2 ? audio.treble : audio.amplitude));
              const rr = maxR * (0.26 + ring * 0.2) * (1 + bandVal * 0.16 + audio.transient * 0.06);
              ctx.strokeStyle = ring % 2 === 0 ? (sp.color || '#f3dda4') : (sp.secondaryColor || '#5eead4');
              ctx.globalAlpha = Math.max(0.1, Math.min(0.42, (sp.opacity ?? 0.6) * (0.42 - ring * 0.06 + bandVal * 0.22)));
              ctx.lineWidth = Math.max(1.2, 2.6 - ring * 0.35);
              ctx.beginPath();
              ctx.arc(cx, cy, rr, 0, Math.PI * 2);
              ctx.stroke();
            }
            ctx.restore();
            continue;
          }

          if (sp.kind === 'spectral-bloom') {
            const cx = cssW * 0.5;
            const cy = cssH * 0.48;
            const maxR = Math.min(cssW, cssH) * 0.44 * (sp.scale || 1);
            const petals = Math.max(24, Math.min(48, entry.items.length));
            ctx.save();
            for (let ring = 0; ring < 3; ring++) {
              const rBase = maxR * (0.42 + ring * 0.24) * (1 + selectedBandVal * 0.22);
              ctx.beginPath();
              for (let s = 0; s <= petals; s++) {
                const ang = (s / petals) * Math.PI * 2 + ts * 0.00018 * speedMult * (ring % 2 === 0 ? 1 : -1);
                const binVal = freqDataBuf && freqDataBuf.length > 0
                  ? (freqDataBuf[Math.min(freqDataBuf.length - 1, Math.floor(((s % petals) / petals) * freqDataBuf.length * 0.5))] / 255)
                  : (0.12 + 0.08 * Math.sin(ts * 0.0018 + s * 0.7 + ring));
                const amp = (14 + binVal * 46) * (ar.enabled ? 0.55 + (ar.intensity ?? 0.7) : 0.45);
                const rr = rBase + amp * Math.sin(ang * 3 + ts * 0.0012 + ring);
                const px = cx + Math.cos(ang) * rr;
                const py = cy + Math.sin(ang) * rr;
                if (s === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
              }
              ctx.closePath();
              ctx.strokeStyle = ring === 1 ? (sp.secondaryColor || '#7c5cff') : (sp.color || '#d8b66a');
              ctx.globalAlpha = Math.max(0.22, Math.min(0.68, (sp.opacity ?? 0.68) * (0.62 - ring * 0.1)));
              ctx.lineWidth = 3.0 - ring * 0.5;
              ctx.stroke();
            }
            ctx.restore();
            continue;
          }

          if (sp.kind === 'aurora-ribbons') {
            const ribbonCount = Math.min(5, Math.max(3, Math.floor(entry.items.length / 4)));
            ctx.save();
            for (let r = 0; r < ribbonCount; r++) {
              const baseY = cssH * (0.24 + r * 0.16);
              const shift = ts * 0.00045 * speedMult * (r % 2 === 0 ? 1 : -1);
              const waveAmp = (28 + selectedBandVal * 44) * (sp.scale || 1);
              const grad = ctx.createLinearGradient(0, baseY - 60, cssW, baseY + 60);
              grad.addColorStop(0, 'rgba(0,0,0,0)');
              grad.addColorStop(0.28, sp.color || '#5eead4');
              grad.addColorStop(0.72, sp.secondaryColor || '#818cf8');
              grad.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.strokeStyle = grad;
              ctx.globalAlpha = Math.max(0.18, Math.min(0.56, (sp.opacity ?? 0.62) * (0.52 + selectedBandVal * 0.28)));
              ctx.lineWidth = 32 + r * 6;
              ctx.lineCap = 'round';
              ctx.beginPath();
              for (let step = 0; step <= 10; step++) {
                const x = (step / 10) * cssW;
                const y = baseY + Math.sin(step * 0.72 + shift + r) * waveAmp + Math.cos(step * 0.4 - shift * 0.7) * (waveAmp * 0.45);
                if (step === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            }
            ctx.restore();
            continue;
          }

          if (sp.kind === 'liquid-mesh') {
            const blobCount = Math.min(8, Math.max(4, Math.floor(entry.items.length / 2)));
            ctx.save();
            for (let b = 0; b < blobCount; b++) {
              const tPhase = ts * 0.00035 * speedMult + b * 1.37;
              const bx = cssW * (0.5 + 0.34 * Math.sin(tPhase * 0.9 + b));
              const by = cssH * (0.5 + 0.28 * Math.cos(tPhase * 0.7 - b * 0.5));
              const br = Math.min(cssW, cssH) * (0.24 + (b % 3) * 0.06) * (sp.scale || 1) * (1 + selectedBandVal * 0.25);
              const rg = ctx.createRadialGradient(bx, by, br * 0.08, bx, by, br);
              rg.addColorStop(0, b % 2 === 0 ? (sp.color || '#f3dda4') : (sp.secondaryColor || '#a78bfa'));
              rg.addColorStop(0.55, 'rgba(255,255,255,0.03)');
              rg.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.fillStyle = rg;
              ctx.globalAlpha = Math.max(0.18, Math.min(0.58, (sp.opacity ?? 0.64) * 0.54));
              ctx.beginPath();
              ctx.arc(bx, by, br, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
            continue;
          }

          if (sp.kind === 'audio-field') {
            const cx = cssW * 0.52;
            const cy = cssH * 0.46;
            const baseR = Math.min(cssW, cssH) * 0.22;
            const pulseR = baseR * (1 + selectedBandVal * (ar.intensity ?? 0.78) * 0.45);
            ctx.save();
            ctx.globalAlpha = Math.max(0.08, Math.min(0.85, (sp.opacity || 0.75) * (0.28 + selectedBandVal * 0.72)));
            const grad = ctx.createRadialGradient(cx, cy, pulseR * 0.12, cx, cy, pulseR * 1.75);
            grad.addColorStop(0, sp.color || '#d8b66a');
            grad.addColorStop(0.55, sp.secondaryColor || '#c8c8ce');
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(cx, cy, pulseR * 1.75, 0, Math.PI * 2);
            ctx.fill();

            const barCount = Math.min(48, Math.max(16, entry.items.length));
            for (let b = 0; b < barCount; b++) {
              const ang = (b / barCount) * Math.PI * 2 + ts * 0.00018 * speedMult;
              const binVal = freqDataBuf && freqDataBuf.length > 0
                ? (freqDataBuf[Math.min(freqDataBuf.length - 1, Math.floor((b / barCount) * (freqDataBuf.length * 0.55)))] / 255)
                : (0.08 + 0.05 * Math.sin(ts * 0.002 + b));
              const len = 14 + binVal * 84 * (ar.sensitivity ?? 1) * (sp.scale || 1);
              ctx.strokeStyle = b % 2 === 0 ? (sp.color || '#d8b66a') : (sp.secondaryColor || '#f3dda4');
              ctx.lineWidth = 2.2;
              ctx.lineCap = 'round';
              ctx.beginPath();
              ctx.moveTo(cx + Math.cos(ang) * (pulseR * 0.85), cy + Math.sin(ang) * (pulseR * 0.85));
              ctx.lineTo(cx + Math.cos(ang) * (pulseR * 0.85 + len), cy + Math.sin(ang) * (pulseR * 0.85 + len));
              ctx.stroke();
            }
            ctx.restore();
            continue;
          }

          if (sp.kind === 'vocal-spectral-ribbons') {
            const vEnergy = effectiveStemEnergy('vocals', audio.midrange);
            const count = Math.min(8, Math.max(3, Math.round(entry.items.length * 0.45)));
            ctx.save();
            for (let r = 0; r < count; r++) {
              const baseY = cssH * (0.28 + (r / Math.max(1, count)) * 0.46);
              const phase = ts * 0.00052 * speedMult + r * 0.92;
              const amp = (14 + r * 4) * (0.45 + vEnergy * 1.45) * (sp.scale || 1);
              ctx.strokeStyle = r % 2 === 0
                ? (stemTelemetry.participantColor || sp.color || '#e6c278')
                : (sp.secondaryColor || '#f472b6');
              ctx.globalAlpha = Math.max(0.1, Math.min(0.54, (sp.opacity ?? 0.66) * (0.34 + vEnergy * 0.65)));
              ctx.lineWidth = 3 + r * 1.2 + vEnergy * 6;
              ctx.lineCap = 'round';
              ctx.beginPath();
              for (let s = 0; s <= 16; s++) {
                const x = (s / 16) * cssW;
                const y = baseY + Math.sin(s * 0.55 + phase) * amp;
                if (s === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            }
            ctx.restore();
            continue;
          }

          if (sp.kind === 'bass-geometry-pulse') {
            const bEnergy = effectiveStemEnergy('bass', audio.bass);
            const cx = cssW * 0.5;
            const cy = cssH * 0.5;
            const baseR = Math.min(cssW, cssH) * 0.24 * (sp.scale || 1) * (1 + bEnergy * 0.38);
            ctx.save();
            for (let k = 0; k < 3; k++) {
              const r = baseR * (0.62 + k * 0.34);
              const sides = 6;
              ctx.strokeStyle = k % 2 === 0 ? (sp.color || '#a78bfa') : (sp.secondaryColor || '#38bdf8');
              ctx.globalAlpha = Math.max(0.1, Math.min(0.55, (sp.opacity ?? 0.62) * (0.32 + bEnergy * 0.68)));
              ctx.lineWidth = 1.6 + bEnergy * 2.4;
              ctx.beginPath();
              for (let i = 0; i <= sides; i++) {
                const ang = (i / sides) * Math.PI * 2 + ts * 0.00016 * speedMult * (k % 2 === 0 ? 1 : -1);
                const px = cx + Math.cos(ang) * r;
                const py = cy + Math.sin(ang) * r;
                if (i === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
              }
              ctx.stroke();
            }
            ctx.restore();
            continue;
          }

          if (sp.kind === 'drum-transient-bloom') {
            const dEnergy = effectiveStemEnergy('drums', audio.transient);
            const cx = cssW * 0.5;
            const cy = cssH * 0.48;
            const pulseR = Math.min(cssW, cssH) * (0.14 + dEnergy * 0.32) * (sp.scale || 1);
            ctx.save();
            const g = ctx.createRadialGradient(cx, cy, pulseR * 0.05, cx, cy, pulseR * 1.45);
            g.addColorStop(0, sp.color || '#5eead4');
            g.addColorStop(0.5, sp.secondaryColor || '#f3dda4');
            g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g;
            ctx.globalAlpha = Math.max(0.06, Math.min(0.45, (sp.opacity ?? 0.58) * (0.2 + dEnergy * 0.8)));
            ctx.beginPath();
            ctx.arc(cx, cy, pulseR * 1.45, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            continue;
          }

          if (sp.kind === 'harmonic-chroma-field') {
            const oEnergy = effectiveStemEnergy('other', audio.treble);
            const orbs = Math.min(6, Math.max(3, Math.floor(entry.items.length / 4)));
            ctx.save();
            for (let b = 0; b < orbs; b++) {
              const ph = ts * 0.00028 * speedMult + b * 1.1;
              const ox = cssW * (0.5 + 0.32 * Math.sin(ph));
              const oy = cssH * (0.5 + 0.26 * Math.cos(ph * 0.8));
              const orad = Math.min(cssW, cssH) * (0.18 + (b % 3) * 0.05) * (1 + oEnergy * 0.3);
              const gr = ctx.createRadialGradient(ox, oy, 2, ox, oy, orad);
              gr.addColorStop(0, b % 2 === 0 ? (sp.color || '#d8b66a') : (sp.secondaryColor || '#7c5cff'));
              gr.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.fillStyle = gr;
              ctx.globalAlpha = Math.max(0.08, Math.min(0.42, (sp.opacity ?? 0.54) * (0.28 + oEnergy * 0.68)));
              ctx.beginPath();
              ctx.arc(ox, oy, orad, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
            continue;
          }

          for (const p of entry.items) {
            const pScale = 1 - (1 - p.depth) * (sp.depthParallax ?? 0.5);
            if (sp.kind === 'petals') {
              p.phase += dt * 1.6 * speedMult;
              p.rot += p.rotSpeed * speedMult * 60 * dt;
              p.x += (Math.sin(rad) * 34 + Math.sin(p.phase) * 24) * speedMult * pScale * dt;
              p.y += Math.cos(rad) * 52 * speedMult * p.vySeed * pScale * dt;
              if (p.y > cssH + 24) { p.y = -20; p.x = Math.random() * cssW; }
              if (p.x > cssW + 24) p.x = -20;
              if (p.x < -24) p.x = cssW + 20;

              ctx.save();
              ctx.translate(p.x, p.y);
              ctx.rotate(p.rot);
              ctx.globalAlpha = Math.max(0.05, Math.min(1, (sp.opacity ?? 0.72) * (0.45 + 0.55 * p.depth)));
              ctx.fillStyle = p.phase % 2 > 1 ? (sp.color || '#ffb7d5') : (sp.secondaryColor || '#ff7eb6');
              const sz = p.size * (0.85 + 0.25 * reactiveMult);
              ctx.beginPath();
              ctx.moveTo(0, -sz);
              ctx.bezierCurveTo(sz * 0.9, -sz * 0.65, sz * 0.85, sz * 0.75, 0, sz);
              ctx.bezierCurveTo(-sz * 0.85, sz * 0.75, -sz * 0.9, -sz * 0.65, 0, -sz);
              ctx.fill();
              ctx.restore();
            } else if (sp.kind === 'stars') {
              p.twinkle += dt * 1.8 * speedMult;
              p.y += 6 * speedMult * pScale * dt;
              p.x += 3 * speedMult * pScale * dt;
              if (p.y > cssH + 4) { p.y = -4; p.x = Math.random() * cssW; }
              if (p.x > cssW + 4) p.x = -4;

              const tw = 0.5 + 0.5 * Math.sin(p.twinkle);
              ctx.globalAlpha = Math.max(0.06, Math.min(1, (sp.opacity ?? 0.85) * (0.3 + 0.7 * tw) * p.depth));
              ctx.fillStyle = tw > 0.75 ? (sp.secondaryColor || '#8fbfff') : (sp.color || '#e8f1ff');
              const radStar = Math.max(0.6, (p.size * 0.22) * p.depth * (ar.enabled ? 0.95 + selectedBandVal * 0.45 : 1));
              ctx.beginPath();
              ctx.arc(p.x, p.y, radStar, 0, Math.PI * 2);
              ctx.fill();
            } else if (sp.kind === 'rain') {
              const streakLen = 14 + p.size * 2.6;
              const spd = 460 * speedMult * pScale * p.vySeed;
              p.x += Math.sin(rad) * spd * dt;
              p.y += Math.cos(rad) * spd * dt;
              if (p.y > cssH + streakLen) { p.y = -streakLen; p.x = Math.random() * cssW; }
              if (p.x > cssW + 30) p.x = -20;
              if (p.x < -30) p.x = cssW + 20;

              ctx.globalAlpha = Math.max(0.05, Math.min(0.95, (sp.opacity ?? 0.58) * p.depth));
              ctx.strokeStyle = sp.color || '#9cd8ff';
              ctx.lineWidth = Math.max(0.8, 1.35 * (sp.scale || 1) * p.depth);
              ctx.beginPath();
              ctx.moveTo(p.x, p.y);
              ctx.lineTo(p.x - Math.sin(rad) * streakLen, p.y - Math.cos(rad) * streakLen);
              ctx.stroke();
            } else if (sp.kind === 'snow') {
              p.phase += dt * 1.4 * speedMult;
              p.x += (Math.sin(rad) * 18 + Math.sin(p.phase) * 16) * speedMult * pScale * dt;
              p.y += Math.cos(rad) * 38 * speedMult * pScale * dt;
              if (p.y > cssH + 12) { p.y = -12; p.x = Math.random() * cssW; }
              if (p.x > cssW + 12) p.x = -12;

              ctx.globalAlpha = Math.max(0.08, Math.min(0.95, (sp.opacity ?? 0.72) * p.depth));
              ctx.fillStyle = sp.color || '#f4f8ff';
              ctx.beginPath();
              ctx.arc(p.x, p.y, Math.max(1.2, p.size * 0.36 * p.depth), 0, Math.PI * 2);
              ctx.fill();
            } else {
              // Ambient dust / generic particles
              p.phase += dt * 1.1 * speedMult;
              p.x += (Math.sin(rad) * 16 + Math.cos(p.phase) * 12) * speedMult * pScale * dt;
              p.y += (Math.cos(rad) * -18 + Math.sin(p.phase) * 10) * speedMult * pScale * dt;
              if (p.y < -16) { p.y = cssH + 14; p.x = Math.random() * cssW; }
              if (p.y > cssH + 16) p.y = -14;
              if (p.x > cssW + 16) p.x = -14;
              if (p.x < -16) p.x = cssW + 14;

              ctx.globalAlpha = Math.max(0.06, Math.min(0.9, (sp.opacity ?? 0.55) * p.depth * (0.75 + selectedBandVal * 0.45)));
              ctx.fillStyle = p.phase % 2 > 1 ? (sp.color || '#d8b66a') : (sp.secondaryColor || '#c8c8ce');
              ctx.beginPath();
              ctx.arc(p.x, p.y, Math.max(1.2, p.size * 0.42 * p.depth), 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
        ctx.restore();
      }
    }

    lastFrameCostMs = Math.round((performance.now() - workStart) * 100) / 100;
    const hasParticles = layersRuntime.length > 0;
    if (hasParticles || envCfg?.audioReactivity?.enabled) {
      rafId = requestAnimationFrame(stepAndRenderFrame);
    } else {
      rafId = null;
    }
  }

  function applyConfig(nextEnv, opts = {}) {
    if (typeof opts.safeMode === 'boolean') safeMode = opts.safeMode;
    envCfg = nextEnv && typeof nextEnv === 'object' ? nextEnv : { enabled: false, presetId: 'pure-oled' };
    syncRootAttributes();

    if (!isEnvironmentActive()) {
      stopLoopAndReleaseResources();
      return;
    }

    const root = ensureSceneRootDom();
    if (!root) return;
    syncBackgroundVisuals(root);

    const w = Math.max(320, window.innerWidth || 1280);
    const h = Math.max(240, window.innerHeight || 720);
    rebuildLayerParticles(w, h);

    const needsRaf = layersRuntime.length > 0 || Boolean(envCfg.audioReactivity?.enabled);
    if (needsRaf && !(envCfg.performance?.pauseWhenHidden !== false && isEffectivelyHidden())) {
      if (rafId === null) {
        rafId = requestAnimationFrame(stepAndRenderFrame);
      }
    } else if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
      if (isEnvironmentActive() && !isEffectivelyHidden()) {
        const cvs = root.querySelector('#rt-scene-canvas');
        if (cvs) {
          const ctx = cvs.getContext('2d');
          ctx?.clearRect(0, 0, cvs.width, cvs.height);
        }
      }
    }

    if (!resizeBound) {
      resizeBound = true;
      window.addEventListener('resize', () => {
        if (isEnvironmentActive()) {
          rebuildLayerParticles(Math.max(320, window.innerWidth || 1280), Math.max(240, window.innerHeight || 720));
        }
      }, { passive: true });
    }
    if (!visibilityBound) {
      visibilityBound = true;
      document.addEventListener('visibilitychange', applyVisibilitySuspension, { passive: true });
    }
    if (!mediaSubUnsub && window.__retuneMediaSession?.subscribe) {
      mediaSubUnsub = window.__retuneMediaSession.subscribe((snap) => {
        const nextArt = snap?.artworkUrl || '';
        if (nextArt !== currentArtworkUrl) {
          currentArtworkUrl = nextArt;
          if (isEnvironmentActive() && envCfg?.background?.type === 'artwork') {
            syncBackgroundVisuals(document.getElementById(ROOT_ID));
          }
        }
      });
    }
  }

  function getDiagnostics() {
    const active = isEnvironmentActive();
    const root = document.getElementById(ROOT_ID);
    const vid = root?.querySelector('#rt-scene-video');
    const cvs = root?.querySelector('#rt-scene-canvas');
    return {
      enabled: active,
      presetId: active ? (envCfg?.presetId || 'custom') : 'pure-oled',
      rafActive: rafId !== null,
      canvasCount: cvs ? 1 : 0,
      videoActive: Boolean(vid && vid.getAttribute('src') && !vid.paused),
      videoHasSrc: Boolean(vid && vid.getAttribute('src')),
      audioSubscribed: Boolean(active && envCfg?.audioReactivity?.enabled),
      activeLayers: layersRuntime.length,
      activeParticles: layersRuntime.reduce((s, l) => s + l.items.length, 0),
      lastFrameCostMs,
      droppedFrames,
      audioBand: { ...smoothedBand }
    };
  }

  window.__retuneSceneEngine = {
    version: 1,
    applyConfig,
    setHostVisible,
    setStemTelemetry,
    disable: () => applyConfig({ ...(envCfg || {}), enabled: false, presetId: 'pure-oled' }),
    getConfig: () => envCfg,
    getDiagnostics
  };
})();
