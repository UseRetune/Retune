#!/usr/bin/env node
/**
 * Builds the standalone self-contained Windows x64 NSIS installer from an
 * already audited `Retune-win32-x64` directory produced by `scripts/package-first-light.mjs`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const repoRoot = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const version = pkg.version || '0.0.1';

const sourceArg = process.argv.find((a) => a.startsWith('--source='))?.slice('--source='.length)
  || 'dist-first-light/launch/Retune-win32-x64';
const outArg = process.argv.find((a) => a.startsWith('--out='))?.slice('--out='.length)
  || `dist-first-light/Retune-Setup-v${version}-x64.exe`;

const sourceDir = path.isAbsolute(sourceArg) ? sourceArg : path.resolve(repoRoot, sourceArg);
const outFile = path.isAbsolute(outArg) ? outArg : path.resolve(repoRoot, outArg);
const nsiScript = path.join(repoRoot, 'scripts', 'installer', 'retune-installer.nsi');
const iconFile = path.join(repoRoot, 'icons', 'retune.ico');
const licenseFile = path.join(repoRoot, 'LICENSE');

for (const req of ['Retune.exe', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'INSTALL.md', 'RELEASE_NOTES_v0.0.1.md', 'resources/app.asar']) {
  const full = path.join(sourceDir, req);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required installer payload file: ${full}`);
  }
}

// Fail closed if disallowed files exist in sourceDir
const walkCheck = (dir, relBase = '') => {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
    const fp = path.join(dir, ent.name);
    if (ent.isDirectory()) walkCheck(fp, rel);
    else if (ent.isFile()) {
      if (/outfit_build/i.test(rel)) throw new Error(`Disallowed outfit_build file in installer payload: ${rel}`);
      if (/(^|\/)website\//i.test(rel)) throw new Error(`Disallowed website file in installer payload: ${rel}`);
      if (/^(config\.json|RETUNE_.*\.md|DREAMCOD_CONNECT_REPORT\.md)$/i.test(ent.name)) {
        throw new Error(`Disallowed private file in installer payload: ${rel}`);
      }
      if (rel.startsWith('resources/') && ent.name.toLowerCase().endsWith('.dll')) {
        throw new Error(`Disallowed DLL in resources/: ${rel}`);
      }
    }
  }
};
walkCheck(sourceDir);

function findMakensis() {
  const candidates = [
    process.env.MAKENSIS_PATH,
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
    'makensis'
  ].filter(Boolean);
  for (const cand of candidates) {
    if (cand === 'makensis') {
      try {
        execFileSync(cand, ['/VERSION'], { stdio: 'ignore' });
        return cand;
      } catch {}
    } else if (fs.existsSync(cand)) {
      return cand;
    }
  }
  throw new Error('NSIS makensis.exe not found. Install NSIS 3.x (e.g. winget install NSIS.NSIS) or set MAKENSIS_PATH.');
}

const makensis = findMakensis();
fs.mkdirSync(path.dirname(outFile), { recursive: true });
if (fs.existsSync(outFile)) fs.unlinkSync(outFile);

console.log(`Compiling NSIS installer with ${makensis}...`);
execFileSync(makensis, [
  '/V2',
  `/DAPP_VERSION=${version}`,
  `/DSOURCE_DIR=${sourceDir}`,
  `/DOUTPUT_FILE=${outFile}`,
  `/DICON_FILE=${iconFile}`,
  `/DLICENSE_FILE=${licenseFile}`,
  nsiScript
], { stdio: 'inherit' });

if (!fs.existsSync(outFile)) {
  throw new Error(`Installer build finished without producing ${outFile}`);
}
const st = fs.statSync(outFile);
console.log(JSON.stringify({
  ok: true,
  installer: outFile,
  sizeBytes: st.size,
  sourceDir
}, null, 2));
