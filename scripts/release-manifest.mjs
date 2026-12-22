#!/usr/bin/env node
/**
 * Explicit Allowlist Release Manifest & Auditor (scripts/release-manifest.mjs)
 *
 * Deny-by-default source selection shared by:
 *   - scripts/build-public-snapshot.mjs  (dist-first-light/public-source-snapshot/)
 *   - scripts/package-first-light.mjs    (isolated temp staging -> Retune.exe / app.asar)
 *
 * Any unrelated or accidentally created root file/directory (e.g. outfit_build/)
 * is strictly ignored and can never enter the snapshot or packaged distribution.
 */
import fs from 'node:fs';
import path from 'node:path';

export const MAX_BUNDLED_ONNX_BYTES = 2 * 1024 * 1024;

export const PUBLIC_ROOT_FILES = new Set([
  '.gitattributes',
  '.gitignore',
  'ARCHITECTURE.md',
  'CHANGELOG.md',
  'COMMUNITY.md',
  'CONTRIBUTING.md',
  'DESIGN.md',
  'FREEDOM.md',
  'LICENSE',
  'PRIVACY.md',
  'README.md',
  'SECURITY.md',
  'THIRD_PARTY_NOTICES.md',
  'config.example.json',
  'content.js',
  'main.js',
  'manifest.json',
  'package-lock.json',
  'package.json',
  'popup.html',
  'popup.js',
  'preload.js',
  'styles.css'
]);

export const PUBLIC_ROOT_DIRS = new Set([
  '.github',
  'android',
  'assets',
  'docs',
  'icons',
  'models',
  'native',
  'packages',
  'plugins',
  'scripts',
  'src',
  'tests',
  'themes'
]);

export const EXCLUDED_SUBDIRS = new Set([
  '.git',
  'node_modules',
  'artifacts',
  'graphify-out',
  'target',
  'runtime-gpu',
  'eval-cache',
  '__pycache__',
  '.gradle',
  'build'
]);

export const EXCLUDED_FILES_RE = [
  /^RETUNE_.*\.md$/i,
  /^DREAMCOD_CONNECT_REPORT\.md$/i,
  /^PROPOSED_LICENSE_0BSD\.txt$/i,
  /^config\.json$/i,
  /\.zip$/i,
  /^local\.properties$/i,
  /\.log$/i,
  /\.pyc$/i,
  /\.dll$/i
];

export const PUBLIC_SCRIPTS_ALLOWLIST = new Set([
  'scripts/build-installer.mjs',
  'scripts/build-native.mjs',
  'scripts/build-public-snapshot.mjs',
  'scripts/generate-brand-assets.mjs',
  'scripts/installer/retune-installer.nsi',
  'scripts/package-first-light.mjs',
  'scripts/release-manifest.mjs',
  'scripts/verify-first-light-driver.js',
  'scripts/verify-first-light-live.mjs'
]);

const PRIVATE_NAME_RE = /^(RETUNE_.*\.md|config\.json|DREAMCOD_CONNECT_REPORT\.md|PROPOSED_LICENSE_0BSD\.txt)$/i;

function shouldSkipSubEntry(relPosix, isDir, name, sizeBytes = 0) {
  if (isDir) {
    if (EXCLUDED_SUBDIRS.has(name)) return `excluded-dir:${name}`;
    if (relPosix === 'scripts/neural/eval-cache') return 'excluded-eval-cache';
    return null;
  }
  if (EXCLUDED_FILES_RE.some((re) => re.test(name))) return 'excluded-file-pattern';
  if (name.toLowerCase().endsWith('.map')) return 'excluded-sourcemap';
  if (relPosix.startsWith('scripts/') && !PUBLIC_SCRIPTS_ALLOWLIST.has(relPosix)) return 'script-not-in-allowlist';
  if (name.toLowerCase().endsWith('.onnx') && sizeBytes > MAX_BUNDLED_ONNX_BYTES) return 'oversized-onnx';
  return null;
}

export function collectPublicSourceFiles(repoRoot) {
  const files = [];
  const excluded = [];
  const topLevelIncluded = [];
  const topLevelSkipped = [];

  const rootEntries = fs.readdirSync(repoRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of rootEntries) {
    if (ent.isFile()) {
      if (!PUBLIC_ROOT_FILES.has(ent.name)) {
        topLevelSkipped.push({ name: ent.name, kind: 'file', reason: 'not-in-allowlist' });
        continue;
      }
      const st = fs.statSync(path.join(repoRoot, ent.name));
      topLevelIncluded.push(ent.name);
      files.push({ rel: ent.name, sizeBytes: st.size });
    } else if (ent.isDirectory()) {
      if (!PUBLIC_ROOT_DIRS.has(ent.name)) {
        topLevelSkipped.push({ name: ent.name, kind: 'dir', reason: 'not-in-allowlist' });
        continue;
      }
      topLevelIncluded.push(`${ent.name}/`);
      const walk = (absDir, relBase) => {
        for (const sub of fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
          const rel = `${relBase}/${sub.name}`;
          const abs = path.join(absDir, sub.name);
          if (sub.isDirectory()) {
            const reason = shouldSkipSubEntry(rel, true, sub.name);
            if (reason) {
              excluded.push({ rel: `${rel}/`, reason });
              continue;
            }
            walk(abs, rel);
          } else if (sub.isFile()) {
            const st = fs.statSync(abs);
            const reason = shouldSkipSubEntry(rel, false, sub.name, st.size);
            if (reason) {
              excluded.push({ rel, sizeBytes: st.size, reason });
              continue;
            }
            files.push({ rel, sizeBytes: st.size });
          }
        }
      };
      walk(path.join(repoRoot, ent.name), ent.name);
    }
  }

  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return { files, excluded, topLevelIncluded, topLevelSkipped };
}

export function stageCleanDirectory(repoRoot, destDir, { extraSkip = null } = {}) {
  const manifest = collectPublicSourceFiles(repoRoot);
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  const staged = [];
  for (const item of manifest.files) {
    if (typeof extraSkip === 'function' && extraSkip(item.rel, item.sizeBytes)) continue;
    const src = path.join(repoRoot, item.rel);
    const dst = path.join(destDir, item.rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    staged.push(item);
  }
  return { ...manifest, stagedFiles: staged };
}

export function auditSnapshotDir(dir) {
  const findings = [];
  const devUser = ['piz', 'za'].join('');
  const personalPathRe = new RegExp(`([A-Za-z]:\\\\Users\\\\${devUser}|[A-Za-z]:/Users/${devUser}|/Users/${devUser})`, 'i');
  const privateRepoRe = new RegExp(['pxd', 'cookedthis'].join(''), 'i');
  const secretParts = [`${['gh', 'p_'].join('')}[A-Za-z0-9]{20,}`, `${['gh', 'o_'].join('')}[A-Za-z0-9]{20,}`, `${['github', '_pat_'].join('')}[A-Za-z0-9_]{20,}`];
  const beginPriv = ['BEGIN', 'PRIVATE', 'KEY'].join(' ');
  const secretRe = new RegExp(`(${secretParts.join('|')}|AIza[0-9A-Za-z_-]{30,}|${beginPriv})`);
  const textExts = new Set(['.js', '.mjs', '.cjs', '.json', '.md', '.txt', '.yml', '.yaml', '.css', '.html', '.rs', '.toml', '.svg']);

  const walk = (cur, relBase = '') => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
      const fp = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        if (!PUBLIC_ROOT_DIRS.has(ent.name) && relBase === '') {
          findings.push(`Non-allowlisted root dir in snapshot: ${ent.name}/`);
        }
        walk(fp, rel);
      } else if (ent.isFile()) {
        if (relBase === '' && !PUBLIC_ROOT_FILES.has(ent.name)) {
          findings.push(`Non-allowlisted root file in snapshot: ${ent.name}`);
        }
        const st = fs.statSync(fp);
        if (ent.name.toLowerCase().endsWith('.dll')) findings.push(`DLL present: ${rel}`);
        if (ent.name.toLowerCase().endsWith('.zip')) findings.push(`Archive present: ${rel}`);
        if (ent.name.toLowerCase().endsWith('.map')) findings.push(`Source map present: ${rel}`);
        if (ent.name.toLowerCase().endsWith('.onnx') && st.size > MAX_BUNDLED_ONNX_BYTES) findings.push(`Oversized ONNX (${st.size}B): ${rel}`);
        if (PRIVATE_NAME_RE.test(ent.name)) findings.push(`Excluded private file leaked: ${rel}`);
        if (rel.startsWith('scripts/') && !PUBLIC_SCRIPTS_ALLOWLIST.has(rel)) findings.push(`Non-allowlisted script in snapshot: ${rel}`);
        if (textExts.has(path.extname(ent.name).toLowerCase()) && st.size < MAX_BUNDLED_ONNX_BYTES) {
          const txt = fs.readFileSync(fp, 'utf8');
          if (personalPathRe.test(txt)) findings.push(`Personal path leak in ${rel}`);
          if (privateRepoRe.test(txt)) findings.push(`Private repo ref in ${rel}`);
          if (secretRe.test(txt)) findings.push(`Secret pattern in ${rel}`);
        }
      }
    }
  };
  walk(dir);
  return findings;
}

export function auditAsarHeader(asarPath) {
  const buf = fs.readFileSync(asarPath);
  const headerLen = buf.readUInt32LE(12);
  const hdr = JSON.parse(buf.subarray(16, 16 + headerLen).toString('utf8'));
  const topLevelEntries = Object.keys(hdr.files || {}).sort();
  const violations = [];
  const onnxFiles = [];
  const dllFiles = [];
  const allowedAsarRoots = new Set([...PUBLIC_ROOT_FILES, ...PUBLIC_ROOT_DIRS, 'node_modules']);
  let totalFiles = 0;

  for (const top of topLevelEntries) {
    if (!allowedAsarRoots.has(top)) {
      violations.push(`non-allowlisted-asar-root: ${top}`);
    }
  }

  const walk = (node, p) => {
    if (node.files) {
      for (const [k, v] of Object.entries(node.files)) {
        walk(v, p ? `${p}/${k}` : k);
      }
    } else {
      totalFiles += 1;
      const sz = Number(node.size) || 0;
      const base = p.includes('/') ? p.slice(p.lastIndexOf('/') + 1) : p;
      if (/outfit_build/i.test(p)) violations.push(`outfit_build: ${p}`);
      if (/^website\//i.test(p)) violations.push(`website-in-asar: ${p}`);
      if (base.toLowerCase().endsWith('.zip')) violations.push(`archive-in-asar: ${p}`);
      if (base.toLowerCase().endsWith('.map')) violations.push(`sourcemap-in-asar: ${p}`);
      if (/^(scripts|tests|\.github|android|docs\/screenshots)\//i.test(p)) violations.push(`dev-tree-in-asar: ${p}`);
      if (base.toLowerCase().endsWith('.dll')) {
        dllFiles.push(p);
        violations.push(`dll: ${p}`);
      }
      if (base.toLowerCase().endsWith('.onnx')) {
        onnxFiles.push(`${p} (${sz}B)`);
        if (sz > MAX_BUNDLED_ONNX_BYTES) violations.push(`oversized-onnx: ${p} (${sz}B)`);
      }
      if (PRIVATE_NAME_RE.test(base)) violations.push(`private: ${p}`);
    }
  };
  walk(hdr, '');
  return { totalFiles, topLevelEntries, onnxFiles, dllFiles, violations };
}

export function summarizeByTopLevel(files) {
  const counts = {};
  for (const f of files) {
    const key = f.rel.includes('/') ? f.rel.split('/')[0] : '(root)';
    counts[key] = (counts[key] || 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0])));
}
