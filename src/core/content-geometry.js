(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RetuneContentGeometry = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  /**
   * Authoritative thresholds for CANVAS II Content Geometry Integrity.
   * Rejects zero/collapsed thumbnails, compressed Song Mix columns,
   * overflowing shelves, and undersized Playback Decks.
   */
  const GEOMETRY_THRESHOLDS = {
    squareCard: {
      minWidth: 140,
      minImgWidth: 120,
      minRatio: 0.88,
      maxRatio: 1.14
    },
    videoCard: {
      minWidth: 230,
      minImgWidth: 210,
      minRatio: 1.50,
      maxRatio: 1.98
    },
    songMixRow: {
      minWidthDesktop: 250,
      minWidthNarrow: 200,
      minHeight: 44
    },
    shelf: {
      edgeTolerancePx: 14,
      minUtilizationAdaptive: 0.65
    },
    deck: {
      minHeightComfortable: 72,
      minHeightCompact: 60
    }
  };

  function num(v, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  /**
   * Evaluate geometry of one visible provider shelf / grid section.
   *
   * @param {object} shelf
   * @param {object} ctx
   * @returns {{ violations: Array<object>, cardCount: number, rowCount: number }}
   */
  function evaluateShelfGeometry(shelf, ctx = {}) {
    const violations = [];
    if (!shelf || shelf.hidden === true) {
      return { violations, cardCount: 0, rowCount: 0 };
    }

    const frame = ctx.frame || {};
    const innerW = num(ctx.innerW, 1440);
    const contentWidthMode = String(ctx.contentWidthMode || 'adaptive');
    const shelfKind = String(shelf.kind || 'carousel');
    const title = String(shelf.title || shelf.tag || 'Shelf');
    const frameLeft = num(frame.left, 0);
    const frameRight = num(frame.right, innerW);
    const availableW = Math.max(0, num(frame.width, frameRight - frameLeft));

    const cards = Array.isArray(shelf.cards) ? shelf.cards.filter((c) => c && c.visible !== false) : [];
    const rows = Array.isArray(shelf.rows) ? shelf.rows.filter((r) => r && r.visible !== false) : [];
    const tol = GEOMETRY_THRESHOLDS.shelf.edgeTolerancePx;

    if (num(shelf.width, 0) > 0) {
      if (num(shelf.left, 0) < frameLeft - tol || num(shelf.right, 0) > frameRight + tol) {
        violations.push({
          code: 'CV2-004',
          severity: 'error',
          target: title,
          message: `Shelf "${title}" bounds [${Math.round(num(shelf.left))}, ${Math.round(num(shelf.right))}] overflow Canvas frame [${Math.round(frameLeft)}, ${Math.round(frameRight)}]`
        });
      }
      if (
        availableW >= 720 &&
        (contentWidthMode === 'adaptive' || contentWidthMode === 'wide') &&
        shelf.skipUtilization !== true &&
        (num(shelf.width) / availableW) < GEOMETRY_THRESHOLDS.shelf.minUtilizationAdaptive
      ) {
        violations.push({
          code: 'CV2-004',
          severity: 'error',
          target: title,
          message: `Shelf "${title}" width ${Math.round(num(shelf.width))}px under-utilizes Canvas frame (${Math.round((num(shelf.width) / availableW) * 100)}% < 65%)`
        });
      }
    }

    if (shelf.expectItems !== false && cards.length === 0 && rows.length === 0 && num(shelf.declaredItemCount, 0) > 0) {
      violations.push({
        code: 'CV2-003',
        severity: 'error',
        target: title,
        message: `Shelf "${title}" rendered zero visible cards or rows despite ${num(shelf.declaredItemCount)} items`
      });
    }

    for (let i = 0; i < cards.length; i += 1) {
      const card = cards[i];
      const w = num(card.w, 0);
      const imgW = num(card.imgW, 0);
      const imgH = num(card.imgH, 0);
      const isVideo = Boolean(
        card.isVideo ||
        card.aspect === '16:9' ||
        String(card.aspectRatio || '').includes('RECTANGLE') ||
        String(card.aspectRatio || '').includes('16_9')
      );

      if (w <= 0 || imgW <= 0 || imgH <= 0) {
        violations.push({
          code: isVideo ? 'CV2-001' : 'CV2-003',
          severity: 'error',
          target: `${title} card[${i}]`,
          message: `Card collapsed in "${title}" (w=${Math.round(w)}, img=${Math.round(imgW)}x${Math.round(imgH)})`
        });
        continue;
      }

      const ratio = imgW / imgH;
      if (isVideo) {
        const minW = availableW < 700 ? 180 : GEOMETRY_THRESHOLDS.videoCard.minWidth;
        const minImgW = availableW < 700 ? 165 : GEOMETRY_THRESHOLDS.videoCard.minImgWidth;
        if (w < minW || imgW < minImgW) {
          violations.push({
            code: 'CV2-001',
            severity: 'error',
            target: `${title} videoCard[${i}]`,
            message: `16:9 video card compressed in "${title}" (w=${Math.round(w)}px, imgW=${Math.round(imgW)}px)`
          });
        } else if (ratio < GEOMETRY_THRESHOLDS.videoCard.minRatio || ratio > GEOMETRY_THRESHOLDS.videoCard.maxRatio) {
          violations.push({
            code: 'CV2-001',
            severity: 'error',
            target: `${title} videoCard[${i}]`,
            message: `Video thumbnail aspect ratio distorted in "${title}" (${ratio.toFixed(2)}, expected 16:9)`
          });
        }
      } else {
        const minW = availableW < 700 ? 116 : GEOMETRY_THRESHOLDS.squareCard.minWidth;
        const minImgW = availableW < 700 ? 104 : GEOMETRY_THRESHOLDS.squareCard.minImgWidth;
        if (w < minW || imgW < minImgW) {
          violations.push({
            code: 'CV2-003',
            severity: 'error',
            target: `${title} squareCard[${i}]`,
            message: `Square card compressed in "${title}" (w=${Math.round(w)}px, imgW=${Math.round(imgW)}px)`
          });
        } else if (ratio < GEOMETRY_THRESHOLDS.squareCard.minRatio || ratio > GEOMETRY_THRESHOLDS.squareCard.maxRatio) {
          violations.push({
            code: 'CV2-003',
            severity: 'error',
            target: `${title} squareCard[${i}]`,
            message: `Square thumbnail aspect ratio distorted in "${title}" (${ratio.toFixed(2)}, expected 1:1)`
          });
        }
      }
    }

    const isNarrow = innerW < 960 || availableW < 620;
    const minRowW = isNarrow ? GEOMETRY_THRESHOLDS.songMixRow.minWidthNarrow : GEOMETRY_THRESHOLDS.songMixRow.minWidthDesktop;
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const w = num(row.w, 0);
      const h = num(row.h, 0);
      if (w < minRowW || h < GEOMETRY_THRESHOLDS.songMixRow.minHeight) {
        violations.push({
          code: 'CV2-002',
          severity: 'error',
          target: `${title} row[${i}]`,
          message: `Track/Song Mix row compressed in "${title}" (${Math.round(w)}x${Math.round(h)}px, min ${minRowW}x${GEOMETRY_THRESHOLDS.songMixRow.minHeight})`
        });
      }
    }

    void shelfKind;
    return { violations, cardCount: cards.length, rowCount: rows.length };
  }

  /**
   * Evaluate complete Retune Canvas page geometry snapshot.
   *
   * @param {object} snapshot
   * @returns {{ ok: boolean, violations: Array<object>, checkedShelves: number, summary: object }}
   */
  function parseBgAlpha(bgStr) {
    const s = String(bgStr || '').trim().toLowerCase();
    if (!s || s === 'transparent') return 0;
    const rgbaMatch = s.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/);
    if (rgbaMatch) return num(rgbaMatch[1], 1);
    if (s.startsWith('rgb(') || s.startsWith('#')) return 1;
    return 1;
  }

  /**
   * Verify true visual accessibility of a UI region/control — beyond bounding-box geometry.
   * Rejects elements that are hidden via display/visibility/opacity, clipped by ancestors,
   * off-viewport, pointer-events: none, missed by hit-testing, or painted over by an opaque
   * higher-z overlay even if that overlay has pointer-events: none (e.g., Canvas bottom mask).
   *
   * @param {object} probe
   * @returns {{ ok: boolean, violations: Array<object> }}
   */
  function evaluateElementVisibility(probe) {
    const p = probe && typeof probe === 'object' ? probe : {};
    const target = String(p.target || 'element');
    const violations = [];

    if (p.exists === false || !p.rect) {
      violations.push({
        code: 'CV2-P0-MISSING',
        severity: 'error',
        target,
        message: `${target} is missing from the DOM`
      });
      return { ok: false, violations };
    }

    const r = p.rect;
    const w = num(r.width, 0);
    const h = num(r.height, 0);
    const l = num(r.left, 0);
    const t = num(r.top, 0);
    const rEdge = num(r.right, l + w);
    const bEdge = num(r.bottom, t + h);

    if (w <= 0 || h <= 0) {
      violations.push({
        code: 'CV2-P0-COLLAPSED',
        severity: 'error',
        target,
        message: `${target} has zero rendered dimensions (${Math.round(w)}x${Math.round(h)})`
      });
    }

    if (p.display === 'none' || p.visibility === 'hidden' || p.visibility === 'collapse') {
      violations.push({
        code: 'CV2-P0-HIDDEN',
        severity: 'error',
        target,
        message: `${target} is hidden (display=${p.display}, visibility=${p.visibility})`
      });
    }

    if (p.effectiveOpacity !== undefined && num(p.effectiveOpacity, 1) <= 0.1) {
      violations.push({
        code: 'CV2-P0-TRANSPARENT',
        severity: 'error',
        target,
        message: `${target} has near-zero effective opacity (${p.effectiveOpacity})`
      });
    }

    if (p.ancestorClipped === true) {
      violations.push({
        code: 'CV2-P0-CLIPPED',
        severity: 'error',
        target,
        message: `${target} is clipped by an ancestor container`
      });
    }

    const vpW = num(p.viewportW, 1440);
    const vpH = num(p.viewportH, 900);
    const ixW = Math.max(0, Math.min(rEdge, vpW) - Math.max(l, 0));
    const ixH = Math.max(0, Math.min(bEdge, vpH) - Math.max(t, 0));
    const visibleRatio = (w * h) > 0 ? (ixW * ixH) / (w * h) : 0;
    if (visibleRatio < 0.85) {
      violations.push({
        code: 'CV2-P0-OFFSCREEN',
        severity: 'error',
        target,
        message: `${target} is outside or clipped by viewport (visibleRatio=${visibleRatio.toFixed(2)})`
      });
    }

    if (p.pointerEvents === 'none') {
      violations.push({
        code: 'CV2-P0-NO-POINTER',
        severity: 'error',
        target,
        message: `${target} has pointer-events: none`
      });
    }

    if (p.hitMatches === false) {
      violations.push({
        code: 'CV2-P0-HIT-FAILED',
        severity: 'error',
        target,
        message: `${target} failed elementFromPoint() hit-testing (actualHit=${p.actualHit || 'none'})`
      });
    }

    const targetZ = p.zIndex === 'auto' || p.zIndex === undefined ? 0 : num(p.zIndex, 0);
    const targetArea = Math.max(1, w * h);
    const overlays = Array.isArray(p.overlays) ? p.overlays : [];
    for (const ov of overlays) {
      if (!ov || !ov.rect) continue;
      if (ov.display === 'none' || ov.visibility === 'hidden') continue;
      if (ov.opacity !== undefined && num(ov.opacity, 1) <= 0.05) continue;
      const alpha = ov.hasOpaqueBackground === true ? 1 : parseBgAlpha(ov.bgColor);
      if (alpha <= 0.05) continue;
      const ovZ = ov.zIndex === 'auto' || ov.zIndex === undefined ? 0 : num(ov.zIndex, 0);
      const paintsAbove = ovZ > targetZ || (ovZ === targetZ && ov.paintOrderAbove === true);
      if (!paintsAbove) continue;

      const or = ov.rect;
      const ol = num(or.left, 0);
      const ot = num(or.top, 0);
      const oRight = num(or.right, ol + num(or.width, 0));
      const oBottom = num(or.bottom, ot + num(or.height, 0));
      const ox = Math.max(0, Math.min(rEdge, oRight) - Math.max(l, ol));
      const oy = Math.max(0, Math.min(bEdge, oBottom) - Math.max(t, ot));
      const coverRatio = (ox * oy) / targetArea;
      if (coverRatio > 0.1) {
        violations.push({
          code: 'CV2-P0-OCCLUDED',
          severity: 'error',
          target,
          message: `${target} (z=${targetZ}) is visually occluded (${Math.round(coverRatio * 100)}%) by opaque overlay ${ov.id || ov.tag || 'overlay'} (z=${ovZ}, bg=${ov.bgColor || 'opaque'}, pointerEvents=${ov.pointerEvents || 'auto'})`
        });
      }
    }

    return { ok: violations.length === 0, violations };
  }

  function evaluatePageGeometry(snapshot) {
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
    const violations = [];
    const innerW = num(snap.innerW, 1440);
    const frame = snap.frame || {};
    const deck = snap.deck || null;
    const rail = snap.rail || null;
    const deckDensity = String(snap.deckDensity || 'comfortable');

    if (snap.horizontalOverflow === true) {
      violations.push({
        code: 'VIEWPORT-OVERFLOW',
        severity: 'error',
        target: 'documentElement',
        message: 'Horizontal document overflow detected on Canvas page'
      });
    }

    if (deck) {
      const minDeckH = deckDensity === 'compact'
        ? GEOMETRY_THRESHOLDS.deck.minHeightCompact
        : GEOMETRY_THRESHOLDS.deck.minHeightComfortable;
      if (num(deck.height, 0) < minDeckH) {
        violations.push({
          code: 'CV2-005',
          severity: 'error',
          target: 'deck',
          message: `Playback Deck height ${Math.round(num(deck.height))}px is undersized (min ${minDeckH}px)`
        });
      }
      if (rail && num(rail.width, 0) > 0 && deck.deckAfterRail === false) {
        violations.push({
          code: 'CV2-005',
          severity: 'error',
          target: 'deck',
          message: `Playback Deck overlaps Navigation Rail (deckLeft=${Math.round(num(deck.left))}, railRight=${Math.round(num(rail.right))})`
        });
      }
    }

    if (snap.deckVisibility) {
      const visEval = evaluateElementVisibility({
        target: '#retune-sovereign-deck',
        viewportW: innerW,
        viewportH: num(snap.innerHeight, 900),
        ...snap.deckVisibility
      });
      if (!visEval.ok) violations.push(...visEval.violations);
    }

    const shelves = Array.isArray(snap.shelves) ? snap.shelves : [];
    let totalCards = 0;
    let totalRows = 0;
    for (let i = 0; i < shelves.length; i += 1) {
      const res = evaluateShelfGeometry(shelves[i], {
        innerW,
        frame,
        contentWidthMode: snap.contentWidthMode || 'adaptive'
      });
      totalCards += res.cardCount;
      totalRows += res.rowCount;
      if (res.violations.length) {
        violations.push(...res.violations);
      }
    }

    return {
      ok: violations.length === 0,
      violations,
      checkedShelves: shelves.length,
      summary: {
        innerW,
        frameWidth: num(frame.width, 0),
        totalCards,
        totalRows,
        violationCount: violations.length
      }
    };
  }

  /**
   * Verify Surface Integrity Contract (SIG-001):
   * Ensures active Canvas scroll/content surfaces genuinely own rounded clipping
   * and stay strictly inside the Canvas surface boundary without blocking legitimate
   * overlays or introducing opaque deck masks.
   *
   * @param {object} probe
   * @returns {{ ok: boolean, violations: Array<object> }}
   */
  function evaluateSurfaceIntegrity(probe) {
    const p = probe && typeof probe === 'object' ? probe : {};
    const violations = [];
    const tol = num(p.tolerancePx, 2);
    const frame = p.frameRect || null;
    const content = p.contentRect || null;
    const expectedRadius = Math.max(0, num(p.expectedRadiusPx, 14));

    if (p.hasBottomMask === true) {
      violations.push({
        code: 'SIG-001-MASK',
        severity: 'error',
        target: '#retune-canvas-bottom-mask',
        message: 'Forbidden opaque #retune-canvas-bottom-mask detected (violates P0 Deck visibility)'
      });
    }

    if (!frame || num(frame.width, 0) <= 0 || num(frame.height, 0) <= 0) {
      violations.push({
        code: 'SIG-001-FRAME',
        severity: 'error',
        target: '#retune-canvas-surface-frame',
        message: 'Canvas surface frame is missing or has zero dimensions'
      });
      return { ok: false, violations };
    }

    if (!content || num(content.width, 0) <= 0 || num(content.height, 0) <= 0) {
      violations.push({
        code: 'SIG-001-CONTENT',
        severity: 'error',
        target: 'contentContainer',
        message: 'Active Canvas content container is missing or collapsed'
      });
      return { ok: false, violations };
    }

    if (
      num(content.left, 0) < num(frame.left, 0) - tol ||
      num(content.right, 0) > num(frame.right, 0) + tol ||
      num(content.top, 0) < num(frame.top, 0) - tol ||
      num(content.bottom, 0) > num(frame.bottom, 0) + tol
    ) {
      violations.push({
        code: 'SIG-001-BOUNDS',
        severity: 'error',
        target: 'contentContainer',
        message: `Content bounds [${Math.round(content.left)},${Math.round(content.top)},${Math.round(content.right)},${Math.round(content.bottom)}] exceed Canvas frame [${Math.round(frame.left)},${Math.round(frame.top)},${Math.round(frame.right)},${Math.round(frame.bottom)}]`
      });
    }

    const overflowY = String(p.contentOverflowY || '').toLowerCase();
    const overflowX = String(p.contentOverflowX || '').toLowerCase();
    if (!['auto', 'scroll', 'hidden', 'clip'].includes(overflowY)) {
      violations.push({
        code: 'SIG-001-SCROLL-CLIP',
        severity: 'error',
        target: 'contentContainer',
        message: `Content container must clip vertically (overflowY=${overflowY || 'unset'})`
      });
    }
    if (!['hidden', 'clip'].includes(overflowX)) {
      violations.push({
        code: 'SIG-001-X-CLIP',
        severity: 'error',
        target: 'contentContainer',
        message: `Content container must clip horizontally (overflowX=${overflowX || 'unset'})`
      });
    }

    if (expectedRadius > 0) {
      const bl = num(p.borderBottomLeftRadiusPx, 0);
      const br = num(p.borderBottomRightRadiusPx, 0);
      const minExpected = Math.max(0, expectedRadius - 2);
      if (bl < minExpected || br < minExpected) {
        violations.push({
          code: 'SIG-001-RADIUS',
          severity: 'error',
          target: 'contentContainer',
          message: `Bottom corner radii (${bl}px, ${br}px) do not match Canvas radius (${expectedRadius}px)`
        });
      }
      if (p.hasClipPath === false) {
        violations.push({
          code: 'SIG-001-CLIP-PATH',
          severity: 'error',
          target: 'contentContainer',
          message: 'Rounded clip-path guard missing on Canvas content container'
        });
      }
    }

    if (p.navBarOverflowY === 'hidden' || p.navBarOverflowX === 'hidden') {
      violations.push({
        code: 'SIG-001-OVERLAY-CLIP',
        severity: 'error',
        target: 'ytmusic-nav-bar',
        message: 'ytmusic-nav-bar must preserve overflow: visible so Search suggestions can escape freely'
      });
    }

    return { ok: violations.length === 0, violations };
  }

  /**
   * Detect pixels painted strictly outside the rounded quarter-circle arc at each
   * Canvas corner. Expects BGRA buffer (as returned by Electron nativeImage.toBitmap()).
   *
   * @param {object} opts
   * @returns {{ ok: boolean, corners: object, totalEscaped: number }}
   */
  function evaluateCornerPixelEscape(opts) {
    const {
      bitmap,
      width,
      height,
      frameRect,
      radiusPx = 14,
      scaleX = 1,
      scaleY = 1,
      backdropRgb = { r: 4, g: 4, b: 6 },
      colorDeltaThreshold = 32
    } = opts || {};

    if (!bitmap || !width || !height || !frameRect) {
      return { ok: false, corners: {}, totalEscaped: -1, reason: 'Missing bitmap or frameRect' };
    }

    const rCss = Math.max(0, num(radiusPx, 0));
    if (rCss < 4) {
      return { ok: true, corners: { skippedZeroRadius: true }, totalEscaped: 0 };
    }

    const rPxX = rCss * scaleX;
    const rPxY = rCss * scaleY;
    const fx0 = Math.round(frameRect.left * scaleX);
    const fy0 = Math.round(frameRect.top * scaleY);
    const fx1 = Math.round(frameRect.right * scaleX);
    const fy1 = Math.round(frameRect.bottom * scaleY);

    const checkCorner = (name, cx, cy, sx0, sy0, sx1, sy1) => {
      let sampled = 0;
      let escaped = 0;
      const clampedX0 = Math.max(0, Math.floor(sx0));
      const clampedY0 = Math.max(0, Math.floor(sy0));
      const clampedX1 = Math.min(width - 1, Math.ceil(sx1));
      const clampedY1 = Math.min(height - 1, Math.ceil(sy1));
      for (let y = clampedY0; y <= clampedY1; y += 1) {
        for (let x = clampedX0; x <= clampedX1; x += 1) {
          const dx = (x - cx) / Math.max(1, rPxX);
          const dy = (y - cy) / Math.max(1, rPxY);
          const distNorm = Math.hypot(dx, dy);
          // Sample strictly in the outer corner triangle well outside the 1px anti-aliased border ring
          if (distNorm <= 1.0 + (2.5 / Math.max(4, Math.min(rPxX, rPxY)))) continue;
          const idx = (y * width + x) * 4;
          const b = bitmap[idx];
          const g = bitmap[idx + 1];
          const r = bitmap[idx + 2];
          sampled += 1;
          const delta = Math.max(
            Math.abs(r - backdropRgb.r),
            Math.abs(g - backdropRgb.g),
            Math.abs(b - backdropRgb.b)
          );
          if (delta > colorDeltaThreshold) {
            escaped += 1;
          }
        }
      }
      return { name, sampled, escaped, ok: sampled > 0 && escaped === 0 };
    };

    const tl = checkCorner('top-left', fx0 + rPxX, fy0 + rPxY, fx0, fy0, fx0 + rPxX, fy0 + rPxY);
    const tr = checkCorner('top-right', fx1 - rPxX, fy0 + rPxY, fx1 - rPxX, fy0, fx1, fy0 + rPxY);
    const bl = checkCorner('bottom-left', fx0 + rPxX, fy1 - rPxY, fx0, fy1 - rPxY, fx0 + rPxX, fy1);
    const br = checkCorner('bottom-right', fx1 - rPxX, fy1 - rPxY, fx1 - rPxX, fy1 - rPxY, fx1, fy1);

    const totalEscaped = tl.escaped + tr.escaped + bl.escaped + br.escaped;
    return {
      ok: tl.ok && tr.ok && bl.ok && br.ok && totalEscaped === 0,
      corners: { tl, tr, bl, br },
      totalEscaped
    };
  }

  /**
   * Evaluate Control Geometry Integrity (SIG-006):
   * Verifies related controls (e.g. Play All + carousel prev/next arrows) share coherent
   * vertical centerlines, height consistency, gap clearance, and minimum hit targets.
   *
   * @param {object} probe
   * @returns {{ ok: boolean, violations: Array<object>, metrics: object }}
   */
  function evaluateControlGeometry(probe) {
    const p = probe && typeof probe === 'object' ? probe : {};
    const groupName = String(p.groupName || 'shelf-controls');
    const controls = Array.isArray(p.controls) ? p.controls.filter((c) => c && c.rect) : [];
    const maxCenterDeltaPx = num(p.maxCenterDeltaPx, 2);
    const maxHeightDeltaPx = num(p.maxHeightDeltaPx, 4);
    const minHitPx = num(p.minHitPx, 30);
    const minGapPx = num(p.minGapPx, 4);
    const violations = [];

    if (controls.length < 2) {
      return { ok: true, violations, metrics: { count: controls.length, centerSpanPx: 0 } };
    }

    const centers = controls.map((c) => num(c.rect.top) + num(c.rect.height) / 2);
    const heights = controls.map((c) => num(c.rect.height));
    const minCy = Math.min(...centers);
    const maxCy = Math.max(...centers);
    const centerSpanPx = Math.round((maxCy - minCy) * 10) / 10;
    const heightSpanPx = Math.round((Math.max(...heights) - Math.min(...heights)) * 10) / 10;

    if (centerSpanPx > maxCenterDeltaPx) {
      violations.push({
        code: 'SIG-006-CENTERLINE',
        severity: 'error',
        target: groupName,
        message: `${groupName} vertical centerline spread ${centerSpanPx}px exceeds ${maxCenterDeltaPx}px`
      });
    }
    if (heightSpanPx > maxHeightDeltaPx) {
      violations.push({
        code: 'SIG-006-HEIGHT',
        severity: 'error',
        target: groupName,
        message: `${groupName} control height variance ${heightSpanPx}px exceeds ${maxHeightDeltaPx}px`
      });
    }

    const sorted = controls.slice().sort((a, b) => num(a.rect.left) - num(b.rect.left));
    let minObservedGap = Infinity;
    for (let i = 0; i < sorted.length; i += 1) {
      const c = sorted[i];
      if (num(c.rect.height) < minHitPx || num(c.rect.width) < minHitPx) {
        violations.push({
          code: 'SIG-006-HIT-TARGET',
          severity: 'error',
          target: c.name || `${groupName}[${i}]`,
          message: `Control ${c.name || i} hit area ${Math.round(c.rect.width)}x${Math.round(c.rect.height)}px below ${minHitPx}px`
        });
      }
      if (i > 0) {
        const prev = sorted[i - 1];
        const gap = num(c.rect.left) - num(prev.rect.right);
        if (gap < minObservedGap) minObservedGap = gap;
        if (gap < minGapPx) {
          violations.push({
            code: 'SIG-006-OVERLAP',
            severity: 'error',
            target: groupName,
            message: `Controls "${prev.name || i - 1}" and "${c.name || i}" gap ${Math.round(gap)}px < ${minGapPx}px`
          });
        }
      }
    }

    return {
      ok: violations.length === 0,
      violations,
      metrics: {
        count: controls.length,
        centerSpanPx,
        heightSpanPx,
        minGapPx: Number.isFinite(minObservedGap) ? Math.round(minObservedGap) : null
      }
    };
  }

  return {
    GEOMETRY_THRESHOLDS,
    evaluateShelfGeometry,
    evaluateElementVisibility,
    evaluatePageGeometry,
    evaluateSurfaceIntegrity,
    evaluateCornerPixelEscape,
    evaluateControlGeometry
  };
});
