'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

const {
  ENVIRONMENT_SCHEMA_VERSION,
  ENVIRONMENT_PACKAGE_SCHEMA,
  MAX_SCENE_LAYERS,
  MAX_SCENE_PARTICLES,
  ENVIRONMENT_PRESETS,
  makeDefaultEnvironmentConfig,
  normalizeEnvironmentConfig,
  applyEnvironmentPreset,
  validateEnvironmentPackage
} = require('../src/core/environment-schema');
const {
  importLocalSceneAsset,
  resolveSceneAssetPath,
  deleteLocalSceneAsset
} = require('../src/core/scene-assets');
const { ProfileManager } = require('../src/core/profile-manager');
const { makeDefaultStudioLayout, normalizeStudioLayout } = require('../src/core/layout-schema');

test('AETHER environment schema defaults to Pure OLED disabled, clamps bounds & validates presets', () => {
  const def = makeDefaultEnvironmentConfig();
  assert.equal(def.schemaVersion, ENVIRONMENT_SCHEMA_VERSION);
  assert.equal(def.enabled, false);
  assert.equal(def.presetId, 'pure-oled');
  assert.equal(def.layers.length, 0);

  for (const id of ['pure-oled', 'sakura', 'deep-space', 'rainfall', 'album-world', 'audio-reactive', 'custom']) {
    assert.ok(ENVIRONMENT_PRESETS[id], `missing preset ${id}`);
    const applied = applyEnvironmentPreset(id, def);
    assert.equal(applied.presetId, id);
    if (id === 'pure-oled') {
      assert.equal(applied.enabled, false);
    } else {
      assert.equal(applied.enabled, true);
    }
  }

  // Clamping & bounds enforcement
  const clamped = normalizeEnvironmentConfig({
    enabled: true,
    presetId: 'custom',
    background: { opacity: 5, blurPx: 500, playbackSpeed: 9, color: 'javascript:alert(1)' },
    layers: Array.from({ length: 12 }, (_, i) => ({
      id: `l-${i}`,
      kind: 'petals',
      count: 9999,
      opacity: -2,
      speed: 99
    }))
  });
  assert.equal(clamped.background.opacity, 1);
  assert.equal(clamped.background.blurPx, 80);
  assert.equal(clamped.background.playbackSpeed, 2);
  assert.equal(clamped.background.color, '#000000');
  assert.equal(clamped.layers.length, MAX_SCENE_LAYERS);
  assert.equal(clamped.layers[0].count, MAX_SCENE_PARTICLES);
  assert.equal(clamped.layers[0].opacity, 0);
  assert.equal(clamped.layers[0].speed, 4);
});

test('AETHER environment package validator blocks executable scripts, secrets, traversal & raw OS paths', () => {
  const safePkg = validateEnvironmentPackage({
    schema: ENVIRONMENT_PACKAGE_SCHEMA,
    name: 'Midnight Sakura',
    author: 'Tester',
    version: '1.0.0',
    environment: applyEnvironmentPreset('sakura')
  });
  assert.equal(safePkg.ok, true);
  assert.equal(safePkg.name, 'Midnight Sakura');
  assert.equal(safePkg.environment.presetId, 'sakura');

  const scriptReject = validateEnvironmentPackage({
    schema: ENVIRONMENT_PACKAGE_SCHEMA,
    name: 'Evil',
    environment: { enabled: true, presetId: 'custom', script: 'alert(1)' }
  });
  assert.equal(scriptReject.ok, false);

  const pathReject = validateEnvironmentPackage({
    schema: ENVIRONMENT_PACKAGE_SCHEMA,
    name: 'Leaky',
    environment: {
      enabled: true,
      presetId: 'custom',
      background: { type: 'local-image', note: 'C:\\Users\\secret\\bg.png' }
    }
  });
  assert.equal(pathReject.ok, false);

  const layerOverflow = validateEnvironmentPackage({
    schema: ENVIRONMENT_PACKAGE_SCHEMA,
    environment: { layers: new Array(MAX_SCENE_LAYERS + 2).fill({ kind: 'stars', count: 50 }) }
  });
  assert.equal(layerOverflow.ok, false);

  const particleOverflow = validateEnvironmentPackage({
    schema: ENVIRONMENT_PACKAGE_SCHEMA,
    environment: { layers: [{ kind: 'stars', count: MAX_SCENE_PARTICLES + 100 }] }
  });
  assert.equal(particleOverflow.ok, false);
});

test('scene-assets validates magic bytes, isolates paths, blocks traversal & omits filesystem paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-aether-assets-'));
  try {
    const validPngPath = path.join(tmpDir, 'backdrop.png');
    // Minimal valid PNG signature + IHDR chunk bytes
    const pngBytes = Buffer.from('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C489', 'hex');
    fs.writeFileSync(validPngPath, pngBytes);

    const okRes = importLocalSceneAsset(tmpDir, validPngPath);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.asset.kind, 'image');
    assert.equal(okRes.asset.mime, 'image/png');
    assert.ok(!JSON.stringify(okRes.asset).includes(tmpDir), 'exported metadata must not contain OS path');

    const resolved = resolveSceneAssetPath(tmpDir, okRes.asset.assetId);
    assert.ok(resolved && fs.existsSync(resolved));

    // Path traversal blocked
    assert.equal(resolveSceneAssetPath(tmpDir, '../../etc/passwd'), null);
    assert.equal(resolveSceneAssetPath(tmpDir, '..\\..\\evil.png'), null);

    // Spoofed PNG extension with plain text rejected
    const fakePngPath = path.join(tmpDir, 'fake.png');
    fs.writeFileSync(fakePngPath, Buffer.from('not really a png file at all'));
    const badMagic = importLocalSceneAsset(tmpDir, fakePngPath);
    assert.equal(badMagic.ok, false);

    // Executable script rejected
    const jsPath = path.join(tmpDir, 'malicious.js');
    fs.writeFileSync(jsPath, Buffer.from('console.log(1)'));
    const badExt = importLocalSceneAsset(tmpDir, jsPath);
    assert.equal(badExt.ok, false);

    assert.equal(deleteLocalSceneAsset(tmpDir, okRes.asset.assetId), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ProfileManager maintains 4-dimension independence, saved environments & clean migration', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-aether-prof-'));
  try {
    // Seed a legacy pre-AETHER owner-style profile without `environment`
    fs.writeFileSync(path.join(tmpDir, 'retune-profiles.json'), JSON.stringify({
      schema: 'retune.profiles-store.v1',
      activeByApp: { 'youtube-music': 'youtube-music-default' },
      profiles: [{
        id: 'youtube-music-default',
        targetAppId: 'youtube-music',
        adapterId: 'youtube-music',
        portable: {
          layoutPreset: 'retune-canvas',
          themeId: 'native',
          showYtmCornerArt: false,
          renaissanceMigrated: true,
          studioLayout: { schemaVersion: 2, canvas: { deckHeightPx: 78, artworkMode: 'integrated' } }
        }
      }]
    }), 'utf8');

    const pm = new ProfileManager(tmpDir);
    const prof = pm.getProfile('youtube-music-default');
    assert.equal(prof.portable.layoutPreset, 'retune-canvas');
    assert.equal(prof.portable.themeId, 'native');
    assert.equal(prof.portable.studioLayout.canvas.deckHeightPx, 78);
    assert.equal(prof.portable.environment.enabled, false);
    assert.equal(prof.portable.environment.presetId, 'pure-oled');

    // Enabling Sakura environment preserves layoutPreset & themeId
    const sakuraEnv = applyEnvironmentPreset('sakura');
    pm.updatePortableConfig(prof.id, { environment: sakuraEnv });
    const afterEnv = pm.getProfile(prof.id);
    assert.equal(afterEnv.portable.layoutPreset, 'retune-canvas');
    assert.equal(afterEnv.portable.themeId, 'native');
    assert.equal(afterEnv.portable.environment.enabled, true);
    assert.equal(afterEnv.portable.environment.presetId, 'sakura');

    // Changing layoutPreset or themeId does NOT reset Sakura environment
    pm.updatePortableConfig(prof.id, { layoutPreset: 'library-centric', themeId: 'retune-signature' });
    const afterSwitch = pm.getProfile(prof.id);
    assert.equal(afterSwitch.portable.environment.enabled, true);
    assert.equal(afterSwitch.portable.environment.presetId, 'sakura');

    // Saved Environment CRUD & Export
    const saved = pm.saveCustomEnvironment('youtube-music', { name: 'My Sakura Scene' });
    const dup = pm.duplicateSavedEnvironment('youtube-music', saved.id, 'My Sakura Copy');
    assert.equal(pm.listSavedEnvironments('youtube-music').length, 2);
    const exported = pm.exportSavedEnvironment('youtube-music', dup.id);
    assert.equal(exported.schema, ENVIRONMENT_PACKAGE_SCHEMA);
    const imported = pm.importSavedEnvironment('youtube-music', JSON.stringify(exported));
    assert.equal(imported.environment.presetId, 'sakura');
    assert.equal(pm.deleteSavedEnvironment('youtube-music', dup.id), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('layout-schema v2 includes contentDensity tokens and modular Cinematic Stage presets', () => {
  const def = makeDefaultStudioLayout();
  assert.equal(def.canvas.contentDensity, 'balanced');
  assert.equal(def.canvas.densityHeaderGapPx, 10);
  assert.equal(def.canvas.navItems.some((i) => i.id === 'stage'), true);
  assert.equal(def.stage.open, false);
  assert.equal(def.stage.preset, 'album');
  assert.equal(def.stage.modules.artwork, true);

  const norm = normalizeStudioLayout({
    canvas: { contentDensity: 'compact', densityHeaderGapPx: 99 },
    stage: { open: true, preset: 'karaoke', orientation: 'vertical', splitRatio: 0.99 }
  });
  assert.equal(norm.canvas.contentDensity, 'compact');
  assert.equal(norm.canvas.densityHeaderGapPx, 28);
  assert.equal(norm.stage.open, true);
  assert.equal(norm.stage.preset, 'karaoke');
  assert.equal(norm.stage.orientation, 'vertical');
  assert.equal(norm.stage.splitRatio, 0.75);
});

test('resolveGenuineArtwork resolves genuine artwork and rejects stale previous-track lyrics artwork', () => {
  const code = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-media-session.js'), 'utf8');
  const win = {
    location: { pathname: '/', search: '', href: 'https://music.youtube.com/' },
    addEventListener() {},
    __retuneAudioEngine: null,
    __retuneLyricsState: null
  };
  win.window = win;
  const ctx = {
    window: win,
    location: win.location,
    navigator: {},
    document: {
      hidden: false,
      documentElement: { setAttribute() {}, getAttribute() { return ''; } },
      getElementById() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; }
    },
    URLSearchParams,
    setTimeout,
    clearTimeout,
    setInterval: () => ({ unref() {} }),
    clearInterval
  };
  vm.runInNewContext(code, ctx);
  const { resolveGenuineArtwork } = ctx.window.__retuneMediaSession._debugHelpers;

  // 1. MediaSession picks highest-res genuine artwork
  const msArt = resolveGenuineArtwork({
    pbBar: null,
    isAd: false,
    title: 'HELICOPTER',
    nav: {
      mediaSession: {
        metadata: {
          artwork: [
            { src: 'https://lh3.googleusercontent.com/small', sizes: '60x60' },
            { src: 'https://lh3.googleusercontent.com/large', sizes: '544x544' }
          ]
        }
      }
    }
  });
  assert.equal(msArt, 'https://lh3.googleusercontent.com/large');

  // 2. Rejects stale lyrics metadata artwork belonging to a DIFFERENT track
  const noStale = resolveGenuineArtwork({
    pbBar: null,
    isAd: false,
    title: 'Nicole Kidman',
    lyrMeta: { title: 'HELICOPTER', artwork: 'https://lh3.googleusercontent.com/old-helicopter-art' },
    trackId: '',
    nav: {}
  });
  assert.equal(noStale, '');

  // 3. Uses matching lyrics metadata or confirmed videoId thumbnail fallback
  const ytThumb = resolveGenuineArtwork({
    pbBar: null,
    isAd: false,
    title: 'Nicole Kidman',
    trackId: 'dQw4w9WgXcQ',
    nav: {}
  });
  assert.equal(ytThumb, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
});

test('AETHER CSS & Scene Engine contracts guarantee header cleanup, expansive Search, P0 z-index & zero-cost disable', () => {
  const layoutsCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-layouts.css'), 'utf8');
  const mediaCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-media-design.css'), 'utf8');
  const sceneCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-scene-engine.css'), 'utf8');
  const sceneJs = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-scene-engine.js'), 'utf8');
  const presCss = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'retune-presentation.css'), 'utf8');

  // AETHER-001 + AETHER-002 header & expansive Search contracts
  assert.match(mediaCss, /ytmusic-app-layout\s*>\s*#header/);
  assert.match(layoutsCss, /--ytmusic-nav-bar-height:\s*0px\s*!important/);
  assert.match(layoutsCss, /ytmusic-chip-cloud-chip-renderer\s*\{[\s\S]*padding-top:\s*0\s*!important/);
  assert.match(layoutsCss, /ytmusic-nav-bar ytmusic-search-box\s*\{[\s\S]*width:\s*100%\s*!important[\s\S]*max-width:\s*none\s*!important/);

  assert.match(layoutsCss, /ytmusic-nav-bar\s*>\s*\.left-content/);

  // P0 layering safety: Scene Engine strictly behind UI & above nothing interactive
  assert.match(sceneCss, /#retune-aether-scene-root[\s\S]*z-index:\s*0[\s\S]*pointer-events:\s*none\s*!important/);
  assert.match(presCss, /#retune-sovereign-deck[\s\S]*z-index:\s*510\s*!important/);
  assert.match(presCss, /#retune-cinematic-stage[\s\S]*z-index:\s*(?:var\(--rt-layer-stage,\s*570\)|500|570)/);
  assert.match(presCss, /#retune-cinematic-stage\s+\.hidden/);

  // Zero-cost disable: stops RAF, clears video src & releases audio visualizer context
  assert.match(sceneJs, /cancelAnimationFrame\(rafId\)/);
  assert.match(sceneJs, /removeAttribute\('src'\)/);
  assert.match(sceneJs, /releaseVisualizerContextIfIdle/);
});
