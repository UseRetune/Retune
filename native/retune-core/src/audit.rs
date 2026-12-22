use std::fs::{self, File};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use crate::sha256::{to_hex, Sha256};

const FORBIDDEN_PATTERNS: &[(&str, &str)] = &[
    ("SAPISID", "Google/YouTube auth cookie"),
    ("__Secure-3PAPISID", "Google secure auth cookie"),
    ("Set-Cookie", "HTTP cookie header"),
    ("lastfmPassword", "Last.fm plaintext password"),
    ("lastfmSessionKey", "Last.fm session secret"),
    ("access_token", "OAuth access token"),
    ("refresh_token", "OAuth refresh token"),
    ("-----BEGIN ", "Private cryptographic key material"),
];

pub fn json_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 4);
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out
}

pub fn hash_file(path: &Path) -> Result<(String, u64), String> {
    let mut file = File::open(path).map_err(|e| format!("open failed: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    let mut total: u64 = 0;
    loop {
        let n = file.read(&mut buf).map_err(|e| format!("read failed: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total += n as u64;
    }
    Ok((to_hex(&hasher.finalize()), total))
}

#[derive(Debug)]
pub struct PackageAuditResult {
    pub ok: bool,
    pub digest: String,
    pub total_bytes: u64,
    pub file_count: usize,
    pub findings: Vec<String>,
}

pub fn audit_directory(root: &Path, max_bytes: u64, max_files: usize) -> PackageAuditResult {
    let mut findings = Vec::new();
    let canonical_root = match fs::canonicalize(root) {
        Ok(p) => p,
        Err(e) => {
            return PackageAuditResult {
                ok: false,
                digest: String::new(),
                total_bytes: 0,
                file_count: 0,
                findings: vec![format!("Cannot resolve package root: {e}")],
            }
        }
    };

    if !canonical_root.is_dir() {
        return PackageAuditResult {
            ok: false,
            digest: String::new(),
            total_bytes: 0,
            file_count: 0,
            findings: vec!["Package path is not a directory".to_string()],
        };
    }

    let mut collected: Vec<(String, PathBuf)> = Vec::new();
    let mut stack = vec![canonical_root.clone()];

    while let Some(dir) = stack.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(e) => {
                findings.push(format!("Failed reading {}: {e}", dir.display()));
                continue;
            }
        };

        for entry_res in entries {
            let entry = match entry_res {
                Ok(e) => e,
                Err(e) => {
                    findings.push(format!("Directory entry error: {e}"));
                    continue;
                }
            };
            let entry_path = entry.path();
            let meta = match fs::symlink_metadata(&entry_path) {
                Ok(m) => m,
                Err(e) => {
                    findings.push(format!("Stat failed {}: {e}", entry_path.display()));
                    continue;
                }
            };

            if meta.file_type().is_symlink() {
                match fs::canonicalize(&entry_path) {
                    Ok(target) if target.starts_with(&canonical_root) => {}
                    _ => {
                        findings.push(format!(
                            "Blocked escaping or dangling symlink: {}",
                            entry_path.display()
                        ));
                        continue;
                    }
                }
            }

            let rel = match entry_path.strip_prefix(&canonical_root) {
                Ok(r) => r,
                Err(_) => {
                    findings.push(format!("Path escapes package root: {}", entry_path.display()));
                    continue;
                }
            };

            if rel.components().any(|c| matches!(c, Component::ParentDir)) {
                findings.push(format!("Blocked parent-dir traversal component: {}", rel.display()));
                continue;
            }

            if meta.is_dir() {
                if rel.file_name().and_then(|s| s.to_str()) == Some(".git") {
                    continue;
                }
                stack.push(entry_path);
            } else if meta.is_file() {
                let rel_posix = rel.to_string_lossy().replace('\\', "/");
                collected.push((rel_posix, entry_path));
                if collected.len() > max_files {
                    findings.push(format!("Exceeded maximum file count ({max_files})"));
                    break;
                }
            }
        }
    }

    collected.sort_by(|a, b| a.0.cmp(&b.0));

    let mut manifest_hasher = Sha256::new();
    let mut total_bytes: u64 = 0;

    for (rel_posix, full_path) in &collected {
        match hash_file(full_path) {
            Ok((file_hex, bytes)) => {
                total_bytes += bytes;
                if total_bytes > max_bytes {
                    findings.push(format!("Package exceeds size limit ({max_bytes} bytes)"));
                    break;
                }
                manifest_hasher.update(rel_posix.as_bytes());
                manifest_hasher.update(b":");
                manifest_hasher.update(file_hex.as_bytes());
                manifest_hasher.update(b"\n");

                if bytes <= 512 * 1024 {
                    if let Ok(content) = fs::read_to_string(full_path) {
                        for (needle, label) in FORBIDDEN_PATTERNS {
                            if content.contains(needle) {
                                findings.push(format!(
                                    "Forbidden secret pattern ({needle}: {label}) detected in {rel_posix}"
                                ));
                            }
                        }
                    }
                }
            }
            Err(e) => {
                findings.push(format!("Failed hashing {rel_posix}: {e}"));
            }
        }
    }

    let digest = to_hex(&manifest_hasher.finalize());
    PackageAuditResult {
        ok: findings.is_empty(),
        digest,
        total_bytes,
        file_count: collected.len(),
        findings,
    }
}

pub fn validate_profile_file(path: &Path) -> Result<(bool, String, Vec<String>), String> {
    let raw = fs::read_to_string(path).map_err(|e| format!("read failed: {e}"))?;
    let trimmed = raw.trim();
    if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
        return Ok((false, String::new(), vec!["Profile is not a JSON object".to_string()]));
    }
    let digest = Sha256::digest_hex(raw.as_bytes());
    let mut findings = Vec::new();
    if !raw.contains("\"retune.profile.v1\"") {
        findings.push("Missing schema marker \"retune.profile.v1\"".to_string());
    }
    for key in [
        "\"cookies\"",
        "\"cookie\"",
        "\"accessToken\"",
        "\"refreshToken\"",
        "\"sessionKey\"",
        "\"lastfmPassword\"",
        "\"lastfmSessionKey\"",
        "\"sapisid\"",
        "\"localStorage\"",
        "\"sessionStorage\"",
        "\"credentials\"",
    ] {
        if raw.contains(key) {
            findings.push(format!("Forbidden credential/session key {key} in portable profile"));
        }
    }
    Ok((findings.is_empty(), digest, findings))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("retune_core_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn audits_clean_and_dirty_packages() {
        let dir = make_temp_dir("clean");
        fs::write(dir.join("manifest.json"), r#"{"name":"demo","version":"1.0.0"}"#).unwrap();
        fs::write(dir.join("index.js"), "export function init() {}").unwrap();

        let res = audit_directory(&dir, 10 * 1024 * 1024, 500);
        assert!(res.ok, "expected clean audit, got {:?}", res.findings);
        assert_eq!(res.file_count, 2);
        assert_eq!(res.digest.len(), 64);

        fs::write(dir.join("leak.txt"), "SAPISID=secret123").unwrap();
        let dirty = audit_directory(&dir, 10 * 1024 * 1024, 500);
        assert!(!dirty.ok);
        assert!(dirty.findings.iter().any(|f| f.contains("SAPISID")));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validates_portable_profile_schema_and_secrets() {
        let dir = make_temp_dir("profile");
        let ok_file = dir.join("ok.retune");
        fs::write(&ok_file, r#"{"schema":"retune.profile.v1","id":"p1","portable":{}}"#).unwrap();
        let (ok, digest, findings) = validate_profile_file(&ok_file).unwrap();
        assert!(ok, "unexpected findings: {findings:?}");
        assert_eq!(digest.len(), 64);

        let bad_file = dir.join("bad.retune");
        fs::write(&bad_file, r#"{"schema":"retune.profile.v1","cookies":["a=b"]}"#).unwrap();
        let (ok_bad, _, bad_findings) = validate_profile_file(&bad_file).unwrap();
        assert!(!ok_bad);
        assert!(!bad_findings.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
