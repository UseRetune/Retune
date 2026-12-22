'use strict';

/**
 * Local Offline Font Loader & Typography Catalog (src/core/font-loader.js)
 *
 * Supplies self-contained local @font-face declarations for both trusted Electron
 * chrome windows and guest media surfaces without making any external font requests.
 */

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const FONTS_DIR = path.join(REPO_ROOT, 'assets', 'fonts');

const FONT_ASSETS = [
  {
    id: 'plus-jakarta-sans-latin',
    family: 'Plus Jakarta Sans',
    file: 'plus-jakarta-sans-latin-wght-normal.woff2',
    unicodeRange: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+FEFF, U+FFFD',
    weight: '200 800',
    license: 'OFL-1.1'
  },
  {
    id: 'plus-jakarta-sans-latin-ext',
    family: 'Plus Jakarta Sans',
    file: 'plus-jakarta-sans-latin-ext-wght-normal.woff2',
    unicodeRange: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D1, U+02D7-02D9, U+02DB, U+02DD-02FF, U+0300-036F, U+1E00-1EFF, U+20A0-20CF, U+2113, U+2C60-2C7F, U+A720-A7FF',
    weight: '200 800',
    license: 'OFL-1.1'
  },
  {
    id: 'inter-latin',
    family: 'Inter',
    file: 'inter-latin-wght-normal.woff2',
    unicodeRange: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+FEFF, U+FFFD',
    weight: '100 900',
    license: 'OFL-1.1'
  },
  {
    id: 'inter-latin-ext',
    family: 'Inter',
    file: 'inter-latin-ext-wght-normal.woff2',
    unicodeRange: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D1, U+02D7-02D9, U+02DB, U+02DD-02FF, U+0300-036F, U+1E00-1EFF, U+20A0-20CF, U+2113, U+2C60-2C7F, U+A720-A7FF',
    weight: '100 900',
    license: 'OFL-1.1'
  },
  {
    id: 'inter-cyrillic',
    family: 'Inter',
    file: 'inter-cyrillic-wght-normal.woff2',
    unicodeRange: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116',
    weight: '100 900',
    license: 'OFL-1.1'
  },
  {
    id: 'geist-mono-latin',
    family: 'Geist Mono',
    file: 'geist-mono-latin-wght-normal.woff2',
    unicodeRange: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+FEFF, U+FFFD',
    weight: '100 900',
    license: 'OFL-1.1'
  },
  {
    id: 'geist-mono-latin-ext',
    family: 'Geist Mono',
    file: 'geist-mono-latin-ext-wght-normal.woff2',
    unicodeRange: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D1, U+02D7-02D9, U+02DB, U+02DD-02FF, U+0300-036F, U+1E00-1EFF',
    weight: '100 900',
    license: 'OFL-1.1'
  },
  {
    id: 'geist-mono-cyrillic',
    family: 'Geist Mono',
    file: 'geist-mono-cyrillic-wght-normal.woff2',
    unicodeRange: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116',
    weight: '100 900',
    license: 'OFL-1.1'
  }
];

const TYPOGRAPHY_PRESETS = {
  'retune-signature': {
    id: 'retune-signature',
    name: 'Retune Signature (Plus Jakarta + Inter + Geist Mono)',
    displayFont: "'Plus Jakarta Sans', 'Inter', 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif",
    sansFont: "'Inter', 'Plus Jakarta Sans', 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
    monoFont: "'Geist Mono', 'Cascadia Code', Consolas, monospace"
  },
  editorial: {
    id: 'editorial',
    name: 'Editorial Display (High-Contrast Titles)',
    displayFont: "'Plus Jakarta Sans', 'Inter', Georgia, 'Segoe UI', serif",
    sansFont: "'Plus Jakarta Sans', 'Inter', 'Segoe UI', system-ui, sans-serif",
    monoFont: "'Geist Mono', Consolas, monospace"
  },
  'compact-mono': {
    id: 'compact-mono',
    name: 'Studio Telemetry (Technical Sans + Geist Mono)',
    displayFont: "'Inter', 'Segoe UI', system-ui, sans-serif",
    sansFont: "'Inter', 'Segoe UI', system-ui, sans-serif",
    monoFont: "'Geist Mono', Consolas, monospace"
  },
  'system-native': {
    id: 'system-native',
    name: 'System Native (OS Default)',
    displayFont: "'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif",
    sansFont: "'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
    monoFont: "'Cascadia Code', Consolas, monospace"
  }
};

let cachedGuestFontCss = null;
let cachedLocalFontCss = null;

function listFontAssets(fontsDir = FONTS_DIR) {
  return FONT_ASSETS.map((entry) => {
    const fullPath = path.join(fontsDir, entry.file);
    const exists = fs.existsSync(fullPath);
    const sizeBytes = exists ? fs.statSync(fullPath).size : 0;
    return {
      ...entry,
      path: fullPath,
      exists,
      sizeBytes
    };
  });
}

function buildFontFaceRules({ inlineDataUri = false, baseRelativePath = '../../../assets/fonts', fontsDir = FONTS_DIR } = {}) {
  const rules = [];
  for (const entry of FONT_ASSETS) {
    const fullPath = path.join(fontsDir, entry.file);
    if (!fs.existsSync(fullPath)) continue;
    let srcUrl;
    if (inlineDataUri) {
      const b64 = fs.readFileSync(fullPath).toString('base64');
      srcUrl = `url("data:font/woff2;base64,${b64}") format("woff2")`;
    } else {
      srcUrl = `url("${baseRelativePath}/${entry.file}") format("woff2")`;
    }
    rules.push(
      `@font-face {
  font-family: '${entry.family}';
  font-style: normal;
  font-weight: ${entry.weight};
  font-display: swap;
  src: ${srcUrl};
  unicode-range: ${entry.unicodeRange};
}`
    );
  }
  return rules.join('\n');
}

function getLocalFontCss({ guestSafe = false } = {}) {
  if (guestSafe) {
    if (!cachedGuestFontCss) {
      cachedGuestFontCss = buildFontFaceRules({ inlineDataUri: true });
    }
    return cachedGuestFontCss;
  }
  if (!cachedLocalFontCss) {
    cachedLocalFontCss = buildFontFaceRules({ inlineDataUri: false });
  }
  return cachedLocalFontCss;
}

module.exports = {
  FONT_ASSETS,
  TYPOGRAPHY_PRESETS,
  listFontAssets,
  buildFontFaceRules,
  getLocalFontCss
};
