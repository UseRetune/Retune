 <p align="center">
  <img src="assets/brand/retune-banner.svg" alt="Retune — Don't replace it. Retune it." width="100%" />
</p>

# Retune

**Don't replace it. Retune it.** · **The Web, Retuned.**

Retune is a free, open-source (**MIT**), local-first desktop platform that transforms the way you experience your favorite media services.

Customize YouTube Music, YouTube, and other supported web providers with immersive layouts, synchronized lyrics, advanced audio processing, extensions, and personalized listening experiences — without replacing their underlying authentication, accounts, streaming infrastructure, advertisements, or DRM.

**Your media. Your rules. Your experience.**

> **Status:** v0.0.1 Public Alpha · Windows x64  
> Unsigned installer and portable builds — see [Installation & SmartScreen Notice](docs/INSTALL.md).

---

## Experience Retune

### Same music. A whole different experience.

Switch between the original provider layout and Retune's customized interface instantly, without reloading the page.

|                                  Original Provider Layout                                  |                                     Retune Cinematic Stage                                      |
| :----------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------------------------: |
| ![Original YouTube Music layout through Retune Safe](docs/screenshots/retune-original.png) | ![Retune Cinematic Stage with Community Word Sync](docs/screenshots/retune-cinematic-stage.png) |

Retune gives you control over how your favorite media services look, feel, and behave.

Prefer the original interface? Use **Safe** to temporarily restore the provider's original layout while retaining compatible functional enhancements.

### Resonance — Your sound, your rules.

Explore optional local neural audio processing, independent stem controls, spatial audio, and personalized listening experiences.

![Retune Resonance Neural Mixer](docs/screenshots/retune-resonance.png)

_Actual Retune interface captures. Neural audio features are experimental and may require additional models and compatible hardware._

---

## Highlights

### Living Lyrics & Word Sync

- **Zero-AI Community Word Sync:** Enjoy word-by-word synchronized lyrics using existing community timing maps without running local AI models.
- **Open Lyric Formats:** Supports Lyricsfile YAML, Enhanced LRC, W3C TTML, `retune.lyrics-timing.v1`, and `retune.audiomap.v2`.
- **Lyrics Source Selector:** Search LRCLIB, compare available versions, import lyrics, and switch sources without interrupting playback.
- **Word Sync Offset:** Fine-tune lyric timing using Earlier / Later controls, 25 ms and 100 ms adjustments, direct numeric input, and instant reset.
- **Persistent Timing Corrections:** Personal offsets are saved per recording and lyric revision without modifying original timestamps or canonical click-to-seek positions.
- **Lyrics Studio:** Create word-level timing manually, tap to synchronize, adjust word boundaries, and export supported open formats.
- **Community Contributions:** Publish supported lyrics formats through LRCLIB with explicit rights confirmation and contribution safeguards.

### Your Interface, Your Way

- **Cinematic Stage:** Immersive album artwork, Living Lyrics, playback controls, and customizable presentation.
- **Structural Layouts:** Choose from multiple interface layouts rather than being limited to simple color themes.
- **Experience Studio:** Personalize layouts, components, colors, environments, and visual behavior.
- **Instant Layout Restoration:** Temporarily return to the original provider layout using Safe, without reloading.
- **Dynamic RTL Title Bar:** Adapts to native Windows window-control placement while preserving multilingual provider content.
- **Detachable Mini Player:** Keep your media accessible in a dedicated compact window.

### Advanced Audio

- **Resonance:** Optional local neural stem separation with independent level, pan, width, mute, and solo controls where supported by the selected model.
- **Neural Spatial:** Adaptive spatial audio processing and customizable listening environments.
- **SYLLABLE:** Optional local AI-assisted lyric alignment.
- **Audio Studio:** Equalization, audio presets, spatial processing, and additional sound customization.
- **Flexible Model Support:** Five lightweight bundled MIT starter models, optional NVIDIA CUDA / DirectML runtimes, verified model downloads, and manual ONNX model imports.
- **On-Demand Processing:** Neural workers are initialized only when requested.

Ordinary playback and community-supplied Word Sync do not require neural models or dedicated GPU acceleration.

### Multi-Provider Experience

- **YouTube Music:** Customized browsing, Cinematic Stage, Living Lyrics, and advanced audio controls.
- **YouTube:** Video Studio with Signature Video, Cinema, Focus, Studio, Gallery, and Original layouts.
- **Extensible Providers:** Independent applications, sessions, tabs, and workspaces.
- **Chromium Extensions:** MV2/MV3 extension compatibility with per-application permissions and documented isolation boundaries.
- **Integrations:** Discord Rich Presence (Stable, PTB, and Canary), Last.fm, and optional Dreamcod Connect.

### Privacy & Freedom

- No automatic telemetry.
- No mandatory Retune account.
- No centralized Retune backend.
- Local-first profiles, settings, layouts, and optional neural processing.
- Isolated provider sessions.
- Optional, user-controlled external integrations.
- No mandatory subscription.
- Open-source under the MIT License.

Retune enhances existing media services rather than replacing their streaming infrastructure.

---

## Download & Installation

### Windows x64

| Distribution                    | Description                                                                                         |
| ------------------------------- | --------------------------------------------------------------------------------------------------- |
| `Retune-Setup-v0.0.1-x64.exe`   | Recommended standalone installer. Per-user installation without mandatory administrator privileges. |
| `Retune-v0.0.1-windows-x64.zip` | Portable distribution. Extract and run without installing.                                          |
| `SHA256SUMS.txt`                | SHA-256 checksums for verifying release integrity.                                                  |

Release downloads are distributed through [GitHub Releases](https://github.com/UseRetune/Retune/releases).

### Quick Start

1. Download the installer or portable ZIP from GitHub Releases.
2. Verify the SHA-256 checksum.
3. Install Retune or extract the portable distribution.
4. Launch Retune and open your preferred media service.
5. Make it yours.

No separate installation of Node.js, Rust, Python, CUDA, or AI models is required for ordinary use.

See the [Installation Guide](docs/INSTALL.md) for detailed instructions, SmartScreen guidance, AppData preservation, and recovery options.

---

## Public Alpha — Known Limitations

Retune is under active development. The initial Public Alpha is intended for early adopters, enthusiasts, and contributors.

- Windows x64 is the initial supported desktop platform.
- Windows binaries are currently unsigned and may trigger Microsoft SmartScreen warnings.
- The Inspector may render blank in certain virtualized Windows environments.
- Neural audio processing is experimental. Some configurations may report runtime availability without successfully starting audio separation.
- Advanced neural models and GPU acceleration may require additional setup.
- Provider compatibility can change as third-party websites evolve.
- Chromium extension compatibility is not identical to the full Chrome browser.
- Some features are provider-specific or unavailable in certain playback contexts.

For troubleshooting, see [Troubleshooting](docs/TROUBLESHOOTING.md).

Report reproducible issues through [GitHub Issues](https://github.com/UseRetune/Retune/issues). Please report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

---

## Build from Source

```powershell
npm ci

# Build native Rust components
npm run build:native

# Run JavaScript and Rust test suites
npm run test:all

# Launch Retune locally
npm start

# Build the audited Windows distribution
npm run build
```

Native compilation requires a compatible Rust toolchain. See the [Development Guide](docs/DEVELOPMENT.md) for complete requirements and build instructions.

---

## Documentation

### Getting Started

- [Installation & SmartScreen Guide](docs/INSTALL.md)
- [Optional Neural Setup](docs/NEURAL_SETUP.md)
- [Customization & Experience Studio](docs/CUSTOMIZATION.md)
- [Provider Compatibility Matrix](docs/PROVIDERS.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Release Notes — v0.0.1 Public Alpha](docs/RELEASE_NOTES_v0.0.1.md)

### Development & Contributions

- [Development Guide](docs/DEVELOPMENT.md)
- [Contributing](CONTRIBUTING.md)
- [Open Lyric Interchange Formats](docs/LYRIC_FORMATS.md)
- [Contributing & Publishing Lyrics](docs/CONTRIBUTING_LYRICS.md)
- [Website Deployment](docs/WEBSITE_DEPLOY.md)
- [Architecture](ARCHITECTURE.md)
- [Changelog](CHANGELOG.md)

### Project Principles

- [Freedom Constitution](FREEDOM.md)
- [Security Policy](SECURITY.md)
- [Privacy Policy](PRIVACY.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)

---

## Community

Retune is built around user freedom, creativity, and customization.

Contributions, themes, layouts, extensions, integrations, bug reports, and independent forks are welcome.

You are free to study, modify, distribute, and build upon Retune under the terms of its license.

If you create something interesting with Retune, we would love to see it.

---

## License

Retune is licensed under the **[MIT License](LICENSE)**.

Third-party dependencies, fonts, bundled models, and other external components retain their respective licenses as documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Third-party media, artwork, lyrics, trademarks, and provider content remain subject to their respective rights and terms.

Retune is an independent project and is not affiliated with or endorsed by YouTube, Google, or other supported media providers.

---

<p align="center">
  <strong>Retune belongs to everyone.</strong>
  <br />
  Don't replace it. Retune it.
  <br />
  <sub>The Web, Retuned.</sub>
</p>
