use crate::aligner::{AlignmentReport, CtcLyricsAligner, LyricLineInput};
use crate::whisper::{TranscriptionReport, WhisperTranscriber};
use crate::hardware::detect_hardware;
use crate::ort_engine::OrtBackendKind;
use crate::sota_stems::{detect_sota_arch, SotaStemProcessor, SotaStreamingState, StreamingLatencyMode};
use crate::stems::{MixerParams, ProcessBlockStats, StemProcessor, StreamingStemState};
use crate::validator::inspect_onnx_model;
use serde::{Deserialize, Serialize};
use std::io::{self, BufRead, Read, Write};
use std::path::Path;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;

const RTNP_MAGIC: [u8; 4] = [0x00, b'R', b'T', b'N'];
const RTNP_VERSION: u8 = 1;
const RTNP_FLAG_AB_BYPASS: u8 = 1;
const RTNP_MAX_FRAMES: usize = 65536;

enum RawInputItem {
    JsonLine(String),
    BinaryProcessPcm {
        seq: u64,
        ab_bypass: bool,
        start_sample_idx: Option<u64>,
        media_time_ms: Option<u64>,
        sample_rate: u32,
        left: Vec<f32>,
        right: Vec<f32>,
    },
}

fn read_exact_or_eof<R: Read>(reader: &mut R, buf: &mut [u8]) -> io::Result<bool> {
    let mut read_total = 0usize;
    while read_total < buf.len() {
        match reader.read(&mut buf[read_total..]) {
            Ok(0) if read_total == 0 => return Ok(false),
            Ok(0) => return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "Truncated RTNP frame")),
            Ok(n) => read_total += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    Ok(true)
}

fn read_next_input_item<R: BufRead>(reader: &mut R) -> io::Result<Option<RawInputItem>> {
    loop {
        let peek = reader.fill_buf()?;
        if peek.is_empty() {
            return Ok(None);
        }
        if peek[0] == 0x00 {
            let mut magic = [0u8; 4];
            if !read_exact_or_eof(reader, &mut magic)? {
                return Ok(None);
            }
            if magic != RTNP_MAGIC {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "Bad RTNP magic header"));
            }
            // Fixed 36-byte header after magic:
            // [u8 ver][u8 flags][u16 reserved][u64 seq][u64 start_sample_idx][u64 media_time_ms][u32 sr][u32 n_frames]
            let mut hdr = [0u8; 36];
            if !read_exact_or_eof(reader, &mut hdr)? {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "Truncated RTNP header"));
            }
            let ver = hdr[0];
            if ver != RTNP_VERSION {
                return Err(io::Error::new(io::ErrorKind::InvalidData, format!("Unsupported RTNP version {ver}")));
            }
            let flags = hdr[1];
            let seq = u64::from_le_bytes(hdr[4..12].try_into().unwrap());
            let raw_start = u64::from_le_bytes(hdr[12..20].try_into().unwrap());
            let raw_media_ms = u64::from_le_bytes(hdr[20..28].try_into().unwrap());
            let sample_rate = u32::from_le_bytes(hdr[28..32].try_into().unwrap());
            let n_frames = u32::from_le_bytes(hdr[32..36].try_into().unwrap()) as usize;
            if n_frames > RTNP_MAX_FRAMES {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "RTNP frame count exceeds bound"));
            }
            let ch_bytes = n_frames * 4;
            let mut raw_l = vec![0u8; ch_bytes];
            let mut raw_r = vec![0u8; ch_bytes];
            if ch_bytes > 0 {
                if !read_exact_or_eof(reader, &mut raw_l)? || !read_exact_or_eof(reader, &mut raw_r)? {
                    return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "Truncated RTNP PCM payload"));
                }
            }
            let left: Vec<f32> = raw_l.chunks_exact(4).map(|w| f32::from_le_bytes([w[0], w[1], w[2], w[3]])).collect();
            let right: Vec<f32> = raw_r.chunks_exact(4).map(|w| f32::from_le_bytes([w[0], w[1], w[2], w[3]])).collect();
            return Ok(Some(RawInputItem::BinaryProcessPcm {
                seq,
                ab_bypass: (flags & RTNP_FLAG_AB_BYPASS) != 0,
                start_sample_idx: if raw_start == u64::MAX { None } else { Some(raw_start) },
                media_time_ms: if raw_media_ms == u64::MAX { None } else { Some(raw_media_ms) },
                sample_rate: sample_rate.max(8000),
                left,
                right,
            }));
        }

        let mut line = String::new();
        let bytes = reader.read_line(&mut line)?;
        if bytes == 0 {
            return Ok(None);
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        return Ok(Some(RawInputItem::JsonLine(trimmed.to_string())));
    }
}

fn send_binary_reply<W: Write>(
    writer: &Arc<Mutex<io::BufWriter<W>>>,
    reply: &WorkerReply,
    out_l: &[f32],
    out_r: &[f32],
) -> io::Result<()> {
    let json = serde_json::to_string(reply).unwrap_or_else(|e| {
        format!("{{\"ok\":false,\"cmd\":\"process_pcm\",\"error\":\"Serialization failed: {e}\"}}")
    });
    let meta_bytes = json.as_bytes();
    let n = out_l.len().min(out_r.len());
    let pcm_bytes_len = (n * 8) as u32;
    let mut stdout = writer.lock().map_err(|_| io::Error::new(io::ErrorKind::Other, "stdout lock poisoned"))?;
    stdout.write_all(&RTNP_MAGIC)?;
    stdout.write_all(&(meta_bytes.len() as u32).to_le_bytes())?;
    stdout.write_all(&pcm_bytes_len.to_le_bytes())?;
    stdout.write_all(meta_bytes)?;
    for &s in &out_l[..n] {
        stdout.write_all(&s.to_le_bytes())?;
    }
    for &s in &out_r[..n] {
        stdout.write_all(&s.to_le_bytes())?;
    }
    stdout.flush()
}

pub fn parse_ort_backend_arg(s: Option<&str>) -> Option<OrtBackendKind> {
    match s.unwrap_or("").trim().to_ascii_lowercase().as_str() {
        "cuda" | "onnxruntime-cuda" | "gpu" => Some(OrtBackendKind::Cuda),
        "directml" | "onnxruntime-directml" | "dml" => Some(OrtBackendKind::Directml),
        "cpu" | "onnxruntime-cpu" => Some(OrtBackendKind::Cpu),
        _ => None,
    }
}

enum ActiveStemBackend {
    Baseline(StemProcessor, StreamingStemState),
    Sota(Box<SotaStemProcessor>, SotaStreamingState),
}

impl ActiveStemBackend {
    fn backend_id(&self) -> String {
        match self {
            Self::Baseline(_, _) => "tract-cpu".to_string(),
            Self::Sota(p, _) => p.backend_id.clone(),
        }
    }

    fn supported_stems(&self) -> Vec<String> {
        match self {
            Self::Baseline(_, _) => vec!["vocals".into(), "drums".into(), "bass".into(), "other".into()],
            Self::Sota(p, _) => {
                if p.arch.is_four_stem() {
                    vec!["vocals".into(), "drums".into(), "bass".into(), "other".into()]
                } else {
                    vec!["vocals".into(), "instrumental".into()]
                }
            }
        }
    }

    fn algorithmic_delay_samples(&self) -> usize {
        match self {
            Self::Baseline(p, _) => p.algorithmic_delay_samples(),
            Self::Sota(_, st) => st.algorithmic_delay_samples(),
        }
    }

    fn sota_telemetry(&self) -> (Option<f64>, Option<f64>, Option<f32>, Option<u64>, Option<u64>, Option<String>) {
        match self {
            Self::Baseline(_, _) => (None, None, None, None, None, Some("baseline".into())),
            Self::Sota(_, st) => (
                Some(st.model_context_ms),
                Some(st.lookahead_ms),
                Some((st.max_output_step * 10000.0).round() / 10000.0),
                Some(st.gap_resyncs),
                Some(st.non_finite_clamped),
                Some(st.latency_mode.as_str().to_string()),
            ),
        }
    }

    fn set_media_time_ms(&mut self, media_time_ms: u64) {
        if let Self::Sota(_, st) = self {
            st.set_media_time_ms(media_time_ms);
        }
    }

    fn note_gap_resync(&mut self) {
        match self {
            Self::Baseline(_, st) => st.reset(),
            Self::Sota(_, st) => st.note_gap_resync(),
        }
    }

    fn get_vocal_window(&self, start_ms: Option<u64>, end_ms: Option<u64>) -> Option<(u64, u64, Vec<f32>, f32, f32)> {
        match self {
            Self::Baseline(_, _) => None,
            Self::Sota(_, st) => st.get_vocal_window(start_ms, end_ms),
        }
    }

    fn reset(&mut self) {
        match self {
            Self::Baseline(p, st) => {
                st.reset();
                let _ = p;
            }
            Self::Sota(_, st) => st.reset(),
        }
    }

    fn process_streaming(
        &mut self,
        in_l: &[f32],
        in_r: &[f32],
        params: &MixerParams,
        sample_rate: u32,
    ) -> Result<(Vec<f32>, Vec<f32>, ProcessBlockStats), String> {
        match self {
            Self::Baseline(p, st) => p.process_streaming(st, in_l, in_r, params, sample_rate),
            Self::Sota(p, st) => p.process_streaming(st, in_l, in_r, params, sample_rate),
        }
    }
}

const B64_ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn encode_b64_f32(samples: &[f32]) -> String {
    let bytes_len = samples.len() * 4;
    let mut raw = Vec::with_capacity(bytes_len);
    for &s in samples {
        raw.extend_from_slice(&s.to_le_bytes());
    }
    let mut out = String::with_capacity(((bytes_len + 2) / 3) * 4);
    for chunk in raw.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64_ALPHABET[((triple >> 18) & 0x3F) as usize] as char);
        out.push(B64_ALPHABET[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 { B64_ALPHABET[((triple >> 6) & 0x3F) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64_ALPHABET[(triple & 0x3F) as usize] as char } else { '=' });
    }
    out
}

fn decode_b64_val(c: u8) -> Option<u8> {
    match c {
        b'A'..=b'Z' => Some(c - b'A'),
        b'a'..=b'z' => Some(c - b'a' + 26),
        b'0'..=b'9' => Some(c - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

fn decode_b64_f32(encoded: &str) -> Result<Vec<f32>, String> {
    let bytes: Vec<u8> = encoded.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if bytes.len() % 4 != 0 {
        return Err("Invalid base64 length for Float32 PCM.".into());
    }
    let mut raw = Vec::with_capacity((bytes.len() / 4) * 3);
    for chunk in bytes.chunks_exact(4) {
        let a = decode_b64_val(chunk[0]).ok_or_else(|| "Invalid base64 char.".to_string())? as u32;
        let b = decode_b64_val(chunk[1]).ok_or_else(|| "Invalid base64 char.".to_string())? as u32;
        let c_pad = chunk[2] == b'=';
        let d_pad = chunk[3] == b'=';
        let c = if c_pad { 0 } else { decode_b64_val(chunk[2]).ok_or_else(|| "Invalid base64 char.".to_string())? as u32 };
        let d = if d_pad { 0 } else { decode_b64_val(chunk[3]).ok_or_else(|| "Invalid base64 char.".to_string())? as u32 };
        let triple = (a << 18) | (b << 12) | (c << 6) | d;
        raw.push(((triple >> 16) & 0xFF) as u8);
        if !c_pad {
            raw.push(((triple >> 8) & 0xFF) as u8);
        }
        if !d_pad {
            raw.push((triple & 0xFF) as u8);
        }
    }
    if raw.len() % 4 != 0 {
        return Err("Float32 PCM byte length not divisible by 4.".into());
    }
    Ok(raw
        .chunks_exact(4)
        .map(|w| f32::from_le_bytes([w[0], w[1], w[2], w[3]]))
        .collect())
}

#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum WorkerCmd {
    Ping,
    DetectHardware,
    LoadModel {
        #[serde(rename = "modelPath")]
        model_path: String,
        #[serde(rename = "expectedSha256")]
        expected_sha256: Option<String>,
        backend: Option<String>,
        #[serde(rename = "latencyMode")]
        latency_mode: Option<String>,
    },
    UnloadModel,
    LoadAligner {
        #[serde(rename = "modelPath")]
        model_path: String,
        #[serde(rename = "expectedSha256")]
        expected_sha256: Option<String>,
        backend: Option<String>,
    },
    AlignPcm {
        seq: u64,
        #[serde(rename = "sampleRate")]
        sample_rate: u32,
        #[serde(rename = "pcmB64Mono")]
        pcm_b64_mono: Option<String>,
        #[serde(default)]
        mono: Vec<f32>,
        lines: Vec<LyricLineInput>,
    },
    ResetAligner,
    UnloadAligner,
    AlignPlainLines {
        seq: u64,
        #[serde(rename = "sampleRate")]
        sample_rate: u32,
        #[serde(rename = "pcmB64Mono")]
        pcm_b64_mono: Option<String>,
        #[serde(default)]
        mono: Vec<f32>,
        lines: Vec<String>,
    },
    LoadTranscriber {
        #[serde(rename = "modelDir")]
        model_dir: String,
        backend: Option<String>,
    },
    UnloadTranscriber,
    TranscribePcm {
        seq: u64,
        #[serde(rename = "sampleRate")]
        sample_rate: u32,
        #[serde(rename = "pcmB64Mono")]
        pcm_b64_mono: Option<String>,
        #[serde(default)]
        mono: Vec<f32>,
        language: Option<String>,
    },
    TranscribeWav {
        seq: u64,
        #[serde(rename = "wavPath")]
        wav_path: String,
        language: Option<String>,
    },
    GetVocalWindow {
        #[serde(rename = "startMs")]
        start_ms: Option<u64>,
        #[serde(rename = "endMs")]
        end_ms: Option<u64>,
    },
    SetParams {
        params: MixerParams,
    },
    ProcessPcm {
        seq: u64,
        #[serde(rename = "sampleRate")]
        sample_rate: u32,
        #[serde(rename = "abBypass")]
        ab_bypass: Option<bool>,
        #[serde(rename = "startSampleIdx")]
        start_sample_idx: Option<u64>,
        #[serde(rename = "mediaTimeMs")]
        media_time_ms: Option<u64>,
        #[serde(rename = "returnB64")]
        return_b64: Option<bool>,
        #[serde(rename = "pcmB64L")]
        pcm_b64_l: Option<String>,
        #[serde(rename = "pcmB64R")]
        pcm_b64_r: Option<String>,
        #[serde(default)]
        left: Vec<f32>,
        #[serde(default)]
        right: Vec<f32>,
    },
    ResetBuffers,
    Shutdown,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct WorkerReply {
    ok: bool,
    cmd: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    seq: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    start_sample_idx: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    left: Option<Vec<f32>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    right: Option<Vec<f32>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pcm_b64_l: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pcm_b64_r: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    inference_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rtf: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    algorithmic_latency_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    algorithmic_latency_samples: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    streaming: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stem_meters: Option<Vec<crate::stems::StemMeter>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    output_rms_db: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    output_peak_db: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    spatial_telemetry: Option<crate::spatial::SpatialTelemetry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    backend: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    supported_stems: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    alignment: Option<AlignmentReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    transcription: Option<TranscriptionReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hardware: Option<crate::hardware::HardwareCapabilities>,
    #[serde(skip_serializing_if = "Option::is_none")]
    resynced: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    model_context_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lookahead_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_output_step: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    gap_resyncs: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    non_finite_clamped: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    latency_mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pcm_b64_mono: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    start_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    end_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rms_db: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    peak: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    binary_transport: Option<bool>,
}

fn send_reply<W: Write>(writer: &Arc<Mutex<io::BufWriter<W>>>, reply: &WorkerReply) -> io::Result<()> {
    let json = serde_json::to_string(reply).unwrap_or_else(|e| {
        format!("{{\"ok\":false,\"cmd\":\"error\",\"error\":\"Serialization failed: {e}\"}}")
    });
    let mut stdout = writer.lock().map_err(|_| io::Error::new(io::ErrorKind::Other, "stdout lock poisoned"))?;
    writeln!(stdout, "{json}")?;
    stdout.flush()
}

pub fn run_worker_loop() {
    // Dedicated bounded stdin reader thread prevents pipe stalls/backpressure during GPU hops.
    let (tx, rx) = mpsc::sync_channel::<RawInputItem>(64);
    let _reader_thread = thread::spawn(move || {
        let stdin = io::stdin();
        let mut locked = stdin.lock();
        while let Ok(Some(item)) = read_next_input_item(&mut locked) {
            if tx.send(item).is_err() {
                break;
            }
        }
    });
    run_worker_from_iter(rx.into_iter(), io::stdout());
}

pub fn run_worker_with_io<R: BufRead, W: Write + Send>(mut reader: R, writer_raw: W) {
    let iter = std::iter::from_fn(move || match read_next_input_item(&mut reader) {
        Ok(Some(item)) => Some(item),
        _ => None,
    });
    run_worker_from_iter(iter, writer_raw);
}

fn run_bg_analysis_loop<W: Write + Send>(rx: mpsc::Receiver<WorkerCmd>, writer: Arc<Mutex<io::BufWriter<W>>>) {
    let mut active_aligner: Option<CtcLyricsAligner> = None;
    let mut active_transcriber: Option<WhisperTranscriber> = None;
    for cmd in rx {
        match cmd {
            WorkerCmd::LoadAligner { model_path, expected_sha256, backend } => {
                let p = Path::new(&model_path);
                let insp = inspect_onnx_model(p, expected_sha256.as_deref());
                if !insp.ok {
                    let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "load_aligner".into(), error: Some(insp.findings.join(" ")), ..Default::default() });
                    continue;
                }
                let pref = parse_ort_backend_arg(backend.as_deref());
                active_aligner = None;
                match CtcLyricsAligner::from_model_path(p, pref) {
                    Ok(al) => {
                        let bid = al.backend_id.clone();
                        active_aligner = Some(al);
                        let _ = send_reply(&writer, &WorkerReply { ok: true, cmd: "load_aligner".into(), backend: Some(bid), ..Default::default() });
                    }
                    Err(e) => {
                        let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "load_aligner".into(), error: Some(e), ..Default::default() });
                    }
                }
            }
            WorkerCmd::AlignPcm { seq, sample_rate, pcm_b64_mono, mono, lines } => {
                let pcm = match pcm_b64_mono.as_deref() {
                    Some(b64) if !b64.is_empty() => match decode_b64_f32(b64) {
                        Ok(v) => v,
                        Err(err) => {
                            let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "align_pcm".into(), error: Some(err), seq: Some(seq), ..Default::default() });
                            continue;
                        }
                    },
                    _ => mono,
                };
                match active_aligner.as_mut() {
                    Some(al) => match al.align_lyrics(&pcm, sample_rate, &lines) {
                        Ok(rep) => {
                            let bid = rep.backend.clone();
                            let _ = send_reply(&writer, &WorkerReply { ok: true, cmd: "align_pcm".into(), seq: Some(seq), backend: Some(bid), alignment: Some(rep), ..Default::default() });
                        }
                        Err(e) => {
                            let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "align_pcm".into(), seq: Some(seq), error: Some(e), ..Default::default() });
                        }
                    },
                    None => {
                        let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "align_pcm".into(), seq: Some(seq), error: Some("No CTC aligner loaded.".into()), ..Default::default() });
                    }
                }
            }
            WorkerCmd::ResetAligner => {
                active_aligner = None;
                let _ = send_reply(&writer, &WorkerReply { ok: true, cmd: "reset_aligner".into(), ..Default::default() });
            }
            WorkerCmd::UnloadAligner => {
                active_aligner = None;
                let _ = send_reply(&writer, &WorkerReply { ok: true, cmd: "unload_aligner".into(), ..Default::default() });
            }
            WorkerCmd::AlignPlainLines { seq, sample_rate, pcm_b64_mono, mono, lines } => {
                let pcm = match pcm_b64_mono.as_deref() {
                    Some(b64) if !b64.is_empty() => match decode_b64_f32(b64) {
                        Ok(v) => v,
                        Err(err) => {
                            let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "align_plain_lines".into(), error: Some(err), seq: Some(seq), ..Default::default() });
                            continue;
                        }
                    },
                    _ => mono,
                };
                match active_aligner.as_mut() {
                    Some(al) => match al.align_plain_lines(&pcm, sample_rate, &lines) {
                        Ok(rep) => {
                            let bid = rep.backend.clone();
                            let _ = send_reply(&writer, &WorkerReply { ok: true, cmd: "align_plain_lines".into(), seq: Some(seq), backend: Some(bid), alignment: Some(rep), ..Default::default() });
                        }
                        Err(e) => {
                            let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "align_plain_lines".into(), seq: Some(seq), error: Some(e), ..Default::default() });
                        }
                    },
                    None => {
                        let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "align_plain_lines".into(), seq: Some(seq), error: Some("No CTC aligner loaded.".into()), ..Default::default() });
                    }
                }
            }
            WorkerCmd::LoadTranscriber { model_dir, backend } => {
                let pref = parse_ort_backend_arg(backend.as_deref());
                active_transcriber = None;
                match WhisperTranscriber::from_model_dir(Path::new(&model_dir), pref) {
                    Ok(tr) => {
                        let bid = tr.backend_id.clone();
                        active_transcriber = Some(tr);
                        let _ = send_reply(&writer, &WorkerReply { ok: true, cmd: "load_transcriber".into(), backend: Some(bid), ..Default::default() });
                    }
                    Err(e) => {
                        let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "load_transcriber".into(), error: Some(e), ..Default::default() });
                    }
                }
            }
            WorkerCmd::UnloadTranscriber => {
                active_transcriber = None;
                let _ = send_reply(&writer, &WorkerReply { ok: true, cmd: "unload_transcriber".into(), ..Default::default() });
            }
            WorkerCmd::TranscribePcm { seq, sample_rate, pcm_b64_mono, mono, language } => {
                let pcm = match pcm_b64_mono.as_deref() {
                    Some(b64) if !b64.is_empty() => match decode_b64_f32(b64) {
                        Ok(v) => v,
                        Err(err) => {
                            let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "transcribe_pcm".into(), error: Some(err), seq: Some(seq), ..Default::default() });
                            continue;
                        }
                    },
                    _ => mono,
                };
                match active_transcriber.as_mut() {
                    Some(tr) => match tr.transcribe_pcm(&pcm, sample_rate, language.as_deref()) {
                        Ok(rep) => {
                            let bid = rep.backend.clone();
                            let _ = send_reply(&writer, &WorkerReply { ok: true, cmd: "transcribe_pcm".into(), seq: Some(seq), backend: Some(bid), transcription: Some(rep), ..Default::default() });
                        }
                        Err(e) => {
                            let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "transcribe_pcm".into(), seq: Some(seq), error: Some(e), ..Default::default() });
                        }
                    },
                    None => {
                        let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "transcribe_pcm".into(), seq: Some(seq), error: Some("No Whisper transcriber loaded.".into()), ..Default::default() });
                    }
                }
            }
            WorkerCmd::TranscribeWav { seq, wav_path, language } => {
                let read = crate::stems::read_wav_stereo(Path::new(&wav_path));
                match (active_transcriber.as_mut(), read) {
                    (Some(tr), Ok((sr, l, r))) => {
                        let mono: Vec<f32> = l.iter().zip(r.iter()).map(|(a, b)| 0.5 * (*a + *b)).collect();
                        match tr.transcribe_pcm(&mono, sr, language.as_deref()) {
                            Ok(rep) => {
                                let bid = rep.backend.clone();
                                let _ = send_reply(&writer, &WorkerReply { ok: true, cmd: "transcribe_wav".into(), seq: Some(seq), backend: Some(bid), transcription: Some(rep), ..Default::default() });
                            }
                            Err(e) => {
                                let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "transcribe_wav".into(), seq: Some(seq), error: Some(e), ..Default::default() });
                            }
                        }
                    }
                    (None, _) => {
                        let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "transcribe_wav".into(), seq: Some(seq), error: Some("No Whisper transcriber loaded.".into()), ..Default::default() });
                    }
                    (_, Err(e)) => {
                        let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "transcribe_wav".into(), seq: Some(seq), error: Some(e), ..Default::default() });
                    }
                }
            }
            _ => {}
        }
    }
}

fn run_worker_from_iter<I: Iterator<Item = RawInputItem>, W: Write + Send>(items: I, writer_raw: W) {
    let writer: Arc<Mutex<io::BufWriter<W>>> = Arc::new(Mutex::new(io::BufWriter::new(writer_raw)));
    let (bg_tx, bg_rx) = mpsc::sync_channel::<WorkerCmd>(16);
    let bg_writer = Arc::clone(&writer);
    thread::scope(|s| {
        let bg_handle = s.spawn(move || run_bg_analysis_loop(bg_rx, bg_writer));
        let mut bg_tx_opt = Some(bg_tx);
        let mut active_backend: Option<ActiveStemBackend> = None;
        let mut active_params = MixerParams::default();
        let mut expected_next_sample_idx: Option<u64> = None;

    for raw_item in items {
        let (parsed, force_binary_reply) = match raw_item {
            RawInputItem::BinaryProcessPcm {
                seq,
                ab_bypass,
                start_sample_idx,
                media_time_ms,
                sample_rate,
                left,
                right,
            } => (
                Ok(WorkerCmd::ProcessPcm {
                    seq,
                    sample_rate,
                    ab_bypass: Some(ab_bypass),
                    start_sample_idx,
                    media_time_ms,
                    return_b64: Some(false),
                    pcm_b64_l: None,
                    pcm_b64_r: None,
                    left,
                    right,
                }),
                true,
            ),
            RawInputItem::JsonLine(line) => (serde_json::from_str::<WorkerCmd>(&line), false),
        };
        match parsed {
            Err(e) => {
                let _ = send_reply(
                    &writer,
                    &WorkerReply {
                        ok: false,
                        cmd: "invalid".into(),
                        error: Some(format!("Malformed worker command: {e}")),
                        ..Default::default()
                    },
                );
            }
            Ok(WorkerCmd::Ping) => {
                let delay_samples = active_backend.as_ref().map(|b| b.algorithmic_delay_samples());
                let backend_id = active_backend.as_ref().map(|b| b.backend_id());
                let stems = active_backend.as_ref().map(|b| b.supported_stems());
                let _ = send_reply(
                    &writer,
                    &WorkerReply {
                        ok: true,
                        cmd: "ping".into(),
                        backend: backend_id,
                        supported_stems: stems,
                        algorithmic_latency_ms: delay_samples.map(|d| (d as f64 / 48000.0) * 1000.0),
                        algorithmic_latency_samples: delay_samples,
                        streaming: Some(true),
                        binary_transport: Some(true),
                        ..Default::default()
                    },
                );
            }
            Ok(WorkerCmd::DetectHardware) => {
                let _ = send_reply(
                    &writer,
                    &WorkerReply {
                        ok: true,
                        cmd: "detect_hardware".into(),
                        hardware: Some(detect_hardware()),
                        binary_transport: Some(true),
                        ..Default::default()
                    },
                );
            }
            Ok(WorkerCmd::LoadModel { model_path, expected_sha256, backend, latency_mode }) => {
                let p = Path::new(&model_path);
                let insp = inspect_onnx_model(p, expected_sha256.as_deref());
                if !insp.ok {
                    let _ = send_reply(
                        &writer,
                        &WorkerReply {
                            ok: false,
                            cmd: "load_model".into(),
                            error: Some(insp.findings.join(" ")),
                            ..Default::default()
                        },
                    );
                    continue;
                }
                let pref = parse_ort_backend_arg(backend.as_deref());
                let lat_mode = StreamingLatencyMode::from_opt_str(latency_mode.as_deref());
                // Drop previous model BEFORE allocating the replacement so two GPU graphs never coexist.
                active_backend = None;
                let load_res: Result<ActiveStemBackend, String> = if detect_sota_arch(p).is_some() {
                    SotaStemProcessor::from_model_path(p, pref).map(|sp| {
                        let st = sp.new_streaming_state_with_mode(48000, lat_mode);
                        ActiveStemBackend::Sota(Box::new(sp), st)
                    })
                } else {
                    StemProcessor::from_model_path(p).map(|sp| {
                        let st = sp.new_streaming_state();
                        ActiveStemBackend::Baseline(sp, st)
                    })
                };
                match load_res {
                    Ok(ab) => {
                        let delay_samples = ab.algorithmic_delay_samples();
                        let lat = (delay_samples as f64 / 48000.0) * 1000.0;
                        let backend_id = ab.backend_id();
                        let stems = ab.supported_stems();
                        let (ctx_ms, la_ms, max_st, g_res, nf_c, lm_str) = ab.sota_telemetry();
                        expected_next_sample_idx = None;
                        active_backend = Some(ab);
                        let _ = send_reply(
                            &writer,
                            &WorkerReply {
                                ok: true,
                                cmd: "load_model".into(),
                                backend: Some(backend_id),
                                supported_stems: Some(stems),
                                algorithmic_latency_ms: Some((lat * 100.0).round() / 100.0),
                                algorithmic_latency_samples: Some(delay_samples),
                                streaming: Some(true),
                                model_context_ms: ctx_ms,
                                lookahead_ms: la_ms,
                                max_output_step: max_st,
                                gap_resyncs: g_res,
                                non_finite_clamped: nf_c,
                                latency_mode: lm_str,
                                binary_transport: Some(true),
                                ..Default::default()
                            },
                        );
                    }
                    Err(e) => {
                        active_backend = None;
                        let _ = send_reply(
                            &writer,
                            &WorkerReply {
                                ok: false,
                                cmd: "load_model".into(),
                                error: Some(e),
                                ..Default::default()
                            },
                        );
                    }
                }
            }
            Ok(WorkerCmd::UnloadModel) => {
                active_backend = None;
                let _ = send_reply(
                    &writer,
                    &WorkerReply {
                        ok: true,
                        cmd: "unload_model".into(),
                        ..Default::default()
                    },
                );
            }
            Ok(bg_cmd @ (WorkerCmd::LoadAligner { .. }
                | WorkerCmd::AlignPcm { .. }
                | WorkerCmd::ResetAligner
                | WorkerCmd::UnloadAligner
                | WorkerCmd::AlignPlainLines { .. }
                | WorkerCmd::LoadTranscriber { .. }
                | WorkerCmd::UnloadTranscriber
                | WorkerCmd::TranscribePcm { .. }
                | WorkerCmd::TranscribeWav { .. })) => {
                if let Some(ref tx) = bg_tx_opt {
                    let _ = tx.send(bg_cmd);
                }
            }
            Ok(WorkerCmd::GetVocalWindow { start_ms, end_ms }) => {
                if let Some(ab) = active_backend.as_ref() {
                    if let Some((s_ms, e_ms, mono, rms_db, peak)) = ab.get_vocal_window(start_ms, end_ms) {
                        let _ = send_reply(
                            &writer,
                            &WorkerReply {
                                ok: true,
                                cmd: "get_vocal_window".into(),
                                pcm_b64_mono: Some(encode_b64_f32(&mono)),
                                start_ms: Some(s_ms),
                                end_ms: Some(e_ms),
                                duration_ms: Some(e_ms.saturating_sub(s_ms)),
                                rms_db: Some((rms_db * 100.0).round() / 100.0),
                                peak: Some((peak * 10000.0).round() / 10000.0),
                                ..Default::default()
                            },
                        );
                        continue;
                    }
                }
                let _ = send_reply(
                    &writer,
                    &WorkerReply {
                        ok: false,
                        cmd: "get_vocal_window".into(),
                        error: Some("No buffered pre-fader vocal window available.".into()),
                        ..Default::default()
                    },
                );
            }
            Ok(WorkerCmd::SetParams { params }) => {
                active_params = params;
                let _ = send_reply(
                    &writer,
                    &WorkerReply {
                        ok: true,
                        cmd: "set_params".into(),
                        ..Default::default()
                    },
                );
            }
            Ok(WorkerCmd::ResetBuffers) => {
                if let Some(ab) = active_backend.as_mut() {
                    ab.reset();
                }
                expected_next_sample_idx = None;
                let _ = send_reply(
                    &writer,
                    &WorkerReply {
                        ok: true,
                        cmd: "reset_buffers".into(),
                        ..Default::default()
                    },
                );
            }
            Ok(WorkerCmd::ProcessPcm {
                seq,
                sample_rate,
                ab_bypass,
                start_sample_idx,
                media_time_ms,
                return_b64,
                pcm_b64_l,
                pcm_b64_r,
                left,
                right,
            }) => {
                let mut local_params = active_params.clone();
                if let Some(ab) = ab_bypass {
                    local_params.ab_bypass = ab;
                }
                let in_l = match pcm_b64_l.as_deref() {
                    Some(b64) if !b64.is_empty() => match decode_b64_f32(b64) {
                        Ok(v) => v,
                        Err(err) => {
                            let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "process_pcm".into(), error: Some(err), seq: Some(seq), start_sample_idx, ..Default::default() });
                            continue;
                        }
                    },
                    _ => left,
                };
                let in_r = match pcm_b64_r.as_deref() {
                    Some(b64) if !b64.is_empty() => match decode_b64_f32(b64) {
                        Ok(v) => v,
                        Err(err) => {
                            let _ = send_reply(&writer, &WorkerReply { ok: false, cmd: "process_pcm".into(), error: Some(err), seq: Some(seq), start_sample_idx, ..Default::default() });
                            continue;
                        }
                    },
                    _ => right,
                };
                let want_b64 = !force_binary_reply && return_b64.unwrap_or(false);
                let mut resynced = false;

                match active_backend.as_mut() {
                    Some(ab) => {
                        if let Some(mt) = media_time_ms {
                            ab.set_media_time_ms(mt);
                        }
                        if let Some(s_idx) = start_sample_idx {
                            if let Some(exp_idx) = expected_next_sample_idx {
                                if s_idx != exp_idx {
                                    ab.note_gap_resync();
                                    resynced = true;
                                }
                            }
                            expected_next_sample_idx = Some(s_idx.saturating_add(in_l.len() as u64));
                        }
                        match ab.process_streaming(&in_l, &in_r, &local_params, sample_rate) {
                            Ok((out_l, out_r, stats)) => {
                                let delay_samples = ab.algorithmic_delay_samples();
                                let algo_lat = (delay_samples as f64 / sample_rate.max(8000) as f64) * 1000.0;
                                let (ctx_ms, la_ms, max_st, g_res, nf_c, lm_str) = ab.sota_telemetry();
                                if force_binary_reply {
                                    let reply = WorkerReply {
                                        ok: true,
                                        cmd: "process_pcm".into(),
                                        backend: Some(ab.backend_id()),
                                        seq: Some(seq),
                                        start_sample_idx,
                                        inference_ms: Some((stats.inference_ms * 1000.0).round() / 1000.0),
                                        rtf: Some((stats.rtf * 10000.0).round() / 10000.0),
                                        algorithmic_latency_ms: Some((algo_lat * 100.0).round() / 100.0),
                                        algorithmic_latency_samples: Some(delay_samples),
                                        streaming: Some(true),
                                        stem_meters: Some(stats.stem_meters),
                                        output_rms_db: Some(stats.output_rms_db),
                                        output_peak_db: Some(stats.output_peak_db),
                                        spatial_telemetry: stats.spatial_telemetry,
                                        resynced: if resynced { Some(true) } else { None },
                                        model_context_ms: ctx_ms,
                                        lookahead_ms: la_ms,
                                        max_output_step: max_st,
                                        gap_resyncs: g_res,
                                        non_finite_clamped: nf_c,
                                        latency_mode: lm_str,
                                        binary_transport: Some(true),
                                        ..Default::default()
                                    };
                                    let _ = send_binary_reply(&writer, &reply, &out_l, &out_r);
                                } else {
                                    let (rep_l, rep_r, b64_l, b64_r) = if want_b64 {
                                        (None, None, Some(encode_b64_f32(&out_l)), Some(encode_b64_f32(&out_r)))
                                    } else {
                                        (Some(out_l), Some(out_r), None, None)
                                    };
                                    let _ = send_reply(
                                        &writer,
                                        &WorkerReply {
                                            ok: true,
                                            cmd: "process_pcm".into(),
                                            backend: Some(ab.backend_id()),
                                            seq: Some(seq),
                                            start_sample_idx,
                                            left: rep_l,
                                            right: rep_r,
                                            pcm_b64_l: b64_l,
                                            pcm_b64_r: b64_r,
                                            inference_ms: Some((stats.inference_ms * 1000.0).round() / 1000.0),
                                            rtf: Some((stats.rtf * 10000.0).round() / 10000.0),
                                            algorithmic_latency_ms: Some((algo_lat * 100.0).round() / 100.0),
                                            algorithmic_latency_samples: Some(delay_samples),
                                            streaming: Some(true),
                                            stem_meters: Some(stats.stem_meters),
                                            output_rms_db: Some(stats.output_rms_db),
                                            output_peak_db: Some(stats.output_peak_db),
                                            spatial_telemetry: stats.spatial_telemetry,
                                            resynced: if resynced { Some(true) } else { None },
                                            model_context_ms: ctx_ms,
                                            lookahead_ms: la_ms,
                                            max_output_step: max_st,
                                            gap_resyncs: g_res,
                                            non_finite_clamped: nf_c,
                                            latency_mode: lm_str,
                                            ..Default::default()
                                        },
                                    );
                                }
                            }
                            Err(e) => {
                                let err_reply = WorkerReply {
                                    ok: false,
                                    cmd: "process_pcm".into(),
                                    error: Some(e),
                                    seq: Some(seq),
                                    start_sample_idx,
                                    left: if want_b64 || force_binary_reply { None } else { Some(in_l) },
                                    right: if want_b64 || force_binary_reply { None } else { Some(in_r) },
                                    ..Default::default()
                                };
                                if force_binary_reply {
                                    let _ = send_binary_reply(&writer, &err_reply, &[], &[]);
                                } else {
                                    let _ = send_reply(&writer, &err_reply);
                                }
                            }
                        }
                    }
                    None => {
                        let err_reply = WorkerReply {
                            ok: false,
                            cmd: "process_pcm".into(),
                            error: Some("No neural model loaded; safe bypass active.".into()),
                            seq: Some(seq),
                            start_sample_idx,
                            left: if want_b64 || force_binary_reply { None } else { Some(in_l) },
                            right: if want_b64 || force_binary_reply { None } else { Some(in_r) },
                            ..Default::default()
                        };
                        if force_binary_reply {
                            let _ = send_binary_reply(&writer, &err_reply, &[], &[]);
                        } else {
                            let _ = send_reply(&writer, &err_reply);
                        }
                    }
                }
            }
            Ok(WorkerCmd::Shutdown) => {
                drop(bg_tx_opt.take());
                let _ = bg_handle.join();
                let _ = send_reply(
                    &writer,
                    &WorkerReply {
                        ok: true,
                        cmd: "shutdown".into(),
                        ..Default::default()
                    },
                );
                return;
            }
        }
    }
    drop(bg_tx_opt.take());
    let _ = bg_handle.join();
    });
}

#[cfg(test)]
mod worker_tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn worker_ndjson_round_trip() {
        let mpath = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("models")
            .join("resonance")
            .join("retune-stems-tcn-live-v1.onnx");
        if !mpath.exists() {
            return;
        }
        let pcm_samples: Vec<f32> = (0..1024).map(|i| 0.25 * (i as f32 * 0.05).sin()).collect();
        let reqs = vec![
            serde_json::json!({ "cmd": "detect_hardware" }).to_string(),
            serde_json::json!({ "cmd": "load_model", "modelPath": mpath.to_string_lossy() }).to_string(),
            serde_json::json!({ "cmd": "set_params", "params": { "outputGain": 1.0, "softLimiter": true } }).to_string(),
            serde_json::json!({ "cmd": "process_pcm", "seq": 1, "sampleRate": 48000, "abBypass": false, "left": pcm_samples, "right": pcm_samples }).to_string(),
            serde_json::json!({ "cmd": "reset_buffers" }).to_string(),
            serde_json::json!({ "cmd": "shutdown" }).to_string(),
        ];
        let input = reqs.join("\n") + "\n";
        let mut out_buf: Vec<u8> = Vec::new();
        run_worker_with_io(io::Cursor::new(input.as_bytes()), &mut out_buf);
        let out_str = String::from_utf8(out_buf).unwrap();
        let replies: Vec<serde_json::Value> = out_str
            .lines()
            .filter(|l| !l.trim().is_empty())
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(replies.len(), 6);
        assert_eq!(replies[0]["cmd"], "detect_hardware");
        assert_eq!(replies[0]["ok"], true);
        assert_eq!(replies[1]["cmd"], "load_model");
        assert_eq!(replies[1]["ok"], true);
        assert_eq!(replies[2]["cmd"], "set_params");
        assert_eq!(replies[2]["ok"], true);
        assert_eq!(replies[3]["cmd"], "process_pcm");
        assert_eq!(replies[3]["ok"], true);
        assert_eq!(replies[3]["left"].as_array().unwrap().len(), 1024);
        assert_eq!(replies[4]["cmd"], "reset_buffers");
        assert_eq!(replies[4]["ok"], true);
        assert_eq!(replies[5]["cmd"], "shutdown");
        assert_eq!(replies[5]["ok"], true);
    }

    #[test]
    fn streaming_stft_cola_has_no_chunk_boundary_static_and_stays_sample_aligned() {
        let mpath = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("models")
            .join("resonance")
            .join("retune-stems-tcn-live-v1.onnx");
        if !mpath.exists() {
            return;
        }
        let proc = StemProcessor::from_model_path(&mpath).unwrap();
        let mut st = proc.new_streaming_state();
        let delay = proc.algorithmic_delay_samples();
        let params = MixerParams::default();

        // 1.5 seconds of smooth multi-tone stereo sine across 2048-sample chunks
        let total = 48000 + 24576;
        let in_l: Vec<f32> = (0..total)
            .map(|i| {
                let t = i as f32 / 48000.0;
                0.28 * (std::f32::consts::TAU * 220.0 * t).sin() + 0.14 * (std::f32::consts::TAU * 660.0 * t).sin()
            })
            .collect();
        let in_r = in_l.clone();

        let mut streamed_out = Vec::with_capacity(total);
        for chunk in 0..(total / 2048) {
            let s0 = chunk * 2048;
            let (ol, _or, _stats) = proc
                .process_streaming(&mut st, &in_l[s0..s0 + 2048], &in_r[s0..s0 + 2048], &params, 48000)
                .unwrap();
            assert_eq!(ol.len(), 2048);
            streamed_out.extend_from_slice(&ol);
        }

        // Verify unity reconstruction against input shifted by exact `delay` after initial 2-block fade-in
        let mut sig_sq = 0.0f64;
        let mut err_sq = 0.0f64;
        let mut max_step_err = 0.0f32;
        for i in (delay + 1024)..streamed_out.len() {
            let target = in_l[i - delay];
            let got = streamed_out[i];
            assert!(got.is_finite());
            let d = (target - got).abs();
            if d > max_step_err {
                max_step_err = d;
            }
            sig_sq += (target as f64) * (target as f64);
            err_sq += (d as f64) * (d as f64);
        }
        let snr_db = 10.0 * ((sig_sq + 1e-12) / (err_sq + 1e-12)).log10();
        assert!(snr_db > 85.0, "Streaming unity SNR too low ({snr_db} dB), max_step_err={max_step_err}");

        // Verify base64 f32 LE lossless round-trip
        let b64 = encode_b64_f32(&in_l[..512]);
        let decoded = decode_b64_f32(&b64).unwrap();
        assert_eq!(decoded.len(), 512);
        for (a, b) in in_l[..512].iter().zip(decoded.iter()) {
            assert!((a - b).abs() < 1e-7);
        }
    }

    #[test]
    fn worker_binary_rtnp_round_trip() {
        let mpath = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("models")
            .join("resonance")
            .join("retune-stems-tcn-live-v1.onnx");
        if !mpath.exists() {
            return;
        }
        let n = 512usize;
        let pcm: Vec<f32> = (0..n).map(|i| 0.25 * (i as f32 * 0.08).sin()).collect();
        let mut inp: Vec<u8> = Vec::new();
        inp.extend_from_slice(format!("{{\"cmd\":\"load_model\",\"modelPath\":\"{}\"}}\n", mpath.to_string_lossy().replace('\\', "\\\\")).as_bytes());
        // Append binary RTNP process_pcm packet
        inp.extend_from_slice(&RTNP_MAGIC);
        inp.push(RTNP_VERSION);
        inp.push(0); // flags
        inp.extend_from_slice(&0u16.to_le_bytes());
        inp.extend_from_slice(&7u64.to_le_bytes()); // seq
        inp.extend_from_slice(&0u64.to_le_bytes()); // start_sample_idx
        inp.extend_from_slice(&1234u64.to_le_bytes()); // media_time_ms
        inp.extend_from_slice(&48000u32.to_le_bytes());
        inp.extend_from_slice(&(n as u32).to_le_bytes());
        for &s in &pcm { inp.extend_from_slice(&s.to_le_bytes()); }
        for &s in &pcm { inp.extend_from_slice(&s.to_le_bytes()); }
        inp.extend_from_slice(b"{\"cmd\":\"shutdown\"}\n");

        let mut out_buf: Vec<u8> = Vec::new();
        run_worker_with_io(io::Cursor::new(&inp), &mut out_buf);

        // Parse 1st JSON line (load_model)
        let nl = out_buf.iter().position(|&b| b == b'\n').unwrap();
        let load_json: serde_json::Value = serde_json::from_slice(&out_buf[..nl]).unwrap();
        assert_eq!(load_json["ok"], true);
        assert_eq!(load_json["binaryTransport"], true);

        // Parse 2nd binary RTNP frame
        let rest = &out_buf[nl + 1..];
        assert_eq!(&rest[..4], &RTNP_MAGIC);
        let meta_len = u32::from_le_bytes(rest[4..8].try_into().unwrap()) as usize;
        let pcm_len = u32::from_le_bytes(rest[8..12].try_into().unwrap()) as usize;
        let meta: serde_json::Value = serde_json::from_slice(&rest[12..12 + meta_len]).unwrap();
        assert_eq!(meta["ok"], true);
        assert_eq!(meta["seq"], 7);
        assert_eq!(meta["binaryTransport"], true);
        assert_eq!(pcm_len, n * 8);

        // Parse 3rd JSON line (shutdown)
        let tail = &rest[12 + meta_len + pcm_len..];
        let shut: serde_json::Value = serde_json::from_slice(tail.trim_ascii()).unwrap();
        assert_eq!(shut["cmd"], "shutdown");
    }

    #[test]
    fn worker_unified_async_aligner_round_trip() {
        let inp = concat!(
            "{\"cmd\":\"ping\"}\n",
            "{\"cmd\":\"unload_aligner\"}\n",
            "{\"cmd\":\"unload_transcriber\"}\n",
            "{\"cmd\":\"shutdown\"}\n"
        );
        let mut out_buf: Vec<u8> = Vec::new();
        run_worker_with_io(io::Cursor::new(inp.as_bytes()), &mut out_buf);
        let txt = String::from_utf8(out_buf).unwrap();
        let cmds: Vec<String> = txt
            .lines()
            .filter(|l| !l.trim().is_empty())
            .map(|l| serde_json::from_str::<serde_json::Value>(l).unwrap()["cmd"].as_str().unwrap().to_string())
            .collect();
        assert!(cmds.contains(&"ping".to_string()));
        assert!(cmds.contains(&"unload_aligner".to_string()));
        assert!(cmds.contains(&"unload_transcriber".to_string()));
        assert_eq!(cmds.last().map(String::as_str), Some("shutdown"));
    }
}
