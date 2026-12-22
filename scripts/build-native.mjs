#!/usr/bin/env node
/**
 * Builds native Rust release workers with static CRT linking (Windows) and
 * compiler path remapping so local usernames / repo paths are never embedded
 * in released binaries.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const repoRoot = process.cwd();
const homeDir = os.homedir();
const cargoHome = process.env.CARGO_HOME || path.join(homeDir, '.cargo');

const remapPrefixes = [
  [repoRoot, '/retune'],
  [cargoHome, '/cargo'],
  [homeDir, '/home']
];
// Also add forward-slash variants on Windows so rustc matches either separator
const rustflagsParts = [];
if (process.platform === 'win32') {
  rustflagsParts.push('-C', 'target-feature=+crt-static');
}
for (const [raw, dst] of remapPrefixes) {
  if (!raw) continue;
  const resolved = path.resolve(raw);
  const flagPath = resolved.includes(' ') ? `"${resolved}"` : resolved;
  rustflagsParts.push(`--remap-path-prefix=${flagPath}=${dst}`);
  if (process.platform === 'win32') {
    const fwd = resolved.replace(/\\/g, '/');
    if (fwd !== resolved) {
      const fwdFlag = fwd.includes(' ') ? `"${fwd}"` : fwd;
      rustflagsParts.push(`--remap-path-prefix=${fwdFlag}=${dst}`);
    }
  }
}
const existing = String(process.env.RUSTFLAGS || '').trim();
const env = {
  ...process.env,
  RUSTFLAGS: [existing, ...rustflagsParts].filter(Boolean).join(' ')
};

const crates = [
  { name: 'retune-core', dir: path.join(repoRoot, 'native', 'retune-core'), bin: 'retune-core.exe' },
  { name: 'retune-neural', dir: path.join(repoRoot, 'native', 'retune-neural'), bin: 'retune-neural.exe' }
];

for (const c of crates) {
  console.log(`Building ${c.name}...`);
  execFileSync('cargo', ['build', '--release'], {
    cwd: c.dir,
    env,
    stdio: 'inherit'
  });
}

// Verify zero personal build paths or dynamic MSVC CRT imports are embedded
const devUser = path.basename(homeDir).toLowerCase();
const badNeedles = [];
if (process.platform === 'win32') {
  badNeedles.push(`c:\\users\\${devUser}`, `c:/users/${devUser}`, 'vcruntime140.dll', 'ucrtbase.dll');
} else {
  badNeedles.push(`/users/${devUser}`, `/home/${devUser}`);
}

const results = [];
for (const c of crates) {
  const binName = process.platform === 'win32' ? c.bin : c.name;
  const binPath = path.join(c.dir, 'target', 'release', binName);
  const buf = fs.readFileSync(binPath);
  const low = buf.toString('latin1').toLowerCase();
  const hits = {};
  for (const needle of badNeedles) {
    let idx = 0;
    let count = 0;
    while ((idx = low.indexOf(needle, idx)) !== -1) {
      count += 1;
      idx += needle.length;
    }
    if (count > 0) hits[needle] = count;
  }
  results.push({ name: c.name, path: binPath, sizeBytes: buf.length, hits });
}

console.log(JSON.stringify({ ok: results.every((r) => Object.keys(r.hits).length === 0), binaries: results }, null, 2));
if (results.some((r) => Object.keys(r.hits).length > 0)) {
  process.exitCode = 1;
}
