use crate::ort_engine::{find_backend_dll, query_vram_used_mb, OrtBackendKind};
use serde::{Deserialize, Serialize};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuAdapterInfo {
    pub name: String,
    pub vendor: String,
    pub vram_total_mb: Option<u64>,
    pub vram_free_mb: Option<u64>,
    pub vram_used_mb: Option<u64>,
    pub driver_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendCapability {
    pub id: String,
    pub name: String,
    pub runnable: bool,
    pub active: bool,
    pub device_name: Option<String>,
    pub smoke_ms: Option<f64>,
    pub vram_delta_mb: Option<i64>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareCapabilities {
    pub ok: bool,
    pub os: String,
    pub arch: String,
    pub cpu_threads: usize,
    pub simd: Vec<String>,
    pub gpus: Vec<GpuAdapterInfo>,
    pub ort_dll_detected: bool,
    pub cuda_ep_dll_detected: bool,
    pub directml_supported_os: bool,
    pub default_backend: String,
    pub backends: Vec<BackendCapability>,
}

pub fn probe_nvidia_smi() -> Vec<GpuAdapterInfo> {
    let mut gpus = Vec::new();
    let out = Command::new("nvidia-smi")
        .args([
            "--query-gpu=name,driver_version,memory.total,memory.free,memory.used",
            "--format=csv,noheader,nounits",
        ])
        .output();
    if let Ok(output) = out {
        if output.status.success() {
            let txt = String::from_utf8_lossy(&output.stdout);
            for line in txt.lines() {
                let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
                if parts.len() >= 5 && !parts[0].is_empty() {
                    gpus.push(GpuAdapterInfo {
                        name: parts[0].to_string(),
                        vendor: "NVIDIA".to_string(),
                        driver_version: Some(parts[1].to_string()),
                        vram_total_mb: parts[2].parse::<u64>().ok(),
                        vram_free_mb: parts[3].parse::<u64>().ok(),
                        vram_used_mb: parts[4].parse::<u64>().ok(),
                    });
                }
            }
        }
    }
    gpus
}

fn run_isolated_probe(backend_arg: &str) -> Option<serde_json::Value> {
    let exe = std::env::current_exe().ok()?;
    let out = Command::new(exe)
        .args(["probe-backend", "--backend", backend_arg])
        .output()
        .ok()?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let line = stdout.lines().find(|l| l.trim().starts_with('{'))?;
    serde_json::from_str::<serde_json::Value>(line).ok()
}

pub fn detect_hardware_with_probe(run_probes: bool) -> HardwareCapabilities {
    let cpu_threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);

    let mut simd = Vec::new();
    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        if std::arch::is_x86_feature_detected!("sse2") {
            simd.push("SSE2".to_string());
        }
        if std::arch::is_x86_feature_detected!("avx") {
            simd.push("AVX".to_string());
        }
        if std::arch::is_x86_feature_detected!("avx2") {
            simd.push("AVX2".to_string());
        }
        if std::arch::is_x86_feature_detected!("fma") {
            simd.push("FMA".to_string());
        }
    }

    let gpus = probe_nvidia_smi();
    let cuda_dll = find_backend_dll(OrtBackendKind::Cuda);
    let dml_dll = find_backend_dll(OrtBackendKind::Directml);
    let ort_dll_detected = cuda_dll.is_some() || dml_dll.is_some() || find_backend_dll(OrtBackendKind::Cpu).is_some();
    let cuda_ep_dll_detected = cuda_dll.is_some();
    let directml_supported_os = cfg!(target_os = "windows");

    let mut cuda_cap = BackendCapability {
        id: "onnxruntime-cuda".to_string(),
        name: "ONNX Runtime CUDA 13 (NVIDIA RTX GPU)".to_string(),
        runnable: false,
        active: false,
        device_name: gpus.first().map(|g| g.name.clone()),
        smoke_ms: None,
        vram_delta_mb: None,
        reason: if !cuda_ep_dll_detected {
            "CUDA ONNX Runtime EP DLLs not installed in runtime-gpu/cuda.".to_string()
        } else {
            "CUDA EP DLLs detected (probe skipped).".to_string()
        },
    };

    let mut dml_cap = BackendCapability {
        id: "onnxruntime-directml".to_string(),
        name: "ONNX Runtime DirectML (Windows DirectX 12 GPU)".to_string(),
        runnable: false,
        active: false,
        device_name: None,
        smoke_ms: None,
        vram_delta_mb: None,
        reason: if dml_dll.is_none() {
            "DirectML ONNX Runtime DLLs not installed in runtime-gpu/directml.".to_string()
        } else {
            "DirectML DLLs detected (probe skipped).".to_string()
        },
    };

    if run_probes {
        if cuda_dll.is_some() {
            if let Some(p) = run_isolated_probe("cuda") {
                let ok = p.get("runnable").and_then(|v| v.as_bool()).unwrap_or(false);
                cuda_cap.runnable = ok;
                cuda_cap.smoke_ms = p.get("smokeMs").and_then(|v| v.as_f64());
                cuda_cap.device_name = p
                    .get("deviceName")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .or(cuda_cap.device_name);
                if let (Some(vb), Some(va)) = (
                    p.get("vramBeforeMb").and_then(|v| v.as_i64()),
                    p.get("vramAfterMb").and_then(|v| v.as_i64()),
                ) {
                    cuda_cap.vram_delta_mb = Some(va - vb);
                }
                cuda_cap.reason = p
                    .get("reason")
                    .and_then(|v| v.as_str())
                    .unwrap_or("CUDA probe complete.")
                    .to_string();
            }
        }
        if dml_dll.is_some() {
            if let Some(p) = run_isolated_probe("directml") {
                let ok = p.get("runnable").and_then(|v| v.as_bool()).unwrap_or(false);
                dml_cap.runnable = ok;
                dml_cap.smoke_ms = p.get("smokeMs").and_then(|v| v.as_f64());
                dml_cap.reason = p
                    .get("reason")
                    .and_then(|v| v.as_str())
                    .unwrap_or("DirectML probe complete.")
                    .to_string();
            }
        }
    }

    let ort_cpu_cap = BackendCapability {
        id: "onnxruntime-cpu".to_string(),
        name: "ONNX Runtime CPU".to_string(),
        runnable: ort_dll_detected,
        active: !cuda_cap.runnable && !dml_cap.runnable && ort_dll_detected,
        device_name: None,
        smoke_ms: None,
        vram_delta_mb: None,
        reason: if ort_dll_detected {
            "ONNX Runtime shared library available for SOTA CPU fallback.".to_string()
        } else {
            "ONNX Runtime shared library not bundled.".to_string()
        },
    };

    let mut default_backend = "tract-cpu".to_string();
    if cuda_cap.runnable {
        cuda_cap.active = true;
        default_backend = "onnxruntime-cuda".to_string();
    } else if dml_cap.runnable {
        dml_cap.active = true;
        default_backend = "onnxruntime-directml".to_string();
    }

    let tract_cap = BackendCapability {
        id: "tract-cpu".to_string(),
        name: "Pure-Rust tract-onnx (CPU SIMD Float32)".to_string(),
        runnable: true,
        active: default_backend == "tract-cpu",
        device_name: None,
        smoke_ms: None,
        vram_delta_mb: None,
        reason: format!(
            "Zero-dependency low-latency CPU backend on {} threads ({}).",
            cpu_threads,
            simd.join("+")
        ),
    };

    let _ = query_vram_used_mb();
    let backends = vec![cuda_cap, dml_cap, ort_cpu_cap, tract_cap];

    HardwareCapabilities {
        ok: true,
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        cpu_threads,
        simd,
        gpus,
        ort_dll_detected,
        cuda_ep_dll_detected,
        directml_supported_os,
        default_backend,
        backends,
    }
}

pub fn detect_hardware() -> HardwareCapabilities {
    // Skip recursive self-probe ONLY when running inside `cargo test` harness (`retune_neural-<hash>.exe`)
    let is_cargo_test = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_name().map(|f| f.to_string_lossy().starts_with("retune_neural-")))
        .unwrap_or(false);
    detect_hardware_with_probe(!is_cargo_test)
}
