# `@dreamcod/resonance-sdk`

Dependency-light TypeScript/JavaScript SDK for Dreamcod **Project Resonance** (External Rich Presence & Persistent Music Widget).

## Features

- Zero runtime dependencies (uses standard `fetch`, `WebSocket`, and Web Crypto).
- OAuth2 PKCE (`S256`) and Device Authorization (`RFC 8628`) helpers.
- Automatic token refresh with singleflight lock & reuse detection handling.
- Dual REST (`/api/v1/activity/...`) and WebSocket (`/ws/v1/activity`) transport with heartbeats, acks, exponential backoff reconnects, and `4001` revocation termination.
- First-class Music helpers (`publishMusic`, `pauseMusic`, `resumeMusic`, `seekMusic`, `stopMusic`, `updateMusicWidget`).

## Build

```bash
npx tsc -p packages/resonance-sdk/tsconfig.json
```

## Quick Example (Custom YouTube Music Desktop Client)

```ts
import { ResonanceClient } from "@dreamcod/resonance-sdk";

const client = new ResonanceClient({
  baseUrl: "https://your-dreamcod-instance",
  clientId: "dca_...",
  tokens,
  onTokensUpdated: (next) => saveTokensSecurely(next),
  onRevoked: () => clearStoredTokens(),
});

await client.connectRealtime();
await client.publishMusic({
  title: "Resonance",
  artist: "HOME",
  album: "Odyssey",
  providerName: "YouTube Music",
  providerId: "youtube-music",
  artworkUrl: "https://lh3.googleusercontent.com/...",
  listenUrl: "https://music.youtube.com/watch?v=8GW6sLrK40k",
  durationMs: 212_000,
  positionMs: 12_000,
  status: "playing",
});
```
