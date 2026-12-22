'use strict';

/**
 * Retune Scene Asset Store & Protocol (src/core/scene-assets.js)
 *
 * Security-bounded local background media importer & streamer:
 * - Magic-byte + extension + size validation for local images & videos
 * - Copies assets under `<userData>/retune-scene-assets/<assetId>.<ext>`
 * - Never exposes raw filesystem paths in exported environment configs
 * - Registers `retune-asset://local/<assetId>` with Range (206 Partial Content) support
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_VIDEO_BYTES = 80 * 1024 * 1024; // 80 MB

const ASSET_TYPES = Object.freeze({
  '.png': { kind: 'image', mime: 'image/png', maxBytes: MAX_IMAGE_BYTES },
  '.jpg': { kind: 'image', mime: 'image/jpeg', maxBytes: MAX_IMAGE_BYTES },
  '.jpeg': { kind: 'image', mime: 'image/jpeg', maxBytes: MAX_IMAGE_BYTES },
  '.webp': { kind: 'image', mime: 'image/webp', maxBytes: MAX_IMAGE_BYTES },
  '.gif': { kind: 'image', mime: 'image/gif', maxBytes: MAX_IMAGE_BYTES },
  '.avif': { kind: 'image', mime: 'image/avif', maxBytes: MAX_IMAGE_BYTES },
  '.mp4': { kind: 'video', mime: 'video/mp4', maxBytes: MAX_VIDEO_BYTES },
  '.webm': { kind: 'video', mime: 'video/webm', maxBytes: MAX_VIDEO_BYTES }
});

function sniffMagicBytes(headerBuf, ext) {
  if (!Buffer.isBuffer(headerBuf) || headerBuf.length < 12) return false;
  if (ext === '.png') {
    return headerBuf[0] === 0x89 && headerBuf[1] === 0x50 && headerBuf[2] === 0x4e && headerBuf[3] === 0x47;
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return headerBuf[0] === 0xff && headerBuf[1] === 0xd8 && headerBuf[2] === 0xff;
  }
  if (ext === '.gif') {
    const hdr = headerBuf.subarray(0, 6).toString('ascii');
    return hdr === 'GIF87a' || hdr === 'GIF89a';
  }
  if (ext === '.webp') {
    return headerBuf.subarray(0, 4).toString('ascii') === 'RIFF' && headerBuf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (ext === '.avif') {
    return headerBuf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (ext === '.mp4') {
    return headerBuf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (ext === '.webm') {
    return headerBuf[0] === 0x1a && headerBuf[1] === 0x45 && headerBuf[2] === 0xdf && headerBuf[3] === 0xa3;
  }
  return false;
}

function getAssetsDir(userDataDir) {
  return path.join(userDataDir, 'retune-scene-assets');
}

function sanitizeAssetId(rawId) {
  const clean = String(rawId || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,64}\.[a-z0-9]{2,5}$/.test(clean)) return '';
  if (clean.includes('..') || clean.includes('/') || clean.includes('\\')) return '';
  return clean;
}

function mimeForFilename(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  return ASSET_TYPES[ext]?.mime || 'application/octet-stream';
}

function importLocalSceneAsset(userDataDir, sourceFilePath) {
  if (!userDataDir || !sourceFilePath) {
    return { ok: false, error: 'Missing asset destination or source path.' };
  }
  const absSource = path.resolve(String(sourceFilePath));
  if (!fs.existsSync(absSource)) {
    return { ok: false, error: 'Selected media file does not exist.' };
  }
  const stat = fs.statSync(absSource);
  if (!stat.isFile() || stat.size <= 0) {
    return { ok: false, error: 'Selected path is not a readable non-empty file.' };
  }
  const ext = path.extname(absSource).toLowerCase();
  const typeDef = ASSET_TYPES[ext];
  if (!typeDef) {
    return { ok: false, error: `Unsupported file type "${ext}". Supported: PNG, JPG, WebP, GIF, AVIF, MP4, WebM.` };
  }
  if (stat.size > typeDef.maxBytes) {
    const mb = Math.round(typeDef.maxBytes / (1024 * 1024));
    return { ok: false, error: `File exceeds the ${mb} MB safety limit for ${typeDef.kind} scenes.` };
  }

  const fd = fs.openSync(absSource, 'r');
  const hdr = Buffer.alloc(16);
  try {
    fs.readSync(fd, hdr, 0, 16, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (!sniffMagicBytes(hdr, ext)) {
    return { ok: false, error: `File header does not match valid ${ext} media data.` };
  }

  const bytesBuf = fs.readFileSync(absSource);
  const sha256 = crypto.createHash('sha256').update(bytesBuf).digest('hex');
  const assetId = `${sha256.slice(0, 20)}${ext}`;
  const dir = getAssetsDir(userDataDir);
  fs.mkdirSync(dir, { recursive: true });
  const targetPath = path.join(dir, assetId);
  if (!fs.existsSync(targetPath)) {
    fs.writeFileSync(targetPath, bytesBuf);
  }

  return {
    ok: true,
    asset: {
      assetId,
      kind: typeDef.kind,
      mime: typeDef.mime,
      filename: path.basename(absSource).slice(0, 120),
      bytes: stat.size,
      sha256
    }
  };
}

function resolveSceneAssetPath(userDataDir, assetId) {
  const safeId = sanitizeAssetId(assetId);
  if (!userDataDir || !safeId) return null;
  const dir = path.resolve(getAssetsDir(userDataDir));
  const full = path.resolve(path.join(dir, safeId));
  if (!full.startsWith(dir + path.sep)) return null;
  if (!fs.existsSync(full)) return null;
  return full;
}

function deleteLocalSceneAsset(userDataDir, assetId) {
  const full = resolveSceneAssetPath(userDataDir, assetId);
  if (!full) return false;
  try {
    fs.unlinkSync(full);
    return true;
  } catch {
    return false;
  }
}

const registeredSessions = new WeakSet();

function registerRetuneAssetProtocol(ses, userDataDir) {
  if (!ses?.protocol?.handle || !userDataDir || registeredSessions.has(ses)) return;
  registeredSessions.add(ses);
  try {
    ses.protocol.handle('retune-asset', (request) => {
      try {
        const u = new URL(request.url);
        if (u.hostname !== 'local') {
          return new Response('Forbidden', { status: 403 });
        }
        const assetId = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
        const filePath = resolveSceneAssetPath(userDataDir, assetId);
        if (!filePath) {
          return new Response('Not Found', { status: 404 });
        }
        const stat = fs.statSync(filePath);
        const total = stat.size;
        const mime = mimeForFilename(filePath);
        const rangeHdr = request.headers.get('range') || request.headers.get('Range');
        const corsHeaders = {
          'Access-Control-Allow-Origin': '*',
          'Accept-Ranges': 'bytes',
          'Content-Type': mime,
          'Cache-Control': 'private, max-age=3600'
        };

        if (rangeHdr) {
          const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHdr.trim());
          if (m) {
            const start = m[1] === '' ? 0 : Math.min(total - 1, Number(m[1]));
            const end = m[2] === '' ? Math.min(total - 1, start + 2 * 1024 * 1024 - 1) : Math.min(total - 1, Number(m[2]));
            if (start <= end && start >= 0) {
              const len = end - start + 1;
              const chunk = Buffer.alloc(len);
              const fd = fs.openSync(filePath, 'r');
              try {
                fs.readSync(fd, chunk, 0, len, start);
              } finally {
                fs.closeSync(fd);
              }
              return new Response(chunk, {
                status: 206,
                headers: {
                  ...corsHeaders,
                  'Content-Range': `bytes ${start}-${end}/${total}`,
                  'Content-Length': String(len)
                }
              });
            }
          }
        }

        const fullBuf = fs.readFileSync(filePath);
        return new Response(fullBuf, {
          status: 200,
          headers: {
            ...corsHeaders,
            'Content-Length': String(total)
          }
        });
      } catch {
        return new Response('Asset Error', { status: 500 });
      }
    });
  } catch {
    // Ignore if already registered for this session
  }
}

module.exports = {
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  ASSET_TYPES,
  importLocalSceneAsset,
  resolveSceneAssetPath,
  deleteLocalSceneAsset,
  registerRetuneAssetProtocol
};
