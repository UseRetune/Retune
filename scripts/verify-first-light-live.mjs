#!/usr/bin/env node
'use strict';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const outArg = process.argv.find((a) => a.startsWith('--out='))?.slice('--out='.length) || 'dist-first-light/rc';
const target = process.argv.find((a) => a.startsWith('--target='))?.slice('--target='.length) || 'dev';
const EXE_DIR = path.join(path.isAbsolute(outArg) ? outArg : path.resolve(ROOT, outArg), 'Retune-win32-x64');
const EXE_PATH = path.join(EXE_DIR, 'Retune.exe');
const DEV_ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const DRIVER_PATH = path.join(ROOT, 'scripts', 'verify-first-light-driver.js');
const DOCS_SHOT_DIR = path.join(ROOT, 'docs', 'screenshots');
const ARTIFACT_DIR = path.join(ROOT, 'artifacts', 'first-light');
const mode = process.argv.includes('--mode=migrated') ? 'migrated' : 'clean';

function seedMigratedClone(targetDir) {
  const realAppData = path.join(process.env.APPDATA || '', 'retune');
  for (const f of ['retune-profiles.json', 'retune-workspaces.json', 'retune-apps.json', 'retune-resonance-models.json']) {
    const src = path.join(realAppData, f);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(targetDir, f);
    if (f === 'retune-profiles.json') {
      const data = JSON.parse(fs.readFileSync(src, 'utf8'));
      for (const p of Object.values(data.profiles || {})) {
        if (p?.portable?.resonanceConfig) {
          p.portable.resonanceConfig.enabled = false;
          p.portable.resonanceConfig.mixMode = 'original';
        }
      }
      fs.writeFileSync(dst, JSON.stringify(data, null, 2));
    } else {
      fs.copyFileSync(src, dst);
    }
  }
  for (const d of ['resonance-models', 'resonance-runtime']) {
    const src = path.join(realAppData, d);
    const dst = path.join(targetDir, d);
    if (fs.existsSync(src) && !fs.existsSync(dst)) {
      fs.symlinkSync(src, dst, 'junction');
    }
  }
}

async function runPackagedCheck() {
  if (!fs.existsSync(EXE_PATH)) throw new Error(`Missing ${EXE_PATH}`);
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const cloneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-pkg-probe-'));
  const sentinelFile = path.join(cloneDir, 'driver-executed.sentinel');
  const sentinelDriver = path.join(ROOT, 'scripts', '_tmp-sentinel-driver.cjs');
  fs.writeFileSync(sentinelDriver, `const fs=require('fs');module.exports=()=>{fs.writeFileSync(${JSON.stringify(sentinelFile)},'EXECUTED');};\n`);
  try {
    const env = {
      ...process.env,
      YTM_USER_DATA_DIR: cloneDir,
      YTM_DISABLE_SINGLE_INSTANCE: '1',
      YTM_SKIP_SHELL_OPEN: '1',
      YTM_HEADLESS_SILENT: '1',
      RETUNE_TEST_PROBE: '1',
      RETUNE_ALLOW_DEV_TEST_DRIVER: '1',
      RETUNE_TEST_DRIVER: 'scripts/_tmp-sentinel-driver.cjs'
    };
    console.log(`=== FIRST LIGHT Packaged Binary Smoke & Driver-Lockout Check -> ${EXE_PATH} ===`);
    const child = spawn(EXE_PATH, [], { cwd: EXE_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    await new Promise((r) => setTimeout(r, 9000));
    const aliveAfterBoot = child.exitCode === null;
    try { execFileSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' }); } catch {}
    await new Promise((r) => child.once('exit', r));
    const driverRan = fs.existsSync(sentinelFile);
    const hasUncaught = /Uncaught Exception|write EPIPE|ERR_FAILED.*index\.html/i.test(stderr);
    const report = {
      ok: aliveAfterBoot && !driverRan && !hasUncaught,
      target: 'packaged',
      exePath: EXE_PATH,
      aliveAfterBoot,
      driverBlockedInProduction: !driverRan,
      uncaughtExceptionDetected: hasUncaught,
      stderrTail: stderr.slice(-800)
    };
    const finalOut = path.join(ARTIFACT_DIR, 'live-verify-packaged.json');
    fs.writeFileSync(finalOut, JSON.stringify(report, null, 2));
    console.log(`FIRST LIGHT PACKAGED CHECK ok=${report.ok} -> ${finalOut}`);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 1;
    return;
  } finally {
    try { fs.unlinkSync(sentinelDriver); } catch {}
    try { fs.rmSync(cloneDir, { recursive: true, force: true }); } catch {}
  }
}

async function runDevDriver() {
  if (!fs.existsSync(DEV_ELECTRON)) throw new Error(`Missing dev electron binary: ${DEV_ELECTRON}`);
  fs.mkdirSync(DOCS_SHOT_DIR, { recursive: true });
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

  const cloneDir = fs.mkdtempSync(path.join(os.tmpdir(), `retune-fl-${mode}-`));
  if (mode === 'migrated') seedMigratedClone(cloneDir);

  const outPath = path.join(cloneDir, `first-light-${mode}.json`);
  const finalOut = path.join(ARTIFACT_DIR, `live-verify-dev-${mode}.json`);
  const wavPath = path.join(ROOT, 'scripts', 'neural', 'eval-cache', 'real-music', 'jamendolyrics', 'Color_Out_-_Falling_Star', 'song_48k.wav');

  console.log(`=== FIRST LIGHT Dev-Harness Verification (${mode}) -> ${DEV_ELECTRON} ===`);
  const env = {
    ...process.env,
    YTM_USER_DATA_DIR: cloneDir,
    YTM_DISABLE_SINGLE_INSTANCE: '1',
    YTM_SKIP_SHELL_OPEN: '1',
    YTM_HEADLESS_SILENT: '1',
    RETUNE_TEST_PROBE: '1',
    RETUNE_ALLOW_DEV_TEST_DRIVER: '1',
    RETUNE_TEST_DRIVER: 'scripts/verify-first-light-driver.js',
    RETUNE_FL_MODE: mode,
    RETUNE_FL_OUT: outPath,
    RETUNE_FL_SHOTS: DOCS_SHOT_DIR,
    RETUNE_FL_WAV: fs.existsSync(wavPath) ? wavPath : ''
  };

  const child = spawn(DEV_ELECTRON, ['.'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => process.stdout.write(d));
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
  const timer = setTimeout(() => {
    try { execFileSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' }); } catch {}
  }, 240000);

  const code = await new Promise((resolve) => child.on('exit', (c) => { clearTimeout(timer); resolve(c); }));
  const report = fs.existsSync(outPath)
    ? JSON.parse(fs.readFileSync(outPath, 'utf8'))
    : { ok: false, mode, exitCode: code, error: stderr.slice(-1000) || 'No report written' };

  for (const d of ['resonance-models', 'resonance-runtime']) {
    try { fs.unlinkSync(path.join(cloneDir, d)); } catch {}
  }
  try { fs.rmSync(cloneDir, { recursive: true, force: true }); } catch {}

  fs.writeFileSync(finalOut, JSON.stringify(report, null, 2));
  console.log(`FIRST LIGHT DEV VERIFY (${mode}) ok=${report.ok} -> ${finalOut}`);
  process.exit(report.ok ? 0 : 1);
}

if (target === 'packaged') {
  runPackagedCheck().catch((err) => { console.error(err); process.exit(1); });
} else {
  runDevDriver().catch((err) => { console.error(err); process.exit(1); });
}
