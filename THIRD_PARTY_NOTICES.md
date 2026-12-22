# Third-Party Notices

Retune (`v0.0.1` Public Alpha) is licensed under the [MIT License](LICENSE). It incorporates and interacts with the open-source software, fonts, and models listed below. All third-party components retain their original licenses and copyrights.

## 1. Runtime & Electron / Chromium / Node.js

- **Electron** (`^45.7.0`) — MIT License. Packaged Windows builds ship Electron's own `LICENSE` and `LICENSES.chromium.html` files covering bundled Chromium, Node.js, V8, and transitive system libraries.
- **@electron/packager** (`^20.3.1`, devDependency) — MIT License.
- **NSIS (Nullsoft Scriptable Install System)** (`3.13`, Windows installer build tool) — zlib/libpng, bzip2, and CPLv1 licenses (installer stub generated locally via `scripts/build-installer.mjs` and `scripts/installer/retune-installer.nsi`).

## 2. Production NPM Dependencies (`package-lock.json`)

| Package | Version | License |
| --- | --- | --- |
| `ws` | `7.5.16` | MIT |

Zero native Node.js addons are required at install time. Discord Rich Presence uses Retune's built-in named-pipe IPC router (`src/core/discord-presence-router.js`) over Node's standard `net` module.

## 3. Bundled Offline Typography (`assets/fonts/`)

All bundled variable fonts are loaded locally with zero remote font CDN requests. See [assets/fonts/LICENSES.md](assets/fonts/LICENSES.md) for full upstream font license texts:

- **Plus Jakarta Sans** `v5.3.1` — SIL Open Font License 1.1
- **Inter** `v5.3.2` — SIL Open Font License 1.1
- **Geist Mono** `v5.3.1` — SIL Open Font License 1.1

## 4. Bundled First-Party MIT Models (`models/`)

All bundled ONNX models and DSP filter definitions are authored for Retune and trained exclusively on deterministic synthetic non-copyrighted fixtures:

- `models/resonance/retune-stems-tcn-live-v1.onnx` (0.63 MB) — MIT License
- `models/resonance/retune-stems-tfnet-studio-v1.onnx` (1.68 MB) — MIT License
- `models/resonance/retune-vocal-embed-v1.onnx` (0.21 MB) — MIT License
- `models/resonance/retune-target-vocal-tse-v1.onnx` (0.48 MB) — MIT License
- `models/resonance/retune-spatial-scene-v1.onnx` (0.01 MB, retrained on 1,600 synthetic 4-stem stereo acoustic scenes) — MIT License
- `models/retune-bwe-lite-v1.json`, `models/retune-spectral-bwe-v2.json` — MIT License
- `@dreamcod/resonance-sdk` (`plugins/dreamcod-connect/vendor/resonance-sdk/`) — MIT License (`1.0.0`)

## 5. Native Rust Workers (`native/`)

- **`native/retune-core/`** — Zero external crate dependencies (Rust `std` only; MIT / Apache-2.0 dual-licensed toolchain runtime).
- **`native/retune-neural/`** — Direct dependencies:
  - `tract-onnx` `0.23` (MIT OR Apache-2.0)
  - `ort` `=2.0.0-rc.15` (MIT OR Apache-2.0, `load-dynamic` — no proprietary DLLs linked statically)
  - `ndarray` `0.17` (MIT OR Apache-2.0)
  - `rustfft` `6` (MIT OR Apache-2.0)
  - `serde` `1`, `serde_json` `1` (MIT OR Apache-2.0)
  - `sha2` `0.10` (MIT OR Apache-2.0)
  - `libloading` `0.8` (ISC)
- Full resolved dependency graph (`cargo metadata`, 139 crates): all crates use permissive licenses compatible with MIT distribution (`MIT`, `Apache-2.0`, `BSD-2-Clause`, `ISC`, `Zlib`, `Unlicense`, `BlueOak-1.0.0`, `Unicode-3.0`, and `MIT OR Apache-2.0 OR LGPL-2.1-or-later` chosen under MIT/Apache-2.0).

## 6. Components Intentionally NOT Redistributed

Retune does **not** bundle or redistribute the following third-party components in public releases or source snapshots:

- **NVIDIA CUDA / cuDNN runtime DLLs** — Proprietary NVIDIA redistributables. Optional user-installed runtime only.
- **Microsoft DirectML / ONNX Runtime GPU DLLs** — Excluded from public packages. Optional user-installed runtime only.
- **External neural model checkpoints** (BS-RoFormer, Mel-Band RoFormer, SCNet-Large, HTDemucs, UVR-MDX-NET, WeSpeaker CAM++, Wav2Vec 2.0, OpenAI Whisper) — Never bundled in Retune source or release archives; users install or import checkpoints directly under each upstream project's license.
- **Evaluation audio recordings & third-party copyrighted lyrics** — Never bundled or stored in source control.

## 7. Optional User-Initiated External Services

- **LRCLIB** (`https://lrclib.net/api`) — Free, open community lyrics database (plain, LRC, and Lyricsfile v1.0 YAML).
- **Discord Local IPC / Last.fm / optional Dreamcod Connect** — User-configured integrations only; disabled or silent without explicit user action.

## 8. Showcase Website Assets (`website/`, distributed separately)

The standalone static showcase site (`Retune-Website-v0.0.1.zip`, excluded from `app.asar`) bundles only first-party Retune brand SVGs/icons, SIL OFL 1.1 local fonts (`assets/fonts/`), and genuine screenshots of Retune's own Library and Inspector UI captured without copyrighted third-party album art, lyrics, video frames, or private account data.
