'use strict';

/**
 * SharedAcousticAnalysisCache (src/core/shared-acoustic-cache.js)
 *
 * Eliminates duplicate neural GPU/CPU vocal extraction across RESONANCE,
 * SYLLABLE lyric alignment, and Target Vocal Identity / Extraction 3.0.
 * Entries are keyed deterministically by (trackKey/audioHash, vocalModelSha256, sampleRate).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_MAX_CACHE_BYTES = 1024 * 1024 * 1024; // 1 GiB bounded disk cache

class SharedAcousticAnalysisCache {
  constructor(userDataDir, opts = {}) {
    this.cacheDir = userDataDir ? path.join(userDataDir, 'acoustic-analysis-cache') : '';
    this.maxBytes = Math.max(64 * 1024 * 1024, Number(opts.maxBytes || DEFAULT_MAX_CACHE_BYTES));
    this.memoryIndex = new Map();
    if (this.cacheDir) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    }
  }

  static computeKey({ audioHash = '', trackKey = '', vocalModelSha256 = '', sampleRate = 48000 } = {}) {
    const raw = JSON.stringify({
      audioHash: String(audioHash || ''),
      trackKey: String(trackKey || ''),
      vocalModelSha256: String(vocalModelSha256 || 'none'),
      sampleRate: Number(sampleRate) || 48000
    });
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
  }

  static hashFileFast(filePath) {
    if (!filePath || !fs.existsSync(filePath)) return '';
    const stat = fs.statSync(filePath);
    const h = crypto.createHash('sha256');
    h.update(`${stat.size}:`);
    const fd = fs.openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(Math.min(65536, stat.size));
      fs.readSync(fd, head, 0, head.length, 0);
      h.update(head);
      if (stat.size > 65536) {
        const tailLen = Math.min(65536, stat.size - 65536);
        const tail = Buffer.alloc(tailLen);
        fs.readSync(fd, tail, 0, tailLen, stat.size - tailLen);
        h.update(tail);
      }
    } finally {
      fs.closeSync(fd);
    }
    return h.digest('hex');
  }

  _metaPath(key) {
    return path.join(this.cacheDir, `${key}.json`);
  }

  get(keyParams) {
    const key = typeof keyParams === 'string' ? keyParams : SharedAcousticAnalysisCache.computeKey(keyParams);
    const mem = this.memoryIndex.get(key);
    if (mem && (!mem.vocalsWavPath || fs.existsSync(mem.vocalsWavPath))) {
      mem.lastAccessAt = Date.now();
      return mem;
    }
    if (!this.cacheDir) return null;
    const mp = this._metaPath(key);
    if (!fs.existsSync(mp)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(mp, 'utf8'));
      if (!parsed || parsed.key !== key) return null;
      if (keyParams && typeof keyParams === 'object') {
        if (keyParams.vocalModelSha256 && parsed.vocalModelSha256 !== keyParams.vocalModelSha256) {
          return null;
        }
        if (keyParams.audioHash && parsed.audioHash && parsed.audioHash !== keyParams.audioHash) {
          return null;
        }
      }
      if (parsed.vocalsWavPath && !fs.existsSync(parsed.vocalsWavPath)) {
        return null;
      }
      parsed.lastAccessAt = Date.now();
      this.memoryIndex.set(key, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  put(keyParams, entryData = {}) {
    const key = SharedAcousticAnalysisCache.computeKey(keyParams);
    const record = {
      key,
      trackKey: String(keyParams?.trackKey || ''),
      audioHash: String(keyParams?.audioHash || ''),
      vocalModelSha256: String(keyParams?.vocalModelSha256 || 'none'),
      sampleRate: Number(keyParams?.sampleRate) || 48000,
      vocalsWavPath: entryData.vocalsWavPath || '',
      instrumentalWavPath: entryData.instrumentalWavPath || '',
      durationMs: Number(entryData.durationMs) || 0,
      backend: entryData.backend || '',
      createdAt: Date.now(),
      lastAccessAt: Date.now()
    };
    this.memoryIndex.set(key, record);
    if (this.cacheDir) {
      try {
        fs.writeFileSync(this._metaPath(key), JSON.stringify(record, null, 2));
        this._evictIfNeeded();
      } catch {
        // ignore disk cache write errors cleanly
      }
    }
    return record;
  }

  invalidateByModel(vocalModelSha256) {
    if (!vocalModelSha256) return 0;
    let removed = 0;
    for (const [k, v] of this.memoryIndex.entries()) {
      if (v.vocalModelSha256 === vocalModelSha256) {
        this.memoryIndex.delete(k);
        removed += 1;
      }
    }
    if (this.cacheDir && fs.existsSync(this.cacheDir)) {
      for (const f of fs.readdirSync(this.cacheDir)) {
        if (!f.endsWith('.json')) continue;
        try {
          const fp = path.join(this.cacheDir, f);
          const obj = JSON.parse(fs.readFileSync(fp, 'utf8'));
          if (obj?.vocalModelSha256 === vocalModelSha256) {
            if (obj.vocalsWavPath && obj.vocalsWavPath.startsWith(this.cacheDir) && fs.existsSync(obj.vocalsWavPath)) {
              fs.unlinkSync(obj.vocalsWavPath);
            }
            if (obj.instrumentalWavPath && obj.instrumentalWavPath.startsWith(this.cacheDir) && fs.existsSync(obj.instrumentalWavPath)) {
              fs.unlinkSync(obj.instrumentalWavPath);
            }
            fs.unlinkSync(fp);
            removed += 1;
          }
        } catch {}
      }
    }
    return removed;
  }

  clearAll() {
    this.memoryIndex.clear();
    if (!this.cacheDir || !fs.existsSync(this.cacheDir)) return { ok: true, freedBytes: 0 };
    let freed = 0;
    for (const f of fs.readdirSync(this.cacheDir)) {
      const fp = path.join(this.cacheDir, f);
      try {
        freed += fs.statSync(fp).size;
        fs.unlinkSync(fp);
      } catch {}
    }
    return { ok: true, freedBytes: freed };
  }

  getStats() {
    let bytes = 0;
    let files = 0;
    if (this.cacheDir && fs.existsSync(this.cacheDir)) {
      for (const f of fs.readdirSync(this.cacheDir)) {
        try {
          bytes += fs.statSync(path.join(this.cacheDir, f)).size;
          files += 1;
        } catch {}
      }
    }
    return { cacheDir: this.cacheDir, entries: this.memoryIndex.size, files, totalBytes: bytes, maxBytes: this.maxBytes };
  }

  _evictIfNeeded() {
    if (!this.cacheDir || !fs.existsSync(this.cacheDir)) return;
    const entries = fs.readdirSync(this.cacheDir).map((f) => {
      const fp = path.join(this.cacheDir, f);
      const st = fs.statSync(fp);
      return { fp, size: st.size, mtime: st.mtimeMs };
    });
    let total = entries.reduce((a, b) => a + b.size, 0);
    if (total <= this.maxBytes) return;
    entries.sort((a, b) => a.mtime - b.mtime);
    for (const item of entries) {
      if (total <= this.maxBytes * 0.8) break;
      try {
        fs.unlinkSync(item.fp);
        total -= item.size;
      } catch {}
    }
  }
}

module.exports = { SharedAcousticAnalysisCache };
