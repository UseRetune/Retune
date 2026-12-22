'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const RUST_BIN_NAME = process.platform === 'win32' ? 'retune-core.exe' : 'retune-core';

const FORBIDDEN_SECRET_PATTERNS = [
  { needle: 'SAPISID', label: 'Google/YouTube auth cookie' },
  { needle: '__Secure-3PAPISID', label: 'Google secure auth cookie' },
  { needle: 'Set-Cookie', label: 'HTTP cookie header' },
  { needle: 'lastfmPassword', label: 'Last.fm plaintext password' },
  { needle: 'lastfmSessionKey', label: 'Last.fm session secret' },
  { needle: 'access_token', label: 'OAuth access token' },
  { needle: 'refresh_token', label: 'OAuth refresh token' },
  { needle: '-----BEGIN ', label: 'Private cryptographic key material' }
];

function findRustBinary() {
  const relCandidate = path.join(ROOT, 'native', 'retune-core', 'target', 'release', RUST_BIN_NAME);
  const unpackedRel = relCandidate.replace(/([\\/])app\.asar(?=[\\/]|$)/i, '$1app.asar.unpacked');
  const candidates = [
    unpackedRel,
    relCandidate,
    path.join(ROOT, 'native', 'retune-core', 'target', 'debug', RUST_BIN_NAME)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function execRustJson(args) {
  const bin = findRustBinary();
  if (!bin) return null;
  try {
    const out = execFileSync(bin, args, {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true
    });
    return { engine: 'rust', ...JSON.parse(out.trim()) };
  } catch (err) {
    if (err && typeof err.stdout === 'string' && err.stdout.trim().startsWith('{')) {
      try {
        return { engine: 'rust', ...JSON.parse(err.stdout.trim()) };
      } catch {
        // Fall back below
      }
    }
    return null;
  }
}

function jsHashFile(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    ok: true,
    engine: 'node-crypto',
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length
  };
}

function jsAuditDirectory(rootDir, maxBytes = 10 * 1024 * 1024, maxFiles = 1000) {
  const findings = [];
  let canonicalRoot;
  try {
    canonicalRoot = fs.realpathSync(rootDir);
  } catch (err) {
    return {
      ok: false,
      engine: 'node-crypto',
      digest: '',
      totalBytes: 0,
      fileCount: 0,
      findings: [`Cannot resolve package root: ${err.message}`]
    };
  }

  if (!fs.statSync(canonicalRoot).isDirectory()) {
    return {
      ok: false,
      engine: 'node-crypto',
      digest: '',
      totalBytes: 0,
      fileCount: 0,
      findings: ['Package path is not a directory']
    };
  }

  const collected = [];
  const stack = [canonicalRoot];

  while (stack.length > 0) {
    const dir = stack.pop();
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const lstat = fs.lstatSync(fullPath);

      if (lstat.isSymbolicLink()) {
        try {
          const target = fs.realpathSync(fullPath);
          const relTarget = path.relative(canonicalRoot, target);
          if (relTarget.startsWith('..') || path.isAbsolute(relTarget)) {
            findings.push(`Blocked escaping symlink: ${entry.name}`);
            continue;
          }
        } catch {
          findings.push(`Blocked dangling symlink: ${entry.name}`);
          continue;
        }
      }

      const rel = path.relative(canonicalRoot, fullPath);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        findings.push(`Path escapes package root: ${rel}`);
        continue;
      }

      if (lstat.isDirectory()) {
        if (entry.name === '.git') continue;
        stack.push(fullPath);
      } else if (lstat.isFile()) {
        const relPosix = rel.split(path.sep).join('/');
        collected.push({ relPosix, fullPath });
        if (collected.length > maxFiles) {
          findings.push(`Exceeded maximum file count (${maxFiles})`);
          break;
        }
      }
    }
  }

  collected.sort((a, b) => (a.relPosix < b.relPosix ? -1 : a.relPosix > b.relPosix ? 1 : 0));

  const manifestHasher = crypto.createHash('sha256');
  let totalBytes = 0;

  for (const item of collected) {
    const buf = fs.readFileSync(item.fullPath);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      findings.push(`Package exceeds size limit (${maxBytes} bytes)`);
      break;
    }
    const fileHex = crypto.createHash('sha256').update(buf).digest('hex');
    manifestHasher.update(`${item.relPosix}:${fileHex}\n`);

    if (buf.length <= 512 * 1024) {
      const text = buf.toString('utf8');
      for (const pat of FORBIDDEN_SECRET_PATTERNS) {
        if (text.includes(pat.needle)) {
          findings.push(`Forbidden secret pattern (${pat.needle}: ${pat.label}) detected in ${item.relPosix}`);
        }
      }
    }
  }

  return {
    ok: findings.length === 0,
    engine: 'node-crypto',
    digest: manifestHasher.digest('hex'),
    totalBytes,
    fileCount: collected.length,
    findings
  };
}

function hashFile(filePath) {
  const rust = execRustJson(['hash-file', filePath]);
  if (rust) return rust;
  return jsHashFile(filePath);
}

function auditPackageDirectory(dirPath, maxBytes = 10 * 1024 * 1024) {
  const rust = execRustJson(['audit-package', dirPath, String(maxBytes)]);
  if (rust) return rust;
  return jsAuditDirectory(dirPath, maxBytes);
}

function validateProfileFile(filePath) {
  const rust = execRustJson(['validate-profile', filePath]);
  if (rust) return rust;
  const raw = fs.readFileSync(filePath, 'utf8');
  const digest = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
  const findings = [];
  if (!raw.includes('"retune.profile.v1"')) {
    findings.push('Missing schema marker "retune.profile.v1"');
  }
  for (const key of [
    '"cookies"',
    '"cookie"',
    '"accessToken"',
    '"refreshToken"',
    '"sessionKey"',
    '"lastfmPassword"',
    '"lastfmSessionKey"',
    '"sapisid"',
    '"localStorage"',
    '"sessionStorage"',
    '"credentials"'
  ]) {
    if (raw.includes(key)) {
      findings.push(`Forbidden credential/session key ${key} in portable profile`);
    }
  }
  return { ok: findings.length === 0, engine: 'node-crypto', digest, findings };
}

function getNativeStatus() {
  const bin = findRustBinary();
  return {
    rustAvailable: Boolean(bin),
    binaryPath: bin,
    fallbackEngine: 'node-crypto'
  };
}

function benchmarkNativeVsJs(rounds = 32) {
  const payload = Buffer.alloc(1024 * 1024, 0x5a);
  const startJs = process.hrtime.bigint();
  let jsSample = '';
  for (let i = 0; i < rounds; i++) {
    jsSample = crypto.createHash('sha256').update(payload).digest('hex');
  }
  const jsElapsedMs = Number(process.hrtime.bigint() - startJs) / 1e6;

  const rustRes = execRustJson(['bench']);
  return {
    bytesPerRound: payload.length,
    rounds,
    nodeCryptoMs: Number(jsElapsedMs.toFixed(3)),
    nodeSample: jsSample.slice(0, 16),
    rust: rustRes || { ok: false, error: 'retune-core binary not built' }
  };
}

module.exports = {
  findRustBinary,
  hashFile,
  auditPackageDirectory,
  validateProfileFile,
  getNativeStatus,
  benchmarkNativeVsJs,
  jsAuditDirectory
};
