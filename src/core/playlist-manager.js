'use strict';

const path = require('path');
const crypto = require('crypto');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const PLAYLIST_SCHEMA = 'retune.playlist.v1';
const TRACK_VARIANTS = ['original', 'remix', 'live', 'cover', 'acoustic', 'explicit', 'instrumental'];
const TRACK_STATUSES = ['available', 'missing', 'unconfirmed-variant'];

function makePlaylistId() {
  return `pl-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function makeTrackId() {
  return `trk-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function detectVariantFromTitle(title = '') {
  const s = String(title || '').toLowerCase();
  if (/\bremix\b|\bedit\b|\bflip\b/.test(s)) return 'remix';
  if (/\blive\b|\bunplugged\b/.test(s)) return 'live';
  if (/\bacoustic\b/.test(s)) return 'acoustic';
  if (/\binstrumental\b|\bkaraoke\b/.test(s)) return 'instrumental';
  if (/\bcover\b/.test(s)) return 'cover';
  if (/\bexplicit\b/.test(s)) return 'explicit';
  return 'original';
}

function normalizeTextForMatch(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreCrossProviderMatch(trackA = {}, trackB = {}) {
  const titleA = normalizeTextForMatch(trackA.title);
  const titleB = normalizeTextForMatch(trackB.title);
  const artistA = normalizeTextForMatch(trackA.artist);
  const artistB = normalizeTextForMatch(trackB.artist);
  const varA = TRACK_VARIANTS.includes(trackA.variant) ? trackA.variant : detectVariantFromTitle(trackA.title);
  const varB = TRACK_VARIANTS.includes(trackB.variant) ? trackB.variant : detectVariantFromTitle(trackB.title);

  if (!titleA || !titleB) {
    return { confidence: 0, exactTitle: false, variantMismatch: false, requiresConfirmation: true };
  }

  let score = 0;
  const exactTitle = titleA === titleB;
  if (exactTitle) score += 0.55;
  else if (titleA.includes(titleB) || titleB.includes(titleA)) score += 0.35;

  if (artistA && artistB) {
    if (artistA === artistB) score += 0.35;
    else if (artistA.includes(artistB) || artistB.includes(artistA)) score += 0.2;
  }

  const variantMismatch = varA !== varB;
  if (!variantMismatch) score += 0.1;
  else score -= 0.25;

  const durA = Number(trackA.durationMs) || 0;
  const durB = Number(trackB.durationMs) || 0;
  if (durA > 0 && durB > 0 && Math.abs(durA - durB) > 12000) {
    score -= 0.2;
  }

  const confidence = Number(Math.max(0, Math.min(1, score)).toFixed(2));
  return {
    confidence,
    exactTitle,
    variantMismatch,
    sourceVariant: varA,
    candidateVariant: varB,
    requiresConfirmation: variantMismatch || confidence < 0.85
  };
}

function normalizeReference(ref = {}, fallbackVariant = 'original') {
  return {
    providerId: String(ref.providerId || 'youtube-music').trim().slice(0, 64),
    providerName: String(ref.providerName || ref.providerId || 'YouTube Music').trim().slice(0, 80),
    uri: String(ref.uri || ref.url || '').trim().slice(0, 512),
    variant: TRACK_VARIANTS.includes(ref.variant) ? ref.variant : fallbackVariant,
    confidence: Number.isFinite(Number(ref.confidence)) ? Math.max(0, Math.min(1, Number(ref.confidence))) : 1,
    confirmed: ref.confirmed !== false,
    addedAt: ref.addedAt || new Date().toISOString()
  };
}

function normalizeTrack(raw = {}) {
  const title = String(raw.title || 'Untitled Track').trim().slice(0, 180);
  const variant = TRACK_VARIANTS.includes(raw.variant) ? raw.variant : detectVariantFromTitle(title);
  const references = Array.isArray(raw.references)
    ? raw.references.map((r) => normalizeReference(r, variant))
    : [];
  if (references.length === 0 && (raw.providerId || raw.sourceUrl || raw.uri)) {
    references.push(normalizeReference({
      providerId: raw.providerId || 'youtube-music',
      uri: raw.sourceUrl || raw.uri || '',
      variant,
      confirmed: true,
      confidence: 1
    }, variant));
  }
  return {
    id: String(raw.id || makeTrackId()),
    title,
    artist: String(raw.artist || 'Unknown Artist').trim().slice(0, 160),
    album: String(raw.album || '').trim().slice(0, 160),
    artworkUrl: /^https?:\/\//i.test(String(raw.artworkUrl || '')) ? String(raw.artworkUrl).slice(0, 512) : '',
    durationMs: Math.max(0, Math.round(Number(raw.durationMs) || 0)),
    variant,
    preferredProviderId: String(raw.preferredProviderId || references[0]?.providerId || 'youtube-music'),
    status: TRACK_STATUSES.includes(raw.status) ? raw.status : 'available',
    references,
    addedAt: raw.addedAt || new Date().toISOString()
  };
}

class PlaylistManager {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.filePath = path.join(userDataDir, 'retune-playlists.json');
    this.state = this._load();
  }

  _load() {
    const saved = safeReadJson(this.filePath);
    if (saved && Array.isArray(saved.playlists)) {
      return {
        schema: PLAYLIST_SCHEMA,
        collections: Array.isArray(saved.collections) ? saved.collections : ['Favorites'],
        playlists: saved.playlists.map((p) => ({
          id: String(p.id || makePlaylistId()),
          name: String(p.name || 'Untitled Playlist').trim().slice(0, 100),
          description: String(p.description || '').trim().slice(0, 400),
          artworkUrl: /^https?:\/\//i.test(String(p.artworkUrl || '')) ? String(p.artworkUrl).slice(0, 512) : '',
          collection: String(p.collection || 'Favorites').trim().slice(0, 80),
          visibility: p.visibility === 'public' ? 'public' : 'private',
          tracks: Array.isArray(p.tracks) ? p.tracks.map(normalizeTrack) : [],
          createdAt: p.createdAt || new Date().toISOString(),
          updatedAt: p.updatedAt || new Date().toISOString()
        }))
      };
    }
    const initial = {
      schema: PLAYLIST_SCHEMA,
      collections: ['Favorites'],
      playlists: [
        {
          id: 'pl-saved-tracks',
          name: 'Saved in Retune',
          description: 'Local provider-independent playlist.',
          artworkUrl: '',
          collection: 'Favorites',
          visibility: 'private',
          tracks: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ]
    };
    this._save(initial);
    return initial;
  }

  _save(next = this.state) {
    atomicWriteJson(this.filePath, next);
  }

  listPlaylists({ visibility = null } = {}) {
    return this.state.playlists
      .filter((p) => !visibility || p.visibility === visibility)
      .map((p) => JSON.parse(JSON.stringify(p)));
  }

  getPlaylist(playlistId) {
    const found = this.state.playlists.find((p) => p.id === playlistId);
    return found ? JSON.parse(JSON.stringify(found)) : null;
  }

  createPlaylist({ name, description = '', artworkUrl = '', collection = 'Favorites', visibility = 'private' } = {}) {
    const cleanName = String(name || '').trim().slice(0, 100);
    if (!cleanName) throw new Error('Playlist name is required.');
    const now = new Date().toISOString();
    const pl = {
      id: makePlaylistId(),
      name: cleanName,
      description: String(description || '').trim().slice(0, 400),
      artworkUrl: /^https?:\/\//i.test(String(artworkUrl || '')) ? String(artworkUrl).slice(0, 512) : '',
      collection: String(collection || 'Favorites').trim().slice(0, 80),
      visibility: visibility === 'public' ? 'public' : 'private',
      tracks: [],
      createdAt: now,
      updatedAt: now
    };
    if (!this.state.collections.includes(pl.collection)) {
      this.state.collections.push(pl.collection);
    }
    this.state.playlists.push(pl);
    this._save();
    return JSON.parse(JSON.stringify(pl));
  }

  updatePlaylist(playlistId, patch = {}) {
    const pl = this.state.playlists.find((p) => p.id === playlistId);
    if (!pl) throw new Error(`Unknown playlist: ${playlistId}`);
    if (typeof patch.name === 'string' && patch.name.trim()) pl.name = patch.name.trim().slice(0, 100);
    if (typeof patch.description === 'string') pl.description = patch.description.trim().slice(0, 400);
    if (typeof patch.artworkUrl === 'string') {
      pl.artworkUrl = /^https?:\/\//i.test(patch.artworkUrl) ? patch.artworkUrl.slice(0, 512) : '';
    }
    if (typeof patch.collection === 'string' && patch.collection.trim()) {
      pl.collection = patch.collection.trim().slice(0, 80);
      if (!this.state.collections.includes(pl.collection)) this.state.collections.push(pl.collection);
    }
    if (patch.visibility === 'public' || patch.visibility === 'private') {
      pl.visibility = patch.visibility;
    }
    pl.updatedAt = new Date().toISOString();
    this._save();
    return JSON.parse(JSON.stringify(pl));
  }

  deletePlaylist(playlistId) {
    const before = this.state.playlists.length;
    this.state.playlists = this.state.playlists.filter((p) => p.id !== playlistId);
    if (this.state.playlists.length === before) return false;
    this._save();
    return true;
  }

  addTrack(playlistId, rawTrack) {
    const pl = this.state.playlists.find((p) => p.id === playlistId);
    if (!pl) throw new Error(`Unknown playlist: ${playlistId}`);
    const track = normalizeTrack(rawTrack);
    pl.tracks.push(track);
    pl.updatedAt = new Date().toISOString();
    this._save();
    return { playlistId: pl.id, track: JSON.parse(JSON.stringify(track)) };
  }

  addTrackFromPlayback(snapshot, targetPlaylistId = null) {
    const pl = (targetPlaylistId && this.state.playlists.find((p) => p.id === targetPlaylistId)) || this.state.playlists[0];
    if (!pl) {
      const created = this.createPlaylist({ name: 'Saved in Retune', visibility: 'private' });
      return this.addTrack(created.id, snapshot);
    }
    return this.addTrack(pl.id, snapshot);
  }

  removeTrack(playlistId, trackId) {
    const pl = this.state.playlists.find((p) => p.id === playlistId);
    if (!pl) return false;
    const before = pl.tracks.length;
    pl.tracks = pl.tracks.filter((t) => t.id !== trackId);
    if (pl.tracks.length === before) return false;
    pl.updatedAt = new Date().toISOString();
    this._save();
    return true;
  }

  reorderTracks(playlistId, trackId, targetIndex) {
    const pl = this.state.playlists.find((p) => p.id === playlistId);
    if (!pl) return false;
    const fromIdx = pl.tracks.findIndex((t) => t.id === trackId);
    if (fromIdx === -1) return false;
    const bounded = Math.max(0, Math.min(pl.tracks.length - 1, Math.round(targetIndex)));
    const [item] = pl.tracks.splice(fromIdx, 1);
    pl.tracks.splice(bounded, 0, item);
    pl.updatedAt = new Date().toISOString();
    this._save();
    return JSON.parse(JSON.stringify(pl));
  }

  addTrackReference(playlistId, trackId, candidateRef = {}, { confirm = false } = {}) {
    const pl = this.state.playlists.find((p) => p.id === playlistId);
    if (!pl) throw new Error(`Unknown playlist: ${playlistId}`);
    const trk = pl.tracks.find((t) => t.id === trackId);
    if (!trk) throw new Error(`Unknown track: ${trackId}`);
    const match = scoreCrossProviderMatch(trk, {
      title: candidateRef.title || trk.title,
      artist: candidateRef.artist || trk.artist,
      durationMs: candidateRef.durationMs,
      variant: candidateRef.variant
    });
    const ref = normalizeReference({
      ...candidateRef,
      confidence: match.confidence,
      confirmed: confirm || !match.requiresConfirmation
    }, trk.variant);
    const idx = trk.references.findIndex((r) => r.providerId === ref.providerId);
    if (idx >= 0) trk.references[idx] = ref;
    else trk.references.push(ref);
    if (match.variantMismatch && !confirm) {
      trk.status = 'unconfirmed-variant';
    }
    pl.updatedAt = new Date().toISOString();
    this._save();
    return { track: JSON.parse(JSON.stringify(trk)), match };
  }

  confirmTrackReference(playlistId, trackId, providerId, approved = true) {
    const pl = this.state.playlists.find((p) => p.id === playlistId);
    if (!pl) throw new Error(`Unknown playlist: ${playlistId}`);
    const trk = pl.tracks.find((t) => t.id === trackId);
    if (!trk) throw new Error(`Unknown track: ${trackId}`);
    const ref = trk.references.find((r) => r.providerId === providerId);
    if (!ref) return null;
    if (!approved) {
      trk.references = trk.references.filter((r) => r.providerId !== providerId);
      if (trk.status === 'unconfirmed-variant') trk.status = 'available';
    } else {
      ref.confirmed = true;
      trk.preferredProviderId = providerId;
      if (trk.status === 'unconfirmed-variant') trk.status = 'available';
    }
    pl.updatedAt = new Date().toISOString();
    this._save();
    return JSON.parse(JSON.stringify(trk));
  }

  setTrackStatus(playlistId, trackId, status) {
    if (!TRACK_STATUSES.includes(status)) return null;
    const pl = this.state.playlists.find((p) => p.id === playlistId);
    const trk = pl?.tracks?.find((t) => t.id === trackId);
    if (!trk) return null;
    trk.status = status;
    pl.updatedAt = new Date().toISOString();
    this._save();
    return JSON.parse(JSON.stringify(trk));
  }

  exportPlaylistJson(playlistId) {
    const pl = this.getPlaylist(playlistId);
    if (!pl) throw new Error(`Unknown playlist: ${playlistId}`);
    return JSON.stringify({ schema: PLAYLIST_SCHEMA, exportedAt: new Date().toISOString(), playlist: pl }, null, 2);
  }

  exportPlaylistM3u8(playlistId) {
    const pl = this.getPlaylist(playlistId);
    if (!pl) throw new Error(`Unknown playlist: ${playlistId}`);
    const lines = ['#EXTM3U', `#PLAYLIST:${pl.name}`];
    for (const trk of pl.tracks) {
      const durSec = trk.durationMs > 0 ? Math.round(trk.durationMs / 1000) : -1;
      const pref = trk.references.find((r) => r.providerId === trk.preferredProviderId) || trk.references[0];
      lines.push(`#EXTINF:${durSec},${trk.artist} - ${trk.title}`);
      lines.push(pref?.uri || `retune://track/${trk.id}`);
    }
    return lines.join('\n');
  }

  importPlaylistJson(rawJson, { forcePrivate = true } = {}) {
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    const src = parsed?.playlist || parsed;
    if (!src || typeof src !== 'object' || !src.name) {
      throw new Error('Invalid Retune playlist manifest.');
    }
    const created = this.createPlaylist({
      name: src.name,
      description: src.description || '',
      artworkUrl: src.artworkUrl || '',
      collection: src.collection || 'Imported',
      visibility: forcePrivate ? 'private' : (src.visibility === 'public' ? 'public' : 'private')
    });
    for (const t of Array.isArray(src.tracks) ? src.tracks : []) {
      this.addTrack(created.id, t);
    }
    return this.getPlaylist(created.id);
  }
}

module.exports = {
  PLAYLIST_SCHEMA,
  TRACK_VARIANTS,
  TRACK_STATUSES,
  detectVariantFromTitle,
  scoreCrossProviderMatch,
  PlaylistManager
};
