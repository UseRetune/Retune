'use strict';

/**
 * Retune Unified Transcript & Lyrics Model (src/core/transcript-manager.js)
 *
 * Strictly distinguishes:
 *  - kind: 'lyrics' (music lyric text) | 'captions' (provider-supplied) | 'transcript' (local AI speech ASR)
 *  - provenance: 'provider-captions' | 'lrclib' | 'whisper-local-asr' | 'user-manual' | 'none'
 *  - timingState: 'verified' | 'predicted' | 'manual' | 'line-fallback' | 'caption-live'
 *
 * Never silently overwrites source text.
 */

const path = require('path');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const VALID_KINDS = new Set(['lyrics', 'captions', 'transcript']);
const VALID_PROVENANCE = new Set([
  'provider-captions',
  'lrclib',
  'whisper-local-asr',
  'user-manual',
  'none'
]);
const VALID_TIMING_STATES = new Set([
  'verified',
  'predicted',
  'manual',
  'line-fallback',
  'caption-live'
]);
const MAX_CACHE_ENTRIES = 200;

function detectTextDirection(text) {
  const s = String(text || '');
  if (/[\u0590-\u08FF]/.test(s)) return 'rtl';
  return 'ltr';
}

function normalizeLine(raw, idx) {
  if (!raw || typeof raw !== 'object') return null;
  const text = String(raw.text || '').trim();
  if (!text) return null;
  const startMs = Math.max(0, Math.round(Number(raw.startMs) || 0));
  const endMs = Math.max(startMs + 200, Math.round(Number(raw.endMs) || (startMs + 2500)));
  const words = Array.isArray(raw.words)
    ? raw.words
        .map((w) => {
          const wt = String(w?.text || '').trim();
          if (!wt) return null;
          const ws = Math.max(startMs, Math.round(Number(w?.startMs) || startMs));
          const we = Math.max(ws + 40, Math.round(Number(w?.endMs) || (ws + 240)));
          return {
            text: wt,
            startMs: ws,
            endMs: we,
            confidence: Number.isFinite(Number(w?.confidence)) ? Number(w.confidence) : null,
            timingState: VALID_TIMING_STATES.has(w?.timingState) ? w.timingState : 'line-fallback'
          };
        })
        .filter(Boolean)
    : [];
  return {
    id: String(raw.id || `tr-${idx + 1}`),
    startMs,
    endMs,
    text,
    dir: raw.dir === 'rtl' || raw.dir === 'ltr' ? raw.dir : detectTextDirection(text),
    confidence: Number.isFinite(Number(raw.confidence)) ? Number(raw.confidence) : null,
    timingState: VALID_TIMING_STATES.has(raw.timingState) ? raw.timingState : 'line-fallback',
    words
  };
}

function normalizeTranscriptSource(input = {}) {
  const kind = VALID_KINDS.has(input.kind) ? input.kind : 'transcript';
  const provenance = VALID_PROVENANCE.has(input.provenance) ? input.provenance : 'none';
  const timingState = VALID_TIMING_STATES.has(input.timingState) ? input.timingState : 'line-fallback';
  const lines = Array.isArray(input.lines)
    ? input.lines.map((l, i) => normalizeLine(l, i)).filter(Boolean)
    : [];
  lines.sort((a, b) => a.startMs - b.startMs);
  const fullText = lines.map((l) => l.text).join(' ');
  return {
    schema: 'retune.transcript.v1',
    kind,
    provenance,
    timingState,
    language: String(input.language || 'auto').slice(0, 16),
    dir: input.dir === 'rtl' || input.dir === 'ltr' ? input.dir : detectTextDirection(fullText),
    sourceLabel: String(
      input.sourceLabel ||
      (provenance === 'provider-captions'
        ? 'Provider Captions'
        : provenance === 'lrclib'
          ? 'LRCLIB Lyrics'
          : provenance === 'whisper-local-asr'
            ? 'Local Whisper AI'
            : provenance === 'user-manual'
              ? 'User Source'
              : 'None')
    ),
    videoKey: String(input.videoKey || '').slice(0, 128),
    title: String(input.title || '').slice(0, 200),
    artist: String(input.artist || '').slice(0, 160),
    durationSec: Math.max(0, Number(input.durationSec) || 0),
    updatedAt: Number(input.updatedAt) || Date.now(),
    lines
  };
}

function parseYouTubeMusicTitle(rawTitle = '', channelName = '') {
  const origTitle = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  const origChannel = String(channelName || '').replace(/\s+/g, ' ').trim();
  const isTopic = /\s*-\s*topic$/i.test(origChannel);
  const isVevo = /vevo$/i.test(origChannel);
  const musicMarkerRe = /\b(official\s+(music\s+)?video|official\s+audio|lyric\s*video|lyrics|visualizer|music\s+video|acoustic\s+session|live\s+at)\b/i;
  const hasMusicMarker = isTopic || isVevo || musicMarkerRe.test(origTitle);

  // Strip common YouTube video suffixes without altering core song title wording
  let clean = origTitle
    .replace(/\s*[\(\[]\s*(official\s*(music\s*)?video|official\s*audio|official\s*lyric\s*video|lyric\s*video|lyrics|audio|video|hd|4k|8k|remaster(?:ed)?(?:\s*\d{4})?|explicit|clean|visualizer|mv|m\/v)\s*[\)\]]/gi, '')
    .replace(/\s*\|\s*(official.*|lyrics.*|4k.*|hd.*)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  let artist = origChannel.replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').trim();
  let title = clean || origTitle;
  const dashSplit = clean.match(/^(.{1,60}?)\s+[-–—]\s+(.{1,100})$/);
  let didSplit = false;
  if (dashSplit) {
    const left = dashSplit[1].trim();
    const right = dashSplit[2].trim();
    // Avoid splitting on non-music patterns like "Episode 12 - News"
    if (!/^(ep\.?|episode|part|pt\.?|chapter|day|live|news|review|how to|why)\b/i.test(left)) {
      artist = left;
      title = right;
      didSplit = true;
    }
  }
  const hasPodcastChannel = /\b(podcast|lectures?|talks?|news|interviews?|university|academy|gaming|tv)\b/i.test(origChannel);
  return {
    artist: artist || origChannel,
    title: title || origTitle,
    isLikelyMusic: Boolean(hasMusicMarker || (didSplit && !hasPodcastChannel && !/\b(podcast|interview|lecture|tutorial|gameplay|walkthrough|news|reaction|documentary)\b/i.test(origTitle)))
  };
}

function searchTranscriptLines(lines = [], query = '') {
  const q = String(query || '').trim().toLowerCase();
  if (!Array.isArray(lines)) return [];
  if (!q) return lines.map((line, index) => ({ index, line }));
  const hits = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (String(line?.text || '').toLowerCase().includes(q)) {
      hits.push({ index: i, line });
    }
  }
  return hits;
}

class TranscriptCacheStore {
  constructor(userDataDir, options = {}) {
    this.userDataDir = userDataDir;
    this.maxEntries = Number(options.maxEntries) || MAX_CACHE_ENTRIES;
    this.filePath = path.join(userDataDir, 'retune-transcripts-cache.json');
    this.entries = this._load();
  }

  _load() {
    const saved = safeReadJson(this.filePath);
    if (saved && saved.entries && typeof saved.entries === 'object') {
      return saved.entries;
    }
    return {};
  }

  _save() {
    // Enforce LRU cap by updatedAt
    const keys = Object.keys(this.entries);
    if (keys.length > this.maxEntries) {
      keys.sort((a, b) => (Number(this.entries[a]?.updatedAt) || 0) - (Number(this.entries[b]?.updatedAt) || 0));
      for (const k of keys.slice(0, keys.length - this.maxEntries)) {
        delete this.entries[k];
      }
    }
    atomicWriteJson(this.filePath, {
      schema: 'retune.transcript-cache.v1',
      entries: this.entries
    });
  }

  get(videoKey) {
    const key = String(videoKey || '').trim().slice(0, 128);
    if (!key || !this.entries[key]) return null;
    return this.entries[key];
  }

  save(videoKey, record) {
    const key = String(videoKey || '').trim().slice(0, 128);
    if (!key) return null;
    const normalized = normalizeTranscriptSource({ ...record, videoKey: key, updatedAt: Date.now() });
    this.entries[key] = normalized;
    this._save();
    return normalized;
  }

  delete(videoKey) {
    const key = String(videoKey || '').trim().slice(0, 128);
    if (!key || !this.entries[key]) return false;
    delete this.entries[key];
    this._save();
    return true;
  }

  count() {
    return Object.keys(this.entries).length;
  }
}

module.exports = {
  detectTextDirection,
  normalizeTranscriptSource,
  parseYouTubeMusicTitle,
  searchTranscriptLines,
  TranscriptCacheStore
};
