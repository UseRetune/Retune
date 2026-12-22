# Troubleshooting

- **Windows SmartScreen warning:** `v0.0.1` Public Alpha binaries are unsigned. Verify `SHA256SUMS.txt` first, then select **More info → Run anyway**.
- **UI looks broken after customization or provider update:** Press `Ctrl+Shift+S` (Safe Mode) or run `Retune.exe --safe-mode`, or click **Restore Official Interface**.
- **Lyrics highlight slightly early or late:** Use the compact **Earlier / Later** offset control (`« −100`, `−25`, `+25`, `+100 »`, click the readout to type exact ms from `−5000` to `+5000`, or `↺` to reset). Saved per recording and lyric revision without affecting audio latency, word seek positions, or community contributions.
- **Word Sync shows "Setup Word Sync" on a song:** That song has no community word-synced lyrics yet. Click **Source ▾** to pick a **WORD SYNC** LRCLIB candidate, import `.elrc` / `.ttml` / `.lyricsfile.yaml`, create manual word sync in **Lyrics Studio**, or optionally install `wav2vec2-base-960h.onnx` in **Resonance → Models & Diag**.
- **Neural Audio says "DRM Blocked" or bypasses automatically:** The active track/provider uses encrypted media (EME). Retune respects media protection and passes audio straight through unmodified.
- **No sound / crackling during neural processing:** Switch to **Original Mix** (instant bypass), try **Live** mode, check **BP Drops / Resync** in Models & Diag, or switch backend to CPU/DirectML if GPU VRAM is contended.
- **Discord Rich Presence not updating:** Verify Discord Desktop (Stable, PTB, or Canary) is running and that `nonMediaPrivacyLock` is not blocking a non-media app. Retune clears its activity cleanly on normal exit.
- **Resetting app config cleanly (preserving other apps):** Close Retune and inspect `%APPDATA%\retune\` before deleting specific JSON files. Never delete `Partitions/` unless you want to sign out of all providers.

## Known `v0.0.1` Public Alpha Limitations (Deferred to `v0.0.2`)

- **Blank Inspector in certain Windows VM environments:** The Inspector may render blank under some virtualized Windows setups. This remains an open issue deferred to `v0.0.2`.
- **Neural stem processing may fail to initialize despite CUDA readiness:** Retune may detect CUDA readiness without successfully starting neural audio separation on certain configurations. Deferred to `v0.0.2`; ordinary playback and Zero-AI community Word Sync are unaffected.
- **Non-responsive extension toolbar button (uBlock development build):** An observed issue with the uBlock development build leaves its toolbar button unresponsive. Deferred to `v0.0.2`.
