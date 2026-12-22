'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { SessionManager } = require('../src/core/session-manager');
const { WorkspaceStore } = require('../src/core/workspace-store');
const { AppRegistry } = require('../src/core/app-registry');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'retune-ws-test-'));
}

test('SessionManager isolates custom sessions and keeps default partition compatible', () => {
  const dir = makeTempDir();
  try {
    const reg = new AppRegistry(dir);
    const sm = new SessionManager(dir);

    assert.equal(sm.getPartitionForSession('default'), null);
    assert.equal(sm.getPartitionForSession('session-x'), 'persist:retune-session-x');

    const workSes = sm.createSession({ name: 'Work Account', isolated: true });
    assert.ok(sm.getPartitionForSession(workSes.id).startsWith('persist:retune-'));

    const descYtm = sm.describeIsolation('youtube-music', reg.listApps());
    assert.ok(descYtm.sharedWith.some((p) => p.id === 'youtube'));

    const descX = sm.describeIsolation('x', reg.listApps());
    assert.equal(descX.isolated, true);
    assert.equal(descX.sharedWith.length, 0);

    assert.throws(() => sm.deleteSessionRecord('default'), /cannot be deleted/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WorkspaceStore handles tabs, pin, mute, split view, reopen, and audio-safe idle suspension', () => {
  const dir = makeTempDir();
  try {
    const reg = new AppRegistry(dir);
    const wsStore = new WorkspaceStore(dir);

    const ytm = reg.getApp('youtube-music');
    const xApp = reg.getApp('x');

    const t1 = wsStore.openTab(ytm);
    const t2 = wsStore.openTab(xApp);
    assert.equal(wsStore.getActiveWorkspace().tabs.length, 2);

    wsStore.togglePin(t2.id);
    assert.equal(wsStore.getActiveWorkspace().tabs[0].id, t2.id);

    wsStore.toggleMute(t1.id);
    assert.equal(wsStore.getActiveWorkspace().tabs.find((t) => t.id === t1.id).muted, true);

    const split = wsStore.setSplitView({ enabled: true, primaryTabId: t1.id, secondaryTabId: t2.id, ratio: 0.9 });
    assert.equal(split.enabled, true);
    assert.equal(split.ratio, 0.75); // clamped

    wsStore.setSplitView({ enabled: false });
    wsStore.closeTab(t2.id);
    assert.equal(wsStore.getActiveWorkspace().tabs.length, 1);

    const reopened = wsStore.reopenClosedTab();
    assert.equal(reopened.id, t2.id);
    assert.equal(wsStore.getActiveWorkspace().tabs.length, 2);

    // Idle suspension must NEVER suspend tabs actively playing audio
    wsStore.updatePrefs({ idleSuspendMinutes: 5 });
    wsStore.switchTab(t2.id);
    wsStore.updateTabMeta(t1.id, { playingAudio: true });
    const oldTime = Date.now() - 10 * 60 * 1000;
    wsStore.getActiveWorkspace().tabs.find((t) => t.id === t1.id).lastActiveAt = oldTime;
    assert.deepEqual(wsStore.findIdleSuspendCandidates(), []);

    // Once audio stops, t1 becomes eligible
    wsStore.updateTabMeta(t1.id, { playingAudio: false });
    assert.deepEqual(wsStore.findIdleSuspendCandidates(), [t1.id]);

    // Workspace creation & switching
    const ws2 = wsStore.createWorkspace('Focus');
    assert.equal(wsStore.getActiveWorkspace().id, ws2.id);
    wsStore.switchWorkspace('main');
    assert.equal(wsStore.getActiveWorkspace().id, 'main');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
