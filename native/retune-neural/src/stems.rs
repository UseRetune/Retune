use rustfft::{num_complex::Complex, Fft, FftPlanner};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::sync::Arc;
use std::time::Instant;
use tract_onnx::prelude::*;

pub type TypedOnnxModel = Arc<RunnableModel<TypedFact, Box<dyn TypedOp>>>;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StemChannelConfig {
    pub gain: f32,
    pub mute: bool,
    pub solo: bool,
    pub pan: f32,        // -1.0 .. 1.0
    pub width: f32,      // 0.0 .. 2.0
    pub eq_low_db: f32,  // -12 .. 12
    pub eq_mid_db: f32,  // -12 .. 12
    pub eq_high_db: f32, // -12 .. 12
    pub distance: f32,   // 0.0 .. 1.0
    pub azimuth_deg: f32,
}

impl Default for StemChannelConfig {
    fn default() -> Self {
        Self {
            gain: 1.0,
            mute: false,
            solo: false,
            pan: 0.0,
            width: 1.0,
            eq_low_db: 0.0,
            eq_mid_db: 0.0,
            eq_high_db: 0.0,
            distance: 0.0,
            azimuth_deg: 0.0,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MixerParams {
    pub stems: [StemChannelConfig; 4], // vocals, drums, bass, other
    pub ab_bypass: bool,
    pub output_gain: f32,
    pub soft_limiter: bool,
    pub spatial: crate::spatial::SpatialConfig,
}

impl Default for MixerParams {
    fn default() -> Self {
        Self {
            stems: [
                StemChannelConfig::default(),
                StemChannelConfig::default(),
                StemChannelConfig::default(),
                StemChannelConfig::default(),
            ],
            ab_bypass: false,
            output_gain: 1.0,
            soft_limiter: true,
            spatial: crate::spatial::SpatialConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StemMeter {
    pub name: String,
    pub rms_db: f32,
    pub peak_db: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessBlockStats {
    pub inference_ms: f64,
    pub rtf: f64,
    pub stem_meters: Vec<StemMeter>,
    pub output_rms_db: f32,
    pub output_peak_db: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spatial_telemetry: Option<crate::spatial::SpatialTelemetry>,
}

pub fn load_stems_plan(path: &Path) -> Result<(TypedOnnxModel, usize, usize, usize), String> {
    let mut n_freq = 257usize;
    if let Ok(proto) = tract_onnx::onnx().proto_model_for_path(path) {
        if let Some(g) = &proto.graph {
            if let Some(vi) = g.input.first() {
                if let Some(tract_onnx::pb::type_proto::Value::TensorType(tt)) = vi.r#type.as_ref().and_then(|t| t.value.as_ref()) {
                    if let Some(shape) = &tt.shape {
                        if let Some(tract_onnx::pb::tensor_shape_proto::dimension::Value::DimValue(v)) = shape.dim.get(1).and_then(|d| d.value.as_ref()) {
                            if *v > 0 {
                                n_freq = *v as usize;
                            }
                        }
                    }
                }
            }
        }
    }
    let raw = tract_onnx::onnx()
        .model_for_path(path)
        .map_err(|e| format!("Failed parsing ONNX stems model: {e}"))?;

    let (n_fft, left_ctx, lookahead) = if n_freq >= 500 {
        (1024usize, 3usize, 3usize)
    } else {
        (512usize, 4usize, 0usize)
    };

    let runnable = raw
        .into_optimized()
        .and_then(|m| m.into_runnable())
        .map_err(|e| format!("Failed compiling tract-onnx plan: {e}"))?;
    Ok((runnable, n_fft, left_ctx, lookahead))
}

pub fn read_wav_stereo(path: &Path) -> Result<(u32, Vec<f32>, Vec<f32>), String> {
    let mut f = File::open(path).map_err(|e| format!("Cannot open wav {}: {e}", path.display()))?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes)
        .map_err(|e| format!("Failed reading wav: {e}"))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("Not a valid RIFF/WAVE file.".into());
    }
    let mut pos = 12usize;
    let mut channels = 2u16;
    let mut sample_rate = 48000u32;
    let mut bits_per_sample = 16u16;
    let mut audio_fmt = 1u16;
    let mut data_slice: Option<&[u8]> = None;

    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let sz = u32::from_le_bytes([bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]]) as usize;
        pos += 8;
        let end = (pos + sz).min(bytes.len());
        if id == b"fmt " && sz >= 16 {
            audio_fmt = u16::from_le_bytes([bytes[pos], bytes[pos + 1]]);
            channels = u16::from_le_bytes([bytes[pos + 2], bytes[pos + 3]]);
            sample_rate = u32::from_le_bytes([bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]]);
            bits_per_sample = u16::from_le_bytes([bytes[pos + 14], bytes[pos + 15]]);
        } else if id == b"data" {
            data_slice = Some(&bytes[pos..end]);
            break;
        }
        pos = end + (sz & 1);
    }

    let data = data_slice.ok_or_else(|| "WAV missing data chunk.".to_string())?;
    let ch = (channels as usize).max(1);
    let mut left = Vec::new();
    let mut right = Vec::new();

    if audio_fmt == 1 && bits_per_sample == 16 {
        let frame_bytes = ch * 2;
        let n_frames = data.len() / frame_bytes;
        left.reserve(n_frames);
        right.reserve(n_frames);
        for i in 0..n_frames {
            let off = i * frame_bytes;
            let l = i16::from_le_bytes([data[off], data[off + 1]]) as f32 / 32768.0;
            let r = if ch > 1 {
                i16::from_le_bytes([data[off + 2], data[off + 3]]) as f32 / 32768.0
            } else {
                l
            };
            left.push(l);
            right.push(r);
        }
    } else if audio_fmt == 3 && bits_per_sample == 32 {
        let frame_bytes = ch * 4;
        let n_frames = data.len() / frame_bytes;
        left.reserve(n_frames);
        right.reserve(n_frames);
        for i in 0..n_frames {
            let off = i * frame_bytes;
            let l = f32::from_le_bytes([data[off], data[off + 1], data[off + 2], data[off + 3]]);
            let r = if ch > 1 {
                f32::from_le_bytes([data[off + 4], data[off + 5], data[off + 6], data[off + 7]])
            } else {
                l
            };
            left.push(l);
            right.push(r);
        }
    } else {
        return Err(format!("Unsupported WAV format={audio_fmt} bits={bits_per_sample}"));
    }

    Ok((sample_rate, left, right))
}

pub fn make_hann_window(n: usize) -> Vec<f32> {
    (0..n)
        .map(|i| {
            let phase = (std::f32::consts::TAU * i as f32) / n as f32;
            0.5 * (1.0 - phase.cos())
        })
        .collect()
}

/// Periodic sqrt-Hann window for exact 75%-overlap (hop = n_fft / 4) COLA:
/// sum_m w[i - m * hop]^2 == 2.0 identically with zero small-denominator amplification.
pub fn make_sqrt_hann_window(n: usize) -> Vec<f32> {
    (0..n)
        .map(|i| {
            let phase = (std::f32::consts::TAU * (i as f32 + 0.5)) / n as f32;
            (0.5 * (1.0 - phase.cos())).max(0.0).sqrt()
        })
        .collect()
}

#[inline]
pub fn soft_limit(x: f32) -> f32 {
    if x > 0.92 {
        0.92 + ((x - 0.92) / 0.08).tanh() * 0.075
    } else if x < -0.92 {
        -0.92 + ((x + 0.92) / 0.08).tanh() * 0.075
    } else {
        x
    }
}

#[inline]
pub fn to_db(mean_sq: f32) -> f32 {
    if !mean_sq.is_finite() || mean_sq <= 1e-12 {
        -120.0
    } else {
        (10.0 * mean_sq.log10()).max(-120.0)
    }
}

pub struct StreamingFrame {
    pub spec_l: Vec<Complex<f32>>,
    pub spec_r: Vec<Complex<f32>>,
    pub mag_avg: Vec<f32>,
}

pub struct StreamingStemState {
    pub in_l: Vec<f32>,
    pub in_r: Vec<f32>,
    pub frames: std::collections::VecDeque<StreamingFrame>,
    pub ola_l: Vec<f32>,
    pub ola_r: Vec<f32>,
    pub out_l: std::collections::VecDeque<f32>,
    pub out_r: std::collections::VecDeque<f32>,
    pub n_fft: usize,
    pub _hop: usize,
    pub n_freq: usize,
    pub left_ctx: usize,
    pub _lookahead: usize,
    pub seeded_left: bool,
    pub warmup_emitted: usize,
}

impl StreamingStemState {
    pub fn new(n_fft: usize, hop: usize, n_freq: usize, left_ctx: usize, lookahead: usize) -> Self {
        let mut s = Self {
            in_l: Vec::with_capacity(n_fft * 4),
            in_r: Vec::with_capacity(n_fft * 4),
            frames: std::collections::VecDeque::with_capacity(left_ctx + lookahead + 32),
            ola_l: vec![0.0; n_fft],
            ola_r: vec![0.0; n_fft],
            out_l: std::collections::VecDeque::with_capacity(n_fft * 4),
            out_r: std::collections::VecDeque::with_capacity(n_fft * 4),
            n_fft,
            _hop: hop,
            n_freq,
            left_ctx,
            _lookahead: lookahead,
            seeded_left: false,
            warmup_emitted: 0,
        };
        s.seed_initial_context();
        s
    }

    pub fn seed_initial_context(&mut self) {
        self.frames.clear();
        for _ in 0..self.left_ctx {
            self.frames.push_back(StreamingFrame {
                spec_l: vec![Complex::new(0.0, 0.0); self.n_fft],
                spec_r: vec![Complex::new(0.0, 0.0); self.n_fft],
                mag_avg: vec![0.0; self.n_freq],
            });
        }
        self.seeded_left = true;
    }

    pub fn reset(&mut self) {
        self.in_l.clear();
        self.in_r.clear();
        self.ola_l.fill(0.0);
        self.ola_r.fill(0.0);
        self.out_l.clear();
        self.out_r.clear();
        self.warmup_emitted = 0;
        self.seed_initial_context();
    }
}

pub struct StemProcessor {
    plan: TypedOnnxModel,
    pub n_fft: usize,
    pub hop: usize,
    pub left_ctx: usize,
    pub lookahead: usize,
    pub n_freq: usize,
    sqrt_window: Vec<f32>,
    fft: Arc<dyn Fft<f32>>,
    ifft: Arc<dyn Fft<f32>>,
}

impl StemProcessor {
    pub fn from_model_path(path: &Path) -> Result<Self, String> {
        let (plan, n_fft, left_ctx, lookahead) = load_stems_plan(path)?;
        let hop = (n_fft / 4).max(64);
        let n_freq = n_fft / 2 + 1;
        let sqrt_window = make_sqrt_hann_window(n_fft);
        let mut planner = FftPlanner::new();
        let fft = planner.plan_fft_forward(n_fft);
        let ifft = planner.plan_fft_inverse(n_fft);
        Ok(Self {
            plan,
            n_fft,
            hop,
            left_ctx,
            lookahead,
            n_freq,
            sqrt_window,
            fft,
            ifft,
        })
    }

    pub fn new_streaming_state(&self) -> StreamingStemState {
        StreamingStemState::new(self.n_fft, self.hop, self.n_freq, self.left_ctx, self.lookahead)
    }

    pub fn algorithmic_delay_samples(&self) -> usize {
        self.n_fft.saturating_sub(self.hop) + self.lookahead * self.hop
    }

    fn compute_eq_curves(&self, params: &MixerParams, sample_rate: u32) -> [[f32; 513]; 4] {
        let sr_f = sample_rate.max(8000) as f32;
        let mut curves = [[1.0f32; 513]; 4];
        let bins = self.n_freq.min(513);
        for s in 0..4 {
            let sc = &params.stems[s];
            for b in 0..bins {
                let hz = (b as f32 * sr_f) / self.n_fft as f32;
                let w_low = if hz < 280.0 { 1.0 } else { (1.0 - (hz - 280.0) / 320.0).max(0.0) };
                let w_high = if hz > 3800.0 { ((hz - 3800.0) / 3000.0).min(1.0) } else { 0.0 };
                let w_mid = (1.0 - w_low - w_high).max(0.0);
                let db = w_low * sc.eq_low_db.clamp(-12.0, 12.0)
                    + w_mid * sc.eq_mid_db.clamp(-12.0, 12.0)
                    + w_high * sc.eq_high_db.clamp(-12.0, 12.0);
                curves[s][b] = 10.0f32.powf(db / 20.0);
            }
        }
        curves
    }

    /// Continuous sample-locked streaming separation + mix with sqrt-Hann COLA (zero edge division, zero block seams).
    /// Output length strictly equals `in_l.len().min(in_r.len())`, delayed by exactly `self.algorithmic_delay_samples()`.
    pub fn process_streaming(
        &self,
        state: &mut StreamingStemState,
        in_l: &[f32],
        in_r: &[f32],
        params: &MixerParams,
        sample_rate: u32,
    ) -> Result<(Vec<f32>, Vec<f32>, ProcessBlockStats), String> {
        let t_start = Instant::now();
        let n = in_l.len().min(in_r.len());
        if n == 0 {
            return Err("Empty audio block.".into());
        }

        state.in_l.extend_from_slice(&in_l[..n]);
        state.in_r.extend_from_slice(&in_r[..n]);

        let mut buf_l = vec![Complex::new(0.0f32, 0.0f32); self.n_fft];
        let mut buf_r = vec![Complex::new(0.0f32, 0.0f32); self.n_fft];

        while state.in_l.len() >= self.n_fft {
            for k in 0..self.n_fft {
                let w = self.sqrt_window[k];
                buf_l[k] = Complex::new(state.in_l[k] * w, 0.0);
                buf_r[k] = Complex::new(state.in_r[k] * w, 0.0);
            }
            self.fft.process(&mut buf_l);
            self.fft.process(&mut buf_r);
            let mut mag_avg = vec![0.0f32; self.n_freq];
            for b in 0..self.n_freq {
                mag_avg[b] = 0.5 * (buf_l[b].norm() + buf_r[b].norm());
            }
            state.frames.push_back(StreamingFrame {
                spec_l: buf_l.clone(),
                spec_r: buf_r.clone(),
                mag_avg,
            });
            state.in_l.drain(..self.hop);
            state.in_r.drain(..self.hop);
        }

        // How many center frames have complete [left_ctx .. idx .. lookahead] context?
        let synth_frames = state.frames.len().saturating_sub(self.left_ctx + self.lookahead);
        let any_solo = params.stems.iter().any(|s| s.solo && !s.mute);
        let mut stem_sq = [0.0f64; 4];
        let mut stem_peak = [0.0f32; 4];

        if synth_frames > 0 {
            let t_in = synth_frames + self.left_ctx + self.lookahead;
            let mut mag_input = vec![0.0f32; self.n_freq * t_in];
            for t in 0..t_in {
                let frame = &state.frames[t];
                for b in 0..self.n_freq {
                    mag_input[b * t_in + t] = frame.mag_avg[b];
                }
            }

            let input_tensor = tract_ndarray::Array3::from_shape_vec((1, self.n_freq, t_in), mag_input)
                .map_err(|e| format!("Streaming shape error: {e}"))?
                .into_tensor();

            let outputs = self
                .plan
                .run(tvec!(input_tensor.into()))
                .map_err(|e| format!("Streaming inference failure: {e}"))?;

            let mask_view = outputs[0]
                .to_plain_array_view::<f32>()
                .map_err(|e| format!("Output tensor type error: {e}"))?;
            let mask_shape = mask_view.shape();
            if mask_shape.len() != 4 || mask_shape[1] != 4 || mask_shape[2] != self.n_freq || mask_shape[3] < synth_frames {
                return Err(format!("Unexpected mask output shape: {:?}", mask_shape));
            }

            let eq_curves = self.compute_eq_curves(params, sample_rate);
            // sqrt-Hann 75% overlap constant COLA sum(w^2) == 2.0 -> total IFFT normalization = 1 / (2 * n_fft)
            let synth_scale = 1.0 / (2.0 * self.n_fft as f32);

            let mut eff_gains = [0.0f32; 4];
            let mut pan_ls = [1.0f32; 4];
            let mut pan_rs = [1.0f32; 4];
            let mut widths = [1.0f32; 4];
            for s in 0..4 {
                let sc = &params.stems[s];
                let active = !sc.mute && (!any_solo || sc.solo);
                eff_gains[s] = if active {
                    sc.gain.clamp(0.0, 2.0) * (1.0 - 0.35 * sc.distance.clamp(0.0, 1.0))
                } else {
                    0.0
                };
                let pan_total = (sc.pan + (sc.azimuth_deg / 90.0) * 0.55).clamp(-1.0, 1.0);
                pan_ls[s] = if pan_total > 0.0 { 1.0 - 0.65 * pan_total } else { 1.0 };
                pan_rs[s] = if pan_total < 0.0 { 1.0 + 0.65 * pan_total } else { 1.0 };
                widths[s] = sc.width.clamp(0.0, 2.0) * (1.0 - 0.25 * sc.distance.clamp(0.0, 1.0));
            }

            let mut ifft_l = vec![Complex::new(0.0f32, 0.0f32); self.n_fft];
            let mut ifft_r = vec![Complex::new(0.0f32, 0.0f32); self.n_fft];
            let mut tmp_stem_l = vec![0.0f32; self.n_fft];
            let mut tmp_stem_r = vec![0.0f32; self.n_fft];

            for f_idx in 0..synth_frames {
                let frame = &state.frames[self.left_ctx + f_idx];
                // Accumulate all 4 weighted stems cleanly per frame into continuous OLA tail
                for s in 0..4 {
                    let g = eff_gains[s];
                    let pl = pan_ls[s];
                    let pr = pan_rs[s];
                    let w_ms = widths[s];

                    let m0 = mask_view[[0, s, 0, f_idx]] * eq_curves[s][0];
                    ifft_l[0] = frame.spec_l[0] * m0;
                    ifft_r[0] = frame.spec_r[0] * m0;
                    for b in 1..(self.n_freq - 1) {
                        let m = mask_view[[0, s, b, f_idx]] * eq_curves[s][b];
                        let vl = frame.spec_l[b] * m;
                        let vr = frame.spec_r[b] * m;
                        ifft_l[b] = vl;
                        ifft_r[b] = vr;
                        ifft_l[self.n_fft - b] = vl.conj();
                        ifft_r[self.n_fft - b] = vr.conj();
                    }
                    let nyq = self.n_freq - 1;
                    let m_nyq = mask_view[[0, s, nyq, f_idx]] * eq_curves[s][nyq];
                    ifft_l[nyq] = frame.spec_l[nyq] * m_nyq;
                    ifft_r[nyq] = frame.spec_r[nyq] * m_nyq;

                    self.ifft.process(&mut ifft_l);
                    self.ifft.process(&mut ifft_r);

                    for k in 0..self.n_fft {
                        let syn = self.sqrt_window[k] * synth_scale;
                        let rl = ifft_l[k].re * syn;
                        let rr = ifft_r[k].re * syn;
                        let mid = 0.5 * (rl + rr);
                        let side = 0.5 * (rl - rr) * w_ms;
                        let sl = (mid + side) * g * pl;
                        let sr_v = (mid - side) * g * pr;
                        tmp_stem_l[k] = sl;
                        tmp_stem_r[k] = sr_v;
                        if k < self.hop {
                            stem_sq[s] += 0.5 * ((sl as f64) * (sl as f64) + (sr_v as f64) * (sr_v as f64));
                            let pk = sl.abs().max(sr_v.abs());
                            if pk > stem_peak[s] {
                                stem_peak[s] = pk;
                            }
                        }
                        state.ola_l[k] += sl;
                        state.ola_r[k] += sr_v;
                    }
                }

                // Emit completed front hop into continuous output queue and shift OLA buffer left by hop
                for k in 0..self.hop {
                    state.out_l.push_back(state.ola_l[k]);
                    state.out_r.push_back(state.ola_r[k]);
                }
                let rem = self.n_fft - self.hop;
                state.ola_l.copy_within(self.hop..self.n_fft, 0);
                state.ola_r.copy_within(self.hop..self.n_fft, 0);
                state.ola_l[rem..self.n_fft].fill(0.0);
                state.ola_r[rem..self.n_fft].fill(0.0);
            }

            // Advance frame history while preserving exact `left_ctx` past frames + `lookahead` pending frames
            state.frames.drain(..synth_frames);
        }

        // Pull exact `n` samples, prepending leading warmup zeros only up to algorithmic_delay_samples
        // so chunk k's sample j maps deterministically to input sample (global_idx - algo_delay)!
        let target_delay = self.algorithmic_delay_samples();
        let mut out_l = Vec::with_capacity(n);
        let mut out_r = Vec::with_capacity(n);
        if state.out_l.len() < n {
            let need_zeros = (n - state.out_l.len()).min(target_delay.saturating_sub(state.warmup_emitted));
            for _ in 0..need_zeros {
                out_l.push(0.0);
                out_r.push(0.0);
            }
            state.warmup_emitted += need_zeros;
        }
        while out_l.len() < n {
            out_l.push(state.out_l.pop_front().unwrap_or(0.0));
            out_r.push(state.out_r.pop_front().unwrap_or(0.0));
        }

        let mg = params.output_gain.clamp(0.0, 2.0);
        if params.ab_bypass {
            // Note: worker A/B bypass applies only when requested synchronously; real-time A/B crossfade happens sample-locked in the AudioWorklet
            out_l.copy_from_slice(&in_l[..n]);
            out_r.copy_from_slice(&in_r[..n]);
        } else {
            for i in 0..n {
                let vl = out_l[i] * mg;
                let vr = out_r[i] * mg;
                out_l[i] = if params.soft_limiter { soft_limit(vl) } else { vl.clamp(-1.0, 1.0) };
                out_r[i] = if params.soft_limiter { soft_limit(vr) } else { vr.clamp(-1.0, 1.0) };
            }
        }

        let stem_names = ["vocals", "drums", "bass", "other"];
        let norm_samples = (synth_frames * self.hop).max(1) as f64;
        let meters = (0..4)
            .map(|s| StemMeter {
                name: stem_names[s].to_string(),
                rms_db: to_db((stem_sq[s] / norm_samples) as f32),
                peak_db: to_db(stem_peak[s] * stem_peak[s]),
            })
            .collect();

        let mut out_sq = 0.0f64;
        let mut out_pk = 0.0f32;
        for i in 0..n {
            out_sq += 0.5 * ((out_l[i] as f64) * (out_l[i] as f64) + (out_r[i] as f64) * (out_r[i] as f64));
            let pk = out_l[i].abs().max(out_r[i].abs());
            if pk > out_pk {
                out_pk = pk;
            }
        }

        let inference_ms = t_start.elapsed().as_secs_f64() * 1000.0;
        let audio_ms = (n as f64 / sample_rate.max(8000) as f64) * 1000.0;
        let rtf = if audio_ms > 0.0 { inference_ms / audio_ms } else { 0.0 };

        Ok((
            out_l,
            out_r,
            ProcessBlockStats {
                inference_ms,
                rtf,
                stem_meters: meters,
                output_rms_db: to_db((out_sq / n as f64) as f32),
                output_peak_db: to_db(out_pk * out_pk),
                spatial_telemetry: None,
            },
        ))
    }

    /// Separate a complete stereo audio buffer using reflect-padded sqrt-Hann COLA (constant 2.0 normalization, zero edge spikes).
    pub fn separate_and_mix(
        &self,
        in_l: &[f32],
        in_r: &[f32],
        params: &MixerParams,
        sample_rate: u32,
    ) -> Result<(Vec<f32>, Vec<f32>, [Vec<f32>; 4], [Vec<f32>; 4], ProcessBlockStats), String> {
        let t_start = Instant::now();
        let n = in_l.len().min(in_r.len());
        if n < self.n_fft {
            return Err(format!("Block length {n} shorter than n_fft {}", self.n_fft));
        }

        // Reflect-pad both ends by n_fft so every original sample [0..n) receives all 4 overlapping COLA frames cleanly
        let pad = self.n_fft;
        let total_len = n + 2 * pad;
        let rem = (total_len - self.n_fft) % self.hop;
        let tail_pad = if rem == 0 { 0 } else { self.hop - rem };
        let work_len = total_len + tail_pad;

        let mut p_l = vec![0.0f32; work_len];
        let mut p_r = vec![0.0f32; work_len];
        for i in 0..pad {
            let src_idx = (pad - 1 - i).min(n - 1);
            p_l[i] = in_l[src_idx];
            p_r[i] = in_r[src_idx];
        }
        p_l[pad..pad + n].copy_from_slice(&in_l[..n]);
        p_r[pad..pad + n].copy_from_slice(&in_r[..n]);
        for i in 0..(pad + tail_pad) {
            let src_idx = n.saturating_sub(1 + (i % n.max(1)));
            p_l[pad + n + i] = in_l[src_idx];
            p_r[pad + n + i] = in_r[src_idx];
        }

        let num_frames = (work_len - self.n_fft) / self.hop + 1;
        let ctx_frames = self.left_ctx + self.lookahead;
        let t_in = num_frames + ctx_frames;

        let mut mono_spec_l = Vec::with_capacity(num_frames * self.n_fft);
        let mut mono_spec_r = Vec::with_capacity(num_frames * self.n_fft);
        let mut mag_input = vec![0.0f32; self.n_freq * t_in];
        let mut buf_l = vec![Complex::new(0.0f32, 0.0f32); self.n_fft];
        let mut buf_r = vec![Complex::new(0.0f32, 0.0f32); self.n_fft];

        for f_idx in 0..num_frames {
            let off = f_idx * self.hop;
            for k in 0..self.n_fft {
                let w = self.sqrt_window[k];
                buf_l[k] = Complex::new(p_l[off + k] * w, 0.0);
                buf_r[k] = Complex::new(p_r[off + k] * w, 0.0);
            }
            self.fft.process(&mut buf_l);
            self.fft.process(&mut buf_r);
            mono_spec_l.extend_from_slice(&buf_l);
            mono_spec_r.extend_from_slice(&buf_r);

            let dst_t = self.left_ctx + f_idx;
            for b in 0..self.n_freq {
                let mag_avg = 0.5 * (buf_l[b].norm() + buf_r[b].norm());
                mag_input[b * t_in + dst_t] = mag_avg;
            }
        }

        if num_frames > 0 {
            for b in 0..self.n_freq {
                let first_val = mag_input[b * t_in + self.left_ctx];
                for c in 0..self.left_ctx {
                    mag_input[b * t_in + c] = first_val;
                }
                let last_val = mag_input[b * t_in + self.left_ctx + num_frames - 1];
                for c in 0..self.lookahead {
                    mag_input[b * t_in + self.left_ctx + num_frames + c] = last_val;
                }
            }
        }

        let input_tensor = tract_ndarray::Array3::from_shape_vec((1, self.n_freq, t_in), mag_input)
            .map_err(|e| format!("Shape error: {e}"))?
            .into_tensor();

        let outputs = self
            .plan
            .run(tvec!(input_tensor.into()))
            .map_err(|e| format!("Inference failure: {e}"))?;

        let mask_view = outputs[0]
            .to_plain_array_view::<f32>()
            .map_err(|e| format!("Output tensor type error: {e}"))?;
        let mask_shape = mask_view.shape();
        if mask_shape.len() != 4 || mask_shape[1] != 4 || mask_shape[2] != self.n_freq || mask_shape[3] < num_frames {
            return Err(format!("Unexpected mask output shape: {:?}", mask_shape));
        }

        let any_solo = params.stems.iter().any(|s| s.solo && !s.mute);
        let sr_f = sample_rate.max(8000) as f32;
        let synth_scale = 1.0 / (2.0 * self.n_fft as f32);

        let mut full_stems_l = [vec![0.0f32; work_len], vec![0.0f32; work_len], vec![0.0f32; work_len], vec![0.0f32; work_len]];
        let mut full_stems_r = [vec![0.0f32; work_len], vec![0.0f32; work_len], vec![0.0f32; work_len], vec![0.0f32; work_len]];

        let mut ifft_l = vec![Complex::new(0.0f32, 0.0f32); self.n_fft];
        let mut ifft_r = vec![Complex::new(0.0f32, 0.0f32); self.n_fft];
        let eq_curves = self.compute_eq_curves(params, sample_rate);

        for s in 0..4 {
            for f_idx in 0..num_frames {
                let spec_off = f_idx * self.n_fft;
                ifft_l[0] = mono_spec_l[spec_off] * mask_view[[0, s, 0, f_idx]] * eq_curves[s][0];
                ifft_r[0] = mono_spec_r[spec_off] * mask_view[[0, s, 0, f_idx]] * eq_curves[s][0];
                for b in 1..(self.n_freq - 1) {
                    let m = mask_view[[0, s, b, f_idx]] * eq_curves[s][b];
                    let vl = mono_spec_l[spec_off + b] * m;
                    let vr = mono_spec_r[spec_off + b] * m;
                    ifft_l[b] = vl;
                    ifft_r[b] = vr;
                    ifft_l[self.n_fft - b] = vl.conj();
                    ifft_r[self.n_fft - b] = vr.conj();
                }
                let nyq = self.n_freq - 1;
                let m_nyq = mask_view[[0, s, nyq, f_idx]] * eq_curves[s][nyq];
                ifft_l[nyq] = mono_spec_l[spec_off + nyq] * m_nyq;
                ifft_r[nyq] = mono_spec_r[spec_off + nyq] * m_nyq;

                self.ifft.process(&mut ifft_l);
                self.ifft.process(&mut ifft_r);

                let off = f_idx * self.hop;
                for k in 0..self.n_fft {
                    let syn = self.sqrt_window[k] * synth_scale;
                    full_stems_l[s][off + k] += ifft_l[k].re * syn;
                    full_stems_r[s][off + k] += ifft_r[k].re * syn;
                }
            }
        }

        let stem_names = ["vocals", "drums", "bass", "other"];
        let mut stems_l = [vec![0.0f32; n], vec![0.0f32; n], vec![0.0f32; n], vec![0.0f32; n]];
        let mut stems_r = [vec![0.0f32; n], vec![0.0f32; n], vec![0.0f32; n], vec![0.0f32; n]];
        let mut out_l = vec![0.0f32; n];
        let mut out_r = vec![0.0f32; n];
        let mut meters = Vec::with_capacity(4);

        for s in 0..4 {
            let sc = &params.stems[s];
            let active = !sc.mute && (!any_solo || sc.solo);
            let eff_gain = if active {
                sc.gain.clamp(0.0, 2.0) * (1.0 - 0.35 * sc.distance.clamp(0.0, 1.0))
            } else {
                0.0
            };
            let pan_total = (sc.pan + (sc.azimuth_deg / 90.0) * 0.55).clamp(-1.0, 1.0);
            let pan_l = if pan_total > 0.0 { 1.0 - 0.65 * pan_total } else { 1.0 };
            let pan_r = if pan_total < 0.0 { 1.0 + 0.65 * pan_total } else { 1.0 };
            let width = sc.width.clamp(0.0, 2.0) * (1.0 - 0.25 * sc.distance.clamp(0.0, 1.0));

            let mut sum_sq = 0.0f64;
            let mut peak = 0.0f32;
            for i in 0..n {
                let raw_l = full_stems_l[s][pad + i];
                let raw_r = full_stems_r[s][pad + i];
                let mid = 0.5 * (raw_l + raw_r);
                let side = 0.5 * (raw_l - raw_r) * width;
                let sl = (mid + side) * eff_gain * pan_l;
                let sr_v = (mid - side) * eff_gain * pan_r;
                stems_l[s][i] = sl;
                stems_r[s][i] = sr_v;
                sum_sq += 0.5 * ((sl as f64) * (sl as f64) + (sr_v as f64) * (sr_v as f64));
                let pk = sl.abs().max(sr_v.abs());
                if pk > peak {
                    peak = pk;
                }
                if !params.ab_bypass {
                    out_l[i] += sl;
                    out_r[i] += sr_v;
                }
            }
            meters.push(StemMeter {
                name: stem_names[s].to_string(),
                rms_db: to_db((sum_sq / n as f64) as f32),
                peak_db: to_db(peak * peak),
            });
        }

        if params.ab_bypass {
            out_l.copy_from_slice(&in_l[..n]);
            out_r.copy_from_slice(&in_r[..n]);
        } else {
            let mg = params.output_gain.clamp(0.0, 2.0);
            for i in 0..n {
                let vl = out_l[i] * mg;
                let vr = out_r[i] * mg;
                out_l[i] = if params.soft_limiter { soft_limit(vl) } else { vl.clamp(-1.0, 1.0) };
                out_r[i] = if params.soft_limiter { soft_limit(vr) } else { vr.clamp(-1.0, 1.0) };
            }
        }

        let mut out_sq = 0.0f64;
        let mut out_pk = 0.0f32;
        for i in 0..n {
            out_sq += 0.5 * ((out_l[i] as f64) * (out_l[i] as f64) + (out_r[i] as f64) * (out_r[i] as f64));
            let pk = out_l[i].abs().max(out_r[i].abs());
            if pk > out_pk {
                out_pk = pk;
            }
        }

        let inference_ms = t_start.elapsed().as_secs_f64() * 1000.0;
        let audio_ms = (n as f64 / sr_f as f64) * 1000.0;
        let rtf = if audio_ms > 0.0 { inference_ms / audio_ms } else { 0.0 };

        Ok((
            out_l,
            out_r,
            stems_l,
            stems_r,
            ProcessBlockStats {
                inference_ms,
                rtf,
                stem_meters: meters,
                output_rms_db: to_db((out_sq / n as f64) as f32),
                output_peak_db: to_db(out_pk * out_pk),
                spatial_telemetry: None,
            },
        ))
    }
}

pub fn compute_sdr_db(ref_sig: &[f32], est_sig: &[f32]) -> (f32, f32) {
    let n = ref_sig.len().min(est_sig.len());
    if n == 0 {
        return (-60.0, -60.0);
    }
    let mut ref_sq = 0.0f64;
    let mut err_sq = 0.0f64;
    let mut dot = 0.0f64;
    for i in 0..n {
        let r = ref_sig[i] as f64;
        let e = est_sig[i] as f64;
        ref_sq += r * r;
        dot += e * r;
        let d = r - e;
        err_sq += d * d;
    }
    if ref_sq <= 1e-12 {
        return (0.0, 0.0);
    }
    let sdr = 10.0 * ((ref_sq + 1e-12) / (err_sq + 1e-12)).log10();
    let alpha = dot / (ref_sq + 1e-12);
    let mut s_tar_sq = 0.0f64;
    let mut e_noise_sq = 0.0f64;
    for i in 0..n {
        let s_tar = alpha * (ref_sig[i] as f64);
        let e_n = (est_sig[i] as f64) - s_tar;
        s_tar_sq += s_tar * s_tar;
        e_noise_sq += e_n * e_n;
    }
    let si_sdr = 10.0 * ((s_tar_sq + 1e-12) / (e_noise_sq + 1e-12)).log10();
    (sdr as f32, si_sdr as f32)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StemBenchmarkReport {
    pub ok: bool,
    pub model_path: String,
    pub n_fft: usize,
    pub hop: usize,
    pub algorithmic_latency_ms: f64,
    pub inference_ms: f64,
    pub audio_duration_ms: f64,
    pub rtf: f64,
    pub unity_reconstruction_error_db: f32,
    pub stems: Vec<StemBenchmarkMetric>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StemBenchmarkMetric {
    pub stem: String,
    pub sdr_db: f32,
    pub si_sdr_db: f32,
    pub residual_leakage_db: f32,
}

pub fn benchmark_stems_fixture(model_path: &Path, fixture_dir: &Path) -> Result<StemBenchmarkReport, String> {
    let proc = StemProcessor::from_model_path(model_path)?;
    let (sr, mix_l, mix_r) = read_wav_stereo(&fixture_dir.join("mixture.wav"))?;
    let (_, vox_l, _) = read_wav_stereo(&fixture_dir.join("vocals.wav"))?;
    let (_, drm_l, _) = read_wav_stereo(&fixture_dir.join("drums.wav"))?;
    let (_, bas_l, _) = read_wav_stereo(&fixture_dir.join("bass.wav"))?;
    let (_, oth_l, _) = read_wav_stereo(&fixture_dir.join("other.wav"))?;

    let params = MixerParams::default();
    let (out_l, _out_r, stems_l, _stems_r, stats) =
        proc.separate_and_mix(&mix_l, &mix_r, &params, sr)?;

    // Exclude edge COLA half-window (proc.n_fft samples at very start/end) from steady-state metric
    let trim = proc.n_fft.min(mix_l.len() / 8);
    let end = mix_l.len().saturating_sub(trim);

    let mut mix_sq = 0.0f64;
    let mut err_sq = 0.0f64;
    for i in trim..end {
        let m = mix_l[i] as f64;
        let d = m - out_l[i] as f64;
        mix_sq += m * m;
        err_sq += d * d;
    }
    let recon_err_db = (10.0 * ((err_sq + 1e-12) / (mix_sq + 1e-12)).log10()) as f32;

    let refs = [
        ("vocals", &vox_l[trim..end]),
        ("drums", &drm_l[trim..end]),
        ("bass", &bas_l[trim..end]),
        ("other", &oth_l[trim..end]),
    ];
    let mut stem_metrics = Vec::with_capacity(4);
    for (idx, (name, ref_slice)) in refs.iter().enumerate() {
        let est_slice = &stems_l[idx][trim..end];
        let (sdr_db, si_sdr_db) = compute_sdr_db(ref_slice, est_slice);
        // Estimate non-target energy in est_slice during quiet reference frames or residual correlation
        let mut sig_sq = 0.0f64;
        let mut res_sq = 0.0f64;
        for j in 0..ref_slice.len() {
            sig_sq += (ref_slice[j] as f64) * (ref_slice[j] as f64);
            let diff = est_slice[j] as f64 - ref_slice[j] as f64;
            res_sq += diff * diff;
        }
        let leakage_db = (10.0 * ((res_sq + 1e-12) / (sig_sq + 1e-12)).log10()) as f32;
        stem_metrics.push(StemBenchmarkMetric {
            stem: (*name).to_string(),
            sdr_db,
            si_sdr_db,
            residual_leakage_db: leakage_db,
        });
    }

    let audio_ms = (mix_l.len() as f64 / sr as f64) * 1000.0;
    let algo_latency_ms = ((proc.n_fft + proc.lookahead * proc.hop) as f64 / sr as f64) * 1000.0;

    Ok(StemBenchmarkReport {
        ok: true,
        model_path: model_path.to_string_lossy().to_string(),
        n_fft: proc.n_fft,
        hop: proc.hop,
        algorithmic_latency_ms: (algo_latency_ms * 100.0).round() / 100.0,
        inference_ms: (stats.inference_ms * 100.0).round() / 100.0,
        audio_duration_ms: (audio_ms * 100.0).round() / 100.0,
        rtf: (stats.rtf * 10000.0).round() / 10000.0,
        unity_reconstruction_error_db: recon_err_db,
        stems: stem_metrics,
    })
}
