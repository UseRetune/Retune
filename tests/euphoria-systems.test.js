'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  VALID_MATERIALS,
  VALID_CAST_PLACEMENTS,
  VALID_VISUALIZER_STYLES,
  DEFAULT_CANVAS_DECK_MODULES,
  makeDefaultCanvasConfig,
  normalizeCanvasConfig
} = require('../src/core/layout-schema');
const {
  ENVIRONMENT_PRESETS,
  applyEnvironmentPreset
} = require('../src/core/environment-schema');
const {
  EXPERIENCE_PACKAGE_SCHEMA,
  BUILTIN_EXPERIENCES,
  listBuiltinExperiences,
  validateExperiencePackage
} = require('../src/core/experience-schema');
const { ProfileManager } = require('../src/core/profile-manager');

const ROOT = path.resolve(__dirname, '..');

function walkFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'target' || ent.name.startsWith('dist')) continue;
      walkFiles(full, exts, out);
    } else if (!exts || exts.some((e) => ent.name.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

test('EUP-001: retune-layouts.css scopes #layout/#content safely and guarantees thumbnail overlay transparency', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/runtime/retune-layouts.css'), 'utf8');
  assert.equal(/(^|[\r\n}])\s*#content\s*\{/m.test(css), false, 'Unscoped #content selector must not exist');
  assert.equal(/(^|[\r\n}])\s*#layout\s*\{/m.test(css), false, 'Unscoped #layout selector must not exist');
  assert.match(css, /ytmusic-item-thumbnail-overlay-renderer\s*>\s*#content/);
  assert.match(css, /background:\s*transparent\s*!important/);
  assert.match(css, /ytmusic-two-row-item-renderer\s+ytmusic-thumbnail-renderer\s+img/);
});

test('EUP-002 & Material System: retune-euphoria-design.css defines zero-jitter track hover and all 6 material roles', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/runtime/retune-euphoria-design.css'), 'utf8');
  for (const mat of VALID_MATERIALS) {
    assert.match(css, new RegExp(`data-retune-material="${mat}"`), `Missing material CSS role "${mat}"`);
  }
  assert.match(css, /ytmusic-responsive-list-item-renderer::before/);
  assert.match(css, /aspect-ratio\*="RECTANGLE"/);
  assert.equal(/transition\s*:\s*all\b/i.test(css), false, 'Euphoria design CSS must never use transition: all');
});

test('EUP-003: Cast defaults to Playback Deck and supports all 5 configurable placements', () => {
  assert.equal(DEFAULT_CANVAS_DECK_MODULES.some((m) => m.id === 'devices'), true);
  const def = makeDefaultCanvasConfig();
  assert.equal(def.header.castPlacement, 'deck');
  assert.equal(def.header.castVisible, false);

  for (const mode of ['deck', 'header', 'devices-menu', 'context-menu', 'hidden']) {
    assert.equal(VALID_CAST_PLACEMENTS.has(mode), true);
    const norm = normalizeCanvasConfig({ header: { castPlacement: mode } });
    assert.equal(norm.header.castPlacement, mode);
    assert.equal(norm.header.castVisible, mode === 'header');
  }

  const layCss = fs.readFileSync(path.join(ROOT, 'src/runtime/retune-layouts.css'), 'utf8');
  assert.match(layCss, /data-retune-cast-placement="header"/);
  const presJs = fs.readFileSync(path.join(ROOT, 'src/runtime/retune-presentation-engine.js'), 'utf8');
  assert.match(presJs, /rt-deck-devices-btn/);
  assert.match(presJs, /retune-devices-popover/);
  assert.match(presJs, /setSinkId/);
});

test('EUP-004: Genre-chip spacing compaction and Custom Content Density clamps work accurately', () => {
  const compact = normalizeCanvasConfig({ contentDensity: 'compact' });
  const balanced = normalizeCanvasConfig({ contentDensity: 'balanced' });
  const custom = normalizeCanvasConfig({
    contentDensity: 'custom',
    densityChipGapPx: 2,
    densitySectionGapPx: 20,
    densityRowHeightPx: 48,
    densityCardGapPx: 12
  });
  assert.equal(compact.contentDensity, 'compact');
  assert.equal(balanced.contentDensity, 'balanced');
  assert.equal(balanced.densityHeaderGapPx, 10);
  assert.equal(balanced.densityChipGapPx, 16);
  assert.equal(balanced.densitySectionGapPx, 28);
  assert.equal(custom.contentDensity, 'custom');
  assert.ok(custom.densityChipGapPx >= 6);
  assert.equal(custom.densitySectionGapPx, 20);
  assert.equal(custom.densityRowHeightPx, 48);

  const layCss = fs.readFileSync(path.join(ROOT, 'src/runtime/retune-layouts.css'), 'utf8');
  assert.match(layCss, /--ytmusic-carousel-shelf-basic-header-margin-top:\s*0px/);
  assert.match(layCss, /ytmusic-chip-cloud-renderer\[hidden\]/);
});

test('Environment & Visualizer Extensions: Euphoria Prismatic scene and Spectral Ribbons / Resonance Rings validate', () => {
  assert.ok(ENVIRONMENT_PRESETS['euphoria-prismatic']);
  assert.equal(VALID_VISUALIZER_STYLES.has('spectral-ribbons'), true);
  assert.equal(VALID_VISUALIZER_STYLES.has('resonance-rings'), true);

  const env = applyEnvironmentPreset('euphoria-prismatic');
  assert.equal(env.presetId, 'euphoria-prismatic');
  assert.equal(env.enabled, true);
  assert.ok(env.layers.some((l) => l.kind === 'prismatic-caustics'));

  const sceneJs = fs.readFileSync(path.join(ROOT, 'src/runtime/retune-scene-engine.js'), 'utf8');
  assert.match(sceneJs, /prismatic-caustics/);
  assert.match(sceneJs, /harmonic-rings/);
});

test('Experience Schema: All 8 curated Experiences exist and validator blocks executable or private fields', () => {
  const list = listBuiltinExperiences();
  assert.equal(list.length, 12);
  for (const id of ['champagne-noir', 'absolute-oled', 'euphoria', 'after-hours', 'liquid-glass', 'analog-studio', 'resonance', 'syllable']) {
    assert.ok(BUILTIN_EXPERIENCES[id], `Missing builtin experience ${id}`);
  }
  assert.equal(BUILTIN_EXPERIENCES.euphoria.appearance.environment.presetId, 'euphoria-prismatic');
  assert.equal(BUILTIN_EXPERIENCES.euphoria.appearance.stagePatch.visualizerStyle, 'spectral-ribbons');

  const rejectedScript = validateExperiencePackage({
    schema: EXPERIENCE_PACKAGE_SCHEMA,
    experience: { name: 'Bad', script: 'alert(1)' }
  });
  assert.equal(rejectedScript.ok, false);

  const rejectedCookies = validateExperiencePackage({
    schema: EXPERIENCE_PACKAGE_SCHEMA,
    experience: { name: 'Leaky', cookies: { a: 'b' } }
  });
  assert.equal(rejectedCookies.ok, false);

  const validPkg = validateExperiencePackage({
    schema: EXPERIENCE_PACKAGE_SCHEMA,
    experience: {
      name: 'Valid User Style',
      character: 'expressive',
      appearance: {
        themeId: 'champagne',
        canvasPatch: { material: 'translucent' }
      }
    }
  });
  assert.equal(validPkg.ok, true);
  assert.equal(validPkg.experience.builtIn, false);
});

test('ProfileManager Experience Studio: Per-app isolation, Undo, custom CRUD, Export/Import & audio opt-in safety', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-eup-pm-'));
  try {
    const pm = new ProfileManager(tmpDir);
    const ytmDef = pm.ensureDefaultProfile({ id: 'youtube-music', adapterId: 'youtube-music' });
    pm.ensureDefaultProfile({ id: 'youtube', adapterId: 'youtube' });

    // Custom volume sentinel that must NEVER be overwritten
    pm.updatePortableConfig(ytmDef.id, {
      themeTokens: { accent: '#123456' },
      audioPreset: { volume: 63, presetId: 'bass-boost', speed: 1.1 }
    });

    // Apply Absolute OLED without audio opt-in -> clears stale tokens, preserves preset & volume
    const r1 = pm.applyExperience('youtube-music', 'absolute-oled', { includeAudio: false });
    assert.equal(r1.activeExperienceId, 'absolute-oled');
    assert.equal(r1.canUndo, true);
    const ytm1 = pm.getActiveProfileForApp('youtube-music');
    const yt1 = pm.getActiveProfileForApp('youtube');
    assert.equal(ytm1.portable.themeId, 'obsidian');
    assert.equal(ytm1.portable.themeTokens?.accent, undefined);
    assert.equal(ytm1.portable.audioPreset.presetId, 'bass-boost');
    assert.equal(ytm1.portable.audioPreset.volume, 63);
    assert.notEqual(yt1.portable.themeId, 'obsidian');

    // Apply Flagship Euphoria with includeAudio: true -> switches DSP preset but STILL never touches volume
    const r2 = pm.applyExperience('youtube-music', 'euphoria', { includeAudio: true });
    assert.equal(r2.activeExperienceId, 'euphoria');
    const ytm2 = pm.getActiveProfileForApp('youtube-music');
    assert.equal(ytm2.portable.environment.presetId, 'euphoria-prismatic');
    assert.equal(ytm2.portable.audioPreset.volume, 63);

    // 1-Click Undo restores Absolute OLED snapshot cleanly
    const undoRes = pm.undoLastExperience('youtube-music');
    assert.equal(undoRes.ok, true);
    assert.equal(pm.getActiveProfileForApp('youtube-music').portable.themeId, 'obsidian');

    // Save -> Duplicate -> Rename -> Export -> Delete -> Import round-trip
    pm.applyExperience('youtube-music', 'euphoria', { includeAudio: false });
    const saved = pm.saveCustomExperience('youtube-music', { name: 'My Neon Gold' });
    assert.ok(saved.id);
    assert.equal(saved.name, 'My Neon Gold');
    const dup = pm.duplicateSavedExperience('youtube-music', saved.id, 'My Neon Gold Copy');
    assert.ok(dup.id);
    const ren = pm.renameSavedExperience('youtube-music', dup.id, 'Renamed Gold');
    assert.equal(ren.name, 'Renamed Gold');

    const expPkg = pm.exportSavedExperience('youtube-music', ren.id);
    assert.equal(expPkg.schema, EXPERIENCE_PACKAGE_SCHEMA);
    assert.equal(expPkg.experience.name, 'Renamed Gold');

    const delRes = pm.deleteSavedExperience('youtube-music', ren.id);
    assert.equal(delRes, true);

    const impRes = pm.importSavedExperience('youtube-music', JSON.stringify(expPkg));
    assert.ok(impRes.id);
    assert.equal(impRes.name, 'Renamed Gold');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Release & Motion Hygiene: zero transition:all in src CSS, zero hardcoded user paths, v0.0.1 & MIT preserved', () => {
  const cssFiles = walkFiles(path.join(ROOT, 'src'), ['.css']);
  assert.ok(cssFiles.length >= 4);
  for (const file of cssFiles) {
    const content = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal(/transition\s*:\s*all\b/i.test(content), false, `Found forbidden wildcard transition in ${path.relative(ROOT, file)}`);
  }

  const scanRoots = [
    ...walkFiles(path.join(ROOT, 'src'), ['.js', '.css', '.html']),
    ...walkFiles(path.join(ROOT, 'scripts'), ['.js', '.mjs', '.py', '.ps1']),
    ...walkFiles(path.join(ROOT, '.github'), ['.yml', '.yaml', '.md']),
    path.join(ROOT, 'README.md'),
    path.join(ROOT, 'ARCHITECTURE.md'),
    path.join(ROOT, 'CHANGELOG.md')
  ];
  for (const file of scanRoots) {
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(/Users[\\/]+pizza/i.test(text), false, `Found hardcoded developer home path in ${path.relative(ROOT, file)}`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '0.0.1');
  assert.equal(pkg.license, 'MIT');
  assert.equal(fs.existsSync(path.join(ROOT, 'LICENSE')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'PRIVACY.md')), true);
});
