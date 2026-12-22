# Provider Compatibility Matrix (`v0.0.1` Public Alpha)

Retune enhances official web applications directly inside isolated Chromium sessions without replacing their authentication, streaming, ads, or DRM.

| Provider | Status | Layouts / Canvas | DSP / Neural Audio | Lyrics / Captions | Notes |
| --- | --- | --- | --- | --- | --- |
| **YouTube Music** | **Supported** | Signature + 5 alternate layouts + Cinematic Stage + Mini Player | Full Web Audio DSP + optional RESONANCE stems & Spatial | Full LRCLIB + `lyricsfile` + Source Selector + Living Lyrics + Lyrics Studio | Flagship daily-use experience. |
| **YouTube (Regular)** | **Supported** | Signature Video, Cinema, Focus, Studio, Gallery, Original | Clean, Dialogue, Podcast, Cinema, Late Night DSP + tab-scoped neural | Provider captions + ad filtering + Source Selector + LRCLIB + opt-in Whisper | Intrinsic 16:9 player box preserved. Live neural buffering discloses A/V latency warnings. |
| **SoundCloud** | **Basic / Partial** | Universal chrome + session isolation | Depends on CORS/EME | Basic metadata | Verified basic playback; custom Canvas layouts not yet built. |
| **Twitch** | **Basic / Partial** | Universal chrome + adapter | Basic audio | Live metadata (no bogus end times) | `WATCHING` Discord presence supported. |
| **Spotify Web** | **Experimental / Adapter** | Universal chrome + session isolation | **Blocked on DRM/EME** (safe official fallback) | Metadata only | Widevine protected streams are never bypassed. |
| **Apple Music Web** | **Experimental / Adapter** | Universal chrome + session isolation | **Blocked on DRM/EME** (safe official fallback) | Metadata only | Protected streams remain untouched. |
| **Custom Websites** | **Supported** | Universal chrome, session isolation, themes, scripts | Standard web audio | Manual | Add any HTTPS URL (or loopback HTTP for dev). |
| **Android Host** | **In Development** | Prototype (`android/`) | Not included in `v0.0.1` | Basic | Windows x64 is the only `v0.0.1` release binary. |

## Known Limitations

- **DRM & Ads:** Protected streams (EME/Widevine) always bypass neural audio and video canvas mirroring. Provider advertisements preserve official playback lifecycle and are filtered out of lyric/caption displays.
- **Audiovisual Sync:** On regular YouTube, buffered neural separation introduces latency relative to video; Retune displays an explicit A/V advisory badge rather than claiming zero drift.
- **Individual Singer Extraction:** Speaker recognition (`CAM++`) works for alternating singers and timeline attribution; simultaneous unison duet separation remains experimental and defaults safely to Preserve.
- **Hardware Coverage:** GPU benchmarks were performed on Windows 11 with RTX 5090 (Blackwell). AMD/Intel GPUs via DirectML and lower-spec laptops remain less extensively tested.
