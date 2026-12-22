'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function loadWithMockElectron(factory) {
  const origLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return {
        screen: {
          getCursorScreenPoint: () => ({ x: 500, y: 20 }),
          getDisplayNearestPoint: (pt) => ({
            workArea: { x: 0, y: 0, width: 1920, height: 1040 },
            bounds: { x: 0, y: 0, width: 1920, height: 1080 },
            point: pt
          })
        },
        BrowserWindow: class FakeBrowserWindow {
          constructor() {
            this._destroyed = false;
            this._visible = false;
            this._bounds = { x: 0, y: 0, width: 264, height: 50 };
            this.webContents = {
              id: 99,
              isDestroyed: () => false,
              on: () => {},
              once: () => {},
              send: () => {}
            };
          }
          isDestroyed() { return this._destroyed; }
          isVisible() { return this._visible; }
          loadFile() {}
          setBounds(b) { this._bounds = b; }
          getBounds() { return this._bounds; }
          setPosition() {}
          showInactive() { this._visible = true; }
          hide() { this._visible = false; }
          setIgnoreMouseEvents() {}
          on() {}
          close() { this._destroyed = true; }
          destroy() { this._destroyed = true; }
        }
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    return factory();
  } finally {
    Module._load = origLoad;
  }
}

const {
  clampWindowToWorkArea,
  hitTestTargetWindow,
  TabDragCoordinator
} = loadWithMockElectron(() => require('../src/desktop/tab-drag-coordinator'));

const { ImmersiveEdgeReveal } = loadWithMockElectron(() => require('../src/desktop/immersive-edge-reveal'));

test('Cross-window drag hitTestTargetWindow and multi-monitor workArea clamping', () => {
  const clamped = clampWindowToWorkArea(
    { x: 1800, y: 900, width: 1120, height: 760 },
    { x: 1920, y: 0, width: 1920, height: 1040 } // secondary monitor right of primary
  );
  assert.deepEqual(clamped, { x: 1920, y: 280, width: 1120, height: 760 });

  const hit = hitTestTargetWindow(
    { x: 520, y: 24 },
    [
      { windowId: 'main', bounds: { x: 100, y: 10, width: 1100, height: 700 }, tabCount: 3 },
      { windowId: 'sec-2', bounds: { x: 1300, y: 10, width: 900, height: 600 }, tabCount: 1 }
    ]
  );
  assert.ok(hit);
  assert.equal(hit.windowId, 'main');
  assert.ok(hit.insertIndex >= 0 && hit.insertIndex <= 3);

  const miss = hitTestTargetWindow({ x: 520, y: 300 }, [
    { windowId: 'main', bounds: { x: 100, y: 10, width: 1100, height: 700 }, tabCount: 3 }
  ]);
  assert.equal(miss, null);
});

test('TabDragCoordinator preserves Escape rollback without destroying live WebContentsView', () => {
  let reattachedTo = null;
  let tornOff = false;
  const fakeEntry = {
    view: { webContents: { isDestroyed: () => false } },
    appId: 'youtube-music',
    isDetached: false
  };
  const fakeSecWin = {
    isDestroyed: () => false,
    setBounds: () => {},
    getBounds: () => ({ x: 300, y: 120, width: 1120, height: 760 }),
    show: () => {},
    webContents: { isDestroyed: () => false, send: () => {} }
  };
  const wmMock = {
    tabViews: new Map([['t1', fakeEntry]]),
    secondaryWindows: new Map(),
    getTabsForWindow: () => [{ id: 't1' }, { id: 't2' }],
    getWindowBoundsAndTabs: (wid) => ({
      windowId: wid || 'main',
      bounds: { x: 0, y: 0, width: 1200, height: 800 },
      tabCount: 1,
      win: { isDestroyed: () => false, setBounds: () => {}, show: () => {} }
    }),
    getAllWindowDragTargets: () => [
      { windowId: 'main', bounds: { x: 0, y: 0, width: 1200, height: 800 }, tabCount: 1 }
    ],
    sendDropPreviewToWindow: () => {},
    detachTab: (tabId) => {
      tornOff = true;
      const wid = `sec-${tabId}`;
      wmMock.secondaryWindows.set(wid, { win: fakeSecWin });
      return { detached: true, windowId: wid };
    },
    moveTabToWindow: (tabId, targetWindowId, opts) => {
      reattachedTo = { tabId, targetWindowId, insertIndex: opts?.insertIndex ?? 0 };
      return true;
    },
    broadcastState: () => {},
    destroyEmptySecondaryWindow: () => {},
    ensureTabCreated: () => {}
  };

  const coord = new TabDragCoordinator({ windowManager: wmMock });
  const started = coord.startCrossWindowDrag({ tabId: 't1', sourceWindowId: 'main', cursorScreenX: 300, cursorScreenY: 120 });
  assert.equal(started.ok, true);
  assert.equal(tornOff, true);
  assert.equal(coord.isDragging(), true);

  coord.cancelDrag();
  assert.equal(coord.isDragging(), false);
  assert.deepEqual(reattachedTo, { tabId: 't1', targetWindowId: 'main', insertIndex: 0 });
});

test('ImmersiveEdgeReveal creates zero BrowserWindow outside Immersive mode and cleans up completely on exit', () => {
  const fakeHostWin = {
    isDestroyed: () => false,
    isFocused: () => true,
    isVisible: () => true,
    isMinimized: () => false,
    getBounds: () => ({ x: 50, y: 50, width: 1200, height: 800 }),
    getContentBounds: () => ({ x: 50, y: 50, width: 1200, height: 800 })
  };
  const edge = new ImmersiveEdgeReveal({
    repoRoot: process.cwd(),
    getHostWindow: () => fakeHostWin,
    onReturnWorkspace: () => {},
    onOpenLauncher: () => {},
    getThemeState: () => ({ themeId: 'oled-cyan' })
  });

  // Before entering Immersive: zero child window allocated
  assert.equal(edge.pillWin, null);

  edge.setActive(true);
  assert.equal(edge.active, true);
  // Hotzone entry near top edge (y=52 within 8px of y=50 top edge) lazily materializes pill
  edge.evaluateCursorPoint({ x: 300, y: 52 }, { immediate: true });
  assert.ok(edge.pillWin, 'Pill window must materialize when revealed inside Immersive mode');
  assert.equal(edge.visible, true);

  edge.setActive(false);
  assert.equal(edge.active, false);
  assert.equal(edge.visible, false);
  assert.equal(edge.pillWin, null, 'Exiting Immersive must destroy pill window so 0 extra processes remain');
});
