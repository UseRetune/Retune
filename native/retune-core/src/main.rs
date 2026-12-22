mod audit;
mod sha256;

use std::env;
use std::path::Path;
use std::process;
use std::time::Instant;

use audit::{audit_directory, hash_file, json_escape, validate_profile_file};
use sha256::Sha256;

fn print_findings_array(findings: &[String]) -> String {
    let items: Vec<String> = findings
        .iter()
        .map(|f| format!("\"{}\"", json_escape(f)))
        .collect();
    format!("[{}]", items.join(","))
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        eprintln!("Usage: retune-core <hash-file|audit-package|validate-profile|bench> [target]");
        process::exit(2);
    }

    match args[1].as_str() {
        "hash-file" => {
            let target = match args.get(2) {
                Some(p) => Path::new(p),
                None => {
                    println!("{{\"ok\":false,\"error\":\"Missing file path\"}}");
                    process::exit(1);
                }
            };
            match hash_file(target) {
                Ok((digest, bytes)) => {
                    println!("{{\"ok\":true,\"sha256\":\"{digest}\",\"bytes\":{bytes}}}");
                }
                Err(e) => {
                    println!("{{\"ok\":false,\"error\":\"{}\"}}", json_escape(&e));
                    process::exit(1);
                }
            }
        }
        "audit-package" => {
            let target = match args.get(2) {
                Some(p) => Path::new(p),
                None => {
                    println!("{{\"ok\":false,\"error\":\"Missing package directory\"}}");
                    process::exit(1);
                }
            };
            let max_bytes: u64 = args
                .get(3)
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(10 * 1024 * 1024);
            let res = audit_directory(target, max_bytes, 1000);
            println!(
                "{{\"ok\":{},\"digest\":\"{}\",\"totalBytes\":{},\"fileCount\":{},\"findings\":{}}}",
                res.ok,
                res.digest,
                res.total_bytes,
                res.file_count,
                print_findings_array(&res.findings)
            );
            if !res.ok {
                process::exit(1);
            }
        }
        "validate-profile" => {
            let target = match args.get(2) {
                Some(p) => Path::new(p),
                None => {
                    println!("{{\"ok\":false,\"error\":\"Missing profile path\"}}");
                    process::exit(1);
                }
            };
            match validate_profile_file(target) {
                Ok((ok, digest, findings)) => {
                    println!(
                        "{{\"ok\":{},\"digest\":\"{}\",\"findings\":{}}}",
                        ok,
                        digest,
                        print_findings_array(&findings)
                    );
                    if !ok {
                        process::exit(1);
                    }
                }
                Err(e) => {
                    println!("{{\"ok\":false,\"error\":\"{}\"}}", json_escape(&e));
                    process::exit(1);
                }
            }
        }
        "bench" => {
            let payload = vec![0x5au8; 1024 * 1024]; // 1 MiB
            let rounds = 32usize;
            let start = Instant::now();
            let mut last = String::new();
            for _ in 0..rounds {
                last = Sha256::digest_hex(&payload);
            }
            let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
            println!(
                "{{\"ok\":true,\"engine\":\"rust\",\"bytesPerRound\":{},\"rounds\":{},\"elapsedMs\":{:.3},\"sample\":\"{}\"}}",
                payload.len(),
                rounds,
                elapsed_ms,
                &last[..16]
            );
        }
        "bench-neural" => {
            let sr = 48000usize;
            let frames = 48000usize;
            let hop = 8usize;
            let two_pi = std::f32::consts::TAU;
            let a250 = (two_pi * 250.0 / sr as f32).clamp(0.005, 0.5);
            let a1k = (two_pi * 1000.0 / sr as f32).clamp(0.01, 0.7);
            let a3k = (two_pi * 3200.0 / sr as f32).clamp(0.02, 0.85);
            let a7k = (two_pi * 7200.0 / sr as f32).clamp(0.05, 0.95);
            let a12k = (two_pi * 12000.0 / sr as f32).clamp(0.08, 0.99);
            let a_env = 0.015f32;

            // Deterministic 10->24->4 f32 weights matching retune-spectral-bwe-v2 topology
            let mut fc1_w = [[0.0f32; 10]; 24];
            let mut fc1_b = [0.0f32; 24];
            let mut fc2_w = [[0.0f32; 24]; 4];
            let fc2_b = [-1.1f32, -0.9, -1.2, -1.0];
            for h in 0..24 {
                fc1_b[h] = ((h as f32) * 0.17).sin() * 0.1;
                for k in 0..10 {
                    fc1_w[h][k] = (((h * 13 + k * 7) as f32) * 0.23).cos() * 0.35;
                }
                for o in 0..4 {
                    fc2_w[o][h] = (((o * 19 + h * 5) as f32) * 0.31).sin() * 0.25;
                }
            }

            let mut in_l = Vec::with_capacity(frames);
            let mut in_r = Vec::with_capacity(frames);
            for i in 0..frames {
                let t = i as f32 / sr as f32;
                in_l.push(0.32 * (two_pi * 220.0 * t).sin() + 0.15 * (two_pi * 3800.0 * t).sin());
                in_r.push(0.32 * (two_pi * 220.0 * t + 0.2).sin() + 0.15 * (two_pi * 4100.0 * t).cos());
            }

            let mut lp250 = [0.0f32; 2];
            let mut lp1k = [0.0f32; 2];
            let mut lp3k = [0.0f32; 2];
            let mut lp7k = [0.0f32; 2];
            let mut lp12k = [0.0f32; 2];
            let mut sq = [[0.0f32; 6]; 2];
            let mut prev_x = [0.0f32; 2];
            let mut crest = [0.0f32; 2];
            let mut harm_lp = [0.0f32; 2];
            let mut gains = [[0.0f32; 4]; 2];
            let mut acc_checksum = 0.0f64;

            let start = Instant::now();
            for i in 0..frames {
                let run_mlp = (i % hop) == 0;
                for ch in 0..2 {
                    let x = if ch == 0 { in_l[i] } else { in_r[i] };
                    lp250[ch] += a250 * (x - lp250[ch]);
                    lp1k[ch] += a1k * (x - lp1k[ch]);
                    lp3k[ch] += a3k * (x - lp3k[ch]);
                    lp7k[ch] += a7k * (x - lp7k[ch]);
                    lp12k[ch] += a12k * (x - lp12k[ch]);
                    let bands = [
                        lp250[ch],
                        lp1k[ch] - lp250[ch],
                        lp3k[ch] - lp1k[ch],
                        lp7k[ch] - lp3k[ch],
                        lp12k[ch] - lp7k[ch],
                        x - lp12k[ch],
                    ];
                    for b in 0..6 {
                        sq[ch][b] += a_env * (bands[b] * bands[b] - sq[ch][b]);
                    }
                    let dx = (x - prev_x[ch]).abs();
                    prev_x[ch] = x;
                    crest[ch] += 0.08 * (dx - crest[ch]);
                    let exc = bands[3] + bands[4];
                    let raw_h = (2.8 * exc).tanh() - 0.72 * exc;
                    harm_lp[ch] += a7k * (raw_h - harm_lp[ch]);
                    let harm = raw_h - harm_lp[ch];

                    if run_mlp {
                        let p0 = (sq[ch][0] + 1e-7).sqrt();
                        let p1 = (sq[ch][1] + 1e-7).sqrt();
                        let p2 = (sq[ch][2] + 1e-7).sqrt();
                        let p3 = (sq[ch][3] + 1e-7).sqrt();
                        let p4 = (sq[ch][4] + 1e-7).sqrt();
                        let p5 = (sq[ch][5] + 1e-7).sqrt();
                        let tot = p0 + p1 + p2 + p3 + p4 + 1e-5;
                        let feats = [
                            (p0 * 10.0).ln_1p(),
                            (p1 * 10.0).ln_1p(),
                            (p2 * 10.0).ln_1p(),
                            (p3 * 10.0).ln_1p(),
                            (p4 * 10.0).ln_1p(),
                            (p5 * 10.0).ln_1p(),
                            p4 / tot,
                            p5 / tot,
                            (crest[ch] / (p2 + p3 + 1e-4)).clamp(0.0, 2.0),
                            (tot * 8.0).ln_1p(),
                        ];
                        let mut hid = [0.0f32; 24];
                        for h in 0..24 {
                            let mut z = fc1_b[h];
                            for k in 0..10 {
                                z += fc1_w[h][k] * feats[k];
                            }
                            hid[h] = z.tanh();
                        }
                        let mult = [0.45f32, 0.70, 0.45, 0.35];
                        for o in 0..4 {
                            let mut z = fc2_b[o];
                            for h in 0..24 {
                                z += fc2_w[o][h] * hid[h];
                            }
                            gains[ch][o] = (1.0 / (1.0 + (-z).exp())) * mult[o];
                        }
                    }

                    let res = gains[ch][0] * bands[3]
                        + gains[ch][1] * (bands[4] + bands[5])
                        + gains[ch][2] * harm
                        + gains[ch][3] * bands[5];
                    acc_checksum += (x + res.clamp(-0.35, 0.35)) as f64;
                }
            }
            let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
            let audio_ms = (frames as f64 / sr as f64) * 1000.0;
            let rtf = elapsed_ms / audio_ms;
            println!(
                "{{\"ok\":true,\"engine\":\"rust-f32\",\"frames\":{},\"sampleRate\":{},\"hop\":{},\"elapsedMs\":{:.3},\"rtf\":{:.5},\"checksum\":{:.6}}}",
                frames,
                sr,
                hop,
                elapsed_ms,
                rtf,
                acc_checksum
            );
        }
        other => {
            println!(
                "{{\"ok\":false,\"error\":\"Unknown command: {}\"}}",
                json_escape(other)
            );
            process::exit(2);
        }
    }
}
