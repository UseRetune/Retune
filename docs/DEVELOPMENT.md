# Development Guide

## Prerequisites

- **Node.js >= 22** & `npm`
- **Rust toolchain (`cargo`)** — optional for JS-only tests, required to build `native/retune-core` and `native/retune-neural`
- Windows x64 recommended for desktop packaging (`electron-packager`)

## Common Commands

```powershell
# Install dependencies
npm ci

# Build native Rust workers (release)
npm run build:native

# Run all automated tests (Node + Rust core + Rust neural)
npm run test:all

# Launch Retune locally (or Safe Mode)
npm start
npm run start:safe

# Package Windows x64 release candidate (excludes private docs, config.json, GPU DLLs)
npm run package:first-light

# Build and audit clean public source snapshot
npm run snapshot:public
```

## Architecture Quick Map

- `main.js` — Electron host, single-instance lock, safe external URL handling, protocol registration, graceful shutdown.
- `preload.js` — Scoped guest bridges (`window.retuneApp` universal, `window.ytmCyberDesktop` strictly YTM).
- `src/desktop/` — Shell window, tab/session manager (`window-manager.js`), IPC router (`ipc-router.js`), Mini Player, Chromium extension host.
- `src/core/` — Pure Node domain logic: `lyrics-intelligence.js`, `transcript-manager.js`, `resonance-model-manager.js`, `resonance-runtime.js`, `cuda-runtime-paths.js`, `discord-presence-router.js`, `profile-manager.js`.
- `src/runtime/` — Injected client runtimes: `retune-presentation-engine.js`, `retune-living-lyrics.js`, `retune-lyrics-source-selector.js`, `retune-universal-media.js`, `retune-youtube-experience.js`, `retune-audio-engine.js`.
- `native/retune-core/` — Zero-dependency Rust integrity & package auditor.
- `native/retune-neural/` — Isolated Rust neural worker (`tract-onnx` CPU + dynamic `ort` CUDA/DirectML/CPU).

## CI Honesty Note

GitHub-hosted `windows-latest` CI builds and tests Node.js, `retune-core`, `retune-neural`, and package-hygiene checks. Hardware GPU (NVIDIA CUDA / DirectML) integration tests are **not** run in GitHub-hosted CI and must be run locally on compatible hardware.
