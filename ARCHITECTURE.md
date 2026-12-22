# Retune Architecture Overview

Retune separates **Desktop Window Management**, **Declarative State**, **Provider Adapters**, and **Sandboxed Runtime Engines** behind narrow IPC and preload boundaries.

```text
+-------------------------------------------------------------------+
| Main Process (main.js, src/desktop/window-manager.js, ipc-router) |
|  - WorkspaceStore, ProfileManager, AppRegistry, SessionManager    |
|  - Extension Host (MV2/MV3 + Retune scripts), Discord Router,     |
|    Last.fm, Dreamcod Connect, Mini Player, Local Asset Protocol   |
+---------------------------------+---------------------------------+
                                  | Scoped IPC
          +-----------------------+-----------------------+
          v                                               v
+-------------------------+             +---------------------------+
| Trusted Shell UI        |             | Isolated Guest Views      |
| (src/desktop/shell/)    |             | (WebContentsView +        |
| - Inverted Chrome tabs  |             |  Scoped Preload Bridge)   |
| - Launcher & Library    |             | - retune-media-session    |
| - Retune Studio         |             | - retune-audio-engine     |
| - Audio & Inspector     |             | - retune-presentation     |
+-------------------------+             | - retune-scene-engine     |
                                        +---------------------------+
```

## Core Directories

- `src/core/`: Pure Node modules with zero Electron DOM coupling — `workspace-store.js`, `layout-schema.js`, `environment-schema.js`, `experience-schema.js`, `theme-engine.js`, `audio-presets.js`, `content-geometry.js`, `profile-manager.js`, `app-registry.js`, `fidelity-models.js`, `resonance-mixer-schema.js`, `resonance-model-manager.js`, `resonance-runtime.js`, `syllable-aligner-manager.js`, `vocal-identity-manager.js`, `audio-map-manager.js`, `audio-rules-engine.js`, `resonance-exchange.js`, and `resonance-contribution-studio.js`.
- `src/adapters/`: Service adapters (`youtube-music.js`, `youtube.js`, `spotify-web.js`, `apple-music.js`, `soundcloud.js`, `x-social.js`, `instagram-social.js`, `generic-web.js`).
- `src/runtime/`: Sandboxed CSS & JS injected cleanly into supported guest views:
  - `retune-media-session.js` & `retune-media-clock.js` — Single Authoritative Media Session, semantic link extraction, `videoState` capability machine, `metadataRevision`, volume provenance, canonical queue & repeat dispatch, and latency-compensated `RetuneMediaClock 2.0` (`audibleTimeMs`).
  - `retune-presentation-engine.js`, `retune-living-lyrics.js` & `retune-living-lyrics.css` — Navigation Sovereignty Coordinator (including relative SPA artist/channel routing), Retune Canvas rail/frame/deck/stage, interactive metadata links, 6 clock-locked Living Lyrics styles with confidence-aware line fallback, and 6-mode visualizer.
  - `retune-scene-engine.js` — Opt-in Pure OLED procedural Canvas 2D environments (`Syllable Aurora`, `Resonance Psychedelic`, `Euphoria Prismatic`, `Spectral Bloom`, `Aurora Glass`, `Liquid Spectrum`, `Sakura`, `Deep Space`, `Rainfall`) and stem-reactive canvas telemetry layers.
  - `retune-audio-engine.js` & `retune-fidelity-worklet.js` — Single-`AudioContext` Web Audio DSP, Spatial 2.0, local Fidelity kernel, and bounded sample-indexed Resonance neural block transport.
- `src/desktop/`: Electron windowing, security preloads (`shell-preload.js`, `preload.js`), Chromium extension manager, and shell UI including `resonance-studio.js` and expandable `lyrics-timeline-studio.js` (`retune.audiomap.v2`).
- `native/retune-core/` & `native/retune-neural/`: Pure-Rust CLIs (`retune-core` package integrity auditor; `retune-neural` isolated worker combining `ort` CUDA 13 / DirectML / CPU + `tract-onnx` CPU for persistent streaming STFT/ISTFT stem separation, external SOTA routing `sota_stems.rs`, WeSpeaker/TDNN vocal embedding `vocal.rs`, and `wav2vec2` CTC Viterbi word alignment `aligner.rs`).
- `models/resonance/`: Bundled MIT-licensed ONNX models trained on deterministic synthetic audio fixtures.
- `tests/`: Automated `node --test` suites verifying every invariant offline.

## Provider-Independent vs Adapter Boundary (Ordinary YouTube Readiness)

Retune separates universal platform capabilities from service-specific selectors and behavior:

- **Provider-Independent Core (`src/core/*`, `src/runtime/retune-euphoria-design.css`, `src/runtime/retune-scene-engine.js`, `src/desktop/*`):**
  - Material & Surface tokens (`--rt-mat-*`, `--rt-surface-*`), Typography scale, Kinetic Controls (`bindMagneticControl`, `bindReactiveSurface`), Command Palette (`Ctrl+K`), Experience Profiles (`src/core/experience-schema.js`), Smart Mini Player (`mini-player-manager.js`), Single DSP Audio Engine & Fidelity (`retune-audio-engine.js`), and Desktop Chrome / Workspaces.
- **Provider-Specific Adapter Layer (`src/adapters/*`, `src/runtime/retune-layouts.css`, adapter DOM extractors):**
  - `src/adapters/youtube-music.js` and `ytmusic-*` CSS selectors scope YouTube Music grid shelves, thumbnail overlays, chip clouds, and queue/watch transport.
  - Ordinary YouTube (`www.youtube.com` via `src/adapters/youtube.js`) and future video/media providers plug into the same Experience Studio, Deck/Device routing, and Scene Engine by supplying an adapter descriptor (`layoutPresets`, selector capabilities, playback transport bridge) without duplicating Chromium extensions, audio DSP, or Experience orchestration.
