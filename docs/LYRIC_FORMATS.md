# Open Lyric Interchange Formats

Retune prefers interoperable open standards and displays valid externally supplied word-level timing maps immediately with **zero AI models required**.

## Supported Formats

| Format | Extension | Line Sync | Word Sync | Syllables | Participants | Provenance |
| --- | --- | --- | --- | --- | --- | --- |
| **LRCLIB Lyricsfile v1.0 (YAML)** | `.lyricsfile.yaml`, `.yaml` | Yes | Yes | Optional | Optional | Upstream standard (`lrclib.net`) |
| **Standard LRC** | `.lrc` | Yes | No | No | No | Universal |
| **Enhanced LRC (eLRC)** | `.elrc`, `.lrc` | Yes | Yes (`<mm:ss.xx>`) | No | No | Wide player support |
| **W3C TTML** | `.ttml`, `.xml` | Yes | Yes (`<span begin end>`) | Optional | Yes (`ttm:agent`) | Broadcast / streaming standard |
| **Retune Timing Extension v1** | `.lyrics-timing.json` | Yes | Yes | Yes | Yes | Open versioned JSON (`retune.lyrics-timing.v1`) |
| **Retune Audio Map v2** | `.audiomap.json` | Yes | Yes | Yes | Yes | Polyphonic & audio rule map (`retune.audiomap.v2`) |
| **Plain Text** | `.txt` | No | No | No | No | Universal |

## 1. LRCLIB Lyricsfile v1.0 (`POST /api/publish` Compatible)

Per LRCLIB's official API specification, submitting `lyricsfile` YAML to `POST /api/publish` stores the YAML document as-is, marks the record `hasWordSync: true` when `lines[].words[]` are present, and derives backward-compatible `syncedLyrics` and `plainLyrics`.

```yaml
version: '1.0'
metadata:
  title: 'Example Song'
  artist: 'Example Artist'
  duration_ms: 180000
  instrumental: false
  language: 'en'
lines:
- text: 'Hello world'
  start_ms: 12000
  end_ms: 14500
  words:
  - text: 'Hello '
    start_ms: 12000
    end_ms: 13100
  - text: 'world'
    start_ms: 13100
    end_ms: 14500
```

## 2. Retune Timing Extension v1 (`retune.lyrics-timing.v1`)

Used for portable sharing and decentralized Community Exchange when metadata beyond Lyricsfile v1.0 is needed (syllables, confidence, provenance, human-edit locks, lyric revision hash):

```json
{
  "schema": "retune.lyrics-timing.v1",
  "schemaVersion": 1,
  "recording": {
    "provider": "youtube-music",
    "providerId": "VIDEO_ID",
    "lrclibId": 123456,
    "title": "Example Song",
    "artist": "Example Artist",
    "durationMs": 180000
  },
  "lyricRevisionSha256": "0123456789abcdef",
  "provenance": "user-manual",
  "participants": [],
  "lines": [
    {
      "id": "line-1",
      "startMs": 12000,
      "endMs": 14500,
      "text": "Hello world",
      "participantId": "lead",
      "timingProvenance": "user-manual",
      "verifiedByHuman": true,
      "confidence": 1.0,
      "fallbackToLine": false,
      "words": [
        { "text": "Hello", "startMs": 12000, "endMs": 13100 },
        { "text": "world", "startMs": 13100, "endMs": 14500 }
      ]
    }
  ]
}
```

## Safety & Validation Limits

Every imported or pasted file passes through `validateTimingMap()` before display:
- Maximum file/input size: **2 MiB**
- Maximum lines: **4,000**; maximum words per line: **128**; maximum total words: **25,000**
- Rejects prototype-polluting keys (`__proto__`, `constructor`, `prototype`)
- Validates finite timestamps within `0..21,600,000 ms` (6 hours), normalizes non-monotonic word/line timestamps with explicit warnings, and flags durations extending `> 15s` past track length.

## Presentation Timing Offset (Earlier / Later)

Every lyric surface (Cinematic Stage, Fullscreen Lyrics, Side Lyrics Panel, Mini Player, YouTube Video Studio) exposes a non-destructive presentation-layer offset (`−5,000 ms` to `+5,000 ms`, `25 ms` fine / `100 ms` coarse / direct numeric entry / one-click `↺` reset):

- **Negative (`Earlier`, e.g., `−150 ms`):** highlights appear 150 ms earlier.
- **Positive (`Later`, e.g., `+250 ms`):** highlights appear 250 ms later.
- **Zero (`0 ms`):** original synchronization.

Offsets are stored **per recording and selected lyric revision** inside Retune's local `LyricsVersionStore`. They never modify source timestamps, verified timing caches, audio latency, canonical click-to-seek targets, or community contributions (`presentationOffsetMs` and `lyricOffsetMs` are stripped by `sanitizeContributionPayload()`). To bake an offset permanently into a human-verified revision, use **Apply Offset Permanently** in **Lyrics Studio** (Undoable, resets the presentation offset to `0 ms` on save).
