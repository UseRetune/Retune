'use strict';

/**
 * Provider-independent playback normalization and URL safety helpers.
 * No Dreamcod or YouTube Music vendor lock-in lives here.
 */

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const PROVIDER_ID_RE = /^[a-z0-9._-]{1,40}$/;

function cleanText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function parseIpv4Octets(hostname) {
  const parts = hostname.split('.');
  if (parts.length !== 4) return null;
  const nums = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

function isPublicHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host.length > 253) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.includes(':')
  ) {
    return false;
  }
  const octets = parseIpv4Octets(host);
  if (octets) {
    const [a, b, c] = octets;
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0)) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      (a === 192 && b === 88 && c === 99) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  return host.includes('.') && !host.startsWith('.') && !host.endsWith('.');
}

function isLoopbackHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

/**
 * Validates public HTTPS URLs for external metadata (artwork, listen URLs).
 * Rejects private hosts, credentials, control characters, non-443 ports, and port 8080.
 */
function sanitizePublicHttpsUrl(raw) {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || CONTROL_CHARS_RE.test(trimmed)) {
    return undefined;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:') return undefined;
  if (parsed.username || parsed.password) return undefined;
  if (parsed.port === '8080' || (parsed.port && parsed.port !== '443')) return undefined;
  if (!isPublicHostname(parsed.hostname)) return undefined;
  return parsed.href;
}

/**
 * Validates an integration server base URL (HTTPS public hosts or loopback HTTP for local dev).
 * Explicitly blocks port 8080 (reserved for local SearXNG) and embedded credentials.
 */
function validateServerBaseUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || CONTROL_CHARS_RE.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.port === '8080') return null;
  const scheme = parsed.protocol;
  if (scheme === 'https:') {
    if (!isPublicHostname(parsed.hostname) && !isLoopbackHostname(parsed.hostname)) {
      return null;
    }
    return parsed.origin;
  }
  if (scheme === 'http:') {
    if (!isLoopbackHostname(parsed.hostname)) return null;
    if (parsed.port) {
      const port = Number(parsed.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
    }
    return parsed.origin;
  }
  return null;
}

/**
 * Normalizes a raw playback snapshot from any music provider into a clean,
 * bounded, provider-independent record. Returns null if no active track title.
 */
function normalizePlaybackSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = cleanText(raw.title, 140);
  if (!title) return null;

  const artist = cleanText(raw.artist, 140) || 'Unknown Artist';
  const album = cleanText(raw.album, 140) || undefined;
  const providerName = cleanText(raw.providerName, 64) || 'Music Client';
  const rawProviderId = cleanText(raw.providerId, 40).toLowerCase();
  const providerId = PROVIDER_ID_RE.test(rawProviderId) ? rawProviderId : 'music-client';
  const trackId = cleanText(raw.trackId, 128) || undefined;
  const mediaType = raw.mediaType === 'video' ? 'video' : 'song';
  const generation =
    typeof raw.generation === 'number' && Number.isInteger(raw.generation) && raw.generation >= 0
      ? raw.generation
      : undefined;

  const status =
    raw.status === 'paused' || raw.status === 'stopped' ? raw.status : 'playing';

  const durationMs =
    typeof raw.durationMs === 'number' && Number.isFinite(raw.durationMs) && raw.durationMs > 0
      ? Math.min(86_400_000, Math.round(raw.durationMs))
      : undefined;

  const rawPos =
    typeof raw.positionMs === 'number' && Number.isFinite(raw.positionMs) && raw.positionMs >= 0
      ? Math.round(raw.positionMs)
      : 0;
  const positionMs = durationMs !== undefined ? Math.min(durationMs, rawPos) : rawPos;

  const now = Date.now();
  const startedAtMs =
    typeof raw.startedAtMs === 'number' && Number.isFinite(raw.startedAtMs) && raw.startedAtMs >= 0
      ? Math.round(raw.startedAtMs)
      : status === 'playing'
        ? Math.max(0, now - positionMs)
        : undefined;

  const pausedAtMs =
    status === 'paused'
      ? typeof raw.pausedAtMs === 'number' && Number.isFinite(raw.pausedAtMs)
        ? Math.round(raw.pausedAtMs)
        : now
      : undefined;

  const artworkUrl = sanitizePublicHttpsUrl(raw.artworkUrl);
  const listenUrl = sanitizePublicHttpsUrl(raw.listenUrl);

  return {
    ...(trackId ? { trackId } : {}),
    ...(generation !== undefined ? { generation } : {}),
    title,
    artist,
    ...(album ? { album } : {}),
    providerName,
    providerId,
    mediaType,
    status,
    ...(durationMs !== undefined ? { durationMs } : {}),
    positionMs,
    ...(startedAtMs !== undefined ? { startedAtMs } : {}),
    ...(pausedAtMs !== undefined ? { pausedAtMs } : {}),
    ...(artworkUrl ? { artworkUrl } : {}),
    ...(listenUrl ? { listenUrl } : {}),
    reason: cleanText(raw.reason, 40) || 'update',
    capturedAtMs: now
  };
}

/**
 * Validates an external URL before handing it to OS `shell.openExternal()`.
 * Strictly allows `https:`/`http:` without embedded credentials or control characters.
 */
function validateExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || CONTROL_CHARS_RE.test(trimmed)) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  return parsed.toString();
}

module.exports = {
  cleanText,
  isPublicHostname,
  isLoopbackHostname,
  sanitizePublicHttpsUrl,
  validateServerBaseUrl,
  validateExternalUrl,
  normalizePlaybackSnapshot
};
