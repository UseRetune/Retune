# Retune `v0.0.1` — Public Alpha ("FIRST LIGHT")

**Don't replace it. Retune it.**

Welcome to the first public open-source alpha release of **Retune** (Windows x64, **MIT License**). Retune is a local-first, zero-telemetry desktop platform that enhances official web media services without replacing accounts, streaming infrastructure, ads, or DRM.

## Highlights

- **First-Class Lyrics Source Selector (`Source ▾`):** Available directly from Cinematic Stage, Fullscreen Lyrics, Side Lyrics Panel, Mini Player, and YouTube Video Studio. Search, preview, compare diffs, switch immediately without interrupting playback, paste/import files, restore original/previous versions, edit in Lyrics Studio, generate opt-in AI sync, or contribute.
- **Community-Supplied Word Sync (Zero Mandatory AI):** Native support for **LRCLIB Lyricsfile v1.0 YAML** (`hasWordSync: true`), **Enhanced LRC**, **W3C TTML**, **`retune.lyrics-timing.v1`**, and **`retune.audiomap.v2`**. Valid word-synced lyrics render immediately with **zero neural models, zero CUDA, and zero worker processes spawned**.
- **Non-Destructive Word Sync Offset (`Earlier` / `Later`):** Compact timing adjustment control (`« −100`, `−25`, numeric readout `−5,000..+5,000 ms`, `+25`, `+100 »`, reset `↺`) directly in Cinematic Stage, Fullscreen Lyrics, Side Lyrics Panel, Mini Player, and YouTube Video Studio. Persisted per recording and lyric revision without modifying source timestamps, caches, audio latency, canonical word click-to-seek, or community contributions (optional undoable **Apply Offset Permanently** in Lyrics Studio).
- **Allowlist Packaging Isolation & Dependency Hardening:** Explicit deny-by-default source manifest (`scripts/release-manifest.mjs`) and canonical `npm run build` allowlist packager (`scripts/package-first-light.mjs`) keep unrelated root directories, `website/`, and dev dependencies out of `app.asar` and public snapshots. Updated `ws` to `^7.5.16` (resolves `GHSA-37g9-w4hg-h9qr`, `0` production npm audit vulnerabilities; 4 dev-only transitive `plist` advisories under `@electron/packager` macOS tooling do not ship in Windows runtime).
- **Dynamic RTL / LTR Native Title-Bar Geometry:** Uses `navigator.windowControlsOverlay` (`getTitlebarAreaRect()` and `geometrychange`) with locale-aware fallback so Hebrew/Arabic Windows installations placing native caption controls on the left never overlap Retune navigation buttons, while preserving RTL metadata/lyrics direction inside provider views.
- **Standalone Windows Installer & Portable ZIP:** Official per-user offline NSIS installer (`Retune-Setup-v0.0.1-x64.exe`, zero UAC required, Start Menu + optional Desktop shortcut, Installed Apps entry, AppData-preserving upgrades and uninstall) shipped alongside the portable `Retune-v0.0.1-windows-x64.zip` built from the exact same audited allowlist payload.
- **Inspector Resilience & Layout Updates:** Added bounded diagnostic IPC timeouts, hardware-detection caching, recoverable local error cards, and a single-row 7-tab `.inspector-tabs` layout. *(Note: blank Inspector rendering in certain Windows VM environments remains an open known limitation deferred to `v0.0.2`.)*
- **Experimental Mini Player Compatibility Preference:** Added a default-disabled (`Neither Provider`) preference (`YouTube Music`, `Regular YouTube`, `Both`, or `Neither`) under Chrome Inspector → Mini Player Companion that preserves customizable Mini Player presentation while respecting provider-enforced child-safety (Made-for-Kids), DRM, ad, age, and entitlement restrictions.
- **Production Security & Trusted Types Hardening:** Removed global `http`/`https` `bypassCSP: true` and `music.youtube.com` CSP-header deletion (LRCLIB fetches route via main-process IPC); added private closure-scoped Trusted Types helper (`retune-ui` named policy, zero raw `.innerHTML =` outside helper); isolated Last.fm `apiSecret`/`sessionKey` inside OS `safeStorage` (`RetuneSecretStore`); added top-frame, origin, and session-partition checks across guest IPC handlers; and locked `RETUNE_TEST_PROBE`/`RETUNE_TEST_DRIVER` out of packaged production builds.
- **Clean MIT Spatial Scene Model:** Retrained `models/resonance/retune-spatial-scene-v1.onnx` exclusively on 1,600 deterministic synthetic 4-stem stereo acoustic scenes (zero external or MUSDB18 training dependency).
- **Official Showcase Website (`website/`):** Standalone static site for `https://retune.p8.lc` packaged separately as `Retune-Website-v0.0.1.zip`.
- **Manual Word-Timing Creation & LRCLIB `lyricsfile` Publishing:** Split lines into word tokens directly inside Lyrics Studio without AI models, tap-to-sync (`Space`), drag word bounds, export to any open format, and publish compliant `lyricsfile` YAML or standard LRC to LRCLIB with Proof-of-Work and explicit rights attestation.
- **Fixed Cinematic Stage Overlay Layering:** Portaled `#rt-stage-customize-popover` into a dedicated `#retune-overlay-root` with semantic overlay layer tokens so the Customize popover renders completely above sticky Word Sync toolbars across all layouts and window sizes.
- **YouTube Music & Regular YouTube:** Flagship YouTube Music Canvas with Cinematic Stage & Living Lyrics, plus YouTube Video Studio (`Signature Video`, `Cinema`, `Focus`, `Studio`, `Gallery`, `Original`), provider captions with ad filtering, and Discord Rich Presence clean exit shutdown.
- **Optional Neural Audio (`RESONANCE` & `SYLLABLE`):** 5 lightweight bundled MIT starter models, verified SHA-256 HTTPS download for `UVR-MDX-NET-Voc_FT.onnx`, manual import for external checkpoints, and user-linked CUDA/DirectML runtime support.

## Important Alpha Disclosures

- **Unsigned Windows Binaries:** `Retune-Setup-v0.0.1-x64.exe` and `Retune.exe` are **not** Authenticode code-signed yet; Windows SmartScreen may show a warning until you verify `SHA256SUMS.txt` and choose *More info → Run anyway*.
- **No Proprietary Runtimes or External Weights Bundled:** CUDA, cuDNN, DirectML, and large external model checkpoints are excluded and never redistributed by Retune.
- **Android Host:** Prototype code under `android/` is in development and not part of the `v0.0.1` release binaries.
- **Hardware Testing:** GPU benchmarks ran on Windows 11 with RTX 5090. Broader AMD/Intel DirectML and low-spec laptop testing is ongoing.

### Known Public Alpha Limitations (Deferred to `v0.0.2`)

- **Blank Inspector in certain Windows VM environments:** Under some virtualized Windows configurations, the Inspector panel may still render blank. Investigation and a definitive VM fix are deferred to `v0.0.2`.
- **Neural stem processing may fail to initialize despite CUDA readiness:** Some configurations may report CUDA/runtime readiness without successfully starting neural stem separation. Deferring deeper runtime initialization diagnostics to `v0.0.2`.
- **Non-responsive extension toolbar button (uBlock development build):** Observed with an unpacked/development build of uBlock where clicking the toolbar button does not open or respond as expected. Deferred to `v0.0.2`.

See [INSTALL.md](INSTALL.md), [NEURAL_SETUP.md](NEURAL_SETUP.md), [LYRIC_FORMATS.md](LYRIC_FORMATS.md), [PROVIDERS.md](PROVIDERS.md), and [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
