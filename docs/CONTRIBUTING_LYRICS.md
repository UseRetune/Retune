# Contributing & Publishing Lyrics

Retune supports both **100% manual** (zero AI models) and **AI-assisted** lyric timing creation.

## Workflow (No AI Required)

1. Click **Source ▾** on any lyric surface (Cinematic Stage, Fullscreen Lyrics, Side Lyrics Panel, Mini Player, or YouTube Video Studio).
2. Switch to **Versions & Actions → Edit in Lyrics Studio**.
3. Paste plain or line-synced lyrics, then click **Split Lines → Words (No AI)** in the Timeline toolbar.
4. Arm **Tap-to-Sync (`Space`)** or drag word edge handles to align each word cleanly.
5. Export locally (`.lyricsfile.yaml`, `.elrc`, `.ttml`, `.lyrics-timing.json`, `.audiomap.json`), or switch to **Contribute & Export** to preview/publish.

## LRCLIB Publishing & Proof-of-Work

- Retune identifies itself with `User-Agent: Retune v0.0.1 (https://github.com/UseRetune/Retune)`.
- Requests a fresh challenge (`POST https://lrclib.net/api/request-challenge`), solves SHA-256 Proof-of-Work locally, and submits `X-Publish-Token` to `POST https://lrclib.net/api/publish`.
- When verified or manually timed words exist, Retune submits **Lyricsfile v1.0 YAML** (`lyricsfile` field), which sets `hasWordSync: true` on LRCLIB while maintaining line-level compatibility for other clients.
- Plain and line-only lyrics publish cleanly via `plainLyrics` and `syncedLyrics`.

## Safety & Privacy Guarantees

- Explicit rights confirmation is required before publishing.
- Unverified / predicted-only timings are **refused** by the publisher and contribution gates.
- Raw captured audio, PCM buffers, private listening history, personal presentation offsets (`presentationOffsetMs`, `lyricOffsetMs`), credentials, cookies, and local filesystem paths are stripped by `sanitizeContributionPayload()` and never transmitted.
- To bake a personal **Earlier / Later** timing offset permanently into a human-verified revision before contributing, use **Apply Offset Permanently** inside Lyrics Studio (Undoable; resets the presentation offset to `0 ms` on save).
- Rate limits, deduplication hashes, repetition-hallucination detection, and opt-in review queues remain enforced.
- Autonomous Contribution Mode defaults to **OFF (local only)**.
