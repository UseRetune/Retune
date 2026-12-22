#!/usr/bin/env node
/**
 * Isolated Allowlist Packager for Retune v0.0.1 (scripts/package-first-light.mjs)
 *
 * Stages strictly allowlisted source files (via scripts/release-manifest.mjs) into an
 * isolated temporary directory, copies compiled Rust release workers, installs prod-only
 * dependencies (`npm ci --omit=dev`), runs `@electron/packager`, stages notices/docs,
 * audits both the output filesystem and `resources/app.asar`, and writes
 * `dist-first-light/package-manifest.json`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  MAX_BUNDLED_ONNX_BYTES,
  stageCleanDirectory,
  auditAsarHeader,
  summarizeByTopLevel
} from './release-manifest.mjs';

const repoRoot = process.cwd();
const outArg = process.argv.find((a) => a.startsWith('--out='))?.slice('--out='.length) || 'dist-first-light';
const distRoot = path.isAbsolute(outArg) ? outArg : path.resolve(repoRoot, outArg);
const outAppDir = path.join(distRoot, 'Retune-win32-x64');
const manifestPath = path.join(distRoot, 'package-manifest.json');
const packagerBin = path.join(repoRoot, 'node_modules', '@electron', 'packager', 'bin', 'electron-packager.mjs');
const electronPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'node_modules', 'electron', 'package.json'), 'utf8'));

const nativeBins = [
  'native/retune-core/target/release/retune-core.exe',
  'native/retune-neural/target/release/retune-neural.exe'
];
for (const rel of nativeBins) {
  if (!fs.existsSync(path.join(repoRoot, rel))) {
    throw new Error(`Missing compiled native binary: ${rel}. Run \`npm run build:native\` first.`);
  }
}

const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-pkg-stage-'));
try {
  fs.mkdirSync(distRoot, { recursive: true });
  const staged = stageCleanDirectory(repoRoot, stageDir, {
    extraSkip: (rel) => /^(native\/[^/]+\/src\/|scripts\/|tests\/|\.github\/|android\/|docs\/screenshots\/)/.test(rel)
  });

  // Copy compiled native release binaries into isolated staging tree
  for (const rel of nativeBins) {
    const dst = path.join(stageDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, rel), dst);
  }

  // Install production-only dependencies into staging tree (zero devDependencies in app.asar)
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npmCmd, ['ci', '--omit=dev', '--no-audit', '--no-fund'], {
    cwd: stageDir,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });

  // Package from isolated staging dir (never directly from repo root)
  execFileSync(process.execPath, [
    packagerBin,
    stageDir,
    'Retune',
    '--platform=win32',
    '--arch=x64',
    `--electron-version=${electronPkg.version}`,
    `--icon=${path.join(stageDir, 'icons', 'retune.ico')}`,
    `--out=${distRoot}`,
    '--overwrite',
    '--no-prune',
    '--asar.unpack=*.{exe,onnx}'
  ], {
    cwd: repoRoot,
    stdio: 'inherit'
  });

  // Stage top-level license, third-party notices, install guide, and release notes
  for (const [srcRel, dstName] of [
    ['LICENSE', 'LICENSE'],
    ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md'],
    ['docs/INSTALL.md', 'INSTALL.md'],
    ['docs/RELEASE_NOTES_v0.0.1.md', 'RELEASE_NOTES_v0.0.1.md']
  ]) {
    fs.copyFileSync(path.join(repoRoot, srcRel), path.join(outAppDir, dstName));
  }

  // Filesystem audit (resources/ DLLs, oversized ONNX, private files, outfit_build)
  const fsViolations = [];
  const unpackedFiles = [];
  const walkFs = (cur, relBase = '') => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
      const fp = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        walkFs(fp, rel);
      } else if (ent.isFile()) {
        const st = fs.statSync(fp);
        if (/outfit_build/i.test(rel)) fsViolations.push(`outfit_build: ${rel}`);
        if (/(^|\/)website\//i.test(rel)) fsViolations.push(`website-in-package: ${rel}`);
        if (rel.startsWith('resources/') && ent.name.toLowerCase().endsWith('.dll')) {
          fsViolations.push(`dll-in-resources: ${rel}`);
        }
        if (/^(config\.json|RETUNE_.*\.md|DREAMCOD_CONNECT_REPORT\.md|PROPOSED_LICENSE_0BSD\.txt)$/i.test(ent.name)) {
          fsViolations.push(`private: ${rel}`);
        }
        if (ent.name.toLowerCase().endsWith('.onnx') && st.size > MAX_BUNDLED_ONNX_BYTES) {
          fsViolations.push(`oversized-onnx: ${rel} (${st.size}B)`);
        }
        if (rel.startsWith('resources/app.asar.unpacked/')) {
          unpackedFiles.push({ rel, sizeBytes: st.size });
        }
      }
    }
  };
  walkFs(outAppDir);

  const asarAudit = auditAsarHeader(path.join(outAppDir, 'resources', 'app.asar'));
  const pkgManifest = {
    generatedAt: new Date().toISOString(),
    electronVersion: electronPkg.version,
    stagedSourceCount: staged.stagedFiles.length,
    stagedByTopLevel: summarizeByTopLevel(staged.stagedFiles),
    topLevelSkipped: staged.topLevelSkipped,
    nativeBinaries: nativeBins,
    unpackedFiles,
    asar: {
      totalFiles: asarAudit.totalFiles,
      topLevelEntries: asarAudit.topLevelEntries,
      onnxFiles: asarAudit.onnxFiles,
      dllFiles: asarAudit.dllFiles,
      violationCount: asarAudit.violations.length,
      violations: asarAudit.violations
    },
    fsViolationCount: fsViolations.length,
    fsViolations
  };
  fs.writeFileSync(manifestPath, JSON.stringify(pkgManifest, null, 2));

  console.log(JSON.stringify({
    ok: fsViolations.length === 0 && asarAudit.violations.length === 0,
    outAppDir,
    manifestPath,
    asarTotalFiles: asarAudit.totalFiles,
    unpackedCount: unpackedFiles.length,
    fsViolationCount: fsViolations.length,
    asarViolationCount: asarAudit.violations.length
  }, null, 2));

  if (fsViolations.length > 0 || asarAudit.violations.length > 0) {
    console.error('PACKAGE AUDIT VIOLATIONS:', { fsViolations, asarViolations: asarAudit.violations });
    process.exitCode = 1;
  }
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
