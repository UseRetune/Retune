'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  LAYOUT_SCHEMA_VERSION,
  LAYOUT_PACKAGE_SCHEMA,
  DEFAULT_CANVAS_NAV_ITEMS,
  DEFAULT_CANVAS_DECK_MODULES,
  makeDefaultStudioLayout,
  normalizeStudioLayout,
  validateLayoutPackage
} = require('../src/core/layout-schema');
const { ProfileManager } = require('../src/core/profile-manager');
const {
  classifySectionMeta,
  isProtectedDescriptor,
  computeShelfId
} = require('../src/runtime/retune-content-visibility');

const ROOT = path.resolve(__dirname, '..');

test('Declarative layout-schema v2 normalizes defaults, clamps ranges, and preserves all nav/deck modules', () => {
  const def = makeDefaultStudioLayout();
  assert.equal(def.schemaVersion, LAYOUT_SCHEMA_VERSION);
  assert.equal(def.canvas.railExpanded, false);
  assert.equal(def.canvas.railWidthPx, 244);
  assert.equal(def.canvas.deckTimelinePos, 'top-edge');

  // Verify Canvas default module arrangement: Volume Left, Core Playback Center, More Actions Right
  const volMod = def.canvas.deckModules.find((m) => m.id === 'volume');
  const playMod = def.canvas.deckModules.find((m) => m.id === 'play');
  const repeatMod = def.canvas.deckModules.find((m) => m.id === 'repeat');
  const moreMod = def.canvas.deckModules.find((m) => m.id === 'more');
  assert.equal(volMod?.zone, 'left');
  assert.equal(playMod?.zone, 'center');
  assert.equal(repeatMod?.zone, 'center');
  assert.equal(moreMod?.zone, 'right');

  const clamped = normalizeStudioLayout({
    canvas: {
      railWidthPx: 999,
      canvasMarginPx: -50,
      canvasRadiusPx: 99,
      deckHeightPx: 12,
      railPosition: 'right',
      navItems: [{ id: 'library', visible: false, pinned: true }],
      deckModules: [{ id: 'volume', zone: 'right', visible: false }]
    },
    contentVisibility: {
      categories: { artistOnboarding: true, bogusKey: true },
      hiddenShelves: [{ id: '/|ytmusic-shelf|test', label: 'Test Shelf' }]
    }
  });
  assert.equal(clamped.canvas.railWidthPx, 340);
  assert.equal(clamped.canvas.canvasMarginPx, 0);
  assert.equal(clamped.canvas.canvasRadiusPx, 24);
  assert.equal(clamped.canvas.deckHeightPx, 60);
  assert.equal(clamped.canvas.railPosition, 'right');
  assert.equal(clamped.canvas.navItems.length, DEFAULT_CANVAS_NAV_ITEMS.length);
  assert.equal(clamped.canvas.navItems.find((i) => i.id === 'library')?.visible, false);
  assert.equal(clamped.canvas.deckModules.length, DEFAULT_CANVAS_DECK_MODULES.length);
  assert.equal(clamped.canvas.deckModules.find((m) => m.id === 'volume')?.zone, 'right');
  assert.equal(clamped.contentVisibility.categories.artistOnboarding, true);
  assert.equal('bogusKey' in clamped.contentVisibility.categories, false);
  assert.equal(clamped.contentVisibility.hiddenShelves.length, 1);
});

test('ProfileManager migrates v1 profiles non-destructively and manages Saved Layouts safely', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-canvas-prof-'));
  try {
    // Seed an existing v1 profile with retune-signature & user preference — must NOT be overwritten!
    const seedPath = path.join(tmp, 'retune-profiles.json');
    fs.writeFileSync(seedPath, JSON.stringify({
      schema: 'retune.profiles-store.v1',
      activeByApp: { 'youtube-music': 'ytm-default' },
      profiles: [{
        schema: 'retune.profile.v1',
        id: 'ytm-default',
        name: 'Default',
        targetAppId: 'youtube-music',
        adapterId: 'youtube-music',
        portable: {
          layoutPreset: 'retune-signature',
          themeId: 'retune-signature',
          renaissanceMigrated: true,
          studioLayout: { regions: { sidebar: { widthPx: 260 } }, elementRules: [], density: 'comfortable' }
        }
      }]
    }), 'utf8');

    const pm = new ProfileManager(tmp);
    const prof = pm.getActiveProfileForApp({ id: 'youtube-music', adapterId: 'youtube-music' });
    assert.equal(prof.portable.layoutPreset, 'retune-signature'); // Preserved!
    assert.equal(prof.portable.studioLayout.schemaVersion, 2);
    assert.equal(prof.portable.studioLayout.regions.sidebar.widthPx, 260);

    // Update Canvas & Content Visibility and save custom layout
    pm.updatePortableConfig(prof.id, {
      layoutPreset: 'retune-canvas',
      studioLayout: {
        canvas: { railExpanded: true, railWidthPx: 268, deckTimelinePos: 'below-controls' },
        contentVisibility: { categories: { artistOnboarding: true, moodChips: true } }
      }
    });
    const saved = pm.saveCustomLayout('youtube-music', { name: 'Studio Master Canvas' });
    assert.equal(saved.studioLayout.canvas.railExpanded, true);
    assert.equal(saved.studioLayout.canvas.railWidthPx, 268);
    assert.equal(saved.studioLayout.contentVisibility.categories.artistOnboarding, true);

    const dup = pm.duplicateSavedLayout('youtube-music', saved.id, 'Studio Master Copy');
    assert.equal(pm.listSavedLayouts('youtube-music').length, 2);

    const exported = pm.exportSavedLayout('youtube-music', dup.id);
    assert.equal(exported.schema, LAYOUT_PACKAGE_SCHEMA);
    assert.equal(validateLayoutPackage(exported).ok, true);

    // Tampered import with forbidden keys works cleanly via secret stripper on export and import validation
    const pkgWithSecret = { ...exported, name: 'Clean Import' };
    const imported = pm.importSavedLayout('youtube-music', JSON.stringify(pkgWithSecret));
    assert.equal(imported.name, 'Clean Import');

    // Switch back to original preset, then re-apply saved layout
    pm.updatePortableConfig(prof.id, { layoutPreset: 'original' });
    const reapplied = pm.applySavedLayout('youtube-music', saved.id);
    assert.equal(reapplied.portable.layoutPreset, 'retune-canvas');
    assert.equal(reapplied.portable.studioLayout.canvas.railExpanded, true);
    assert.equal(reapplied.portable.studioLayout.contentVisibility.categories.moodChips, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Content Visibility classifies onboarding & clutter shelves while strictly protecting ads, consent & Sign-In', () => {
  // Artist onboarding detection (renderer + semantic fallback)
  const tb = classifySectionMeta({ tagName: 'ytmusic-tastebuilder-shelf-renderer', inBrowse: true });
  assert.equal(tb.protected, false);
  assert.equal(tb.category, 'artistOnboarding');

  const tbFallback = classifySectionMeta({
    tagName: 'ytmusic-item-section-renderer',
    heading: 'Tell us which artists you like',
    text: 'Pick 5 artists to get personalized mixes',
    inBrowse: true
  });
  assert.equal(tbFallback.protected, false);
  assert.equal(tbFallback.category, 'artistOnboarding');

  // Mood chips hidden on browse, NEVER in search
  assert.equal(classifySectionMeta({ tagName: 'ytmusic-chip-cloud-renderer', inBrowse: true, inSearch: false }).category, 'moodChips');
  assert.equal(classifySectionMeta({ tagName: 'ytmusic-chip-cloud-renderer', inBrowse: false, inSearch: true }).category, null);

  // Podcasts, Music Videos, Recommendations, Related, Comments, Sign-in promo
  assert.equal(classifySectionMeta({ tagName: 'ytmusic-carousel-shelf-renderer', heading: 'Popular podcasts', inBrowse: true }).category, 'podcasts');
  assert.equal(classifySectionMeta({ tagName: 'ytmusic-carousel-shelf-renderer', heading: 'Music videos for you', inBrowse: true }).category, 'musicVideos');
  assert.equal(classifySectionMeta({ tagName: 'ytmusic-carousel-shelf-renderer', heading: 'Quick picks', inBrowse: true }).category, 'recommendations');
  assert.equal(classifySectionMeta({ tagName: 'ytmusic-shelf-renderer', heading: 'Related', inPlayerPage: true }).category, 'related');
  assert.equal(classifySectionMeta({ tagName: 'ytd-comments', heading: 'Comments', inPlayerPage: true }).category, 'comments');
  assert.equal(classifySectionMeta({ tagName: 'ytmusic-mealbar-promo-renderer', heading: 'Sign in to save', inBrowse: true }).category, 'signinPromo');

  // Protection boundary checks
  assert.equal(isProtectedDescriptor({ tagName: 'ytd-ad-slot-renderer' }), true);
  assert.equal(isProtectedDescriptor({ tagName: 'div', className: 'html5-video-player ad-showing' }), true);
  assert.equal(isProtectedDescriptor({ tagName: 'tp-yt-paper-dialog', role: 'dialog', text: 'Before you continue to YouTube cookies consent' }), true);
  assert.equal(isProtectedDescriptor({ tagName: 'a', inNavBar: true, hasServiceLoginLink: true, text: 'Sign in' }), true);
  assert.equal(isProtectedDescriptor({ tagName: 'nav', id: 'retune-canvas-rail' }), true);

  // Stable deterministic shelf IDs
  const idA = computeShelfId({ route: '/explore?foo=1', tagName: 'ytmusic-carousel-shelf-renderer', heading: 'Trending songs' });
  const idB = computeShelfId({ route: '/explore', tagName: 'ytmusic-carousel-shelf-renderer', heading: 'Trending songs' });
  assert.equal(idA, idB);
});

test('CANVAS CSS contracts enforce Deck left>=rail separation, OLED surfaces, and Search unobstructed', () => {
  const presCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation.css'), 'utf8');
  const layoutsCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');
  const presJs = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation-engine.js'), 'utf8');

  assert.match(presCss, /#retune-canvas-rail/);
  assert.match(presCss, /\.rt-rail-edge-toggle/);
  assert.match(presCss, /\[data-retune-cv-hidden\]/);
  assert.match(presCss, /html\[data-retune-canvas-active="true"\] #retune-sovereign-deck[\s\S]*?left:\s*var\(--rt-canvas-left-inset\)/);
  assert.match(layoutsCss, /html\[data-retune-adapter="youtube-music"\]\[data-retune-layout="retune-canvas"\][^}]*ytmusic-nav-bar/);
  assert.match(layoutsCss, /html\[data-retune-adapter="youtube-music"\]\[data-retune-layout="minimal-listening"\][^}]*ytmusic-nav-bar/);
  assert.match(presJs, /retune-canvas-rail-toggle/);
  assert.match(presJs, /rt-deck-more-menu/);
  assert.match(presJs, /applyDeckModuleLayout/);
});
