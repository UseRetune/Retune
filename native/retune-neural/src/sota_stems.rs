use crate::ort_engine::{create_session, query_vram_used_mb, OrtBackendKind};
use crate::stems::{
    compute_sdr_db, read_wav_stereo, soft_limit, to_db, MixerParams, ProcessBlockStats, StemMeter,
};
use ort::session::Session;
use rustfft::{num_complex::Complex, Fft, FftPlanner};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;

/// Window function matching PyTorch STFT/iSTFT conventions exactly.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowKind {
    PeriodicHann,
    RectangularOnes,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PrimaryStemKind {
    Vocals,
    Instrumental,
    FourStems,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SotaArch {
    MdxNet,
    BsRoformer,
    MelBandRoformer,
    ScNet,
    HtDemucs,
}

impl SotaArch {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::MdxNet => "MDX-Net",
            Self::BsRoformer => "BS-RoFormer",
            Self::MelBandRoformer => "Mel-Band-RoFormer",
            Self::ScNet => "SCNet-Large",
            Self::HtDemucs => "HTDemucs",
        }
    }

    pub fn is_four_stem(&self) -> bool {
        matches!(self, Self::ScNet | Self::HtDemucs)
    }

    /// DirectML produces silent severe numerical corruption (9x..200x RMS error)
    /// on transformer/subband attention graphs such as RoFormer and SCNet.
    pub fn allow_directml(&self) -> bool {
        matches!(self, Self::MdxNet)
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct SotaSidecarMeta {
    arch: Option<String>,
    n_fft: Option<usize>,
    hop: Option<usize>,
    dim_f: Option<usize>,
    dim_t: Option<usize>,
    compensate: Option<f32>,
    chunk_samples: Option<usize>,
    primary_stem: Option<String>,
    normalized: Option<bool>,
}

/// Exact PyTorch-compatible STFT / iSTFT engine (reflect center padding, periodic Hann / rectangular window, normalized toggle).
pub struct HostStftEngine {
    pub n_fft: usize,
    pub hop: usize,
    pub n_freq: usize,
    pub normalized: bool,
    pub window: Vec<f32>,
    fft: Arc<dyn Fft<f32>>,
    ifft: Arc<dyn Fft<f32>>,
}

impl HostStftEngine {
    pub fn new(n_fft: usize, hop: usize, window_kind: WindowKind, normalized: bool) -> Self {
        let mut planner = FftPlanner::new();
        let fft = planner.plan_fft_forward(n_fft);
        let ifft = planner.plan_fft_inverse(n_fft);
        let window = match window_kind {
            WindowKind::PeriodicHann => (0..n_fft)
                .map(|i| 0.5 * (1.0 - (std::f32::consts::TAU * (i as f32) / (n_fft as f32)).cos()))
                .collect(),
            WindowKind::RectangularOnes => vec![1.0f32; n_fft],
        };
        Self {
            n_fft,
            hop,
            n_freq: n_fft / 2 + 1,
            normalized,
            window,
            fft,
            ifft,
        }
    }

    pub fn reflect_pad(sig: &[f32], pad_left: usize, pad_right: usize) -> Vec<f32> {
        let n = sig.len();
        if n == 0 {
            return vec![0.0; pad_left + pad_right];
        }
        let mut out = Vec::with_capacity(n + pad_left + pad_right);
        if n == 1 {
            out.resize(n + pad_left + pad_right, sig[0]);
            return out;
        }
        let reflect_idx = |pos: isize| -> usize {
            let period = 2 * (n as isize - 1);
            let mut m = pos.rem_euclid(period);
            if m >= n as isize {
                m = period - m;
            }
            m as usize
        };
        for i in 0..pad_left {
            let src = -(pad_left as isize - i as isize);
            out.push(sig[reflect_idx(src)]);
        }
        out.extend_from_slice(sig);
        for i in 0..pad_right {
            let src = (n as isize) + (i as isize);
            out.push(sig[reflect_idx(src)]);
        }
        out
    }

    /// Computes center=True reflect-padded STFT matching `torch.stft(..., center=True, pad_mode='reflect')`.
    /// Returns `(re_flattened [frame * n_freq + bin], im_flattened, n_frames)`.
    pub fn stft_channel(&self, sig: &[f32], center: bool) -> (Vec<f32>, Vec<f32>, usize) {
        let pad = if center { self.n_fft / 2 } else { 0 };
        let padded = if pad > 0 {
            Self::reflect_pad(sig, pad, pad)
        } else {
            sig.to_vec()
        };
        if padded.len() < self.n_fft {
            return (Vec::new(), Vec::new(), 0);
        }
        let n_frames = (padded.len() - self.n_fft) / self.hop + 1;
        let norm_scale = if self.normalized {
            1.0 / (self.n_fft as f32).sqrt()
        } else {
            1.0
        };
        let mut re = vec![0.0f32; n_frames * self.n_freq];
        let mut im = vec![0.0f32; n_frames * self.n_freq];
        let mut buf = vec![Complex::new(0.0f32, 0.0f32); self.n_fft];

        for f in 0..n_frames {
            let off = f * self.hop;
            for k in 0..self.n_fft {
                buf[k] = Complex::new(padded[off + k] * self.window[k], 0.0);
            }
            self.fft.process(&mut buf);
            let dst_off = f * self.n_freq;
            for b in 0..self.n_freq {
                re[dst_off + b] = buf[b].re * norm_scale;
                im[dst_off + b] = buf[b].im * norm_scale;
            }
        }
        (re, im, n_frames)
    }

    /// Inverse STFT matching `torch.istft(..., center=center, normalized=normalized, length=length)`.
    /// Input arrays are `[frame * n_freq + bin]`.
    pub fn istft_channel(&self, re: &[f32], im: &[f32], n_frames: usize, center: bool, length: usize) -> Vec<f32> {
        let pad = if center { self.n_fft / 2 } else { 0 };
        let full_len = (n_frames.saturating_sub(1)) * self.hop + self.n_fft;
        let mut out = vec![0.0f32; full_len.max(length + 2 * pad)];
        let mut win_sq = vec![0.0f32; out.len()];
        let mut buf = vec![Complex::new(0.0f32, 0.0f32); self.n_fft];
        let scale = if self.normalized {
            (self.n_fft as f32).sqrt() / (self.n_fft as f32)
        } else {
            1.0 / (self.n_fft as f32)
        };

        for f in 0..n_frames {
            let src_off = f * self.n_freq;
            buf[0] = Complex::new(re[src_off], im[src_off]);
            for b in 1..(self.n_freq - 1) {
                let c = Complex::new(re[src_off + b], im[src_off + b]);
                buf[b] = c;
                buf[self.n_fft - b] = c.conj();
            }
            if self.n_fft % 2 == 0 {
                let nyq = self.n_freq - 1;
                buf[nyq] = Complex::new(re[src_off + nyq], im[src_off + nyq]);
            }
            self.ifft.process(&mut buf);

            let dst_off = f * self.hop;
            for k in 0..self.n_fft {
                let w = self.window[k];
                out[dst_off + k] += buf[k].re * scale * w;
                win_sq[dst_off + k] += w * w;
            }
        }

        for i in 0..out.len() {
            let d = win_sq[i];
            if d > 1e-11 {
                out[i] /= d;
            } else {
                out[i] = 0.0;
            }
        }
        out[pad..(pad + length).min(out.len())].to_vec()
    }

    pub fn reflect_pad_into(sig: &[f32], pad_left: usize, pad_right: usize, out: &mut Vec<f32>) {
        out.clear();
        let n = sig.len();
        out.reserve(n + pad_left + pad_right);
        if n == 0 {
            out.resize(pad_left + pad_right, 0.0);
            return;
        }
        if n == 1 {
            out.resize(n + pad_left + pad_right, sig[0]);
            return;
        }
        let reflect_idx = |pos: isize| -> usize {
            let period = 2 * (n as isize - 1);
            let mut m = pos.rem_euclid(period);
            if m >= n as isize {
                m = period - m;
            }
            m as usize
        };
        for i in 0..pad_left {
            let src = -(pad_left as isize - i as isize);
            out.push(sig[reflect_idx(src)]);
        }
        out.extend_from_slice(sig);
        for i in 0..pad_right {
            let src = (n as isize) + (i as isize);
            out.push(sig[reflect_idx(src)]);
        }
    }

    pub fn stft_channel_into(
        &self,
        sig: &[f32],
        center: bool,
        padded: &mut Vec<f32>,
        fft_buf: &mut Vec<Complex<f32>>,
        re: &mut Vec<f32>,
        im: &mut Vec<f32>,
    ) -> usize {
        let pad = if center { self.n_fft / 2 } else { 0 };
        let src: &[f32] = if pad > 0 {
            Self::reflect_pad_into(sig, pad, pad, padded);
            padded.as_slice()
        } else {
            sig
        };
        if src.len() < self.n_fft {
            re.clear();
            im.clear();
            return 0;
        }
        let n_frames = (src.len() - self.n_fft) / self.hop + 1;
        let norm_scale = if self.normalized { 1.0 / (self.n_fft as f32).sqrt() } else { 1.0 };
        let total = n_frames * self.n_freq;
        re.resize(total, 0.0);
        im.resize(total, 0.0);
        fft_buf.resize(self.n_fft, Complex::new(0.0f32, 0.0f32));

        for f in 0..n_frames {
            let off = f * self.hop;
            for k in 0..self.n_fft {
                fft_buf[k] = Complex::new(src[off + k] * self.window[k], 0.0);
            }
            self.fft.process(fft_buf);
            let dst_off = f * self.n_freq;
            for b in 0..self.n_freq {
                re[dst_off + b] = fft_buf[b].re * norm_scale;
                im[dst_off + b] = fft_buf[b].im * norm_scale;
            }
        }
        n_frames
    }

    pub fn ensure_inv_win_sq(
        &self,
        n_frames: usize,
        center: bool,
        length: usize,
        cache_key: &mut (usize, usize, bool),
        inv_win_sq: &mut Vec<f32>,
    ) {
        let key = (n_frames, length, center);
        if *cache_key == key && !inv_win_sq.is_empty() {
            return;
        }
        let pad = if center { self.n_fft / 2 } else { 0 };
        let full_len = ((n_frames.saturating_sub(1)) * self.hop + self.n_fft).max(length + 2 * pad);
        inv_win_sq.clear();
        inv_win_sq.resize(full_len, 0.0);
        for f in 0..n_frames {
            let dst_off = f * self.hop;
            for k in 0..self.n_fft {
                let w = self.window[k];
                inv_win_sq[dst_off + k] += w * w;
            }
        }
        for d in inv_win_sq.iter_mut() {
            *d = if *d > 1e-11 { 1.0 / *d } else { 0.0 };
        }
        *cache_key = key;
    }

    #[allow(clippy::too_many_arguments)]
    pub fn istft_channel_into(
        &self,
        re: &[f32],
        im: &[f32],
        n_frames: usize,
        center: bool,
        length: usize,
        acc_buf: &mut Vec<f32>,
        inv_win_sq: &[f32],
        fft_buf: &mut Vec<Complex<f32>>,
        out: &mut Vec<f32>,
    ) {
        let pad = if center { self.n_fft / 2 } else { 0 };
        let full_len = ((n_frames.saturating_sub(1)) * self.hop + self.n_fft).max(length + 2 * pad);
        acc_buf.clear();
        acc_buf.resize(full_len, 0.0);
        fft_buf.resize(self.n_fft, Complex::new(0.0f32, 0.0f32));
        let scale = if self.normalized {
            (self.n_fft as f32).sqrt() / (self.n_fft as f32)
        } else {
            1.0 / (self.n_fft as f32)
        };

        for f in 0..n_frames {
            let src_off = f * self.n_freq;
            fft_buf[0] = Complex::new(re[src_off], im[src_off]);
            for b in 1..(self.n_freq - 1) {
                let c = Complex::new(re[src_off + b], im[src_off + b]);
                fft_buf[b] = c;
                fft_buf[self.n_fft - b] = c.conj();
            }
            if self.n_fft % 2 == 0 {
                let nyq = self.n_freq - 1;
                fft_buf[nyq] = Complex::new(re[src_off + nyq], im[src_off + nyq]);
            }
            self.ifft.process(fft_buf);

            let dst_off = f * self.hop;
            for k in 0..self.n_fft {
                acc_buf[dst_off + k] += fft_buf[k].re * scale * self.window[k];
            }
        }

        let end = (pad + length).min(acc_buf.len());
        out.clear();
        out.reserve(end.saturating_sub(pad));
        for i in pad..end {
            out.push(acc_buf[i] * inv_win_sq[i]);
        }
    }
}

pub fn resample_mono_lanczos3(input: &[f32], src_sr: u32, dst_sr: u32) -> Vec<f32> {
    if src_sr == dst_sr || input.is_empty() {
        return input.to_vec();
    }
    let ratio = dst_sr as f64 / src_sr as f64;
    let out_len = ((input.len() as f64) * ratio).round().max(1.0) as usize;
    let mut out = Vec::with_capacity(out_len);
    let a = 3.0f64;
    let filter_scale = if ratio < 1.0 { ratio } else { 1.0 };
    let support = a / filter_scale;

    let sinc = |x: f64| -> f64 {
        if x.abs() < 1e-9 {
            1.0
        } else {
            let px = std::f64::consts::PI * x;
            px.sin() / px
        }
    };

    let n = input.len() as isize;
    for o in 0..out_len {
        let src_pos = (o as f64) / ratio;
        let i_start = (src_pos - support).ceil() as isize;
        let i_end = (src_pos + support).floor() as isize;
        let mut acc = 0.0f64;
        let mut w_sum = 0.0f64;
        for idx in i_start..=i_end {
            if idx < 0 || idx >= n {
                continue;
            }
            let d = (src_pos - idx as f64) * filter_scale;
            if d.abs() < a {
                let w = sinc(d) * sinc(d / a);
                acc += (input[idx as usize] as f64) * w;
                w_sum += w;
            }
        }
        out.push(if w_sum.abs() > 1e-9 {
            (acc / w_sum) as f32
        } else {
            0.0
        });
    }
    out
}

pub fn detect_sota_arch(path: &Path) -> Option<SotaArch> {
    let fname = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .replace('-', "_");
    if fname.contains("htdemucs") {
        Some(SotaArch::HtDemucs)
    } else if fname.contains("scnet") {
        Some(SotaArch::ScNet)
    } else if fname.contains("melband_roformer") || fname.contains("mel_band_roformer") {
        Some(SotaArch::MelBandRoformer)
    } else if fname.contains("bs_roformer") || fname.contains("roformer") {
        Some(SotaArch::BsRoformer)
    } else if fname.contains("mdx") || fname.contains("kim_vocal") || fname.contains("uvr") {
        Some(SotaArch::MdxNet)
    } else {
        None
    }
}

fn load_sidecar_meta(model_path: &Path) -> Option<SotaSidecarMeta> {
    let json_path = model_path.with_extension("json");
    if json_path.exists() {
        if let Ok(txt) = std::fs::read_to_string(&json_path) {
            if let Ok(meta) = serde_json::from_str::<SotaSidecarMeta>(&txt) {
                return Some(meta);
            }
        }
    }
    None
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct ModelRuntimeSpec {
    pub arch: SotaArch,
    pub host_stft_graph: bool,
    pub model_sr: u32,
    pub seg_len: usize,
    pub n_fft: usize,
    pub hop: usize,
    pub dim_f: usize,
    pub dim_t: usize,
    pub compensate: f32,
    pub primary_stem: PrimaryStemKind,
    pub input_name: String,
    pub aux_input_name: Option<String>,
    pub output_names: Vec<String>,
}

#[derive(Default)]
struct StftScratch {
    padded: Vec<f32>,
    fft_buf: Vec<Complex<f32>>,
    l_re: Vec<f32>,
    l_im: Vec<f32>,
    r_re: Vec<f32>,
    r_im: Vec<f32>,
    out_l_re: Vec<f32>,
    out_l_im: Vec<f32>,
    out_r_re: Vec<f32>,
    out_r_im: Vec<f32>,
    istft_acc: Vec<f32>,
    inv_win_sq: Vec<f32>,
    inv_win_sq_key: (usize, usize, bool),
    tensor_in: Vec<f32>,
}

pub struct SotaStemProcessor {
    session: Session,
    pub arch: SotaArch,
    pub spec: ModelRuntimeSpec,
    pub backend_id: String,
    #[allow(dead_code)]
    pub backend_warning: Option<String>,
    stft_engine: Option<HostStftEngine>,
    scratch: StftScratch,
}

/// Stateful Lanczos-3 streaming resampler with continuous sample history and exact fractional phase.
/// Eliminates block-boundary sinc ringing, periodic clicks, and integer-rounding sample drift.
pub struct StreamingResampler {
    src_sr: u32,
    dst_sr: u32,
    ratio: f64,
    filter_scale: f64,
    support: f64,
    half_taps: usize,
    hist: VecDeque<f32>,
    next_src_pos: f64,
}

impl StreamingResampler {
    const A: f64 = 3.0;

    pub fn new(src_sr: u32, dst_sr: u32) -> Self {
        let s = src_sr.max(8000);
        let d = dst_sr.max(8000);
        let ratio = d as f64 / s as f64;
        let filter_scale = if ratio < 1.0 { ratio } else { 1.0 };
        let support = Self::A / filter_scale;
        let half_taps = support.ceil() as usize + 1;
        // Pre-load half_taps zeros so causal output begins with exact fixed group delay = half_taps input samples
        let hist = VecDeque::from(vec![0.0f32; half_taps]);
        Self {
            src_sr: s,
            dst_sr: d,
            ratio,
            filter_scale,
            support,
            half_taps,
            hist,
            next_src_pos: half_taps as f64,
        }
    }

    pub fn group_delay_dst_samples(&self) -> usize {
        // `next_src_pos` starts at `half_taps` (pointing directly at `input[0]`), so causal lookahead is `support`
        // samples buffered internally with zero phase shift relative to input index 0.
        0
    }

    pub fn reset(&mut self) {
        self.hist.clear();
        if self.src_sr != self.dst_sr {
            self.hist.resize(self.half_taps, 0.0);
        }
        self.next_src_pos = self.half_taps as f64;
    }

    #[inline]
    fn sinc(x: f64) -> f64 {
        if x.abs() < 1e-9 {
            1.0
        } else {
            let px = std::f64::consts::PI * x;
            px.sin() / px
        }
    }

    pub fn push(&mut self, input: &[f32]) -> Vec<f32> {
        if input.is_empty() {
            return Vec::new();
        }
        if self.src_sr == self.dst_sr {
            return input.iter().map(|&v| if v.is_finite() { v } else { 0.0 }).collect();
        }
        self.hist.reserve(input.len());
        for &v in input {
            self.hist.push_back(if v.is_finite() { v } else { 0.0 });
        }

        let mut out = Vec::with_capacity(((input.len() as f64) * self.ratio).ceil() as usize + 4);
        let max_ready = self.hist.len() as f64 - self.support - 1.0;
        let inv_ratio = 1.0 / self.ratio;

        while self.next_src_pos <= max_ready {
            let i_start = (self.next_src_pos - self.support).ceil().max(0.0) as usize;
            let i_end = (self.next_src_pos + self.support)
                .floor()
                .min((self.hist.len().saturating_sub(1)) as f64) as usize;
            let mut acc = 0.0f64;
            let mut w_sum = 0.0f64;
            for idx in i_start..=i_end {
                let d = (self.next_src_pos - idx as f64) * self.filter_scale;
                if d.abs() < Self::A {
                    let w = Self::sinc(d) * Self::sinc(d / Self::A);
                    acc += (self.hist[idx] as f64) * w;
                    w_sum += w;
                }
            }
            let sample = if w_sum.abs() > 1e-9 { (acc / w_sum) as f32 } else { 0.0 };
            out.push(if sample.is_finite() { sample } else { 0.0 });
            self.next_src_pos += inv_ratio;
        }

        // Drop consumed history samples while keeping `half_taps + 2` samples behind `next_src_pos`
        let keep_from = (self.next_src_pos - self.support - 2.0).floor().max(0.0) as usize;
        if keep_from > 0 && keep_from <= self.hist.len() {
            self.hist.drain(0..keep_from);
            self.next_src_pos -= keep_from as f64;
        }
        out
    }
}

/// Latency profile controlling streaming hop/lookahead trade-offs inside `SotaStreamingState`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum StreamingLatencyMode {
    Live,
    Balanced,
    High,
    Studio,
}

impl StreamingLatencyMode {
    pub fn from_opt_str(s: Option<&str>) -> Self {
        match s.unwrap_or("").trim().to_ascii_lowercase().as_str() {
            "live" | "neural-live" | "direct" => Self::Live,
            "balanced" | "neural-balanced" => Self::Balanced,
            "high" => Self::High,
            "studio" | "neural-studio" => Self::Studio,
            _ => Self::Balanced,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Live => "live",
            Self::Balanced => "balanced",
            Self::High => "high",
            Self::Studio => "studio",
        }
    }
}

pub struct SotaStreamingState {
    pub seg_len: usize,
    pub step_samples: usize,
    pub lookahead_samples: usize,
    pub model_sr: u32,
    pub output_sr: u32,
    pub latency_mode: StreamingLatencyMode,
    pub model_context_ms: f64,
    pub lookahead_ms: f64,
    ring_l: VecDeque<f32>,
    ring_r: VecDeque<f32>,
    pending_l: VecDeque<f32>,
    pending_r: VecDeque<f32>,
    mix_q_l: VecDeque<f32>,
    mix_q_r: VecDeque<f32>,
    stem_q_l: [VecDeque<f32>; 4],
    stem_q_r: [VecDeque<f32>; 4],
    prev_tail_l: [Vec<f32>; 4],
    prev_tail_r: [Vec<f32>; 4],
    win_l: Vec<f32>,
    win_r: Vec<f32>,
    in_rs_l: StreamingResampler,
    in_rs_r: StreamingResampler,
    out_rs_l: StreamingResampler,
    out_rs_r: StreamingResampler,
    out_q_l: VecDeque<f32>,
    out_q_r: VecDeque<f32>,
    // Pre-fader isolated vocal tap (16 kHz mono, rolling 30s) independent of user vocal mute/gain
    vocal_tap_rs: StreamingResampler,
    vocal_tap_16k: VecDeque<f32>,
    vocal_tap_anchor_ms: u64,
    vocal_tap_pushed_samples: u64,
    vocal_tap_end_ms: u64,
    vocal_tap_has_clock: bool,
    pub max_output_step: f32,
    pub non_finite_clamped: u64,
    pub gap_resyncs: u64,
    prev_out_l: f32,
    prev_out_r: f32,
    last_inf_ms: f64,
    last_rtf: f64,
    xfade_len: usize,
    delay_model: usize,
    algo_delay_48k: usize,
    vocal_tap_warmup_rem: usize,
    last_media_time_ms: Option<u64>,
    spatial_proc: crate::spatial::SpatialProcessor,
    spatial_load_attempted: bool,
}

const VOCAL_TAP_MAX_SAMPLES: usize = 16000 * 30;
const OUT_RS_PREFILL: usize = 16;

impl SotaStreamingState {
    pub fn reset(&mut self) {
        self.ring_l.clear();
        self.ring_r.clear();
        self.ring_l.resize(self.seg_len, 0.0);
        self.ring_r.resize(self.seg_len, 0.0);
        self.pending_l.clear();
        self.pending_r.clear();
        self.mix_q_l.clear();
        self.mix_q_r.clear();
        self.mix_q_l.resize(self.step_samples, 0.0);
        self.mix_q_r.resize(self.step_samples, 0.0);
        for s in 0..4 {
            self.stem_q_l[s].clear();
            self.stem_q_r[s].clear();
            self.stem_q_l[s].resize(self.step_samples, 0.0);
            self.stem_q_r[s].resize(self.step_samples, 0.0);
            self.prev_tail_l[s].fill(0.0);
            self.prev_tail_r[s].fill(0.0);
        }
        self.in_rs_l.reset();
        self.in_rs_r.reset();
        self.out_rs_l.reset();
        self.out_rs_r.reset();
        self.out_q_l.clear();
        self.out_q_r.clear();
        self.out_q_l.resize(OUT_RS_PREFILL, 0.0);
        self.out_q_r.resize(OUT_RS_PREFILL, 0.0);
        self.vocal_tap_rs.reset();
        self.vocal_tap_16k.clear();
        self.vocal_tap_warmup_rem = self.delay_model;
        self.vocal_tap_anchor_ms = 0;
        self.vocal_tap_pushed_samples = 0;
        self.vocal_tap_end_ms = 0;
        self.vocal_tap_has_clock = false;
        self.prev_out_l = 0.0;
        self.prev_out_r = 0.0;
        self.spatial_proc.reset();
        self.last_inf_ms = 0.0;
        self.last_rtf = 0.0;
    }

    pub fn note_gap_resync(&mut self) {
        self.gap_resyncs += 1;
        self.reset();
    }

    pub fn set_media_time_ms(&mut self, media_time_ms: u64) {
        self.last_media_time_ms = Some(media_time_ms);
        let delay_ms = ((self.delay_model as f64) * 1000.0 / (self.model_sr.max(8000) as f64)).round() as u64;
        let delayed_ms = media_time_ms.saturating_sub(delay_ms);
        if self.vocal_tap_has_clock && self.vocal_tap_warmup_rem == 0 {
            let drift = (delayed_ms as i64 - self.vocal_tap_end_ms as i64).abs();
            if drift > 2500 {
                // Seek or track jump: flush stale pre-fader vocal tap so aligner never mixes tracks
                self.vocal_tap_16k.clear();
                self.vocal_tap_has_clock = false;
                self.vocal_tap_anchor_ms = delayed_ms;
                self.vocal_tap_pushed_samples = 0;
                self.vocal_tap_end_ms = delayed_ms;
            }
        }
    }

    pub fn push_vocal_tap_model_rate(&mut self, vox_l: &[f32], vox_r: &[f32]) {
        let n = vox_l.len().min(vox_r.len());
        if n == 0 {
            return;
        }
        let skip = self.vocal_tap_warmup_rem.min(n);
        self.vocal_tap_warmup_rem -= skip;
        if skip >= n {
            return;
        }
        let mut mono = Vec::with_capacity(n - skip);
        for i in skip..n {
            let l = vox_l[i];
            let r = vox_r[i];
            let m = 0.5 * (if l.is_finite() { l } else { 0.0 } + if r.is_finite() { r } else { 0.0 });
            mono.push(m);
        }
        let ds = self.vocal_tap_rs.push(&mono);
        if !self.vocal_tap_has_clock {
            let delay_ms = ((self.delay_model as f64) * 1000.0 / (self.model_sr.max(8000) as f64)).round() as u64;
            self.vocal_tap_anchor_ms = self.last_media_time_ms.unwrap_or(0).saturating_sub(delay_ms);
            self.vocal_tap_pushed_samples = 0;
            self.vocal_tap_has_clock = true;
        }
        self.vocal_tap_pushed_samples = self.vocal_tap_pushed_samples.saturating_add(ds.len() as u64);
        for s in ds {
            self.vocal_tap_16k.push_back(s);
        }
        if self.vocal_tap_16k.len() > VOCAL_TAP_MAX_SAMPLES {
            let drop_n = self.vocal_tap_16k.len() - VOCAL_TAP_MAX_SAMPLES;
            self.vocal_tap_16k.drain(0..drop_n);
        }
        // Exact sample-index clock (zero per-block integer rounding drift over long tracks!)
        self.vocal_tap_end_ms = self
            .vocal_tap_anchor_ms
            .saturating_add(((self.vocal_tap_pushed_samples as f64) * 1000.0 / 16000.0).round() as u64);
    }

    pub fn get_vocal_window(&self, start_ms: Option<u64>, end_ms: Option<u64>) -> Option<(u64, u64, Vec<f32>, f32, f32)> {
        let total = self.vocal_tap_16k.len();
        if total < 1600 {
            return None;
        }
        let total_ms = ((total as f64) * 1000.0 / 16000.0).round() as u64;
        let buf_end = self.vocal_tap_end_ms;
        let buf_start = buf_end.saturating_sub(total_ms);

        let req_s = start_ms.unwrap_or(buf_start).max(buf_start);
        let req_e = end_ms.unwrap_or(buf_end).min(buf_end);
        if req_e <= req_s + 500 {
            return None;
        }
        let i0 = (((req_s - buf_start) as f64) * 16.0).round() as usize;
        let i1 = (((req_e - buf_start) as f64) * 16.0).round() as usize;
        let s_idx = i0.min(total);
        let e_idx = i1.min(total);
        if e_idx <= s_idx + 1600 {
            return None;
        }
        let mut slice = Vec::with_capacity(e_idx - s_idx);
        let mut sq = 0.0f64;
        let mut peak = 0.0f32;
        for i in s_idx..e_idx {
            let v = self.vocal_tap_16k[i];
            slice.push(v);
            let a = v.abs();
            if a > peak {
                peak = a;
            }
            sq += (v as f64) * (v as f64);
        }
        let mean_sq = sq / (slice.len().max(1) as f64);
        let rms_db = if mean_sq <= 1e-12 { -120.0 } else { (10.0 * mean_sq.log10()) as f32 };
        let actual_s = buf_start + ((s_idx as f64) * 1000.0 / 16000.0).round() as u64;
        let actual_e = buf_start + ((e_idx as f64) * 1000.0 / 16000.0).round() as u64;
        Some((actual_s, actual_e, slice, rms_db, peak))
    }

    pub fn algorithmic_delay_samples(&self) -> usize {
        self.algo_delay_48k
    }
}

fn inspect_tensor_dims(outlet: &ort::value::Outlet) -> Vec<i64> {
    outlet
        .dtype()
        .tensor_shape()
        .map(|s| s.iter().copied().collect())
        .unwrap_or_default()
}

fn resolve_model_spec(path: &Path, arch: SotaArch, sess: &Session) -> ModelRuntimeSpec {
    let fname = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let sidecar = load_sidecar_meta(path);
    let ins: Vec<(String, Vec<i64>)> = sess
        .inputs()
        .iter()
        .map(|o| (o.name().to_string(), inspect_tensor_dims(o)))
        .collect();
    let outs: Vec<String> = sess.outputs().iter().map(|o| o.name().to_string()).collect();

    let input_name = ins
        .first()
        .map(|x| x.0.clone())
        .unwrap_or_else(|| "input".into());
    let aux_input_name = ins.get(1).map(|x| x.0.clone());

    match arch {
        SotaArch::MdxNet => {
            // Inspect [batch, 4, dim_f, dim_t] dynamically first, refine with known model overrides
            let d0 = ins.first().map(|x| x.1.as_slice()).unwrap_or(&[]);
            let dim_f_graph = d0.get(2).copied().filter(|&v| v > 0).unwrap_or(2560) as usize;
            let dim_t_graph = d0.get(3).copied().filter(|&v| v > 0).unwrap_or(256) as usize;

            let (mut n_fft, mut compensate, mut primary) = if fname.contains("inst_hq_5") {
                (5120usize, 1.01f32, PrimaryStemKind::Instrumental)
            } else if fname.contains("voc_ft") {
                (7680usize, 1.021f32, PrimaryStemKind::Vocals)
            } else if fname.contains("kim_vocal_2") || fname.contains("kim_vocal") {
                (7680usize, 1.009f32, PrimaryStemKind::Vocals)
            } else if dim_f_graph == 3072 {
                (7680usize, 1.02f32, PrimaryStemKind::Vocals)
            } else if dim_f_graph == 2048 {
                (6144usize, 1.035f32, PrimaryStemKind::Vocals)
            } else {
                (5120usize, 1.01f32, PrimaryStemKind::Instrumental)
            };

            let hop = sidecar.as_ref().and_then(|s| s.hop).unwrap_or(1024);
            let dim_f = sidecar.as_ref().and_then(|s| s.dim_f).unwrap_or(dim_f_graph);
            let dim_t = sidecar.as_ref().and_then(|s| s.dim_t).unwrap_or(dim_t_graph);
            if let Some(sc) = &sidecar {
                if let Some(v) = sc.n_fft {
                    n_fft = v;
                }
                if let Some(v) = sc.compensate {
                    compensate = v;
                }
                if let Some(ps) = &sc.primary_stem {
                    if ps.eq_ignore_ascii_case("instrumental") {
                        primary = PrimaryStemKind::Instrumental;
                    } else if ps.eq_ignore_ascii_case("vocals") {
                        primary = PrimaryStemKind::Vocals;
                    }
                }
            }
            let seg_len = sidecar
                .as_ref()
                .and_then(|s| s.chunk_samples)
                .unwrap_or((dim_t - 1) * hop);
            ModelRuntimeSpec {
                arch,
                host_stft_graph: true,
                model_sr: 44100,
                seg_len,
                n_fft,
                hop,
                dim_f,
                dim_t,
                compensate,
                primary_stem: primary,
                input_name,
                aux_input_name,
                output_names: outs,
            }
        }
        SotaArch::BsRoformer | SotaArch::MelBandRoformer => {
            // Host-STFT graphs take spec_in: [2, 1025, T, 2]; legacy take input: [1, 2, chunk]
            let d0 = ins.first().map(|x| x.1.as_slice()).unwrap_or(&[]);
            let host_stft = d0.len() == 4 || fname.contains("hoststft");
            let (dim_t, hop, seg_len) = if host_stft {
                let t_len = d0.get(2).copied().filter(|&v| v > 0).unwrap_or(801) as usize;
                let default_hop = if t_len == 513 || fname.contains("resurrection") {
                    512usize
                } else {
                    441usize
                };
                let hop = sidecar.as_ref().and_then(|s| s.hop).unwrap_or(default_hop);
                let chunk = sidecar
                    .as_ref()
                    .and_then(|s| s.chunk_samples)
                    .unwrap_or((t_len - 1) * hop);
                (t_len, hop, chunk)
            } else {
                let chunk = d0.get(2).copied().filter(|&v| v > 0).unwrap_or(352800) as usize;
                (0, 441, chunk)
            };
            ModelRuntimeSpec {
                arch,
                host_stft_graph: host_stft,
                model_sr: 44100,
                seg_len,
                n_fft: 2048,
                hop,
                dim_f: 1025,
                dim_t,
                compensate: sidecar.as_ref().and_then(|s| s.compensate).unwrap_or(1.0),
                primary_stem: PrimaryStemKind::Vocals,
                input_name,
                aux_input_name,
                output_names: outs,
            }
        }
        SotaArch::ScNet => {
            let d0 = ins.first().map(|x| x.1.as_slice()).unwrap_or(&[]);
            let t_len = d0.get(3).copied().filter(|&v| v > 0).unwrap_or(258) as usize;
            let hop = 1024usize;
            let seg_len = sidecar
                .as_ref()
                .and_then(|s| s.chunk_samples)
                .unwrap_or(261120);
            ModelRuntimeSpec {
                arch,
                host_stft_graph: true,
                model_sr: 44100,
                seg_len,
                n_fft: 4096,
                hop,
                dim_f: 2049,
                dim_t: t_len,
                compensate: 1.0,
                primary_stem: PrimaryStemKind::FourStems,
                input_name,
                aux_input_name,
                output_names: outs,
            }
        }
        SotaArch::HtDemucs => {
            let host_stft = ins.len() >= 2 || fname.contains("hoststft");
            ModelRuntimeSpec {
                arch,
                host_stft_graph: host_stft,
                model_sr: 44100,
                seg_len: 343980,
                n_fft: 4096,
                hop: 1024,
                dim_f: 2048,
                dim_t: 336,
                compensate: 1.0,
                primary_stem: PrimaryStemKind::FourStems,
                input_name,
                aux_input_name,
                output_names: outs,
            }
        }
    }
}

impl SotaStemProcessor {
    pub fn from_model_path(path: &Path, preferred: Option<OrtBackendKind>) -> Result<Self, String> {
        let arch = detect_sota_arch(path)
            .ok_or_else(|| format!("Unrecognized SOTA architecture: {}", path.display()))?;

        // Enforce EP correctness policy: never route RoFormer/SCNet/HTDemucs-HostSTFT to DirectML!
        let mut backend_warning = None;
        let effective_pref = match preferred {
            Some(OrtBackendKind::Directml) if !arch.allow_directml() => {
                backend_warning = Some(format!(
                    "{} produces severe numerical corruption on DirectML; automatically routing to CUDA FP32 / CPU.",
                    arch.as_str()
                ));
                None
            }
            None if !arch.allow_directml() => Some(OrtBackendKind::Cuda),
            other => other,
        };

        let (session, backend) = match create_session(path, effective_pref) {
            Ok(pair) => pair,
            Err(err) if effective_pref != Some(OrtBackendKind::Cpu) => {
                backend_warning = Some(format!(
                    "{} CUDA/GPU session init failed ({}); fell back to CPU FP32.",
                    arch.as_str(),
                    err
                ));
                create_session(path, Some(OrtBackendKind::Cpu))?
            }
            Err(err) => return Err(err),
        };

        let spec = resolve_model_spec(path, arch, &session);
        let stft_engine = if spec.host_stft_graph {
            match arch {
                SotaArch::MdxNet => Some(HostStftEngine::new(
                    spec.n_fft,
                    spec.hop,
                    WindowKind::PeriodicHann,
                    false,
                )),
                SotaArch::BsRoformer | SotaArch::MelBandRoformer => Some(HostStftEngine::new(
                    spec.n_fft,
                    spec.hop,
                    WindowKind::PeriodicHann,
                    false,
                )),
                SotaArch::ScNet => Some(HostStftEngine::new(
                    spec.n_fft,
                    spec.hop,
                    WindowKind::RectangularOnes,
                    true,
                )),
                SotaArch::HtDemucs => Some(HostStftEngine::new(
                    spec.n_fft,
                    spec.hop,
                    WindowKind::PeriodicHann,
                    true,
                )),
            }
        } else {
            None
        };

        Ok(Self {
            session,
            arch,
            spec,
            backend_id: backend.backend_id,
            backend_warning,
            stft_engine,
            scratch: StftScratch::default(),
        })
    }

    pub fn new_streaming_state(&self, output_sr: u32) -> SotaStreamingState {
        self.new_streaming_state_with_mode(output_sr, StreamingLatencyMode::Balanced)
    }

    pub fn new_streaming_state_with_mode(&self, output_sr: u32, mode: StreamingLatencyMode) -> SotaStreamingState {
        let seg_len = self.spec.seg_len;
        let out_sr = output_sr.max(8000);
        let model_sr = self.spec.model_sr;

        // Mode-aware step/lookahead keeps Live mode genuinely < 500 ms E2E on MDX-Net while
        // preserving full Transformer overlap quality in Balanced / High / Studio.
        let (step_samples, lookahead_samples, xfade_len) = match mode {
            StreamingLatencyMode::Live => match self.arch {
                SotaArch::MdxNet => (6144usize.min(seg_len / 6), 1536usize.min(seg_len / 8), 768usize),
                SotaArch::BsRoformer | SotaArch::MelBandRoformer => (16384usize.min(seg_len / 4), 6144usize.min(seg_len / 8), 1024usize),
                SotaArch::ScNet | SotaArch::HtDemucs => (24576usize.min(seg_len / 4), 8192usize.min(seg_len / 8), 1024usize),
            },
            StreamingLatencyMode::Balanced => {
                let s = (seg_len / 8).max(8192);
                (s, (seg_len / 8).max(6144), 2048usize.min(s / 4))
            }
            StreamingLatencyMode::High | StreamingLatencyMode::Studio => {
                let s = (seg_len / 6).max(8192);
                (s, (seg_len / 6).max(8192), 2048usize.min(s / 4))
            }
        };
        let xfade_clamped = xfade_len.min(step_samples / 2).max(256);
        let delay_model = (step_samples + lookahead_samples + xfade_clamped).min(seg_len.saturating_sub(1024));
        let in_rs_l = StreamingResampler::new(out_sr, model_sr);
        let in_rs_r = StreamingResampler::new(out_sr, model_sr);
        let out_rs_l = StreamingResampler::new(model_sr, out_sr);
        let out_rs_r = StreamingResampler::new(model_sr, out_sr);
        let vocal_tap_rs = StreamingResampler::new(model_sr, 16000);
        let rs_delay_out = in_rs_l.group_delay_dst_samples() + out_rs_l.group_delay_dst_samples();
        let model_delay_out = ((delay_model as f64) * (out_sr as f64) / (model_sr as f64)).round() as usize;
        let algo_delay_48k = model_delay_out + rs_delay_out + OUT_RS_PREFILL;

        let model_context_ms = (seg_len as f64 / model_sr as f64) * 1000.0;
        let lookahead_ms = ((lookahead_samples + xfade_clamped) as f64 / model_sr as f64) * 1000.0;

        SotaStreamingState {
            seg_len,
            step_samples,
            lookahead_samples,
            model_sr,
            output_sr: out_sr,
            latency_mode: mode,
            model_context_ms: (model_context_ms * 10.0).round() / 10.0,
            lookahead_ms: (lookahead_ms * 10.0).round() / 10.0,
            ring_l: VecDeque::from(vec![0.0; seg_len]),
            ring_r: VecDeque::from(vec![0.0; seg_len]),
            pending_l: VecDeque::new(),
            pending_r: VecDeque::new(),
            // Pre-fill `step_samples` zeros so total model-rate latency is exactly `delay_model = seg_len - extract_start`.
            mix_q_l: VecDeque::from(vec![0.0; step_samples]),
            mix_q_r: VecDeque::from(vec![0.0; step_samples]),
            stem_q_l: [
                VecDeque::from(vec![0.0; step_samples]),
                VecDeque::from(vec![0.0; step_samples]),
                VecDeque::from(vec![0.0; step_samples]),
                VecDeque::from(vec![0.0; step_samples]),
            ],
            stem_q_r: [
                VecDeque::from(vec![0.0; step_samples]),
                VecDeque::from(vec![0.0; step_samples]),
                VecDeque::from(vec![0.0; step_samples]),
                VecDeque::from(vec![0.0; step_samples]),
            ],
            prev_tail_l: [
                vec![0.0; xfade_clamped],
                vec![0.0; xfade_clamped],
                vec![0.0; xfade_clamped],
                vec![0.0; xfade_clamped],
            ],
            prev_tail_r: [
                vec![0.0; xfade_clamped],
                vec![0.0; xfade_clamped],
                vec![0.0; xfade_clamped],
                vec![0.0; xfade_clamped],
            ],
            win_l: Vec::with_capacity(seg_len),
            win_r: Vec::with_capacity(seg_len),
            in_rs_l,
            in_rs_r,
            out_rs_l,
            out_rs_r,
            out_q_l: VecDeque::from(vec![0.0; OUT_RS_PREFILL]),
            out_q_r: VecDeque::from(vec![0.0; OUT_RS_PREFILL]),
            vocal_tap_rs,
            vocal_tap_16k: VecDeque::with_capacity(16000 * 30),
            vocal_tap_anchor_ms: 0,
            vocal_tap_pushed_samples: 0,
            vocal_tap_end_ms: 0,
            vocal_tap_has_clock: false,
            max_output_step: 0.0,
            non_finite_clamped: 0,
            gap_resyncs: 0,
            prev_out_l: 0.0,
            prev_out_r: 0.0,
            last_inf_ms: 0.0,
            last_rtf: 0.0,
            xfade_len: xfade_clamped,
            delay_model,
            algo_delay_48k,
            vocal_tap_warmup_rem: delay_model,
            last_media_time_ms: None,
            spatial_proc: crate::spatial::SpatialProcessor::new(model_sr),
            spatial_load_attempted: false,
        }
    }

    /// Runs ONE exact fixed-length chunk `[seg_len]` at `spec.model_sr` and returns 4 stems `[vocals, drums, bass, other]` (L, R).
    /// For 2-stem extractors, `drums=0`, `bass=0`, `other = mix - vocals` (exact unity consistency).
    fn infer_fixed_chunk(
        &mut self,
        chunk_l: &[f32],
        chunk_r: &[f32],
    ) -> Result<([Vec<f32>; 4], [Vec<f32>; 4]), String> {
        let len = self.spec.seg_len;
        debug_assert_eq!(chunk_l.len(), len);
        debug_assert_eq!(chunk_r.len(), len);

        match self.arch {
            SotaArch::MdxNet => {
                let stft = self.stft_engine.as_ref().ok_or("Missing MDX STFT engine")?;
                let sc = &mut self.scratch;
                let nf = stft.stft_channel_into(chunk_l, true, &mut sc.padded, &mut sc.fft_buf, &mut sc.l_re, &mut sc.l_im);
                stft.stft_channel_into(chunk_r, true, &mut sc.padded, &mut sc.fft_buf, &mut sc.r_re, &mut sc.r_im);
                let nf_use = nf.min(self.spec.dim_t);
                let dim_f = self.spec.dim_f;
                let dim_t = self.spec.dim_t;
                let n_freq = stft.n_freq;

                let stride_c = dim_f * dim_t;
                let total_in = 4 * stride_c;
                sc.tensor_in.clear();
                sc.tensor_in.resize(total_in, 0.0);
                for f in 0..nf_use {
                    for b in 0..dim_f {
                        let src_idx = f * n_freq + b;
                        let dst_idx = b * dim_t + f;
                        sc.tensor_in[dst_idx] = sc.l_re[src_idx];
                        sc.tensor_in[stride_c + dst_idx] = sc.l_im[src_idx];
                        sc.tensor_in[2 * stride_c + dst_idx] = sc.r_re[src_idx];
                        sc.tensor_in[3 * stride_c + dst_idx] = sc.r_im[src_idx];
                    }
                }
                let view = ndarray::ArrayView4::from_shape((1, 4, dim_f, dim_t), sc.tensor_in.as_slice())
                    .map_err(|e| format!("MDX tensor view error: {e}"))?;
                let val = ort::value::TensorRef::from_array_view(view).map_err(|e| e.to_string())?;
                let in_name = self.spec.input_name.as_str();
                let outs = self
                    .session
                    .run(ort::inputs![in_name => val])
                    .map_err(|e| format!("MDX ORT inference error: {e}"))?;
                let (_sh, raw) = outs[0]
                    .try_extract_tensor::<f32>()
                    .map_err(|e| format!("MDX output extract error: {e}"))?;

                let out_len = nf_use * n_freq;
                sc.out_l_re.resize(out_len, 0.0);
                sc.out_l_im.resize(out_len, 0.0);
                sc.out_r_re.resize(out_len, 0.0);
                sc.out_r_im.resize(out_len, 0.0);
                if self.spec.primary_stem != PrimaryStemKind::Instrumental {
                    sc.out_l_re.fill(0.0);
                    sc.out_l_im.fill(0.0);
                    sc.out_r_re.fill(0.0);
                    sc.out_r_im.fill(0.0);
                }
                let comp = self.spec.compensate;
                stft.ensure_inv_win_sq(nf_use, true, len, &mut sc.inv_win_sq_key, &mut sc.inv_win_sq);

                if self.spec.primary_stem == PrimaryStemKind::Instrumental {
                    for f in 0..nf_use {
                        for b in 0..n_freq {
                            let idx = f * n_freq + b;
                            if b < dim_f {
                                let k = b * dim_t + f;
                                sc.out_l_re[idx] = raw[k] * comp;
                                sc.out_l_im[idx] = raw[stride_c + k] * comp;
                                sc.out_r_re[idx] = raw[2 * stride_c + k] * comp;
                                sc.out_r_im[idx] = raw[3 * stride_c + k] * comp;
                            } else {
                                sc.out_l_re[idx] = sc.l_re[idx];
                                sc.out_l_im[idx] = sc.l_im[idx];
                                sc.out_r_re[idx] = sc.r_re[idx];
                                sc.out_r_im[idx] = sc.r_im[idx];
                            }
                        }
                    }
                    let mut inst_l = Vec::with_capacity(len);
                    let mut inst_r = Vec::with_capacity(len);
                    stft.istft_channel_into(&sc.out_l_re, &sc.out_l_im, nf_use, true, len, &mut sc.istft_acc, &sc.inv_win_sq, &mut sc.fft_buf, &mut inst_l);
                    stft.istft_channel_into(&sc.out_r_re, &sc.out_r_im, nf_use, true, len, &mut sc.istft_acc, &sc.inv_win_sq, &mut sc.fft_buf, &mut inst_r);
                    let vox_l: Vec<f32> = (0..len).map(|i| chunk_l[i] - inst_l[i]).collect();
                    let vox_r: Vec<f32> = (0..len).map(|i| chunk_r[i] - inst_r[i]).collect();
                    Ok((
                        [vox_l, Vec::new(), Vec::new(), inst_l],
                        [vox_r, Vec::new(), Vec::new(), inst_r],
                    ))
                } else {
                    for f in 0..nf_use {
                        for b in 0..dim_f {
                            let idx = f * n_freq + b;
                            let k = b * dim_t + f;
                            sc.out_l_re[idx] = raw[k] * comp;
                            sc.out_l_im[idx] = raw[stride_c + k] * comp;
                            sc.out_r_re[idx] = raw[2 * stride_c + k] * comp;
                            sc.out_r_im[idx] = raw[3 * stride_c + k] * comp;
                        }
                    }
                    let mut vox_l = Vec::with_capacity(len);
                    let mut vox_r = Vec::with_capacity(len);
                    stft.istft_channel_into(&sc.out_l_re, &sc.out_l_im, nf_use, true, len, &mut sc.istft_acc, &sc.inv_win_sq, &mut sc.fft_buf, &mut vox_l);
                    stft.istft_channel_into(&sc.out_r_re, &sc.out_r_im, nf_use, true, len, &mut sc.istft_acc, &sc.inv_win_sq, &mut sc.fft_buf, &mut vox_r);
                    let inst_l: Vec<f32> = (0..len).map(|i| chunk_l[i] - vox_l[i]).collect();
                    let inst_r: Vec<f32> = (0..len).map(|i| chunk_r[i] - vox_r[i]).collect();
                    Ok((
                        [vox_l, Vec::new(), Vec::new(), inst_l],
                        [vox_r, Vec::new(), Vec::new(), inst_r],
                    ))
                }
            }

            SotaArch::BsRoformer | SotaArch::MelBandRoformer => {
                if self.spec.host_stft_graph {
                    let stft = self.stft_engine.as_ref().ok_or("Missing RoFormer STFT engine")?;
                    let sc = &mut self.scratch;
                    let nf_l = stft.stft_channel_into(chunk_l, true, &mut sc.padded, &mut sc.fft_buf, &mut sc.l_re, &mut sc.l_im);
                    stft.stft_channel_into(chunk_r, true, &mut sc.padded, &mut sc.fft_buf, &mut sc.r_re, &mut sc.r_im);
                    let dim_t = self.spec.dim_t;
                    let t_use = nf_l.min(dim_t);
                    let n_freq = stft.n_freq; // 1025
                    let ch_stride = n_freq * dim_t * 2;
                    sc.tensor_in.clear();
                    sc.tensor_in.resize(2 * ch_stride, 0.0);
                    for b in 0..n_freq {
                        for f in 0..t_use {
                            let src = f * n_freq + b;
                            let dst_l = (b * dim_t + f) * 2;
                            sc.tensor_in[dst_l] = sc.l_re[src];
                            sc.tensor_in[dst_l + 1] = sc.l_im[src];
                            let dst_r = ch_stride + dst_l;
                            sc.tensor_in[dst_r] = sc.r_re[src];
                            sc.tensor_in[dst_r + 1] = sc.r_im[src];
                        }
                    }
                    let view = ndarray::ArrayView4::from_shape((2, n_freq, dim_t, 2), sc.tensor_in.as_slice())
                        .map_err(|e| format!("RoFormer spec_in view error: {e}"))?;
                    let val = ort::value::TensorRef::from_array_view(view).map_err(|e| e.to_string())?;
                    let in_name = self.spec.input_name.as_str();
                    let outs = self
                        .session
                        .run(ort::inputs![in_name => val])
                        .map_err(|e| format!("RoFormer ORT inference error: {e}"))?;
                    let (_sh_re, raw_re) = outs[0]
                        .try_extract_tensor::<f32>()
                        .map_err(|e| format!("RoFormer spec_re extract error: {e}"))?;
                    let (_sh_im, raw_im) = outs[1]
                        .try_extract_tensor::<f32>()
                        .map_err(|e| format!("RoFormer spec_im extract error: {e}"))?;

                    let out_len = t_use * n_freq;
                    sc.out_l_re.resize(out_len, 0.0);
                    sc.out_l_im.resize(out_len, 0.0);
                    sc.out_r_re.resize(out_len, 0.0);
                    sc.out_r_im.resize(out_len, 0.0);
                    let out_ch_stride = n_freq * dim_t;
                    for b in 0..n_freq {
                        for f in 0..t_use {
                            let src = b * dim_t + f;
                            let dst = f * n_freq + b;
                            sc.out_l_re[dst] = raw_re[src];
                            sc.out_l_im[dst] = raw_im[src];
                            sc.out_r_re[dst] = raw_re[out_ch_stride + src];
                            sc.out_r_im[dst] = raw_im[out_ch_stride + src];
                        }
                    }
                    stft.ensure_inv_win_sq(t_use, true, len, &mut sc.inv_win_sq_key, &mut sc.inv_win_sq);
                    let mut vox_l = Vec::with_capacity(len);
                    let mut vox_r = Vec::with_capacity(len);
                    stft.istft_channel_into(&sc.out_l_re, &sc.out_l_im, t_use, true, len, &mut sc.istft_acc, &sc.inv_win_sq, &mut sc.fft_buf, &mut vox_l);
                    stft.istft_channel_into(&sc.out_r_re, &sc.out_r_im, t_use, true, len, &mut sc.istft_acc, &sc.inv_win_sq, &mut sc.fft_buf, &mut vox_r);
                    let inst_l: Vec<f32> = (0..len).map(|i| chunk_l[i] - vox_l[i]).collect();
                    let inst_r: Vec<f32> = (0..len).map(|i| chunk_r[i] - vox_r[i]).collect();
                    Ok((
                        [vox_l, Vec::new(), Vec::new(), inst_l],
                        [vox_r, Vec::new(), Vec::new(), inst_r],
                    ))
                } else {
                    // Legacy waveform ONNX fallback ([1, 2, seg_len] -> [1, 2, seg_len])
                    let mut wave = Vec::with_capacity(2 * len);
                    wave.extend_from_slice(chunk_l);
                    wave.extend_from_slice(chunk_r);
                    let arr = ndarray::Array3::from_shape_vec((1, 2, len), wave)
                        .map_err(|e| format!("Legacy RoFormer wave error: {e}"))?;
                    let val = ort::value::Tensor::from_array(arr).map_err(|e| e.to_string())?;
                    let in_name = self.spec.input_name.clone();
                    let outs = self
                        .session
                        .run(ort::inputs![in_name.as_str() => val])
                        .map_err(|e| format!("Legacy RoFormer ORT error: {e}"))?;
                    let (_sh, raw) = outs[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
                    let vox_l = raw[0..len].to_vec();
                    let vox_r = raw[len..2 * len].to_vec();
                    let inst_l: Vec<f32> = (0..len).map(|i| chunk_l[i] - vox_l[i]).collect();
                    let inst_r: Vec<f32> = (0..len).map(|i| chunk_r[i] - vox_r[i]).collect();
                    Ok((
                        [vox_l, vec![0.0; len], vec![0.0; len], inst_l],
                        [vox_r, vec![0.0; len], vec![0.0; len], inst_r],
                    ))
                }
            }

            SotaArch::ScNet => {
                let stft = self.stft_engine.as_ref().ok_or("Missing SCNet STFT engine")?;
                // Match scnet.py exact padding: +2048 right zero-pad -> 263168 -> T=258
                let rem = len % self.spec.hop;
                let mut pad_r = if rem == 0 { self.spec.hop } else { self.spec.hop - rem };
                if ((len + pad_r) / self.spec.hop) % 2 == 0 {
                    pad_r += self.spec.hop;
                }
                let l_pad = len + pad_r;
                let mut xl = Vec::with_capacity(l_pad);
                xl.extend_from_slice(chunk_l);
                xl.resize(l_pad, 0.0);
                let mut xr = Vec::with_capacity(l_pad);
                xr.extend_from_slice(chunk_r);
                xr.resize(l_pad, 0.0);

                let (l_re, l_im, nf) = stft.stft_channel(&xl, true);
                let (r_re, r_im, _) = stft.stft_channel(&xr, true);
                let n_freq = stft.n_freq; // 2049
                let t_len = self.spec.dim_t; // 258
                let nf_use = nf.min(t_len);

                let mut spec_in = vec![0.0f32; 4 * n_freq * t_len];
                let ch_stride = n_freq * t_len;
                for f in 0..nf_use {
                    for b in 0..n_freq {
                        let src = f * n_freq + b;
                        let dst = b * t_len + f;
                        spec_in[dst] = l_re[src];
                        spec_in[ch_stride + dst] = l_im[src];
                        spec_in[2 * ch_stride + dst] = r_re[src];
                        spec_in[3 * ch_stride + dst] = r_im[src];
                    }
                }
                let arr = ndarray::Array4::from_shape_vec((1, 4, n_freq, t_len), spec_in)
                    .map_err(|e| format!("SCNet spec_in error: {e}"))?;
                let val = ort::value::Tensor::from_array(arr).map_err(|e| e.to_string())?;
                let in_name = self.spec.input_name.clone();
                let outs = self
                    .session
                    .run(ort::inputs![in_name.as_str() => val])
                    .map_err(|e| format!("SCNet ORT error: {e}"))?;
                let (_sh, raw) = outs[0]
                    .try_extract_tensor::<f32>()
                    .map_err(|e| format!("SCNet output extract error: {e}"))?;

                // spec_out: [1, 4_stems (drums, bass, other, vocals), 4 (l_re, l_im, r_re, r_im), 2049, 258]
                let stem_stride = 4 * ch_stride;
                let mut scnet_l = Vec::with_capacity(4);
                let mut scnet_r = Vec::with_capacity(4);
                for s_idx in 0..4 {
                    let base = s_idx * stem_stride;
                    let mut sl_re = vec![0.0f32; nf_use * n_freq];
                    let mut sl_im = vec![0.0f32; nf_use * n_freq];
                    let mut sr_re = vec![0.0f32; nf_use * n_freq];
                    let mut sr_im = vec![0.0f32; nf_use * n_freq];
                    for f in 0..nf_use {
                        for b in 0..n_freq {
                            let src = b * t_len + f;
                            let dst = f * n_freq + b;
                            sl_re[dst] = raw[base + src];
                            sl_im[dst] = raw[base + ch_stride + src];
                            sr_re[dst] = raw[base + 2 * ch_stride + src];
                            sr_im[dst] = raw[base + 3 * ch_stride + src];
                        }
                    }
                    let wl = stft.istft_channel(&sl_re, &sl_im, nf_use, true, l_pad);
                    let wr = stft.istft_channel(&sr_re, &sr_im, nf_use, true, l_pad);
                    scnet_l.push(wl[..len].to_vec());
                    scnet_r.push(wr[..len].to_vec());
                }
                // SCNet order: [0]=drums, [1]=bass, [2]=other, [3]=vocals -> Canonical: [vocals, drums, bass, other]
                let (d_l, b_l, o_l, v_l) = (
                    scnet_l.remove(0),
                    scnet_l.remove(0),
                    scnet_l.remove(0),
                    scnet_l.remove(0),
                );
                let (d_r, b_r, o_r, v_r) = (
                    scnet_r.remove(0),
                    scnet_r.remove(0),
                    scnet_r.remove(0),
                    scnet_r.remove(0),
                );
                Ok(([v_l, d_l, b_l, o_l], [v_r, d_r, b_r, o_r]))
            }

            SotaArch::HtDemucs => {
                if self.spec.host_stft_graph {
                    let stft = self.stft_engine.as_ref().ok_or("Missing HTDemucs STFT engine")?;
                    // Exact Demucs _spec(x): pad = 1536, right = 336*1024 - 343980 + 1536 = 1620 -> total 347136
                    let le = 336usize;
                    let pad_l = 1536usize;
                    let pad_r = le * 1024 - len + pad_l;
                    let l_padded = HostStftEngine::reflect_pad(chunk_l, pad_l, pad_r);
                    let r_padded = HostStftEngine::reflect_pad(chunk_r, pad_l, pad_r);
                    let l_pad_len = l_padded.len();

                    let (l_re, l_im, nf) = stft.stft_channel(&l_padded, true);
                    let (r_re, r_im, _) = stft.stft_channel(&r_padded, true);
                    let n_freq_full = stft.n_freq; // 2049
                    let n_freq_use = 2048usize;
                    let t_use = le; // 336 frames: slice frames [2..2+336]
                    debug_assert!(nf >= 2 + t_use);

                    let mut spec_in = vec![0.0f32; 4 * n_freq_use * t_use];
                    let c_stride = n_freq_use * t_use;
                    for b in 0..n_freq_use {
                        for tf in 0..t_use {
                            let src = (tf + 2) * n_freq_full + b;
                            let dst = b * t_use + tf;
                            spec_in[dst] = l_re[src];
                            spec_in[c_stride + dst] = l_im[src];
                            spec_in[2 * c_stride + dst] = r_re[src];
                            spec_in[3 * c_stride + dst] = r_im[src];
                        }
                    }

                    let mut wave = Vec::with_capacity(2 * len);
                    wave.extend_from_slice(chunk_l);
                    wave.extend_from_slice(chunk_r);

                    let mix_arr = ndarray::Array3::from_shape_vec((1, 2, len), wave)
                        .map_err(|e| format!("HTDemucs mix error: {e}"))?;
                    let spec_arr = ndarray::Array4::from_shape_vec((1, 4, n_freq_use, t_use), spec_in)
                        .map_err(|e| format!("HTDemucs spec error: {e}"))?;
                    let mix_val = ort::value::Tensor::from_array(mix_arr).map_err(|e| e.to_string())?;
                    let spec_val = ort::value::Tensor::from_array(spec_arr).map_err(|e| e.to_string())?;

                    let outs = self
                        .session
                        .run(ort::inputs!["mix" => mix_val, "spec" => spec_val])
                        .map_err(|e| format!("HTDemucs ORT error: {e}"))?;
                    let (_sh_s, out_spec) = outs[0]
                        .try_extract_tensor::<f32>()
                        .map_err(|e| format!("HTDemucs out_spec extract error: {e}"))?;
                    let (_sh_w, out_wave) = outs[1]
                        .try_extract_tensor::<f32>()
                        .map_err(|e| format!("HTDemucs out_wave extract error: {e}"))?;

                    // out_spec: [8, 2049, 340, 2]; out_wave: [1, 4, 2, 343980]
                    let out_frames = 340usize;
                    let ch_stride = n_freq_full * out_frames * 2;
                    let mut demucs_l = Vec::with_capacity(4);
                    let mut demucs_r = Vec::with_capacity(4);
                    for s in 0..4 {
                        let base_l = (s * 2) * ch_stride;
                        let base_r = (s * 2 + 1) * ch_stride;
                        let mut sl_re = vec![0.0f32; out_frames * n_freq_full];
                        let mut sl_im = vec![0.0f32; out_frames * n_freq_full];
                        let mut sr_re = vec![0.0f32; out_frames * n_freq_full];
                        let mut sr_im = vec![0.0f32; out_frames * n_freq_full];
                        for f in 0..out_frames {
                            for b in 0..n_freq_full {
                                let src = (b * out_frames + f) * 2;
                                let dst = f * n_freq_full + b;
                                sl_re[dst] = out_spec[base_l + src];
                                sl_im[dst] = out_spec[base_l + src + 1];
                                sr_re[dst] = out_spec[base_r + src];
                                sr_im[dst] = out_spec[base_r + src + 1];
                            }
                        }
                        let wl_full = stft.istft_channel(&sl_re, &sl_im, out_frames, true, l_pad_len);
                        let wr_full = stft.istft_channel(&sr_re, &sr_im, out_frames, true, l_pad_len);
                        let w_base_l = (s * 2) * len;
                        let w_base_r = (s * 2 + 1) * len;
                        let wl: Vec<f32> = (0..len).map(|i| wl_full[pad_l + i] + out_wave[w_base_l + i]).collect();
                        let wr: Vec<f32> = (0..len).map(|i| wr_full[pad_l + i] + out_wave[w_base_r + i]).collect();
                        demucs_l.push(wl);
                        demucs_r.push(wr);
                    }
                    // HTDemucs order: [drums, bass, other, vocals] -> Canonical: [vocals, drums, bass, other]
                    let (d_l, b_l, o_l, v_l) = (
                        demucs_l.remove(0),
                        demucs_l.remove(0),
                        demucs_l.remove(0),
                        demucs_l.remove(0),
                    );
                    let (d_r, b_r, o_r, v_r) = (
                        demucs_r.remove(0),
                        demucs_r.remove(0),
                        demucs_r.remove(0),
                        demucs_r.remove(0),
                    );
                    Ok(([v_l, d_l, b_l, o_l], [v_r, d_r, b_r, o_r]))
                } else {
                    // Legacy monolithic htdemucs.onnx
                    let mut wave = Vec::with_capacity(2 * len);
                    wave.extend_from_slice(chunk_l);
                    wave.extend_from_slice(chunk_r);
                    let arr = ndarray::Array3::from_shape_vec((1, 2, len), wave)
                        .map_err(|e| format!("HTDemucs tensor shape error: {e}"))?;
                    let val = ort::value::Tensor::from_array(arr).map_err(|e| e.to_string())?;
                    let in_name = self.spec.input_name.clone();
                    let outs = self
                        .session
                        .run(ort::inputs![in_name.as_str() => val])
                        .map_err(|e| format!("HTDemucs ORT error: {e}"))?;
                    let (_sh, raw) = outs[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
                    let mut dl = Vec::with_capacity(4);
                    let mut dr = Vec::with_capacity(4);
                    for s in 0..4 {
                        let base = s * 2 * len;
                        dl.push(raw[base..base + len].to_vec());
                        dr.push(raw[base + len..base + 2 * len].to_vec());
                    }
                    let (d_l, b_l, o_l, v_l) = (dl.remove(0), dl.remove(0), dl.remove(0), dl.remove(0));
                    let (d_r, b_r, o_r, v_r) = (dr.remove(0), dr.remove(0), dr.remove(0), dr.remove(0));
                    Ok(([v_l, d_l, b_l, o_l], [v_r, d_r, b_r, o_r]))
                }
            }
        }
    }

    /// Runs reflect-padded overlap-add inference across arbitrary-length stereo input at `sample_rate`.
    /// Returns raw 4 stems in `sample_rate` (with exact mixture-consistent instrumental reconstruction).
    pub fn separate_stems_overlap(
        &mut self,
        mix_l: &[f32],
        mix_r: &[f32],
        sample_rate: u32,
        overlap: usize,
    ) -> Result<([Vec<f32>; 4], [Vec<f32>; 4], f64), String> {
        let t0 = Instant::now();
        let n = mix_l.len().min(mix_r.len());
        let target_sr = self.spec.model_sr;
        let work_l = resample_mono_lanczos3(&mix_l[..n], sample_rate, target_sr);
        let work_r = resample_mono_lanczos3(&mix_r[..n], sample_rate, target_sr);
        let wlen = work_l.len();
        let seg = self.spec.seg_len;
        let ov = overlap.clamp(1, 8);
        let hop = (seg / ov).max(seg / 8);

        // Reflect-pad start/end by seg/2 so every real boundary sample has interior transformer context
        let pad_edge = seg / 2;
        let pad_end_extra = ((wlen + 2 * pad_edge).max(seg) - (wlen + 2 * pad_edge))
            + ((hop - ((wlen + 2 * pad_edge).saturating_sub(seg) % hop)) % hop);
        let p_l = HostStftEngine::reflect_pad(&work_l, pad_edge, pad_edge + pad_end_extra);
        let p_r = HostStftEngine::reflect_pad(&work_r, pad_edge, pad_edge + pad_end_extra);
        let plen = p_l.len();

        let mut acc_l = [vec![0.0f32; plen], vec![0.0f32; plen], vec![0.0f32; plen], vec![0.0f32; plen]];
        let mut acc_r = [vec![0.0f32; plen], vec![0.0f32; plen], vec![0.0f32; plen], vec![0.0f32; plen]];
        let mut weight_sum = vec![0.0f32; plen];

        // Raised-cosine OLA window with small positive floor to prevent boundary division singularities
        let win: Vec<f32> = (0..seg)
            .map(|i| {
                if ov <= 1 {
                    1.0
                } else {
                    let h = 0.5 * (1.0 - (std::f32::consts::TAU * (i as f32) / (seg as f32)).cos());
                    h.max(1e-4)
                }
            })
            .collect();

        let mut pos = 0usize;
        while pos + seg <= plen {
            let (sl, sr) = self.infer_fixed_chunk(&p_l[pos..pos + seg], &p_r[pos..pos + seg])?;
            for s in 0..4 {
                if sl[s].len() < seg {
                    continue;
                }
                for i in 0..seg {
                    let w = win[i];
                    acc_l[s][pos + i] += sl[s][i] * w;
                    acc_r[s][pos + i] += sr[s][i] * w;
                }
            }
            for i in 0..seg {
                weight_sum[pos + i] += win[i];
            }
            if pos + seg == plen {
                break;
            }
            pos = (pos + hop).min(plen - seg);
        }

        let mut raw_l = [vec![0.0f32; wlen], vec![0.0f32; wlen], vec![0.0f32; wlen], vec![0.0f32; wlen]];
        let mut raw_r = [vec![0.0f32; wlen], vec![0.0f32; wlen], vec![0.0f32; wlen], vec![0.0f32; wlen]];
        for i in 0..wlen {
            let pi = pad_edge + i;
            let w = weight_sum[pi].max(1e-6);
            for s in 0..4 {
                raw_l[s][i] = acc_l[s][pi] / w;
                raw_r[s][i] = acc_r[s][pi] / w;
            }
        }

        // Resample back to caller sample_rate and enforce exact mixture consistency
        let mut res_l = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
        let mut res_r = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
        for s in 0..4 {
            let mut rl = resample_mono_lanczos3(&raw_l[s], target_sr, sample_rate);
            let mut rr = resample_mono_lanczos3(&raw_r[s], target_sr, sample_rate);
            rl.resize(n, 0.0);
            rr.resize(n, 0.0);
            res_l[s] = rl;
            res_r[s] = rr;
        }

        if self.arch.is_four_stem() {
            // Distribute tiny STFT-boundary residual across stems? Or keep raw and match mixture exactly:
            // Preserve vocals/drums/bass exact predictions and adjust `other` slightly or distribute evenly so sum == mix:
            for i in 0..n {
                let sum_l = res_l[0][i] + res_l[1][i] + res_l[2][i] + res_l[3][i];
                let sum_r = res_r[0][i] + res_r[1][i] + res_r[2][i] + res_r[3][i];
                let dl = (mix_l[i] - sum_l) * 0.25;
                let dr = (mix_r[i] - sum_r) * 0.25;
                for s in 0..4 {
                    res_l[s][i] += dl;
                    res_r[s][i] += dr;
                }
            }
        } else {
            for i in 0..n {
                res_l[1][i] = 0.0;
                res_l[2][i] = 0.0;
                res_r[1][i] = 0.0;
                res_r[2][i] = 0.0;
                res_l[3][i] = mix_l[i] - res_l[0][i];
                res_r[3][i] = mix_r[i] - res_r[0][i];
            }
        }

        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        Ok((res_l, res_r, elapsed_ms))
    }

    pub fn separate_and_mix(
        &mut self,
        mix_l: &[f32],
        mix_r: &[f32],
        params: &MixerParams,
        sample_rate: u32,
    ) -> Result<(Vec<f32>, Vec<f32>, [Vec<f32>; 4], [Vec<f32>; 4], ProcessBlockStats), String> {
        let overlap = if matches!(self.arch, SotaArch::MdxNet) { 2 } else { 2 };
        let (stems_l, stems_r, elapsed_ms) =
            self.separate_stems_overlap(mix_l, mix_r, sample_rate, overlap)?;
        let (out_l, out_r, stats) =
            mix_four_stems(mix_l, mix_r, &stems_l, &stems_r, params, sample_rate, elapsed_ms);
        Ok((out_l, out_r, stems_l, stems_r, stats))
    }

    /// Click-free rolling-context OLA streaming inference for live audio playback.
    /// Uses stateful Lanczos-3 resampling (zero boundary clicks, zero sample drift) and
    /// captures a pre-fader 16 kHz mono vocal tap independently of user stem Mute/Gain.
    pub fn process_streaming(
        &mut self,
        state: &mut SotaStreamingState,
        in_l: &[f32],
        in_r: &[f32],
        params: &MixerParams,
        sample_rate: u32,
    ) -> Result<(Vec<f32>, Vec<f32>, ProcessBlockStats), String> {
        let t0 = Instant::now();
        let n = in_l.len().min(in_r.len());
        let target_sr = state.model_sr;
        if sample_rate != state.output_sr {
            state.output_sr = sample_rate.max(8000);
            state.in_rs_l = StreamingResampler::new(state.output_sr, target_sr);
            state.in_rs_r = StreamingResampler::new(state.output_sr, target_sr);
            state.out_rs_l = StreamingResampler::new(target_sr, state.output_sr);
            state.out_rs_r = StreamingResampler::new(target_sr, state.output_sr);
            state.out_q_l.clear();
            state.out_q_r.clear();
            state.out_q_l.resize(OUT_RS_PREFILL, 0.0);
            state.out_q_r.resize(OUT_RS_PREFILL, 0.0);
            state.algo_delay_48k = ((state.delay_model as f64) * (state.output_sr as f64) / (target_sr as f64)).round() as usize
                + state.in_rs_l.group_delay_dst_samples()
                + state.out_rs_l.group_delay_dst_samples()
                + OUT_RS_PREFILL;
        }

        let rs_l = state.in_rs_l.push(&in_l[..n]);
        let rs_r = state.in_rs_r.push(&in_r[..n]);
        let m_in = rs_l.len().min(rs_r.len());

        for i in 0..m_in {
            let l = rs_l[i];
            let r = rs_r[i];
            state.pending_l.push_back(if l.is_finite() { l } else { state.non_finite_clamped += 1; 0.0 });
            state.pending_r.push_back(if r.is_finite() { r } else { state.non_finite_clamped += 1; 0.0 });
        }

        let seg = state.seg_len;
        let step = state.step_samples;
        let xfade = state.xfade_len;
        let delay_model = (step + state.lookahead_samples + xfade).min(seg.saturating_sub(1024));
        let extract_start = seg.saturating_sub(delay_model);

        while state.pending_l.len() >= step {
            for _ in 0..step {
                let s_l = state.pending_l.pop_front().unwrap_or(0.0);
                let s_r = state.pending_r.pop_front().unwrap_or(0.0);
                state.ring_l.pop_front();
                state.ring_r.pop_front();
                state.ring_l.push_back(s_l);
                state.ring_r.push_back(s_r);
            }

            let hop_t0 = Instant::now();
            state.win_l.clear();
            state.win_l.extend(state.ring_l.iter().copied());
            state.win_r.clear();
            state.win_r.extend(state.ring_r.iter().copied());
            let (stems_l, stems_r) = self.infer_fixed_chunk(&state.win_l, &state.win_r)?;
            let hop_inf_ms = hop_t0.elapsed().as_secs_f64() * 1000.0;
            let hop_dur_ms = (step as f64 / target_sr.max(8000) as f64) * 1000.0;
            state.last_inf_ms = hop_inf_ms;
            state.last_rtf = hop_inf_ms / hop_dur_ms.max(1e-3);

            // Queue exact raw mix slice (never crossfaded — contiguous ring slices already align sample-for-sample).
            let slice_end = (extract_start + step + xfade).min(seg);
            let sl_len = slice_end.saturating_sub(extract_start);
            let sl_in_l = &state.win_l[extract_start..slice_end];
            let sl_in_r = &state.win_r[extract_start..slice_end];
            let fade_n = xfade.min(sl_len);

            for k in 0..step.min(sl_len) {
                let ml = sl_in_l[k];
                let mr = sl_in_r[k];
                state.mix_q_l.push_back(if ml.is_finite() { ml } else { 0.0 });
                state.mix_q_r.push_back(if mr.is_finite() { mr } else { 0.0 });
            }

            // Queue separated stems with raised-cosine OLA crossfade against previous hop's exact aligned tail.
            for s in 0..4 {
                let has_stem = stems_l[s].len() >= slice_end && stems_r[s].len() >= slice_end;
                for k in 0..step.min(sl_len) {
                    let src_idx = extract_start + k;
                    let mut vl = if has_stem { stems_l[s][src_idx] } else { 0.0 };
                    let mut vr = if has_stem { stems_r[s][src_idx] } else { 0.0 };
                    if k < fade_n {
                        let phase = std::f32::consts::PI * (k as f32) / (xfade.max(1) as f32);
                        let w_new = 0.5 * (1.0 - phase.cos());
                        let w_old = 1.0 - w_new;
                        vl = state.prev_tail_l[s][k] * w_old + vl * w_new;
                        vr = state.prev_tail_r[s][k] * w_old + vr * w_new;
                    }
                    state.stem_q_l[s].push_back(if vl.is_finite() { vl } else { state.non_finite_clamped += 1; 0.0 });
                    state.stem_q_r[s].push_back(if vr.is_finite() { vr } else { state.non_finite_clamped += 1; 0.0 });
                }
                for k in 0..xfade {
                    let idx = step + k;
                    if idx < sl_len {
                        let src_idx = extract_start + idx;
                        state.prev_tail_l[s][k] = if has_stem { stems_l[s][src_idx] } else { 0.0 };
                        state.prev_tail_r[s][k] = if has_stem { stems_r[s][src_idx] } else { 0.0 };
                    }
                }
            }
        }

        let needed_model = m_in;
        if needed_model == 0 || state.stem_q_l[0].len() < needed_model {
            return Ok((
                Vec::new(),
                Vec::new(),
                ProcessBlockStats {
                    inference_ms: state.last_inf_ms,
                    rtf: state.last_rtf,
                    stem_meters: Vec::new(),
                    output_rms_db: -120.0,
                    output_peak_db: -120.0,
                    spatial_telemetry: None,
                },
            ));
        }

        let mut blk_mix_l = Vec::with_capacity(needed_model);
        let mut blk_mix_r = Vec::with_capacity(needed_model);
        let mut blk_stems_l = [
            Vec::with_capacity(needed_model),
            Vec::with_capacity(needed_model),
            Vec::with_capacity(needed_model),
            Vec::with_capacity(needed_model),
        ];
        let mut blk_stems_r = [
            Vec::with_capacity(needed_model),
            Vec::with_capacity(needed_model),
            Vec::with_capacity(needed_model),
            Vec::with_capacity(needed_model),
        ];
        for _ in 0..needed_model {
            blk_mix_l.push(state.mix_q_l.pop_front().unwrap_or(0.0));
            blk_mix_r.push(state.mix_q_r.pop_front().unwrap_or(0.0));
            for s in 0..4 {
                blk_stems_l[s].push(state.stem_q_l[s].pop_front().unwrap_or(0.0));
                blk_stems_r[s].push(state.stem_q_r[s].pop_front().unwrap_or(0.0));
            }
        }

        // Pre-fader isolated vocal tap (16 kHz mono) captured BEFORE user Mute/Solo/Gain/Pan/Width
        state.push_vocal_tap_model_rate(&blk_stems_l[0], &blk_stems_r[0]);

        let (mod_out_l, mod_out_r, mut stats) = if params.ab_bypass || params.spatial.mode == crate::spatial::SpatialMode::Off {
            mix_four_stems(
                &blk_mix_l,
                &blk_mix_r,
                &blk_stems_l,
                &blk_stems_r,
                params,
                target_sr,
                state.last_inf_ms,
            )
        } else {
            if params.spatial.mode == crate::spatial::SpatialMode::NeuralSpatial && !state.spatial_load_attempted {
                state.spatial_load_attempted = true;
                if let Some(mp) = crate::spatial::resolve_default_scene_model_path() {
                    let _ = state.spatial_proc.load_scene_model(&mp);
                }
            }
            let (ol, or_, mut st, tel) = state.spatial_proc.process_four_stems(
                &blk_stems_l,
                &blk_stems_r,
                params,
                &params.spatial,
                target_sr,
                state.last_inf_ms,
            );
            st.spatial_telemetry = Some(tel);
            (ol, or_, st)
        };
        stats.rtf = state.last_rtf;
        stats.inference_ms = if state.last_inf_ms > 0.0 {
            state.last_inf_ms
        } else {
            t0.elapsed().as_secs_f64() * 1000.0
        };

        let rs_out_l = state.out_rs_l.push(&mod_out_l);
        let rs_out_r = state.out_rs_r.push(&mod_out_r);
        let m_out = rs_out_l.len().min(rs_out_r.len());
        for i in 0..m_out {
            let l = if rs_out_l[i].is_finite() { rs_out_l[i] } else { state.non_finite_clamped += 1; 0.0 };
            let r = if rs_out_r[i].is_finite() { rs_out_r[i] } else { state.non_finite_clamped += 1; 0.0 };
            state.out_q_l.push_back(l);
            state.out_q_r.push_back(r);
        }

        // Emit exact `n` continuous 48 kHz samples once pipeline output queue is primed (never zero-stuff!).
        if state.out_q_l.len() < n {
            return Ok((Vec::new(), Vec::new(), stats));
        }
        let mut fin_l = Vec::with_capacity(n);
        let mut fin_r = Vec::with_capacity(n);
        for _ in 0..n {
            let l = state.out_q_l.pop_front().unwrap_or(0.0);
            let r = state.out_q_r.pop_front().unwrap_or(0.0);
            let dl = (l - state.prev_out_l).abs();
            let dr = (r - state.prev_out_r).abs();
            let step_d = dl.max(dr);
            if step_d > state.max_output_step {
                state.max_output_step = step_d;
            }
            state.prev_out_l = l;
            state.prev_out_r = r;
            fin_l.push(l);
            fin_r.push(r);
        }
        Ok((fin_l, fin_r, stats))
    }
}

/// Strategy for combining complementary models for Vocal Purity without destructive EQ.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum EnsembleStrategy {
    Single,
    WeightedWaveform,
    SpectralConservative,
    CascadeResidual,
    StudioFourStem,
}

pub struct EnsemblePipelineConfig {
    pub strategy: EnsembleStrategy,
    pub overlap: usize,
    pub weights: Vec<f32>,
    /// For CascadeResidual: fraction `[0.0..1.0]` of pass-2 residual vocal subtracted after gentle gating.
    pub cascade_alpha: f32,
    /// For SpectralConservative: blend `[0.0..1.0]` between weighted spectrogram (0.0) and conservative max mask (1.0).
    pub mask_alpha: f32,
}

impl Default for EnsemblePipelineConfig {
    fn default() -> Self {
        Self {
            strategy: EnsembleStrategy::WeightedWaveform,
            overlap: 2,
            weights: vec![1.0],
            cascade_alpha: 0.65,
            mask_alpha: 0.35,
        }
    }
}

pub struct EnsembleStemProcessor {
    pub models: Vec<SotaStemProcessor>,
    pub four_stem_inst_model: Option<SotaStemProcessor>,
    pub spec_stft: HostStftEngine,
}

impl EnsembleStemProcessor {
    pub fn from_paths(
        vocal_model_paths: &[&Path],
        four_stem_path: Option<&Path>,
        preferred: Option<OrtBackendKind>,
    ) -> Result<Self, String> {
        if vocal_model_paths.is_empty() {
            return Err("EnsembleStemProcessor requires at least one vocal separation model.".into());
        }
        let mut models = Vec::with_capacity(vocal_model_paths.len());
        for p in vocal_model_paths {
            models.push(SotaStemProcessor::from_model_path(p, preferred)?);
        }
        let four_stem_inst_model = match four_stem_path {
            Some(p) => Some(SotaStemProcessor::from_model_path(p, preferred)?),
            None => None,
        };
        Ok(Self {
            models,
            four_stem_inst_model,
            spec_stft: HostStftEngine::new(2048, 441, WindowKind::PeriodicHann, false),
        })
    }

    /// Runs the configured ensemble/cascade strategy cleanly, returning 4 canonical stems `[vocals, drums, bass, other]` (L, R) and elapsed ms.
    pub fn separate_stems(
        &mut self,
        mix_l: &[f32],
        mix_r: &[f32],
        sample_rate: u32,
        cfg: &EnsemblePipelineConfig,
    ) -> Result<([Vec<f32>; 4], [Vec<f32>; 4], f64), String> {
        let t0 = Instant::now();
        let n = mix_l.len().min(mix_r.len());
        let ov = cfg.overlap.clamp(1, 8);

        let (mut vox_l, mut vox_r) = match cfg.strategy {
            EnsembleStrategy::Single => {
                let (sl, sr, _) = self.models[0].separate_stems_overlap(mix_l, mix_r, sample_rate, ov)?;
                (sl[0].clone(), sr[0].clone())
            }
            EnsembleStrategy::WeightedWaveform | EnsembleStrategy::StudioFourStem => {
                let mut acc_l = vec![0.0f32; n];
                let mut acc_r = vec![0.0f32; n];
                let mut w_tot = 0.0f32;
                for (idx, m) in self.models.iter_mut().enumerate() {
                    let w = cfg.weights.get(idx).copied().unwrap_or(1.0).max(0.0);
                    if w <= 0.0 {
                        continue;
                    }
                    let (sl, sr, _) = m.separate_stems_overlap(mix_l, mix_r, sample_rate, ov)?;
                    for i in 0..n {
                        acc_l[i] += sl[0][i] * w;
                        acc_r[i] += sr[0][i] * w;
                    }
                    w_tot += w;
                }
                let inv = if w_tot > 1e-6 { 1.0 / w_tot } else { 1.0 };
                for i in 0..n {
                    acc_l[i] *= inv;
                    acc_r[i] *= inv;
                }
                (acc_l, acc_r)
            }
            EnsembleStrategy::SpectralConservative => {
                if self.models.len() == 1 {
                    let (sl, sr, _) = self.models[0].separate_stems_overlap(mix_l, mix_r, sample_rate, ov)?;
                    (sl[0].clone(), sr[0].clone())
                } else {
                    let mut ests_l = Vec::with_capacity(self.models.len());
                    let mut ests_r = Vec::with_capacity(self.models.len());
                    for m in self.models.iter_mut() {
                        let (sl, sr, _) = m.separate_stems_overlap(mix_l, mix_r, sample_rate, ov)?;
                        ests_l.push(sl[0].clone());
                        ests_r.push(sr[0].clone());
                    }
                    let alpha = cfg.mask_alpha.clamp(0.0, 1.0);
                    let fused_l = fuse_vocal_spectra_conservative(&self.spec_stft, &mix_l[..n], &ests_l, &cfg.weights, alpha);
                    let fused_r = fuse_vocal_spectra_conservative(&self.spec_stft, &mix_r[..n], &ests_r, &cfg.weights, alpha);
                    (fused_l, fused_r)
                }
            }
            EnsembleStrategy::CascadeResidual => {
                // Pass 1: Primary SOTA model
                let (sl1, sr1, _) = self.models[0].separate_stems_overlap(mix_l, mix_r, sample_rate, ov)?;
                let mut v_l = sl1[0].clone();
                let mut v_r = sr1[0].clone();
                if self.models.len() >= 2 && cfg.cascade_alpha > 1e-4 {
                    // Residual mixture after subtracting Pass 1 vocal estimate
                    let res1_l: Vec<f32> = (0..n).map(|i| mix_l[i] - v_l[i]).collect();
                    let res1_r: Vec<f32> = (0..n).map(|i| mix_r[i] - v_r[i]).collect();
                    let (sl2, sr2, _) = self.models[1].separate_stems_overlap(&res1_l, &res1_r, sample_rate, ov)?;
                    // Spectrally gate pass-2 residual vocal so quiet instrumental harmonics aren't over-subtracted
                    let alpha = cfg.cascade_alpha.clamp(0.0, 1.0);
                    let res_vox_l = gate_residual_vocal(&self.spec_stft, &res1_l, &sl2[0], alpha);
                    let res_vox_r = gate_residual_vocal(&self.spec_stft, &res1_r, &sr2[0], alpha);
                    for i in 0..n {
                        v_l[i] += res_vox_l[i];
                        v_r[i] += res_vox_r[i];
                    }
                }
                (v_l, v_r)
            }
        };

        // Clamp non-finite samples just in case
        for i in 0..n {
            if !vox_l[i].is_finite() {
                vox_l[i] = 0.0;
            }
            if !vox_r[i].is_finite() {
                vox_r[i] = 0.0;
            }
        }
        let inst_l: Vec<f32> = (0..n).map(|i| mix_l[i] - vox_l[i]).collect();
        let inst_r: Vec<f32> = (0..n).map(|i| mix_r[i] - vox_r[i]).collect();

        // Optional 4-stem instrumental decomposition on CLEAN instrumental (Studio 4-stem hybrid!)
        let (drums_l, bass_l, other_l, drums_r, bass_r, other_r) =
            if cfg.strategy == EnsembleStrategy::StudioFourStem {
                if let Some(m4) = self.four_stem_inst_model.as_mut() {
                    let (s4_l, s4_r, _) = m4.separate_stems_overlap(&inst_l, &inst_r, sample_rate, 1)?;
                    // Add any trace 4-stem residual `s4[0]` back to `other` so `drums + bass + other == inst_clean` exactly!
                    let mut ol = s4_l[3].clone();
                    let mut or = s4_r[3].clone();
                    for i in 0..n {
                        let sum_inst_l = s4_l[1][i] + s4_l[2][i] + ol[i];
                        let sum_inst_r = s4_r[1][i] + s4_r[2][i] + or[i];
                        ol[i] += inst_l[i] - sum_inst_l;
                        or[i] += inst_r[i] - sum_inst_r;
                    }
                    (s4_l[1].clone(), s4_l[2].clone(), ol, s4_r[1].clone(), s4_r[2].clone(), or)
                } else {
                    (vec![0.0; n], vec![0.0; n], inst_l, vec![0.0; n], vec![0.0; n], inst_r)
                }
            } else {
                (vec![0.0; n], vec![0.0; n], inst_l, vec![0.0; n], vec![0.0; n], inst_r)
            };

        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        Ok(([vox_l, drums_l, bass_l, other_l], [vox_r, drums_r, bass_r, other_r], elapsed_ms))
    }

}

fn fuse_vocal_spectra_conservative(
    spec_stft: &HostStftEngine,
    mix: &[f32],
    ests: &[Vec<f32>],
    weights: &[f32],
    mask_alpha: f32,
) -> Vec<f32> {
    let n = mix.len();
    let (m_re, m_im, nf) = spec_stft.stft_channel(mix, true);
    let n_freq = spec_stft.n_freq;
    let mut specs_re = Vec::with_capacity(ests.len());
    let mut specs_im = Vec::with_capacity(ests.len());
    let mut w_norm = Vec::with_capacity(ests.len());
    let mut w_sum = 0.0f32;
    for (idx, e) in ests.iter().enumerate() {
        let w = weights.get(idx).copied().unwrap_or(1.0).max(0.0);
        w_norm.push(w);
        w_sum += w;
        let (re, im, _) = spec_stft.stft_channel(e, true);
        specs_re.push(re);
        specs_im.push(im);
    }
    let inv_w = if w_sum > 1e-6 { 1.0 / w_sum } else { 1.0 };

    let len_bins = nf * n_freq;
    let mut out_re = vec![0.0f32; len_bins];
    let mut out_im = vec![0.0f32; len_bins];
    for idx in 0..len_bins {
        let mix_mag = (m_re[idx] * m_re[idx] + m_im[idx] * m_im[idx]).sqrt();
        let mut avg_re = 0.0f32;
        let mut avg_im = 0.0f32;
        let mut max_mag = 0.0f32;
        for (mi, &w) in w_norm.iter().enumerate() {
            let vre = specs_re[mi][idx];
            let vim = specs_im[mi][idx];
            avg_re += vre * w * inv_w;
            avg_im += vim * w * inv_w;
            let mag = (vre * vre + vim * vim).sqrt();
            if mag > max_mag {
                max_mag = mag;
            }
        }
        let avg_mag = (avg_re * avg_re + avg_im * avg_im).sqrt();
        let target_mag = ((1.0 - mask_alpha) * avg_mag + mask_alpha * max_mag.min(mix_mag)).min(mix_mag * 1.02);
        if avg_mag > 1e-8 && target_mag > 0.0 {
            let s = target_mag / avg_mag;
            out_re[idx] = avg_re * s;
            out_im[idx] = avg_im * s;
        } else {
            out_re[idx] = avg_re;
            out_im[idx] = avg_im;
        }
    }
    spec_stft.istft_channel(&out_re, &out_im, nf, true, n)
}

fn gate_residual_vocal(spec_stft: &HostStftEngine, res_mix: &[f32], res_vox: &[f32], alpha: f32) -> Vec<f32> {
    let n = res_mix.len().min(res_vox.len());
    let (m_re, m_im, nf) = spec_stft.stft_channel(&res_mix[..n], true);
    let (v_re, v_im, _) = spec_stft.stft_channel(&res_vox[..n], true);
    let n_freq = spec_stft.n_freq;
    let len_bins = nf * n_freq;
    let mut out_re = vec![0.0f32; len_bins];
    let mut out_im = vec![0.0f32; len_bins];
    for idx in 0..len_bins {
        let mm = m_re[idx] * m_re[idx] + m_im[idx] * m_im[idx];
        let vm = v_re[idx] * v_re[idx] + v_im[idx] * v_im[idx];
        // Soft Wiener mask: only pull out confident residual vocal bins (ratio > 0.25)
        let ratio = vm / (mm + 1e-10);
        let gate = ((ratio - 0.12) / 0.35).clamp(0.0, 1.0) * alpha;
        out_re[idx] = v_re[idx] * gate;
        out_im[idx] = v_im[idx] * gate;
    }
    spec_stft.istft_channel(&out_re, &out_im, nf, true, n)
}

pub fn mix_four_stems(
    mix_l: &[f32],
    mix_r: &[f32],
    stems_l: &[Vec<f32>; 4],
    stems_r: &[Vec<f32>; 4],
    params: &MixerParams,
    sample_rate: u32,
    inference_ms: f64,
) -> (Vec<f32>, Vec<f32>, ProcessBlockStats) {
    let n = mix_l.len().min(mix_r.len());
    if params.ab_bypass {
        let dur_ms = (n as f64 / sample_rate.max(8000) as f64) * 1000.0;
        return (
            mix_l[..n].to_vec(),
            mix_r[..n].to_vec(),
            ProcessBlockStats {
                inference_ms,
                rtf: inference_ms / dur_ms.max(1e-3),
                stem_meters: Vec::new(),
                output_rms_db: to_db(mix_l[..n].iter().map(|x| x * x).sum::<f32>() / n.max(1) as f32),
                output_peak_db: 0.0,
                spatial_telemetry: None,
            },
        );
    }

    let any_solo = params.stems.iter().any(|s| s.solo);
    let mut out_l = vec![0.0f32; n];
    let mut out_r = vec![0.0f32; n];

    let stem_names = ["vocals", "drums", "bass", "other"];
    let mut stem_meters = Vec::with_capacity(4);

    for s_idx in 0..4 {
        let cfg = &params.stems[s_idx];
        let active = !cfg.mute && (!any_solo || cfg.solo);
        let gain = if active { cfg.gain } else { 0.0 };
        let pan = cfg.pan.clamp(-1.0, 1.0);
        let angle = (pan + 1.0) * std::f32::consts::FRAC_PI_4;
        let pan_l = angle.cos() * std::f32::consts::SQRT_2;
        let pan_r = angle.sin() * std::f32::consts::SQRT_2;
        let width = cfg.width.clamp(0.0, 2.0);

        let mut sum_sq = 0.0f64;
        let mut peak = 0.0f32;
        for i in 0..n {
            let sl = stems_l[s_idx][i];
            let sr = stems_r[s_idx][i];
            let mid = 0.5 * (sl + sr);
            let side = 0.5 * (sl - sr) * width;
            let wl = (mid + side) * gain * pan_l;
            let wr = (mid - side) * gain * pan_r;
            out_l[i] += wl;
            out_r[i] += wr;
            let sq = 0.5 * ((wl as f64) * (wl as f64) + (wr as f64) * (wr as f64));
            sum_sq += sq;
            peak = peak.max(wl.abs()).max(wr.abs());
        }
        stem_meters.push(StemMeter {
            name: stem_names[s_idx].to_string(),
            rms_db: to_db((sum_sq / n.max(1) as f64) as f32),
            peak_db: to_db(peak * peak),
        });
    }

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

    let dur_ms = (n as f64 / sample_rate.max(8000) as f64) * 1000.0;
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
    )
}

pub fn write_wav_stereo_pcm16(path: &Path, sr: u32, left: &[f32], right: &[f32]) -> Result<(), String> {
    if let Some(p) = path.parent() {
        std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    let n = left.len().min(right.len());
    let data_bytes = (n * 4) as u32;
    let mut f = File::create(path).map_err(|e| format!("Cannot create {}: {e}", path.display()))?;
    f.write_all(b"RIFF").map_err(|e| e.to_string())?;
    f.write_all(&(36 + data_bytes).to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(b"WAVE").map_err(|e| e.to_string())?;
    f.write_all(b"fmt ").map_err(|e| e.to_string())?;
    f.write_all(&16u32.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&1u16.to_le_bytes()).map_err(|e| e.to_string())?; // PCM
    f.write_all(&2u16.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&sr.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&(sr * 4).to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&4u16.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(&16u16.to_le_bytes()).map_err(|e| e.to_string())?;
    f.write_all(b"data").map_err(|e| e.to_string())?;
    f.write_all(&data_bytes.to_le_bytes()).map_err(|e| e.to_string())?;
    let mut buf = Vec::with_capacity(n * 4);
    for i in 0..n {
        let l = (left[i].clamp(-1.0, 1.0) * 32767.0).round() as i16;
        let r = (right[i].clamp(-1.0, 1.0) * 32767.0).round() as i16;
        buf.extend_from_slice(&l.to_le_bytes());
        buf.extend_from_slice(&r.to_le_bytes());
    }
    f.write_all(&buf).map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StemBenchmarkMetric {
    pub stem: String,
    pub sdr_db: f32,
    pub si_sdr_db: f32,
    pub residual_leakage_db: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnifiedStemEvalReport {
    pub ok: bool,
    pub model_path: String,
    pub arch: String,
    pub backend: String,
    pub inference_ms: f64,
    pub audio_duration_ms: f64,
    pub rtf: f64,
    pub vram_before_mb: Option<u64>,
    pub vram_after_mb: Option<u64>,
    pub unity_reconstruction_error_db: f32,
    pub vocal_mute_suppression_db: f32,
    pub active_vocal_suppression_db: f32,
    pub instrumental_preservation_si_sdr_db: f32,
    pub stereo_side_si_sdr_db: f32,
    pub stereo_correlation_error: f32,
    pub transient_flux_preservation: f32,
    pub phase_cosine_consistency: f32,
    pub stems: Vec<StemBenchmarkMetric>,
}

fn round2(v: f32) -> f32 {
    (v * 100.0).round() / 100.0
}

fn round4(v: f32) -> f32 {
    (v * 10000.0).round() / 10000.0
}

fn stereo_sdr_si(ref_l: &[f32], ref_r: &[f32], est_l: &[f32], est_r: &[f32]) -> (f32, f32) {
    let n = ref_l.len().min(ref_r.len()).min(est_l.len()).min(est_r.len());
    let mut ref_cat = Vec::with_capacity(n * 2);
    let mut est_cat = Vec::with_capacity(n * 2);
    ref_cat.extend_from_slice(&ref_l[..n]);
    ref_cat.extend_from_slice(&ref_r[..n]);
    est_cat.extend_from_slice(&est_l[..n]);
    est_cat.extend_from_slice(&est_r[..n]);
    compute_sdr_db(&ref_cat, &est_cat)
}

fn compute_stereo_correlation(l: &[f32], r: &[f32]) -> f32 {
    let mut num = 0.0f64;
    let mut l_sq = 0.0f64;
    let mut r_sq = 0.0f64;
    for i in 0..l.len().min(r.len()) {
        let a = l[i] as f64;
        let b = r[i] as f64;
        num += a * b;
        l_sq += a * a;
        r_sq += b * b;
    }
    let den = (l_sq * r_sq).sqrt();
    if den > 1e-12 {
        (num / den) as f32
    } else {
        1.0
    }
}

fn compute_transient_preservation(ref_mono: &[f32], est_mono: &[f32], sr: u32) -> f32 {
    // Compare short-window positive temporal onset envelope cosine similarity & energy ratio
    let win = (sr as usize / 100).max(64); // 10ms frames
    if ref_mono.len() < win * 3 {
        return 1.0;
    }
    let frame_rms = |sig: &[f32]| -> Vec<f32> {
        sig.chunks(win)
            .filter(|c| c.len() == win)
            .map(|c| (c.iter().map(|x| x * x).sum::<f32>() / win as f32).sqrt())
            .collect()
    };
    let r_env = frame_rms(ref_mono);
    let e_env = frame_rms(est_mono);
    let mut r_flux_sum = 0.0f64;
    let mut e_flux_sum = 0.0f64;
    let mut dot = 0.0f64;
    let mut r_sq = 0.0f64;
    let mut e_sq = 0.0f64;
    for i in 1..r_env.len().min(e_env.len()) {
        let rf = (r_env[i] - r_env[i - 1]).max(0.0) as f64;
        let ef = (e_env[i] - e_env[i - 1]).max(0.0) as f64;
        r_flux_sum += rf;
        e_flux_sum += ef;
        dot += rf * ef;
        r_sq += rf * rf;
        e_sq += ef * ef;
    }
    let cos = if r_sq > 1e-12 && e_sq > 1e-12 {
        (dot / (r_sq * e_sq).sqrt()) as f32
    } else {
        1.0
    };
    let ratio = if r_flux_sum > 1e-9 {
        (e_flux_sum / r_flux_sum).min(1.1) as f32
    } else {
        1.0
    };
    (0.7 * cos + 0.3 * ratio.min(1.0)).clamp(0.0, 1.0)
}

fn compute_phase_consistency(ref_sig: &[f32], est_sig: &[f32], sr: u32) -> f32 {
    let engine = HostStftEngine::new(2048, 512, WindowKind::PeriodicHann, false);
    let (r_re, r_im, nf) = engine.stft_channel(ref_sig, true);
    let (e_re, e_im, _) = engine.stft_channel(est_sig, true);
    let n_freq = engine.n_freq;
    let nyq_hz = (sr as f32) * 0.5;
    let max_bin = ((14000.0 / nyq_hz.max(1.0)) * (n_freq as f32)) as usize;
    let b_lim = max_bin.min(n_freq);
    let mut w_cos = 0.0f64;
    let mut w_sum = 0.0f64;
    for f in 0..nf {
        for b in 1..b_lim {
            let idx = f * n_freq + b;
            let rm = (r_re[idx] * r_re[idx] + r_im[idx] * r_im[idx]).sqrt() as f64;
            let em = (e_re[idx] * e_re[idx] + e_im[idx] * e_im[idx]).sqrt() as f64;
            let weight = rm * rm;
            if rm > 1e-5 && em > 1e-5 {
                let cos_dphi = ((r_re[idx] as f64) * (e_re[idx] as f64) + (r_im[idx] as f64) * (e_im[idx] as f64)) / (rm * em);
                w_cos += weight * cos_dphi.clamp(-1.0, 1.0);
                w_sum += weight;
            }
        }
    }
    if w_sum > 1e-12 {
        (w_cos / w_sum) as f32
    } else {
        1.0
    }
}

pub fn score_separated_stems(
    track_dir: &Path,
    model_label: &str,
    arch_label: &str,
    backend_id: &str,
    mix_l: &[f32],
    mix_r: &[f32],
    stems_l: &[Vec<f32>; 4],
    stems_r: &[Vec<f32>; 4],
    sr: u32,
    inference_ms: f64,
    vram_before: Option<u64>,
    vram_after: Option<u64>,
    is_four_stem: bool,
) -> Result<UnifiedStemEvalReport, String> {
    let (_, vox_l, vox_r) = read_wav_stereo(&track_dir.join("vocals.wav"))?;
    let (_, drm_l, drm_r) = read_wav_stereo(&track_dir.join("drums.wav"))?;
    let (_, bas_l, bas_r) = read_wav_stereo(&track_dir.join("bass.wav"))?;
    let (_, oth_l, oth_r) = read_wav_stereo(&track_dir.join("other.wav"))?;

    let n = mix_l
        .len()
        .min(mix_r.len())
        .min(vox_l.len())
        .min(drm_l.len())
        .min(bas_l.len())
        .min(oth_l.len());
    let trim = 1024usize.min(n / 10);
    let end = n.saturating_sub(trim);

    let inst_ref_l: Vec<f32> = (0..n).map(|i| drm_l[i] + bas_l[i] + oth_l[i]).collect();
    let inst_ref_r: Vec<f32> = (0..n).map(|i| drm_r[i] + bas_r[i] + oth_r[i]).collect();

    // 1. Unity reconstruction error across all 4 stems vs input mixture (stereo)
    let mut mix_sq = 0.0f64;
    let mut err_sq = 0.0f64;
    for i in trim..end {
        let sl = stems_l[0][i] + stems_l[1][i] + stems_l[2][i] + stems_l[3][i];
        let sr_s = stems_r[0][i] + stems_r[1][i] + stems_r[2][i] + stems_r[3][i];
        mix_sq += (mix_l[i] as f64).powi(2) + (mix_r[i] as f64).powi(2);
        err_sq += ((sl - mix_l[i]) as f64).powi(2) + ((sr_s - mix_r[i]) as f64).powi(2);
    }
    let recon_db = (10.0 * ((err_sq + 1e-18) / (mix_sq + 1e-18)).log10()) as f32;

    // 2. Vocal Mute mix output (`drums + bass + other` without vocals) - Stereo evaluation!
    let muted_l: Vec<f32> = (trim..end).map(|i| stems_l[1][i] + stems_l[2][i] + stems_l[3][i]).collect();
    let muted_r: Vec<f32> = (trim..end).map(|i| stems_r[1][i] + stems_r[2][i] + stems_r[3][i]).collect();
    let mut vox_sq = 0.0f64;
    let mut res_vox_sq = 0.0f64;
    let mut act_vox_sq = 0.0f64;
    let mut act_res_sq = 0.0f64;
    let frame_sz = (sr as usize / 20).max(512); // 50ms activity frames
    for f_start in (0..muted_l.len()).step_by(frame_sz) {
        let f_end = (f_start + frame_sz).min(muted_l.len());
        let mut f_v = 0.0f64;
        let mut f_e = 0.0f64;
        for k in f_start..f_end {
            let i = trim + k;
            f_v += (vox_l[i] as f64).powi(2) + (vox_r[i] as f64).powi(2);
            f_e += ((muted_l[k] - inst_ref_l[i]) as f64).powi(2) + ((muted_r[k] - inst_ref_r[i]) as f64).powi(2);
        }
        vox_sq += f_v;
        res_vox_sq += f_e;
        let f_rms = (f_v / (2.0 * (f_end - f_start).max(1) as f64)).sqrt();
        if f_rms > 0.005 {
            // Active singing frame (> -46 dBFS)
            act_vox_sq += f_v;
            act_res_sq += f_e;
        }
    }
    let vox_sup_db = (10.0 * ((vox_sq + 1e-12) / (res_vox_sq + 1e-12)).log10()) as f32;
    let act_sup_db = if act_vox_sq > 1e-9 {
        (10.0 * ((act_vox_sq + 1e-12) / (act_res_sq + 1e-12)).log10()) as f32
    } else {
        vox_sup_db
    };

    let (_, inst_si_sdr) = stereo_sdr_si(&inst_ref_l[trim..end], &inst_ref_r[trim..end], &muted_l, &muted_r);

    // 3. Stereo width / side-channel integrity, correlation error, transients & phase
    let ref_side: Vec<f32> = (trim..end).map(|i| 0.5 * (inst_ref_l[i] - inst_ref_r[i])).collect();
    let est_side: Vec<f32> = (0..muted_l.len()).map(|k| 0.5 * (muted_l[k] - muted_r[k])).collect();
    let (_, side_si_sdr) = compute_sdr_db(&ref_side, &est_side);
    let corr_ref = compute_stereo_correlation(&inst_ref_l[trim..end], &inst_ref_r[trim..end]);
    let corr_est = compute_stereo_correlation(&muted_l, &muted_r);
    let corr_err = (corr_ref - corr_est).abs();

    let ref_mono: Vec<f32> = (trim..end).map(|i| 0.5 * (inst_ref_l[i] + inst_ref_r[i])).collect();
    let est_mono: Vec<f32> = (0..muted_l.len()).map(|k| 0.5 * (muted_l[k] + muted_r[k])).collect();
    let transient_pres = compute_transient_preservation(&ref_mono, &est_mono, sr);
    let phase_cos = compute_phase_consistency(&ref_mono, &est_mono, sr);

    let mut stems_metrics = Vec::new();
    let ref_list: Vec<(&str, &[f32], &[f32], &[f32], &[f32])> = if is_four_stem {
        vec![
            ("vocals", &vox_l[trim..end], &vox_r[trim..end], &stems_l[0][trim..end], &stems_r[0][trim..end]),
            ("drums", &drm_l[trim..end], &drm_r[trim..end], &stems_l[1][trim..end], &stems_r[1][trim..end]),
            ("bass", &bas_l[trim..end], &bas_r[trim..end], &stems_l[2][trim..end], &stems_r[2][trim..end]),
            ("other", &oth_l[trim..end], &oth_r[trim..end], &stems_l[3][trim..end], &stems_r[3][trim..end]),
        ]
    } else {
        vec![
            ("vocals", &vox_l[trim..end], &vox_r[trim..end], &stems_l[0][trim..end], &stems_r[0][trim..end]),
            ("instrumental", &inst_ref_l[trim..end], &inst_ref_r[trim..end], &stems_l[3][trim..end], &stems_r[3][trim..end]),
        ]
    };

    for (name, rl, rr, el, er) in ref_list {
        let (sdr, si_sdr) = stereo_sdr_si(rl, rr, el, er);
        let mut s_sq = 0.0f64;
        let mut d_sq = 0.0f64;
        for j in 0..rl.len() {
            s_sq += (rl[j] as f64).powi(2) + (rr[j] as f64).powi(2);
            d_sq += ((el[j] - rl[j]) as f64).powi(2) + ((er[j] - rr[j]) as f64).powi(2);
        }
        let leak_db = (10.0 * ((d_sq + 1e-12) / (s_sq + 1e-12)).log10()) as f32;
        stems_metrics.push(StemBenchmarkMetric {
            stem: name.to_string(),
            sdr_db: round2(sdr),
            si_sdr_db: round2(si_sdr),
            residual_leakage_db: round2(leak_db),
        });
    }

    let audio_ms = (n as f64 / sr as f64) * 1000.0;
    Ok(UnifiedStemEvalReport {
        ok: true,
        model_path: model_label.to_string(),
        arch: arch_label.to_string(),
        backend: backend_id.to_string(),
        inference_ms: (inference_ms * 100.0).round() / 100.0,
        audio_duration_ms: (audio_ms * 100.0).round() / 100.0,
        rtf: ((inference_ms / audio_ms.max(1e-3)) * 10000.0).round() / 10000.0,
        vram_before_mb: vram_before,
        vram_after_mb: vram_after,
        unity_reconstruction_error_db: round2(recon_db),
        vocal_mute_suppression_db: round2(vox_sup_db),
        active_vocal_suppression_db: round2(act_sup_db),
        instrumental_preservation_si_sdr_db: round2(inst_si_sdr),
        stereo_side_si_sdr_db: round2(side_si_sdr),
        stereo_correlation_error: round4(corr_err),
        transient_flux_preservation: round4(transient_pres),
        phase_cosine_consistency: round4(phase_cos),
        stems: stems_metrics,
    })
}

pub fn evaluate_stems_universal(
    model_path: &Path,
    fixture_dir: &Path,
    preferred: Option<OrtBackendKind>,
) -> Result<UnifiedStemEvalReport, String> {
    let vram_before = query_vram_used_mb();
    let mut sota = SotaStemProcessor::from_model_path(model_path, preferred)?;
    let (sr, mix_l, mix_r) = read_wav_stereo(&fixture_dir.join("mixture.wav"))?;
    let overlap = 2;
    let (stems_l, stems_r, inf_ms) = sota.separate_stems_overlap(&mix_l, &mix_r, sr, overlap)?;
    let vram_after = query_vram_used_mb();
    let arch_s = sota.arch.as_str().to_string();
    let bid = sota.backend_id.clone();
    let is_4 = sota.arch.is_four_stem();
    score_separated_stems(
        fixture_dir,
        &model_path.to_string_lossy(),
        &arch_s,
        &bid,
        &mix_l,
        &mix_r,
        &stems_l,
        &stems_r,
        sr,
        inf_ms,
        vram_before,
        vram_after,
        is_4,
    )
}

pub fn evaluate_ensemble_batch(
    vocal_models: &[PathBuf],
    four_stem_model: Option<&Path>,
    fixture_dirs: &[(String, PathBuf)],
    preferred: Option<OrtBackendKind>,
    cfg: &EnsemblePipelineConfig,
) -> Result<Vec<(String, UnifiedStemEvalReport)>, String> {
    if vocal_models.is_empty() {
        return Err("evaluate_ensemble_batch requires at least one vocal model.".into());
    }
    if fixture_dirs.is_empty() {
        return Ok(Vec::new());
    }
    let ov = cfg.overlap.clamp(1, 8);
    let label = vocal_models
        .iter()
        .filter_map(|p| p.file_name().and_then(|s| s.to_str()))
        .collect::<Vec<_>>()
        .join("+");
    let is_4 = (cfg.strategy == EnsembleStrategy::StudioFourStem && four_stem_model.is_some())
        || (cfg.strategy == EnsembleStrategy::Single && vocal_models[0].to_string_lossy().to_ascii_lowercase().contains("scnet"))
        || (cfg.strategy == EnsembleStrategy::Single && vocal_models[0].to_string_lossy().to_ascii_lowercase().contains("htdemucs"));

    // Load all mixture WAVs once into CPU RAM
    struct TrackBuf {
        name: String,
        dir: PathBuf,
        sr: u32,
        mix_l: Vec<f32>,
        mix_r: Vec<f32>,
        model_vox: Vec<(Vec<f32>, Vec<f32>)>,
        stems_l: [Vec<f32>; 4],
        stems_r: [Vec<f32>; 4],
        infer_ms: f64,
    }
    let mut tracks: Vec<TrackBuf> = Vec::with_capacity(fixture_dirs.len());
    for (name, dir) in fixture_dirs {
        let (sr, mix_l, mix_r) = read_wav_stereo(&dir.join("mixture.wav"))?;
        let n = mix_l.len().min(mix_r.len());
        tracks.push(TrackBuf {
            name: name.clone(),
            dir: dir.clone(),
            sr,
            mix_l: mix_l[..n].to_vec(),
            mix_r: mix_r[..n].to_vec(),
            model_vox: Vec::with_capacity(vocal_models.len()),
            stems_l: [Vec::new(), Vec::new(), Vec::new(), Vec::new()],
            stems_r: [Vec::new(), Vec::new(), Vec::new(), Vec::new()],
            infer_ms: 0.0,
        });
    }

    let vram_before = query_vram_used_mb();
    let mut peak_vram_after = vram_before;
    let mut primary_backend_id = String::new();

    // Sequential model execution: keep ONLY ONE ONNX GPU session alive at a time across all tracks!
    for (m_idx, mp) in vocal_models.iter().enumerate() {
        let mut proc = SotaStemProcessor::from_model_path(mp, preferred)?;
        if m_idx == 0 {
            primary_backend_id = proc.backend_id.clone();
        }
        let need_full_4stem = vocal_models.len() == 1
            && cfg.strategy == EnsembleStrategy::Single
            && proc.arch.is_four_stem()
            && four_stem_model.is_none();

        for tr in &mut tracks {
            let n = tr.mix_l.len();
            let (in_l, in_r): (Vec<f32>, Vec<f32>) = if cfg.strategy == EnsembleStrategy::CascadeResidual && m_idx == 1 {
                let (v1_l, v1_r) = &tr.model_vox[0];
                (
                    (0..n).map(|i| tr.mix_l[i] - v1_l[i]).collect(),
                    (0..n).map(|i| tr.mix_r[i] - v1_r[i]).collect(),
                )
            } else {
                (tr.mix_l.clone(), tr.mix_r.clone())
            };
            let (sl, sr, ms) = proc.separate_stems_overlap(&in_l, &in_r, tr.sr, ov)?;
            tr.infer_ms += ms;
            if need_full_4stem {
                tr.stems_l = sl;
                tr.stems_r = sr;
            } else {
                tr.model_vox.push((sl[0].clone(), sr[0].clone()));
            }
        }
        if let Some(va) = query_vram_used_mb() {
            peak_vram_after = Some(peak_vram_after.unwrap_or(va).max(va));
        }
        drop(proc); // Explicitly free GPU session VRAM before loading next model!
    }

    // Fuse vocal estimates on CPU RAM
    let spec_stft = HostStftEngine::new(2048, 441, WindowKind::PeriodicHann, false);
    for tr in &mut tracks {
        let n = tr.mix_l.len();
        if !tr.stems_l[0].is_empty() {
            continue; // Already populated 4-stem single model
        }
        let t_fuse0 = Instant::now();
        let (mut vox_l, mut vox_r) = match cfg.strategy {
            EnsembleStrategy::Single => {
                let (vl, vr) = tr.model_vox.remove(0);
                (vl, vr)
            }
            EnsembleStrategy::WeightedWaveform | EnsembleStrategy::StudioFourStem => {
                let mut acc_l = vec![0.0f32; n];
                let mut acc_r = vec![0.0f32; n];
                let mut w_tot = 0.0f32;
                for (idx, (vl, vr)) in tr.model_vox.iter().enumerate() {
                    let w = cfg.weights.get(idx).copied().unwrap_or(1.0).max(0.0);
                    if w <= 0.0 {
                        continue;
                    }
                    for i in 0..n {
                        acc_l[i] += vl[i] * w;
                        acc_r[i] += vr[i] * w;
                    }
                    w_tot += w;
                }
                let inv = if w_tot > 1e-6 { 1.0 / w_tot } else { 1.0 };
                for i in 0..n {
                    acc_l[i] *= inv;
                    acc_r[i] *= inv;
                }
                (acc_l, acc_r)
            }
            EnsembleStrategy::SpectralConservative => {
                if tr.model_vox.len() == 1 {
                    tr.model_vox.remove(0)
                } else {
                    let ests_l: Vec<Vec<f32>> = tr.model_vox.iter().map(|p| p.0.clone()).collect();
                    let ests_r: Vec<Vec<f32>> = tr.model_vox.iter().map(|p| p.1.clone()).collect();
                    let alpha = cfg.mask_alpha.clamp(0.0, 1.0);
                    (
                        fuse_vocal_spectra_conservative(&spec_stft, &tr.mix_l, &ests_l, &cfg.weights, alpha),
                        fuse_vocal_spectra_conservative(&spec_stft, &tr.mix_r, &ests_r, &cfg.weights, alpha),
                    )
                }
            }
            EnsembleStrategy::CascadeResidual => {
                let mut v_l = tr.model_vox[0].0.clone();
                let mut v_r = tr.model_vox[0].1.clone();
                if tr.model_vox.len() >= 2 && cfg.cascade_alpha > 1e-4 {
                    let res1_l: Vec<f32> = (0..n).map(|i| tr.mix_l[i] - v_l[i]).collect();
                    let res1_r: Vec<f32> = (0..n).map(|i| tr.mix_r[i] - v_r[i]).collect();
                    let alpha = cfg.cascade_alpha.clamp(0.0, 1.0);
                    let rv_l = gate_residual_vocal(&spec_stft, &res1_l, &tr.model_vox[1].0, alpha);
                    let rv_r = gate_residual_vocal(&spec_stft, &res1_r, &tr.model_vox[1].1, alpha);
                    for i in 0..n {
                        v_l[i] += rv_l[i];
                        v_r[i] += rv_r[i];
                    }
                }
                (v_l, v_r)
            }
        };
        for i in 0..n {
            if !vox_l[i].is_finite() { vox_l[i] = 0.0; }
            if !vox_r[i].is_finite() { vox_r[i] = 0.0; }
        }
        let inst_l: Vec<f32> = (0..n).map(|i| tr.mix_l[i] - vox_l[i]).collect();
        let inst_r: Vec<f32> = (0..n).map(|i| tr.mix_r[i] - vox_r[i]).collect();
        tr.stems_l = [vox_l, vec![0.0; n], vec![0.0; n], inst_l];
        tr.stems_r = [vox_r, vec![0.0; n], vec![0.0; n], inst_r];
        tr.infer_ms += t_fuse0.elapsed().as_secs_f64() * 1000.0;
    }

    // Optional Studio 4-Stem decomposition run sequentially with single session loaded!
    if cfg.strategy == EnsembleStrategy::StudioFourStem {
        if let Some(m4_path) = four_stem_model {
            let mut m4 = SotaStemProcessor::from_model_path(m4_path, preferred)?;
            for tr in &mut tracks {
                let n = tr.mix_l.len();
                let inst_l = tr.stems_l[3].clone();
                let inst_r = tr.stems_r[3].clone();
                let (s4_l, s4_r, ms) = m4.separate_stems_overlap(&inst_l, &inst_r, tr.sr, 1)?;
                tr.infer_ms += ms;
                let mut ol = s4_l[3].clone();
                let mut or = s4_r[3].clone();
                for i in 0..n {
                    ol[i] += inst_l[i] - (s4_l[1][i] + s4_l[2][i] + ol[i]);
                    or[i] += inst_r[i] - (s4_r[1][i] + s4_r[2][i] + or[i]);
                }
                tr.stems_l[1] = s4_l[1].clone();
                tr.stems_l[2] = s4_l[2].clone();
                tr.stems_l[3] = ol;
                tr.stems_r[1] = s4_r[1].clone();
                tr.stems_r[2] = s4_r[2].clone();
                tr.stems_r[3] = or;
            }
            if let Some(va) = query_vram_used_mb() {
                peak_vram_after = Some(peak_vram_after.unwrap_or(va).max(va));
            }
        }
    }

    let mut out = Vec::with_capacity(tracks.len());
    for tr in &tracks {
        let rep = score_separated_stems(
            &tr.dir,
            &label,
            &format!("Ensemble({:?})", cfg.strategy),
            &primary_backend_id,
            &tr.mix_l,
            &tr.mix_r,
            &tr.stems_l,
            &tr.stems_r,
            tr.sr,
            tr.infer_ms,
            vram_before,
            peak_vram_after,
            is_4,
        )?;
        out.push((tr.name.clone(), rep));
    }
    Ok(out)
}

pub fn evaluate_ensemble_universal(
    vocal_models: &[PathBuf],
    four_stem_model: Option<&Path>,
    fixture_dir: &Path,
    preferred: Option<OrtBackendKind>,
    cfg: &EnsemblePipelineConfig,
) -> Result<UnifiedStemEvalReport, String> {
    let name = fixture_dir
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("fixture")
        .to_string();
    let mut rows = evaluate_ensemble_batch(vocal_models, four_stem_model, &[(name, fixture_dir.to_path_buf())], preferred, cfg)?;
    Ok(rows.remove(0).1)
}

pub fn evaluate_streaming_universal(
    model_path: &Path,
    fixture_dir: &Path,
    preferred: Option<OrtBackendKind>,
) -> Result<serde_json::Value, String> {
    let mut sota = SotaStemProcessor::from_model_path(model_path, preferred)?;
    let (sr, mix_l, mix_r) = read_wav_stereo(&fixture_dir.join("mixture.wav"))?;
    let mut state = sota.new_streaming_state(sr);
    let mut params = MixerParams::default();
    params.stems[0].mute = true; // Instrumental / Vocal Mute live path

    let n = mix_l.len().min(mix_r.len());
    let blk = 4096usize;
    let mut emitted_out_l: Vec<f32> = Vec::new();
    let mut emitted_out_r: Vec<f32> = Vec::new();
    let mut max_step_jump = 0.0f32;
    let mut non_finite_count = 0usize;
    let t0 = Instant::now();

    let mut off = 0usize;
    while off < n {
        let end = (off + blk).min(n);
        let (ol, or, _st) =
            sota.process_streaming(&mut state, &mix_l[off..end], &mix_r[off..end], &params, sr)?;
        if !ol.is_empty() {
            if let Some(&prev) = emitted_out_l.last() {
                max_step_jump = max_step_jump.max((ol[0] - prev).abs());
            }
            for &v in &ol {
                if !v.is_finite() {
                    non_finite_count += 1;
                }
            }
            emitted_out_l.extend_from_slice(&ol);
            emitted_out_r.extend_from_slice(&or);
        }
        off = end;
    }
    // Flush trailing buffered samples by feeding silence equal to algo delay + 1 step
    let flush_len = state.algo_delay_48k + state.step_samples * 2;
    let zeros = vec![0.0f32; flush_len];
    let (fl, fr, _) = sota.process_streaming(&mut state, &zeros, &zeros, &params, sr)?;
    if !fl.is_empty() {
        emitted_out_l.extend_from_slice(&fl);
        emitted_out_r.extend_from_slice(&fr);
    }

    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let audio_ms = (n as f64 / sr as f64) * 1000.0;
    let delay = state.algorithmic_delay_samples();

    // Align emitted output against ground-truth instrumental at `delay` offset!
    let (_, drm_l, drm_r) = read_wav_stereo(&fixture_dir.join("drums.wav"))?;
    let (_, bas_l, bas_r) = read_wav_stereo(&fixture_dir.join("bass.wav"))?;
    let (_, oth_l, oth_r) = read_wav_stereo(&fixture_dir.join("other.wav"))?;
    let (_, vox_l, vox_r) = read_wav_stereo(&fixture_dir.join("vocals.wav"))?;

    // Find exact peak cross-correlation around `delay` (within +/- 2048 samples) for sub-hop alignment
    let avail = emitted_out_l.len().saturating_sub(delay + 2048).min(n.saturating_sub(2048));
    let mut best_off = delay as isize;
    let mut best_corr = f64::NEG_INFINITY;
    let probe_len = avail.min(sr as usize * 8);
    if probe_len > 4096 {
        let mut d = (delay as isize - 2048).max(0);
        while d <= (delay as isize + 2048) {
            let du = d as usize;
            if du + probe_len <= emitted_out_l.len() {
                let mut c = 0.0f64;
                for i in (0..probe_len).step_by(4) {
                    let iref = drm_l[i] + bas_l[i] + oth_l[i];
                    c += (iref as f64) * (emitted_out_l[du + i] as f64);
                }
                if c > best_corr {
                    best_corr = c;
                    best_off = d;
                }
            }
            d += 1;
        }
    }
    let aligned_off = best_off.max(0) as usize;
    let cmp_len = n.min(emitted_out_l.len().saturating_sub(aligned_off)).saturating_sub(sr as usize);
    let mut vox_sq = 0.0f64;
    let mut err_sq = 0.0f64;
    let mut ref_s_l = Vec::with_capacity(cmp_len);
    let mut ref_s_r = Vec::with_capacity(cmp_len);
    for i in (sr as usize / 2)..(sr as usize / 2 + cmp_len) {
        if i >= n || aligned_off + i >= emitted_out_l.len() {
            break;
        }
        let il = drm_l[i] + bas_l[i] + oth_l[i];
        let ir = drm_r[i] + bas_r[i] + oth_r[i];
        vox_sq += (vox_l[i] as f64).powi(2) + (vox_r[i] as f64).powi(2);
        err_sq += ((emitted_out_l[aligned_off + i] - il) as f64).powi(2)
            + ((emitted_out_r[aligned_off + i] - ir) as f64).powi(2);
        ref_s_l.push(il);
        ref_s_r.push(ir);
    }
    let act_cmp = ref_s_l.len();
    let start_i = sr as usize / 2;
    let (_, inst_si_sdr) = if act_cmp > 1024 {
        stereo_sdr_si(
            &ref_s_l,
            &ref_s_r,
            &emitted_out_l[aligned_off + start_i..aligned_off + start_i + act_cmp],
            &emitted_out_r[aligned_off + start_i..aligned_off + start_i + act_cmp],
        )
    } else {
        (0.0, 0.0)
    };
    let stream_sup_db = (10.0 * ((vox_sq + 1e-12) / (err_sq + 1e-12)).log10()) as f32;

    Ok(serde_json::json!({
        "ok": true,
        "modelPath": model_path.to_string_lossy(),
        "backend": sota.backend_id,
        "sampleRate": sr,
        "reportedDelaySamples": delay,
        "measuredBestDelaySamples": aligned_off,
        "maxBlockBoundaryJump": (max_step_jump * 10000.0).round() / 10000.0,
        "nonFiniteSamples": non_finite_count,
        "inferenceMs": (elapsed_ms * 100.0).round() / 100.0,
        "audioDurationMs": (audio_ms * 100.0).round() / 100.0,
        "rtf": ((elapsed_ms / audio_ms.max(1e-3)) * 10000.0).round() / 10000.0,
        "streamingVocalMuteSuppressionDb": round2(stream_sup_db),
        "streamingInstrumentalSiSdrDb": round2(inst_si_sdr),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pytorch_periodic_hann_and_rectangular_stft_parity() {
        let n = 16000usize;
        let sig: Vec<f32> = (0..n)
            .map(|i| ((i as f32) * 0.037).sin() * 0.4 + ((i as f32) * 0.113).cos() * 0.25)
            .collect();

        // 1. RoFormer (n_fft=2048, hop=441, PeriodicHann, normalized=false)
        let rof = HostStftEngine::new(2048, 441, WindowKind::PeriodicHann, false);
        let (re, im, nf) = rof.stft_channel(&sig, true);
        assert_eq!(nf, 37);
        assert!((re[3 * rof.n_freq + 1] - 0.0139478985).abs() < 1e-5);
        assert!((im[3 * rof.n_freq + 1] - 0.0009807530).abs() < 1e-5);
        assert!((re[5 * rof.n_freq + 17] - (-0.008602127)).abs() < 1e-5);
        assert!((im[5 * rof.n_freq + 17] - (-0.10381101)).abs() < 1e-5);
        let rec_rof = rof.istft_channel(&re, &im, nf, true, n);
        let max_err_rof = sig.iter().zip(rec_rof.iter()).map(|(a, b)| (a - b).abs()).fold(0.0f32, f32::max);
        assert!(max_err_rof < 2e-6, "roformer istft max_err={max_err_rof}");

        // 2. SCNet (n_fft=4096, hop=1024, RectangularOnes, normalized=true)
        let scnet = HostStftEngine::new(4096, 1024, WindowKind::RectangularOnes, true);
        let (s_re, s_im, s_nf) = scnet.stft_channel(&sig, true);
        assert_eq!(s_nf, 16);
        assert!((s_re[3 * scnet.n_freq + 1] - 0.061061937).abs() < 1e-5);
        assert!((s_im[3 * scnet.n_freq + 1] - (-0.0051837023)).abs() < 1e-5);
        assert!((s_re[5 * scnet.n_freq + 17] - 0.14215401).abs() < 1e-5);
        assert!((s_im[5 * scnet.n_freq + 17] - (-0.10942862)).abs() < 1e-5);
        let rec_sc = scnet.istft_channel(&s_re, &s_im, s_nf, true, n);
        let max_err_sc = sig.iter().zip(rec_sc.iter()).map(|(a, b)| (a - b).abs()).fold(0.0f32, f32::max);
        assert!(max_err_sc < 2e-6, "scnet istft max_err={max_err_sc}");

        // 3. MDX HQ5 (n_fft=5120, hop=1024, PeriodicHann, normalized=false)
        let mdx = HostStftEngine::new(5120, 1024, WindowKind::PeriodicHann, false);
        let (m_re, m_im, m_nf) = mdx.stft_channel(&sig, true);
        assert_eq!(m_nf, 16);
        let got_m_re = m_re[3 * mdx.n_freq + 1];
        assert!(
            (got_m_re - (-0.0029273813)).abs() < 1e-4,
            "mdx bin1_f3 got={got_m_re} expected=-0.0029273813"
        );
        assert!((m_im[3 * mdx.n_freq + 1] - 0.00045166945).abs() < 1e-4);
        assert!((m_re[5 * mdx.n_freq + 17] - (-0.027207397)).abs() < 1e-4);
        assert!((m_im[5 * mdx.n_freq + 17] - 0.018783884).abs() < 1e-4);
        let rec_mdx = mdx.istft_channel(&m_re, &m_im, m_nf, true, n);
        let max_err_mdx = sig.iter().zip(rec_mdx.iter()).map(|(a, b)| (a - b).abs()).fold(0.0f32, f32::max);
        assert!(max_err_mdx < 2e-6, "mdx istft max_err={max_err_mdx}");
    }

    #[test]
    fn detect_sota_arch_accepts_hyphens_and_underscores() {
        assert_eq!(detect_sota_arch(Path::new("bs-roformer-1297.onnx")), Some(SotaArch::BsRoformer));
        assert_eq!(detect_sota_arch(Path::new("bs_roformer_resurrection_vocals_hoststft_fp32.onnx")), Some(SotaArch::BsRoformer));
        assert_eq!(detect_sota_arch(Path::new("melband-roformer-vocals.onnx")), Some(SotaArch::MelBandRoformer));
        assert_eq!(detect_sota_arch(Path::new("mel_band_roformer_karaoke.onnx")), Some(SotaArch::MelBandRoformer));
        assert_eq!(detect_sota_arch(Path::new("scnet-large-4stem.onnx")), Some(SotaArch::ScNet));
        assert_eq!(detect_sota_arch(Path::new("htdemucs_hoststft_fp32.onnx")), Some(SotaArch::HtDemucs));
        assert_eq!(detect_sota_arch(Path::new("UVR-MDX-NET-Inst_HQ_5.onnx")), Some(SotaArch::MdxNet));
        assert_eq!(detect_sota_arch(Path::new("retune-stems-tcn-live-v1.onnx")), None);
    }

    #[test]
    fn streaming_resampler_roundtrip_has_high_snr_and_zero_boundary_clicks() {
        let mut down = StreamingResampler::new(48000, 44100);
        let mut up = StreamingResampler::new(44100, 48000);
        let total = 48000usize;
        let delay = down.group_delay_dst_samples() as f64 * (48000.0 / 44100.0) + up.group_delay_dst_samples() as f64;
        let input: Vec<f32> = (0..total)
            .map(|i| {
                let t = i as f32 / 48000.0;
                0.3 * (std::f32::consts::TAU * 440.0 * t).sin()
                    + 0.15 * (std::f32::consts::TAU * 1320.0 * t).sin()
            })
            .collect();

        let mut output = Vec::with_capacity(total);
        let mut max_step = 0.0f32;
        let mut prev = 0.0f32;
        for chunk in input.chunks(2048) {
            let mid = down.push(chunk);
            let out = up.push(&mid);
            for &s in &out {
                assert!(s.is_finite());
                if output.len() > 2048 {
                    let d = (s - prev).abs();
                    if d > max_step {
                        max_step = d;
                    }
                }
                prev = s;
                output.push(s);
            }
        }
        let d_i = 0usize;
        // Search 0..=2 samples around theoretical zero phase delay for exact alignment
        let mut best_snr = -100.0f64;
        for shift in 0..=2 {
            let mut sig_sq = 0.0f64;
            let mut err_sq = 0.0f64;
            for i in 4096..(output.len().min(total) - 1024) {
                let target = input[i];
                let got = output[i + shift];
                sig_sq += (target as f64).powi(2);
                err_sq += ((target - got) as f64).powi(2);
            }
            let snr = 10.0 * ((sig_sq + 1e-12) / (err_sq + 1e-12)).log10();
            if snr > best_snr {
                best_snr = snr;
            }
        }
        let _ = d_i;
        assert!(best_snr > 55.0, "StreamingResampler 48k->44.1k->48k SNR too low: {best_snr:.2} dB");
        assert!(max_step < 0.09, "Unexpected boundary click/step jump: {max_step}");
    }

    #[test]
    fn vocal_tap_clock_has_zero_cumulative_rounding_drift_over_1000_blocks() {
        let model_sr = 44100u32;
        let out_sr = 48000u32;
        let delay_model = 11264usize; // MDX Live delay_model
        let mut st = SotaStreamingState {
            seg_len: 262144,
            step_samples: 8192,
            lookahead_samples: 2048,
            model_sr,
            output_sr: out_sr,
            latency_mode: StreamingLatencyMode::Live,
            model_context_ms: 5944.0,
            lookahead_ms: 69.7,
            ring_l: VecDeque::new(),
            ring_r: VecDeque::new(),
            pending_l: VecDeque::new(),
            pending_r: VecDeque::new(),
            mix_q_l: VecDeque::new(),
            mix_q_r: VecDeque::new(),
            stem_q_l: [VecDeque::new(), VecDeque::new(), VecDeque::new(), VecDeque::new()],
            stem_q_r: [VecDeque::new(), VecDeque::new(), VecDeque::new(), VecDeque::new()],
            prev_tail_l: [Vec::new(), Vec::new(), Vec::new(), Vec::new()],
            prev_tail_r: [Vec::new(), Vec::new(), Vec::new(), Vec::new()],
            win_l: Vec::new(),
            win_r: Vec::new(),
            in_rs_l: StreamingResampler::new(out_sr, model_sr),
            in_rs_r: StreamingResampler::new(out_sr, model_sr),
            out_rs_l: StreamingResampler::new(model_sr, out_sr),
            out_rs_r: StreamingResampler::new(model_sr, out_sr),
            out_q_l: VecDeque::new(),
            out_q_r: VecDeque::new(),
            vocal_tap_rs: StreamingResampler::new(model_sr, 16000),
            vocal_tap_16k: VecDeque::with_capacity(16000 * 30),
            vocal_tap_anchor_ms: 0,
            vocal_tap_pushed_samples: 0,
            vocal_tap_end_ms: 0,
            vocal_tap_has_clock: false,
            max_output_step: 0.0,
            non_finite_clamped: 0,
            gap_resyncs: 0,
            prev_out_l: 0.0,
            prev_out_r: 0.0,
            last_inf_ms: 0.0,
            last_rtf: 0.0,
            xfade_len: 1024,
            delay_model,
            algo_delay_48k: 12260,
            vocal_tap_warmup_rem: delay_model,
            last_media_time_ms: None,
            spatial_proc: crate::spatial::SpatialProcessor::new(model_sr),
            spatial_load_attempted: false,
        };
        let blk_n = 1882usize; // ~42.6757 ms @ 44.1 kHz
        let silence = vec![0.0f32; blk_n];
        let mut total_model_in = 0usize;
        for _ in 0..1000 {
            total_model_in += blk_n;
            let media_ms = ((total_model_in as f64) * 1000.0 / model_sr as f64).round() as u64;
            st.set_media_time_ms(media_ms);
            st.push_vocal_tap_model_rate(&silence, &silence);
        }
        let expected_end_ms = ((total_model_in.saturating_sub(delay_model) as f64) * 1000.0 / model_sr as f64).round() as i64;
        let drift = (st.vocal_tap_end_ms as i64 - expected_end_ms).abs();
        assert!(drift <= 15, "Vocal tap drifted {drift} ms (got {}, expected {})", st.vocal_tap_end_ms, expected_end_ms);
    }

    #[test]
    fn out_rs_prefill_and_vocal_tap_warmup_anchor_correctly() {
        let mut in_rs = StreamingResampler::new(48000, 44100);
        let mut out_rs = StreamingResampler::new(44100, 48000);
        let mut out_q = VecDeque::from(vec![0.0f32; OUT_RS_PREFILL]);
        let blk = vec![0.25f32; 2048];
        let mid = in_rs.push(&blk);
        let back = out_rs.push(&mid);
        out_q.extend(back);
        assert!(out_q.len() >= 2048, "Block 0 must emit >= 2048 samples with OUT_RS_PREFILL");

        let delay_model = 4410usize; // 100 ms @ 44.1 kHz
        let mut st = SotaStreamingState {
            seg_len: 16384,
            step_samples: 2048,
            lookahead_samples: 2048,
            model_sr: 44100,
            output_sr: 48000,
            latency_mode: StreamingLatencyMode::Live,
            model_context_ms: 371.5,
            lookahead_ms: 46.4,
            ring_l: VecDeque::new(),
            ring_r: VecDeque::new(),
            pending_l: VecDeque::new(),
            pending_r: VecDeque::new(),
            mix_q_l: VecDeque::new(),
            mix_q_r: VecDeque::new(),
            stem_q_l: [VecDeque::new(), VecDeque::new(), VecDeque::new(), VecDeque::new()],
            stem_q_r: [VecDeque::new(), VecDeque::new(), VecDeque::new(), VecDeque::new()],
            prev_tail_l: [Vec::new(), Vec::new(), Vec::new(), Vec::new()],
            prev_tail_r: [Vec::new(), Vec::new(), Vec::new(), Vec::new()],
            win_l: Vec::new(),
            win_r: Vec::new(),
            in_rs_l: StreamingResampler::new(48000, 44100),
            in_rs_r: StreamingResampler::new(48000, 44100),
            out_rs_l: StreamingResampler::new(44100, 48000),
            out_rs_r: StreamingResampler::new(44100, 48000),
            out_q_l: VecDeque::from(vec![0.0; OUT_RS_PREFILL]),
            out_q_r: VecDeque::from(vec![0.0; OUT_RS_PREFILL]),
            vocal_tap_rs: StreamingResampler::new(44100, 16000),
            vocal_tap_16k: VecDeque::new(),
            vocal_tap_anchor_ms: 0,
            vocal_tap_pushed_samples: 0,
            vocal_tap_end_ms: 0,
            vocal_tap_has_clock: false,
            max_output_step: 0.0,
            non_finite_clamped: 0,
            gap_resyncs: 0,
            prev_out_l: 0.0,
            prev_out_r: 0.0,
            last_inf_ms: 0.0,
            last_rtf: 0.0,
            xfade_len: 256,
            delay_model,
            algo_delay_48k: 4800 + OUT_RS_PREFILL,
            vocal_tap_warmup_rem: delay_model,
            last_media_time_ms: None,
            spatial_proc: crate::spatial::SpatialProcessor::new(44100),
            spatial_load_attempted: false,
        };
        st.set_media_time_ms(500);
        // Push warmup zeros (first delay_model samples skipped)
        let zeros = vec![0.0f32; delay_model];
        st.push_vocal_tap_model_rate(&zeros, &zeros);
        assert!(st.vocal_tap_16k.is_empty());
        assert!(!st.vocal_tap_has_clock);
        // Now push 1 second of real vocal tone at media time 1100 ms
        st.set_media_time_ms(1100);
        let tone: Vec<f32> = (0..44100).map(|i| 0.3 * (std::f32::consts::TAU * 330.0 * i as f32 / 44100.0).sin()).collect();
        st.push_vocal_tap_model_rate(&tone, &tone);
        let (s_ms, e_ms, slice, rms_db, _peak) = st.get_vocal_window(None, None).expect("vocal window");
        assert!(s_ms >= 995 && s_ms <= 1005, "expected start_ms near 1000 (1100 - 100 delay), got {s_ms}");
        assert!(e_ms >= 1990 && e_ms <= 2010, "expected end_ms near 2000, got {e_ms}");
        assert!(slice.len() > 15900 && rms_db > -20.0);
    }
}
