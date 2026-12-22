# Privacy Policy

- **Zero Telemetry:** Retune collects no analytics, crash pings, usage tracking, or device identifiers.
- **No Mandatory Account or Backend:** All profiles, themes, layouts, lyrics caches, and optional neural models are stored locally in `%APPDATA%\retune\` (Windows) or your OS `userData` directory.
- **Isolated Provider Sessions:** Provider cookies, tokens, and browser storage stay strictly inside Chromium session partitions and are never included in exported `.retune` profiles or community bundles.
- **Presence Privacy Lock:** By default (`nonMediaPrivacyLock: true`), non-media apps (`X`, `Instagram`, custom web apps) are blocked from broadcasting to Discord Rich Presence or optional Dreamcod Connect.
- **Optional External Requests Only:**
  - **LRCLIB (`https://lrclib.net/api`):** Queried when lyrics are enabled or you click **Source ▾**. Publishing requires explicit user action, rights confirmation, and Proof-of-Work; raw audio, PCM, listening history, and local paths are never uploaded.
  - **Model Downloads:** User-initiated HTTPS downloads only (with explicit SHA-256 verification).
  - **Discord Local IPC / Last.fm / Dreamcod Connect:** Opt-in or user-configured integrations only. Last.fm `apiSecret` and `sessionKey` values stay encrypted in OS `safeStorage` (`retune-secrets.json`) and are never exposed to guest web renderers.
  - **Showcase Website (`https://retune.p8.lc`):** Pure static site with local fonts, zero tracking cookies, zero analytics, and zero third-party requests.
