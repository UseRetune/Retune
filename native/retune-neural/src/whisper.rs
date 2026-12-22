use crate::ort_engine::{create_session, OrtBackendKind};
use crate::sota_stems::resample_mono_lanczos3;
use crate::stems::{read_wav_stereo, soft_limit};
use ort::session::Session;
use rustfft::{num_complex::Complex, FftPlanner};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::time::Instant;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WhisperSidecarConfig {
    model_id: String,
    n_mels: usize,
    sample_rate: u32,
    n_fft: usize,
    hop_length: usize,
    n_frames: usize,
    sot: i64,
    eot: i64,
    transcribe: i64,
    #[allow(dead_code)]
    no_timestamps: i64,
    timestamp_begin: i64,
    lang_tokens: HashMap<String, i64>,
    #[serde(default)]
    encoder_file: Option<String>,
    #[serde(default)]
    decoder_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptSegment {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    pub avg_logprob: f32,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptionReport {
    pub ok: bool,
    pub model_id: String,
    pub backend: String,
    pub language: String,
    pub language_prob: f32,
    pub audio_duration_ms: u64,
    pub inference_ms: f64,
    pub rtf: f64,
    pub segments: Vec<TranscriptSegment>,
}

/// Build the exact GPT-2 / Whisper byte-to-unicode decoding table (`unicode char -> raw byte`).
fn build_gpt2_unicode_to_byte() -> HashMap<char, u8> {
    let mut bs: Vec<u8> = Vec::new();
    bs.extend(b'!'..=b'~');
    bs.extend(0xA1u8..=0xACu8);
    bs.extend(0xAEu8..=0xFFu8);
    let mut cs: Vec<u32> = bs.iter().map(|&b| b as u32).collect();
    let mut n = 0u32;
    for b in 0u8..=255u8 {
        if !bs.contains(&b) {
            bs.push(b);
            cs.push(256 + n);
            n += 1;
        }
    }
    let mut map = HashMap::with_capacity(256);
    for (b, c) in bs.into_iter().zip(cs.into_iter()) {
        if let Some(ch) = char::from_u32(c) {
            map.insert(ch, b);
        }
    }
    map
}

/// Decode a sequence of Whisper BPE token IDs into clean UTF-8 text (supports English, Hebrew, multilingual UTF-8).
pub fn decode_bpe_tokens(
    token_ids: &[i64],
    id_to_tok: &HashMap<i64, String>,
    u2b: &HashMap<char, u8>,
) -> String {
    let mut bytes = Vec::with_capacity(token_ids.len() * 4);
    for &tid in token_ids {
        let Some(tok) = id_to_tok.get(&tid) else {
            continue;
        };
        if tok.starts_with("<|") && tok.ends_with("|>") {
            continue;
        }
        for ch in tok.chars() {
            if let Some(&b) = u2b.get(&ch) {
                bytes.push(b);
            } else {
                let mut buf = [0u8; 4];
                bytes.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes());
            }
        }
    }
    String::from_utf8_lossy(&bytes).trim().to_string()
}

/// Exact OpenAI Whisper 80-bin Log-Mel spectrogram (`[n_mels, n_frames]`, row-major flat Vec).
/// Matches `WhisperFeatureExtractor`: periodic Hann window, center reflect-pad `n_fft/2`,
/// Slaney mel filterbank, `log10(max(x, 1e-10))`, clamp `max(x, max_val - 8.0)`, `(x + 4.0) / 4.0`.
pub fn compute_whisper_log_mel(
    audio_16k: &[f32],
    mel_filters: &[f32],
    n_mels: usize,
    n_fft: usize,
    hop_length: usize,
    n_frames: usize,
) -> Vec<f32> {
    let n_bins = n_fft / 2 + 1;
    let target_len = n_frames * hop_length; // 480,000 samples (30s @ 16kHz)
    let mut wav = vec![0.0f32; target_len];
    let copy_n = audio_16k.len().min(target_len);
    wav[..copy_n].copy_from_slice(&audio_16k[..copy_n]);

    // Periodic Hann window matching torch.hann_window(n_fft, periodic=True)
    let win: Vec<f32> = (0..n_fft)
        .map(|i| 0.5 * (1.0 - (std::f32::consts::TAU * (i as f32) / (n_fft as f32)).cos()))
        .collect();

    let pad = n_fft / 2;
    let mut padded = vec![0.0f32; target_len + 2 * pad];
    for i in 0..pad {
        let src = (pad - i).min(target_len.saturating_sub(1));
        padded[i] = wav[src];
    }
    padded[pad..pad + target_len].copy_from_slice(&wav);
    for i in 0..pad {
        let src = target_len.saturating_sub(2 + i);
        padded[pad + target_len + i] = wav[src];
    }

    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(n_fft);
    let mut buf = vec![Complex::new(0.0f32, 0.0f32); n_fft];
    let mut mag_sq = vec![0.0f32; n_bins];
    let mut mel = vec![0.0f32; n_mels * n_frames];

    let mut max_log = f32::NEG_INFINITY;
    for t in 0..n_frames {
        let start = t * hop_length;
        for i in 0..n_fft {
            buf[i] = Complex::new(padded[start + i] * win[i], 0.0);
        }
        fft.process(&mut buf);
        for b in 0..n_bins {
            let c = buf[b];
            mag_sq[b] = c.re * c.re + c.im * c.im;
        }
        for m in 0..n_mels {
            let row_off = m * n_bins;
            let mut sum = 0.0f32;
            for b in 0..n_bins {
                sum += mel_filters[row_off + b] * mag_sq[b];
            }
            let lv = sum.max(1e-10).log10();
            if lv > max_log {
                max_log = lv;
            }
            mel[m * n_frames + t] = lv;
        }
    }

    let floor_log = max_log - 8.0;
    for v in &mut mel {
        *v = (v.max(floor_log) + 4.0) / 4.0;
    }
    mel
}

pub struct WhisperTranscriber {
    encoder: Session,
    decoder: Session,
    cfg: WhisperSidecarConfig,
    mel_filters: Vec<f32>,
    id_to_tok: HashMap<i64, String>,
    u2b: HashMap<char, u8>,
    pub backend_id: String,
    pub model_id: String,
}

/// Vocal-focused ASR preprocessing: 2nd-order Butterworth 80 Hz HPF + RMS normalization
/// to -18 dBFS (gain clamped to 0.25x..8.0x) + soft limiter.
pub fn preprocess_vocal_for_whisper(audio: &[f32], sample_rate: u32) -> Vec<f32> {
    if audio.is_empty() {
        return Vec::new();
    }
    let sr = sample_rate.max(8000) as f64;
    let fc = 80.0f64.min(sr * 0.2);
    let w0 = std::f64::consts::TAU * fc / sr;
    let cos_w0 = w0.cos();
    let alpha = w0.sin() / std::f64::consts::SQRT_2; // Q = 1/sqrt(2) Butterworth
    let a0 = 1.0 + alpha;
    let b0 = ((1.0 + cos_w0) * 0.5) / a0;
    let b1 = (-(1.0 + cos_w0)) / a0;
    let b2 = ((1.0 + cos_w0) * 0.5) / a0;
    let a1 = (-2.0 * cos_w0) / a0;
    let a2 = (1.0 - alpha) / a0;

    let mut hp = Vec::with_capacity(audio.len());
    let (mut x1, mut x2, mut y1, mut y2) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let mut sum_sq = 0.0f64;
    for &s in audio {
        let x0 = if s.is_finite() { s as f64 } else { 0.0 };
        let y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1;
        x1 = x0;
        y2 = y1;
        y1 = y0;
        hp.push(y0 as f32);
        sum_sq += y0 * y0;
    }
    let rms = (sum_sq / audio.len() as f64).sqrt();
    let target_rms = 10.0f64.powf(-18.0 / 20.0); // ~0.1259 (-18 dBFS)
    let gain = if rms > 1e-5 {
        (target_rms / rms).clamp(0.25, 8.0) as f32
    } else {
        1.0
    };
    for v in &mut hp {
        *v = soft_limit(*v * gain);
    }
    hp
}

/// Resolve Whisper encoder/decoder ONNX filenames from config or directory probing.
fn resolve_whisper_onnx_pair(model_dir: &Path, cfg: &WhisperSidecarConfig) -> (std::path::PathBuf, std::path::PathBuf) {
    if let (Some(ef), Some(df)) = (&cfg.encoder_file, &cfg.decoder_file) {
        let ep = model_dir.join(ef);
        let dp = model_dir.join(df);
        if ep.exists() && dp.exists() {
            return (ep, dp);
        }
    }
    for (en, dn) in [
        ("whisper-small-encoder.onnx", "whisper-small-decoder.onnx"),
        ("whisper-base-encoder.onnx", "whisper-base-decoder.onnx"),
        ("encoder.onnx", "decoder.onnx"),
    ] {
        let ep = model_dir.join(en);
        let dp = model_dir.join(dn);
        if ep.exists() && dp.exists() {
            return (ep, dp);
        }
    }
    (model_dir.join("whisper-base-encoder.onnx"), model_dir.join("whisper-base-decoder.onnx"))
}

impl WhisperTranscriber {
    pub fn from_model_dir(model_dir: &Path, preferred: Option<OrtBackendKind>) -> Result<Self, String> {
        let cfg_path = model_dir.join("whisper-config.json");
        let mel_path = model_dir.join("mel_filters.json");
        let voc_path = model_dir.join("vocab.json");

        let cfg_raw = std::fs::read_to_string(&cfg_path)
            .map_err(|e| format!("Failed reading whisper-config.json: {e}"))?;
        let cfg: WhisperSidecarConfig = serde_json::from_str(&cfg_raw)
            .map_err(|e| format!("Invalid whisper-config.json: {e}"))?;

        let (enc_path, dec_path) = resolve_whisper_onnx_pair(model_dir, &cfg);
        if !enc_path.exists() || !dec_path.exists() {
            return Err(format!(
                "Whisper ONNX files missing in {} (checked config and encoder/decoder pairs)",
                model_dir.display()
            ));
        }

        let mel_raw = std::fs::read_to_string(&mel_path)
            .map_err(|e| format!("Failed reading mel_filters.json: {e}"))?;
        let mel_rows: Vec<Vec<f32>> = serde_json::from_str(&mel_raw)
            .map_err(|e| format!("Invalid mel_filters.json: {e}"))?;
        let n_bins = cfg.n_fft / 2 + 1;
        let mut mel_filters = Vec::with_capacity(cfg.n_mels * n_bins);
        for row in &mel_rows {
            if row.len() != n_bins {
                return Err(format!("Mel filter row len {} != expected {}", row.len(), n_bins));
            }
            mel_filters.extend_from_slice(row);
        }

        let voc_raw = std::fs::read_to_string(&voc_path)
            .map_err(|e| format!("Failed reading vocab.json: {e}"))?;
        let voc_map: HashMap<String, String> = serde_json::from_str(&voc_raw)
            .map_err(|e| format!("Invalid vocab.json: {e}"))?;
        let mut id_to_tok = HashMap::with_capacity(voc_map.len());
        for (k, v) in voc_map {
            if let Ok(id) = k.parse::<i64>() {
                id_to_tok.insert(id, v);
            }
        }

        let (encoder, enc_be) = create_session(&enc_path, preferred)?;
        let (decoder, _dec_be) = create_session(&dec_path, preferred)?;
        let model_id = cfg.model_id.clone();

        Ok(Self {
            encoder,
            decoder,
            cfg,
            mel_filters,
            id_to_tok,
            u2b: build_gpt2_unicode_to_byte(),
            backend_id: enc_be.backend_id,
            model_id,
        })
    }

    fn run_encoder(&mut self, mel_flat: Vec<f32>) -> Result<Vec<f32>, String> {
        let arr = ndarray::Array3::from_shape_vec((1, self.cfg.n_mels, self.cfg.n_frames), mel_flat)
            .map_err(|e| format!("Whisper encoder input shape error: {e}"))?;
        let inp = ort::value::Tensor::from_array(arr)
            .map_err(|e| format!("Whisper encoder tensor error: {e}"))?;
        let outs = self
            .encoder
            .run(ort::inputs!["input_features" => inp])
            .map_err(|e| format!("Whisper encoder ORT error: {e}"))?;
        let (_sh, raw) = outs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Whisper encoder extract error: {e}"))?;
        Ok(raw.to_vec())
    }

    fn run_decoder_last_logits(
        &mut self,
        tokens: &[i64],
        enc_hidden: &[f32],
    ) -> Result<Vec<f32>, String> {
        let seq = tokens.len();
        let enc_dim = enc_hidden.len() / 1500;
        let ids_arr = ndarray::Array2::from_shape_vec((1, seq), tokens.to_vec())
            .map_err(|e| format!("Whisper decoder ids shape error: {e}"))?;
        let enc_arr = ndarray::Array3::from_shape_vec((1, 1500, enc_dim), enc_hidden.to_vec())
            .map_err(|e| format!("Whisper decoder enc shape error: {e}"))?;
        let ids_val = ort::value::Tensor::from_array(ids_arr).map_err(|e| e.to_string())?;
        let enc_val = ort::value::Tensor::from_array(enc_arr).map_err(|e| e.to_string())?;
        let outs = self
            .decoder
            .run(ort::inputs!["input_ids" => ids_val, "encoder_hidden_states" => enc_val])
            .map_err(|e| format!("Whisper decoder ORT error: {e}"))?;
        let (sh, raw) = outs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Whisper decoder extract error: {e}"))?;
        let vocab = sh[2] as usize;
        let last_off = (seq - 1) * vocab;
        Ok(raw[last_off..last_off + vocab].to_vec())
    }

    fn log_softmax_argmax(logits: &[f32]) -> (usize, f32) {
        let mut max_v = f32::NEG_INFINITY;
        let mut best_i = 0usize;
        for (i, &v) in logits.iter().enumerate() {
            if v > max_v {
                max_v = v;
                best_i = i;
            }
        }
        let sum_exp: f32 = logits.iter().map(|&v| (v - max_v).exp()).sum();
        let logp = max_v - (max_v + sum_exp.ln());
        (best_i, logp)
    }

    fn detect_language(&mut self, enc_hidden: &[f32]) -> Result<(String, i64, f32), String> {
        let logits = self.run_decoder_last_logits(&[self.cfg.sot], enc_hidden)?;
        let mut best_code = "en".to_string();
        let mut best_tid = *self.cfg.lang_tokens.get("en").unwrap_or(&50259);
        let mut best_logit = f32::NEG_INFINITY;
        let mut sum_exp = 0.0f64;
        for (code, &tid) in &self.cfg.lang_tokens {
            let lv = *logits.get(tid as usize).unwrap_or(&-1e9);
            if lv > best_logit {
                best_logit = lv;
                best_code = code.clone();
                best_tid = tid;
            }
        }
        for &tid in self.cfg.lang_tokens.values() {
            let lv = *logits.get(tid as usize).unwrap_or(&-1e9);
            sum_exp += ((lv - best_logit) as f64).exp();
        }
        let prob = (1.0 / sum_exp.max(1e-9)) as f32;
        Ok((best_code, best_tid, prob))
    }

    pub fn transcribe_pcm(
        &mut self,
        mono_in: &[f32],
        sample_rate: u32,
        language_override: Option<&str>,
    ) -> Result<TranscriptionReport, String> {
        let t0 = Instant::now();
        let mono_16k = if sample_rate != self.cfg.sample_rate {
            resample_mono_lanczos3(mono_in, sample_rate, self.cfg.sample_rate)
        } else {
            mono_in.to_vec()
        };
        let duration_ms = ((mono_16k.len() as u64) * 1000) / self.cfg.sample_rate.max(8000) as u64;
        if mono_16k.len() < 1600 {
            return Err("Audio shorter than 100ms minimum for Whisper transcription.".into());
        }
        // Keep raw Whisper mel input by default: controlled A/B on JamendoLyrics showed 80Hz HPF + RMS norm
        // + soft_limit regressed mean WER from 32.4% to 50.3% (pop 9.5% -> 61.9%). Opt-in via env for isolated vocals.
        let mono_16k = if std::env::var("RETUNE_WHISPER_PREPROCESS").ok().as_deref() == Some("1") {
            preprocess_vocal_for_whisper(&mono_16k, self.cfg.sample_rate)
        } else {
            mono_16k
        };

        let chunk_samples = self.cfg.n_frames * self.cfg.hop_length; // 30s = 480,000 samples
        let mut all_segments = Vec::new();
        let mut detected_lang = String::new();
        let mut detected_prob = 0.0f32;
        let mut pos = 0usize;
        let mut seg_counter = 1usize;

        while pos < mono_16k.len() {
            let end = (pos + chunk_samples).min(mono_16k.len());
            let chunk = &mono_16k[pos..end];
            if chunk.len() < 1600 {
                break;
            }
            let chunk_start_ms = ((pos as u64) * 1000) / self.cfg.sample_rate as u64;
            let chunk_dur_ms = ((chunk.len() as u64) * 1000) / self.cfg.sample_rate as u64;

            let mel = compute_whisper_log_mel(
                chunk,
                &self.mel_filters,
                self.cfg.n_mels,
                self.cfg.n_fft,
                self.cfg.hop_length,
                self.cfg.n_frames,
            );
            let enc_hidden = self.run_encoder(mel)?;

            let (lang_code, lang_tid, lang_prob) = match language_override.map(|s| s.trim().to_ascii_lowercase()) {
                Some(code) if !code.is_empty() && code != "auto" => {
                    let tid = self
                        .cfg
                        .lang_tokens
                        .get(&code)
                        .copied()
                        .unwrap_or_else(|| *self.cfg.lang_tokens.get("en").unwrap_or(&50259));
                    (code, tid, 1.0)
                }
                _ => self.detect_language(&enc_hidden)?,
            };
            if detected_lang.is_empty() {
                detected_lang = lang_code;
                detected_prob = lang_prob;
            }

            let mut tokens = vec![self.cfg.sot, lang_tid, self.cfg.transcribe];
            let ts_begin = self.cfg.timestamp_begin;
            let max_steps = 160usize;
            let mut gen_tokens: Vec<(i64, f32)> = Vec::new();
            let mut repeat_run = 0usize;
            let mut last_tok = -1i64;

            for _ in 0..max_steps {
                let logits = self.run_decoder_last_logits(&tokens, &enc_hidden)?;
                let (best_i, logp) = Self::log_softmax_argmax(&logits);
                let tid = best_i as i64;
                if tid == self.cfg.eot {
                    break;
                }
                if tid == last_tok {
                    repeat_run += 1;
                    if repeat_run >= 6 {
                        break; // Anti-hallucination repetition loop guard
                    }
                } else {
                    repeat_run = 0;
                    last_tok = tid;
                }
                tokens.push(tid);
                gen_tokens.push((tid, logp));
            }

            // Parse timestamp-bracketed segments (`<|t0|> text... <|t1|>`)
            let mut cur_start_ms: Option<u64> = None;
            let mut cur_toks: Vec<i64> = Vec::new();
            let mut cur_lp_sum = 0.0f32;
            let mut cur_lp_cnt = 0usize;

            let flush_seg = |s_ms: u64, e_ms: u64, tks: &[i64], lp_s: f32, lp_c: usize, out: &mut Vec<TranscriptSegment>, cnt: &mut usize| {
                let txt = decode_bpe_tokens(tks, &self.id_to_tok, &self.u2b);
                if txt.is_empty() {
                    return;
                }
                let avg_lp = if lp_c > 0 { lp_s / lp_c as f32 } else { -1.0 };
                let conf = avg_lp.exp().clamp(0.05, 0.99);
                out.push(TranscriptSegment {
                    id: format!("asr-{}", *cnt),
                    start_ms: chunk_start_ms + s_ms.min(chunk_dur_ms),
                    end_ms: chunk_start_ms + e_ms.max(s_ms + 200).min(chunk_dur_ms.max(s_ms + 200)),
                    text: txt,
                    avg_logprob: (avg_lp * 1000.0).round() / 1000.0,
                    confidence: (conf * 1000.0).round() / 1000.0,
                });
                *cnt += 1;
            };

            for (tid, lp) in gen_tokens {
                if tid >= ts_begin && tid <= ts_begin + 1500 {
                    let ts_ms = ((tid - ts_begin) as u64) * 20;
                    if let Some(sm) = cur_start_ms {
                        if !cur_toks.is_empty() {
                            flush_seg(sm, ts_ms, &cur_toks, cur_lp_sum, cur_lp_cnt, &mut all_segments, &mut seg_counter);
                            cur_toks.clear();
                            cur_lp_sum = 0.0;
                            cur_lp_cnt = 0;
                        }
                    }
                    cur_start_ms = Some(ts_ms);
                } else {
                    cur_toks.push(tid);
                    cur_lp_sum += lp;
                    cur_lp_cnt += 1;
                }
            }
            if !cur_toks.is_empty() {
                flush_seg(
                    cur_start_ms.unwrap_or(0),
                    chunk_dur_ms,
                    &cur_toks,
                    cur_lp_sum,
                    cur_lp_cnt,
                    &mut all_segments,
                    &mut seg_counter,
                );
            }

            if end == mono_16k.len() {
                break;
            }
            pos += chunk_samples;
        }

        let infer_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let rtf = infer_ms / (duration_ms.max(1) as f64);
        Ok(TranscriptionReport {
            ok: true,
            model_id: self.model_id.clone(),
            backend: self.backend_id.clone(),
            language: detected_lang,
            language_prob: (detected_prob * 1000.0).round() / 1000.0,
            audio_duration_ms: duration_ms,
            inference_ms: (infer_ms * 100.0).round() / 100.0,
            rtf: (rtf * 10000.0).round() / 10000.0,
            segments: all_segments,
        })
    }
}

pub fn transcribe_wav_file(
    model_dir: &Path,
    wav_path: &Path,
    language: Option<&str>,
    preferred: Option<OrtBackendKind>,
) -> Result<TranscriptionReport, String> {
    let (sr, left, right) = read_wav_stereo(wav_path)?;
    let mono: Vec<f32> = left.iter().zip(right.iter()).map(|(l, r)| 0.5 * (*l + *r)).collect();
    let mut tr = WhisperTranscriber::from_model_dir(model_dir, preferred)?;
    tr.transcribe_pcm(&mono, sr, language)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whisper_log_mel_shape_and_range_valid() {
        let n_mels = 80;
        let n_fft = 400;
        let n_bins = n_fft / 2 + 1;
        let n_frames = 3000;
        let filters = vec![1.0f32 / (n_bins as f32); n_mels * n_bins];
        let audio: Vec<f32> = (0..16000)
            .map(|i| 0.2 * (std::f32::consts::TAU * 440.0 * (i as f32) / 16000.0).sin())
            .collect();
        let mel = compute_whisper_log_mel(&audio, &filters, n_mels, n_fft, 160, n_frames);
        assert_eq!(mel.len(), n_mels * n_frames);
        assert!(mel.iter().all(|v| v.is_finite() && *v >= -1.01 && *v <= 2.5));
    }

    #[test]
    fn gpt2_byte_bpe_decodes_english_and_hebrew_utf8() {
        let u2b = build_gpt2_unicode_to_byte();
        let mut b2u = HashMap::new();
        for (&ch, &b) in &u2b {
            b2u.insert(b, ch);
        }
        let mut vocab = HashMap::new();
        vocab.insert(1i64, "Hello".to_string());
        let he_tok: String = " שלום".as_bytes().iter().map(|b| b2u[b]).collect();
        vocab.insert(2i64, he_tok);
        vocab.insert(50364i64, "<|0.00|>".to_string());
        let decoded = decode_bpe_tokens(&[50364, 1, 2], &vocab, &u2b);
        assert_eq!(decoded, "Hello שלום");
    }

    #[test]
    fn vocal_preprocessing_attenuates_rumble_and_normalizes_safely() {
        let sr = 16000u32;
        let n = 16000usize;
        let rumble: Vec<f32> = (0..n).map(|i| 0.05 + 0.04 * (std::f32::consts::TAU * 35.0 * (i as f32) / sr as f32).sin()).collect();
        let speech: Vec<f32> = (0..n).map(|i| 0.03 * (std::f32::consts::TAU * 440.0 * (i as f32) / sr as f32).sin()).collect();
        let out_r = preprocess_vocal_for_whisper(&rumble, sr);
        let out_s = preprocess_vocal_for_whisper(&speech, sr);
        assert!(out_r.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
        assert!(out_s.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
        // Skip filter transient (first 2000 samples): DC mean near 0, speech RMS lifted near -18 dBFS (~0.126)
        let dc_mean: f32 = out_r[2000..].iter().sum::<f32>() / ((n - 2000) as f32);
        let sp_rms = (out_s[2000..].iter().map(|x| x * x).sum::<f32>() / ((n - 2000) as f32)).sqrt();
        assert!(dc_mean.abs() < 0.01, "DC not attenuated: {dc_mean}");
        assert!(sp_rms > 0.09 && sp_rms < 0.16, "speech RMS not normalized near 0.126: {sp_rms}");
    }
}
