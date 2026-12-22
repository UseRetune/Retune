use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use tract_onnx::prelude::*;

pub const DEFAULT_MAX_MODEL_BYTES: u64 = 1024 * 1024 * 1024; // 1 GiB cap for imported SOTA / local models

pub fn allowed_onnx_ops() -> HashSet<&'static str> {
    [
        "Conv",
        "ConvTranspose",
        "Gemm",
        "MatMul",
        "Add",
        "Sub",
        "Mul",
        "Div",
        "Relu",
        "LeakyRelu",
        "Sigmoid",
        "Tanh",
        "Softmax",
        "Clip",
        "Sqrt",
        "Pow",
        "Erf",
        "Gelu",
        "FastGelu",
        "Sin",
        "Cos",
        "Atan",
        "Exp",
        "Log",
        "Abs",
        "Neg",
        "Mod",
        "Floor",
        "Ceil",
        "Round",
        "Reciprocal",
        "Sign",
        "Min",
        "Max",
        "Softplus",
        "HardSwish",
        "HardSigmoid",
        "Silu",
        "BatchNormalization",
        "LayerNormalization",
        "InstanceNormalization",
        "GlobalAveragePool",
        "AveragePool",
        "MaxPool",
        "ReduceMean",
        "ReduceSum",
        "ReduceMax",
        "ReduceMin",
        "ReduceProd",
        "ReduceL2",
        "Reshape",
        "Transpose",
        "Concat",
        "Slice",
        "Split",
        "Squeeze",
        "Unsqueeze",
        "Flatten",
        "Expand",
        "Range",
        "Where",
        "Equal",
        "Less",
        "Greater",
        "LessOrEqual",
        "GreaterOrEqual",
        "And",
        "Or",
        "Not",
        "ConstantOfShape",
        "ScatterElements",
        "ScatterND",
        "GatherElements",
        "GatherND",
        "Einsum",
        "STFT",
        "DFT",
        "Identity",
        "Dropout",
        "GRU",
        "LSTM",
        "OneHot",
        "TopK",
        "ArgMax",
        "Tile",
        "Trilu",
        "CumSum",
        "Gather",
        "Shape",
        "Constant",
        "Cast",
        "Pad",
        "Resize",
    ]
    .into_iter()
    .collect()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TensorDesc {
    pub name: String,
    pub elem_type: String,
    pub dims: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInspection {
    pub ok: bool,
    pub path: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub ir_version: i64,
    pub opsets: Vec<String>,
    pub operators: Vec<String>,
    pub disallowed_operators: Vec<String>,
    pub custom_domains: Vec<String>,
    pub inputs: Vec<TensorDesc>,
    pub outputs: Vec<TensorDesc>,
    pub tract_runnable: bool,
    pub findings: Vec<String>,
}

pub fn sha256_file(path: &Path, max_bytes: u64) -> Result<(u64, String), String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("Cannot read model metadata: {e}"))?;
    if !meta.is_file() {
        return Err("Model path is not a regular file.".into());
    }
    let size = meta.len();
    if size == 0 {
        return Err("Model file is empty.".into());
    }
    if size > max_bytes {
        return Err(format!(
            "Model size ({size} bytes) exceeds security limit ({max_bytes} bytes)."
        ));
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext != "onnx" {
        return Err(format!(
            "Unsupported/unsafe model extension '.{ext}'. Only validated data-only .onnx files are permitted."
        ));
    }

    let mut f = File::open(path).map_err(|e| format!("Cannot open model file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("Read error: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let hex: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok((size, hex))
}

fn format_dims(ti: &tract_onnx::pb::TypeProto) -> (String, Vec<String>) {
    if let Some(tract_onnx::pb::type_proto::Value::TensorType(tt)) = &ti.value {
        let elem = match tt.elem_type {
            1 => "float32",
            2 => "uint8",
            3 => "int8",
            6 => "int32",
            7 => "int64",
            10 => "float16",
            11 => "float64",
            _ => "unknown",
        };
        let dims = tt
            .shape
            .as_ref()
            .map(|s| {
                s.dim
                    .iter()
                    .map(|d| match &d.value {
                        Some(tract_onnx::pb::tensor_shape_proto::dimension::Value::DimValue(v)) => {
                            v.to_string()
                        }
                        Some(tract_onnx::pb::tensor_shape_proto::dimension::Value::DimParam(p)) => {
                            p.clone()
                        }
                        None => "?".into(),
                    })
                    .collect()
            })
            .unwrap_or_default();
        return (elem.to_string(), dims);
    }
    ("non-tensor".into(), vec![])
}

pub fn inspect_onnx_model(path: &Path, expected_sha256: Option<&str>) -> ModelInspection {
    let path_str = path.to_string_lossy().to_string();
    let (size_bytes, sha256) = match sha256_file(path, DEFAULT_MAX_MODEL_BYTES) {
        Ok(res) => res,
        Err(err) => {
            return ModelInspection {
                ok: false,
                path: path_str,
                size_bytes: 0,
                sha256: String::new(),
                ir_version: 0,
                opsets: vec![],
                operators: vec![],
                disallowed_operators: vec![],
                custom_domains: vec![],
                inputs: vec![],
                outputs: vec![],
                tract_runnable: false,
                findings: vec![err],
            };
        }
    };

    let mut findings = Vec::new();
    if let Some(exp) = expected_sha256 {
        if !exp.is_empty() && !exp.eq_ignore_ascii_case(&sha256) {
            findings.push(format!(
                "SHA-256 mismatch: expected {exp}, computed {sha256}"
            ));
        }
    }

    let proto = match tract_onnx::onnx().proto_model_for_path(path) {
        Ok(m) => m,
        Err(e) => {
            findings.push(format!("Invalid ONNX protobuf schema: {e}"));
            return ModelInspection {
                ok: false,
                path: path_str,
                size_bytes,
                sha256,
                ir_version: 0,
                opsets: vec![],
                operators: vec![],
                disallowed_operators: vec![],
                custom_domains: vec![],
                inputs: vec![],
                outputs: vec![],
                tract_runnable: false,
                findings,
            };
        }
    };

    let allowed = allowed_onnx_ops();
    let mut ops_set = HashSet::new();
    let mut disallowed_set = HashSet::new();
    let mut custom_domains = HashSet::new();

    for op in &proto.opset_import {
        if !op.domain.is_empty() && op.domain != "ai.onnx" && op.domain != "ai.onnx.ml" {
            custom_domains.insert(op.domain.clone());
        }
    }
    if !custom_domains.is_empty() {
        findings.push(format!(
            "Disallowed custom operator domains: {}",
            custom_domains.iter().cloned().collect::<Vec<_>>().join(", ")
        ));
    }

    let mut inputs = Vec::new();
    let mut outputs = Vec::new();
    if let Some(g) = &proto.graph {
        for node in &g.node {
            if !node.domain.is_empty() && node.domain != "ai.onnx" && node.domain != "ai.onnx.ml" {
                custom_domains.insert(node.domain.clone());
            }
            ops_set.insert(node.op_type.clone());
            if !allowed.contains(node.op_type.as_str()) {
                disallowed_set.insert(node.op_type.clone());
            }
        }
        for vi in &g.input {
            let (elem_type, dims) = vi
                .r#type
                .as_ref()
                .map(format_dims)
                .unwrap_or_else(|| ("unknown".into(), vec![]));
            inputs.push(TensorDesc {
                name: vi.name.clone(),
                elem_type,
                dims,
            });
        }
        for vo in &g.output {
            let (elem_type, dims) = vo
                .r#type
                .as_ref()
                .map(format_dims)
                .unwrap_or_else(|| ("unknown".into(), vec![]));
            outputs.push(TensorDesc {
                name: vo.name.clone(),
                elem_type,
                dims,
            });
        }
    } else {
        findings.push("ONNX model contains no graph.".into());
    }

    if !disallowed_set.is_empty() {
        let mut bad: Vec<_> = disallowed_set.iter().cloned().collect();
        bad.sort();
        findings.push(format!(
            "Unreviewed/disallowed ONNX operator(s): {}",
            bad.join(", ")
        ));
    }

    let is_ort_large_or_sota = size_bytes > 16 * 1024 * 1024
        || crate::sota_stems::detect_sota_arch(path).is_some()
        || path
            .file_name()
            .and_then(|s| s.to_str())
            .map(|n| {
                let low = n.to_ascii_lowercase();
                low.contains("wav2vec") || low.contains("wespeaker") || low.contains("voxceleb")
            })
            .unwrap_or(false);

    let tract_runnable = if findings.is_empty() && !is_ort_large_or_sota {
        tract_onnx::onnx().model_for_path(path).is_ok()
    } else {
        false
    };
    let ort_supported = findings.is_empty() && crate::ort_engine::find_backend_dll(crate::ort_engine::OrtBackendKind::Cpu).is_some();
    if findings.is_empty() && !tract_runnable && !(is_ort_large_or_sota && ort_supported) {
        findings.push("Model failed execution graph verification.".into());
    }

    let mut operators: Vec<_> = ops_set.into_iter().collect();
    operators.sort();
    let mut disallowed_operators: Vec<_> = disallowed_set.into_iter().collect();
    disallowed_operators.sort();
    let mut custom_dom_vec: Vec<_> = custom_domains.into_iter().collect();
    custom_dom_vec.sort();
    let opsets: Vec<String> = proto
        .opset_import
        .iter()
        .map(|o| {
            let d = if o.domain.is_empty() { "ai.onnx" } else { o.domain.as_str() };
            format!("{d}:v{}", o.version)
        })
        .collect();

    ModelInspection {
        ok: findings.is_empty() && (tract_runnable || (is_ort_large_or_sota && ort_supported)),
        path: path_str,
        size_bytes,
        sha256,
        ir_version: proto.ir_version,
        opsets,
        operators,
        disallowed_operators,
        custom_domains: custom_dom_vec,
        inputs,
        outputs,
        tract_runnable,
        findings,
    }
}
