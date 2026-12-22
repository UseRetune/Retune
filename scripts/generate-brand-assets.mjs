#!/usr/bin/env node
'use strict';

/**
 * Pure-Node Brand Rasterizer for Retune
 * Generates crisp anti-aliased RGBA PNG icons (16..512px) and Windows .ico
 * directly from the Tuning Aperture geometry without external native dependencies.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ICONS_DIR = path.join(ROOT, 'icons');
const ANDROID_DRAWABLE = path.join(ROOT, 'android', 'app', 'src', 'main', 'res', 'drawable', 'ic_launcher.png');

const COLOR_BG = [0, 0, 0, 255];            // #000000 True OLED black
const COLOR_BORDER = [0, 229, 255, 58];     // Electric Cyan hairline
const COLOR_INK = [238, 243, 250, 255];     // #EEF3FA
const COLOR_MUTED = [139, 92, 246, 255];    // #8B5CF6 Luminous Violet
const COLOR_ACCENT = [0, 229, 255, 255];    // #00E5FF Electric Cyan

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function sdOpenRing(px, py, cx, cy, radius, halfStroke, openHalfAngleRad) {
  const dx = px - cx;
  const dy = py - cy;
  const angle = Math.atan2(dy, dx); // -PI..PI, 0 is +X (right)
  if (Math.abs(angle) > openHalfAngleRad) {
    return Math.abs(Math.hypot(dx, dy) - radius) - halfStroke;
  }
  const ex = cx + radius * Math.cos(openHalfAngleRad);
  const eyTop = cy - radius * Math.sin(openHalfAngleRad);
  const eyBot = cy + radius * Math.sin(openHalfAngleRad);
  const dTop = Math.hypot(px - ex, py - eyTop) - halfStroke;
  const dBot = Math.hypot(px - ex, py - eyBot) - halfStroke;
  return Math.min(dTop, dBot);
}

function blendOver(buf, idx, rgba, coverage) {
  if (coverage <= 0) return;
  const sa = (rgba[3] / 255) * clamp01(coverage);
  const da = buf[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  buf[idx] = Math.round((rgba[0] * sa + buf[idx] * da * (1 - sa)) / outA);
  buf[idx + 1] = Math.round((rgba[1] * sa + buf[idx + 1] * da * (1 - sa)) / outA);
  buf[idx + 2] = Math.round((rgba[2] * sa + buf[idx + 2] * da * (1 - sa)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function renderRetuneIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const scale = 64 / size;
  const aa = Math.max(0.65, 0.9 * scale);
  const openAngle = (30 * Math.PI) / 180; // 300-degree arc

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) * scale;
      const py = (y + 0.5) * scale;
      const idx = (y * size + x) * 4;

      // Background rounded tile
      const dBg = sdRoundedBox(px, py, 32, 32, 31.5, 31.5, 14);
      const covBg = 1 - smoothstep(-aa, aa, dBg);
      blendOver(buf, idx, COLOR_BG, covBg);

      // Subtle outer hairline border
      const dBorder = Math.abs(sdRoundedBox(px, py, 32, 32, 30.8, 30.8, 13.4)) - 0.65;
      const covBorder = 1 - smoothstep(-aa, aa, dBorder);
      blendOver(buf, idx, COLOR_BORDER, covBorder);

      // Tuning Aperture 300-deg ring
      const dRing = sdOpenRing(px, py, 32, 32, 20, 2.35, openAngle);
      const covRing = 1 - smoothstep(-aa, aa, dRing);
      blendOver(buf, idx, COLOR_INK, covRing);

      // Two offset resonance bars
      const dBar1 = sdRoundedBox(px, py, 30.5, 26.6, 7.5, 2.15, 2.1);
      const covBar1 = 1 - smoothstep(-aa, aa, dBar1);
      blendOver(buf, idx, COLOR_INK, covBar1);

      const dBar2 = sdRoundedBox(px, py, 34.5, 37.4, 7.5, 2.15, 2.1);
      const covBar2 = 1 - smoothstep(-aa, aa, dBar2);
      blendOver(buf, idx, COLOR_MUTED, covBar2);

      // Single Signal Vermilion 45-deg calibration dial tick
      const dTick = sdSegment(px, py, 44.5, 19.5, 51.5, 12.5) - 2.35;
      const covTick = 1 - smoothstep(-aa, aa, dTick);
      blendOver(buf, idx, COLOR_ACCENT, covTick);
    }
  }
  return buf;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(rgba, width, height) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function encodeIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICON
  header.writeUInt16LE(pngEntries.length, 4);

  const dirEntries = [];
  let offset = 6 + pngEntries.length * 16;
  for (const entry of pngEntries) {
    const dir = Buffer.alloc(16);
    dir[0] = entry.size >= 256 ? 0 : entry.size;
    dir[1] = entry.size >= 256 ? 0 : entry.size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(entry.png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += entry.png.length;
  }
  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.png)]);
}

function main() {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
  const sizes = [16, 32, 48, 128, 256, 512];
  const generated = [];

  for (const size of sizes) {
    const rgba = renderRetuneIcon(size);
    const png = encodePng(rgba, size, size);
    const outPath = path.join(ICONS_DIR, `icon-${size}.png`);
    fs.writeFileSync(outPath, png);
    generated.push({ size, png, outPath });
  }

  const icoEntries = generated.filter((e) => [16, 32, 48, 256].includes(e.size));
  const icoPath = path.join(ICONS_DIR, 'retune.ico');
  fs.writeFileSync(icoPath, encodeIco(icoEntries));

  const icon128 = generated.find((e) => e.size === 128);
  if (icon128 && fs.existsSync(path.dirname(ANDROID_DRAWABLE))) {
    fs.writeFileSync(ANDROID_DRAWABLE, icon128.png);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        pngs: generated.map((g) => ({ size: g.size, bytes: g.png.length, path: path.relative(ROOT, g.outPath) })),
        ico: { path: path.relative(ROOT, icoPath), bytes: fs.statSync(icoPath).size },
        androidSynced: fs.existsSync(ANDROID_DRAWABLE)
      },
      null,
      2
    )
  );
}

main();
