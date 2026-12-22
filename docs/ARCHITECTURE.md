# Retune Architecture

Retune separates **Shell Coordination**, **Core Local State**, **Service Adapters**, **Single Authoritative Audio/Modification Runtimes**, **Chromium Extension Compatibility**, and **Host Integrations**:

- `src/core/` — Platform-agnostic local persistence and rules:
  - `capabilities.js`: Versioned general/media/social capability schema (`retune.capability.v1`).
  - `config-migration.js`: Non-destructive legacy `ytm-cyber-storage.json` / `ytm-plugins.json` migration.
  - `app-registry.js`: Built-in catalog, Bring-Your-Own-Web CRUD, per-app presentation overrides, isolated multi-instance creation, and passive metadata discovery.
  - `session-manager.js`: Logical sessions mapped to Chromium partitions (`default` or `persist:retune-*`).
  - `workspace-store.js`: Named workspaces, tabs, pin/mute, Split View, universal startup configuration, 4 zero-reload presentation modes (`workspace`, `standalone`, `immersive`, `auto-hide`), customizable chrome visibility toggles, and audio-safe idle suspension.
  - `profile-manager.js`: `.retune` (`retune.profile.v1`) portable profiles with credential scrubbing.
  - `theme-engine.js`: Independent CSS variable & custom CSS compiler.
  - `package-distribution.js`: Git/local/static index package preview, audit, consent, and rollback.
  - `sdk-runtime.js`: App/origin-scoped Retune SDK plugins and user scripts.
  - `chromium-extension-manager.js`: MV2 & MV3 directory/`.zip`/`.crx` extractor with Zip Slip/symlink hardening, per-app isolation, isolated `storage`, and compatibility audit.
  - `audio-presets.js` & `presence-manager.js`: Canonical Retune Audio schemas and multi-tab presence routing.
  - `native-bridge.js`: Invokes Rust `native/retune-core` binary with Node `crypto` fallback.
- `src/adapters/` — Service-specific semantic region selectors, layout presets, and capability declarations.
- `src/runtime/` — Shared modification and audio runtimes:
  - `retune-audio-engine.js`: Single authoritative `AudioContext` + `WeakMap<MediaElement, SourceNode>` DSP graph (`speed`, `preservesPitch`, 5-band EQ, Bass/Treble, Convolution Reverb, Echo, Low-Pass, 8D Orbit, Limiter, shared `AnalyserNode`, EME `mediaKeys` DRM guard, and bidirectional Shell <-> YTM FX sync).
  - `retune-runtime.js` & `retune-layouts.css`: Structural layout presets, Retune Studio visual editor, and scoped SDK execution.
  - `chromium-ext-shim.js`: Isolated `(chrome, browser)` content-script facade for authorized third-party Chromium extensions.
- `src/desktop/` — Electron 45.7.0 (`WebContentsView`) Shell (`shell/` OLED Neon UI + `components.js` accessible controls + `app-icons.js`), `window-manager.js`, `chromium-ext-host.js`, `chromium-ext-preload.js`, `shell-preload.js`, `ipc-router.js`.
- `native/retune-core/` — Zero-dependency Rust security auditor & SHA-256 CLI.
