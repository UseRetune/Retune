use crate::ort_engine::{create_session, OrtBackendKind};
use crate::sota_stems::resample_mono_lanczos3;
use crate::stems::read_wav_stereo;
use ort::session::Session;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::time::Instant;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricLineInput {
    pub id: Option<String>,
    pub start_ms: Option<u64>,
    pub end_ms: Option<u64>,
    pub text: String,
    pub participant_id: Option<String>,
    pub strict_line_anchors: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignedSyllable {
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignedWord {
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub confidence: f32,
    pub line_idx: usize,
    pub syllables: Vec<AlignedSyllable>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignedLine {
    pub line_idx: usize,
    pub id: String,
    pub participant_id: String,
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub confidence: f32,
    pub fallback_to_line: bool,
    pub provenance: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor_drift_ms: Option<i64>,
    #[serde(default)]
    pub anchor_warning: bool,
    pub words: Vec<AlignedWord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlignmentReport {
    pub ok: bool,
    pub model_id: String,
    pub backend: String,
    pub provenance: String,
    pub audio_duration_ms: u64,
    pub num_frames: usize,
    pub frame_ms: f64,
    pub inference_ms: f64,
    pub alignment_ms: f64,
    pub coverage_pct: f32,
    pub mean_confidence: f32,
    pub lines: Vec<AlignedLine>,
}

struct VocabConfig {
    char_to_id: HashMap<char, usize>,
    blank_id: usize,
    word_sep_id: usize,
    vocab_size: usize,
}

fn load_ctc_vocab(model_path: &Path) -> VocabConfig {
    let mut candidates = Vec::new();
    if let Some(dir) = model_path.parent() {
        candidates.push(dir.join("vocab.json"));
        if let Some(stem) = model_path.file_stem().and_then(|s| s.to_str()) {
            candidates.push(dir.join(format!("{stem}-vocab.json")));
        }
        candidates.push(dir.join("wav2vec2-vocab.json"));
    }
    for cand in candidates {
        if cand.exists() {
            if let Ok(raw) = std::fs::read_to_string(&cand) {
                if let Ok(parsed) = serde_json::from_str::<HashMap<String, usize>>(&raw) {
                    let blank_id = parsed
                        .get("<pad>")
                        .or_else(|| parsed.get("[PAD]"))
                        .copied()
                        .unwrap_or(0);
                    let word_sep_id = parsed.get("|").copied().unwrap_or(4);
                    let mut max_id = blank_id.max(word_sep_id);
                    let mut char_to_id = HashMap::new();
                    for (k, v) in parsed {
                        if v > max_id {
                            max_id = v;
                        }
                        if k.chars().count() == 1 {
                            if let Some(ch) = k.chars().next() {
                                char_to_id.insert(ch, v);
                            }
                        }
                    }
                    if !char_to_id.is_empty() {
                        return VocabConfig {
                            char_to_id,
                            blank_id,
                            word_sep_id,
                            vocab_size: max_id + 1,
                        };
                    }
                }
            }
        }
    }
    let map = default_wav2vec2_vocab();
    VocabConfig {
        char_to_id: map,
        blank_id: 0,
        word_sep_id: 4,
        vocab_size: 32,
    }
}

fn fold_latin_diacritic(ch: char) -> char {
    match ch {
        'Á' | 'À' | 'Â' | 'Ä' | 'Ã' | 'Å' => 'A',
        'É' | 'È' | 'Ê' | 'Ë' => 'E',
        'Í' | 'Ì' | 'Î' | 'Ï' => 'I',
        'Ó' | 'Ò' | 'Ô' | 'Ö' | 'Õ' => 'O',
        'Ú' | 'Ù' | 'Û' | 'Ü' => 'U',
        'Ñ' => 'N',
        'Ç' => 'C',
        'Ý' | 'Ÿ' => 'Y',
        _ => ch,
    }
}

fn is_hebrew_niqqud_or_mark(ch: char) -> bool {
    matches!(ch as u32, 0x0591..=0x05C7)
}

fn default_wav2vec2_vocab() -> HashMap<char, usize> {
    let entries: &[(char, usize)] = &[
        ('|', 4),
        ('E', 5),
        ('T', 6),
        ('A', 7),
        ('O', 8),
        ('N', 9),
        ('I', 10),
        ('H', 11),
        ('S', 12),
        ('R', 13),
        ('D', 14),
        ('L', 15),
        ('U', 16),
        ('M', 17),
        ('W', 18),
        ('C', 19),
        ('F', 20),
        ('G', 21),
        ('Y', 22),
        ('P', 23),
        ('B', 24),
        ('V', 25),
        ('K', 26),
        ('\'', 27),
        ('X', 28),
        ('J', 29),
        ('Q', 30),
        ('Z', 31),
    ];
    entries.iter().copied().collect()
}

fn normalize_word_tokens(raw: &str, vocab: &HashMap<char, usize>) -> Vec<(usize, bool)> {
    let mut out = Vec::new();
    for ch in raw.chars() {
        // Strip Hebrew vowel points (niqqud) and cantillation marks safely
        if is_hebrew_niqqud_or_mark(ch) {
            continue;
        }
        // Check exact char, uppercase char, apostrophe variants, and Latin diacritic folding
        let direct = match ch {
            '’' | '`' | '‘' | '׳' => '\'',
            other => other,
        };
        let resolved_ch = if vocab.contains_key(&direct) {
            Some(direct)
        } else {
            let up = direct.to_uppercase().next().unwrap_or(direct);
            if vocab.contains_key(&up) {
                Some(up)
            } else {
                let folded = fold_latin_diacritic(up);
                if vocab.contains_key(&folded) {
                    Some(folded)
                } else {
                    None
                }
            }
        };
        if let Some(m) = resolved_ch {
            if let Some(&tid) = vocab.get(&m) {
                let is_vowel = matches!(m, 'A' | 'E' | 'I' | 'O' | 'U' | 'Y' | 'א' | 'ה' | 'ו' | 'י');
                out.push((tid, is_vowel));
            }
        }
    }
    out
}

/// Split orthogonal word character range into genuine consonant-onset + vowel-nucleus + coda syllable chunks,
/// indexing directly into the aligned Viterbi character frames (preserving sustained melismas!).
fn split_word_orthographic_syllables(word_raw: &str) -> Vec<(String, usize, usize)> {
    let chars: Vec<char> = word_raw
        .chars()
        .filter(|c| !is_hebrew_niqqud_or_mark(*c))
        .filter(|c| c.is_alphabetic() || *c == '\'' || *c == '’')
        .collect();
    if chars.is_empty() {
        return Vec::new();
    }
    let is_v = |c: char| matches!(c.to_ascii_uppercase(), 'A' | 'E' | 'I' | 'O' | 'U' | 'Y');

    // Locate vowel nucleus intervals inside word character indices
    let mut vowel_groups: Vec<(usize, usize)> = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if is_v(chars[i]) {
            let s = i;
            while i < chars.len() && is_v(chars[i]) {
                i += 1;
            }
            vowel_groups.push((s, i));
        } else {
            i += 1;
        }
    }
    if vowel_groups.len() <= 1 {
        return vec![(word_raw.to_string(), 0, chars.len())];
    }

    // Drop trailing silent 'e' group if preceded by another vowel group unless ended with 'le'
    if vowel_groups.len() > 1 {
        let (ls, le) = *vowel_groups.last().unwrap();
        if ls == le - 1 && le == chars.len() && chars[ls].eq_ignore_ascii_case(&'e') {
            if ls == 0 || !chars[ls - 1].eq_ignore_ascii_case(&'l') {
                vowel_groups.pop();
            }
        }
    }
    if vowel_groups.len() <= 1 {
        return vec![(word_raw.to_string(), 0, chars.len())];
    }

    let mut bounds = Vec::with_capacity(vowel_groups.len() + 1);
    bounds.push(0usize);
    for g in 0..(vowel_groups.len() - 1) {
        let c_start = vowel_groups[g].1;
        let c_end = vowel_groups[g + 1].0;
        let gap = c_end.saturating_sub(c_start);
        // Maximal Onset Principle: leave single intervocalic consonant to next syllable onset
        let cut = if gap <= 1 { c_start } else { c_start + (gap / 2) };
        bounds.push(cut);
    }
    bounds.push(chars.len());

    let mut sylls = Vec::new();
    for g in 0..(bounds.len() - 1) {
        let a = bounds[g];
        let b = bounds[g + 1];
        if b > a {
            let sub: String = chars[a..b].iter().collect();
            sylls.push((sub, a, b));
        }
    }
    if sylls.is_empty() {
        sylls.push((word_raw.to_string(), 0, chars.len()));
    }
    sylls
}

pub struct CtcLyricsAligner {
    session: Session,
    pub backend_id: String,
    pub model_id: String,
    vocab: HashMap<char, usize>,
    blank_id: usize,
    word_sep_id: usize,
    expected_vocab_size: usize,
}

fn should_accept_aligned_line(line_conf: f32, matched_words: usize, total_words: usize) -> bool {
    if total_words == 0 {
        return true;
    }
    let frac = matched_words as f32 / total_words as f32;
    line_conf >= 0.24 && frac >= 0.60
}

fn compute_line_frame_bounds(
    start_ms: Option<u64>,
    end_ms: Option<u64>,
    next_start_ms: Option<u64>,
    prev_end_frame: usize,
    total_frames: usize,
    seq_len: usize,
    pad_before_ms: u64,
    pad_after_ms: u64,
    strict_anchor: bool,
) -> (usize, usize) {
    let min_fs = if strict_anchor {
        prev_end_frame.saturating_sub(4) // max 80ms overlap for pickup consonants
    } else {
        prev_end_frame.saturating_sub(12)
    };
    let fs = match start_ms {
        Some(sm) => ((sm.saturating_sub(pad_before_ms) / 20) as usize).max(min_fs),
        None => prev_end_frame,
    }
    .min(total_frames.saturating_sub(1));

    let raw_fe = if let Some(em) = end_ms {
        (em.saturating_add(pad_after_ms) / 20) as usize
    } else if let Some(ns) = next_start_ms {
        (ns.saturating_add(pad_after_ms.min(320)) / 20) as usize
    } else {
        total_frames
    };
    let mut fe = raw_fe.min(total_frames);
    if strict_anchor {
        if let Some(ns) = next_start_ms {
            // Prevent cross-line bleeding into next authoritative line (allow 140ms sustained vowel tail)
            let next_cap = ((ns.saturating_add(140) / 20) as usize).min(total_frames);
            if next_cap > fs + seq_len + 1 {
                fe = fe.min(next_cap);
            }
        }
    }
    if fe <= fs + seq_len + 2 {
        fe = (fs + seq_len.saturating_mul(5).max(80)).min(total_frames);
    }
    (fs, fe)
}

impl CtcLyricsAligner {
    pub fn from_model_path(model_path: &Path, preferred: Option<OrtBackendKind>) -> Result<Self, String> {
        let (session, backend) = create_session(model_path, preferred)?;
        let vc = load_ctc_vocab(model_path);
        let model_id = model_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("wav2vec2-base-960h")
            .to_string();
        Ok(Self {
            session,
            backend_id: backend.backend_id,
            model_id,
            vocab: vc.char_to_id,
            blank_id: vc.blank_id,
            word_sep_id: vc.word_sep_id,
            expected_vocab_size: vc.vocab_size,
        })
    }

    /// Run wav2vec2 CTC across 16 kHz mono audio in overlapping 16s chunks (stride 12s),
    /// returning `[T_total][V]` log-probabilities at exact 20ms frame spacing.
    pub fn extract_log_probs(&mut self, mono_in: &[f32], sample_rate: u32) -> Result<Vec<Vec<f32>>, String> {
        let mono_16k = if sample_rate != 16000 {
            resample_mono_lanczos3(mono_in, sample_rate, 16000)
        } else {
            mono_in.to_vec()
        };
        let n = mono_16k.len();
        if n < 640 {
            return Err("Audio shorter than minimum 40ms wav2vec2 window.".into());
        }

        // Standardize full audio smoothly (zero-mean, unit variance) matching wav2vec2 preprocessor
        let mean: f64 = mono_16k.iter().map(|x| *x as f64).sum::<f64>() / n as f64;
        let var: f64 = mono_16k
            .iter()
            .map(|x| {
                let d = *x as f64 - mean;
                d * d
            })
            .sum::<f64>()
            / n as f64;
        let inv_std = 1.0 / (var + 1e-7).sqrt();
        let norm_audio: Vec<f32> = mono_16k.iter().map(|x| ((*x as f64 - mean) * inv_std) as f32).collect();

        let chunk_samples = 16000 * 16; // 16s chunk = 256,000 samples
        let stride_samples = 16000 * 12; // 12s stride (4s overlap)

        if n <= chunk_samples {
            return self.run_chunk_log_probs(&norm_audio);
        }

        // Stitch overlapping chunk logits seamlessly at center of overlap
        let est_total_frames = (n / 320).max(1);
        let mut all_frames: Vec<Vec<f32>> = Vec::with_capacity(est_total_frames + 32);
        let mut pos = 0usize;
        let overlap_frames_half = ((chunk_samples - stride_samples) / 2) / 320; // ~100 frames (2.0s)

        while pos < n {
            let end = (pos + chunk_samples).min(n);
            let sub = &norm_audio[pos..end];
            if sub.len() < 640 {
                break;
            }
            let chunk_lp = self.run_chunk_log_probs(sub)?;
            let skip_front = if pos == 0 { 0 } else { overlap_frames_half.min(chunk_lp.len()) };
            if pos > 0 && all_frames.len() > overlap_frames_half {
                // Trim tail of previous chunk to the exact same overlap midpoint (~2s after stride edge)
                let expected_pos_frame = (pos / 320) + skip_front;
                all_frames.truncate(expected_pos_frame.min(all_frames.len()));
            }
            all_frames.extend_from_slice(&chunk_lp[skip_front..]);
            if end == n {
                break;
            }
            pos += stride_samples;
        }
        Ok(all_frames)
    }

    fn run_chunk_log_probs(&mut self, samples_16k: &[f32]) -> Result<Vec<Vec<f32>>, String> {
        let len = samples_16k.len();
        let arr = ndarray::Array2::from_shape_vec((1, len), samples_16k.to_vec())
            .map_err(|e| format!("wav2vec2 shape error: {e}"))?;
        let inp = ort::value::Tensor::from_array(arr)
            .map_err(|e| format!("wav2vec2 tensor error: {e}"))?;
        let outs = self
            .session
            .run(ort::inputs![inp])
            .map_err(|e| format!("wav2vec2 inference error: {e}"))?;
        let (shape, raw) = outs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("wav2vec2 extract error: {e}"))?;
        if shape.len() != 3 || shape[2] < 4 {
            return Err(format!("Unexpected wav2vec2 output shape: {:?}", shape));
        }
        let t_frames = shape[1] as usize;
        let v_size = shape[2] as usize;
        if v_size > self.expected_vocab_size {
            self.expected_vocab_size = v_size;
        }
        let mut lp = Vec::with_capacity(t_frames);
        for t in 0..t_frames {
            let row = &raw[t * v_size..(t + 1) * v_size];
            let max_v = row.iter().copied().fold(f32::NEG_INFINITY, f32::max);
            let sum_exp: f32 = row.iter().map(|v| (v - max_v).exp()).sum();
            let log_z = max_v + sum_exp.ln();
            let mut out_row = Vec::with_capacity(v_size);
            for c in 0..v_size {
                out_row.push(row[c] - log_z);
            }
            lp.push(out_row);
        }
        Ok(lp)
    }

    /// Exact log-space CTC Viterbi alignment over a sub-window `[f_start .. f_end)` for tokens `seq`.
    fn viterbi_window(
        log_probs: &[Vec<f32>],
        f_start: usize,
        f_end: usize,
        seq: &[usize],
        blank_id: usize,
    ) -> Option<(Vec<usize>, Vec<f32>)> {
        let win_t = f_end.saturating_sub(f_start);
        if seq.is_empty() || win_t == 0 {
            return None;
        }
        // Standard CTC expanded states: [b, s0, b, s1, b, ..., b], length S = 2*L + 1
        let s_len = 2 * seq.len() + 1;
        if win_t < seq.len() {
            return None;
        }

        let neg_inf = -1e15f32;
        let mut prev = vec![neg_inf; s_len];
        let mut curr = vec![neg_inf; s_len];
        let mut bp = vec![0u32; win_t * s_len];

        // Allow starting cleanly at leading blank (state 0) or first token (state 1)
        prev[0] = *log_probs[f_start].get(blank_id).unwrap_or(&-20.0);
        if s_len > 1 {
            prev[1] = *log_probs[f_start].get(seq[0]).unwrap_or(&-20.0);
        }

        for t_rel in 1..win_t {
            let emissions = &log_probs[f_start + t_rel];
            for s in 0..s_len {
                let is_blank = (s & 1) == 0;
                let tok = if is_blank { blank_id } else { seq[s / 2] };
                let em = *emissions.get(tok).unwrap_or(&-20.0);

                let mut best_val = prev[s];
                let mut best_prev = s as u32;

                if s > 0 && prev[s - 1] > best_val {
                    best_val = prev[s - 1];
                    best_prev = (s - 1) as u32;
                }
                if !is_blank && s >= 2 {
                    let prev_tok = seq[(s / 2) - 1];
                    if prev_tok != tok && prev[s - 2] > best_val {
                        best_val = prev[s - 2];
                        best_prev = (s - 2) as u32;
                    }
                }
                curr[s] = if best_val > neg_inf * 0.5 { best_val + em } else { neg_inf };
                bp[t_rel * s_len + s] = best_prev;
            }
            std::mem::swap(&mut prev, &mut curr);
        }

        // End cleanly at last token (s_len - 2) or final blank (s_len - 1)
        let last_tok_state = s_len - 2;
        let mut state_cur = if s_len >= 2 && prev[s_len - 1] > prev[last_tok_state] {
            s_len - 1
        } else {
            last_tok_state
        };
        if prev[state_cur] <= neg_inf * 0.5 {
            return None;
        }

        let mut states = vec![0usize; win_t];
        let mut frame_tok_probs = vec![0.0f32; win_t];
        for t_rel in (0..win_t).rev() {
            states[t_rel] = state_cur;
            let tok = if (state_cur & 1) == 0 { blank_id } else { seq[state_cur / 2] };
            frame_tok_probs[t_rel] = (*log_probs[f_start + t_rel].get(tok).unwrap_or(&-20.0)).exp();
            if t_rel > 0 {
                state_cur = bp[t_rel * s_len + state_cur] as usize;
            }
        }
        Some((states, frame_tok_probs))
    }

    pub fn align_lyrics(
        &mut self,
        mono_in: &[f32],
        sample_rate: u32,
        lines_in: &[LyricLineInput],
    ) -> Result<AlignmentReport, String> {
        let t0 = Instant::now();
        let log_probs = self.extract_log_probs(mono_in, sample_rate)?;
        let infer_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let t_align0 = Instant::now();

        let total_frames = log_probs.len();
        let duration_ms = ((mono_in.len() as u64) * 1000) / sample_rate.max(8000) as u64;
        let frame_ms = 20.0f64;

        let mut aligned_lines = Vec::with_capacity(lines_in.len());
        let mut total_words = 0usize;
        let mut confident_words = 0usize;
        let mut conf_sum = 0.0f64;

        // First track monotonic cursor across lines when guiding by approximate LRCLIB timestamps
        let mut prev_end_frame = 0usize;

        for (l_idx, line) in lines_in.iter().enumerate() {
            let line_id = line.id.clone().unwrap_or_else(|| format!("line-{}", l_idx + 1));
            let part_id = line.participant_id.clone().unwrap_or_else(|| "p1".to_string());
            let raw_words: Vec<&str> = line.text.split_whitespace().collect();

            if raw_words.is_empty() {
                let s_ms = line.start_ms.unwrap_or(0);
                let e_ms = line.end_ms.unwrap_or(s_ms + 500);
                aligned_lines.push(AlignedLine {
                    line_idx: l_idx,
                    id: line_id,
                    participant_id: part_id,
                    text: line.text.clone(),
                    start_ms: s_ms,
                    end_ms: e_ms,
                    confidence: 1.0,
                    fallback_to_line: false,
                    provenance: "verified-neural-ctc".to_string(),
                    anchor_drift_ms: None,
                    anchor_warning: false,
                    words: Vec::new(),
                });
                continue;
            }

            // Build token sequence tracking word ownership: Vec<(token_id, word_idx, char_idx_in_word)>
            let mut seq: Vec<usize> = Vec::new();
            let mut seq_meta: Vec<(usize, usize)> = Vec::new(); // (word_idx, char_pos)
            let mut word_toks_per_word: Vec<Vec<(usize, bool)>> = Vec::with_capacity(raw_words.len());

            for (w_idx, w_str) in raw_words.iter().enumerate() {
                let toks = normalize_word_tokens(w_str, &self.vocab);
                word_toks_per_word.push(toks.clone());
                if toks.is_empty() {
                    continue;
                }
                if !seq.is_empty() {
                    seq.push(self.word_sep_id); // word boundary '|'
                    seq_meta.push((usize::MAX, 0));
                }
                for (c_pos, (tid, _)) in toks.iter().enumerate() {
                    seq.push(*tid);
                    seq_meta.push((w_idx, c_pos));
                }
            }

            // Authoritative line-constrained bounds by default: keep words locked inside the selected
            // line's temporal region (+180ms pickup / +320ms vowel tail), with bounded retry (+450/+550ms).
            // Only un-anchored lines (start_ms == None) or explicit strict_line_anchors=false widen further.
            let next_start_ms = lines_in.get(l_idx + 1).and_then(|n| n.start_ms);
            let strict_anchor = line.strict_line_anchors.unwrap_or(line.start_ms.is_some());
            let (p1_before, p1_after, p2_before, p2_after) = if strict_anchor {
                (180u64, 320u64, 450u64, 550u64)
            } else {
                (1200u64, 1200u64, 2200u64, 2200u64)
            };

            let (f_start_1, f_end_1) = compute_line_frame_bounds(
                line.start_ms,
                line.end_ms,
                next_start_ms,
                prev_end_frame,
                total_frames,
                seq.len(),
                p1_before,
                p1_after,
                strict_anchor,
            );
            let mut f_start = f_start_1;
            let mut vres = if !seq.is_empty() {
                Self::viterbi_window(&log_probs, f_start_1, f_end_1, &seq, self.blank_id)
            } else {
                None
            };

            // Quick mean emission probability check — trigger bounded retry if pass 1 is weak
            let pass1_weak = match &vres {
                None => true,
                Some((states, probs)) => {
                    let mut psum = 0.0f64;
                    let mut pcnt = 0usize;
                    for (t_rel, &st_idx) in states.iter().enumerate() {
                        if (st_idx & 1) == 1 && seq_meta[st_idx / 2].0 != usize::MAX {
                            psum += probs[t_rel] as f64;
                            pcnt += 1;
                        }
                    }
                    pcnt == 0 || ((psum / pcnt as f64) * 1.15) < 0.24
                }
            };
            if pass1_weak && !seq.is_empty() {
                let (f_start_2, f_end_2) = compute_line_frame_bounds(
                    line.start_ms,
                    line.end_ms,
                    next_start_ms,
                    prev_end_frame,
                    total_frames,
                    seq.len(),
                    p2_before,
                    p2_after,
                    strict_anchor,
                );
                if f_start_2 < f_start_1 || f_end_2 > f_end_1 {
                    if let Some(vres2) = Self::viterbi_window(&log_probs, f_start_2, f_end_2, &seq, self.blank_id) {
                        let score = |v: &(Vec<usize>, Vec<f32>)| -> f64 {
                            let mut s = 0.0f64;
                            let mut c = 0usize;
                            for (t_rel, &st_idx) in v.0.iter().enumerate() {
                                if (st_idx & 1) == 1 && seq_meta[st_idx / 2].0 != usize::MAX {
                                    s += v.1[t_rel] as f64;
                                    c += 1;
                                }
                            }
                            if c > 0 { s / c as f64 } else { 0.0 }
                        };
                        let s1 = vres.as_ref().map(score).unwrap_or(0.0);
                        let s2 = score(&vres2);
                        if s2 > s1 + 0.015 {
                            f_start = f_start_2;
                            vres = Some(vres2);
                        }
                    }
                }
            }

            if let Some((states, frame_probs)) = vres {
                // Collect per-word character frame ranges!
                let mut w_min_f = vec![usize::MAX; raw_words.len()];
                let mut w_max_f = vec![0usize; raw_words.len()];
                let mut w_prob_sum = vec![0.0f64; raw_words.len()];
                let mut w_prob_cnt = vec![0usize; raw_words.len()];
                // Also track exact frame bounds per character within each word for genuine acoustic syllable boundaries
                let mut char_frames: Vec<Vec<(usize, usize)>> = word_toks_per_word
                    .iter()
                    .map(|t| vec![(usize::MAX, 0usize); t.len()])
                    .collect();

                for (t_rel, &st_idx) in states.iter().enumerate() {
                    if (st_idx & 1) == 0 {
                        continue; // blank frame extends previous character span if within word
                    }
                    let tok_seq_idx = st_idx / 2;
                    let (w_idx, c_pos) = seq_meta[tok_seq_idx];
                    if w_idx == usize::MAX {
                        continue;
                    }
                    let gf = f_start + t_rel;
                    if gf < w_min_f[w_idx] {
                        w_min_f[w_idx] = gf;
                    }
                    if gf > w_max_f[w_idx] {
                        w_max_f[w_idx] = gf;
                    }
                    w_prob_sum[w_idx] += frame_probs[t_rel] as f64;
                    w_prob_cnt[w_idx] += 1;
                    if c_pos < char_frames[w_idx].len() {
                        let (cs, ce) = &mut char_frames[w_idx][c_pos];
                        if gf < *cs {
                            *cs = gf;
                        }
                        if gf > *ce {
                            *ce = gf;
                        }
                    }
                }

                let mut out_words: Vec<AlignedWord> = Vec::with_capacity(raw_words.len());
                let mut line_conf_acc = 0.0f64;
                let mut line_matched_words = 0usize;

                for (w_idx, &w_str) in raw_words.iter().enumerate() {
                    total_words += 1;
                    let s_f = w_min_f[w_idx];
                    let e_f = w_max_f[w_idx];
                    let has_span = s_f != usize::MAX && e_f >= s_f;
                    // Empirical wav2vec2 CTC onset-lag calibration (-40 ms), bounded inside authoritative line
                    const CTC_ONSET_LEAD_MS: u64 = 40;
                    let raw_ws = if has_span { (s_f as u64) * 20 } else { line.start_ms.unwrap_or(0) };
                    let mut w_start_ms = if has_span {
                        let cal = raw_ws.saturating_sub(CTC_ONSET_LEAD_MS);
                        match line.start_ms {
                            Some(sm) => cal.max(sm.saturating_sub(40)),
                            None => cal,
                        }
                    } else {
                        raw_ws
                    };
                    let mut w_end_ms = if has_span { ((e_f + 1) as u64) * 20 } else { w_start_ms + 80 };
                    if w_end_ms <= w_start_ms {
                        w_end_ms = w_start_ms + 40;
                    }
                    // Smooth adjacent non-overlapping boundary clamp if slight overlap inside blank
                    if let Some(prev_w) = out_words.last() {
                        let prev_end: u64 = prev_w.end_ms;
                        if w_start_ms < prev_end && w_end_ms > prev_end {
                            w_start_ms = prev_end;
                        }
                    }

                    // Compute calibrated acoustic confidence (raw CTC posteriors often peak around 0.25..0.95)
                    let mean_p = if w_prob_cnt[w_idx] > 0 {
                        (w_prob_sum[w_idx] / w_prob_cnt[w_idx] as f64) as f32
                    } else {
                        0.0
                    };
                    let dur_ok = (w_end_ms - w_start_ms) >= 40 && (w_end_ms - w_start_ms) <= 7500;
                    let conf = if has_span {
                        ((mean_p * 1.15) * (if dur_ok { 1.0 } else { 0.65 })).clamp(0.05, 0.99)
                    } else {
                        0.12
                    };

                    if has_span && conf >= 0.20 {
                        confident_words += 1;
                        line_matched_words += 1;
                    }
                    line_conf_acc += conf as f64;
                    conf_sum += conf as f64;

                    // Map genuine acoustic character frames into orthographic syllables (melisma/vowel stretch!)
                    let orth_sylls = split_word_orthographic_syllables(w_str);
                    let mut syll_out = Vec::new();
                    if orth_sylls.len() <= 1 || char_frames[w_idx].is_empty() {
                        syll_out.push(AlignedSyllable {
                            text: w_str.to_string(),
                            start_ms: w_start_ms,
                            end_ms: w_end_ms,
                            confidence: (conf * 1000.0).round() / 1000.0,
                        });
                    } else {
                        let n_ch = char_frames[w_idx].len();
                        let mut cur_ms = w_start_ms;
                        for (s_i, (stxt, ca, cb)) in orth_sylls.iter().enumerate() {
                            let is_last = s_i + 1 == orth_sylls.len();
                            let idx_a = (*ca).min(n_ch - 1);
                            let idx_b = (*cb).saturating_sub(1).min(n_ch - 1).max(idx_a);
                            let mut sy_s = cur_ms;
                            let sy_e = if is_last {
                                w_end_ms
                            } else {
                                // Use next syllable's first aligned character onset frame if valid!
                                let next_a = orth_sylls[s_i + 1].1.min(n_ch - 1);
                                let next_cf = char_frames[w_idx][next_a].0;
                                let this_end = char_frames[w_idx][idx_b].1;
                                let cand = if next_cf != usize::MAX {
                                    (next_cf as u64) * 20
                                } else if this_end > 0 {
                                    ((this_end + 1) as u64) * 20
                                } else {
                                    sy_s + 60
                                };
                                cand.max(sy_s + 20).min(w_end_ms)
                            };
                            if sy_s > sy_e {
                                sy_s = sy_e;
                            }
                            cur_ms = sy_e;
                            syll_out.push(AlignedSyllable {
                                text: stxt.clone(),
                                start_ms: sy_s,
                                end_ms: sy_e,
                                confidence: (conf * 1000.0).round() / 1000.0,
                            });
                        }
                    }

                    out_words.push(AlignedWord {
                        text: w_str.to_string(),
                        start_ms: w_start_ms,
                        end_ms: w_end_ms,
                        confidence: (conf * 1000.0).round() / 1000.0,
                        line_idx: l_idx,
                        syllables: syll_out,
                    });
                }

                let line_conf = (line_conf_acc / raw_words.len().max(1) as f64) as f32;
                let line_s_ms = out_words.first().map(|w| w.start_ms).or(line.start_ms).unwrap_or(0);
                let line_e_ms = out_words.last().map(|w| w.end_ms).or(line.end_ms).unwrap_or(line_s_ms + 500);
                prev_end_frame = ((line_e_ms / 20) as usize).min(total_frames);

                let is_fb = !should_accept_aligned_line(line_conf, line_matched_words, raw_words.len());
                let anchor_drift_ms = line.start_ms.map(|sm| line_s_ms as i64 - sm as i64);
                let anchor_warning = anchor_drift_ms.map(|d| d.abs() > 400).unwrap_or(false);
                aligned_lines.push(AlignedLine {
                    line_idx: l_idx,
                    id: line_id,
                    participant_id: part_id,
                    text: line.text.clone(),
                    start_ms: if strict_anchor { line.start_ms.unwrap_or(line_s_ms) } else { line_s_ms },
                    end_ms: if strict_anchor { line.end_ms.unwrap_or(line_e_ms).max(line_e_ms) } else { line_e_ms },
                    confidence: (line_conf * 1000.0).round() / 1000.0,
                    fallback_to_line: is_fb,
                    provenance: if is_fb { "line-sync-fallback" } else { "verified-neural-ctc" }.to_string(),
                    anchor_drift_ms,
                    anchor_warning,
                    words: out_words,
                });
            } else {
                // Honest confidence-aware fallback to ordinary line sync (never fake word boundaries!)
                let s_ms = line.start_ms.unwrap_or((prev_end_frame as u64) * 20);
                let e_ms = line.end_ms.unwrap_or(s_ms + 1500);
                total_words += raw_words.len();
                aligned_lines.push(AlignedLine {
                    line_idx: l_idx,
                    id: line_id,
                    participant_id: part_id,
                    text: line.text.clone(),
                    start_ms: s_ms,
                    end_ms: e_ms,
                    confidence: 0.0,
                    fallback_to_line: true,
                    provenance: "line-sync-fallback".to_string(),
                    anchor_drift_ms: None,
                    anchor_warning: false,
                    words: Vec::new(),
                });
            }
        }

        let coverage_pct = if total_words > 0 {
            ((confident_words as f32 / total_words as f32) * 1000.0).round() / 10.0
        } else {
            100.0
        };
        let mean_conf = if total_words > 0 {
            ((conf_sum / total_words as f64) as f32 * 1000.0).round() / 1000.0
        } else {
            1.0
        };

        let all_fb = !aligned_lines.is_empty() && aligned_lines.iter().all(|l| l.fallback_to_line);
        Ok(AlignmentReport {
            ok: true,
            model_id: self.model_id.clone(),
            backend: self.backend_id.clone(),
            provenance: if all_fb { "line-sync-fallback" } else { "verified-neural-ctc" }.to_string(),
            audio_duration_ms: duration_ms,
            num_frames: total_frames,
            frame_ms,
            inference_ms: (infer_ms * 100.0).round() / 100.0,
            alignment_ms: (t_align0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
            coverage_pct,
            mean_confidence: mean_conf,
            lines: aligned_lines,
        })
    }

    /// Monotonic global CTC alignment for plain lyrics WITHOUT line-level timestamps.
    /// Concatenates all non-empty lines into ONE global token sequence and runs a single
    /// Viterbi pass so lines cannot greedily stretch across the whole clip.
    pub fn align_plain_lines(
        &mut self,
        mono_in: &[f32],
        sample_rate: u32,
        plain_lines: &[String],
    ) -> Result<AlignmentReport, String> {
        let t0 = Instant::now();
        let log_probs = self.extract_log_probs(mono_in, sample_rate)?;
        let infer_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let duration_ms = ((mono_in.len() as u64) * 1000) / sample_rate.max(8000) as u64;
        let mut report = align_plain_lines_from_log_probs(
            &log_probs,
            duration_ms,
            &self.vocab,
            self.blank_id,
            self.word_sep_id,
            plain_lines,
            &self.model_id,
            &self.backend_id,
        );
        report.inference_ms = (infer_ms * 100.0).round() / 100.0;
        Ok(report)
    }
}

fn align_plain_lines_from_log_probs(
    log_probs: &[Vec<f32>],
    duration_ms: u64,
    vocab: &HashMap<char, usize>,
    blank_id: usize,
    word_sep_id: usize,
    plain_lines: &[String],
    model_id: &str,
    backend_id: &str,
) -> AlignmentReport {
    let t_align0 = Instant::now();
    let total_frames = log_probs.len();
    let frame_ms = 20.0f64;

    let mut raw_words_per_line: Vec<Vec<&str>> = Vec::with_capacity(plain_lines.len());
    let mut word_toks_per_line: Vec<Vec<Vec<(usize, bool)>>> = Vec::with_capacity(plain_lines.len());
    let mut seq: Vec<usize> = Vec::new();
    let mut seq_meta: Vec<(usize, usize, usize)> = Vec::new(); // (line_idx, word_idx, char_pos)

    for (l_idx, text) in plain_lines.iter().enumerate() {
        let raw_words: Vec<&str> = text.split_whitespace().collect();
        let mut w_toks_line: Vec<Vec<(usize, bool)>> = Vec::with_capacity(raw_words.len());
        for (w_idx, w_str) in raw_words.iter().enumerate() {
            let toks = normalize_word_tokens(w_str, vocab);
            w_toks_line.push(toks.clone());
            if toks.is_empty() {
                continue;
            }
            if !seq.is_empty() {
                seq.push(word_sep_id);
                seq_meta.push((usize::MAX, usize::MAX, 0));
            }
            for (c_pos, (tid, _)) in toks.iter().enumerate() {
                seq.push(*tid);
                seq_meta.push((l_idx, w_idx, c_pos));
            }
        }
        raw_words_per_line.push(raw_words);
        word_toks_per_line.push(w_toks_line);
    }

    let vres = if !seq.is_empty() && total_frames >= seq.len() + 2 {
        CtcLyricsAligner::viterbi_window(log_probs, 0, total_frames, &seq, blank_id)
    } else {
        None
    };

    let mut aligned_lines: Vec<AlignedLine> = Vec::with_capacity(plain_lines.len());
    let mut total_words = 0usize;
    let mut confident_words = 0usize;
    let mut conf_sum = 0.0f64;

    if let Some((states, frame_probs)) = vres {
        // Per-line, per-word accumulators
        let mut w_min_f: Vec<Vec<usize>> = raw_words_per_line
            .iter()
            .map(|ws| vec![usize::MAX; ws.len()])
            .collect();
        let mut w_max_f: Vec<Vec<usize>> = raw_words_per_line
            .iter()
            .map(|ws| vec![0usize; ws.len()])
            .collect();
        let mut w_prob_sum: Vec<Vec<f64>> = raw_words_per_line
            .iter()
            .map(|ws| vec![0.0f64; ws.len()])
            .collect();
        let mut w_prob_cnt: Vec<Vec<usize>> = raw_words_per_line
            .iter()
            .map(|ws| vec![0usize; ws.len()])
            .collect();
        let mut char_frames: Vec<Vec<Vec<(usize, usize)>>> = word_toks_per_line
            .iter()
            .map(|line_toks| {
                line_toks
                    .iter()
                    .map(|t| vec![(usize::MAX, 0usize); t.len()])
                    .collect()
            })
            .collect();

        for (t_rel, &st_idx) in states.iter().enumerate() {
            if (st_idx & 1) == 0 {
                continue;
            }
            let (l_idx, w_idx, c_pos) = seq_meta[st_idx / 2];
            if l_idx == usize::MAX {
                continue;
            }
            let gf = t_rel;
            if gf < w_min_f[l_idx][w_idx] {
                w_min_f[l_idx][w_idx] = gf;
            }
            if gf > w_max_f[l_idx][w_idx] {
                w_max_f[l_idx][w_idx] = gf;
            }
            w_prob_sum[l_idx][w_idx] += frame_probs[t_rel] as f64;
            w_prob_cnt[l_idx][w_idx] += 1;
            if c_pos < char_frames[l_idx][w_idx].len() {
                let (cs, ce) = &mut char_frames[l_idx][w_idx][c_pos];
                if gf < *cs {
                    *cs = gf;
                }
                if gf > *ce {
                    *ce = gf;
                }
            }
        }

        let mut prev_line_end_ms = 0u64;
        for (l_idx, text) in plain_lines.iter().enumerate() {
            let line_id = format!("line-{}", l_idx + 1);
            let raw_words = &raw_words_per_line[l_idx];
            if raw_words.is_empty() {
                aligned_lines.push(AlignedLine {
                    line_idx: l_idx,
                    id: line_id,
                    participant_id: "lead".to_string(),
                    text: text.clone(),
                    start_ms: prev_line_end_ms,
                    end_ms: prev_line_end_ms.saturating_add(400).min(duration_ms.max(prev_line_end_ms)),
                    confidence: 1.0,
                    fallback_to_line: false,
                    provenance: "verified-neural-ctc".to_string(),
                    anchor_drift_ms: None,
                    anchor_warning: false,
                    words: Vec::new(),
                });
                continue;
            }

            let mut out_words: Vec<AlignedWord> = Vec::with_capacity(raw_words.len());
            let mut line_conf_acc = 0.0f64;
            let mut line_matched_words = 0usize;

            for (w_idx, &w_str) in raw_words.iter().enumerate() {
                total_words += 1;
                let s_f = w_min_f[l_idx][w_idx];
                let e_f = w_max_f[l_idx][w_idx];
                let has_span = s_f != usize::MAX && e_f >= s_f;
                let mut w_start_ms = if has_span {
                    (s_f as u64) * 20
                } else {
                    out_words.last().map(|w| w.end_ms).unwrap_or(prev_line_end_ms)
                };
                if w_start_ms < prev_line_end_ms && out_words.is_empty() {
                    w_start_ms = prev_line_end_ms;
                }
                if let Some(prev_w) = out_words.last() {
                    if w_start_ms < prev_w.end_ms {
                        w_start_ms = prev_w.end_ms;
                    }
                }
                let mut w_end_ms = if has_span {
                    ((e_f + 1) as u64) * 20
                } else {
                    w_start_ms + 80
                };
                if w_end_ms <= w_start_ms {
                    w_end_ms = w_start_ms + 40;
                }

                let mean_p = if w_prob_cnt[l_idx][w_idx] > 0 {
                    (w_prob_sum[l_idx][w_idx] / w_prob_cnt[l_idx][w_idx] as f64) as f32
                } else {
                    0.0
                };
                let dur_ok = (w_end_ms - w_start_ms) >= 40 && (w_end_ms - w_start_ms) <= 7500;
                let conf = if has_span {
                    ((mean_p * 1.15) * (if dur_ok { 1.0 } else { 0.65 })).clamp(0.05, 0.99)
                } else {
                    0.12
                };

                if has_span && conf >= 0.20 {
                    confident_words += 1;
                    line_matched_words += 1;
                }
                line_conf_acc += conf as f64;
                conf_sum += conf as f64;

                let orth_sylls = split_word_orthographic_syllables(w_str);
                let mut syll_out = Vec::new();
                if orth_sylls.len() <= 1 || char_frames[l_idx][w_idx].is_empty() {
                    syll_out.push(AlignedSyllable {
                        text: w_str.to_string(),
                        start_ms: w_start_ms,
                        end_ms: w_end_ms,
                        confidence: (conf * 1000.0).round() / 1000.0,
                    });
                } else {
                    let n_ch = char_frames[l_idx][w_idx].len();
                    let mut cur_ms = w_start_ms;
                    for (s_i, (stxt, ca, cb)) in orth_sylls.iter().enumerate() {
                        let is_last = s_i + 1 == orth_sylls.len();
                        let idx_a = (*ca).min(n_ch - 1);
                        let idx_b = (*cb).saturating_sub(1).min(n_ch - 1).max(idx_a);
                        let mut sy_s = cur_ms;
                        let sy_e = if is_last {
                            w_end_ms
                        } else {
                            let next_a = orth_sylls[s_i + 1].1.min(n_ch - 1);
                            let next_cf = char_frames[l_idx][w_idx][next_a].0;
                            let this_end = char_frames[l_idx][w_idx][idx_b].1;
                            let cand = if next_cf != usize::MAX {
                                (next_cf as u64) * 20
                            } else if this_end > 0 {
                                ((this_end + 1) as u64) * 20
                            } else {
                                sy_s + 60
                            };
                            cand.max(sy_s + 20).min(w_end_ms)
                        };
                        if sy_s > sy_e {
                            sy_s = sy_e;
                        }
                        cur_ms = sy_e;
                        syll_out.push(AlignedSyllable {
                            text: stxt.clone(),
                            start_ms: sy_s,
                            end_ms: sy_e,
                            confidence: (conf * 1000.0).round() / 1000.0,
                        });
                    }
                }

                out_words.push(AlignedWord {
                    text: w_str.to_string(),
                    start_ms: w_start_ms,
                    end_ms: w_end_ms,
                    confidence: (conf * 1000.0).round() / 1000.0,
                    line_idx: l_idx,
                    syllables: syll_out,
                });
            }

            let line_conf = (line_conf_acc / raw_words.len().max(1) as f64) as f32;
            let line_s_ms = out_words.first().map(|w| w.start_ms).unwrap_or(prev_line_end_ms);
            let line_e_ms = out_words.last().map(|w| w.end_ms).unwrap_or(line_s_ms + 500).max(line_s_ms);
            prev_line_end_ms = line_e_ms;

            let is_fb = !should_accept_aligned_line(line_conf, line_matched_words, raw_words.len());
            aligned_lines.push(AlignedLine {
                line_idx: l_idx,
                id: line_id,
                participant_id: "lead".to_string(),
                text: text.clone(),
                start_ms: line_s_ms,
                end_ms: line_e_ms,
                confidence: (line_conf * 1000.0).round() / 1000.0,
                fallback_to_line: is_fb,
                provenance: if is_fb { "line-sync-fallback" } else { "verified-neural-ctc" }.to_string(),
                anchor_drift_ms: None,
                anchor_warning: false,
                words: out_words,
            });
        }
    } else {
        let mut cursor = 0u64;
        for (l_idx, text) in plain_lines.iter().enumerate() {
            let wc = text.split_whitespace().count();
            total_words += wc;
            let e_ms = cursor.saturating_add(1500).min(duration_ms.max(cursor + 100));
            aligned_lines.push(AlignedLine {
                line_idx: l_idx,
                id: format!("line-{}", l_idx + 1),
                participant_id: "lead".to_string(),
                text: text.clone(),
                start_ms: cursor,
                end_ms: e_ms,
                confidence: 0.0,
                fallback_to_line: true,
                provenance: "line-sync-fallback".to_string(),
                anchor_drift_ms: None,
                anchor_warning: false,
                words: Vec::new(),
            });
            cursor = e_ms;
        }
    }

    let coverage_pct = if total_words > 0 {
        ((confident_words as f32 / total_words as f32) * 1000.0).round() / 10.0
    } else {
        100.0
    };
    let mean_conf = if total_words > 0 {
        ((conf_sum / total_words as f64) as f32 * 1000.0).round() / 1000.0
    } else {
        1.0
    };
    let all_fb = !aligned_lines.is_empty() && aligned_lines.iter().all(|l| l.fallback_to_line);
    AlignmentReport {
        ok: true,
        model_id: model_id.to_string(),
        backend: backend_id.to_string(),
        provenance: if all_fb { "line-sync-fallback" } else { "verified-neural-ctc" }.to_string(),
        audio_duration_ms: duration_ms,
        num_frames: total_frames,
        frame_ms,
        inference_ms: 0.0,
        alignment_ms: (t_align0.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
        coverage_pct,
        mean_confidence: mean_conf,
        lines: aligned_lines,
    }
}

pub fn align_wav_file_with_lyrics(
    model_path: &Path,
    wav_path: &Path,
    lyrics_json_path: &Path,
    preferred: Option<OrtBackendKind>,
) -> Result<AlignmentReport, String> {
    let raw = std::fs::read_to_string(lyrics_json_path)
        .map_err(|e| format!("Failed reading lyrics JSON {}: {e}", lyrics_json_path.display()))?;
    let lines: Vec<LyricLineInput> = serde_json::from_str(&raw)
        .map_err(|e| format!("Invalid lyrics JSON: {e}"))?;
    let (sr, left, right) = read_wav_stereo(wav_path)?;
    let mono: Vec<f32> = left.iter().zip(right.iter()).map(|(l, r)| 0.5 * (*l + *r)).collect();
    let mut aligner = CtcLyricsAligner::from_model_path(model_path, preferred)?;
    aligner.align_lyrics(&mono, sr, &lines)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hebrew_niqqud_and_latin_diacritic_normalization_preserve_english() {
        let en = default_wav2vec2_vocab();
        assert_eq!(normalize_word_tokens("Hello", &en).len(), 5);
        assert_eq!(normalize_word_tokens("Café", &en), normalize_word_tokens("CAFE", &en));
        assert!(normalize_word_tokens("שָׁלוֹם", &en).is_empty());

        let mut he = HashMap::new();
        he.insert('ש', 17);
        he.insert('ל', 28);
        he.insert('ו', 26);
        he.insert('ם', 25);
        // Niqqud points U+05B8/U+05C1/U+05B9 must strip cleanly so only the 4 letters remain
        let toks = normalize_word_tokens("שָׁלוֹם", &he);
        assert_eq!(toks.len(), 4);
        assert_eq!(toks.iter().map(|x| x.0).collect::<Vec<_>>(), vec![17, 28, 26, 25]);
    }

    #[test]
    fn calibrated_line_acceptance_allows_partial_weak_word_without_vetoing_good_line() {
        // 7 of 8 strong words (mean 0.42) must pass even with 1 weak filler word
        assert!(should_accept_aligned_line(0.42, 7, 8));
        // 5 of 8 words (0.625) with 0.26 mean conf passes
        assert!(should_accept_aligned_line(0.26, 5, 8));
        // Low mean conf (< 0.24) stays honestly in line fallback
        assert!(!should_accept_aligned_line(0.19, 7, 8));
        // Too few matched words (< 60%) stays honestly in line fallback
        assert!(!should_accept_aligned_line(0.35, 3, 8));
    }

    #[test]
    fn strict_line_anchors_constrain_bounds_without_cross_line_bleed() {
        // Line 1: [5000ms .. 8000ms], next line starts at 8100ms
        let (fs1, fe1) = compute_line_frame_bounds(Some(5000), Some(8000), Some(8100), 240, 1000, 20, 180, 320, true);
        assert_eq!(fs1, 241); // max(4820/20=241, 240-4=236) = 241 (4820ms)
        assert!(fe1 <= 412, "end frame must cap at next_start + 140ms (412), got {fe1}");
        // Bounded pass-2 retry stays strictly tighter than legacy ±1200/2200ms
        let (fs2, fe2) = compute_line_frame_bounds(Some(5000), Some(8000), Some(8100), 240, 1000, 20, 450, 550, true);
        assert!(fs2 >= 236 && fs2 <= 241); // prev_end_frame(240) - 4 = 236 (4720ms)
        assert!(fe2 <= 412);
    }

    #[test]
    fn global_plain_line_viterbi_orders_lines_monotonically() {
        let vocab = default_wav2vec2_vocab();
        let blank_id = 0usize;
        let word_sep_id = *vocab.get(&' ').unwrap_or(&4);
        let v_size = 32usize;
        let total_frames = 150usize; // 3.0s at 20ms/frame

        // Build synthetic log-probs with distinct clean emission peaks for 3 lines:
        // Line 1 ("hello world") around frames 10..42
        // Line 2 ("this is")     around frames 60..84
        // Line 3 ("a test")      around frames 105..128
        let mut log_probs = vec![vec![-6.0f32; v_size]; total_frames];
        for row in &mut log_probs {
            row[blank_id] = -0.05;
        }
        let stamp_line = |lp: &mut [Vec<f32>], start_f: usize, text: &str| {
            let mut f = start_f;
            for (wi, w) in text.split_whitespace().enumerate() {
                if wi > 0 {
                    if f < lp.len() {
                        lp[f][blank_id] = -5.0;
                        lp[f][word_sep_id] = -0.05;
                    }
                    f += 2;
                }
                for (tid, _) in normalize_word_tokens(w, &vocab) {
                    if f < lp.len() && tid < v_size {
                        lp[f][blank_id] = -5.0;
                        lp[f][tid] = -0.05;
                    }
                    f += 2;
                }
            }
        };
        stamp_line(&mut log_probs, 10, "hello world");
        stamp_line(&mut log_probs, 60, "this is");
        stamp_line(&mut log_probs, 105, "a test");

        let lines = vec![
            "hello world".to_string(),
            "this is".to_string(),
            "a test".to_string(),
        ];
        let report = align_plain_lines_from_log_probs(
            &log_probs,
            3000,
            &vocab,
            blank_id,
            word_sep_id,
            &lines,
            "synthetic",
            "cpu",
        );
        assert!(report.ok);
        assert_eq!(report.lines.len(), 3);
        let l0 = &report.lines[0];
        let l1 = &report.lines[1];
        let l2 = &report.lines[2];
        assert!(!l0.fallback_to_line && !l1.fallback_to_line && !l2.fallback_to_line);
        // Line 1 onset ~200ms (frame 10), must NOT stretch across whole 3000ms clip
        assert!(l0.start_ms >= 140 && l0.start_ms <= 280, "l0.start_ms={}", l0.start_ms);
        assert!(l0.end_ms <= 900, "l0.end_ms={}", l0.end_ms);
        // Line 2 onset ~1200ms (frame 60), strictly after line 1
        assert!(l1.start_ms >= l0.end_ms, "l1.start_ms={} < l0.end_ms={}", l1.start_ms, l0.end_ms);
        assert!(l1.start_ms >= 1100 && l1.start_ms <= 1300, "l1.start_ms={}", l1.start_ms);
        // Line 3 onset ~2100ms (frame 105), strictly after line 2
        assert!(l2.start_ms >= l1.end_ms, "l2.start_ms={} < l1.end_ms={}", l2.start_ms, l1.end_ms);
        assert!(l2.start_ms >= 2000 && l2.start_ms <= 2200, "l2.start_ms={}", l2.start_ms);
    }
}
