'use strict';

class DiagnosticsCollector {
  constructor() {
    this.startedAt = Date.now();
    this.startupTimingMs = null;
    this.adapterReports = new Map();
    this.errors = [];
  }

  setStartupTiming(ms) {
    this.startupTimingMs = Math.round(ms);
  }

  recordAdapterReport(tabId, report) {
    if (!tabId || !report || typeof report !== 'object') return;
    this.adapterReports.set(tabId, {
      tabId,
      recordedAt: Date.now(),
      ...report
    });
  }

  removeTab(tabId) {
    this.adapterReports.delete(tabId);
  }

  recordError(source, message, meta = {}) {
    this.errors.unshift({
      at: new Date().toISOString(),
      source: String(source || 'runtime'),
      message: String(message || 'Unknown error').slice(0, 400),
      meta
    });
    if (this.errors.length > 50) {
      this.errors.length = 50;
    }
  }

  buildReport({ nativeStatus, safeMode, tabsCount, extensionsCount } = {}) {
    const mem = process.memoryUsage();
    return {
      generatedAt: new Date().toISOString(),
      uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
      startupTimingMs: this.startupTimingMs,
      safeMode: Boolean(safeMode),
      tabsCount: Number(tabsCount) || 0,
      extensionsCount: Number(extensionsCount) || 0,
      memoryMb: {
        rss: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsed: Number((mem.heapUsed / (1024 * 1024)).toFixed(1))
      },
      nativeCore: nativeStatus || { rustAvailable: false },
      tabProbes: Array.from(this.adapterReports.values()),
      recentErrors: this.errors.slice(0, 20)
    };
  }
}

module.exports = { DiagnosticsCollector };
