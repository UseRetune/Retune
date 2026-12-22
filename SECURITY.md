# Security Policy

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities involving Electron/Chromium IPC boundaries, extension permissions, local asset protocols, model loading, or credential storage. Report issues privately via GitHub Security Advisories on the repository.

Retune loads authenticated third-party websites alongside optional user-authored themes, profiles, plugins, and scripts. Security boundaries are enforced explicitly without overclaiming isolation where browser semantics do not provide it.

## Electron Host Hardening

- **Renderer Isolation:** Both the trusted Shell window and all guest `WebContentsView`s enforce `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`.
- **Privilege Separation & Origin/Frame Authorization:**
  - `src/desktop/shell-preload.js` (`window.retuneShell`) is loaded only into the local Shell `BrowserWindow`. Every `retune:*` IPC handler enforces `authorizeShellEvent()` (matching `shellWindow.webContents.id`, top frame, and `file://.../src/desktop/shell/index.html`).
  - `preload.js` exposes `window.retuneApp` to guest views and restricts `window.ytmCyberDesktop` strictly to `music.youtube.com`. Every guest IPC handler in `main.js`, `src/desktop/ipc-router.js`, and `src/desktop/chromium-ext-host.js` enforces `authorizeGuestEvent()` (top-frame check, active `frameUrl` origin matching the app's allowed origins, session partition ownership, and prototype-pollution / schema checks).
- **Provider Content Security Policy Preserved:** Retune does **not** register `bypassCSP: true` on `http`/`https` schemes and does **not** strip `Content-Security-Policy` headers from `music.youtube.com` or other providers. LRCLIB queries route through main-process IPC (`retune-app:lyrics-get-lrclib` / `lyrics-search-lrclib`).
- **Last.fm Secret Isolation:** Optional Last.fm `apiSecret` and `sessionKey` values are migrated into OS-encrypted `RetuneSecretStore` (`safeStorage` / Windows DPAPI) and never returned to renderer contexts or written back to `config.json`.
- **Production Test-Driver Lockout:** `canLoadDevTestDriver()` unconditionally disables `RETUNE_TEST_PROBE` / `RETUNE_TEST_DRIVER` whenever `app.isPackaged === true`; dev-mode verification additionally requires `RETUNE_ALLOW_DEV_TEST_DRIVER=1` and restricts driver paths strictly inside `scripts/`.
- **Provider Playback Restrictions:** Retune preserves official DRM, authentication, advertisements, and Made-for-Kids miniplayer restrictions unmodified.
- **Safe External URL Handling:** `openSafeExternalUrl()` strictly validates `https:` or `http:` protocols, rejects embedded credentials (`user:pass@`), and rejects control characters before invoking `shell.openExternal()`.
- **Session Partitions & Auth Windows:** Independent apps use isolated Chromium partitions (`persist:retune-<sessionId>`). Sign-in windows run sandboxed with zero custom preload scripts and zero injected code.

## Local Protocols, Extensions & Model Safety

- **`retune-asset://local/<assetId>`:** Serves user-imported scene assets strictly from `<userData>/retune-scene-assets/` via validated asset IDs (zero arbitrary filesystem reads).
- **`retune-ext://<extId>/...`:** Enforces `fs.realpathSync()` containment to prevent both path traversal (`../`) and symlink escape.
- **Model Imports & Downloads:** Rejects `.pt`, `.pth`, `.pkl`, `.pickle`, `.py`, `.pyc`, `.exe`, and `.dll`. Remote downloads require HTTPS (or loopback for local tests), explicit 64-char SHA-256 checksums, path containment inside the models directory, and a 1 GiB size cap.
- **Lyric Import Validation:** Caps input size at 2 MiB, lines at 4,000, words at 25,000, rejects prototype-polluting keys (`__proto__`, `constructor`, `prototype`), and bounds timestamps within `0..6h`.

## Honest Isolation Boundaries

- Scripts or plugins injected into a provider page DOM share that page's JavaScript realm and can observe content within that tab. Retune isolates plugins across origins/apps and never exposes Node.js, filesystem, shell, or cross-session IPC to page scripts.
- Portable `.retune` profiles strip credential keys and never auto-enable imported executable plugins or scripts without explicit consent.
