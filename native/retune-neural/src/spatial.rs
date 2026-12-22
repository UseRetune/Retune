use crate::stems::{soft_limit, to_db, MixerParams, ProcessBlockStats, StemMeter, TypedOnnxModel};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tract_onnx::prelude::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum SpatialMode {
    #[default]
    Off,
    Classical,
    BinauralHrtf,
    NeuralSpatial,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SpatialConfig {
    pub mode: SpatialMode,
    pub width: f32,          // 0.0 .. 2.0 (default 1.0)
    pub center_focus: f32,   // 0.0 .. 1.0 (default 0.5)
    pub depth: f32,          // 0.0 .. 1.0 (default 0.35)
    pub room_character: f32, // 0.0 .. 1.0 (default 0.25)
}

impl Default for SpatialConfig {
    fn default() -> Self {
        Self {
            mode: SpatialMode::Off,
            width: 1.0,
            center_focus: 0.5,
            depth: 0.35,
            room_character: 0.25,
        }
    }
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SpatialTelemetry {
    pub mode: String,
    pub neural_scene_active: bool,
    pub scene_params: Option<[f32; 10]>,
    pub stereo_corr: f32,
    pub mono_loss_db: f32,
    pub safety_clamped: bool,
}

const MAX_ITD_SAMPLES: usize = 64; // > 1.3 ms @ 48 kHz (Woodworth max ~0.66 ms)
const FDN_BASE_DELAYS: [usize; 4] = [677, 941, 1277, 1721]; // prime early-reflection lengths @ 48 kHz

const NEUTRAL_SCENE: [f32; 10] = [
    0.55, // vocal_center_focus
    0.45, // vocal_width
    0.55, // inst_width
    0.25, // drums_depth
    0.35, // other_depth
    0.38, // other_spread
    0.22, // drums_spread
    0.22, // room_send
    0.42, // air_presence
    0.55, // bass_mono_cutoff_norm
];

#[inline]
fn rms_pair(l: &[f32], r: &[f32]) -> f32 {
    let n = l.len().min(r.len());
    if n == 0 {
        return 0.0;
    }
    let mut sq = 0.0f64;
    for i in 0..n {
        sq += (l[i] as f64) * (l[i] as f64) + (r[i] as f64) * (r[i] as f64);
    }
    (sq / (2.0 * n as f64)).sqrt() as f32
}

#[inline]
fn corr_pair(l: &[f32], r: &[f32]) -> f32 {
    let n = l.len().min(r.len());
    if n == 0 {
        return 1.0;
    }
    let mut num = 0.0f64;
    let mut dl = 0.0f64;
    let mut dr = 0.0f64;
    for i in 0..n {
        let a = l[i] as f64;
        let b = r[i] as f64;
        num += a * b;
        dl += a * a;
        dr += b * b;
    }
    let den = (dl * dr).sqrt();
    if den <= 1e-12 {
        return 1.0;
    }
    (num / den).clamp(-1.0, 1.0) as f32
}

#[inline]
fn log_norm_db(val: f32) -> f32 {
    let db = 20.0 * val.max(1e-6).log10();
    ((db + 60.0) / 60.0).clamp(0.0, 1.0)
}

#[inline]
fn transient_ratio(l: &[f32], r: &[f32]) -> f32 {
    let n = l.len().min(r.len());
    if n < 4 {
        return 0.0;
    }
    let mut peak = 0.0f32;
    let mut sq = 0.0f64;
    for i in 0..n {
        let m = 0.5 * (l[i] + r[i]);
        let a = m.abs();
        if a > peak {
            peak = a;
        }
        sq += (m as f64) * (m as f64);
    }
    let rv = (sq / n as f64).sqrt() as f32;
    let crest = peak / rv.max(1e-5);
    ((crest - 1.5) / 10.0).clamp(0.0, 1.0)
}

#[inline]
fn diff_brightness(l: &[f32], r: &[f32]) -> f32 {
    let n = l.len().min(r.len());
    if n < 4 {
        return 0.0;
    }
    let mut d_sum = 0.0f64;
    let mut a_sum = 0.0f64;
    let mut prev = 0.5 * (l[0] + r[0]);
    for i in 1..n {
        let m = 0.5 * (l[i] + r[i]);
        d_sum += (m - prev).abs() as f64;
        a_sum += m.abs() as f64;
        prev = m;
    }
    ((d_sum / (a_sum + 1e-6)) / 1.2).clamp(0.0, 1.0) as f32
}

#[inline]
fn side_mid_ratio(l: &[f32], r: &[f32]) -> f32 {
    let n = l.len().min(r.len());
    if n == 0 {
        return 0.0;
    }
    let mut sm = 0.0f64;
    let mut ss = 0.0f64;
    for i in 0..n {
        let m = 0.5 * (l[i] + r[i]) as f64;
        let s = 0.5 * (l[i] - r[i]) as f64;
        sm += m * m;
        ss += s * s;
    }
    let rm = (sm / n as f64).sqrt();
    let rs = (ss / n as f64).sqrt();
    (rs / (rm + rs + 1e-8)).clamp(0.0, 1.0) as f32
}

pub fn extract_scene_features(stems_l: &[Vec<f32>; 4], stems_r: &[Vec<f32>; 4]) -> [f32; 16] {
    let n = stems_l[0].len().min(stems_r[0].len());
    let rv = rms_pair(&stems_l[0][..n], &stems_r[0][..n]);
    let rd = rms_pair(&stems_l[1][..n], &stems_r[1][..n]);
    let rb = rms_pair(&stems_l[2][..n], &stems_r[2][..n]);
    let ro = rms_pair(&stems_l[3][..n], &stems_r[3][..n]);
    let rtot = rv + rd + rb + ro + 1e-8;

    let mut mix_l = vec![0.0f32; n];
    let mut mix_r = vec![0.0f32; n];
    let mut inst_l = vec![0.0f32; n];
    let mut inst_r = vec![0.0f32; n];
    for i in 0..n {
        let il = stems_l[1][i] + stems_l[2][i] + stems_l[3][i];
        let ir = stems_r[1][i] + stems_r[2][i] + stems_r[3][i];
        inst_l[i] = il;
        inst_r[i] = ir;
        mix_l[i] = stems_l[0][i] + il;
        mix_r[i] = stems_r[0][i] + ir;
    }

    let cv = corr_pair(&stems_l[0][..n], &stems_r[0][..n]);
    let cd = if rd > 1e-5 { corr_pair(&stems_l[1][..n], &stems_r[1][..n]) } else { corr_pair(&inst_l, &inst_r) };
    let co = corr_pair(&stems_l[3][..n], &stems_r[3][..n]);
    let low_r = (rb / (rms_pair(&mix_l, &mix_r) + 1e-6)).clamp(0.0, 1.0);
    let bright = diff_brightness(&mix_l, &mix_r);
    let v_trans = transient_ratio(&stems_l[0][..n], &stems_r[0][..n]);
    let d_trans = if rd > 1e-5 { transient_ratio(&stems_l[1][..n], &stems_r[1][..n]) } else { transient_ratio(&inst_l, &inst_r) };
    let inst_sm = side_mid_ratio(&inst_l, &inst_r);

    [
        rv / rtot,
        rd / rtot,
        rb / rtot,
        ro / rtot,
        log_norm_db(rv),
        log_norm_db(rd),
        log_norm_db(rb),
        log_norm_db(ro),
        0.5 * (cv + 1.0),
        0.5 * (cd + 1.0),
        0.5 * (co + 1.0),
        low_r,
        bright,
        v_trans,
        d_trans,
        inst_sm,
    ]
}

pub fn load_spatial_scene_model(path: &Path) -> Result<TypedOnnxModel, String> {
    let raw = tract_onnx::onnx()
        .model_for_path(path)
        .map_err(|e| format!("Failed parsing spatial scene ONNX {}: {e}", path.display()))?;
    raw.into_optimized()
        .and_then(|m| m.into_runnable())
        .map_err(|e| format!("Failed compiling spatial scene ONNX plan: {e}"))
}

pub fn resolve_default_scene_model_path() -> Option<std::path::PathBuf> {
    if let Ok(v) = std::env::var("RETUNE_SPATIAL_MODEL_PATH") {
        let p = std::path::PathBuf::from(v.trim());
        if !v.trim().is_empty() && p.exists() {
            return Some(p);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent();
        for _ in 0..6 {
            let Some(dir) = cur else { break };
            for rel in [
                "models/resonance/retune-spatial-scene-v1.onnx",
                "resources/app.asar.unpacked/models/resonance/retune-spatial-scene-v1.onnx",
            ] {
                let p = dir.join(rel);
                if p.exists() {
                    return Some(p);
                }
            }
            cur = dir.parent();
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        let p = cwd.join("models/resonance/retune-spatial-scene-v1.onnx");
        if p.exists() {
            return Some(p);
        }
    }
    None
}

pub fn spectral_tilt_db(l: &[f32], r: &[f32], sr: u32) -> f32 {
    let n = l.len().min(r.len());
    if n < 16 {
        return 0.0;
    }
    let a = 1.0 - (-std::f32::consts::TAU * 1500.0 / sr.max(8000) as f32).exp();
    let mut lp = 0.0f32;
    let mut lo_sq = 0.0f64;
    let mut hi_sq = 0.0f64;
    for i in 0..n {
        let m = 0.5 * (l[i] + r[i]);
        lp += a * (m - lp);
        let hp = m - lp;
        lo_sq += (lp as f64) * (lp as f64);
        hi_sq += (hp as f64) * (hp as f64);
    }
    (10.0 * ((hi_sq + 1e-12) / (lo_sq + 1e-12)).log10()) as f32
}

pub fn crest_db(l: &[f32], r: &[f32]) -> f32 {
    let n = l.len().min(r.len());
    if n == 0 {
        return 0.0;
    }
    let mut pk = 0.0f32;
    let mut sq = 0.0f64;
    for i in 0..n {
        let m = 0.5 * (l[i] + r[i]);
        pk = pk.max(m.abs());
        sq += (m as f64) * (m as f64);
    }
    let rms = (sq / n as f64).sqrt() as f32;
    (20.0 * (pk.max(1e-6) / rms.max(1e-6)).log10()) as f32
}

pub fn benchmark_spatial_dir(
    model_path: Option<&Path>,
    fixture_dir: &Path,
) -> Result<serde_json::Value, String> {
    let mut stems_l: [Vec<f32>; 4] = Default::default();
    let mut stems_r: [Vec<f32>; 4] = Default::default();
    let names = ["vocals", "drums", "bass", "other"];
    let mut sr = 44100u32;
    let mut min_len = usize::MAX;
    for (i, sname) in names.iter().enumerate() {
        let p = fixture_dir.join(format!("{sname}.wav"));
        let (fsr, l, r) = crate::stems::read_wav_stereo(&p)?;
        sr = fsr;
        min_len = min_len.min(l.len()).min(r.len());
        stems_l[i] = l;
        stems_r[i] = r;
    }
    for i in 0..4 {
        stems_l[i].truncate(min_len);
        stems_r[i].truncate(min_len);
    }
    let mix_l: Vec<f32> = (0..min_len).map(|i| stems_l[0][i] + stems_l[1][i] + stems_l[2][i] + stems_l[3][i]).collect();
    let mix_r: Vec<f32> = (0..min_len).map(|i| stems_r[0][i] + stems_r[1][i] + stems_r[2][i] + stems_r[3][i]).collect();
    let base_tilt = spectral_tilt_db(&mix_l, &mix_r, sr);
    let base_crest = crest_db(&mix_l, &mix_r);
    let block = 2048usize;
    let mut modes_out = serde_json::Map::new();

    for (mode_id, mode) in [
        ("off", SpatialMode::Off),
        ("classical", SpatialMode::Classical),
        ("binaural-hrtf", SpatialMode::BinauralHrtf),
        ("neural-spatial", SpatialMode::NeuralSpatial),
    ] {
        let mut sp = SpatialProcessor::new(sr);
        if mode == SpatialMode::NeuralSpatial {
            if let Some(mp) = model_path {
                sp.load_scene_model(mp)?;
            } else if let Some(def_p) = resolve_default_scene_model_path() {
                sp.load_scene_model(&def_p)?;
            }
        }
        let cfg = SpatialConfig {
            mode,
            width: 1.15,
            center_focus: 0.55,
            depth: 0.40,
            room_character: 0.25,
        };
        let params = MixerParams::default();
        let mut out_l = Vec::with_capacity(min_len);
        let mut out_r = Vec::with_capacity(min_len);
        let mut total_ms = 0.0f64;
        let mut blocks = 0usize;
        let mut clamped_blocks = 0usize;
        let mut neural_active = false;
        let mut pos = 0usize;
        while pos + block <= min_len {
            let sub_l: [Vec<f32>; 4] = std::array::from_fn(|k| stems_l[k][pos..pos + block].to_vec());
            let sub_r: [Vec<f32>; 4] = std::array::from_fn(|k| stems_r[k][pos..pos + block].to_vec());
            let t0 = std::time::Instant::now();
            let (ol, or_, _st, tel) = sp.process_four_stems(&sub_l, &sub_r, &params, &cfg, sr, 0.0);
            total_ms += t0.elapsed().as_secs_f64() * 1000.0;
            if tel.neural_scene_active {
                neural_active = true;
            }
            if tel.safety_clamped {
                clamped_blocks += 1;
            }
            out_l.extend_from_slice(&ol);
            out_r.extend_from_slice(&or_);
            blocks += 1;
            pos += block;
        }
        let corr = corr_pair(&out_l, &out_r);
        let mono_loss = SpatialProcessor::compute_mono_loss_db(&out_l, &out_r);
        let tilt_delta = spectral_tilt_db(&out_l, &out_r, sr) - base_tilt;
        let crest_delta = crest_db(&out_l, &out_r) - base_crest;
        modes_out.insert(
            mode_id.to_string(),
            serde_json::json!({
                "avgBlockMs": ((total_ms / blocks.max(1) as f64) * 1000.0).round() / 1000.0,
                "blocks": blocks,
                "neuralSceneActive": neural_active,
                "clampedBlocks": clamped_blocks,
                "stereoCorr": (corr * 1000.0).round() / 1000.0,
                "monoLossDb": (mono_loss * 100.0).round() / 100.0,
                "spectralTiltDeltaDb": (tilt_delta * 100.0).round() / 100.0,
                "crestDeltaDb": (crest_delta * 100.0).round() / 100.0,
            }),
        );
    }

    Ok(serde_json::json!({
        "ok": true,
        "sampleRate": sr,
        "durationSec": ((min_len as f64 / sr as f64) * 100.0).round() / 100.0,
        "modes": modes_out
    }))
}

pub struct SpatialProcessor {
    sample_rate: u32,
    scene_model: Option<TypedOnnxModel>,
    scene_model_path: Option<String>,
    smoothed_scene: [f32; 10],
    // Per-stem fractional ITD circular delay buffers
    itd_l: [[f32; MAX_ITD_SAMPLES]; 4],
    itd_r: [[f32; MAX_ITD_SAMPLES]; 4],
    itd_pos: [usize; 4],
    // Per-stem 1-pole ILD head-shadow LPFs + air high-shelf LPF state
    ild_lp_l: [f32; 4],
    ild_lp_r: [f32; 4],
    air_lp_l: [f32; 4],
    air_lp_r: [f32; 4],
    // Bass mono anchor 1-pole LPF on stereo side channel
    side_low_lp: f32,
    // 4-channel Hadamard FDN early-reflection tank
    fdn_buf: [Vec<f32>; 4],
    fdn_pos: [usize; 4],
    fdn_damp: [f32; 4],
}

impl SpatialProcessor {
    pub fn new(sample_rate: u32) -> Self {
        let sr = sample_rate.max(8000);
        let scale = sr as f32 / 48000.0;
        let fdn_buf = FDN_BASE_DELAYS.map(|d| vec![0.0f32; ((d as f32 * scale).round() as usize).max(64)]);
        Self {
            sample_rate: sr,
            scene_model: None,
            scene_model_path: None,
            smoothed_scene: NEUTRAL_SCENE,
            itd_l: [[0.0; MAX_ITD_SAMPLES]; 4],
            itd_r: [[0.0; MAX_ITD_SAMPLES]; 4],
            itd_pos: [0; 4],
            ild_lp_l: [0.0; 4],
            ild_lp_r: [0.0; 4],
            air_lp_l: [0.0; 4],
            air_lp_r: [0.0; 4],
            side_low_lp: 0.0,
            fdn_buf,
            fdn_pos: [0; 4],
            fdn_damp: [0.0; 4],
        }
    }

    pub fn load_scene_model(&mut self, path: &Path) -> Result<(), String> {
        let p_str = path.to_string_lossy().to_string();
        if self.scene_model_path.as_deref() == Some(&p_str) && self.scene_model.is_some() {
            return Ok(());
        }
        let m = load_spatial_scene_model(path)?;
        self.scene_model = Some(m);
        self.scene_model_path = Some(p_str);
        Ok(())
    }

    pub fn has_scene_model(&self) -> bool {
        self.scene_model.is_some()
    }

    pub fn reset(&mut self) {
        self.smoothed_scene = NEUTRAL_SCENE;
        self.itd_l = [[0.0; MAX_ITD_SAMPLES]; 4];
        self.itd_r = [[0.0; MAX_ITD_SAMPLES]; 4];
        self.itd_pos = [0; 4];
        self.ild_lp_l = [0.0; 4];
        self.ild_lp_r = [0.0; 4];
        self.air_lp_l = [0.0; 4];
        self.air_lp_r = [0.0; 4];
        self.side_low_lp = 0.0;
        for b in &mut self.fdn_buf {
            b.fill(0.0);
        }
        self.fdn_pos = [0; 4];
        self.fdn_damp = [0.0; 4];
    }

    fn ensure_sample_rate(&mut self, sr: u32) {
        let target = sr.max(8000);
        if target != self.sample_rate {
            self.sample_rate = target;
            let scale = target as f32 / 48000.0;
            self.fdn_buf = FDN_BASE_DELAYS.map(|d| vec![0.0f32; ((d as f32 * scale).round() as usize).max(64)]);
            self.fdn_pos = [0; 4];
            self.fdn_damp = [0.0; 4];
        }
    }

    fn infer_scene(&mut self, features: &[f32; 16], block_len: usize) -> Option<[f32; 10]> {
        let model = self.scene_model.as_ref()?;
        let t = tract_ndarray::Array2::from_shape_vec((1, 16), features.to_vec()).ok()?;
        let out = model.run(tvec!(t.into_tensor().into())).ok()?;
        let view = out.first()?.to_plain_array_view::<f32>().ok()?;
        if view.len() < 10 {
            return None;
        }
        let mut raw = [0.0f32; 10];
        for (i, v) in view.iter().take(10).enumerate() {
            raw[i] = if v.is_finite() { v.clamp(0.0, 1.0) } else { NEUTRAL_SCENE[i] };
        }
        // Smooth with ~150 ms time constant to eliminate block-step zipper artifacts
        let dt_s = block_len as f32 / self.sample_rate as f32;
        let alpha = (1.0 - (-dt_s / 0.15).exp()).clamp(0.05, 1.0);
        for i in 0..10 {
            self.smoothed_scene[i] += alpha * (raw[i] - self.smoothed_scene[i]);
        }
        Some(self.smoothed_scene)
    }

    #[inline]
    fn read_frac(buf: &[f32; MAX_ITD_SAMPLES], write_pos: usize, delay: f32) -> f32 {
        let d = delay.clamp(0.0, (MAX_ITD_SAMPLES - 2) as f32);
        let d0 = d.floor() as usize;
        let frac = d - d0 as f32;
        let i0 = (write_pos + MAX_ITD_SAMPLES - d0) % MAX_ITD_SAMPLES;
        let i1 = (write_pos + MAX_ITD_SAMPLES - d0 - 1) % MAX_ITD_SAMPLES;
        buf[i0] * (1.0 - frac) + buf[i1] * frac
    }

    pub fn process_four_stems(
        &mut self,
        stems_l: &[Vec<f32>; 4],
        stems_r: &[Vec<f32>; 4],
        params: &MixerParams,
        cfg: &SpatialConfig,
        sample_rate: u32,
        inference_ms: f64,
    ) -> (Vec<f32>, Vec<f32>, ProcessBlockStats, SpatialTelemetry) {
        self.ensure_sample_rate(sample_rate);
        let n = stems_l[0].len().min(stems_r[0].len());
        let sr = self.sample_rate as f32;

        let any_solo = params.stems.iter().any(|s| s.solo);
        let two_stem_mode = rms_pair(&stems_l[1][..n], &stems_r[1][..n]) < 1e-6
            && rms_pair(&stems_l[2][..n], &stems_r[2][..n]) < 1e-6;
        let user_width = cfg.width.clamp(0.0, 2.0);
        let user_focus = cfg.center_focus.clamp(0.0, 1.0);
        let user_depth = cfg.depth.clamp(0.0, 1.0);
        let user_room = cfg.room_character.clamp(0.0, 1.0);

        let scene_opt = if cfg.mode == SpatialMode::NeuralSpatial {
            let feats = extract_scene_features(stems_l, stems_r);
            self.infer_scene(&feats, n)
        } else {
            None
        };
        let eff_mode = match (cfg.mode, scene_opt.is_some()) {
            (SpatialMode::NeuralSpatial, true) => SpatialMode::NeuralSpatial,
            (SpatialMode::NeuralSpatial, false) => SpatialMode::BinauralHrtf, // graceful fallback when model absent
            (m, _) => m,
        };
        let sc = scene_opt.unwrap_or(NEUTRAL_SCENE);

        let mut out_l = vec![0.0f32; n];
        let mut out_r = vec![0.0f32; n];
        let mut room_in = vec![0.0f32; n];

        let stem_names = ["vocals", "drums", "bass", "other"];
        let mut stem_meters = Vec::with_capacity(4);

        // Adaptive bass mono anchor cutoff (80..160 Hz)
        let bass_fc = match eff_mode {
            SpatialMode::NeuralSpatial => 90.0 + sc[9] * 70.0,
            SpatialMode::BinauralHrtf | SpatialMode::Classical => 130.0,
            SpatialMode::Off => 0.0,
        };
        let bass_a = if bass_fc > 0.0 {
            1.0 - (-std::f32::consts::TAU * bass_fc / sr).exp()
        } else {
            0.0
        };
        let air_a = 1.0 - (-std::f32::consts::TAU * 4200.0 / sr).exp();

        let head_radius_sec = 0.0875 / 343.0; // ~0.255 ms (Woodworth spherical head)
        let focus_scale = 1.0 - 0.55 * (user_focus - 0.5).max(0.0) * 2.0;

        for s_idx in 0..4 {
            let ch = &params.stems[s_idx];
            let active = !ch.mute && (!any_solo || ch.solo);
            let gain = if active { ch.gain } else { 0.0 };
            let pan = ch.pan.clamp(-1.0, 1.0);
            let angle = (pan + 1.0) * std::f32::consts::FRAC_PI_4;
            let pan_l = angle.cos() * std::f32::consts::SQRT_2;
            let pan_r = angle.sin() * std::f32::consts::SQRT_2;

            // Compute stem-specific effective width, azimuth, depth, and room send
            let (mut stem_width, az_deg, dist, send_amt, air_gain) = match eff_mode {
                SpatialMode::Off => (ch.width.clamp(0.0, 2.0), 0.0f32, 0.0f32, 0.0f32, 0.0f32),
                SpatialMode::Classical => {
                    let w = match s_idx {
                        0 => ch.width * (0.85 + 0.15 * user_width) * focus_scale,
                        2 => ch.width * 0.72,
                        _ => ch.width * (0.8 + 0.45 * user_width),
                    };
                    (w.clamp(0.0, 2.0), ch.azimuth_deg.clamp(-90.0, 90.0), ch.distance.clamp(0.0, 1.0), 0.0, 0.0)
                }
                SpatialMode::BinauralHrtf => {
                    let default_az = if two_stem_mode {
                        0.0
                    } else {
                        match s_idx {
                            0 => 0.0,
                            1 => -8.0,
                            2 => 0.0,
                            _ => 8.0,
                        }
                    };
                    let az = (if ch.azimuth_deg.abs() > 0.1 { ch.azimuth_deg } else { default_az }).clamp(-90.0, 90.0);
                    let w = match s_idx {
                        0 => ch.width * 0.90 * focus_scale,
                        1 => ch.width * (0.9 + 0.35 * user_width),
                        2 => ch.width * 0.65,
                        _ => ch.width * (0.95 + 0.50 * user_width),
                    };
                    let d = (ch.distance + user_depth * if s_idx == 0 { 0.08 } else { 0.32 }).clamp(0.0, 1.0);
                    let rs = user_room * if s_idx == 0 { 0.14 } else if s_idx == 2 { 0.02 } else { 0.28 };
                    (w.clamp(0.0, 2.0), az, d, rs, 0.14 * (1.0 - d))
                }
                SpatialMode::NeuralSpatial => {
                    let n_v_focus = sc[0] * 0.65 + user_focus * 0.35;
                    let n_v_w = (0.65 + 0.60 * sc[1]) * (1.0 - 0.38 * (n_v_focus - 0.5).max(0.0));
                    let n_i_w = (0.72 + 0.72 * sc[2]) * (0.65 + 0.55 * user_width);
                    let az = match s_idx {
                        0 => ch.azimuth_deg * 0.35, // neural keeps lead vocal near center
                        1 => if ch.azimuth_deg.abs() > 0.1 { ch.azimuth_deg } else { -sc[6] * 14.0 },
                        2 => 0.0, // bass anchored dead-center
                        _ => {
                            if ch.azimuth_deg.abs() > 0.1 {
                                ch.azimuth_deg
                            } else if two_stem_mode {
                                0.0 // keep full 2-stem instrumental bed centered without L/R pull
                            } else {
                                sc[5] * 14.0
                            }
                        }
                    }
                    .clamp(-90.0, 90.0);
                    let w = match s_idx {
                        0 => ch.width * n_v_w,
                        1 => ch.width * (0.85 + 0.35 * sc[6]) * user_width.clamp(0.3, 1.6),
                        2 => ch.width * 0.55,
                        _ => ch.width * n_i_w,
                    };
                    let d = match s_idx {
                        0 => (ch.distance * 0.5 + user_depth * 0.08).clamp(0.0, 1.0),
                        1 => (ch.distance + sc[3] * user_depth * 0.55).clamp(0.0, 1.0),
                        2 => (ch.distance * 0.4 + user_depth * 0.12).clamp(0.0, 1.0),
                        _ => (ch.distance + sc[4] * user_depth * 0.72).clamp(0.0, 1.0),
                    };
                    let rs = (sc[7] * user_room * 1.15) * match s_idx {
                        0 => 0.32,
                        1 => 0.45,
                        2 => 0.05,
                        _ => 0.85,
                    };
                    (w.clamp(0.0, 2.0), az, d, rs, sc[8] * 0.18 * (1.0 - d * 0.6))
                }
            };
            // Cap vocal width cleanly during high focus
            if s_idx == 0 && eff_mode != SpatialMode::Off {
                stem_width = stem_width.min(1.25);
            }

            // Woodworth spherical-head ITD (samples) & ILD head-shadow cutoff
            let theta = az_deg.to_radians();
            let itd_sec = head_radius_sec * (theta.abs() + theta.abs().sin());
            let itd_samps = if matches!(eff_mode, SpatialMode::BinauralHrtf | SpatialMode::NeuralSpatial) {
                (itd_sec * sr).min((MAX_ITD_SAMPLES - 3) as f32)
            } else {
                0.0
            };
            let delay_l = if az_deg > 0.0 { itd_samps } else { 0.0 };
            let delay_r = if az_deg < 0.0 { itd_samps } else { 0.0 };
            let shadow_fc_far = (16000.0 - az_deg.abs() * 115.0 - dist * 5500.0).clamp(2400.0, 18000.0);
            let shadow_fc_near = (19000.0 - dist * 4200.0).clamp(4200.0, 20000.0);
            let fc_l = if az_deg > 0.0 { shadow_fc_far } else { shadow_fc_near };
            let fc_r = if az_deg < 0.0 { shadow_fc_far } else { shadow_fc_near };
            let ild_a_l = 1.0 - (-std::f32::consts::TAU * fc_l / sr).exp();
            let ild_a_r = 1.0 - (-std::f32::consts::TAU * fc_r / sr).exp();
            // Subtle far-ear attenuation for natural ILD localization
            let ild_g_l = if az_deg > 0.0 && itd_samps > 0.0 { (1.0 - 0.16 * theta.abs()).clamp(0.76, 1.0) } else { 1.0 };
            let ild_g_r = if az_deg < 0.0 && itd_samps > 0.0 { (1.0 - 0.16 * theta.abs()).clamp(0.76, 1.0) } else { 1.0 };
            // Gentle distance attenuation (never drastic)
            let dist_gain = 1.0 - 0.14 * dist;

            let mut sum_sq = 0.0f64;
            let mut peak = 0.0f32;
            let mut pos = self.itd_pos[s_idx];

            for i in 0..n {
                let sl = stems_l[s_idx][i];
                let sr_in = stems_r[s_idx][i];
                let mid = 0.5 * (sl + sr_in);
                let side = 0.5 * (sl - sr_in) * stem_width;
                let mut wl = (mid + side) * gain * pan_l * dist_gain;
                let mut wr = (mid - side) * gain * pan_r * dist_gain;

                if matches!(eff_mode, SpatialMode::BinauralHrtf | SpatialMode::NeuralSpatial) {
                    // Store into ITD ring & read delayed ear
                    self.itd_l[s_idx][pos] = wl;
                    self.itd_r[s_idx][pos] = wr;
                    wl = Self::read_frac(&self.itd_l[s_idx], pos, delay_l) * ild_g_l;
                    wr = Self::read_frac(&self.itd_r[s_idx], pos, delay_r) * ild_g_r;
                    pos = (pos + 1) % MAX_ITD_SAMPLES;

                    // Head-shadow 1-pole LPF
                    self.ild_lp_l[s_idx] += ild_a_l * (wl - self.ild_lp_l[s_idx]);
                    self.ild_lp_r[s_idx] += ild_a_r * (wr - self.ild_lp_r[s_idx]);
                    wl = self.ild_lp_l[s_idx];
                    wr = self.ild_lp_r[s_idx];

                    // Subtle pinna air presence shelf (front clarity)
                    if air_gain > 0.001 {
                        self.air_lp_l[s_idx] += air_a * (wl - self.air_lp_l[s_idx]);
                        self.air_lp_r[s_idx] += air_a * (wr - self.air_lp_r[s_idx]);
                        wl += air_gain * (wl - self.air_lp_l[s_idx]);
                        wr += air_gain * (wr - self.air_lp_r[s_idx]);
                    }
                }

                out_l[i] += wl;
                out_r[i] += wr;
                if send_amt > 0.001 {
                    room_in[i] += 0.5 * (wl + wr) * send_amt;
                }

                let sq = 0.5 * ((wl as f64) * (wl as f64) + (wr as f64) * (wr as f64));
                sum_sq += sq;
                peak = peak.max(wl.abs()).max(wr.abs());
            }
            self.itd_pos[s_idx] = pos;
            stem_meters.push(StemMeter {
                name: stem_names[s_idx].to_string(),
                rms_db: to_db((sum_sq / n.max(1) as f64) as f32),
                peak_db: to_db(peak * peak),
            });
        }

        // Low-frequency mono anchor + 4-channel Hadamard FDN early reflections
        let fdn_fb = 0.28 + 0.30 * user_room;
        let damp_a = 0.42; // warm damped reflections (prevents harsh metallic shimmer)
        let fdn_mix = if matches!(eff_mode, SpatialMode::BinauralHrtf | SpatialMode::NeuralSpatial) {
            0.22 + 0.26 * user_room
        } else {
            0.0
        };
        for i in 0..n {
            let mut l = out_l[i];
            let mut r = out_r[i];

            if bass_a > 0.0 {
                let m = 0.5 * (l + r);
                let s = 0.5 * (l - r);
                self.side_low_lp += bass_a * (s - self.side_low_lp);
                let s_hp = s - self.side_low_lp;
                l = m + s_hp;
                r = m - s_hp;
            }

            if fdn_mix > 0.001 {
                let r0 = self.fdn_buf[0][self.fdn_pos[0]];
                let r1 = self.fdn_buf[1][self.fdn_pos[1]];
                let r2 = self.fdn_buf[2][self.fdn_pos[2]];
                let r3 = self.fdn_buf[3][self.fdn_pos[3]];
                // Orthogonal 4x4 Hadamard matrix * 0.5
                let h0 = 0.5 * (r0 + r1 + r2 + r3);
                let h1 = 0.5 * (r0 - r1 + r2 - r3);
                let h2 = 0.5 * (r0 + r1 - r2 - r3);
                let h3 = 0.5 * (r0 - r1 - r2 + r3);
                let hs = [h0, h1, h2, h3];
                let inp = room_in[i];
                for c in 0..4 {
                    self.fdn_damp[c] += damp_a * (hs[c] - self.fdn_damp[c]);
                    let len = self.fdn_buf[c].len();
                    self.fdn_buf[c][self.fdn_pos[c]] = (inp + self.fdn_damp[c] * fdn_fb).clamp(-2.0, 2.0);
                    self.fdn_pos[c] = (self.fdn_pos[c] + 1) % len;
                }
                let rev_l = 0.5 * (r0 + r2) * fdn_mix;
                let rev_r = 0.5 * (r1 + r3) * fdn_mix;
                l += rev_l;
                r += rev_r;
            }

            out_l[i] = l;
            out_r[i] = r;
        }

        // Mono-compatibility & stereo-correlation safety guard (ensures fold-down loss <= ~1.5 dB)
        let mut safety_clamped = false;
        let mut pre_corr = corr_pair(&out_l, &out_r);
        let mono_loss_pre = Self::compute_mono_loss_db(&out_l, &out_r);
        if eff_mode != SpatialMode::Off && (mono_loss_pre > 1.5 || pre_corr < 0.05) {
            // Pull back side component smoothly so mono cancellation never hollows out the mix
            let scale = if mono_loss_pre > 1.5 {
                let target_ratio = 10.0f32.powf(-1.2 / 10.0);
                let mut sm = 0.0f64;
                let mut ss = 0.0f64;
                for i in 0..n {
                    let m = 0.5 * (out_l[i] + out_r[i]) as f64;
                    let s = 0.5 * (out_l[i] - out_r[i]) as f64;
                    sm += m * m;
                    ss += s * s;
                }
                if ss > 1e-12 && sm > 1e-12 {
                    let max_side_sq = sm * (1.0 - target_ratio as f64) / (target_ratio as f64);
                    (max_side_sq / ss).sqrt().clamp(0.15, 0.95) as f32
                } else {
                    0.75
                }
            } else {
                0.70
            };
            for i in 0..n {
                let m = 0.5 * (out_l[i] + out_r[i]);
                let s = 0.5 * (out_l[i] - out_r[i]) * scale;
                out_l[i] = m + s;
                out_r[i] = m - s;
            }
            safety_clamped = true;
            pre_corr = corr_pair(&out_l, &out_r);
        }
        let mono_loss_post = Self::compute_mono_loss_db(&out_l, &out_r);

        let mut out_sq = 0.0f64;
        let mut out_peak = 0.0f32;
        for i in 0..n {
            let mut l = out_l[i] * params.output_gain;
            let mut r = out_r[i] * params.output_gain;
            if params.soft_limiter {
                l = soft_limit(l);
                r = soft_limit(r);
            }
            out_l[i] = l;
            out_r[i] = r;
            out_sq += 0.5 * ((l as f64) * (l as f64) + (r as f64) * (r as f64));
            out_peak = out_peak.max(l.abs()).max(r.abs());
        }

        let dur_ms = (n as f64 / sr.max(8000.0) as f64) * 1000.0;
        let mode_str = match eff_mode {
            SpatialMode::Off => "off",
            SpatialMode::Classical => "classical",
            SpatialMode::BinauralHrtf => "binaural-hrtf",
            SpatialMode::NeuralSpatial => "neural-spatial",
        };
        (
            out_l,
            out_r,
            ProcessBlockStats {
                inference_ms,
                rtf: inference_ms / dur_ms.max(1e-3),
                stem_meters,
                output_rms_db: to_db((out_sq / n.max(1) as f64) as f32),
                output_peak_db: to_db(out_peak * out_peak),
                spatial_telemetry: None,
            },
            SpatialTelemetry {
                mode: mode_str.to_string(),
                neural_scene_active: scene_opt.is_some(),
                scene_params: scene_opt,
                stereo_corr: (pre_corr * 1000.0).round() / 1000.0,
                mono_loss_db: (mono_loss_post * 100.0).round() / 100.0,
                safety_clamped,
            },
        )
    }

    pub fn compute_mono_loss_db(l: &[f32], r: &[f32]) -> f32 {
        let n = l.len().min(r.len());
        if n == 0 {
            return 0.0;
        }
        let mut stereo_e = 0.0f64;
        let mut mono_e = 0.0f64;
        for i in 0..n {
            let a = l[i] as f64;
            let b = r[i] as f64;
            stereo_e += 0.5 * (a * a + b * b);
            let m = 0.5 * (a + b);
            mono_e += m * m;
        }
        if stereo_e <= 1e-12 {
            return 0.0;
        }
        (10.0 * ((stereo_e + 1e-12) / (mono_e + 1e-12)).log10()).max(0.0) as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spatial_scene_onnx_loads_and_infers_bounded_params() {
        let p = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("models")
            .join("resonance")
            .join("retune-spatial-scene-v1.onnx");
        if !p.exists() {
            return;
        }
        let mut sp = SpatialProcessor::new(48000);
        sp.load_scene_model(&p).expect("load spatial scene ONNX");
        let n = 2048usize;
        let sl: [Vec<f32>; 4] = std::array::from_fn(|k| (0..n).map(|i| ((i as f32 * 0.02 * (k as f32 + 1.0)).sin()) * 0.2).collect());
        let sr: [Vec<f32>; 4] = std::array::from_fn(|k| (0..n).map(|i| ((i as f32 * 0.02 * (k as f32 + 1.0) + 0.1).sin()) * 0.2).collect());
        let cfg = SpatialConfig { mode: SpatialMode::NeuralSpatial, width: 1.1, center_focus: 0.6, depth: 0.4, room_character: 0.3 };
        let (ol, or_, _st, tel) = sp.process_four_stems(&sl, &sr, &MixerParams::default(), &cfg, 48000, 0.5);
        assert_eq!(ol.len(), n);
        assert_eq!(or_.len(), n);
        assert!(tel.neural_scene_active);
        assert!(tel.mono_loss_db <= 1.55, "mono loss too high: {}", tel.mono_loss_db);
        assert!(ol.iter().all(|x| x.is_finite()) && or_.iter().all(|x| x.is_finite()));
    }

    #[test]
    fn two_stem_spatial_keeps_instrumental_centered_without_lr_bias() {
        let p = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("models")
            .join("resonance")
            .join("retune-spatial-scene-v1.onnx");
        let n = 4096usize;
        let zeros = vec![0.0f32; n];
        let vox: Vec<f32> = (0..n).map(|i| (i as f32 * 0.04).sin() * 0.18).collect();
        let inst_l: Vec<f32> = (0..n).map(|i| (i as f32 * 0.015).sin() * 0.22 + (i as f32 * 0.09).cos() * 0.08).collect();
        let inst_r: Vec<f32> = (0..n).map(|i| (i as f32 * 0.015).sin() * 0.22 + (i as f32 * 0.09).cos() * 0.08).collect();
        let sl = [vox.clone(), zeros.clone(), zeros.clone(), inst_l];
        let sr = [vox, zeros.clone(), zeros, inst_r];
        for mode in [SpatialMode::Classical, SpatialMode::BinauralHrtf, SpatialMode::NeuralSpatial] {
            let mut sp = SpatialProcessor::new(48000);
            if mode == SpatialMode::NeuralSpatial && p.exists() {
                sp.load_scene_model(&p).expect("load scene model");
            }
            let cfg = SpatialConfig { mode, width: 1.2, center_focus: 0.6, depth: 0.4, room_character: 0.3 };
            let (ol, or_, _st, tel) = sp.process_four_stems(&sl, &sr, &MixerParams::default(), &cfg, 48000, 0.2);
            let rms_l = (ol.iter().map(|x| (*x as f64) * (*x as f64)).sum::<f64>() / n as f64).sqrt();
            let rms_r = (or_.iter().map(|x| (*x as f64) * (*x as f64)).sum::<f64>() / n as f64).sqrt();
            let diff_db = (20.0 * ((rms_l + 1e-9) / (rms_r + 1e-9)).log10()).abs();
            assert!(diff_db < 0.25, "mode {:?} L/R bias too high: {diff_db:.3} dB (tel={tel:?})", mode);
        }
    }
}
