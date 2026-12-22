# Retune Multi-Client Discord Presence Router (`src/core/discord-presence-router.js`)

Retune SOVEREIGN replaces single-pipe Discord RPC selection with multi-client discovery and simultaneous per-channel activity routing across Discord **Stable**, **PTB**, **Canary**, and **custom** IPC endpoints.

## IPC Pipe Discovery & Channel Classification

1. `discoverAndConnect()` scans local IPC pipe slots `0..9` (`\\?\pipe\discord-ipc-<id>` on Windows; `$XDG_RUNTIME_DIR/discord-ipc-<id>` or `/tmp/discord-ipc-<id>` on Unix/macOS).
2. Sends Discord IPC `HANDSHAKE` (`op: 0`, `{ v: 1, client_id }`, defaulting to `1090770350251458592` matching `main.js`) with a `1100 ms` timeout per slot.
3. Classifies each connected client strictly from the handshake `READY` frame's `data.config.api_endpoint` (`classifyDiscordEndpoint`):
   - `canary.discord...` -> `canary` (**Discord Canary**)
   - `ptb.discord...` -> `ptb` (**Discord PTB**)
   - `discord.com` / `discordapp.com` -> `stable` (**Discord Stable**)
   - Any other endpoint -> `custom` (**Discord RPC Client**)
4. Maintains an active socket per distinct `channel:ipc-<pipeId>` key, responds to `PING` frames with `PONG`, avoids duplicate reconnects to already connected pipes, and supports immediate `clearAll()` and clean `CLOSE` teardown on shutdown.

## Per-Channel Controls (`retune-presence-router.json`)

Each channel (`stable`, `ptb`, `canary`, `custom`) has independent configuration (`DEFAULT_CHANNEL_CONFIG`) accessible in the **Inspector -> Presence** tab:
- `enabled` (independent per-client toggle alongside global toggle)
- `showTitle`, `showArtist`, `showAlbum`, `showArtwork`, `showTimestamps`, `showProvider`, `showListenButton`
- `privacyHideWhenPaused` (clears activity on pause for privacy)
- `customDetailsTemplate`, `customStateTemplate` (`{title}`, `{artist}`, `{album}`, `{provider}`)

Non-media tabs remain privacy-locked by `PresenceManager`; when playback pauses or switches away from media, connected channels clear cleanly.

## Live Multi-Client Verification (`scripts/verify-discord-router.mjs`)

Verified against running local Discord desktop clients (`artifacts/sovereign/discord-router-proof.json`):
- Discovered **3** simultaneous local clients:
  - `ipc-0`: `canary` (`//canary.discord.com/api`)
  - `ipc-1`: `ptb` (`//ptb.discord.com/api`)
  - `ipc-2`: `stable` (`//discord.com/api`)
- Published `SET_ACTIVITY` across **3/3** clients and cleared **3/3** cleanly (`clearedCount: 3`).
