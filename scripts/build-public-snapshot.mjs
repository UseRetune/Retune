#!/usr/bin/env node
/**
 * Build & Independently Audit Clean Public Source Snapshot (scripts/build-public-snapshot.mjs)
 *
 * Uses the explicit deny-by-default allowlist in scripts/release-manifest.mjs to stage
 * dist-first-light/public-source-snapshot/ and emit dist-first-light/public-source-manifest.json.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { stageCleanDirectory, auditSnapshotDir, summarizeByTopLevel } from './release-manifest.mjs';

const repoRoot = process.cwd();
const distRoot = path.join(repoRoot, 'dist-first-light');
const outDir = path.join(distRoot, 'public-source-snapshot');
const manifestPath = path.join(distRoot, 'public-source-manifest.json');

fs.mkdirSync(distRoot, { recursive: true });
const staged = stageCleanDirectory(repoRoot, outDir);
const findings = auditSnapshotDir(outDir);

const manifest = {
  generatedAt: new Date().toISOString(),
  fileCount: staged.stagedFiles.length,
  byTopLevel: summarizeByTopLevel(staged.stagedFiles),
  topLevelIncluded: staged.topLevelIncluded,
  topLevelSkipped: staged.topLevelSkipped,
  excludedSubEntriesCount: staged.excluded.length,
  excludedSubEntries: staged.excluded,
  files: staged.stagedFiles.map((f) => f.rel)
};
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

let testStatus = 'skipped';
if (process.argv.includes('--run-tests')) {
  const verifyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-pub-verify-'));
  try {
    fs.cpSync(outDir, verifyDir, { recursive: true });
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const opts = { cwd: verifyDir, stdio: 'inherit', shell: process.platform === 'win32' };
    execFileSync(npmCmd, ['ci', '--no-audit', '--no-fund'], opts);
    execFileSync(npmCmd, ['run', 'build:native'], opts);
    execFileSync(npmCmd, ['test'], opts);
    testStatus = 'passed';
  } finally {
    fs.rmSync(verifyDir, { recursive: true, force: true });
  }
}

console.log(JSON.stringify({
  ok: findings.length === 0,
  outDir,
  manifestPath,
  copiedFiles: staged.stagedFiles.length,
  testStatus,
  findings
}, null, 2));
if (findings.length > 0) {
  process.exitCode = 1;
}
