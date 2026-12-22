# Optional Neural Setup (RESONANCE & SYLLABLE)

Neural processing is **strictly optional**. Retune and community-supplied word-synced lyrics work with zero AI models or GPU runtimes installed.

## Backends Overview

| Backend | Hardware | Bundled? | Notes |
| --- | --- | --- | --- |
| **CPU (`tract-onnx`)** | Any x64 CPU | Yes (5 lightweight MIT starter models) | Starts on demand only; zero background workers when off. |
| **NVIDIA CUDA** | RTX / GTX NVIDIA GPU | **No** (user-supplied DLLs) | Best real-time stem & RoFormer quality. Never redistributed by Retune. |
| **Windows DirectML** | AMD / Intel / NVIDIA DX12 GPU | **No** (user-supplied DLLs) | Supports MDX-NET 2-stem models; RoFormer/SCNet/HTDemucs block DirectML due to numerical divergence. |

## Linking Optional Local GPU Runtimes

Open **Inspector → Resonance → Models & Diag → Guided Neural Setup**:

- **NVIDIA CUDA:** Select **Link Local CUDA Runtime...** and point to a directory containing `onnxruntime.dll` and `onnxruntime_providers_cuda.dll` (plus matching cuDNN 9 DLLs for cuDNN-accelerated graphs).
- **DirectML:** Select **Link DirectML Runtime...** and point to a directory containing `onnxruntime.dll` and `DirectML.dll`.

## Curated Models & Resource Expectations

| Model | Role | Size | Expected VRAM | License (Code / Weights) | Acquisition |
| --- | --- | --- | --- | --- | --- |
| `retune-stems-tcn-live-v1.onnx` | Live 4-stem starter | 0.63 MB | 0 MB (CPU) | MIT / MIT | Bundled |
| `retune-stems-tfnet-studio-v1.onnx` | Studio 4-stem starter | 1.68 MB | 0 MB (CPU) | MIT / MIT | Bundled |
| `retune-spatial-scene-v1.onnx` | Spatial scene analyzer | 0.01 MB | 0 MB (CPU) | MIT / MIT | Bundled |
| `UVR-MDX-NET-Voc_FT.onnx` | 2-stem vocal/inst (CUDA/DirectML/CPU) | 63.7 MB | ~450 MB | MIT / MIT | Verified HTTPS download (SHA-256 checked) |
| `UVR-MDX-NET-Inst_HQ_5.onnx` | 2-stem fast inst-first | 56.3 MB | ~420 MB | MIT / MIT | Manual `.onnx` import |
| `bs_roformer_resurrection_vocals_hoststft_fp32.onnx` | Live CUDA vocal isolation | ~196 MB | ~1.2 GB | MIT / MIT | Manual `.onnx` import |
| `melband_roformer_hoststft_fp32.onnx` | Balanced/High vocal isolation | ~876 MB | ~2.8 GB | MIT / MIT | Manual `.onnx` import |
| `bs_roformer_1297_hoststft_fp32.onnx` | Flagship High/Studio vocal purity | ~610 MB | ~2.4 GB | MIT / MIT | Manual `.onnx` import |
| `scnet_large_4stem_hoststft_fp32.onnx` | Studio 4-stem (GPU primary) | ~170 MB | ~1.4 GB | MIT / MIT | Manual `.onnx` import |
| `htdemucs_hoststft_fp32.onnx` | Classic 4-stem hybrid | ~161 MB | ~1.5 GB | MIT / MIT | Manual `.onnx` import |
| `wav2vec2-base-960h.onnx` | English CTC word aligner | ~360 MB | ~750 MB | MIT / Apache-2.0 | Manual `.onnx` import |
| `whisper-base-onnx` | Local multilingual ASR | ~379 MB | ~900 MB | MIT / MIT | Manual `.onnx` folder import |

Retune rejects unsafe pickle/Python weight extensions (`.pt`, `.pth`, `.pkl`, `.py`, `.pyc`, `.exe`, `.dll`) during model import and verifies SHA-256 integrity on every download.
