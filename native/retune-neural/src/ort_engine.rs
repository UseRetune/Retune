use ort::environment::Environment;
use ort::session::Session;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

static ORT_INIT_LOCK: OnceLock<Mutex<Option<(ActiveOrtBackend, Environment)>>> = OnceLock::new();
static SMOKE_TINY_ONNX: &[u8] = include_bytes!("smoke_tiny.onnx");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum OrtBackendKind {
    Cuda,
    Directml,
    Cpu,
}

impl OrtBackendKind {
    pub fn as_id(&self) -> &'static str {
        match self {
            OrtBackendKind::Cuda => "onnxruntime-cuda",
            OrtBackendKind::Directml => "onnxruntime-directml",
            OrtBackendKind::Cpu => "onnxruntime-cpu",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveOrtBackend {
    pub kind: OrtBackendKind,
    pub backend_id: String,
    pub dll_path: String,
    pub cuda_ep_present: bool,
    pub directml_present: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendProbeReport {
    pub ok: bool,
    pub backend: String,
    pub runnable: bool,
    pub active: bool,
    pub dll_path: Option<String>,
    pub device_name: Option<String>,
    pub vram_before_mb: Option<u64>,
    pub vram_after_mb: Option<u64>,
    pub smoke_ms: Option<f64>,
    pub reason: String,
}

fn push_unique_dir(out: &mut Vec<PathBuf>, candidate: PathBuf) {
    if !out.iter().any(|p| p == &candidate) {
        out.push(candidate);
    }
}

fn candidate_gpu_roots(sub: &str) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let env_key = if sub == "cuda" { "RETUNE_ORT_CUDA_DIR" } else { "RETUNE_ORT_DIRECTML_DIR" };
    if let Ok(v) = std::env::var(env_key) {
        if !v.trim().is_empty() {
            push_unique_dir(&mut out, PathBuf::from(v.trim()));
        }
    }
    if let Ok(v) = std::env::var("RETUNE_GPU_RUNTIME_DIR") {
        if !v.trim().is_empty() {
            push_unique_dir(&mut out, PathBuf::from(v.trim()).join(sub));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent();
        for _ in 0..6 {
            let Some(dir) = cur else { break };
            push_unique_dir(&mut out, dir.join("runtime-gpu").join(sub));
            push_unique_dir(
                &mut out,
                dir.join("native")
                    .join("retune-neural")
                    .join("runtime-gpu")
                    .join(sub),
            );
            push_unique_dir(
                &mut out,
                dir.join("resources")
                    .join("app.asar.unpacked")
                    .join("native")
                    .join("retune-neural")
                    .join("runtime-gpu")
                    .join(sub),
            );
            cur = dir.parent();
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        push_unique_dir(
            &mut out,
            cwd.join("native")
                .join("retune-neural")
                .join("runtime-gpu")
                .join(sub),
        );
        push_unique_dir(&mut out, cwd.join("runtime-gpu").join(sub));
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        push_unique_dir(
            &mut out,
            PathBuf::from(appdata)
                .join("retune")
                .join("resonance-runtime")
                .join(sub),
        );
    }
    out
}

fn discover_cuda_bin_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for (k, v) in std::env::vars() {
        if (k == "CUDA_PATH" || k.starts_with("CUDA_PATH_V")) && !v.trim().is_empty() {
            let base = PathBuf::from(v.trim());
            for sub in ["bin\\x64", "bin"] {
                let p = base.join(sub);
                if p.exists() {
                    push_unique_dir(&mut dirs, p);
                }
            }
        }
    }
    for env_root in ["ProgramFiles", "ProgramW6432"] {
        if let Ok(pf) = std::env::var(env_root) {
            let cuda_root = PathBuf::from(pf)
                .join("NVIDIA GPU Computing Toolkit")
                .join("CUDA");
            if let Ok(entries) = std::fs::read_dir(&cuda_root) {
                let mut versions: Vec<PathBuf> = entries
                    .filter_map(|e| e.ok().map(|x| x.path()))
                    .filter(|p| p.is_dir())
                    .collect();
                versions.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
                for ver_dir in versions {
                    for sub in ["bin\\x64", "bin"] {
                        let p = ver_dir.join(sub);
                        if p.exists() {
                            push_unique_dir(&mut dirs, p);
                        }
                    }
                }
            }
        }
    }
    dirs
}

pub fn find_backend_dll(kind: OrtBackendKind) -> Option<(PathBuf, PathBuf)> {
    let dirs = match kind {
        OrtBackendKind::Cuda => candidate_gpu_roots("cuda"),
        OrtBackendKind::Directml => candidate_gpu_roots("directml"),
        OrtBackendKind::Cpu => {
            let mut v = candidate_gpu_roots("cuda");
            v.extend(candidate_gpu_roots("directml"));
            v
        }
    };
    let sys_dml = std::env::var("SystemRoot")
        .map(|sr| PathBuf::from(sr).join("System32").join("DirectML.dll"))
        .unwrap_or_else(|_| PathBuf::from("C:\\Windows\\System32\\DirectML.dll"));
    for dir in dirs {
        let dll = dir.join("onnxruntime.dll");
        if !dll.exists() {
            continue;
        }
        match kind {
            OrtBackendKind::Cuda => {
                if dir.join("onnxruntime_providers_cuda.dll").exists() {
                    return Some((dir, dll));
                }
            }
            OrtBackendKind::Directml => {
                if dir.join("DirectML.dll").exists() || sys_dml.exists() {
                    return Some((dir, dll));
                }
            }
            OrtBackendKind::Cpu => return Some((dir, dll)),
        }
    }
    None
}

fn prepend_process_path(dir: &Path) {
    let mut extras = vec![dir.to_string_lossy().to_string()];
    for cuda_bin in discover_cuda_bin_dirs() {
        extras.push(cuda_bin.to_string_lossy().to_string());
    }
    let cur = std::env::var("PATH").unwrap_or_default();
    let merged = format!("{};{cur}", extras.join(";"));
    std::env::set_var("PATH", merged);
}

pub fn init_ort_backend(preferred: Option<OrtBackendKind>) -> Result<(ActiveOrtBackend, Environment), String> {
    let cell = ORT_INIT_LOCK.get_or_init(|| Mutex::new(None));
    let mut guard = cell.lock().map_err(|_| "ORT lock poisoned".to_string())?;
    if let Some(existing) = guard.as_ref() {
        if let Some(pref) = preferred {
            let matches = match pref {
                OrtBackendKind::Cuda => existing.0.cuda_ep_present,
                OrtBackendKind::Directml => existing.0.directml_present,
                OrtBackendKind::Cpu => true,
            };
            if !matches {
                return Err(format!(
                    "ORT environment already initialized with {} ({}); restart worker to switch to {}.",
                    existing.0.backend_id,
                    existing.0.dll_path,
                    pref.as_id()
                ));
            }
        }
        return Ok(existing.clone());
    }

    let order: Vec<OrtBackendKind> = match preferred {
        Some(k) => vec![k],
        None => {
            let env_pref = std::env::var("RETUNE_ORT_BACKEND").unwrap_or_default().to_lowercase();
            if env_pref == "directml" {
                vec![OrtBackendKind::Directml, OrtBackendKind::Cuda, OrtBackendKind::Cpu]
            } else if env_pref == "cpu" {
                vec![OrtBackendKind::Cpu]
            } else {
                vec![OrtBackendKind::Cuda, OrtBackendKind::Directml, OrtBackendKind::Cpu]
            }
        }
    };

    let sys_dml = std::env::var("SystemRoot")
        .map(|sr| PathBuf::from(sr).join("System32").join("DirectML.dll"))
        .unwrap_or_else(|_| PathBuf::from("C:\\Windows\\System32\\DirectML.dll"));

    for kind in order {
        if let Some((dir, dll)) = find_backend_dll(kind) {
            prepend_process_path(&dir);
            let builder = ort::init_from(dll.to_string_lossy().to_string())
                .map_err(|e| format!("ort::init_from({}) failed: {e}", dll.display()))?;
            let env = builder
                .with_name("retune-neural")
                .build()
                .map_err(|e| format!("ort Environment::build failed: {e}"))?;
            let active = ActiveOrtBackend {
                kind,
                backend_id: kind.as_id().to_string(),
                dll_path: dll.to_string_lossy().to_string(),
                cuda_ep_present: dir.join("onnxruntime_providers_cuda.dll").exists(),
                directml_present: dir.join("DirectML.dll").exists() || sys_dml.exists(),
            };
            *guard = Some((active.clone(), env.clone()));
            return Ok((active, env));
        }
    }

    Err("No ONNX Runtime shared library (CUDA/DirectML/CPU) found.".into())
}

fn configure_session_builder(
    env: &Environment,
    preferred: Option<OrtBackendKind>,
    backend: &ActiveOrtBackend,
    use_tf32: bool,
) -> Result<(SessionBuilderState, OrtBackendKind), String> {
    let effective_kind = match preferred {
        Some(k) => k,
        None => backend.kind,
    };
    let intra_threads = std::env::var("RETUNE_ORT_INTRA_THREADS")
        .ok()
        .and_then(|v| v.trim().parse::<usize>().ok())
        .map(|n| n.clamp(1, 16))
        .unwrap_or(4);
    let mut sb = Session::builder(env)
        .map_err(|e| format!("Session::builder failed: {e}"))?
        .with_optimization_level(ort::session::builder::GraphOptimizationLevel::All)
        .map_err(|e| format!("Session opt level failed: {e}"))?
        .with_inter_threads(1)
        .map_err(|e| format!("Session inter threads failed: {e}"))?
        .with_intra_threads(intra_threads)
        .map_err(|e| format!("Session intra threads failed: {e}"))?;

    match effective_kind {
        OrtBackendKind::Cuda => {
            let conv_algo = match std::env::var("RETUNE_CUDA_CONV_SEARCH").ok().as_deref() {
                Some("default") => ort::ep::cuda::ConvAlgorithmSearch::Default,
                Some("exhaustive") => ort::ep::cuda::ConvAlgorithmSearch::Exhaustive,
                _ => ort::ep::cuda::ConvAlgorithmSearch::Heuristic,
            };
            let mut cuda_builder = ort::ep::CUDA::default()
                .with_device_id(0)
                .with_arena_extend_strategy(ort::ep::ArenaExtendStrategy::SameAsRequested)
                .with_conv_algorithm_search(conv_algo)
                .with_conv_max_workspace(false)
                .with_tf32(use_tf32);
            if let Ok(raw_lim) = std::env::var("RETUNE_CUDA_MEM_LIMIT_MB") {
                if let Ok(mb) = raw_lim.trim().parse::<usize>() {
                    if mb > 0 {
                        cuda_builder = cuda_builder.with_memory_limit(mb.saturating_mul(1024 * 1024));
                    }
                }
            }
            let cuda = cuda_builder.build();
            sb = sb
                .with_memory_pattern(true)
                .map_err(|e| format!("Session memory pattern failed: {e}"))?
                .with_execution_providers([cuda])
                .map_err(|e| format!("CUDAExecutionProvider registration failed: {e}"))?;
        }
        OrtBackendKind::Directml => {
            let dml = ort::ep::DirectML::default().with_device_id(0).build();
            sb = sb
                .with_execution_providers([dml])
                .map_err(|e| format!("DirectMLExecutionProvider registration failed: {e}"))?;
        }
        OrtBackendKind::Cpu => {}
    }

    Ok((sb, effective_kind))
}

type SessionBuilderState = ort::session::builder::SessionBuilder;

pub fn create_session(model_path: &Path, preferred: Option<OrtBackendKind>) -> Result<(Session, ActiveOrtBackend), String> {
    create_session_with_options(model_path, preferred, false)
}

pub fn create_session_with_options(
    model_path: &Path,
    preferred: Option<OrtBackendKind>,
    use_tf32: bool,
) -> Result<(Session, ActiveOrtBackend), String> {
    let (backend, env) = init_ort_backend(preferred)?;
    let (mut sb, effective_kind) = configure_session_builder(&env, preferred, &backend, use_tf32)?;
    let sess = sb
        .commit_from_file(model_path)
        .map_err(|e| format!("ORT failed loading {}: {e}", model_path.display()))?;
    let active = ActiveOrtBackend {
        kind: effective_kind,
        backend_id: effective_kind.as_id().to_string(),
        dll_path: backend.dll_path,
        cuda_ep_present: backend.cuda_ep_present,
        directml_present: backend.directml_present,
    };
    Ok((sess, active))
}

pub fn create_session_from_memory(
    model_bytes: &[u8],
    preferred: Option<OrtBackendKind>,
    use_tf32: bool,
) -> Result<(Session, ActiveOrtBackend), String> {
    let (backend, env) = init_ort_backend(preferred)?;
    let (mut sb, effective_kind) = configure_session_builder(&env, preferred, &backend, use_tf32)?;
    let sess = sb
        .commit_from_memory(model_bytes)
        .map_err(|e| format!("ORT failed loading in-memory ONNX model: {e}"))?;
    let active = ActiveOrtBackend {
        kind: effective_kind,
        backend_id: effective_kind.as_id().to_string(),
        dll_path: backend.dll_path,
        cuda_ep_present: backend.cuda_ep_present,
        directml_present: backend.directml_present,
    };
    Ok((sess, active))
}

pub fn query_vram_used_mb() -> Option<u64> {
    let out = Command::new("nvidia-smi")
        .args(["--query-gpu=memory.used", "--format=csv,noheader,nounits"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let txt = String::from_utf8_lossy(&out.stdout);
    txt.lines().next()?.trim().parse::<u64>().ok()
}

pub fn active_gpu_name() -> Option<String> {
    crate::hardware::probe_nvidia_smi()
        .into_iter()
        .next()
        .map(|g| g.name)
}

pub fn probe_tensorrt_runtime() -> (bool, String) {
    let mut dirs = discover_cuda_bin_dirs();
    if let Some((cuda_dir, _)) = find_backend_dll(OrtBackendKind::Cuda) {
        dirs.insert(0, cuda_dir);
    }
    let candidates = ["nvinfer_10.dll", "nvinfer.dll", "nvinfer_builder_resource_10.dll"];
    for d in &dirs {
        for c in candidates {
            if d.join(c).exists() {
                return (true, format!("Found {} in {}", c, d.display()));
            }
        }
    }
    (false, "TensorRT runtime DLLs (nvinfer*.dll) not installed on system; using CUDA EP.".into())
}

pub fn probe_backend_execution(kind: OrtBackendKind, smoke_model: Option<&Path>) -> BackendProbeReport {
    let vram_before = query_vram_used_mb();
    let t0 = Instant::now();

    let sess_res = match smoke_model {
        Some(p) => create_session_with_options(p, Some(kind), false),
        None => create_session_from_memory(SMOKE_TINY_ONNX, Some(kind), false),
    };

    let (mut sess, backend) = match sess_res {
        Ok(x) => x,
        Err(e) => {
            return BackendProbeReport {
                ok: false,
                backend: kind.as_id().to_string(),
                runnable: false,
                active: false,
                dll_path: find_backend_dll(kind).map(|(_, p)| p.to_string_lossy().to_string()),
                device_name: None,
                vram_before_mb: vram_before,
                vram_after_mb: vram_before,
                smoke_ms: None,
                reason: e,
            };
        }
    };

    let inp_val = if smoke_model.is_some() {
        let x = ndarray::Array3::<f32>::from_elem((1, 257, 32), 0.1f32);
        ort::value::Tensor::from_array(x)
    } else {
        let x = ndarray::Array3::<f32>::from_elem((1, 4, 8), 0.25f32);
        ort::value::Tensor::from_array(x)
    };
    let inp_val = match inp_val {
        Ok(v) => v,
        Err(e) => {
            return BackendProbeReport {
                ok: false,
                backend: backend.backend_id,
                runnable: false,
                active: false,
                dll_path: Some(backend.dll_path),
                device_name: None,
                vram_before_mb: vram_before,
                vram_after_mb: vram_before,
                smoke_ms: None,
                reason: format!("Tensor alloc error: {e}"),
            };
        }
    };
    let run_res = sess.run(ort::inputs![inp_val]);
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let vram_after = query_vram_used_mb();
    let dev_name = if kind == OrtBackendKind::Cuda {
        active_gpu_name().map(|n| format!("{n} (CUDA)"))
    } else {
        None
    };

    match run_res {
        Ok(_) => BackendProbeReport {
            ok: true,
            backend: backend.backend_id,
            runnable: true,
            active: true,
            dll_path: Some(backend.dll_path),
            device_name: dev_name,
            vram_before_mb: vram_before,
            vram_after_mb: vram_after,
            smoke_ms: Some((elapsed_ms * 100.0).round() / 100.0),
            reason: "Verified real session creation + forward tensor execution.".into(),
        },
        Err(e) => BackendProbeReport {
            ok: false,
            backend: backend.backend_id,
            runnable: false,
            active: false,
            dll_path: Some(backend.dll_path),
            device_name: None,
            vram_before_mb: vram_before,
            vram_after_mb: vram_after,
            smoke_ms: None,
            reason: format!("Execution failed: {e}"),
        },
    }
}

pub fn bench_raw_onnx(
    model_path: &Path,
    shape: &[usize],
    kind: OrtBackendKind,
    use_tf32: bool,
) -> Result<serde_json::Value, String> {
    let vram_before = query_vram_used_mb();
    let t_init = Instant::now();
    let (mut sess, backend) = create_session_with_options(model_path, Some(kind), use_tf32)?;
    let init_ms = t_init.elapsed().as_secs_f64() * 1000.0;

    let input_specs: Vec<(String, Vec<usize>)> = sess
        .inputs()
        .iter()
        .enumerate()
        .map(|(idx, inp)| {
            let resolved: Vec<usize> = if idx == 0 && sess.inputs().len() == 1 && !shape.is_empty() {
                shape.to_vec()
            } else if let Some(dims) = inp.dtype().tensor_shape() {
                dims.iter()
                    .enumerate()
                    .map(|(di, &d)| {
                        if d > 0 {
                            d as usize
                        } else if idx == 0 && di < shape.len() {
                            shape[di]
                        } else {
                            1
                        }
                    })
                    .collect()
            } else {
                shape.to_vec()
            };
            (inp.name().to_string(), resolved)
        })
        .collect();

    let build_inputs = || -> Result<Vec<(String, ort::value::DynValue)>, String> {
        let mut pairs = Vec::with_capacity(input_specs.len());
        for (idx, (name, dims)) in input_specs.iter().enumerate() {
            let total: usize = dims.iter().product();
            let data: Vec<f32> = (0..total)
                .map(|i| (((i + idx * 17) % 97) as f32 - 48.0) * 0.002)
                .collect();
            let arr = ndarray::ArrayD::from_shape_vec(ndarray::IxDyn(dims), data)
                .map_err(|e| format!("Shape error for {name}: {e}"))?;
            let val = ort::value::Tensor::from_array(arr)
                .map_err(|e| e.to_string())?
                .into_dyn();
            pairs.push((name.clone(), val));
        }
        Ok(pairs)
    };

    // Warmup
    let w_inps = build_inputs()?;
    let _ = sess.run(w_inps).map_err(|e| format!("Warmup run failed: {e}"))?;

    // Steady-state timed run
    let r_inps = build_inputs()?;
    let t_run = Instant::now();
    let outs = sess.run(r_inps).map_err(|e| format!("Timed run failed: {e}"))?;
    let infer_ms = t_run.elapsed().as_secs_f64() * 1000.0;
    let vram_after = query_vram_used_mb();

    let (out_shape, raw) = outs[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    let mut sum = 0.0f64;
    let mut sq = 0.0f64;
    for &v in raw.iter() {
        sum += v as f64;
        sq += (v as f64) * (v as f64);
    }
    let rms = (sq / raw.len().max(1) as f64).sqrt();
    let mean_abs_sample: f64 = raw.iter().take(256).map(|x| x.abs() as f64).sum::<f64>() / raw.len().min(256).max(1) as f64;

    Ok(serde_json::json!({
        "ok": true,
        "backend": backend.backend_id,
        "tf32": use_tf32,
        "initMs": (init_ms * 100.0).round() / 100.0,
        "inferMs": (infer_ms * 100.0).round() / 100.0,
        "vramBeforeMb": vram_before,
        "vramAfterMb": vram_after,
        "outShape": out_shape.to_vec(),
        "outRms": rms,
        "outMean": sum / raw.len().max(1) as f64,
        "headMeanAbs": mean_abs_sample
    }))
}
