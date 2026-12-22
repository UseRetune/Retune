'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');
const { detectForbiddenKeys } = require('./profile-manager');

const AUDIO_MAP_SCHEMA = 'retune.audiomap.v1';
const AUDIO_MAP_SCHEMA_V2 = 'retune.audiomap.v2';
const VALID_SCHEMAS = new Set([AUDIO_MAP_SCHEMA, AUDIO_MAP_SCHEMA_V2]);
const VALID_LANE_KINDS = new Set(['lead', 'backing', 'harmony', 'duet', 'adlib', 'spoken', 'rap']);
const MAX_MAP_BYTES = 4 * 1024 * 1024;
const MAX_PARTICIPANTS = 128;
const MAX_ANNOTATIONS = 4096;

const VALID_VERSION_KINDS = [
  'original',
  'music-video',
  'album',
  'radio-edit',
  'live',
  'remix',
  'acoustic',
  'remaster',
  'explicit',
  'clean',
  'extended'
];

const VALID_VOCAL_ROLES = [
  'lead-vocal',
  'backing-vocal',
  'harmony',
  'duet',
  'ad-libs',
  'spoken',
  'rap',
  'choir',
  'unknown',
  'custom'
];

const PARTICIPANT_COLORS = ['#d8b66a', '#6ee7b7', '#93c5fd', '#f9a8d4', '#c4b5fd', '#fdba74'];

function cleanText(v, maxLen = 160) {
  return String(v || '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function validateAudioMap(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Audio Map payload must be a JSON object.'], map: null };
  }
  const serialized = JSON.stringify(raw);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_MAP_BYTES) {
    errors.push(`Audio Map exceeds maximum size (${MAX_MAP_BYTES} bytes).`);
  }
  const forbidden = detectForbiddenKeys(raw);
  if (forbidden.length > 0) {
    errors.push(`Audio Map contains forbidden private/audio keys: ${forbidden.join(', ')}`);
  }
  for (const banned of ['audioBuffer', 'pcmData', 'separatedStems', 'voiceEmbedding', 'referenceWav', 'filePath']) {
    if (Object.prototype.hasOwnProperty.call(raw, banned)) {
      errors.push(`Audio Map must not embed private/binary field '${banned}'.`);
    }
  }
  if (raw.schema && !VALID_SCHEMAS.has(raw.schema)) {
    errors.push(`Unsupported Audio Map schema '${raw.schema}' (expected '${AUDIO_MAP_SCHEMA}' or '${AUDIO_MAP_SCHEMA_V2}').`);
  }
  const sv = Number(raw.schemaVersion || (raw.schema === AUDIO_MAP_SCHEMA_V2 ? 2 : 1));
  if (sv !== 1 && sv !== 2) {
    errors.push(`Unsupported schemaVersion '${raw.schemaVersion}'.`);
  }

  const rec = raw.recording && typeof raw.recording === 'object' ? raw.recording : {};
  const durationMs = Math.max(0, Math.min(86400000, Math.round(Number(rec.durationMs) || 0)));
  const versionKind = VALID_VERSION_KINDS.includes(rec.versionKind) ? rec.versionKind : 'album';

  const participantsIn = Array.isArray(raw.participants) ? raw.participants : [];
  if (participantsIn.length > MAX_PARTICIPANTS) {
    errors.push(`Participant count (${participantsIn.length}) exceeds limit (${MAX_PARTICIPANTS}).`);
  }
  const participants = [];
  const seenP = new Set();
  for (let i = 0; i < Math.min(participantsIn.length, MAX_PARTICIPANTS); i += 1) {
    const p = participantsIn[i];
    if (!p || typeof p !== 'object') continue;
    const pid = cleanText(p.id || `participant-${i + 1}`, 64).replace(/[^a-zA-Z0-9._-]/g, '-');
    if (!pid || seenP.has(pid)) continue;
    seenP.add(pid);
    participants.push({
      id: pid,
      displayName: cleanText(p.displayName || pid, 80),
      color: /^#[0-9a-fA-F]{6}$/.test(String(p.color || '')) ? p.color : PARTICIPANT_COLORS[i % PARTICIPANT_COLORS.length],
      notes: cleanText(p.notes || '', 240)
    });
  }

  const annsIn = Array.isArray(raw.annotations) ? raw.annotations : [];
  if (annsIn.length > MAX_ANNOTATIONS) {
    errors.push(`Annotation count (${annsIn.length}) exceeds limit (${MAX_ANNOTATIONS}).`);
  }
  const annotations = [];
  for (let i = 0; i < Math.min(annsIn.length, MAX_ANNOTATIONS); i += 1) {
    const a = annsIn[i];
    if (!a || typeof a !== 'object') continue;
    const startMs = Math.round(Number(a.startMs));
    const endMs = Math.round(Number(a.endMs));
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs <= startMs) {
      errors.push(`Annotation[${i}] has invalid interval [${a.startMs}, ${a.endMs}].`);
      continue;
    }
    const rolesIn = Array.isArray(a.roles) ? a.roles : a.role ? [a.role] : ['lead-vocal'];
    const roles = rolesIn
      .map((r) => cleanText(r, 32).toLowerCase())
      .filter((r) => VALID_VOCAL_ROLES.includes(r));
    const provIn = a.provenance && typeof a.provenance === 'object' ? a.provenance : {};
    const provKind = provIn.kind === 'neural' ? 'neural' : 'human';
    const ann = {
      id: cleanText(a.id || `ann-${i + 1}`, 64).replace(/[^a-zA-Z0-9._-]/g, '-'),
      kind: ['vocal', 'instrument', 'structure'].includes(a.kind) ? a.kind : 'vocal',
      participantId: cleanText(a.participantId || 'unknown', 64),
      customRoleLabel: cleanText(a.customRoleLabel || '', 48),
      startMs,
      endMs,
      roles: roles.length > 0 ? roles : ['unknown'],
      provenance: {
        kind: provKind,
        verifiedByHuman: provKind === 'human' ? Boolean(provIn.verifiedByHuman !== false) : Boolean(provIn.verifiedByHuman),
        ...(provKind === 'neural' && typeof provIn.confidence === 'number'
          ? { confidence: Math.max(0, Math.min(1, Number(provIn.confidence))) }
          : {}),
        ...(provIn.modelId ? { modelId: cleanText(provIn.modelId, 80) } : {}),
        ...(provIn.modelVersion ? { modelVersion: cleanText(provIn.modelVersion, 32) } : {}),
        ...(provIn.contributor ? { contributor: cleanText(provIn.contributor, 80) } : {})
      },
      notes: cleanText(a.notes || '', 240)
    };
    annotations.push(ann);
  }
  annotations.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  const rawLanes = Array.isArray(raw.lyricTiming?.lanes) ? raw.lyricTiming.lanes : [];
  const lyricLanes = rawLanes.slice(0, 16).map((ln, lIdx) => {
    const laneKind = VALID_LANE_KINDS.has(ln?.laneKind) ? ln.laneKind : 'lead';
    const rawLines = Array.isArray(ln?.lines) ? ln.lines : [];
    const lines = rawLines.slice(0, 1000).map((li, lineI) => {
      const lStart = Math.max(0, Math.round(Number(li?.startMs) || 0));
      const lEnd = Math.max(lStart, Math.round(Number(li?.endMs) || lStart));
      const rawWords = Array.isArray(li?.words) ? li.words : [];
      const words = rawWords.slice(0, 200).map((w) => {
        const ws = Math.max(0, Math.round(Number(w?.startMs) || lStart));
        const we = Math.max(ws, Math.round(Number(w?.endMs) || ws + 40));
        const sylls = Array.isArray(w?.syllables)
          ? w.syllables.slice(0, 24).map((sy) => ({
              text: cleanText(sy?.text || '', 48),
              startMs: Math.max(ws, Math.round(Number(sy?.startMs) || ws)),
              endMs: Math.min(we, Math.max(ws, Math.round(Number(sy?.endMs) || we))),
              confidence: Math.max(0, Math.min(1, Number(sy?.confidence ?? 0.8)))
            }))
          : [];
        return {
          text: cleanText(w?.text || '', 64),
          startMs: ws,
          endMs: we,
          confidence: Math.max(0, Math.min(1, Number(w?.confidence ?? 0.8))),
          verifiedByHuman: Boolean(w?.verifiedByHuman),
          syllables: sylls
        };
      });
      return {
        id: cleanText(li?.id || `line-${lineI + 1}`, 64),
        startMs: lStart,
        endMs: lEnd,
        text: cleanText(li?.text || '', 320),
        confidence: Math.max(0, Math.min(1, Number(li?.confidence ?? 0))),
        fallbackToLine: Boolean(li?.fallbackToLine) || words.length === 0,
        verifiedByHuman: Boolean(li?.verifiedByHuman),
        source: ['neural-ctc', 'human-synced', 'community', 'line-fallback'].includes(li?.source) ? li.source : 'neural-ctc',
        words
      };
    });
    return {
      id: cleanText(ln?.id || `lane-${lIdx + 1}`, 64),
      participantId: cleanText(ln?.participantId || participants[0]?.id || 'lead', 64),
      laneKind,
      label: cleanText(ln?.label || laneKind, 64),
      lines
    };
  });

  const isV2 = raw.schema === AUDIO_MAP_SCHEMA_V2 || sv === 2 || lyricLanes.length > 0;
  const normalized = {
    schema: isV2 ? AUDIO_MAP_SCHEMA_V2 : AUDIO_MAP_SCHEMA,
    schemaVersion: isV2 ? 2 : 1,
    id: cleanText(raw.id || `map-${crypto.randomBytes(4).toString('hex')}`, 80).replace(/[^a-zA-Z0-9._-]/g, '-'),
    version: cleanText(raw.version || '1.0.0', 32),
    title: cleanText(raw.title || rec.title || 'Untitled Audio Map', 120),
    license: cleanText(raw.license || 'CC-BY-4.0', 48),
    recording: {
      provider: cleanText(rec.provider || 'youtube-music', 48),
      providerId: cleanText(rec.providerId || '', 64),
      alternateIds: Array.isArray(rec.alternateIds) ? rec.alternateIds.map((x) => cleanText(x, 64)).filter(Boolean).slice(0, 12) : [],
      title: cleanText(rec.title || '', 160),
      artist: cleanText(rec.artist || '', 160),
      durationMs,
      versionKind,
      offsetMs: Math.max(-60000, Math.min(60000, Math.round(Number(rec.offsetMs) || 0)))
    },
    participants,
    annotations,
    ...(isV2 ? { lyricTiming: { version: 2, lanes: lyricLanes, timingOnly: Boolean(raw.lyricTiming?.timingOnly) } } : {}),
    provenance: {
      sourceId: cleanText(raw.provenance?.sourceId || 'local', 80),
      repoRef: cleanText(raw.provenance?.repoRef || '', 120),
      commitSha: cleanText(raw.provenance?.commitSha || '', 64),
      contributor: cleanText(raw.provenance?.contributor || 'Local User', 80),
      createdAt: raw.provenance?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  };

  return { ok: errors.length === 0, errors, map: normalized };
}

/**
 * Compute active intervals at `timeMs`, naturally supporting multi-artist overlaps
 * directly from normalized `[startMs, endMs)` bounds with zero redundant overlap flags.
 */
function getActiveAnnotationsAtTime(map, timeMs) {
  if (!map || !Array.isArray(map.annotations)) return [];
  const offset = Number(map.recording?.offsetMs) || 0;
  const t = Number(timeMs) - offset;
  if (!Number.isFinite(t) || t < 0) return [];
  return map.annotations.filter((a) => t >= a.startMs && t < a.endMs);
}

/**
 * Honest recording identity & version matching (#30).
 * Never auto-applies an incompatible version solely by title/artist.
 */
function matchRecording(trackIdentity, map) {
  if (!trackIdentity || !map?.recording) {
    return { status: 'unsupported', autoApply: false, reason: 'Missing recording metadata.' };
  }
  const r = map.recording;
  const tId = String(trackIdentity.providerId || trackIdentity.trackId || '').trim();
  const mapIds = [r.providerId, ...(r.alternateIds || [])].filter(Boolean);
  const tDur = Number(trackIdentity.durationMs || (trackIdentity.durationSec || 0) * 1000) || 0;
  const mDur = Number(r.durationMs) || 0;
  const durDeltaMs = tDur > 0 && mDur > 0 ? Math.abs(tDur - mDur) : 0;

  if (tId && mapIds.includes(tId)) {
    if (durDeltaMs > 4500) {
      return {
        status: 'version-mismatch',
        autoApply: false,
        durationDeltaMs: durDeltaMs,
        reason: `Recording ID matches, but duration differs by ${(durDeltaMs / 1000).toFixed(1)}s.`
      };
    }
    return {
      status: 'exact',
      autoApply: true,
      durationDeltaMs: durDeltaMs,
      reason: `Exact provider ID match (${tId}).`
    };
  }

  const norm = (s) => cleanText(s, 160).toLowerCase();
  const sameTitle = norm(trackIdentity.title) && norm(trackIdentity.title) === norm(r.title);
  const sameArtist = !r.artist || !trackIdentity.artist || norm(trackIdentity.artist).includes(norm(r.artist)) || norm(r.artist).includes(norm(trackIdentity.artist));

  if (sameTitle && sameArtist) {
    if (trackIdentity.versionKind && r.versionKind && trackIdentity.versionKind !== r.versionKind && durDeltaMs > 2500) {
      return {
        status: 'version-mismatch',
        autoApply: false,
        durationDeltaMs: durDeltaMs,
        reason: `Version mismatch: playing '${trackIdentity.versionKind}' vs map '${r.versionKind}' (${(durDeltaMs / 1000).toFixed(1)}s difference).`
      };
    }
    if (durDeltaMs <= 2500) {
      return {
        status: 'probable',
        autoApply: true,
        durationDeltaMs: durDeltaMs,
        reason: `Title, artist, and duration within ${(durDeltaMs / 1000).toFixed(1)}s.`
      };
    }
    return {
      status: 'version-mismatch',
      autoApply: false,
      durationDeltaMs: durDeltaMs,
      reason: `Title/artist match, but duration delta (${(durDeltaMs / 1000).toFixed(1)}s) suggests different cut/version.`
    };
  }

  return {
    status: 'unsupported',
    autoApply: false,
    durationDeltaMs: durDeltaMs,
    reason: 'Different recording.'
  };
}

class AudioMapManager {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.mapsDir = path.join(userDataDir, 'resonance-maps');
    this.statePath = path.join(userDataDir, 'resonance-map-bindings.json');
    fs.mkdirSync(this.mapsDir, { recursive: true });
    this.bindings = safeReadJson(this.statePath) || { manualOverrides: {}, activeMapIds: {} };
  }

  _saveBindings() {
    atomicWriteJson(this.statePath, {
      schema: 'retune.audiomap-bindings.v1',
      manualOverrides: this.bindings.manualOverrides || {},
      activeMapIds: this.bindings.activeMapIds || {}
    });
  }

  _mapPath(mapId) {
    const safe = cleanText(mapId, 80).replace(/[^a-zA-Z0-9._-]/g, '-');
    return path.join(this.mapsDir, `${safe}.json`);
  }

  listMaps() {
    if (!fs.existsSync(this.mapsDir)) return [];
    const out = [];
    for (const file of fs.readdirSync(this.mapsDir)) {
      if (!file.endsWith('.json')) continue;
      const parsed = safeReadJson(path.join(this.mapsDir, file));
      if (!parsed) continue;
      const val = validateAudioMap(parsed);
      if (val.ok) out.push(val.map);
    }
    out.sort((a, b) => String(b.provenance?.updatedAt || '').localeCompare(String(a.provenance?.updatedAt || '')));
    return out;
  }

  getMap(mapId) {
    const p = this._mapPath(mapId);
    if (!fs.existsSync(p)) return null;
    const raw = safeReadJson(p);
    const res = validateAudioMap(raw);
    return res.ok ? res.map : null;
  }

  saveMap(rawMap) {
    const res = validateAudioMap(rawMap);
    if (!res.ok) {
      throw new Error(res.errors.join(' '));
    }
    atomicWriteJson(this._mapPath(res.map.id), res.map);
    return res.map;
  }

  deleteMap(mapId) {
    const p = this._mapPath(mapId);
    if (fs.existsSync(p)) {
      fs.rmSync(p, { force: true });
      return true;
    }
    return false;
  }

  exportMap(mapId, destPath) {
    const m = this.getMap(mapId);
    if (!m) throw new Error(`Audio Map '${mapId}' not found.`);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    atomicWriteJson(destPath, m);
    return { ok: true, path: destPath, mapId: m.id };
  }

  importMap(filePath) {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('Audio Map file does not exist.');
    const stat = fs.statSync(filePath);
    if (stat.size > MAX_MAP_BYTES) throw new Error('Audio Map exceeds size limit.');
    const parsed = safeReadJson(filePath);
    return this.saveMap(parsed);
  }

  bindManualMapping(trackKey, mapId, offsetMs = 0) {
    const k = cleanText(trackKey, 160);
    if (!k) throw new Error('Invalid recording key.');
    this.bindings.manualOverrides[k] = {
      mapId: cleanText(mapId, 80),
      offsetMs: Math.max(-60000, Math.min(60000, Math.round(Number(offsetMs) || 0))),
      updatedAt: new Date().toISOString()
    };
    this._saveBindings();
    return this.bindings.manualOverrides[k];
  }

  findForRecording(trackIdentity) {
    const maps = this.listMaps();
    const tKey = `${trackIdentity?.providerId || trackIdentity?.trackId || ''}|${cleanText(trackIdentity?.title || '', 80).toLowerCase()}`;
    const manual = this.bindings.manualOverrides?.[tKey];
    const results = maps.map((m) => {
      if (manual && manual.mapId === m.id) {
        return {
          map: { ...m, recording: { ...m.recording, offsetMs: manual.offsetMs } },
          match: { status: 'manual-mapped', autoApply: true, durationDeltaMs: 0, reason: `Manually mapped (offset ${manual.offsetMs}ms).` }
        };
      }
      return { map: m, match: matchRecording(trackIdentity, m) };
    });
    return results.filter((r) => r.match.status !== 'unsupported');
  }
}

module.exports = {
  AUDIO_MAP_SCHEMA,
  AUDIO_MAP_SCHEMA_V2,
  VALID_VERSION_KINDS,
  VALID_VOCAL_ROLES,
  MAX_MAP_BYTES,
  validateAudioMap,
  exportExchangeSafeMap(rawMap, { includeLyricText = false } = {}) {
    const val = validateAudioMap(rawMap);
    if (!val.ok || !val.map) {
      throw new Error((val.errors || ['Invalid Audio Map']).join(' '));
    }
    const copy = JSON.parse(JSON.stringify(val.map));
    if (copy.lyricTiming && Array.isArray(copy.lyricTiming.lanes) && !includeLyricText) {
      copy.lyricTiming.timingOnly = true;
      copy.lyricTiming.lanes = copy.lyricTiming.lanes.map((ln) => ({
        ...ln,
        lines: (ln.lines || []).map((li) => ({
          ...li,
          textHash: crypto.createHash('sha256').update(String(li.text || ''), 'utf8').digest('hex').slice(0, 16),
          text: '',
          wordCount: (li.words || []).length,
          words: (li.words || []).map((w, wi) => ({
            idx: wi,
            startMs: w.startMs,
            endMs: w.endMs,
            confidence: w.confidence,
            verifiedByHuman: w.verifiedByHuman,
            syllables: (w.syllables || []).map((sy, si) => ({
              idx: si,
              startMs: sy.startMs,
              endMs: sy.endMs,
              confidence: sy.confidence
            }))
          }))
        }))
      }));
    }
    return copy;
  },
  getActiveAnnotationsAtTime,
  matchRecording,
  AudioMapManager
};
