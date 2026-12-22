'use strict';

/**
 * Retune Cross-Window Tab Drag Coordinator (src/desktop/tab-drag-coordinator.js)
 *
 * Implements browser-grade cross-window tab detachment, live WebContentsView re-parenting,
 * multi-monitor DPI target hit-testing, drop insertion previews, and transactional Escape cancel.
 * Reuses the real dragged secondary BrowserWindow instead of creating throwaway preview renderers.
 */

const { screen } = require('electron');

const TAB_STRIP_HIT_HEIGHT = 56;
const POLL_INTERVAL_MS = 16;

function clampWindowToWorkArea(bounds, workArea) {
  if (!bounds || !workArea) return bounds;
  const w = Math.min(bounds.width || 1120, workArea.width);
  const h = Math.min(bounds.height || 760, workArea.height);
  const x = Math.max(workArea.x, Math.min(bounds.x, workArea.x + workArea.width - w));
  const y = Math.max(workArea.y, Math.min(bounds.y, workArea.y + workArea.height - h));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
}

function hitTestTargetWindow(cursor, candidates = [], stripHeight = TAB_STRIP_HIT_HEIGHT) {
  if (!cursor || !Array.isArray(candidates)) return null;
  for (const cand of candidates) {
    if (!cand || !cand.bounds) continue;
    const b = cand.bounds;
    const inX = cursor.x >= b.x && cursor.x <= b.x + b.width;
    const inY = cursor.y >= b.y && cursor.y <= b.y + stripHeight;
    if (inX && inY) {
      const stripLeft = b.x + (cand.stripOffsetLeft || 120);
      const stripRight = b.x + b.width - (cand.stripOffsetRight || 260);
      const usableW = Math.max(120, stripRight - stripLeft);
      const rel = Math.max(0, Math.min(1, (cursor.x - stripLeft) / usableW));
      const count = Math.max(0, Number(cand.tabCount) || 0);
      const insertIndex = Math.round(rel * count);
      return {
        windowId: cand.windowId,
        insertIndex,
        tabCount: count
      };
    }
  }
  return null;
}

class TabDragCoordinator {
  constructor({ windowManager }) {
    this.wm = windowManager;
    this.activeDrag = null;
    this.pollTimer = null;
    this.lastPreviewWindowId = null;
  }

  isDragging() {
    return Boolean(this.activeDrag);
  }

  startCrossWindowDrag({
    tabId,
    sourceWindowId = 'main',
    cursorScreenX = null,
    cursorScreenY = null,
    offsetX = 110,
    offsetY = 18
  }) {
    if (this.activeDrag) this.cancelDrag();
    const entry = this.wm.tabViews.get(tabId);
    if (!entry) return { ok: false, reason: 'missing-tab' };

    const pt =
      typeof cursorScreenX === 'number' && typeof cursorScreenY === 'number'
        ? { x: Math.round(cursorScreenX), y: Math.round(cursorScreenY) }
        : screen.getCursorScreenPoint();

    const sourceTabs = this.wm.getTabsForWindow(sourceWindowId);
    const origIndex = Math.max(0, sourceTabs.findIndex((t) => t.id === tabId));

    // Reuse an existing single-tab secondary window directly if dragging its sole tab!
    let dragWindowId = null;
    let createdNewWindow = false;
    if (sourceWindowId !== 'main' && sourceTabs.length === 1) {
      dragWindowId = sourceWindowId;
    } else {
      const detached = this.wm.detachTab(tabId, {
        sourceWindowId,
        bounds: {
          x: pt.x - offsetX,
          y: pt.y - offsetY,
          width: 1120,
          height: 760
        },
        focus: true
      });
      if (!detached?.detached || !detached.windowId) {
        return { ok: false, reason: 'detach-failed' };
      }
      dragWindowId = detached.windowId;
      createdNewWindow = true;
    }

    const dragSec = this.wm.secondaryWindows.get(dragWindowId);
    const dragWin = dragSec?.win;
    if (!dragWin || dragWin.isDestroyed()) {
      return { ok: false, reason: 'drag-window-destroyed' };
    }

    this.activeDrag = {
      tabId,
      sourceWindowId,
      sourceIndex: origIndex,
      dragWindowId,
      createdNewWindow,
      offsetX: Math.max(40, Math.min(240, Number(offsetX) || 110)),
      offsetY: Math.max(8, Math.min(36, Number(offsetY) || 18)),
      targetHit: null,
      startedAt: Date.now()
    };

    this._pushWindowPreview(dragWindowId, { isBeingDragged: true });
    this._startPolling();
    this.updateDragAtPoint(pt);
    return { ok: true, dragWindowId, tabId };
  }

  _startPolling() {
    this._stopPolling();
    this.pollTimer = setInterval(() => {
      if (!this.activeDrag) {
        this._stopPolling();
        return;
      }
      const pt = screen.getCursorScreenPoint();
      this.updateDragAtPoint(pt);
    }, POLL_INTERVAL_MS);
    if (this.pollTimer.unref) this.pollTimer.unref();
  }

  _stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  _collectCandidateTargets(excludeWindowId) {
    const cands = [];
    if (excludeWindowId !== 'main' && this.wm.shellWindow && !this.wm.shellWindow.isDestroyed()) {
      const ws = this.wm.workspaceStore.getActiveWorkspace();
      const mainTabCount = ws.tabs.filter((t) => {
        const e = this.wm.tabViews.get(t.id);
        return !e || e.windowId === 'main';
      }).length;
      cands.push({
        windowId: 'main',
        bounds: this.wm.shellWindow.getBounds(),
        tabCount: mainTabCount,
        stripOffsetLeft: 185,
        stripOffsetRight: 290
      });
    }
    for (const [winId, sec] of this.wm.secondaryWindows) {
      if (winId === excludeWindowId || !sec?.win || sec.win.isDestroyed()) continue;
      cands.push({
        windowId: winId,
        bounds: sec.win.getBounds(),
        tabCount: sec.tabIds.length,
        stripOffsetLeft: 20,
        stripOffsetRight: 185
      });
    }
    return cands;
  }

  _pushWindowPreview(windowId, payload) {
    if (windowId === 'main') {
      if (this.wm.shellWindow && !this.wm.shellWindow.isDestroyed()) {
        this.wm.shellWindow.webContents.send('retune:drag-preview', payload);
      }
      return;
    }
    const sec = this.wm.secondaryWindows.get(windowId);
    if (sec?.win && !sec.win.isDestroyed()) {
      sec.win.webContents.send('retune-secondary:drag-preview', payload);
    }
  }

  _clearAllPreviews() {
    if (this.lastPreviewWindowId) {
      this._pushWindowPreview(this.lastPreviewWindowId, { active: false });
      this.lastPreviewWindowId = null;
    }
    this._pushWindowPreview('main', { active: false });
    for (const [winId] of this.wm.secondaryWindows) {
      this._pushWindowPreview(winId, { active: false });
    }
  }

  updateDragAtPoint(cursor) {
    if (!this.activeDrag || !cursor) return null;
    const sec = this.wm.secondaryWindows.get(this.activeDrag.dragWindowId);
    const dragWin = sec?.win;
    if (!dragWin || dragWin.isDestroyed()) {
      this.cancelDrag();
      return null;
    }

    const curBounds = dragWin.getBounds();
    const nextX = Math.round(cursor.x - this.activeDrag.offsetX);
    const nextY = Math.round(cursor.y - this.activeDrag.offsetY);
    dragWin.setBounds({ x: nextX, y: nextY, width: curBounds.width, height: curBounds.height });

    const candidates = this._collectCandidateTargets(this.activeDrag.dragWindowId);
    const hit = hitTestTargetWindow(cursor, candidates);
    this.activeDrag.targetHit = hit;

    if (this.lastPreviewWindowId && this.lastPreviewWindowId !== hit?.windowId) {
      this._pushWindowPreview(this.lastPreviewWindowId, { active: false });
    }
    if (hit) {
      this._pushWindowPreview(hit.windowId, {
        active: true,
        insertIndex: hit.insertIndex,
        tabId: this.activeDrag.tabId
      });
      this.lastPreviewWindowId = hit.windowId;
    } else {
      this.lastPreviewWindowId = null;
    }
    return hit;
  }

  completeDrag(explicitTarget = null) {
    if (!this.activeDrag) return { ok: false, reason: 'no-active-drag' };
    const drag = this.activeDrag;
    this.activeDrag = null;
    this._stopPolling();
    this._clearAllPreviews();

    const hit = explicitTarget || drag.targetHit;
    if (hit && hit.windowId && hit.windowId !== drag.dragWindowId) {
      const moved = this.wm.moveTabToWindow(drag.tabId, hit.windowId, {
        insertIndex: hit.insertIndex,
        activate: true
      });
      return { ok: true, action: 'transferred', ...moved };
    }

    // Drop into free desktop space -> finalize secondary window clamped inside nearest display workArea
    const sec = this.wm.secondaryWindows.get(drag.dragWindowId);
    if (sec?.win && !sec.win.isDestroyed()) {
      const b = sec.win.getBounds();
      const disp = screen.getDisplayNearestPoint({ x: b.x + Math.round(b.width / 2), y: b.y + 18 });
      const clamped = clampWindowToWorkArea(b, disp.workArea);
      sec.win.setBounds(clamped);
      sec.win.focus();
    }
    this.wm.broadcastState();
    return { ok: true, action: 'detached-window', windowId: drag.dragWindowId, tabId: drag.tabId };
  }

  cancelDrag() {
    if (!this.activeDrag) return { ok: false, reason: 'no-active-drag' };
    const drag = this.activeDrag;
    this.activeDrag = null;
    this._stopPolling();
    this._clearAllPreviews();

    // Restore tab cleanly back to its original window and index
    if (drag.dragWindowId !== drag.sourceWindowId) {
      this.wm.moveTabToWindow(drag.tabId, drag.sourceWindowId, {
        insertIndex: drag.sourceIndex,
        activate: true
      });
    }
    this.wm.broadcastState();
    return { ok: true, canceled: true, tabId: drag.tabId, restoredWindowId: drag.sourceWindowId };
  }

  dispose() {
    this._stopPolling();
    this.activeDrag = null;
  }
}

module.exports = {
  TabDragCoordinator,
  hitTestTargetWindow,
  clampWindowToWorkArea,
  TAB_STRIP_HIT_HEIGHT
};
