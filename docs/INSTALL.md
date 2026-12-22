# Installing Retune (`v0.0.1` Public Alpha — Windows x64)

Retune runs completely **without** AI models, CUDA, Python, Rust, Node.js, or developer tools.

## Standalone Windows Installer (Recommended)

1. Download `Retune-Setup-v0.0.1-x64.exe` and `SHA256SUMS.txt` from the GitHub Release.
2. Verify the installer checksum in PowerShell:

   ```powershell
   Get-FileHash .\Retune-Setup-v0.0.1-x64.exe -Algorithm SHA256
   Get-Content .\SHA256SUMS.txt
   ```

3. Run `Retune-Setup-v0.0.1-x64.exe`.
   - Installs offline for the current Windows user (`%LOCALAPPDATA%\Programs\Retune` by default) — **no administrator privileges required**.
   - Adds a Start Menu shortcut, optional Desktop shortcut, Windows Installed Apps entry, and standard uninstaller.
   - Never installs optional GPU runtimes or external AI models automatically.
   - Preserves existing profiles, sessions, lyrics caches, and installed models in `%APPDATA%\retune\` across upgrades, reinstalls, and uninstalls (uninstalling prompts explicitly with default = **No** before removing AppData).

## Portable ZIP Installation (Alternative)

1. Download `Retune-v0.0.1-windows-x64.zip` and `SHA256SUMS.txt` from the GitHub Release.
2. Verify the archive checksum in PowerShell:

   ```powershell
   Get-FileHash .\Retune-v0.0.1-windows-x64.zip -Algorithm SHA256
   Get-Content .\SHA256SUMS.txt
   ```

3. Extract the archive to a writable folder (e.g. `C:\Apps\Retune\`).
4. Launch `Retune.exe`.

> **Windows SmartScreen Notice (Unsigned Public Alpha):**  
> `v0.0.1` Public Alpha binaries (`Retune-Setup-v0.0.1-x64.exe` and `Retune.exe`) are **not** Authenticode code-signed yet. Windows Defender SmartScreen may display *"Windows protected your PC"*. If you verified the SHA-256 checksum matches the official release, select **More info → Run anyway**.

## What Works Immediately Out of the Box

- Official YouTube Music and regular YouTube playback, authentication, search, playlists, and queues.
- Structural layouts, Inverted Chrome tabs, Experience Studio, themes, environments, and Mini Player.
- Web Audio DSP presets (EQ, Bass Boost, Nightcore/Daycore, Spatial 2.0, Dialogue/Podcast clarity).
- **Direct Lyrics Source Selector (`Source ▾`)** on Cinematic Stage, Fullscreen Lyrics, Side Lyrics Panel, Mini Player, and YouTube Video Studio.
- **Zero-AI Word Sync & Earlier/Later Timing Offset** from LRCLIB `lyricsfile` YAML, Enhanced LRC, W3C TTML, `retune.lyrics-timing.v1`, and `retune.audiomap.v2` — zero neural models or GPU drivers needed.
- Manual word-level timing creation and editing inside **Lyrics Studio** (including non-destructive **Apply Offset Permanently**).

## Recovery & Safe Mode

- Launch with `Retune.exe --safe-mode` or press `Ctrl+Shift+S` inside Retune to pause all modifications.
- Use **Restore Official Interface** inside the Inspector or menu to revert any provider immediately.
- Dynamic Windows Controls Overlay title-bar sizing for both English/LTR and Hebrew/Arabic/RTL Windows display layouts.
- User profiles, cookies, encrypted Last.fm secrets (`retune-secrets.json`), and optional neural downloads live in `%APPDATA%\retune\` and remain separate from the application folder.
