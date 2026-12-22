mod aligner;
mod hardware;
mod ort_engine;
mod sota_stems;
mod spatial;
mod stems;
mod validator;
mod vocal;
mod whisper;
mod worker;

use std::env;
use std::path::Path;
use std::process;

fn print_err(msg: &str) -> ! {
    println!(
        "{}",
        serde_json::json!({ "ok": false, "error": msg })
    );
    process::exit(1);
}

fn find_arg_value<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
    args.windows(2)
        .find(|w| w[0] == flag)
        .map(|w| w[1].as_str())
}

fn write_wav_stereo_16(path: &Path, sr: u32, left: &[f32], right: &[f32]) -> Result<(), String> {
    use std::io::Write;
    let n = left.len().min(right.len());
    let data_bytes = (n * 4) as u32;
    let mut f = std::fs::File::create(path).map_err(|e| format!("WAV create error: {e}"))?;
    f.write_all(b"RIFF").map_err(|e| e.to_string())?;
    f.write_all(&(36 + data_bytes).to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(b"WAVEfmt ").map_err(|e| e.to_string())?;
    f.write_all(&16u32.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&1u16.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&2u16.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&sr.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&(sr * 4).to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&4u16.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&16u16.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(b"data").map_err(|e| e.to_string())?;
    f.write_all(&data_bytes.to_le_bytes()).map_err(|e| e.to_string())?;
    let mut buf = Vec::with_capacity(n * 4);
    for i in 0..n {
        let l16 = (left[i].clamp(-1.0, 1.0) * 32767.0).round() as i16;
        let r16 = (right[i].clamp(-1.0, 1.0) * 32767.0).round() as i16;
        buf.extend_from_slice(&l16.to_le_bytes());
        buf.extend_from_slice(&r16.to_le_bytes());
    }
    f.write_all(&buf).map_err(|e| e.to_string())
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        eprintln!("Usage: retune-neural <detect-hardware|probe-backend|inspect-model|bench-stems|separate-file|align-lyrics|bench-identity|bench-tse|enroll-voice|analyze-audio|worker> [args]");
        process::exit(2);
    }

    match args[1].as_str() {
        "detect-hardware" => {
            let caps = hardware::detect_hardware();
            println!("{}", serde_json::to_string(&caps).unwrap());
        }
        "probe-backend" => {
            let b_str = find_arg_value(&args, "--backend").unwrap_or("cuda");
            if b_str.eq_ignore_ascii_case("tensorrt") {
                let (avail, reason) = ort_engine::probe_tensorrt_runtime();
                println!("{}", serde_json::json!({ "ok": avail, "backend": "onnxruntime-tensorrt", "runnable": avail, "active": false, "reason": reason }));
                return;
            }
            let kind = worker::parse_ort_backend_arg(Some(b_str)).unwrap_or(ort_engine::OrtBackendKind::Cuda);
            let model_p = find_arg_value(&args, "--model").map(Path::new);
            let rep = ort_engine::probe_backend_execution(kind, model_p);
            println!("{}", serde_json::to_string(&rep).unwrap());
        }
        "bench-onnx" => {
            let model = find_arg_value(&args, "--model").unwrap_or_else(|| print_err("Missing --model"));
            let shape_str = find_arg_value(&args, "--shape").unwrap_or("1,2,352800");
            let shape: Vec<usize> = shape_str
                .split(',')
                .filter_map(|s| s.trim().parse::<usize>().ok())
                .collect();
            let b_str = find_arg_value(&args, "--backend").unwrap_or("cuda");
            let kind = worker::parse_ort_backend_arg(Some(b_str)).unwrap_or(ort_engine::OrtBackendKind::Cuda);
            let tf32 = args.iter().any(|a| a == "--tf32");
            match ort_engine::bench_raw_onnx(Path::new(model), &shape, kind, tf32) {
                Ok(v) => println!("{}", serde_json::to_string(&v).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "inspect-model" => {
            let path = args.get(2).unwrap_or_else(|| print_err("Missing model path"));
            let exp_sha = find_arg_value(&args, "--sha256");
            let report = validator::inspect_onnx_model(Path::new(path), exp_sha);
            let ok = report.ok;
            println!("{}", serde_json::to_string(&report).unwrap());
            if !ok {
                process::exit(1);
            }
        }
        "bench-stems" => {
            let model = find_arg_value(&args, "--model")
                .or_else(|| args.get(2).map(|s| s.as_str()))
                .unwrap_or_else(|| print_err("Missing --model path"));
            let fixture = find_arg_value(&args, "--fixture")
                .or_else(|| args.get(3).map(|s| s.as_str()))
                .unwrap_or_else(|| print_err("Missing --fixture directory"));
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            match sota_stems::evaluate_stems_universal(Path::new(model), Path::new(fixture), backend) {
                Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "separate-file" => {
            let model = find_arg_value(&args, "--model").unwrap_or_else(|| print_err("Missing --model path"));
            let wav = find_arg_value(&args, "--wav").unwrap_or_else(|| print_err("Missing --wav path"));
            let out_dir = find_arg_value(&args, "--out-dir").unwrap_or_else(|| print_err("Missing --out-dir"));
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            let mp = Path::new(model);
            let od = Path::new(out_dir);
            if let Err(e) = std::fs::create_dir_all(od) {
                print_err(&format!("Cannot create out-dir: {e}"));
            }
            let (sr, mix_l, mix_r) = stems::read_wav_stereo(Path::new(wav)).unwrap_or_else(|e| print_err(&e));
            let params = stems::MixerParams::default();
            let (stems_l, stems_r, bid, stats) = if sota_stems::detect_sota_arch(mp).is_some() {
                let mut proc = sota_stems::SotaStemProcessor::from_model_path(mp, backend).unwrap_or_else(|e| print_err(&e));
                let bid = proc.backend_id.clone();
                let (_ol, _or, sl, sr_v, st) = proc.separate_and_mix(&mix_l, &mix_r, &params, sr).unwrap_or_else(|e| print_err(&e));
                (sl, sr_v, bid, st)
            } else {
                let proc = stems::StemProcessor::from_model_path(mp).unwrap_or_else(|e| print_err(&e));
                let (_ol, _or, sl, sr_v, st) = proc.separate_and_mix(&mix_l, &mix_r, &params, sr).unwrap_or_else(|e| print_err(&e));
                (sl, sr_v, "tract-cpu".to_string(), st)
            };
            let names = ["vocals", "drums", "bass", "other"];
            let mut paths = serde_json::Map::new();
            for (idx, name) in names.iter().enumerate() {
                let out_wav = od.join(format!("{name}.wav"));
                if let Err(e) = write_wav_stereo_16(&out_wav, sr, &stems_l[idx], &stems_r[idx]) {
                    print_err(&e);
                }
                paths.insert((*name).to_string(), serde_json::Value::String(out_wav.to_string_lossy().to_string()));
            }
            println!(
                "{}",
                serde_json::json!({
                    "ok": true,
                    "backend": bid,
                    "sampleRate": sr,
                    "inferenceMs": (stats.inference_ms * 100.0).round() / 100.0,
                    "rtf": (stats.rtf * 10000.0).round() / 10000.0,
                    "stems": paths,
                })
            );
        }
        "align-lyrics" => {
            let model = find_arg_value(&args, "--model").unwrap_or_else(|| print_err("Missing --model"));
            let wav = find_arg_value(&args, "--wav").unwrap_or_else(|| print_err("Missing --wav"));
            let lyrics = find_arg_value(&args, "--lyrics").unwrap_or_else(|| print_err("Missing --lyrics"));
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            match aligner::align_wav_file_with_lyrics(Path::new(model), Path::new(wav), Path::new(lyrics), backend) {
                Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "bench-identity" => {
            let embed = find_arg_value(&args, "--embed-model").unwrap_or_else(|| print_err("Missing --embed-model"));
            let fixture = find_arg_value(&args, "--fixture").unwrap_or_else(|| print_err("Missing --fixture"));
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            match vocal::evaluate_identity_suite(Path::new(embed), Path::new(fixture), backend) {
                Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "bench-tse" => {
            let embed = find_arg_value(&args, "--embed-model")
                .unwrap_or_else(|| print_err("Missing --embed-model"));
            let tse = find_arg_value(&args, "--tse-model")
                .unwrap_or_else(|| print_err("Missing --tse-model"));
            let fixture = find_arg_value(&args, "--fixture")
                .unwrap_or_else(|| print_err("Missing --fixture"));
            match vocal::benchmark_tse_suite(Path::new(embed), Path::new(tse), Path::new(fixture)) {
                Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "bench-tse-real" => {
            let embed = find_arg_value(&args, "--embed-model")
                .unwrap_or_else(|| print_err("Missing --embed-model"));
            let fixture = find_arg_value(&args, "--fixture")
                .unwrap_or_else(|| print_err("Missing --fixture"));
            let vocal_m = find_arg_value(&args, "--vocal-model").map(Path::new);
            let karaoke_m = find_arg_value(&args, "--karaoke-model").map(Path::new);
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            match vocal::benchmark_tse_real_suite(Path::new(embed), Path::new(fixture), vocal_m, karaoke_m, backend) {
                Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "enroll-voice" => {
            let model = find_arg_value(&args, "--model")
                .unwrap_or_else(|| print_err("Missing --model"));
            let wav = find_arg_value(&args, "--wav")
                .unwrap_or_else(|| print_err("Missing --wav"));
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            match vocal::UniversalEmbedder::from_model_path(Path::new(model), backend)
                .and_then(|mut e| e.enroll_wav(Path::new(wav)))
            {
                Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "analyze-audio" => {
            let model = find_arg_value(&args, "--model")
                .unwrap_or_else(|| print_err("Missing --model"));
            let wav = find_arg_value(&args, "--wav")
                .unwrap_or_else(|| print_err("Missing --wav"));
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            let profiles: Vec<vocal::VoiceProfileRef> = if let Some(pj) = find_arg_value(&args, "--profiles") {
                let raw = std::fs::read_to_string(pj).unwrap_or_else(|e| print_err(&e.to_string()));
                serde_json::from_str(&raw).unwrap_or_default()
            } else {
                vec![]
            };
            match vocal::UniversalEmbedder::from_model_path(Path::new(model), backend)
                .and_then(|mut e| e.analyze_wav(Path::new(wav), &profiles))
            {
                Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "eval-ensemble" => {
            let models_arg = find_arg_value(&args, "--models").unwrap_or_else(|| print_err("Missing --models"));
            let v_models: Vec<std::path::PathBuf> = models_arg
                .split(',')
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(std::path::PathBuf::from)
                .collect();
            let four_m = find_arg_value(&args, "--four-stem").map(Path::new);
            let tracks_dir = find_arg_value(&args, "--tracks-dir");
            let fixture = find_arg_value(&args, "--fixture");
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            let strategy = match find_arg_value(&args, "--strategy").unwrap_or("weighted") {
                "single" => sota_stems::EnsembleStrategy::Single,
                "spectral" | "spectral-conservative" => sota_stems::EnsembleStrategy::SpectralConservative,
                "cascade" | "cascade-residual" => sota_stems::EnsembleStrategy::CascadeResidual,
                "studio4" | "studio-four-stem" => sota_stems::EnsembleStrategy::StudioFourStem,
                _ => sota_stems::EnsembleStrategy::WeightedWaveform,
            };
            let overlap: usize = find_arg_value(&args, "--overlap").and_then(|s| s.parse().ok()).unwrap_or(2);
            let cascade_alpha: f32 = find_arg_value(&args, "--cascade-alpha").and_then(|s| s.parse().ok()).unwrap_or(0.65);
            let mask_alpha: f32 = find_arg_value(&args, "--mask-alpha").and_then(|s| s.parse().ok()).unwrap_or(0.35);
            let weights: Vec<f32> = find_arg_value(&args, "--weights")
                .map(|w| w.split(',').filter_map(|x| x.trim().parse::<f32>().ok()).collect())
                .unwrap_or_else(|| vec![1.0; v_models.len()]);
            let cfg = sota_stems::EnsemblePipelineConfig {
                strategy,
                overlap,
                weights,
                cascade_alpha,
                mask_alpha,
            };
            if let Some(tdir) = tracks_dir {
                let limit_opt = find_arg_value(&args, "--limit").and_then(|s| s.parse::<usize>().ok());
                let mut track_dirs: Vec<(String, std::path::PathBuf)> = std::fs::read_dir(tdir)
                    .unwrap_or_else(|e| print_err(&format!("Cannot read tracks-dir: {e}")))
                    .filter_map(|e| e.ok())
                    .filter(|e| e.path().is_dir() && e.path().join("mixture.wav").exists())
                    .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
                    .collect();
                track_dirs.sort_by(|a, b| a.0.cmp(&b.0));
                if let Some(lim) = limit_opt {
                    track_dirs.truncate(lim);
                }
                match sota_stems::evaluate_ensemble_batch(&v_models, four_m, &track_dirs, backend, &cfg) {
                    Ok(items) => {
                        let out_tracks: Vec<serde_json::Value> = items
                            .into_iter()
                            .map(|(tname, rep)| {
                                let mut v = serde_json::to_value(&rep).unwrap();
                                v["track"] = serde_json::json!(tname);
                                v
                            })
                            .collect();
                        println!("{}", serde_json::json!({ "ok": true, "tracks": out_tracks }));
                    }
                    Err(e) => print_err(&e),
                }
            } else if let Some(fx) = fixture {
                match sota_stems::evaluate_ensemble_universal(&v_models, four_m, Path::new(fx), backend, &cfg) {
                    Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                    Err(e) => print_err(&e),
                }
            } else {
                print_err("Missing --fixture or --tracks-dir");
            }
        }
        "eval-streaming" => {
            let model = find_arg_value(&args, "--model").unwrap_or_else(|| print_err("Missing --model"));
            let fixture = find_arg_value(&args, "--fixture").unwrap_or_else(|| print_err("Missing --fixture"));
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            match sota_stems::evaluate_streaming_universal(Path::new(model), Path::new(fixture), backend) {
                Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "separate-ensemble-wav" => {
            let models_arg = find_arg_value(&args, "--models").unwrap_or_else(|| print_err("Missing --models"));
            let v_models: Vec<std::path::PathBuf> = models_arg
                .split(',')
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(std::path::PathBuf::from)
                .collect();
            let four_m = find_arg_value(&args, "--four-stem").map(Path::new);
            let wav = find_arg_value(&args, "--wav").unwrap_or_else(|| print_err("Missing --wav"));
            let out_dir = find_arg_value(&args, "--out-dir").unwrap_or_else(|| print_err("Missing --out-dir"));
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            let strategy = match find_arg_value(&args, "--strategy").unwrap_or("weighted") {
                "single" => sota_stems::EnsembleStrategy::Single,
                "spectral" | "spectral-conservative" => sota_stems::EnsembleStrategy::SpectralConservative,
                "cascade" | "cascade-residual" => sota_stems::EnsembleStrategy::CascadeResidual,
                "studio4" | "studio-four-stem" => sota_stems::EnsembleStrategy::StudioFourStem,
                _ => sota_stems::EnsembleStrategy::WeightedWaveform,
            };
            let overlap: usize = find_arg_value(&args, "--overlap").and_then(|s| s.parse().ok()).unwrap_or(2);
            let cascade_alpha: f32 = find_arg_value(&args, "--cascade-alpha").and_then(|s| s.parse().ok()).unwrap_or(0.65);
            let mask_alpha: f32 = find_arg_value(&args, "--mask-alpha").and_then(|s| s.parse().ok()).unwrap_or(0.35);
            let weights: Vec<f32> = find_arg_value(&args, "--weights")
                .map(|w| w.split(',').filter_map(|x| x.trim().parse::<f32>().ok()).collect())
                .unwrap_or_else(|| vec![1.0; v_models.len()]);
            let cfg = sota_stems::EnsemblePipelineConfig {
                strategy,
                overlap,
                weights,
                cascade_alpha,
                mask_alpha,
            };
            let refs: Vec<&Path> = v_models.iter().map(|p| p.as_path()).collect();
            let mut ens = sota_stems::EnsembleStemProcessor::from_paths(&refs, four_m, backend)
                .unwrap_or_else(|e| print_err(&e));
            let (sr, mix_l, mix_r) = stems::read_wav_stereo(Path::new(wav)).unwrap_or_else(|e| print_err(&e));
            let (sl, sr_v, ms) = ens.separate_stems(&mix_l, &mix_r, sr, &cfg).unwrap_or_else(|e| print_err(&e));
            let od = Path::new(out_dir);
            let inst_l: Vec<f32> = (0..mix_l.len()).map(|i| sl[1][i] + sl[2][i] + sl[3][i]).collect();
            let inst_r: Vec<f32> = (0..mix_r.len()).map(|i| sr_v[1][i] + sr_v[2][i] + sr_v[3][i]).collect();
            sota_stems::write_wav_stereo_pcm16(&od.join("vocals.wav"), sr, &sl[0], &sr_v[0]).unwrap_or_else(|e| print_err(&e));
            sota_stems::write_wav_stereo_pcm16(&od.join("instrumental.wav"), sr, &inst_l, &inst_r).unwrap_or_else(|e| print_err(&e));
            if four_m.is_some() {
                sota_stems::write_wav_stereo_pcm16(&od.join("drums.wav"), sr, &sl[1], &sr_v[1]).unwrap_or_else(|e| print_err(&e));
                sota_stems::write_wav_stereo_pcm16(&od.join("bass.wav"), sr, &sl[2], &sr_v[2]).unwrap_or_else(|e| print_err(&e));
                sota_stems::write_wav_stereo_pcm16(&od.join("other.wav"), sr, &sl[3], &sr_v[3]).unwrap_or_else(|e| print_err(&e));
            }
            println!("{}", serde_json::json!({ "ok": true, "inferenceMs": ms, "outDir": out_dir }));
        }
        "transcribe" => {
            let model_dir = find_arg_value(&args, "--model-dir").unwrap_or_else(|| print_err("Missing --model-dir"));
            let wav = find_arg_value(&args, "--wav").unwrap_or_else(|| print_err("Missing --wav"));
            let language = find_arg_value(&args, "--language");
            let backend = worker::parse_ort_backend_arg(find_arg_value(&args, "--backend"));
            match whisper::transcribe_wav_file(Path::new(model_dir), Path::new(wav), language, backend) {
                Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "bench-spatial" => {
            let fixture = find_arg_value(&args, "--fixture").unwrap_or_else(|| print_err("Missing --fixture"));
            let model = find_arg_value(&args, "--model").map(Path::new);
            match spatial::benchmark_spatial_dir(model, Path::new(fixture)) {
                Ok(rep) => println!("{}", serde_json::to_string(&rep).unwrap()),
                Err(e) => print_err(&e),
            }
        }
        "worker" => {
            worker::run_worker_loop();
        }
        other => print_err(&format!("Unknown retune-neural subcommand: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn repo_models_dir() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("models")
            .join("resonance")
    }

    #[test]
    fn rejects_non_onnx_and_corrupt_files() {
        let tmp = env::temp_dir().join("retune_neural_bad.pt");
        std::fs::write(&tmp, b"pickle payload").unwrap();
        let bad_ext = validator::inspect_onnx_model(&tmp, None);
        assert!(!bad_ext.ok);
        std::fs::remove_file(&tmp).ok();

        let bad_onnx = env::temp_dir().join("retune_neural_corrupt.onnx");
        std::fs::write(&bad_onnx, b"not a valid protobuf").unwrap();
        let corrupt = validator::inspect_onnx_model(&bad_onnx, None);
        assert!(!corrupt.ok);
        std::fs::remove_file(&bad_onnx).ok();
    }

    #[test]
    fn detects_real_hardware() {
        let hw = hardware::detect_hardware();
        assert!(hw.ok);
        assert!(hw.cpu_threads >= 1);
        assert!(hw.backends.iter().any(|b| b.id == "tract-cpu" && b.runnable));
    }

    #[test]
    fn verifies_all_bundled_mit_onnx_models_when_present() {
        let mdir = repo_models_dir();
        if !mdir.join("retune-stems-tcn-live-v1.onnx").exists() {
            return;
        }
        for name in [
            "retune-stems-tcn-live-v1.onnx",
            "retune-stems-tfnet-studio-v1.onnx",
            "retune-vocal-embed-v1.onnx",
            "retune-target-vocal-tse-v1.onnx",
            "retune-spatial-scene-v1.onnx",
        ] {
            let insp = validator::inspect_onnx_model(&mdir.join(name), None);
            assert!(insp.ok, "Model {name} failed inspection: {:?}", insp.findings);
            assert!(insp.tract_runnable, "Model {name} not runnable by tract-onnx");
        }
    }

    #[test]
    fn real_onnx_stem_inference_reconstructs_unity_and_measures_meters() {
        let mpath = repo_models_dir().join("retune-stems-tcn-live-v1.onnx");
        if !mpath.exists() {
            return;
        }
        let proc = stems::StemProcessor::from_model_path(&mpath).expect("load stems");
        let n = 8192usize;
        let mut l = Vec::with_capacity(n);
        let mut r = Vec::with_capacity(n);
        for i in 0..n {
            let t = i as f32 / 48000.0;
            let s = 0.28 * (std::f32::consts::TAU * 440.0 * t).sin()
                + 0.22 * (std::f32::consts::TAU * 70.0 * t).sin();
            l.push(s);
            r.push(s * 0.95);
        }
        let params = stems::MixerParams::default();
        let (out_l, _out_r, _sl, _sr, stats) = proc.separate_and_mix(&l, &r, &params, 48000).unwrap();
        assert_eq!(stats.stem_meters.len(), 4);
        assert!(stats.inference_ms > 0.0);
        // Steady-state middle region unity reconstruction check (< -40 dB)
        let mut sig_sq = 0.0f64;
        let mut err_sq = 0.0f64;
        for i in 512..(n - 512) {
            sig_sq += (l[i] as f64) * (l[i] as f64);
            let d = (l[i] - out_l[i]) as f64;
            err_sq += d * d;
        }
        let err_db = 10.0 * ((err_sq + 1e-12) / (sig_sq + 1e-12)).log10();
        assert!(err_db < -40.0, "Unity error too high: {err_db} dB");
    }
}
