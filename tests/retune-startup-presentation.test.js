'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { WorkspaceStore } = require('../src/core/workspace-store');
const { AppRegistry } = require('../src/core/app-registry');
const { atomicWriteJson } = require('../src/core/config-migration');

const ROOT = path.resolve(__dirname, '..');

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'retune-startup-test-'));
}

test('WorkspaceStore migrates legacy GENESIS startup & dark theme to universal OLED defaults', () => {
  const dir = makeTmpDir();
  atomicWriteJson(path.join(dir, 'retune-workspaces.json'), {
    schema: 'retune.workspaces.v1',
    activeWorkspaceId: 'main',
    prefs: {
      startupMode: 'default-app',
      defaultAppId: 'youtube-music',
      shellTheme: 'dark',
      tabPresentation: 'vertical'
    },
    workspaces: [{ id: 'main', name: 'Main', tabs: [], activeTabId: null }]
  });

  const store = new WorkspaceStore(dir);
  const { prefs } = store.getSnapshot();
  assert.equal(prefs.startup.mode, 'app');
  assert.equal(prefs.startup.targetAppId, 'youtube-music');
  assert.equal(prefs.shellTheme, 'champagne');
  assert.equal(prefs.chrome.tabPosition, 'vertical');
  assert.equal(prefs.presentationMode, 'workspace');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('WorkspaceStore supports custom app startup, 4 presentation modes, and chrome visibility toggles', () => {
  const dir = makeTmpDir();
  const apps = new AppRegistry(dir);
  const store = new WorkspaceStore(dir);

  const customApp = apps.createApp({ name: 'My Studio App', url: 'https://studio.example.com' });
  const instance = apps.createInstance(customApp.id, { name: 'My Studio Work', isolatedSession: true });
  assert.notEqual(instance.sessionId, customApp.sessionId);

  store.updateStartup({ mode: 'app', targetAppId: instance.id, presentationMode: 'immersive' });
  store.setPresentationMode('standalone');
  store.updateChrome({ density: 'minimal', showTabs: false, showNavButtons: false });

  const reloaded = new WorkspaceStore(dir).getSnapshot();
  assert.equal(reloaded.prefs.startup.mode, 'app');
  assert.equal(reloaded.prefs.startup.targetAppId, instance.id);
  assert.equal(reloaded.prefs.startup.presentationMode, 'immersive');
  assert.equal(reloaded.prefs.presentationMode, 'standalone');
  assert.equal(reloaded.prefs.chrome.density, 'minimal');
  assert.equal(reloaded.prefs.chrome.showTabs, false);
  assert.equal(reloaded.prefs.chrome.showNavButtons, false);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('Redesigned OLED shell uses zero native <select> elements', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src', 'desktop', 'shell', 'index.html'), 'utf8');
  assert.equal(/<select\b/i.test(html), false);
});
