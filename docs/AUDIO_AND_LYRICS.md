# Retune Audio & Lyrics Engine

## Retune Audio (`src/core/audio-presets.js`, `content.js`, `retune-runtime.js`)
- **Speed & Pitch:** 0.25x–5.0x standard range (optional unlocked range up to 16.0x where supported by the media element) with independent pitch preservation toggle.
- **Presets:** Clean Reference, Nightcore, Daycore, Slowed + Reverb, Bass Boost, 8D Spatial Hall, Lo-Fi Tape, Vocal Clarity.
- **DSP Chain:** 5-band EQ (`60Hz`, `250Hz`, `1kHz`, `4kHz`, `12kHz`), low-pass filter, convolution reverb, feedback echo, stereo balance, clipping-protection `DynamicsCompressor` limiter, and instant Bypass.
- **DRM Honesty:** On Widevine/FairPlay DRM providers (Spotify Web, Apple Music Web), Web Audio cannot sample encrypted streams; Retune surfaces this limitation clearly without attempting DRM circumvention.

## Lyrics Engine
- Preserves YTM's LRCLIB line-synced & word-synced (`<mm:ss.xx>`) lyrics engine, manual LRCLIB search/track binding, local disk caching (`ytm-cyber-storage.json`), and LRCLIB Proof-of-Work contribution modal.
- Lyrics remain inactive for non-media and unsupported applications.
