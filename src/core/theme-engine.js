'use strict';

const BUILTIN_THEMES = {
  champagne: {
    id: 'champagne',
    name: 'Champagne Noir',
    description: 'Pure-black OLED studio shell with brushed Champagne gold, graphite, and crisp alabaster typography.',
    mode: 'retune',
    tokens: {
      accent: '#d8b66a',
      accentBright: '#f3dda4',
      accentSecondary: '#c8c8ce',
      accentTertiary: '#8f9099',
      onAccent: '#0b0b0d',
      bg: '#000000',
      surface: '#0b0b0d',
      surfacePrimary: '#0b0b0d',
      surfaceSecondary: '#171719',
      surfaceElevated: '#202023',
      text: '#f5f5f5',
      textPrimary: '#f5f5f5',
      textSecondary: '#a8a8ad',
      textMuted: '#77777f',
      border: 'rgba(255, 255, 255, 0.09)',
      borderStrong: 'rgba(255, 255, 255, 0.16)',
      volGradStart: '#c8c8ce',
      volGradMid: '#d8b66a',
      volGradEnd: '#f3dda4',
      radius: 12,
      blur: 16,
      glassOpacity: 96,
      wallpaperOpacity: 0,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  platinum: {
    id: 'platinum',
    name: 'Platinum Silver',
    description: 'True OLED black paired with anodized titanium, brushed silver, and glacial white accents.',
    mode: 'retune',
    tokens: {
      accent: '#d4dae4',
      accentBright: '#ffffff',
      accentSecondary: '#9aa3b2',
      accentTertiary: '#6c7482',
      onAccent: '#0b0b0d',
      bg: '#000000',
      surface: '#0a0b0e',
      surfacePrimary: '#0a0b0e',
      surfaceSecondary: '#14161b',
      surfaceElevated: '#1d2027',
      text: '#f5f7fa',
      textPrimary: '#f5f7fa',
      textSecondary: '#a4abb8',
      textMuted: '#707784',
      border: 'rgba(255, 255, 255, 0.10)',
      borderStrong: 'rgba(255, 255, 255, 0.18)',
      volGradStart: '#8c94a3',
      volGradMid: '#cbd2de',
      volGradEnd: '#ffffff',
      radius: 12,
      blur: 14,
      glassOpacity: 96,
      wallpaperOpacity: 0,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  obsidian: {
    id: 'obsidian',
    name: 'Obsidian Neutral',
    description: 'Ultra-restrained stealth charcoal and monochrome ivory highlights for pure content focus.',
    mode: 'retune',
    tokens: {
      accent: '#f0f0f2',
      accentBright: '#ffffff',
      accentSecondary: '#9e9ea6',
      accentTertiary: '#6e6e76',
      onAccent: '#09090b',
      bg: '#000000',
      surface: '#09090b',
      surfacePrimary: '#09090b',
      surfaceSecondary: '#131316',
      surfaceElevated: '#1c1c20',
      text: '#f4f4f6',
      textPrimary: '#f4f4f6',
      textSecondary: '#9f9fa8',
      textMuted: '#6d6d76',
      border: 'rgba(255, 255, 255, 0.085)',
      borderStrong: 'rgba(255, 255, 255, 0.15)',
      volGradStart: '#7d7d86',
      volGradMid: '#c4c4cc',
      volGradEnd: '#f5f5f7',
      radius: 10,
      blur: 12,
      glassOpacity: 98,
      wallpaperOpacity: 0,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  ivory: {
    id: 'ivory',
    name: 'Ivory Archival (Light)',
    description: 'High-clarity warm parchment surfaces with deep charcoal ink and burnished champagne brass.',
    mode: 'retune',
    tokens: {
      accent: '#9a7428',
      accentBright: '#b88c34',
      accentSecondary: '#4b5059',
      accentTertiary: '#737882',
      onAccent: '#ffffff',
      bg: '#f5f4f0',
      surface: '#ffffff',
      surfacePrimary: '#ffffff',
      surfaceSecondary: '#eceae4',
      surfaceElevated: '#e2dfd7',
      text: '#141416',
      textPrimary: '#141416',
      textSecondary: '#4b4b52',
      textMuted: '#73737c',
      border: 'rgba(20, 20, 22, 0.12)',
      borderStrong: 'rgba(20, 20, 22, 0.22)',
      volGradStart: '#85858c',
      volGradMid: '#9a7428',
      volGradEnd: '#c89e42',
      radius: 10,
      blur: 10,
      glassOpacity: 98,
      wallpaperOpacity: 0,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  crimson: {
    id: 'crimson',
    name: 'Velvet Crimson',
    description: 'Deep obsidian black accented with warm ruby crimson and rose-gold highlights.',
    mode: 'retune',
    tokens: {
      accent: '#e04f5f',
      accentBright: '#ff8593',
      accentSecondary: '#c8c8ce',
      accentTertiary: '#8a5a62',
      onAccent: '#ffffff',
      bg: '#000000',
      surface: '#0c090a',
      surfacePrimary: '#0c090a',
      surfaceSecondary: '#181214',
      surfaceElevated: '#231a1d',
      text: '#f7f3f4',
      textPrimary: '#f7f3f4',
      textSecondary: '#b2a3a6',
      textMuted: '#7f7073',
      border: 'rgba(255, 220, 226, 0.10)',
      borderStrong: 'rgba(255, 220, 226, 0.18)',
      volGradStart: '#c8b4b8',
      volGradMid: '#e04f5f',
      volGradEnd: '#ff8593',
      radius: 12,
      blur: 16,
      glassOpacity: 96,
      wallpaperOpacity: 0,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  amethyst: {
    id: 'amethyst',
    name: 'Royal Amethyst',
    description: 'Pure-black OLED studio surfaces with soft imperial violet and silver accents.',
    mode: 'retune',
    tokens: {
      accent: '#a78bfa',
      accentBright: '#d4c4ff',
      accentSecondary: '#c8c8ce',
      accentTertiary: '#7b6b9e',
      onAccent: '#0b0a10',
      bg: '#000000',
      surface: '#0a090e',
      surfacePrimary: '#0a090e',
      surfaceSecondary: '#15131d',
      surfaceElevated: '#1f1c2b',
      text: '#f5f3fa',
      textPrimary: '#f5f3fa',
      textSecondary: '#aba6ba',
      textMuted: '#787387',
      border: 'rgba(220, 210, 255, 0.10)',
      borderStrong: 'rgba(220, 210, 255, 0.18)',
      volGradStart: '#c2bed0',
      volGradMid: '#a78bfa',
      volGradEnd: '#d4c4ff',
      radius: 12,
      blur: 16,
      glassOpacity: 96,
      wallpaperOpacity: 0,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  custom: {
    id: 'custom',
    name: 'Custom Palette',
    description: 'User-defined surfaces, typography hierarchy, accents, and liquid volume gradient.',
    mode: 'retune',
    tokens: {
      accent: '#d8b66a',
      accentBright: '#f3dda4',
      accentSecondary: '#c8c8ce',
      accentTertiary: '#8f9099',
      onAccent: '#0b0b0d',
      bg: '#000000',
      surface: '#0b0b0d',
      surfacePrimary: '#0b0b0d',
      surfaceSecondary: '#171719',
      surfaceElevated: '#202023',
      text: '#f5f5f5',
      textPrimary: '#f5f5f5',
      textSecondary: '#a8a8ad',
      textMuted: '#77777f',
      border: 'rgba(255, 255, 255, 0.09)',
      borderStrong: 'rgba(255, 255, 255, 0.16)',
      volGradStart: '#c8c8ce',
      volGradMid: '#d8b66a',
      volGradEnd: '#f3dda4',
      radius: 12,
      blur: 16,
      glassOpacity: 96,
      wallpaperOpacity: 0,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  native: {
    id: 'native',
    name: 'Native Provider',
    description: 'Leaves official application visual styling untouched.',
    mode: 'native',
    tokens: {}
  },
  'retune-signature': {
    id: 'retune-signature',
    name: 'Retune Signature (Champagne OLED)',
    description: 'Pure-black OLED surfaces with sharp neutral contrast and champagne accent.',
    mode: 'retune',
    tokens: {
      accent: '#d8b66a',
      accentBright: '#f3dda4',
      accentSecondary: '#c8c8ce',
      accentTertiary: '#8f9099',
      onAccent: '#0b0b0d',
      bg: '#000000',
      surface: '#0b0b0d',
      surfacePrimary: '#0b0b0d',
      surfaceSecondary: '#171719',
      surfaceElevated: '#202023',
      text: '#f5f5f5',
      textPrimary: '#f5f5f5',
      textSecondary: '#a8a8ad',
      textMuted: '#77777f',
      border: 'rgba(255, 255, 255, 0.09)',
      borderStrong: 'rgba(255, 255, 255, 0.16)',
      volGradStart: '#c8c8ce',
      volGradMid: '#d8b66a',
      volGradEnd: '#f3dda4',
      radius: 12,
      blur: 16,
      glassOpacity: 96,
      wallpaperOpacity: 0,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  'retune-studio': {
    id: 'retune-studio',
    name: 'Retune Studio',
    description: 'Studio Calibrator charcoal surfaces with Signal Vermilion accents.',
    mode: 'retune',
    tokens: {
      accent: '#e85d2a',
      accentSecondary: '#2ab3a3',
      accentTertiary: '#989ba3',
      bg: '#0e1013',
      surface: '#16191e',
      text: '#f3f0ea',
      textMuted: '#989ba3',
      border: 'rgba(243, 240, 234, 0.10)',
      radius: 10,
      blur: 14,
      glassOpacity: 90,
      wallpaperOpacity: 40,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  'retune-paper': {
    id: 'retune-paper',
    name: 'Retune Paper',
    description: 'High-clarity archival light theme with crisp hairline contrast.',
    mode: 'retune',
    tokens: {
      accent: '#e85d2a',
      accentSecondary: '#1d8a7e',
      accentTertiary: '#5c606a',
      bg: '#f5f3ee',
      surface: '#ffffff',
      text: '#15171a',
      textMuted: '#5c606a',
      border: 'rgba(21, 23, 26, 0.12)',
      radius: 10,
      blur: 10,
      glassOpacity: 96,
      wallpaperOpacity: 20,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  cyberneon: {
    id: 'cyberneon',
    name: 'CyberNeon',
    description: 'Preserved YTM CyberNeon obsidian glassmorphism with cyan/magenta accents.',
    mode: 'cyberneon',
    tokens: {
      accent: '#00f3ff',
      accentSecondary: '#ff007f',
      accentTertiary: '#8a2be2',
      bg: '#05060b',
      surface: '#0a0c18',
      text: '#f4f9ff',
      textMuted: '#94a3b8',
      border: 'rgba(0, 243, 255, 0.24)',
      radius: 18,
      blur: 28,
      glassOpacity: 78,
      wallpaperOpacity: 82,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  'midnight-aurora': {
    id: 'midnight-aurora',
    name: 'Midnight Aurora',
    description: 'Deep navy slate with cool sky and rose accents.',
    mode: 'retune',
    tokens: {
      accent: '#38bdf8',
      accentSecondary: '#f43f5e',
      accentTertiary: '#8b5cf6',
      bg: '#06080f',
      surface: '#0d101a',
      text: '#f1f5f9',
      textMuted: '#94a3b8',
      border: 'rgba(148, 163, 184, 0.16)',
      radius: 14,
      blur: 22,
      glassOpacity: 82,
      wallpaperOpacity: 65,
      density: 'comfortable',
      reducedMotion: false
    }
  },
  'monochrome-ink': {
    id: 'monochrome-ink',
    name: 'Monochrome Ink',
    description: 'Distraction-free grayscale typography and clean surfaces.',
    mode: 'retune',
    tokens: {
      accent: '#e2e8f0',
      accentSecondary: '#94a3b8',
      accentTertiary: '#64748b',
      bg: '#0b0c0e',
      surface: '#14161a',
      text: '#f8fafc',
      textMuted: '#9ca3af',
      border: 'rgba(255, 255, 255, 0.10)',
      radius: 8,
      blur: 12,
      glassOpacity: 92,
      wallpaperOpacity: 25,
      density: 'compact',
      reducedMotion: false
    }
  },
  'emerald-deck': {
    id: 'emerald-deck',
    name: 'Emerald Deck',
    description: 'Neutral charcoal with emerald playback highlights.',
    mode: 'retune',
    tokens: {
      accent: '#1db954',
      accentSecondary: '#1ed760',
      accentTertiary: '#10b981',
      bg: '#090b0a',
      surface: '#121614',
      text: '#f4f9f6',
      textMuted: '#9ca3af',
      border: 'rgba(29, 185, 84, 0.20)',
      radius: 12,
      blur: 18,
      glassOpacity: 88,
      wallpaperOpacity: 50,
      density: 'comfortable',
      reducedMotion: false
    }
  }
};

function sanitizeCssValue(val, fallback = '') {
  const s = String(val ?? '').trim();
  if (!s || /[;{}<>\r\n]|(?:javascript|expression|url|behavior|-moz-binding)\s*[:(]|@import|\/\*|\*\//i.test(s)) {
    return fallback;
  }
  return s.slice(0, 128);
}

function hexToRgba(hex, alpha01) {
  const clean = String(hex || '#16191e').replace('#', '');
  if (!/^[0-9a-fA-F]{3,6}$/.test(clean)) return `rgba(22, 25, 30, ${alpha01.toFixed(2)})`;
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${Math.max(0.15, Math.min(1, alpha01)).toFixed(2)})`;
}

function parseHexRgb(hex) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{3,8}$/.test(clean)) return null;
  const full = clean.length === 3 || clean.length === 4
    ? clean.slice(0, 3).split('').map((c) => c + c).join('')
    : clean.slice(0, 6);
  const num = parseInt(full, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function relativeLuminance(rgb) {
  if (!rgb) return 0;
  const norm = [rgb.r, rgb.g, rgb.b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * norm[0] + 0.7152 * norm[1] + 0.0722 * norm[2];
}

function computeContrastRatio(hexA, hexB) {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return 1;
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
}

function validatePalettePackage(pkg) {
  if (!pkg || typeof pkg !== 'object') {
    return { valid: false, reason: 'Invalid palette package object' };
  }
  if (pkg.schema !== 'retune.palette.v1') {
    return { valid: false, reason: 'Unsupported schema (expected retune.palette.v1)' };
  }
  const name = String(pkg.name || '').trim().slice(0, 64);
  if (!name) return { valid: false, reason: 'Palette name is required' };
  const rawJson = JSON.stringify(pkg);
  if (/(<script|javascript:|expression\(|@import|url\s*\()/i.test(rawJson)) {
    return { valid: false, reason: 'Palette contains disallowed executable content' };
  }
  const rawTokens = pkg.tokens && typeof pkg.tokens === 'object' ? pkg.tokens : {};
  const allowedKeys = [
    'accent', 'accentBright', 'accentSecondary', 'accentTertiary', 'onAccent',
    'bg', 'surface', 'surfacePrimary', 'surfaceSecondary', 'surfaceElevated',
    'text', 'textPrimary', 'textSecondary', 'textMuted', 'border', 'borderStrong',
    'volGradStart', 'volGradMid', 'volGradEnd',
    'radius', 'blur', 'glassOpacity', 'wallpaperOpacity', 'density', 'reducedMotion'
  ];
  const tokens = {};
  for (const key of allowedKeys) {
    if (rawTokens[key] === undefined) continue;
    if (typeof rawTokens[key] === 'boolean' || typeof rawTokens[key] === 'number') {
      tokens[key] = rawTokens[key];
    } else {
      const s = sanitizeCssValue(rawTokens[key], '');
      if (s) tokens[key] = s;
    }
  }
  return {
    valid: true,
    sanitized: {
      schema: 'retune.palette.v1',
      name,
      baseThemeId: typeof pkg.baseThemeId === 'string' && BUILTIN_THEMES[pkg.baseThemeId] ? pkg.baseThemeId : 'champagne',
      tokens
    }
  };
}

function resolveTheme(themeId = 'champagne', tokenOverrides = {}) {
  const base = BUILTIN_THEMES[themeId] || BUILTIN_THEMES.champagne;
  return {
    ...base,
    tokens: {
      ...base.tokens,
      ...(tokenOverrides && typeof tokenOverrides === 'object' ? tokenOverrides : {})
    }
  };
}

function compileThemeCss(themeConfig, customCss = '', safeMode = false) {
  if (safeMode || !themeConfig || themeConfig.mode === 'native') {
    return '';
  }
  const t = themeConfig.tokens || {};
  const accent = sanitizeCssValue(t.accent, '#d8b66a');
  const accentBright = sanitizeCssValue(t.accentBright, accent);
  const accent2 = sanitizeCssValue(t.accentSecondary, '#c8c8ce');
  const accent3 = sanitizeCssValue(t.accentTertiary, '#8f9099');
  const onAccent = sanitizeCssValue(t.onAccent, '#0b0b0d');
  const bg = sanitizeCssValue(t.bg, '#000000');
  const surfacePrimary = sanitizeCssValue(t.surfacePrimary || t.surface, '#0b0b0d');
  const surfaceSecondary = sanitizeCssValue(t.surfaceSecondary, '#171719');
  const surfaceElevated = sanitizeCssValue(t.surfaceElevated, '#202023');
  const surfaceHex = sanitizeCssValue(t.surface || t.surfacePrimary, '#0b0b0d');
  const surfaceRgba = surfaceHex.startsWith('#')
    ? hexToRgba(surfaceHex, (Number(t.glassOpacity ?? 96)) / 100)
    : surfaceHex;
  const text = sanitizeCssValue(t.textPrimary || t.text, '#f5f5f5');
  const textSecondary = sanitizeCssValue(t.textSecondary, '#a8a8ad');
  const textMuted = sanitizeCssValue(t.textMuted, '#77777f');
  const border = sanitizeCssValue(t.border, 'rgba(255, 255, 255, 0.09)');
  const borderStrong = sanitizeCssValue(t.borderStrong, 'rgba(255, 255, 255, 0.16)');
  const volGradStart = sanitizeCssValue(t.volGradStart, accent2);
  const volGradMid = sanitizeCssValue(t.volGradMid, accent);
  const volGradEnd = sanitizeCssValue(t.volGradEnd, accentBright);
  const radius = Math.max(0, Math.min(32, Number(t.radius ?? 12)));
  const blur = Math.max(0, Math.min(48, Number(t.blur ?? 16)));
  const wallOpacity = Math.max(0, Math.min(1, Number(t.wallpaperOpacity ?? 0) / 100));

  const lines = [
    ':root {',
    `  --rt-bg: ${bg};`,
    `  --rt-surface-primary: ${surfacePrimary};`,
    `  --rt-surface-secondary: ${surfaceSecondary};`,
    `  --rt-surface-elevated: ${surfaceElevated};`,
    `  --rt-text: ${text};`,
    `  --rt-text-primary: ${text};`,
    `  --rt-text-secondary: ${textSecondary};`,
    `  --rt-text-muted: ${textMuted};`,
    `  --rt-accent: ${accent};`,
    `  --rt-accent-bright: ${accentBright};`,
    `  --rt-pres-accent: ${accent};`,
    `  --rt-on-accent: ${onAccent};`,
    `  --rt-accent-contrast: ${onAccent};`,
    `  --rt-border: ${border};`,
    `  --rt-border-strong: ${borderStrong};`,
    `  --rt-vol-grad-start: ${volGradStart};`,
    `  --rt-vol-grad-mid: ${volGradMid};`,
    `  --rt-vol-grad-end: ${volGradEnd};`,
    '  --rt-status-success: #22c55e;',
    '  --rt-status-warning: #f59e0b;',
    '  --rt-status-error: #ef4444;',
    '  --rt-status-info: #93c5fd;',
    `  --retune-accent: ${accent};`,
    `  --retune-accent-secondary: ${accent2};`,
    `  --retune-bg: ${bg};`,
    `  --retune-surface: ${surfaceRgba};`,
    `  --retune-text: ${text};`,
    `  --retune-text-muted: ${textMuted};`,
    `  --retune-border: ${border};`,
    `  --retune-radius: ${radius}px;`,
    `  --retune-blur: ${blur}px;`,
    `  --neon-cyan: ${accent};`,
    `  --neon-magenta: ${accent2};`,
    `  --neon-violet: ${accent3};`,
    `  --ytm-theme-bg: ${bg};`,
    `  --ytm-theme-surface: ${surfaceRgba};`,
    `  --ytm-theme-blur: ${blur}px;`,
    `  --ytm-theme-radius: ${radius}px;`,
    `  --ytm-wallpaper-opacity: ${wallOpacity.toFixed(2)};`,
    '}'
  ];

  if (t.reducedMotion) {
    lines.push('*, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }');
  }

  // Never allow user custom CSS to hide trusted recovery controls
  const safeCustom = String(customCss || '')
    .replace(/\[data-retune-recovery[^\]]*\][^}]*\}/gi, '/* blocked recovery override */')
    .slice(0, 65536);

  if (safeCustom.trim()) {
    lines.push('/* User Custom CSS */');
    lines.push(safeCustom);
  }
  return lines.join('\n');
}

const COMPONENT_OVERRIDE_TARGETS = [
  'navigationRail',
  'searchField',
  'playbackDeck',
  'playbackButtons',
  'volumeControl',
  'timeline',
  'lyrics',
  'contextPanel',
  'cinematicStage',
  'menus',
  'header',
  'headerOverflow',
  'signInControl',
  'castControl',
  'searchSuggestions',
  'navigationItems',
  'activeIndicator',
  'genreChips',
  'shelfHeaders',
  'playAllButton',
  'carouselArrows',
  'trackRows',
  'albumCards',
  'videoCards',
  'artistCards',
  'playlistCards',
  'contentCanvas',
  'nowPlaying',
  'queue',
  'popovers',
  'miniPlayer'
];

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function appendPseudo(selectorList, suffix) {
  return String(selectorList || '')
    .split(',')
    .map((part) => `${part.trim()}${suffix}`)
    .filter(Boolean)
    .join(', ');
}

function applySurfaceBoxOverride(rules, selector, cfg, opts = {}) {
  if (!cfg || typeof cfg !== 'object') return;
  const decls = [];
  const bg = sanitizeCssValue(cfg.bg, '');
  const text = sanitizeCssValue(cfg.text, '');
  const accent = sanitizeCssValue(cfg.accent, '');
  const border = sanitizeCssValue(cfg.border, '');
  if (bg) decls.push(`background: ${bg} !important;`);
  if (text) decls.push(`color: ${text} !important;`);
  if (border) decls.push(`border-color: ${border} !important;`);
  if (cfg.radiusPx !== undefined) {
    decls.push(`border-radius: ${clampNum(cfg.radiusPx, opts.minRadius ?? 0, opts.maxRadius ?? 28, opts.defaultRadius ?? 12)}px !important;`);
  }
  if (cfg.opacity !== undefined) {
    decls.push(`opacity: ${clampNum(cfg.opacity, 0.25, 1, 1).toFixed(2)} !important;`);
  }
  if (cfg.heightPx !== undefined && opts.allowHeight) {
    const h = clampNum(cfg.heightPx, opts.minHeight ?? 28, opts.maxHeight ?? 120, opts.defaultHeight ?? 44);
    decls.push(`min-height: ${h}px !important;`);
    if (opts.heightVar) rules.push(`:root { ${opts.heightVar}: ${h}px; }`);
  }
  if (cfg.motionDurationMs !== undefined) {
    const dur = clampNum(cfg.motionDurationMs, 40, 420, 140);
    decls.push(`transition-duration: ${dur}ms !important;`);
  }
  if (decls.length > 0) rules.push(`${selector} { ${decls.join(' ')} }`);
  if (accent) {
    const accentSel = opts.accentSelector || selector;
    const accentProp = opts.accentProp || 'border-color';
    rules.push(`${accentSel} { ${accentProp}: ${accent} !important; }`);
  }
  if (cfg.hoverEnabled === false) {
    rules.push(`${appendPseudo(selector, ':hover')} { transform: none !important; box-shadow: none !important; }`);
  } else if (cfg.hoverIntensity !== undefined) {
    const lift = clampNum(cfg.hoverIntensity, 0, 1.5, 1) * 2;
    rules.push(`${appendPseudo(selector, ':hover')} { transform: translateY(-${lift.toFixed(1)}px) !important; }`);
  }
  if (cfg.pressScale !== undefined && opts.allowPressScale) {
    rules.push(`${appendPseudo(selector, ':active')} { transform: scale(${clampNum(cfg.pressScale, 0.9, 1, 0.97).toFixed(3)}) !important; }`);
  }
  if (cfg.artworkZoom !== undefined && opts.artworkSelector) {
    const zoom = clampNum(cfg.artworkZoom, 1.0, 1.12, 1.03);
    const imgSel = `${appendPseudo(opts.artworkSelector, ':hover yt-img-shadow img')}, ${appendPseudo(opts.artworkSelector, ':hover img')}`;
    rules.push(`${imgSel} { transform: scale(${zoom.toFixed(3)}) !important; }`);
  }
}

function compileComponentOverridesCss(componentOverrides = {}, safeMode = false) {
  if (safeMode || !componentOverrides || typeof componentOverrides !== 'object') {
    return '';
  }
  const rules = [];
  const c = componentOverrides;

  if (c.navigationRail && typeof c.navigationRail === 'object') {
    const r = c.navigationRail;
    const decls = [];
    const bg = sanitizeCssValue(r.bg, '');
    const accent = sanitizeCssValue(r.accent, '');
    const border = sanitizeCssValue(r.border, '');
    if (bg) decls.push(`background: ${bg} !important;`);
    if (border) decls.push(`border-color: ${border} !important;`);
    if (r.radiusPx !== undefined) decls.push(`border-radius: ${clampNum(r.radiusPx, 0, 24, 14)}px !important;`);
    if (r.opacity !== undefined) decls.push(`opacity: ${clampNum(r.opacity, 0.35, 1, 1).toFixed(2)} !important;`);
    if (decls.length > 0) rules.push(`#retune-canvas-rail { ${decls.join(' ')} }`);
    if (accent) {
      rules.push(`#retune-canvas-rail .rt-rail-item.is-active { color: ${accent} !important; border-color: ${accent} !important; }`);
    }
  }

  if (c.searchField && typeof c.searchField === 'object') {
    const s = c.searchField;
    const decls = [];
    const bg = sanitizeCssValue(s.bg, '');
    const text = sanitizeCssValue(s.text, '');
    const border = sanitizeCssValue(s.border, '');
    if (bg) decls.push(`background: ${bg} !important;`);
    if (text) decls.push(`color: ${text} !important;`);
    if (border) decls.push(`border-color: ${border} !important;`);
    if (s.radiusPx !== undefined) decls.push(`border-radius: ${clampNum(s.radiusPx, 0, 24, 12)}px !important;`);
    if (s.heightPx !== undefined) decls.push(`min-height: ${clampNum(s.heightPx, 34, 56, 42)}px !important;`);
    if (decls.length > 0) rules.push(`html[data-retune-layout="retune-canvas"] ytmusic-search-box #suggestion-box, html[data-retune-layout="retune-canvas"] ytmusic-search-box .search-container { ${decls.join(' ')} }`);
  }

  if (c.playbackDeck && typeof c.playbackDeck === 'object') {
    const d = c.playbackDeck;
    const decls = [];
    const bg = sanitizeCssValue(d.bg, '');
    const border = sanitizeCssValue(d.border, '');
    if (bg) decls.push(`background: ${bg} !important;`);
    if (border) decls.push(`border-color: ${border} !important;`);
    if (d.radiusPx !== undefined) decls.push(`border-radius: ${clampNum(d.radiusPx, 0, 24, 14)}px ${clampNum(d.radiusPx, 0, 24, 14)}px 0 0 !important;`);
    if (d.heightPx !== undefined) {
      const h = clampNum(d.heightPx, 58, 124, 92);
      decls.push(`height: ${h}px !important; min-height: ${h}px !important;`);
      rules.push(`:root { --rt-canvas-deck-h: ${h}px; }`);
    }
    if (d.opacity !== undefined) decls.push(`opacity: ${clampNum(d.opacity, 0.65, 1, 1).toFixed(2)} !important;`);
    if (decls.length > 0) rules.push(`#retune-sovereign-deck { ${decls.join(' ')} }`);
  }

  if (c.playbackButtons && typeof c.playbackButtons === 'object') {
    const b = c.playbackButtons;
    const playBg = sanitizeCssValue(b.accent || b.bg, '');
    const playFg = sanitizeCssValue(b.text, '');
    const playDecls = [];
    if (playBg) playDecls.push(`background: ${playBg} !important;`);
    if (playFg) playDecls.push(`color: ${playFg} !important;`);
    if (b.sizePx !== undefined) {
      const sz = clampNum(b.sizePx, 32, 56, 42);
      playDecls.push(`width: ${sz}px !important; height: ${sz}px !important;`);
    }
    if (playDecls.length > 0) rules.push(`#retune-sovereign-deck .rt-deck-play-btn { ${playDecls.join(' ')} }`);
    const iconColor = sanitizeCssValue(b.iconColor, '');
    if (iconColor) {
      rules.push(`#retune-sovereign-deck .rt-deck-icon-btn { color: ${iconColor} !important; }`);
    }
  }

  if (c.volumeControl && typeof c.volumeControl === 'object') {
    const v = c.volumeControl;
    const vars = [];
    const gs = sanitizeCssValue(v.gradientStart, '');
    const gm = sanitizeCssValue(v.gradientMid, '');
    const ge = sanitizeCssValue(v.gradientEnd, '');
    const pctCol = sanitizeCssValue(v.percentageColor, '');
    if (gs) vars.push(`--rt-vol-grad-start: ${gs};`);
    if (gm) vars.push(`--rt-vol-grad-mid: ${gm};`);
    if (ge) vars.push(`--rt-vol-grad-end: ${ge};`);
    if (pctCol) vars.push(`--rt-vol-pct-color: ${pctCol};`);
    if (v.iconSizePx !== undefined) vars.push(`--rt-vol-icon-size: ${clampNum(v.iconSizePx, 14, 28, 20)}px;`);
    if (v.percentageFontSizePx !== undefined) vars.push(`--rt-vol-pct-size: ${clampNum(v.percentageFontSizePx, 8, 14, 10)}px;`);
    if (vars.length > 0) rules.push(`:root { ${vars.join(' ')} }`);
    const popBg = sanitizeCssValue(v.bg, '');
    if (popBg || v.radiusPx !== undefined) {
      const popDecls = [];
      if (popBg) popDecls.push(`background: ${popBg} !important;`);
      if (v.radiusPx !== undefined) popDecls.push(`border-radius: ${clampNum(v.radiusPx, 6, 24, 14)}px !important;`);
      rules.push(`#retune-volume-popover { ${popDecls.join(' ')} }`);
    }
  }

  if (c.timeline && typeof c.timeline === 'object') {
    const t = c.timeline;
    const accent = sanitizeCssValue(t.accent, '');
    if (accent) {
      rules.push(`#retune-sovereign-deck #rt-deck-seek { accent-color: ${accent} !important; }`);
    }
    if (t.heightPx !== undefined) {
      rules.push(`#retune-sovereign-deck #rt-deck-seek { height: ${clampNum(t.heightPx, 2, 8, 4)}px !important; }`);
    }
  }

  if (c.lyrics && typeof c.lyrics === 'object') {
    const l = c.lyrics;
    const vars = [];
    const bg = sanitizeCssValue(l.bg, '');
    const active = sanitizeCssValue(l.activeColor, '');
    const inactive = sanitizeCssValue(l.inactiveColor, '');
    if (bg) vars.push(`--rt-lyrics-bg: ${bg};`);
    if (active) vars.push(`--rt-lyrics-active-color: ${active};`);
    if (inactive) vars.push(`--rt-lyrics-inactive-color: ${inactive};`);
    if (l.fontSizePx !== undefined) vars.push(`--rt-lyrics-font-size: ${clampNum(l.fontSizePx, 14, 48, 24)}px;`);
    if (l.scrimOpacity !== undefined) vars.push(`--rt-lyrics-scrim-opacity: ${clampNum(l.scrimOpacity, 0.4, 1, 0.86).toFixed(2)};`);
    if (vars.length > 0) rules.push(`:root { ${vars.join(' ')} }`);
  }

  if (c.contextPanel && typeof c.contextPanel === 'object') {
    const p = c.contextPanel;
    const decls = [];
    const bg = sanitizeCssValue(p.bg, '');
    const border = sanitizeCssValue(p.border, '');
    if (bg) decls.push(`background: ${bg} !important;`);
    if (border) decls.push(`border-color: ${border} !important;`);
    if (p.radiusPx !== undefined) decls.push(`border-radius: ${clampNum(p.radiusPx, 0, 24, 14)}px !important;`);
    if (decls.length > 0) rules.push(`#retune-sovereign-panel { ${decls.join(' ')} }`);
  }

  if (c.cinematicStage && typeof c.cinematicStage === 'object') {
    const st = c.cinematicStage;
    const decls = [];
    const bg = sanitizeCssValue(st.bg, '');
    const border = sanitizeCssValue(st.border, '');
    if (bg) decls.push(`background: ${bg} !important;`);
    if (border) decls.push(`border-color: ${border} !important;`);
    if (st.radiusPx !== undefined) decls.push(`border-radius: ${clampNum(st.radiusPx, 0, 24, 16)}px !important;`);
    if (decls.length > 0) rules.push(`#retune-cinematic-stage { ${decls.join(' ')} }`);
  }

  if (c.menus && typeof c.menus === 'object') {
    const m = c.menus;
    const decls = [];
    const bg = sanitizeCssValue(m.bg, '');
    const border = sanitizeCssValue(m.border, '');
    if (bg) decls.push(`background: ${bg} !important;`);
    if (border) decls.push(`border-color: ${border} !important;`);
    if (m.radiusPx !== undefined) decls.push(`border-radius: ${clampNum(m.radiusPx, 6, 22, 12)}px !important;`);
    if (decls.length > 0) rules.push(`.rt-deck-more-menu, #retune-volume-popover { ${decls.join(' ')} }`);
  }

  // SIG-011: Component Studio 2.0 SIGNATURE targets + bounded interaction controls
  applySurfaceBoxOverride(rules, 'html[data-retune-layout="retune-canvas"] ytmusic-nav-bar', c.header, {
    allowHeight: true,
    minHeight: 40,
    maxHeight: 76,
    defaultHeight: 56,
    heightVar: '--rt-canvas-header-h'
  });
  applySurfaceBoxOverride(rules, 'html[data-retune-canvas-active="true"] ytmusic-nav-bar yt-icon-button#menu-button', c.headerOverflow, {
    allowPressScale: true,
    accentProp: 'color'
  });
  applySurfaceBoxOverride(
    rules,
    'html[data-retune-canvas-active="true"] ytmusic-nav-bar a.sign-in-link, html[data-retune-canvas-active="true"] ytmusic-nav-bar ytmusic-settings-button',
    c.signInControl,
    { allowPressScale: true, accentProp: 'border-color' }
  );
  applySurfaceBoxOverride(rules, 'html[data-retune-canvas-active="true"] ytmusic-nav-bar ytmusic-cast-button', c.castControl, {
    allowPressScale: true,
    accentProp: 'color'
  });
  applySurfaceBoxOverride(
    rules,
    'html[data-retune-canvas-active="true"] ytmusic-search-box #suggestion-list, html[data-retune-canvas-active="true"] ytmusic-search-suggestions-section',
    c.searchSuggestions,
    { accentProp: 'border-color' }
  );
  applySurfaceBoxOverride(rules, '#retune-canvas-rail .rt-rail-item', c.navigationItems, {
    allowHeight: true,
    minHeight: 30,
    maxHeight: 64,
    defaultHeight: 42,
    allowPressScale: true,
    accentSelector: '#retune-canvas-rail .rt-rail-item.is-active',
    accentProp: 'color'
  });
  if (c.activeIndicator && typeof c.activeIndicator === 'object') {
    const ai = c.activeIndicator;
    const indAccent = sanitizeCssValue(ai.accent || ai.bg, '');
    const indDecls = [];
    if (indAccent) indDecls.push(`background: ${indAccent} !important;`);
    if (ai.radiusPx !== undefined) indDecls.push(`border-radius: ${clampNum(ai.radiusPx, 0, 20, 4)}px !important;`);
    if (ai.motionDurationMs !== undefined) {
      indDecls.push(`transition-duration: ${clampNum(ai.motionDurationMs, 40, 420, 160)}ms !important;`);
    }
    if (ai.indicatorStyle === 'none') indDecls.push('opacity: 0 !important;');
    if (indDecls.length > 0) rules.push(`#rt-rail-kinetic-indicator { ${indDecls.join(' ')} }`);
  }
  applySurfaceBoxOverride(rules, 'html[data-retune-canvas-active="true"] ytmusic-chip-cloud-chip-renderer a', c.genreChips, {
    allowPressScale: true,
    accentSelector: 'html[data-retune-canvas-active="true"] ytmusic-chip-cloud-chip-renderer[selected] a',
    accentProp: 'border-color'
  });
  applySurfaceBoxOverride(
    rules,
    'html[data-retune-canvas-active="true"] ytmusic-carousel-shelf-basic-header-renderer, html[data-retune-canvas-active="true"] ytmusic-shelf-renderer #header',
    c.shelfHeaders,
    { accentProp: 'color' }
  );
  applySurfaceBoxOverride(
    rules,
    'html[data-retune-canvas-active="true"] ytmusic-carousel-shelf-basic-header-renderer .more-button a, html[data-retune-canvas-active="true"] ytmusic-carousel-shelf-basic-header-renderer .more-button button',
    c.playAllButton,
    { allowPressScale: true, accentProp: 'border-color' }
  );
  applySurfaceBoxOverride(
    rules,
    'html[data-retune-canvas-active="true"] ytmusic-carousel-shelf-renderer .previous-items-button, html[data-retune-canvas-active="true"] ytmusic-carousel-shelf-renderer .next-items-button',
    c.carouselArrows,
    { allowPressScale: true, accentProp: 'border-color' }
  );
  applySurfaceBoxOverride(
    rules,
    'html[data-retune-canvas-active="true"] ytmusic-responsive-list-item-renderer, #retune-sovereign-panel .rt-panel-item, #retune-cinematic-stage .rt-panel-item',
    c.trackRows,
    { allowPressScale: true, accentProp: 'border-color' }
  );
  applySurfaceBoxOverride(
    rules,
    'html[data-retune-canvas-active="true"] ytmusic-two-row-item-renderer:not([aspect-ratio="MUSIC_TWO_ROW_ITEM_ASPECT_RATIO_RECTANGLE_16_9"])',
    c.albumCards,
    {
      allowPressScale: true,
      artworkSelector: 'html[data-retune-canvas-active="true"] ytmusic-two-row-item-renderer:not([aspect-ratio="MUSIC_TWO_ROW_ITEM_ASPECT_RATIO_RECTANGLE_16_9"])'
    }
  );
  applySurfaceBoxOverride(
    rules,
    'html[data-retune-canvas-active="true"] ytmusic-two-row-item-renderer[aspect-ratio="MUSIC_TWO_ROW_ITEM_ASPECT_RATIO_RECTANGLE_16_9"]',
    c.videoCards,
    {
      allowPressScale: true,
      artworkSelector: 'html[data-retune-canvas-active="true"] ytmusic-two-row-item-renderer[aspect-ratio="MUSIC_TWO_ROW_ITEM_ASPECT_RATIO_RECTANGLE_16_9"]'
    }
  );
  applySurfaceBoxOverride(rules, 'html[data-retune-canvas-active="true"] ytmusic-two-row-item-renderer[is-artist]', c.artistCards, {
    allowPressScale: true,
    artworkSelector: 'html[data-retune-canvas-active="true"] ytmusic-two-row-item-renderer[is-artist]'
  });
  applySurfaceBoxOverride(
    rules,
    'html[data-retune-canvas-active="true"] ytmusic-grid-renderer ytmusic-two-row-item-renderer',
    c.playlistCards,
    {
      allowPressScale: true,
      artworkSelector: 'html[data-retune-canvas-active="true"] ytmusic-grid-renderer ytmusic-two-row-item-renderer'
    }
  );
  if (c.contentCanvas && typeof c.contentCanvas === 'object') {
    applySurfaceBoxOverride(
      rules,
      'html[data-retune-canvas-active="true"] #browse-page:not([hidden]), html[data-retune-canvas-active="true"] ytmusic-search-page:not([hidden])',
      c.contentCanvas,
      { minRadius: 0, maxRadius: 28, defaultRadius: 14 }
    );
    if (c.contentCanvas.radiusPx !== undefined) {
      rules.push(`:root { --rt-canvas-radius: ${clampNum(c.contentCanvas.radiusPx, 0, 28, 14)}px; }`);
    }
  }
  applySurfaceBoxOverride(rules, '#retune-cinematic-stage', c.nowPlaying, { accentProp: 'border-color' });
  applySurfaceBoxOverride(rules, '#retune-cinematic-stage .rt-stage-queue-wrap, #retune-sovereign-panel .rt-panel-section', c.queue, {
    accentProp: 'border-color'
  });
  applySurfaceBoxOverride(
    rules,
    'html[data-retune-canvas-active="true"] tp-yt-paper-listbox, html[data-retune-canvas-active="true"] ytmusic-menu-popup-renderer, #retune-volume-popover',
    c.popovers,
    { accentProp: 'border-color' }
  );
  applySurfaceBoxOverride(rules, '#retune-floating-art-pill, .rt-mini-stage', c.miniPlayer, {
    accentProp: 'border-color'
  });

  // Always preserve primary Play control and recovery accessibility
  if (rules.length > 0) {
    rules.push('#retune-sovereign-deck .rt-deck-play-btn, #retune-deck-recovery-pill { display: inline-flex !important; visibility: visible !important; }');
  }
  return rules.join('\n');
}

function listThemes() {
  return Object.values(BUILTIN_THEMES).map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    mode: t.mode,
    tokens: { ...t.tokens }
  }));
}

module.exports = {
  BUILTIN_THEMES,
  COMPONENT_OVERRIDE_TARGETS,
  listThemes,
  resolveTheme,
  compileThemeCss,
  compileComponentOverridesCss,
  hexToRgba,
  computeContrastRatio,
  validatePalettePackage
};
