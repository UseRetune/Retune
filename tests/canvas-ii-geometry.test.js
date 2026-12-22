'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  GEOMETRY_THRESHOLDS,
  evaluateShelfGeometry,
  evaluateElementVisibility,
  evaluatePageGeometry
} = require('../src/core/content-geometry');
const os = require('node:os');
const { ProfileManager } = require('../src/core/profile-manager');
const {
  makeDefaultStudioLayout,
  normalizeStudioLayout
} = require('../src/core/layout-schema');

const ROOT = path.resolve(__dirname, '..');

test('evaluatePageGeometry rejects collapsed Music Video cards, compressed Song Mixes, shelf overflow, and undersized Deck', () => {
  // Exact regression profile observed on live YTM during CANVAS v1 evaluation
  const badCanvasV1Snapshot = {
    innerW: 1440,
    horizontalOverflow: false,
    contentWidthMode: 'adaptive',
    deckDensity: 'comfortable',
    rail: { left: 0, right: 72, width: 72 },
    frame: { left: 82, right: 1430, width: 1348 },
    deck: { left: 82, right: 1430, height: 64, deckAfterRail: true },
    shelves: [
      {
        title: 'All hits · New releases',
        left: 114,
        right: 1560,
        width: 1446,
        declaredItemCount: 8,
        cards: [
          { w: 0, imgW: 0, imgH: 0, aspect: '1:1' },
          { w: 0, imgW: 0, imgH: 0, aspect: '16:9', isVideo: true }
        ],
        rows: []
      },
      {
        title: 'Song mixes',
        left: 114,
        right: 1398,
        width: 1284,
        declaredItemCount: 4,
        cards: [],
        rows: [
          { w: 129, h: 52 },
          { w: 129, h: 52 }
        ]
      }
    ]
  };

  const report = evaluatePageGeometry(badCanvasV1Snapshot);
  assert.equal(report.ok, false);
  const codes = new Set(report.violations.map((v) => v.code));
  assert.equal(codes.has('CV2-001'), true);
  assert.equal(codes.has('CV2-002'), true);
  assert.equal(codes.has('CV2-003'), true);
  assert.equal(codes.has('CV2-004'), true);
  assert.equal(codes.has('CV2-005'), true);
});

test('evaluatePageGeometry passes healthy CANVAS II geometries across 1280, 1440, 1920, 2560, and 3840 4K', () => {
  const resolutions = [
    { vw: 1280, frameW: 1188, shelfW: 1124, sqW: 173, vidW: 362, rowW: 362, deckH: 92 },
    { vw: 1440, frameW: 1348, shelfW: 1284, sqW: 199, vidW: 416, rowW: 416, deckH: 92 },
    { vw: 1440, frameW: 1176, shelfW: 1112, sqW: 208, vidW: 358, rowW: 538, deckH: 92 },
    { vw: 1920, frameW: 1828, shelfW: 1764, sqW: 236, vidW: 427, rowW: 540, deckH: 92 },
    { vw: 2560, frameW: 2468, shelfW: 2392, sqW: 252, vidW: 430, rowW: 540, deckH: 96 },
    { vw: 3840, frameW: 3748, shelfW: 2880, sqW: 252, vidW: 430, rowW: 540, deckH: 96 }
  ];

  for (const r of resolutions) {
    const left = r.vw - r.frameW - 10;
    const shelfLeft = left + Math.round((r.frameW - r.shelfW) / 2);
    const snap = {
      innerW: r.vw,
      horizontalOverflow: false,
      contentWidthMode: 'adaptive',
      deckDensity: 'comfortable',
      rail: { left: 0, right: left - 10, width: left - 10 },
      frame: { left, right: left + r.frameW, width: r.frameW },
      deck: { left, right: left + r.frameW, height: r.deckH, deckAfterRail: true },
      shelves: [
        {
          title: 'Mixed Albums',
          left: shelfLeft,
          right: shelfLeft + r.shelfW,
          width: r.shelfW,
          declaredItemCount: 5,
          cards: Array.from({ length: 5 }, () => ({ w: r.sqW, imgW: r.sqW, imgH: r.sqW, aspect: '1:1' }))
        },
        {
          title: 'Music Videos',
          left: shelfLeft,
          right: shelfLeft + r.shelfW,
          width: r.shelfW,
          declaredItemCount: 4,
          cards: Array.from({ length: 4 }, () => ({
            w: r.vidW,
            imgW: r.vidW,
            imgH: Math.round(r.vidW * (9 / 16)),
            aspect: '16:9',
            isVideo: true
          }))
        },
        {
          title: 'Song Mixes',
          left: shelfLeft,
          right: shelfLeft + r.shelfW,
          width: r.shelfW,
          declaredItemCount: 4,
          rows: Array.from({ length: 4 }, () => ({ w: r.rowW, h: 56 }))
        }
      ]
    };

    const report = evaluatePageGeometry(snap);
    assert.equal(report.ok, true, `Expected valid geometry at ${r.vw}px: ${JSON.stringify(report.violations)}`);
  }

  // Distorted video aspect ratio triggers CV2-001
  const distorted = evaluateShelfGeometry({
    title: 'New music videos',
    left: 114,
    right: 1398,
    width: 1284,
    cards: [{ w: 280, imgW: 280, imgH: 280, isVideo: true }]
  }, { innerW: 1440, frame: { left: 82, right: 1430, width: 1348 }, contentWidthMode: 'adaptive' });
  assert.equal(distorted.violations.some((v) => v.code === 'CV2-001'), true);
});

test('CANVAS II schema defaults, concrete pixel CSS contract, and non-destructive corner art suppression', () => {
  const def = makeDefaultStudioLayout();
  assert.equal(def.canvas.deckHeightPx, 92);
  assert.equal(def.canvas.artworkMode, 'integrated');

  const norm = normalizeStudioLayout({ canvas: { deckHeightPx: 140, artworkMode: 'floating-pill' } });
  assert.equal(norm.canvas.deckHeightPx, 116);
  assert.equal(norm.canvas.artworkMode, 'floating-pill');

  const layoutsCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');
  const presCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation.css'), 'utf8');
  const mediaCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-media-design.css'), 'utf8');
  const presJs = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation-engine.js'), 'utf8');

  // Verify Canvas CSS uses concrete pixel vars instead of % inside --ytmusic-content-width
  const canvasSection = layoutsCss.slice(0, layoutsCss.indexOf('2. YOUTUBE MUSIC — LIBRARY-CENTRIC'));
  assert.match(canvasSection, /--ytmusic-content-width:\s*var\(--rt-canvas-content-w/);
  assert.doesNotMatch(canvasSection, /--ytmusic-content-width:[^;]*%/);
  assert.match(canvasSection, /--rt-card-video-w/);
  assert.match(canvasSection, /--rt-songmix-col-w/);

  // Verify Presentation Engine v4/v5/v6 & Deck volume/reflow integration
  assert.match(presJs, /version:\s*(?:4|5|6)/);
  assert.match(presJs, /notifyProviderReflow/);
  assert.match(presJs, /--rt-canvas-content-w/);
  assert.match(presJs, /--rt-vol-pct/);
  assert.match(presCss, /#retune-floating-art-pill/);

  // Verify Corner artwork uses off-screen suppression rather than 1px WebRTC crush
  const cornerIdx = mediaCss.indexOf('[data-retune-corner-art="hidden"]');
  const cornerBlock = mediaCss.slice(cornerIdx);
  assert.match(cornerBlock, /left:\s*-9999px/);
  assert.doesNotMatch(cornerBlock, /width:\s*1px/);
  assert.ok(GEOMETRY_THRESHOLDS.videoCard.minWidth >= 230);
});

test('P0 Recovery: evaluateElementVisibility catches opaque mask occlusion despite hitMatches=true, and fixes stacking/native-theme/corner-art contracts', () => {
  // Exact reproduction of Owner P0 failure: Deck at z=38 occluded by solid black bottom-mask (z=480, pointer-events: none)
  const occludedProbe = evaluateElementVisibility({
    target: '#retune-sovereign-deck',
    exists: true,
    rect: { left: 15, top: 781, right: 1423, bottom: 859, width: 1408, height: 78 },
    display: 'grid',
    visibility: 'visible',
    effectiveOpacity: 1,
    pointerEvents: 'auto',
    zIndex: '38',
    hitMatches: true,
    viewportW: 1440,
    viewportH: 900,
    overlays: [
      {
        id: '#retune-canvas-bottom-mask',
        rect: { left: 265, top: 760, right: 1430, bottom: 858, width: 1165, height: 98 },
        display: 'block',
        visibility: 'visible',
        opacity: 1,
        bgColor: 'rgb(0, 0, 0)',
        pointerEvents: 'none',
        zIndex: '480'
      }
    ]
  });
  assert.equal(occludedProbe.ok, false);
  assert.equal(occludedProbe.violations.some((v) => v.code === 'CV2-P0-OCCLUDED'), true);

  // Recovered state: Deck at z=510 sits strictly above mask (z=480) and is unoccluded
  const recoveredProbe = evaluateElementVisibility({
    target: '#retune-sovereign-deck',
    exists: true,
    rect: { left: 265, top: 770, right: 1430, bottom: 848, width: 1165, height: 78 },
    display: 'grid',
    visibility: 'visible',
    effectiveOpacity: 1,
    pointerEvents: 'auto',
    zIndex: '510',
    hitMatches: true,
    viewportW: 1440,
    viewportH: 900,
    overlays: [
      {
        id: '#retune-canvas-bottom-mask',
        rect: { left: 265, top: 760, right: 1430, bottom: 858, width: 1165, height: 98 },
        display: 'block',
        visibility: 'visible',
        opacity: 1,
        bgColor: 'rgb(0, 0, 0)',
        pointerEvents: 'none',
        zIndex: '480'
      }
    ]
  });
  assert.equal(recoveredProbe.ok, true);

  // Verify CSS & Runtime recovery invariants
  const layoutsCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');
  const presCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation.css'), 'utf8');
  const mediaCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-media-design.css'), 'utf8');
  const runtimeJs = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-runtime.js'), 'utf8');
  const presJs = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation-engine.js'), 'utf8');

  assert.match(layoutsCss, /\[data-retune-region-dock="bottom"\]:not\(#retune-sovereign-deck\)/);
  assert.match(presCss, /html\[data-retune-canvas-active="true"\] #retune-sovereign-deck[\s\S]*?z-index:\s*510\s*!important/);
  assert.match(presCss, /#retune-deck-recovery-pill/);
  assert.match(presJs, /ensureDeckRecoveryPillDom/);
  assert.doesNotMatch(runtimeJs, /isModernYtm[\s\S]{0,160}state\.themeMode !== 'native'/);
  assert.match(mediaCss, /html\[data-retune-canvas-active="true"\]\[data-retune-corner-art="hidden"\]/);
  assert.match(mediaCss, /html\[data-retune-canvas-active="true"\]\[data-retune-corner-art="visible"\]/);
});

test('ProfileManager non-destructively reconciles migrated Studio regions, deckHeightPx, and artworkMode vs showYtmCornerArt', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-p0-prof-'));
  try {
    const seedPath = path.join(tmp, 'retune-profiles.json');
    fs.writeFileSync(seedPath, JSON.stringify({
      schema: 'retune.profiles-store.v1',
      activeByApp: { 'youtube-music': 'youtube-music-default' },
      profiles: [
        {
          schema: 'retune.profile.v1',
          id: 'youtube-music-default',
          targetAppId: 'youtube-music',
          adapterId: 'youtube-music',
          portable: {
            layoutPreset: 'retune-canvas',
            themeId: 'native',
            showYtmCornerArt: true,
            studioLayout: {
              schemaVersion: 2,
              regions: { 'sovereign-deck': { dx: -1, dy: 13, dock: 'bottom' } },
              canvas: { artworkMode: 'integrated', deckHeightPx: 78 }
            }
          }
        },
        {
          schema: 'retune.profile.v1',
          id: 'youtube-music-legacy-corner',
          targetAppId: 'youtube-music',
          adapterId: 'youtube-music',
          portable: {
            layoutPreset: 'retune-canvas',
            showYtmCornerArt: true,
            studioLayout: { schemaVersion: 2, regions: {}, canvas: { deckHeightPx: 78 } }
          }
        }
      ]
    }), 'utf8');

    const pm = new ProfileManager(tmp);
    const active = pm.getProfile('youtube-music-default');
    // Explicit integrated artworkMode wins over stale showYtmCornerArt=true
    assert.equal(active.portable.studioLayout.canvas.artworkMode, 'integrated');
    assert.equal(active.portable.showYtmCornerArt, false);
    assert.equal(active.portable.studioLayout.canvas.deckHeightPx, 78);
    assert.deepEqual(active.portable.studioLayout.regions['sovereign-deck'], { dx: -1, dy: 13, dock: 'bottom' });

    // Legacy profile without explicit artworkMode preserves intentional showYtmCornerArt=true
    const legacy = pm.getProfile('youtube-music-legacy-corner');
    assert.equal(legacy.portable.studioLayout.canvas.artworkMode, 'native-corner');
    assert.equal(legacy.portable.showYtmCornerArt, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
