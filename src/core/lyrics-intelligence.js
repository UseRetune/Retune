'use strict';

/**
 * Retune Lyrics Intelligence Core (src/core/lyrics-intelligence.js)
 *
 * Unified local-first lyrics platform:
 *  - LRC, Enhanced LRC (eLRC), W3C TTML, and retune.audiomap.v2 interchange
 *  - LRCLIB search/ranking, version comparison, persistent selection & history
 *  - Official LRCLIB Proof-of-Work challenge solver (`X-Publish-Token`)
 *  - Timing drift & transcript discrepancy analyzer (non-destructive)
 *  - Opt-in Autonomous Contribution Manager with strict quality, rights,
 *    deduplication, rate-limit, withdrawal, and zero-PII/zero-audio guards
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const CONTRIB_SCHEMA = 'retune.lyrics.contrib.v1';
const VERSIONS_SCHEMA = 'retune.lyrics.versions.v1';
const TIMING_EXT_SCHEMA = 'retune.lyrics-timing.v1';
const LRCLIB_USER_AGENT = 'Retune v0.0.1 (https://github.com/UseRetune/Retune)';
const MAX_LYRICS_INPUT_BYTES = 2 * 1024 * 1024; // 2 MiB DoS cap
const MAX_LYRICS_LINES = 4000;
const MAX_WORDS_PER_LINE = 128;
const MAX_TOTAL_WORDS = 25000;
const MAX_TIMESTAMP_MS = 6 * 3600 * 1000; // 6 hours
const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasForbiddenKeysDeep(obj, seen = new Set()) {
  if (!obj || typeof obj !== 'object') return false;
  if (seen.has(obj)) return false;
  seen.add(obj);
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_JSON_KEYS.has(key)) return true;
    if (hasForbiddenKeysDeep(obj[key], seen)) return true;
  }
  return false;
}

function computeLyricRevisionHash(lines = []) {
  const norm = (Array.isArray(lines) ? lines : [])
    .map((l) => `${Math.round(Number(l?.startMs) || 0)}:${normalizeWordsText(l?.text || '')}`)
    .join('\n');
  return sha256(norm).slice(0, 16);
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str || ''), 'utf8').digest('hex');
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function formatLrcTs(ms, sep = '[', close = ']') {
  const clamped = Math.max(0, Math.round(Number(ms) || 0));
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const cs = Math.floor((clamped % 1000) / 10);
  return `${sep}${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}${close}`;
}

function formatTtmlTs(ms) {
  const clamped = Math.max(0, Math.round(Number(ms) || 0));
  const hrs = Math.floor(clamped / 3600000);
  const mins = Math.floor((clamped % 3600000) / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const remMs = clamped % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(remMs).padStart(3, '0')}`;
}

function parseTsToMs(raw) {
  const s = String(raw || '').trim();
  if (!s) return 0;
  const hms = s.match(/^(\d+):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (hms) {
    const frac = (hms[4] || '').padEnd(3, '0');
    return Number(hms[1]) * 3600000 + Number(hms[2]) * 60000 + Number(hms[3]) * 1000 + Number(frac);
  }
  const ms = s.match(/^(\d+):(\d{2})(?:[.:](\d{1,3}))?$/);
  if (ms) {
    const frac = (ms[3] || '').padEnd(3, '0');
    return Number(ms[1]) * 60000 + Number(ms[2]) * 1000 + Number(frac);
  }
  const sec = Number(s.replace(/s$/i, ''));
  return Number.isFinite(sec) ? Math.max(0, Math.round(sec * 1000)) : 0;
}

function normalizeWordsText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wordSimilarity(aStr, bStr) {
  const a = normalizeWordsText(aStr).split(' ').filter(Boolean);
  const b = normalizeWordsText(bStr).split(' ').filter(Boolean);
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const sa = new Set(a);
  const sb = new Set(b);
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter += 1;
  return inter / (sa.size + sb.size - inter);
}

// ---------- Interchange Formats: LRC / Enhanced LRC / TTML / AudioMap v2 ----------

function parseLrc(rawText) {
  const lines = [];
  const rawLines = String(rawText || '').split(/\r?\n/);
  const tagRe = /^\[(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)\]\s*(.*)$/;
  for (const raw of rawLines) {
    const m = raw.trim().match(tagRe);
    if (!m) continue;
    const startMs = parseTsToMs(m[1]);
    const body = m[2] || '';
    const cleaned = body.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').replace(/\s+/g, ' ').trim();
    lines.push({
      id: `line-${lines.length + 1}`,
      startMs,
      endMs: startMs + 3500,
      text: cleaned,
      participantId: 'lead',
      words: []
    });
  }
  for (let i = 0; i < lines.length - 1; i += 1) {
    lines[i].endMs = Math.max(lines[i].startMs + 300, lines[i + 1].startMs);
  }
  return lines;
}

function parseEnhancedLrc(rawText) {
  const lines = [];
  const rawLines = String(rawText || '').split(/\r?\n/);
  const lineRe = /^\[(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)\]\s*(.*)$/;
  const wordTagRe = /<(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)>\s*([^<]+)/g;
  for (const raw of rawLines) {
    const m = raw.trim().match(lineRe);
    if (!m) continue;
    const lineStartMs = parseTsToMs(m[1]);
    const body = m[2] || '';
    const words = [];
    let wm;
    while ((wm = wordTagRe.exec(body)) !== null) {
      const ws = parseTsToMs(wm[1]);
      const tok = wm[2].trim();
      if (!tok) continue;
      for (const part of tok.split(/\s+/).filter(Boolean)) {
        words.push({ text: part, startMs: ws, endMs: ws + 250, confidence: 0.9 });
      }
    }
    for (let i = 0; i < words.length - 1; i += 1) {
      words[i].endMs = Math.max(words[i].startMs + 40, words[i + 1].startMs);
    }
    const cleanText = words.length > 0
      ? words.map((w) => w.text).join(' ')
      : body.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
    lines.push({
      id: `line-${lines.length + 1}`,
      startMs: lineStartMs,
      endMs: words.length > 0 ? Math.max(lineStartMs + 400, words[words.length - 1].endMs) : lineStartMs + 3500,
      text: cleanText,
      participantId: 'lead',
      fallbackToLine: words.length === 0,
      words
    });
  }
  for (let i = 0; i < lines.length - 1; i += 1) {
    const lastWEnd = lines[i].words?.length ? lines[i].words[lines[i].words.length - 1].endMs : lines[i].startMs + 300;
    lines[i].endMs = Math.max(lines[i].startMs + 300, Math.min(lines[i + 1].startMs, Math.max(lastWEnd, lines[i + 1].startMs)));
  }
  return lines;
}

function exportLrc(lines = []) {
  return lines
    .filter((l) => l && String(l.text || '').trim())
    .map((l) => `${formatLrcTs(l.startMs)} ${String(l.text).trim()}`)
    .join('\n');
}

function exportEnhancedLrc(lines = []) {
  return lines
    .filter((l) => l && String(l.text || '').trim())
    .map((l) => {
      const head = formatLrcTs(l.startMs);
      if (!l.fallbackToLine && Array.isArray(l.words) && l.words.length > 0 && !l.predicted) {
        const body = l.words.map((w) => `${formatLrcTs(w.startMs, '<', '>')}${String(w.text || '').trim()}`).join(' ');
        const endMark = formatLrcTs(l.words[l.words.length - 1].endMs, '<', '>');
        return `${head} ${body}${endMark}`;
      }
      return `${head} ${String(l.text).trim()}`;
    })
    .join('\n');
}

function exportTtml(lines = [], meta = {}) {
  const title = escapeXml(meta.title || '');
  const artist = escapeXml(meta.artist || '');
  const lang = escapeXml(meta.language || 'en');
  const body = lines
    .filter((l) => l && String(l.text || '').trim())
    .map((l) => {
      const ls = formatTtmlTs(l.startMs);
      const le = formatTtmlTs(Math.max((Number(l.startMs) || 0) + 200, Number(l.endMs) || (Number(l.startMs) || 0) + 3000));
      const agent = l.participantId ? ` ttm:agent="${escapeXml(l.participantId)}"` : '';
      if (!l.fallbackToLine && Array.isArray(l.words) && l.words.length > 0 && !l.predicted) {
        const spans = l.words.map((w) => {
          const ws = formatTtmlTs(w.startMs);
          const we = formatTtmlTs(Math.max((Number(w.startMs) || 0) + 40, Number(w.endMs) || (Number(w.startMs) || 0) + 200));
          return `<span begin="${ws}" end="${we}">${escapeXml(w.text)}</span>`;
        }).join(' ');
        return `      <p begin="${ls}" end="${le}"${agent}>${spans}</p>`;
      }
      return `      <p begin="${ls}" end="${le}"${agent}>${escapeXml(l.text)}</p>`;
    })
    .join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xml:lang="${lang}">`,
    '  <head>',
    '    <metadata>',
    `      <ttm:title>${title}</ttm:title>`,
    `      <ttm:desc>${artist}</ttm:desc>`,
    '    </metadata>',
    '  </head>',
    '  <body>',
    '    <div>',
    body,
    '    </div>',
    '  </body>',
    '</tt>'
  ].join('\n');
}

function parseTtml(xml) {
  const src = String(xml || '');
  const lines = [];
  const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let pm;
  while ((pm = pRe.exec(src)) !== null) {
    const attrs = pm[1] || '';
    const inner = pm[2] || '';
    const beginM = attrs.match(/\bbegin="([^"]+)"/i);
    const endM = attrs.match(/\bend="([^"]+)"/i);
    const agentM = attrs.match(/\bttm:agent="([^"]+)"/i);
    const startMs = parseTsToMs(beginM ? beginM[1] : '0');
    const endMs = endM ? Math.max(startMs + 100, parseTsToMs(endM[1])) : startMs + 3500;

    const words = [];
    const spanRe = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi;
    let sm;
    while ((sm = spanRe.exec(inner)) !== null) {
      const sa = sm[1] || '';
      const sb = sa.match(/\bbegin="([^"]+)"/i);
      const se = sa.match(/\bend="([^"]+)"/i);
      const txt = unescapeXml(sm[2].replace(/<[^>]+>/g, '')).trim();
      if (!txt) continue;
      const ws = sb ? parseTsToMs(sb[1]) : startMs;
      const we = se ? Math.max(ws + 40, parseTsToMs(se[1])) : ws + 200;
      words.push({ text: txt, startMs: ws, endMs: we, confidence: 0.9 });
    }
    const plain = words.length > 0
      ? words.map((w) => w.text).join(' ')
      : unescapeXml(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (!plain) continue;
    lines.push({
      id: `line-${lines.length + 1}`,
      startMs,
      endMs,
      text: plain,
      participantId: agentM ? agentM[1] : 'lead',
      fallbackToLine: words.length === 0,
      words
    });
  }
  return lines;
}

function audioMapV2ToLyricsLines(map) {
  const lanes = map?.lyricTiming?.lanes;
  if (!Array.isArray(lanes) || lanes.length === 0) return [];
  const out = [];
  for (const lane of lanes) {
    for (const ln of lane.lines || []) {
      out.push({
        ...ln,
        participantId: ln.participantId || lane.participantId || 'lead'
      });
    }
  }
  out.sort((a, b) => (Number(a.startMs) || 0) - (Number(b.startMs) || 0));
  return out;
}

function lyricsLinesToAudioMapV2(lines = [], meta = {}, existingMap = null) {
  const byPart = new Map();
  for (const ln of lines) {
    const pid = ln.participantId || 'lead';
    if (!byPart.has(pid)) byPart.set(pid, []);
    byPart.get(pid).push(ln);
  }
  const participants = Array.isArray(existingMap?.participants) && existingMap.participants.length > 0
    ? existingMap.participants
    : Array.from(byPart.keys()).map((pid, idx) => ({
        id: pid,
        displayName: pid === 'lead' ? 'Lead Vocal' : pid,
        color: idx === 0 ? '#d8b66a' : '#5eead4'
      }));
  const lanes = Array.from(byPart.entries()).map(([pid, list]) => ({
    id: `lane-${pid}`,
    participantId: pid,
    laneKind: pid === 'lead' ? 'lead' : 'harmony',
    label: participants.find((p) => p.id === pid)?.displayName || pid,
    lines: list
  }));
  return {
    ...(existingMap || {}),
    schema: 'retune.audiomap.v2',
    schemaVersion: 2,
    id: existingMap?.id || `retune-map-${sha256(`${meta.title}|${meta.artist}`).slice(0, 10)}`,
    version: existingMap?.version || '1.0.0',
    title: meta.title || existingMap?.title || 'Untitled',
    license: existingMap?.license || 'CC-BY-4.0',
    recording: {
      provider: meta.provider || existingMap?.recording?.provider || 'youtube-music',
      providerId: meta.providerId || meta.trackId || existingMap?.recording?.providerId || 'unknown',
      title: meta.title || existingMap?.recording?.title || '',
      artist: meta.artist || existingMap?.recording?.artist || '',
      durationMs: Math.round(Number(meta.durationMs) || Number(existingMap?.recording?.durationMs) || 0),
      versionKind: meta.versionKind || 'album',
      offsetMs: Number(existingMap?.recording?.offsetMs) || 0
    },
    participants,
    annotations: existingMap?.annotations || [],
    lyricTiming: { version: 2, lanes }
  };
}

// ---------- LRCLIB Lyricsfile v1.0 YAML (Zero-Dependency Parser/Exporter) ----------

function unquoteYamlScalar(raw) {
  const s = String(raw ?? '').trim();
  if (s === '' || s === 'null' || s === '~') return '';
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s.slice(1, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function quoteYamlString(val) {
  const s = String(val ?? '');
  return `'${s.replace(/'/g, "''")}'`;
}

function parseLyricsfileYaml(yamlText) {
  const src = String(yamlText || '');
  if (!src.trim()) return { version: '', metadata: {}, lines: [], plain: '' };
  if (Buffer.byteLength(src, 'utf8') > MAX_LYRICS_INPUT_BYTES) {
    throw new Error(`Lyricsfile YAML exceeds ${MAX_LYRICS_INPUT_BYTES} byte limit.`);
  }
  const rows = src.split(/\r?\n/);
  const result = { version: '', metadata: {}, lines: [], plain: '' };
  let section = ''; // 'metadata' | 'lines' | 'plain'
  let curLine = null;
  let curWord = null;
  let inWords = false;
  let lineIndent = -1;
  let wordIndent = -1;
  let plainBuf = [];
  let plainIndent = -1;

  const flushWord = () => {
    if (curWord && curLine) {
      curLine.words.push(curWord);
    }
    curWord = null;
  };
  const flushLine = () => {
    flushWord();
    if (curLine) {
      result.lines.push(curLine);
    }
    curLine = null;
    inWords = false;
    wordIndent = -1;
  };

  for (let i = 0; i < rows.length; i += 1) {
    const raw = rows[i];
    if (section === 'plain') {
      if (raw.trim() === '') {
        plainBuf.push('');
        continue;
      }
      const indent = raw.match(/^(\s*)/)[1].length;
      if (plainIndent < 0) {
        if (indent === 0) {
          section = '';
        } else {
          plainIndent = indent;
          plainBuf.push(raw.slice(plainIndent));
          continue;
        }
      } else if (indent >= plainIndent) {
        plainBuf.push(raw.slice(plainIndent));
        continue;
      } else {
        section = '';
      }
    }

    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') continue;
    const indent = raw.match(/^(\s*)/)[1].length;

    if (indent === 0) {
      const top = trimmed.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (top) {
        flushLine();
        const key = top[1];
        const val = top[2];
        if (FORBIDDEN_JSON_KEYS.has(key)) continue;
        if (key === 'version') {
          result.version = String(unquoteYamlScalar(val));
          section = '';
        } else if (key === 'metadata') {
          section = 'metadata';
        } else if (key === 'lines') {
          section = 'lines';
        } else if (key === 'plain') {
          section = 'plain';
          plainIndent = -1;
          plainBuf = [];
          if (val && val !== '|' && val !== '|-') {
            plainBuf.push(String(unquoteYamlScalar(val)));
            section = '';
          }
        } else {
          section = '';
        }
        continue;
      }
    }

    if (section === 'metadata') {
      const kv = trimmed.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (kv && !FORBIDDEN_JSON_KEYS.has(kv[1])) {
        result.metadata[kv[1]] = unquoteYamlScalar(kv[2]);
      }
      continue;
    }

    if (section === 'lines') {
      if (result.lines.length >= MAX_LYRICS_LINES) break;
      const lineItem = trimmed.match(/^-\s+([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (lineItem && (lineIndent < 0 || indent <= lineIndent)) {
        flushLine();
        lineIndent = indent;
        curLine = {
          id: `line-${result.lines.length + 1}`,
          text: '',
          startMs: 0,
          endMs: null,
          participantId: 'lead',
          words: [],
          hasExplicitWords: false
        };
        const k = lineItem[1];
        const v = unquoteYamlScalar(lineItem[2]);
        if (k === 'text') curLine.text = String(v ?? '');
        else if (k === 'start_ms') curLine.startMs = Number(v) || 0;
        else if (k === 'end_ms' && v !== '') curLine.endMs = Number(v) || 0;
        else if (k === 'participant_id' && v) curLine.participantId = String(v);
        continue;
      }
      if (curLine && inWords && lineItem && indent > lineIndent) {
        flushWord();
        wordIndent = indent;
        if (curLine.words.length < MAX_WORDS_PER_LINE) {
          curWord = { text: '', startMs: curLine.startMs, endMs: null };
          const k = lineItem[1];
          const v = unquoteYamlScalar(lineItem[2]);
          if (k === 'text') curWord.text = String(v ?? '');
          else if (k === 'start_ms') curWord.startMs = Number(v) || 0;
          else if (k === 'end_ms' && v !== '') curWord.endMs = Number(v) || 0;
        }
        continue;
      }
      const kv = trimmed.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (kv && curLine) {
        const k = kv[1];
        const rawVal = kv[2];
        const v = unquoteYamlScalar(rawVal);
        if (inWords && curWord && wordIndent >= 0 && indent > wordIndent) {
          if (k === 'text') curWord.text = String(v ?? '');
          else if (k === 'start_ms') curWord.startMs = Number(v) || 0;
          else if (k === 'end_ms' && v !== '') curWord.endMs = Number(v) || 0;
          continue;
        }
        if (k === 'words' && indent > lineIndent) {
          inWords = rawVal.trim() !== '[]';
          wordIndent = -1;
          curLine.hasExplicitWords = true;
          continue;
        }
        if (indent > lineIndent) {
          inWords = false;
          wordIndent = -1;
          if (k === 'text') curLine.text = String(v ?? '');
          else if (k === 'start_ms') curLine.startMs = Number(v) || 0;
          else if (k === 'end_ms' && v !== '') curLine.endMs = Number(v) || 0;
          else if (k === 'participant_id' && v) curLine.participantId = String(v);
        }
      }
    }
  }
  flushLine();
  result.plain = plainBuf.join('\n').trim();

  const offsetMs = Number(result.metadata.offset_ms) || 0;
  const outLines = [];
  for (let i = 0; i < result.lines.length; i += 1) {
    const ln = result.lines[i];
    const text = String(ln.text || '').trim();
    if (!text) continue; // skip empty spacer entries in Lyricsfile
    const sMs = Math.max(0, Math.round((Number(ln.startMs) || 0) + offsetMs));
    let nextStart = null;
    for (let j = i + 1; j < result.lines.length; j += 1) {
      if (result.lines[j].startMs != null) {
        nextStart = Math.max(0, Math.round(Number(result.lines[j].startMs) + offsetMs));
        break;
      }
    }
    const eMs = ln.endMs != null && Number(ln.endMs) + offsetMs > sMs
      ? Math.round(Number(ln.endMs) + offsetMs)
      : (nextStart != null && nextStart > sMs ? nextStart : sMs + 3500);
    const cleanWords = [];
    for (let w = 0; w < (ln.words || []).length; w += 1) {
      const wd = ln.words[w];
      const wText = String(wd.text || '').trim();
      if (!wText) continue;
      const ws = Math.max(0, Math.round((Number(wd.startMs) || sMs) + offsetMs));
      const nextWs = w + 1 < ln.words.length ? Math.round((Number(ln.words[w + 1].startMs) || ws + 120) + offsetMs) : eMs;
      const we = wd.endMs != null && Number(wd.endMs) + offsetMs > ws
        ? Math.round(Number(wd.endMs) + offsetMs)
        : Math.max(ws + 40, nextWs);
      cleanWords.push({
        text: wText,
        startMs: ws,
        endMs: we,
        confidence: 0.95,
        timingState: 'community-word-sync'
      });
    }
    outLines.push({
      id: `line-${outLines.length + 1}`,
      startMs: sMs,
      endMs: Math.max(sMs + 200, eMs),
      text,
      participantId: ln.participantId || 'lead',
      fallbackToLine: cleanWords.length === 0,
      timingState: cleanWords.length > 0 ? 'community-word-sync' : 'verified',
      provenance: cleanWords.length > 0 ? 'lrclib-lyricsfile' : 'lrclib',
      words: cleanWords
    });
  }
  return {
    version: result.version || '1.0',
    metadata: result.metadata,
    lines: outLines,
    plain: result.plain,
    hasWordSync: outLines.some((l) => l.words.length > 0 && !l.fallbackToLine)
  };
}

function exportLyricsfileYaml(lines = [], meta = {}) {
  const validLines = (Array.isArray(lines) ? lines : []).filter((l) => l && String(l.text || '').trim());
  const durMs = Math.max(
    0,
    Math.round(Number(meta.durationMs) || (Number(meta.durationSec || meta.duration) || 0) * 1000)
  );
  const out = [
    "version: '1.0'",
    'metadata:',
    `  title: ${quoteYamlString(meta.title || meta.trackName || '')}`,
    `  artist: ${quoteYamlString(meta.artist || meta.artistName || '')}`
  ];
  if (meta.album || meta.albumName) {
    out.push(`  album: ${quoteYamlString(meta.album || meta.albumName)}`);
  }
  if (durMs > 0) out.push(`  duration_ms: ${durMs}`);
  out.push(`  instrumental: ${Boolean(meta.instrumental)}`);
  if (meta.language) out.push(`  language: ${quoteYamlString(meta.language)}`);
  out.push('lines:');
  for (const ln of validLines) {
    const ls = Math.max(0, Math.round(Number(ln.startMs) || 0));
    const le = Math.max(ls + 200, Math.round(Number(ln.endMs) || ls + 3000));
    out.push(`- text: ${quoteYamlString(String(ln.text).trim())}`);
    out.push(`  start_ms: ${ls}`);
    out.push(`  end_ms: ${le}`);
    // Never export unverified predicted-only word timings as verified community word sync
    const exportWords = !ln.fallbackToLine && Array.isArray(ln.words) && ln.words.length > 0
      && (!ln.predicted || ln.verified || ln.verifiedByHuman);
    if (exportWords) {
      out.push('  words:');
      for (let i = 0; i < ln.words.length; i += 1) {
        const w = ln.words[i];
        const wt = String(w.text || '').trim();
        if (!wt) continue;
        const suffix = i < ln.words.length - 1 ? ' ' : '';
        const ws = Math.max(0, Math.round(Number(w.startMs) || ls));
        const we = Math.max(ws + 40, Math.round(Number(w.endMs) || ws + 200));
        out.push(`  - text: ${quoteYamlString(`${wt}${suffix}`)}`);
        out.push(`    start_ms: ${ws}`);
        out.push(`    end_ms: ${we}`);
      }
    }
  }
  return out.join('\n') + '\n';
}

// ---------- Open Extension: retune.lyrics-timing.v1 ----------

function exportRetuneTimingExtension(lines = [], meta = {}) {
  const validLines = (Array.isArray(lines) ? lines : []).filter((l) => l && String(l.text || '').trim());
  const revHash = computeLyricRevisionHash(validLines);
  return {
    schema: TIMING_EXT_SCHEMA,
    schemaVersion: 1,
    recording: {
      provider: String(meta.provider || 'youtube-music'),
      providerId: String(meta.providerId || meta.trackId || ''),
      lrclibId: meta.lrclibId || null,
      title: String(meta.title || meta.trackName || ''),
      artist: String(meta.artist || meta.artistName || ''),
      durationMs: Math.max(0, Math.round(Number(meta.durationMs) || (Number(meta.durationSec || meta.duration) || 0) * 1000))
    },
    lyricRevisionSha256: revHash,
    provenance: String(meta.provenance || (validLines.some((l) => l.verifiedByHuman) ? 'user-manual' : 'community')),
    participants: Array.isArray(meta.participants) ? meta.participants : [],
    lines: validLines.map((l, idx) => ({
      id: String(l.id || `line-${idx + 1}`),
      startMs: Math.max(0, Math.round(Number(l.startMs) || 0)),
      endMs: Math.max(0, Math.round(Number(l.endMs) || ((Number(l.startMs) || 0) + 3000))),
      text: String(l.text).trim(),
      participantId: String(l.participantId || 'lead'),
      timingProvenance: String(l.provenance || (l.verifiedByHuman ? 'user-manual' : l.predicted ? 'predicted' : 'external')),
      verifiedByHuman: Boolean(l.verifiedByHuman),
      confidence: Number.isFinite(Number(l.confidence)) ? Number(l.confidence) : null,
      fallbackToLine: Boolean(l.fallbackToLine),
      words: Array.isArray(l.words)
        ? l.words.map((w) => ({
            text: String(w.text || '').trim(),
            startMs: Math.max(0, Math.round(Number(w.startMs) || 0)),
            ...(w.endMs != null ? { endMs: Math.max(0, Math.round(Number(w.endMs))) } : {}),
            ...(Array.isArray(w.syllables) && w.syllables.length > 0 ? { syllables: w.syllables } : {}),
            ...(Number.isFinite(Number(w.confidence)) ? { confidence: Number(w.confidence) } : {})
          })).filter((w) => w.text)
        : []
    }))
  };
}

function parseRetuneTimingExtension(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('Invalid retune.lyrics-timing.v1 object.');
  if (hasForbiddenKeysDeep(obj)) throw new Error('Rejected object containing forbidden prototype keys.');
  if (obj.schema !== TIMING_EXT_SCHEMA) throw new Error(`Expected schema ${TIMING_EXT_SCHEMA}.`);
  const srcLines = Array.isArray(obj.lines) ? obj.lines : [];
  return {
    schema: TIMING_EXT_SCHEMA,
    recording: obj.recording || {},
    provenance: String(obj.provenance || 'community'),
    lyricRevisionSha256: String(obj.lyricRevisionSha256 || ''),
    participants: Array.isArray(obj.participants) ? obj.participants : [],
    lines: srcLines.slice(0, MAX_LYRICS_LINES).map((l, idx) => ({
      id: String(l.id || `line-${idx + 1}`),
      startMs: Number(l.startMs) || 0,
      endMs: Number(l.endMs) || ((Number(l.startMs) || 0) + 3000),
      text: String(l.text || '').trim(),
      participantId: String(l.participantId || 'lead'),
      provenance: String(l.timingProvenance || obj.provenance || 'community'),
      verifiedByHuman: Boolean(l.verifiedByHuman),
      confidence: Number.isFinite(Number(l.confidence)) ? Number(l.confidence) : null,
      fallbackToLine: Boolean(l.fallbackToLine) || !Array.isArray(l.words) || l.words.length === 0,
      timingState: l.verifiedByHuman ? 'manual' : (Array.isArray(l.words) && l.words.length > 0 ? 'community-word-sync' : 'verified'),
      words: Array.isArray(l.words)
        ? l.words.slice(0, MAX_WORDS_PER_LINE).map((w) => {
            const ws = Number(w.startMs) || 0;
            const we = w.endMs != null ? Number(w.endMs) : ws + 200;
            return {
              text: String(w.text || '').trim(),
              startMs: ws,
              endMs: Math.max(ws + 40, we),
              confidence: Number.isFinite(Number(w.confidence)) ? Number(w.confidence) : 0.95,
              syllables: Array.isArray(w.syllables) ? w.syllables : [],
              timingState: l.verifiedByHuman ? 'manual' : 'community-word-sync'
            };
          }).filter((w) => w.text)
        : []
    })).filter((l) => l.text)
  };
}

// ---------- Validation & Auto-Detection ----------

function validateTimingMap(lines = [], opts = {}) {
  const errors = [];
  const warnings = [];
  const expectedDurationMs = Math.max(0, Number(opts.expectedDurationMs) || 0);
  const expectedRevision = String(opts.expectedRevisionHash || '').trim();
  const src = Array.isArray(lines) ? lines : [];

  if (src.length > MAX_LYRICS_LINES) {
    errors.push(`Line count ${src.length} exceeds safe maximum (${MAX_LYRICS_LINES}).`);
  }
  const bounded = src.slice(0, MAX_LYRICS_LINES);
  const out = [];
  let totalWords = 0;
  let prevLineStart = -1;
  let nonMonotonicLines = 0;
  let nonMonotonicWords = 0;
  let maxEndMs = 0;

  for (let i = 0; i < bounded.length; i += 1) {
    const ln = bounded[i];
    if (!ln || typeof ln !== 'object') continue;
    const text = String(ln.text || '').trim();
    if (!text) continue;
    const rawS = Number(ln.startMs);
    const rawE = Number(ln.endMs);
    if (!Number.isFinite(rawS) || rawS < 0 || rawS > MAX_TIMESTAMP_MS) {
      errors.push(`Line ${i + 1} has invalid startMs (${ln.startMs}).`);
      continue;
    }
    const startMs = Math.round(rawS);
    if (prevLineStart >= 0 && startMs < prevLineStart) {
      nonMonotonicLines += 1;
    }
    prevLineStart = startMs;
    const endMs = Number.isFinite(rawE) && rawE >= startMs + 20 && rawE <= MAX_TIMESTAMP_MS
      ? Math.round(rawE)
      : startMs + 3000;
    if (endMs > maxEndMs) maxEndMs = endMs;

    let cleanWords = [];
    if (Array.isArray(ln.words) && ln.words.length > 0 && !ln.fallbackToLine) {
      if (ln.words.length > MAX_WORDS_PER_LINE) {
        warnings.push(`Line ${i + 1} truncated from ${ln.words.length} to ${MAX_WORDS_PER_LINE} words.`);
      }
      let prevWs = -1;
      for (const w of ln.words.slice(0, MAX_WORDS_PER_LINE)) {
        if (totalWords >= MAX_TOTAL_WORDS) {
          warnings.push(`Word total capped at ${MAX_TOTAL_WORDS}.`);
          break;
        }
        const wt = String(w?.text || '').trim();
        if (!wt) continue;
        const rws = Number(w.startMs);
        if (!Number.isFinite(rws) || rws < 0 || rws > MAX_TIMESTAMP_MS) {
          errors.push(`Line ${i + 1} word "${wt}" has invalid startMs.`);
          continue;
        }
        let ws = Math.round(rws);
        if (prevWs >= 0 && ws < prevWs) {
          nonMonotonicWords += 1;
          ws = prevWs;
        }
        prevWs = ws;
        const rwe = Number(w.endMs);
        const we = Number.isFinite(rwe) && rwe >= ws + 20 && rwe <= MAX_TIMESTAMP_MS
          ? Math.round(rwe)
          : ws + 220;
        if (we > maxEndMs) maxEndMs = we;
        cleanWords.push({
          ...w,
          text: wt,
          startMs: ws,
          endMs: Math.max(ws + 20, we)
        });
        totalWords += 1;
      }
    }

    out.push({
      ...ln,
      id: String(ln.id || `line-${out.length + 1}`),
      startMs,
      endMs: Math.max(endMs, cleanWords.length > 0 ? cleanWords[cleanWords.length - 1].endMs : endMs),
      text,
      fallbackToLine: cleanWords.length === 0,
      words: cleanWords
    });
  }

  if (nonMonotonicLines > 0) {
    warnings.push(`Detected ${nonMonotonicLines} out-of-order line timestamp(s); sorted chronologically.`);
    out.sort((a, b) => a.startMs - b.startMs);
  }
  if (nonMonotonicWords > 0) {
    warnings.push(`Normalized ${nonMonotonicWords} non-monotonic word timestamp(s).`);
  }
  if (expectedDurationMs > 0 && maxEndMs > expectedDurationMs + 15000) {
    warnings.push(`Timing extends ${Math.round((maxEndMs - expectedDurationMs) / 1000)}s past track duration.`);
  }
  const revHash = computeLyricRevisionHash(out);
  if (expectedRevision && expectedRevision !== revHash) {
    warnings.push('Lyric revision hash differs from target track revision.');
  }

  const hasWordSync = out.some((l) => !l.fallbackToLine && l.words.length > 0);
  const valid = errors.length === 0 && out.length > 0;
  return {
    ok: valid,
    valid,
    lines: out,
    hasWordSync,
    syncType: hasWordSync ? 'word' : (out.length > 0 ? 'line' : 'none'),
    errors,
    warnings,
    lyricRevisionHash: revHash,
    stats: { lineCount: out.length, wordCount: totalWords, maxEndMs }
  };
}

function autoDetectAndParseLyrics(input, meta = {}) {
  const expectedDurationMs = Number(meta.durationMs) || ((Number(meta.durationSec || meta.duration) || 0) * 1000);
  let format = 'plain';
  let provenance = 'user-manual';
  let parsedLines = [];
  let extraMeta = {};

  if (input && typeof input === 'object' && !Array.isArray(input)) {
    if (hasForbiddenKeysDeep(input)) {
      return { ok: false, valid: false, format: 'invalid', errors: ['Forbidden prototype keys rejected.'], warnings: [], lines: [], hasWordSync: false };
    }
    if (input.schema === TIMING_EXT_SCHEMA) {
      const p = parseRetuneTimingExtension(input);
      format = 'retune-timing-v1';
      provenance = p.provenance || 'community';
      parsedLines = p.lines;
      extraMeta = { recording: p.recording, participants: p.participants };
    } else if (input.schema === 'retune.audiomap.v2') {
      format = 'audiomap-v2';
      provenance = 'audiomap-v2';
      parsedLines = audioMapV2ToLyricsLines(input);
      extraMeta = { recording: input.recording, participants: input.participants };
    } else if (input.lyricsfile || input.syncedLyrics || input.plainLyrics) {
      // LRCLIB record object
      if (input.lyricsfile && (input.hasWordSync || /\bwords:\s*$/m.test(String(input.lyricsfile)))) {
        const yf = parseLyricsfileYaml(input.lyricsfile);
        if (yf.lines.length > 0 && yf.hasWordSync) {
          format = 'lyricsfile-yaml';
          provenance = 'lrclib-lyricsfile';
          parsedLines = yf.lines;
          extraMeta = { metadata: yf.metadata };
        }
      }
      if (parsedLines.length === 0 && input.syncedLyrics) {
        if (/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(String(input.syncedLyrics))) {
          format = 'elrc';
          provenance = 'lrclib-elrc';
          parsedLines = parseEnhancedLrc(input.syncedLyrics);
        } else {
          format = 'lrc';
          provenance = 'lrclib';
          parsedLines = parseLrc(input.syncedLyrics);
        }
      }
      if (parsedLines.length === 0 && input.lyricsfile) {
        const yf = parseLyricsfileYaml(input.lyricsfile);
        format = 'lyricsfile-yaml';
        provenance = yf.hasWordSync ? 'lrclib-lyricsfile' : 'lrclib';
        parsedLines = yf.lines;
        extraMeta = { metadata: yf.metadata };
      }
      if (parsedLines.length === 0 && input.plainLyrics) {
        format = 'plain';
        provenance = 'lrclib';
        parsedLines = String(input.plainLyrics).split(/\r?\n/).map((t) => t.trim()).filter(Boolean).map((text, i) => ({
          id: `line-${i + 1}`, startMs: i * 3000, endMs: (i + 1) * 3000, text, participantId: 'lead', fallbackToLine: true, words: []
        }));
      }
    }
  } else {
    const raw = String(input || '');
    if (Buffer.byteLength(raw, 'utf8') > MAX_LYRICS_INPUT_BYTES) {
      return { ok: false, valid: false, format: 'invalid', errors: [`Input exceeds ${MAX_LYRICS_INPUT_BYTES} byte limit.`], warnings: [], lines: [], hasWordSync: false };
    }
    const trimmed = raw.trim();
    const ext = String(meta.filename || '').toLowerCase();
    if (trimmed.startsWith('{') || ext.endsWith('.json')) {
      try {
        const parsedJson = JSON.parse(trimmed);
        return autoDetectAndParseLyrics(parsedJson, meta);
      } catch (err) {
        return { ok: false, valid: false, format: 'invalid', errors: [`Malformed JSON: ${err.message}`], warnings: [], lines: [], hasWordSync: false };
      }
    } else if (/<tt\b/i.test(trimmed) || ext.endsWith('.ttml') || ext.endsWith('.xml')) {
      format = 'ttml';
      provenance = 'imported-ttml';
      parsedLines = parseTtml(trimmed);
    } else if (/^version:\s*['"]?1\.0/m.test(trimmed) && /^lines:/m.test(trimmed) || ext.endsWith('.yaml') || ext.endsWith('.yml')) {
      const yf = parseLyricsfileYaml(trimmed);
      format = 'lyricsfile-yaml';
      provenance = yf.hasWordSync ? 'imported-lyricsfile' : 'imported-lyricsfile-line';
      parsedLines = yf.lines;
      extraMeta = { metadata: yf.metadata };
    } else if (/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(trimmed) || ext.endsWith('.elrc')) {
      format = 'elrc';
      provenance = 'imported-elrc';
      parsedLines = parseEnhancedLrc(trimmed);
    } else if (/^\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/m.test(trimmed) || ext.endsWith('.lrc')) {
      format = 'lrc';
      provenance = 'imported-lrc';
      parsedLines = parseLrc(trimmed);
    } else {
      format = 'plain';
      provenance = 'pasted-plain';
      parsedLines = trimmed.split(/\r?\n/).map((t) => t.trim()).filter(Boolean).map((text, i) => ({
        id: `line-${i + 1}`, startMs: i * 3000, endMs: (i + 1) * 3000, text, participantId: 'lead', fallbackToLine: true, words: []
      }));
    }
  }

  const check = validateTimingMap(parsedLines, { expectedDurationMs, expectedRevisionHash: meta.expectedRevisionHash });
  const effectiveSyncType = format === 'plain' ? 'plain' : check.syncType;
  return {
    ...check,
    format,
    provenance,
    syncType: effectiveSyncType,
    externalWordSync: check.hasWordSync,
    ...extraMeta
  };
}

/**
 * Source-resolution priority policy:
 * 1. Protected user-pinned / manually edited version (LyricsVersionStore)
 * 2. Validated external/community word-synced source (zero AI required!)
 * 3. Validated cached neural alignment matching recording & lyric revision
 * 4. Line-synced or plain source (flags shouldTriggerLocalAi ONLY when explicitly allowed)
 */
function resolveBestLyricsSource({ manualVersion = null, externalCandidates = [], cachedAlignment = null, allowLocalAi = false } = {}) {
  if (manualVersion && (manualVersion.pinned || manualVersion.source === 'manual-studio') && Array.isArray(manualVersion.lines) && manualVersion.lines.length > 0) {
    const hasWords = manualVersion.lines.some((l) => !l.fallbackToLine && Array.isArray(l.words) && l.words.length > 0);
    return {
      chosen: manualVersion,
      sourceKind: 'manual-or-pinned',
      hasWordSync: hasWords,
      requiresLocalAi: false,
      shouldTriggerLocalAi: false
    };
  }
  const wordCand = (Array.isArray(externalCandidates) ? externalCandidates : []).find(
    (c) => c && c.valid !== false && (c.hasWordSync || (Array.isArray(c.lines) && c.lines.some((l) => !l.fallbackToLine && Array.isArray(l.words) && l.words.length > 0)))
  );
  if (wordCand) {
    return {
      chosen: wordCand,
      sourceKind: 'community-word-sync',
      hasWordSync: true,
      requiresLocalAi: false,
      shouldTriggerLocalAi: false
    };
  }
  if (cachedAlignment && Array.isArray(cachedAlignment.lines) && cachedAlignment.lines.some((l) => !l.fallbackToLine && l.words?.length > 0) && (Number(cachedAlignment.coveragePct) || 0) >= 80) {
    return {
      chosen: cachedAlignment,
      sourceKind: 'cached-neural-alignment',
      hasWordSync: true,
      requiresLocalAi: false,
      shouldTriggerLocalAi: false
    };
  }
  const fallback = (Array.isArray(externalCandidates) ? externalCandidates : [])[0] || manualVersion || null;
  return {
    chosen: fallback,
    sourceKind: fallback ? 'external-line-or-plain' : 'none',
    hasWordSync: false,
    requiresLocalAi: Boolean(fallback && allowLocalAi),
    shouldTriggerLocalAi: Boolean(fallback && allowLocalAi)
  };
}

// ---------- LRCLIB Search, Comparison & Official Proof-of-Work Publish ----------

async function searchLrclibCandidates({ title = '', artist = '', album = '', durationSec = 0, query = '', fetchImpl = fetch } = {}) {
  const qs = query
    ? `q=${encodeURIComponent(query)}`
    : new URLSearchParams({
        ...(title ? { track_name: title } : {}),
        ...(artist ? { artist_name: artist } : {}),
        ...(album ? { album_name: album } : {})
      }).toString();
  if (!qs) return [];
  const res = await fetchImpl(`https://lrclib.net/api/search?${qs}`, {
    method: 'GET',
    headers: { Accept: 'application/json', 'User-Agent': LRCLIB_USER_AGENT }
  });
  if (!res.ok) {
    if (res.status === 429 || res.status === 503) {
      const retryAfter = res.headers?.get?.('retry-after') || '60';
      throw new Error(`LRCLIB rate-limited (HTTP ${res.status}); retry after ${retryAfter}s.`);
    }
    throw new Error(`LRCLIB search HTTP ${res.status}`);
  }
  const arr = await res.json();
  if (!Array.isArray(arr)) return [];

  const targetDur = Number(durationSec) || 0;
  const ranked = arr.map((item) => {
    const dur = Number(item.duration) || 0;
    const durDelta = targetDur > 0 && dur > 0 ? Math.abs(dur - targetDur) : null;
    const hasSynced = Boolean(item.syncedLyrics && item.syncedLyrics.trim());
    const hasPlain = Boolean(item.plainLyrics && item.plainLyrics.trim());
    const hasLyricsfile = Boolean(item.lyricsfile && String(item.lyricsfile).trim());
    const hasElrcWords = hasSynced && /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(item.syncedLyrics);
    const hasWordSync = Boolean(item.hasWordSync || hasElrcWords || (hasLyricsfile && /\bwords:\s*$/m.test(String(item.lyricsfile))));
    const parsedSynced = hasSynced ? parseLrc(item.syncedLyrics) : [];
    const textPreview = hasSynced
      ? parsedSynced.slice(0, 4).map((l) => l.text)
      : String(item.plainLyrics || '').split(/\r?\n/).filter(Boolean).slice(0, 4);
    const titleSim = title ? wordSimilarity(title, item.trackName || '') : 0.5;
    const artistSim = artist ? wordSimilarity(artist, item.artistName || '') : 0.5;
    const durScore = durDelta == null ? 0.5 : Math.max(0, 1 - durDelta / 15);
    const score = (hasWordSync ? 0.42 : hasSynced ? 0.35 : 0.05) + titleSim * 0.23 + artistSim * 0.17 + durScore * 0.18;
    const syncType = item.instrumental ? 'instrumental' : hasWordSync ? 'word' : hasSynced ? 'line' : hasPlain ? 'plain' : 'none';
    return {
      id: item.id,
      trackName: item.trackName || '',
      artistName: item.artistName || '',
      albumName: item.albumName || '',
      duration: dur,
      durationDeltaSec: durDelta != null ? Number(durDelta.toFixed(1)) : null,
      instrumental: Boolean(item.instrumental),
      hasWordSync,
      hasLyricsfile,
      hasSynced,
      hasPlain,
      syncType,
      lineCount: hasSynced ? parsedSynced.length : String(item.plainLyrics || '').split(/\r?\n/).filter(Boolean).length,
      previewLines: textPreview,
      syncedLyrics: item.syncedLyrics || '',
      plainLyrics: item.plainLyrics || '',
      lyricsfile: item.lyricsfile || '',
      score: Number(score.toFixed(3))
    };
  });
  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

function compareLyricVersions(currentLines = [], candidateLines = []) {
  const curText = currentLines.map((l) => l.text || '').join(' ');
  const candText = candidateLines.map((l) => l.text || '').join(' ');
  const sim = wordSimilarity(curText, candText);
  const diffLines = [];
  const maxN = Math.max(currentLines.length, candidateLines.length);
  let timingDeltas = [];
  for (let i = 0; i < Math.min(maxN, 80); i += 1) {
    const a = currentLines[i];
    const b = candidateLines[i];
    if (a && b && typeof a.startMs === 'number' && typeof b.startMs === 'number') {
      timingDeltas.push(Math.round(b.startMs - a.startMs));
    }
    if (!a || !b || normalizeWordsText(a.text) !== normalizeWordsText(b.text)) {
      diffLines.push({
        lineIdx: i,
        currentText: a?.text || '',
        candidateText: b?.text || '',
        deltaMs: a && b ? Math.round((Number(b.startMs) || 0) - (Number(a.startMs) || 0)) : null
      });
    }
  }
  const avgDeltaMs = timingDeltas.length > 0
    ? Math.round(timingDeltas.reduce((s, d) => s + d, 0) / timingDeltas.length)
    : 0;
  return {
    currentLineCount: currentLines.length,
    candidateLineCount: candidateLines.length,
    lineCountDelta: candidateLines.length - currentLines.length,
    textSimilarity: Number(sim.toFixed(3)),
    meanTimingDeltaMs: avgDeltaMs,
    changedLineCount: diffLines.length,
    diffPreview: diffLines.slice(0, 20)
  };
}

/**
 * Official LRCLIB Proof-of-Work solver: find nonce string such that
 * hex(sha256(prefix + nonce)) <= targetHex (lexicographic 256-bit unsigned compare).
 */
function solveLrclibPowChallenge(prefix, targetHex, { maxIterations = 5_000_000 } = {}) {
  const cleanTarget = String(targetHex || '').trim().toLowerCase().padStart(64, '0');
  const t0 = performance.now();
  for (let nonce = 0; nonce < maxIterations; nonce += 1) {
    const h = crypto.createHash('sha256').update(`${prefix}${nonce}`, 'utf8').digest('hex');
    if (h <= cleanTarget) {
      return {
        token: `${prefix}:${nonce}`,
        nonce: String(nonce),
        hashHex: h,
        iterations: nonce + 1,
        elapsedMs: Number((performance.now() - t0).toFixed(2))
      };
    }
  }
  throw new Error(`LRCLIB PoW challenge not solved within ${maxIterations} iterations.`);
}

async function publishToLrclib({
  trackName,
  artistName,
  albumName = '',
  duration,
  plainLyrics = '',
  syncedLyrics = '',
  lyricsfile = '',
  lines = null,
  includeWordSync = true,
  rightsConfirmed = false,
  dryRun = false,
  fetchImpl = fetch
} = {}) {
  if (!rightsConfirmed) {
    throw new Error('Explicit publication rights confirmation is required before publishing to LRCLIB.');
  }
  const cleanTrack = String(trackName || '').trim();
  const cleanArtist = String(artistName || '').trim();
  const dur = Math.round(Number(duration) || 0);
  if (!cleanTrack || !cleanArtist || dur <= 0) {
    throw new Error('trackName, artistName, and positive duration (seconds) are required.');
  }
  // Never publish unverified predicted-only lines
  if (Array.isArray(lines) && lines.length > 0 && lines.every((l) => l.predicted && !l.verified && !l.verifiedByHuman)) {
    throw new Error('Refused: unverified predicted-only timings cannot be published to LRCLIB.');
  }
  let finalLyricsfile = String(lyricsfile || '').trim();
  if (!finalLyricsfile && includeWordSync && Array.isArray(lines) && lines.length > 0) {
    const hasVerifiedWords = lines.some(
      (l) => !l.fallbackToLine && Array.isArray(l.words) && l.words.length > 0 && (!l.predicted || l.verified || l.verifiedByHuman)
    );
    if (hasVerifiedWords) {
      finalLyricsfile = exportLyricsfileYaml(lines, {
        title: cleanTrack,
        artist: cleanArtist,
        album: albumName,
        durationSec: dur
      }).trim();
    }
  }
  const payload = {
    trackName: cleanTrack,
    artistName: cleanArtist,
    albumName: String(albumName || '').trim(),
    duration: dur,
    plainLyrics: String(plainLyrics || '').trim(),
    syncedLyrics: String(syncedLyrics || '').trim()
  };
  // Per official LRCLIB API spec: when `lyricsfile` is provided, it takes precedence and marks `hasWordSync: true`
  if (finalLyricsfile) {
    payload.lyricsfile = finalLyricsfile;
  }
  if (!payload.plainLyrics && !payload.syncedLyrics && !payload.lyricsfile) {
    throw new Error('At least plainLyrics, syncedLyrics, or lyricsfile must be provided.');
  }
  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      format: payload.lyricsfile ? 'lyricsfile-yaml' : payload.syncedLyrics ? 'lrc' : 'plain',
      payload
    };
  }

  const chRes = await fetchImpl('https://lrclib.net/api/request-challenge', {
    method: 'POST',
    headers: { Accept: 'application/json', 'User-Agent': LRCLIB_USER_AGENT }
  });
  if (!chRes.ok) throw new Error(`LRCLIB challenge request failed (HTTP ${chRes.status})`);
  const ch = await chRes.json();
  if (!ch?.prefix || !ch?.target) throw new Error('Malformed LRCLIB challenge response.');

  const solved = solveLrclibPowChallenge(ch.prefix, ch.target);
  const pubRes = await fetchImpl('https://lrclib.net/api/publish', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Publish-Token': solved.token,
      'User-Agent': LRCLIB_USER_AGENT
    },
    body: JSON.stringify(payload)
  });
  if (!pubRes.ok) {
    const errText = await pubRes.text().catch(() => '');
    throw new Error(`LRCLIB publish failed (HTTP ${pubRes.status}): ${errText.slice(0, 200)}`);
  }
  return {
    ok: true,
    dryRun: false,
    format: payload.lyricsfile ? 'lyricsfile-yaml' : payload.syncedLyrics ? 'lrc' : 'plain',
    status: pubRes.status,
    powIterations: solved.iterations,
    powElapsedMs: solved.elapsedMs,
    payload
  };
}

// ---------- Health & Discrepancy Analyzer ----------

function analyzeTimingAndTextHealth(lines = [], { transcribedLines = null } = {}) {
  const issues = [];
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    if (!ln) continue;
    const s = Number(ln.startMs) || 0;
    const e = Number(ln.endMs) || 0;
    if (e > 0 && e <= s) {
      issues.push({ lineIdx: i, kind: 'inverted-bounds', severity: 'error', message: `Line ${i + 1} ends before start (${s}ms..${e}ms).` });
    }
    const prev = lines[i - 1];
    if (prev && s < (Number(prev.startMs) || 0)) {
      issues.push({ lineIdx: i, kind: 'out-of-order', severity: 'error', message: `Line ${i + 1} starts earlier than previous line.` });
    }
    if (ln.anchorWarning || (ln.anchorDriftMs != null && Math.abs(ln.anchorDriftMs) > 400)) {
      issues.push({
        lineIdx: i,
        kind: 'anchor-drift',
        severity: 'warn',
        driftMs: ln.anchorDriftMs,
        message: `Line ${i + 1} acoustic onset differs from anchor by ${ln.anchorDriftMs}ms.`
      });
    }
    if (ln.fallbackToLine && !ln.predicted && !ln.verifiedByHuman) {
      issues.push({ lineIdx: i, kind: 'low-confidence', severity: 'info', message: `Line ${i + 1} is in line-sync fallback (needs review or clearer vocals).` });
    }
    if (Array.isArray(transcribedLines) && transcribedLines.length > 0) {
      const match = transcribedLines.find((t) => Math.abs((Number(t.startMs) || 0) - s) <= 2200);
      if (match) {
        const sim = wordSimilarity(ln.text || '', match.text || '');
        if (sim < 0.45 && String(match.text || '').trim().length >= 4) {
          issues.push({
            lineIdx: i,
            kind: 'text-discrepancy',
            severity: 'warn',
            similarity: Number(sim.toFixed(2)),
            suggestedText: match.text,
            message: `Line ${i + 1} wording differs from acoustic transcript (${Math.round(sim * 100)}% overlap).`
          });
        }
      }
    }
  }
  return {
    issueCount: issues.length,
    errorCount: issues.filter((x) => x.severity === 'error').length,
    warningCount: issues.filter((x) => x.severity === 'warn').length,
    issues
  };
}

// ---------- Persistent Lyrics Version Store ----------

class LyricsVersionStore {
  constructor(userDataDir) {
    this.dir = userDataDir ? path.join(userDataDir, 'lyrics-versions') : null;
    if (this.dir) fs.mkdirSync(this.dir, { recursive: true });
  }

  _file(recordingKey) {
    if (!this.dir) return null;
    const h = sha256(String(recordingKey || 'unknown')).slice(0, 32);
    return path.join(this.dir, `${h}.json`);
  }

  _load(recordingKey) {
    const p = this._file(recordingKey);
    if (!p || !fs.existsSync(p)) return null;
    const raw = safeReadJson(p);
    if (!raw || raw.schema !== VERSIONS_SCHEMA) return null;
    return raw;
  }

  saveSelectedVersion(recordingKey, record = {}, { userExplicit = false } = {}) {
    const existing = this._load(recordingKey) || {
      schema: VERSIONS_SCHEMA,
      recordingKey: String(recordingKey || ''),
      selectedVersionId: null,
      previousVersionId: null,
      originalVersionId: null,
      versions: []
    };
    const active = existing.versions.find((v) => v.versionId === existing.selectedVersionId);
    // Never silently overwrite a user-pinned or manually edited version!
    if (active && (active.pinned || active.source === 'manual-studio') && !userExplicit) {
      return { ok: false, protected: true, reason: 'User-selected or manually edited version is protected.', selected: active };
    }
    const lines = Array.isArray(record.lines) ? record.lines : [];
    const hasWords = lines.some((l) => !l.fallbackToLine && Array.isArray(l.words) && l.words.length > 0);
    const versionId = record.versionId || `ver-${Date.now().toString(36)}-${sha256(JSON.stringify(lines)).slice(0, 6)}`;
    const entry = {
      versionId,
      source: String(record.source || 'lrclib'), // 'lrclib' | 'manual-studio' | 'pasted' | 'imported-file' | 'whisper-local'
      format: String(record.format || (record.lyricsfile ? 'lyricsfile-yaml' : record.syncedLyrics ? 'lrc' : 'plain')),
      provenance: String(record.provenance || record.source || 'lrclib'),
      syncType: String(record.syncType || (hasWords ? 'word' : (lines.length > 0 && (record.syncedLyrics || lines.some((l) => Number(l.startMs) > 0)) ? 'line' : 'plain'))),
      lyricRevisionHash: String(record.lyricRevisionHash || computeLyricRevisionHash(lines)),
      lrclibId: record.lrclibId || null,
      label: String(record.label || record.source || 'Lyrics Version'),
      pinned: Boolean(record.pinned || userExplicit || record.source === 'manual-studio'),
      trackName: String(record.trackName || ''),
      artistName: String(record.artistName || ''),
      durationSec: Number(record.durationSec) || 0,
      plainLyrics: String(record.plainLyrics || ''),
      syncedLyrics: String(record.syncedLyrics || ''),
      lyricsfile: String(record.lyricsfile || ''),
      lines,
      savedAt: new Date().toISOString()
    };
    if (!existing.originalVersionId) existing.originalVersionId = versionId;
    if (existing.selectedVersionId && existing.selectedVersionId !== versionId) {
      existing.previousVersionId = existing.selectedVersionId;
    }
    existing.versions = [entry, ...existing.versions.filter((v) => v.versionId !== versionId)].slice(0, 20);
    existing.selectedVersionId = versionId;
    const p = this._file(recordingKey);
    if (p) atomicWriteJson(p, existing);
    return {
      ok: true,
      protected: false,
      selected: entry,
      versionCount: existing.versions.length,
      canRestoreOriginal: Boolean(existing.originalVersionId && existing.originalVersionId !== versionId),
      canRestorePrevious: Boolean(existing.previousVersionId && existing.previousVersionId !== versionId)
    };
  }

  getMeta(recordingKey) {
    const data = this._load(recordingKey);
    if (!data) return { selected: null, versions: [], originalVersionId: null, previousVersionId: null };
    return {
      selected: data.versions.find((v) => v.versionId === data.selectedVersionId) || null,
      versions: data.versions,
      originalVersionId: data.originalVersionId || null,
      previousVersionId: data.previousVersionId || null
    };
  }

  getSelectedVersion(recordingKey) {
    const data = this._load(recordingKey);
    if (!data) return null;
    return data.versions.find((v) => v.versionId === data.selectedVersionId) || null;
  }

  listVersions(recordingKey) {
    const data = this._load(recordingKey);
    return data ? data.versions : [];
  }

  restorePreviousVersion(recordingKey) {
    const data = this._load(recordingKey);
    if (!data || !data.previousVersionId) return null;
    const prev = data.versions.find((v) => v.versionId === data.previousVersionId);
    if (!prev) return null;
    const oldSel = data.selectedVersionId;
    data.selectedVersionId = prev.versionId;
    data.previousVersionId = oldSel;
    const p = this._file(recordingKey);
    if (p) atomicWriteJson(p, data);
    return prev;
  }

  restoreOriginalVersion(recordingKey) {
    const data = this._load(recordingKey);
    if (!data || !data.originalVersionId) return null;
    const orig = data.versions.find((v) => v.versionId === data.originalVersionId);
    if (!orig) return null;
    if (data.selectedVersionId && data.selectedVersionId !== orig.versionId) {
      data.previousVersionId = data.selectedVersionId;
    }
    data.selectedVersionId = orig.versionId;
    const p = this._file(recordingKey);
    if (p) atomicWriteJson(p, data);
    return orig;
  }

  getPresentationOffset(recordingKey, lyricRevisionHash = '') {
    if (!recordingKey) return 0;
    const data = this._load(recordingKey);
    const revKey = String(lyricRevisionHash || '_default');
    const raw = data?.presentationOffsets?.[revKey];
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(-5000, Math.min(5000, Math.round(n))) : 0;
  }

  setPresentationOffset(recordingKey, lyricRevisionHash = '', offsetMs = 0) {
    if (!recordingKey) return 0;
    const n = Number(offsetMs);
    const clamped = Number.isFinite(n) ? Math.max(-5000, Math.min(5000, Math.round(n))) : 0;
    const data = this._load(recordingKey) || {
      schema: VERSIONS_SCHEMA,
      recordingKey: String(recordingKey),
      selectedVersionId: null,
      previousVersionId: null,
      originalVersionId: null,
      versions: []
    };
    if (!data.presentationOffsets || typeof data.presentationOffsets !== 'object') {
      data.presentationOffsets = {};
    }
    const revKey = String(lyricRevisionHash || '_default');
    if (clamped === 0) {
      delete data.presentationOffsets[revKey];
    } else {
      data.presentationOffsets[revKey] = clamped;
    }
    const p = this._file(recordingKey);
    if (p) atomicWriteJson(p, data);
    return clamped;
  }
}

function shiftLyricsTimings(lines = [], offsetMs = 0) {
  const delta = Math.round(Number(offsetMs) || 0);
  return (Array.isArray(lines) ? lines : []).map((ln) => {
    if (!ln || typeof ln !== 'object') return ln;
    const ls = Math.max(0, Math.round((Number(ln.startMs) || 0) + delta));
    const le = Math.max(ls + 40, Math.round((Number(ln.endMs) || (ls + 3000)) + delta));
    const words = Array.isArray(ln.words)
      ? ln.words.map((w) => {
          const ws = Math.max(0, Math.round((Number(w.startMs) || ls) + delta));
          const we = Math.max(ws + 40, Math.round((Number(w.endMs) || (ws + 200)) + delta));
          const syllables = Array.isArray(w.syllables)
            ? w.syllables.map((s) => {
                const ss = Math.max(0, Math.round((Number(s.startMs) || ws) + delta));
                return { ...s, startMs: ss, endMs: Math.max(ss + 20, Math.round((Number(s.endMs) || (ss + 80)) + delta)) };
              })
            : undefined;
          return { ...w, startMs: ws, endMs: we, ...(syllables ? { syllables } : {}) };
        })
      : [];
    return { ...ln, startMs: ls, endMs: le, words, verifiedByHuman: true, timingState: 'manual' };
  });
}

// ---------- Opt-In Autonomous Contribution Controller ----------

const FORBIDDEN_CONTRIB_KEYS = new Set([
  'audio', 'pcm', 'mono', 'left', 'right', 'wavPath', 'filePath', 'listeningHistory',
  'cookies', 'token', 'accessToken', 'refreshToken', 'password', 'secret', 'userDataDir',
  'presentationOffsetMs', 'lyricOffsetMs'
]);

function sanitizeContributionPayload(input = {}) {
  const clean = (obj) => {
    if (!obj || typeof obj !== 'object') return obj;
    if (Array.isArray(obj)) return obj.map(clean);
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (FORBIDDEN_CONTRIB_KEYS.has(k)) continue;
      if (typeof v === 'string' && /^[A-Za-z]:\\/.test(v)) continue;
      out[k] = clean(v);
    }
    return out;
  };
  return clean(input);
}

function hasRepetitionHallucination(lines = []) {
  if (lines.length < 6) return false;
  let maxRun = 1;
  let curRun = 1;
  for (let i = 1; i < lines.length; i += 1) {
    const a = normalizeWordsText(lines[i - 1]?.text || '');
    const b = normalizeWordsText(lines[i]?.text || '');
    if (a && a === b) {
      curRun += 1;
      if (curRun > maxRun) maxRun = curRun;
    } else {
      curRun = 1;
    }
  }
  return maxRun >= 5;
}

class AutonomousContributionManager {
  constructor(userDataDir) {
    this.statePath = userDataDir ? path.join(userDataDir, 'lyrics-contributions.json') : null;
    this.state = this._load();
  }

  _defaultState() {
    return {
      schema: CONTRIB_SCHEMA,
      config: {
        enabled: false,
        mode: 'review-before-publish', // 'off' | 'review-before-publish' | 'auto-publish'
        rightsAttestation: false,
        minAutoConfidence: 0.55,
        minReviewConfidence: 0.35,
        minCoveragePct: 75,
        maxDurationDeltaSec: 2.0,
        maxPerHour: 3,
        maxPerDay: 15
      },
      queue: [],
      published: [],
      withdrawn: [],
      submittedHashes: []
    };
  }

  _load() {
    if (!this.statePath || !fs.existsSync(this.statePath)) return this._defaultState();
    const saved = safeReadJson(this.statePath);
    if (!saved || saved.schema !== CONTRIB_SCHEMA) return this._defaultState();
    return { ...this._defaultState(), ...saved, config: { ...this._defaultState().config, ...(saved.config || {}) } };
  }

  _save() {
    if (this.statePath) atomicWriteJson(this.statePath, this.state);
  }

  getState() {
    return JSON.parse(JSON.stringify(this.state));
  }

  updateConfig(patch = {}) {
    const cfg = this.state.config;
    if (typeof patch.enabled === 'boolean') cfg.enabled = patch.enabled;
    if (['off', 'review-before-publish', 'auto-publish'].includes(patch.mode)) cfg.mode = patch.mode;
    if (typeof patch.rightsAttestation === 'boolean') cfg.rightsAttestation = patch.rightsAttestation;
    if (Number.isFinite(Number(patch.minAutoConfidence))) cfg.minAutoConfidence = Math.max(0.4, Math.min(0.95, Number(patch.minAutoConfidence)));
    if (Number.isFinite(Number(patch.minCoveragePct))) cfg.minCoveragePct = Math.max(50, Math.min(100, Number(patch.minCoveragePct)));
    this._save();
    return this.getState();
  }

  evaluateCandidate(candidate = {}) {
    const reasons = [];
    const cfg = this.state.config;
    const lines = Array.isArray(candidate.lines) ? candidate.lines : [];
    const conf = Number(candidate.meanConfidence) || 0;
    const cov = Number(candidate.coveragePct) || 0;
    const durDelta = Math.abs(Number(candidate.durationDeltaSec) || 0);
    const hasPredictedOnly = lines.length > 0 && lines.every((l) => l.predicted && !l.verified && !l.verifiedByHuman);

    if (!cfg.enabled || cfg.mode === 'off') reasons.push('Autonomous contribution disabled (opt-in required).');
    if (!cfg.rightsAttestation && !candidate.rightsConfirmed) reasons.push('Publication rights attestation not confirmed.');
    if (!candidate.trackName || !candidate.artistName || !(Number(candidate.durationSec) > 0)) reasons.push('Incomplete recording identity metadata.');
    if (lines.length === 0) reasons.push('No lyric lines present.');
    if (hasPredictedOnly) reasons.push('Refused: predicted-only timings cannot be contributed.');
    if (hasRepetitionHallucination(lines)) reasons.push('Refused: detected repetitive hallucination pattern.');
    if (cov < cfg.minCoveragePct) reasons.push(`Coverage ${cov}% below gate (${cfg.minCoveragePct}%).`);
    if (durDelta > cfg.maxDurationDeltaSec) reasons.push(`Duration delta ${durDelta}s exceeds ${cfg.maxDurationDeltaSec}s.`);

    const minConf = cfg.mode === 'auto-publish' ? cfg.minAutoConfidence : cfg.minReviewConfidence;
    if (conf < minConf) reasons.push(`Confidence ${conf.toFixed(3)} below gate (${minConf}).`);

    const contentHash = sha256(`${normalizeWordsText(candidate.artistName)}|${normalizeWordsText(candidate.trackName)}|${Math.round(Number(candidate.durationSec) || 0)}|${exportLrc(lines)}`);
    if (this.state.submittedHashes.includes(contentHash)) reasons.push('Duplicate contribution hash already recorded.');

    const now = Date.now();
    const lastHr = this.state.published.filter((p) => now - Date.parse(p.publishedAt || 0) < 3600_000).length;
    const lastDay = this.state.published.filter((p) => now - Date.parse(p.publishedAt || 0) < 86400_000).length;
    if (lastHr >= cfg.maxPerHour) reasons.push(`Hourly rate limit reached (${cfg.maxPerHour}/hr).`);
    if (lastDay >= cfg.maxPerDay) reasons.push(`Daily rate limit reached (${cfg.maxPerDay}/day).`);

    return { eligible: reasons.length === 0, reasons, contentHash };
  }

  queueForReview(candidate = {}) {
    const check = this.evaluateCandidate({ ...candidate, rightsConfirmed: candidate.rightsConfirmed || this.state.config.rightsAttestation });
    if (!check.eligible) {
      return { ok: false, reasons: check.reasons };
    }
    const clean = sanitizeContributionPayload({
      id: `contrib-${Date.now().toString(36)}-${check.contentHash.slice(0, 6)}`,
      contentHash: check.contentHash,
      status: 'pending-review',
      createdAt: new Date().toISOString(),
      trackName: candidate.trackName,
      artistName: candidate.artistName,
      albumName: candidate.albumName || '',
      durationSec: Math.round(Number(candidate.durationSec) || 0),
      modelId: candidate.modelId || 'wav2vec2-base-960h',
      provenance: candidate.provenance || 'verified-neural-ctc',
      coveragePct: Number(candidate.coveragePct) || 0,
      meanConfidence: Number(candidate.meanConfidence) || 0,
      syncedLyrics: exportLrc(candidate.lines || []),
      enhancedLrc: exportEnhancedLrc(candidate.lines || []),
      lyricsfile: exportLyricsfileYaml(candidate.lines || [], {
        title: candidate.trackName,
        artist: candidate.artistName,
        album: candidate.albumName || '',
        durationSec: candidate.durationSec
      }),
      retuneTimingV1: exportRetuneTimingExtension(candidate.lines || [], {
        title: candidate.trackName,
        artist: candidate.artistName,
        durationSec: candidate.durationSec,
        provenance: candidate.provenance || (candidate.lines?.some((l) => l.verifiedByHuman) ? 'user-manual' : 'verified-neural-ctc')
      }),
      plainLyrics: (candidate.lines || []).map((l) => l.text || '').join('\n'),
      lines: candidate.lines || []
    });
    this.state.queue.unshift(clean);
    this.state.queue = this.state.queue.slice(0, 100);
    this._save();
    return { ok: true, item: clean };
  }

  rejectQueued(id) {
    const before = this.state.queue.length;
    this.state.queue = this.state.queue.filter((x) => x.id !== id);
    this._save();
    return { ok: this.state.queue.length < before };
  }

  markPublished(item, remoteInfo = {}) {
    this.state.queue = this.state.queue.filter((x) => x.id !== item.id);
    if (!this.state.submittedHashes.includes(item.contentHash)) {
      this.state.submittedHashes.push(item.contentHash);
    }
    const rec = sanitizeContributionPayload({
      ...item,
      status: 'published',
      publishedAt: new Date().toISOString(),
      remoteStatus: remoteInfo.status || null
    });
    this.state.published.unshift(rec);
    this._save();
    return rec;
  }

  withdrawContribution(id, reason = 'Withdrawn by owner') {
    const idx = this.state.published.findIndex((p) => p.id === id);
    if (idx < 0) return { ok: false, reason: 'Published contribution not found.' };
    const [item] = this.state.published.splice(idx, 1);
    const withdrawnRec = { ...item, status: 'withdrawn', withdrawnAt: new Date().toISOString(), withdrawReason: reason };
    this.state.withdrawn.unshift(withdrawnRec);
    this._save();
    return { ok: true, item: withdrawnRec };
  }

  exportContributionBundle(id) {
    const item = this.state.queue.find((x) => x.id === id) || this.state.published.find((x) => x.id === id);
    if (!item) return null;
    return sanitizeContributionPayload({
      schema: 'retune.exchange.lyrics.v1',
      exportedAt: new Date().toISOString(),
      ...item
    });
  }
}

async function getLrclibRecord({ id = '', trackName = '', artistName = '', duration = 0, fetchImpl = fetch } = {}) {
  const headers = { Accept: 'application/json', 'User-Agent': LRCLIB_USER_AGENT };
  const cleanId = String(id || '').trim();
  let url = '';
  if (/^\d{1,12}$/.test(cleanId)) {
    url = `https://lrclib.net/api/get/${encodeURIComponent(cleanId)}`;
  } else {
    const t = String(trackName || '').trim();
    if (!t) return null;
    const p = new URLSearchParams();
    p.set('track_name', t);
    p.set('artist_name', String(artistName || '').trim());
    const d = Number(duration) || 0;
    if (d > 0) p.set('duration', String(Math.round(d)));
    url = `https://lrclib.net/api/get?${p.toString()}`;
  }
  const res = await fetchImpl(url, { method: 'GET', headers });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`LRCLIB get HTTP ${res.status}`);
  }
  return res.json();
}

module.exports = {
  CONTRIB_SCHEMA,
  VERSIONS_SCHEMA,
  TIMING_EXT_SCHEMA,
  LRCLIB_USER_AGENT,
  computeLyricRevisionHash,
  parseLrc,
  parseEnhancedLrc,
  exportLrc,
  exportEnhancedLrc,
  parseTtml,
  exportTtml,
  parseLyricsfileYaml,
  exportLyricsfileYaml,
  exportRetuneTimingExtension,
  parseRetuneTimingExtension,
  validateTimingMap,
  autoDetectAndParseLyrics,
  resolveBestLyricsSource,
  audioMapV2ToLyricsLines,
  lyricsLinesToAudioMapV2,
  searchLrclibCandidates,
  getLrclibRecord,
  compareLyricVersions,
  solveLrclibPowChallenge,
  publishToLrclib,
  analyzeTimingAndTextHealth,
  LyricsVersionStore,
  shiftLyricsTimings,
  AutonomousContributionManager,
  sanitizeContributionPayload,
  hasRepetitionHallucination
};
