'use strict';

/**
 * Mouse-Discoverable Immersive Edge Reveal Controller (src/desktop/immersive-edge-reveal.js)
 *
 * Lazily hosts a small transparent floating BrowserWindow (`immersive-pill.html`) ONLY while
 * Immersive Mode is active. Never resizes guest WebContentsViews or intercepts normal clicks
 * near the website header. Destroyed immediately when exiting Immersive Mode (0px / 0-process idle).
 */

const path = require('path');
const { BrowserWindow, screen } = require('electron');

const PILL_WIDTH = 264;
const PILL_HEIGHT = 50;
const HOTZONE_PX = 8;
const LEAVE_ZONE_PX = 66;
const INTENT_DELAY_MS = 155;
const HIDE_DELAY_MS = 300;

class ImmersiveEdgeReveal {
  constructor({ repoRoot, getHostWindow, onReturnWorkspace, onOpenLauncher, getThemeState }) {
    this.repoRoot = repoRoot;
    this.getHostWindow = getHostWindow;
    this.onReturnWorkspace = onReturnWorkspace;
    this.onOpenLauncher = onOpenLauncher;
    this.getThemeState = getThemeState;

    this.pillWin = null;
    this.active = false;
    this.visible = false;
    this.manualPinned = false;
    this.pillHovered = false;
    this.pillFocused = false;
    this.hotzoneEnteredAt = 0;

    this.pollTimer = null;
    this.intentTimer = null;
    this.hideTimer = null;
  }

  _ensurePillWindow() {
    if (this.pillWin && !this.pillWin.isDestroyed()) return this.pillWin;
    const hostWin = this.getHostWindow();
    if (!hostWin || hostWin.isDestroyed()) return null;

    const preloadPath = path.join(this.repoRoot, 'src', 'desktop', 'immersive-pill-preload.js');
    const htmlPath = path.join(this.repoRoot, 'src', 'desktop', 'immersive-pill.html');

    const pill = new BrowserWindow({
      width: PILL_WIDTH,
      height: PILL_HEIGHT,
      parent: hostWin,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      hasShadow: false,
      focusable: false,
      show: false,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    });

    pill.on('closed', () => {
      if (this.pillWin === pill) {
        this.pillWin = null;
        this.visible = false;
      }
    });
    pill.webContents.on('did-finish-load', () => {
      this._pushState();
    });
    pill.loadFile(htmlPath);
    this.pillWin = pill;
    this._syncBounds();
    return pill;
  }

  _syncBounds() {
    if (!this.pillWin || this.pillWin.isDestroyed()) return;
    const hostWin = this.getHostWindow();
    if (!hostWin || hostWin.isDestroyed()) return;
    const b = hostWin.getContentBounds();
    const x = Math.round(b.x + (b.width - PILL_WIDTH) / 2);
    const y = Math.round(b.y + 4);
    this.pillWin.setBounds({ x, y, width: PILL_WIDTH, height: PILL_HEIGHT });
  }

  _pushState() {
    if (!this.pillWin || this.pillWin.isDestroyed()) return;
    const themeState = this.getThemeState ? this.getThemeState() : {};
    this.pillWin.webContents.send('retune-immersive:state', {
      visible: this.visible,
      theme: themeState.shellTheme || 'oled-cyan',
      visualQuality: themeState.visualQuality || 'pizzazz'
    });
  }

  _clearTimers() {
    if (this.intentTimer) {
      clearTimeout(this.intentTimer);
      this.intentTimer = null;
    }
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  showPill() {
    this._clearTimers();
    const pill = this._ensurePillWindow();
    if (!pill || pill.isDestroyed()) return;
    this._syncBounds();
    this.visible = true;
    if (!pill.isVisible()) {
      pill.showInactive();
    }
    this._pushState();
  }

  hidePill() {
    this._clearTimers();
    if (this.manualPinned || this.pillHovered || this.pillFocused) return;
    this.visible = false;
    this._pushState();
    if (this.pillWin && !this.pillWin.isDestroyed()) {
      setTimeout(() => {
        if (!this.visible && this.pillWin && !this.pillWin.isDestroyed() && this.pillWin.isVisible()) {
          this.pillWin.hide();
        }
      }, 210);
    }
  }

  setManualPinned(flag) {
    this.manualPinned = Boolean(flag);
    if (this.manualPinned && this.active) {
      this.showPill();
    } else if (!this.manualPinned) {
      this.hidePill();
    }
    return this.visible;
  }

  setHover(flag) {
    this.pillHovered = Boolean(flag);
    if (this.pillHovered) {
      this._clearTimers();
    } else if (this.active && !this.manualPinned && !this.pillFocused) {
      this.evaluateCursorPoint(screen.getCursorScreenPoint());
    }
  }

  setFocus(flag) {
    this.pillFocused = Boolean(flag);
    if (!this.pillFocused && this.active && !this.manualPinned && !this.pillHovered) {
      this.evaluateCursorPoint(screen.getCursorScreenPoint());
    }
  }

  /**
   * Evaluates screen DIP pointer coordinates relative to the host window's top edge.
   * Exposed cleanly so live E2E & unit tests can exercise edge-reveal deterministically.
   */
  evaluateCursorPoint(pt, { immediate = false } = {}) {
    if (!this.active || !pt) return;
    const hostWin = this.getHostWindow();
    if (!hostWin || hostWin.isDestroyed() || !hostWin.isVisible() || hostWin.isMinimized()) return;

    const b = hostWin.getContentBounds();
    const insideX = pt.x >= b.x && pt.x <= b.x + b.width;
    const relY = pt.y - b.y;
    const inHotzone = insideX && relY >= 0 && relY <= HOTZONE_PX;
    const inKeepZone = insideX && relY >= -4 && relY <= LEAVE_ZONE_PX;

    if (inHotzone) {
      if (this.hideTimer) {
        clearTimeout(this.hideTimer);
        this.hideTimer = null;
      }
      if (!this.visible && !this.intentTimer) {
        if (immediate) {
          this.showPill();
        } else {
          this.intentTimer = setTimeout(() => {
            this.intentTimer = null;
            this.showPill();
          }, INTENT_DELAY_MS);
        }
      }
      return;
    }

    if (this.intentTimer) {
      clearTimeout(this.intentTimer);
      this.intentTimer = null;
    }

    if (this.visible && !inKeepZone && !this.manualPinned && !this.pillHovered && !this.pillFocused) {
      if (!this.hideTimer) {
        if (immediate) {
          this.hidePill();
        } else {
          this.hideTimer = setTimeout(() => {
            this.hideTimer = null;
            this.hidePill();
          }, HIDE_DELAY_MS);
        }
      }
    } else if (inKeepZone && this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  setActive(flag) {
    const next = Boolean(flag);
    if (this.active === next) {
      if (next) this._syncBounds();
      return;
    }
    this.active = next;
    if (next) {
      this.manualPinned = false;
      this.pillHovered = false;
      this.pillFocused = false;
      if (!this.pollTimer) {
        this.pollTimer = setInterval(() => {
          this.evaluateCursorPoint(screen.getCursorScreenPoint());
        }, 48);
        if (this.pollTimer.unref) this.pollTimer.unref();
      }
    } else {
      this.destroy();
    }
  }

  destroy() {
    this.active = false;
    this.manualPinned = false;
    this.pillHovered = false;
    this.pillFocused = false;
    this.visible = false;
    this._clearTimers();
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.pillWin && !this.pillWin.isDestroyed()) {
      this.pillWin.close();
    }
    this.pillWin = null;
  }

  getStatus() {
    return {
      active: this.active,
      visible: this.visible,
      manualPinned: this.manualPinned,
      hasPillWindow: Boolean(this.pillWin && !this.pillWin.isDestroyed()),
      bounds: this.pillWin && !this.pillWin.isDestroyed() ? this.pillWin.getBounds() : null
    };
  }
}

module.exports = {
  ImmersiveEdgeReveal,
  PILL_WIDTH,
  PILL_HEIGHT,
  HOTZONE_PX,
  LEAVE_ZONE_PX
};
