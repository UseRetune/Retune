'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { WorkspaceStore } = require('../src/core/workspace-store');

const SAMPLE_YTM = { id: 'youtube-music', name: 'YouTube Music', url: 'https://music.youtube.com' };
const SAMPLE_X = { id: 'x-web', name: 'X', url: 'https://x.com' };
const SAMPLE_SC = { id: 'soundcloud', name: 'SoundCloud', url: 'https://soundcloud.com' };

test('WorkspaceStore supports duplicateTab, closeOtherTabs, closeTabsToRight, and protected deleteWorkspace', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-ws-harmonics-'));
  try {
    const store = new WorkspaceStore(dir);
    assert.equal(store.getSnapshot().prefs.visualQuality, 'pizzazz');

    const t1 = store.openTab(SAMPLE_YTM, { forceNew: true });
    const t2 = store.openTab(SAMPLE_X, { forceNew: true });
    const t3 = store.openTab(SAMPLE_SC, { forceNew: true });
    assert.equal(store.getActiveWorkspace().tabs.length, 3);

    // Reorder t3 to index 0
    store.reorderTab(t3.id, 0);
    assert.deepEqual(
      store.getActiveWorkspace().tabs.map((t) => t.id),
      [t3.id, t1.id, t2.id]
    );

    // Duplicate t1 -> placed right after t1
    const dup = store.duplicateTab(t1.id, SAMPLE_YTM);
    assert.ok(dup && dup.id !== t1.id);
    assert.deepEqual(
      store.getActiveWorkspace().tabs.map((t) => t.id),
      [t3.id, t1.id, dup.id, t2.id]
    );

    // Close tabs to the right of t1 -> closes dup and t2
    const rightRes = store.closeTabsToRight(t1.id);
    assert.deepEqual(rightRes.closedIds, [dup.id, t2.id]);
    assert.deepEqual(
      store.getActiveWorkspace().tabs.map((t) => t.id),
      [t3.id, t1.id]
    );

    // Pin t3 and closeOtherTabs(t1) -> keeps t3 (pinned) & t1
    store.togglePin(t3.id);
    const t4 = store.openTab(SAMPLE_SC, { forceNew: true });
    const otherRes = store.closeOtherTabs(t1.id);
    assert.deepEqual(otherRes.closedIds, [t4.id]);
    assert.equal(store.getActiveWorkspace().tabs.length, 2);

    // Protected deleteWorkspace refuses non-empty workspace unless force: true
    const ws2 = store.createWorkspace('Studio Space');
    store.openTab(SAMPLE_X, { forceNew: true });
    assert.throws(() => store.deleteWorkspace(ws2.id), /open tab/i);

    const forced = store.deleteWorkspace(ws2.id, { force: true });
    assert.equal(forced.workspaces.some((w) => w.id === ws2.id), false);

    // Rename workspace & adopt tab cleanly across workspaces
    const renamed = store.renameWorkspace('main', 'Evening Listening');
    assert.equal(renamed.name, 'Evening Listening');

    const ws3 = store.createWorkspace('Target Space');
    const adopted = store.adoptTabIntoWorkspace(t1.id, ws3.id);
    assert.equal(adopted.moved, true);
    assert.equal(adopted.workspaceId, ws3.id);
    assert.ok(store.getActiveWorkspace().tabs.some((t) => t.id === t1.id));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
