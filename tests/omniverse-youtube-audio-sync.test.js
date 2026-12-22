'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AUDIO_PRESETS } = require('../src/core/audio-presets');
const { ProfileManager } = require('../src/core/profile-manager');

test('OMNIVERSE dialogue & video audio presets exist with zero-latency EQ + limiter', () => {
  for (const id of ['dialogue-clarity', 'podcast-studio', 'cinema-video', 'late-night']) {
    const p = AUDIO_PRESETS[id];
    assert.ok(p, `Missing audio preset ${id}`);
    assert.equal(p.patch.speed, 1.0);
    assert.equal(p.patch.preservesPitch, true);
    assert.equal(p.patch.reverb, 0);
    assert.equal(p.patch.limiterEnabled, true);
  }
  assert.ok(AUDIO_PRESETS['dialogue-clarity'].patch.eq.band4k >= 4);
  assert.ok(AUDIO_PRESETS['dialogue-clarity'].patch.eq.band60 <= -4);
});

test('OMNIVERSE ProfileManager defaults YouTube to signature-video and migrates unmodified original once without touching YTM', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-omni-prof-'));
  try {
    const pm = new ProfileManager(dir);
    const ytProf = pm.ensureDefaultProfile({ id: 'youtube', adapterId: 'youtube', name: 'YouTube' });
    assert.equal(ytProf.portable.layoutPreset, 'signature-video');
    assert.equal(ytProf.portable.omniverseMigrated, true);

    const ytmProf = pm.ensureDefaultProfile({ id: 'youtube-music', adapterId: 'youtube-music', name: 'YouTube Music' });
    assert.equal(ytmProf.portable.layoutPreset, 'retune-canvas');

    // Simulate an older unmodified YouTube profile with layoutPreset: 'original'
    const storePath = path.join(dir, 'retune-profiles.json');
    const raw = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    const ytSaved = raw.profiles.find((p) => p.targetAppId === 'youtube');
    ytSaved.portable.layoutPreset = 'original';
    ytSaved.portable.customCss = '';
    delete ytSaved.portable.omniverseMigrated;
    fs.writeFileSync(storePath, JSON.stringify(raw, null, 2));

    const pm2 = new ProfileManager(dir);
    const migratedYt = pm2.getActiveProfileForApp({ id: 'youtube', adapterId: 'youtube' });
    assert.equal(migratedYt.portable.layoutPreset, 'signature-video');
    assert.equal(migratedYt.portable.omniverseMigrated, true);

    // User switching back to 'original' afterward stays respected on reload
    pm2.updatePortableConfig(migratedYt.id, { layoutPreset: 'original' });
    const pm3 = new ProfileManager(dir);
    assert.equal(pm3.getActiveProfileForApp({ id: 'youtube', adapterId: 'youtube' }).portable.layoutPreset, 'original');
    assert.equal(pm3.getActiveProfileForApp({ id: 'youtube-music', adapterId: 'youtube-music' }).portable.layoutPreset, 'retune-canvas');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OMNIVERSE YouTube Canvas CSS stays strictly scoped away from YouTube Music & includes fullscreen escape hatch', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime', 'retune-youtube-canvas.css'), 'utf8');
  assert.ok(css.includes('data-retune-adapter="youtube"'));
  assert.ok(!css.includes('data-retune-adapter="youtube-music"'));
  assert.ok(css.includes('html:fullscreen #retune-yt-studio-panel'));
  for (const layout of ['signature-video', 'cinema', 'focus', 'studio', 'gallery']) {
    assert.ok(css.includes(`data-retune-layout="${layout}"`), `Missing layout rule ${layout}`);
  }
  const rt = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime', 'retune-runtime.js'), 'utf8');
  assert.ok(rt.includes('__retuneYouTubeExperience'));
  const ae = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime', 'retune-audio-engine.js'), 'utf8');
  assert.ok(ae.includes('getVideoAvSyncStatus'));
  assert.ok(ae.includes('buffered-av-drift-warning'));
  assert.ok(ae.includes('getSyllableMonoWindow'));
  const ipc = fs.readFileSync(path.join(__dirname, '..', 'src', 'desktop', 'ipc-router.js'), 'utf8');
  assert.ok(ipc.includes('activeResonanceStreamTabId'));
  assert.ok(ipc.includes('retune-app:playback-update'));
});
