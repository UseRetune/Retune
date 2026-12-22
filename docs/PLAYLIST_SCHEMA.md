# Retune Playlist Schema (`retune.playlist.v1`)

Retune Playlists are local-first, provider-independent playlists stored in `retune-playlists.json` (`PlaylistManager`, `src/core/playlist-manager.js`). Retune never replaces or re-hosts third-party streams; each track stores metadata plus verified provider references back to official services.

## Track Data Model & Variants

- Schema identifier: `retune.playlist.v1` (`PLAYLIST_SCHEMA`)
- Supported variants (`TRACK_VARIANTS`): `original`, `remix`, `live`, `cover`, `acoustic`, `explicit`, `instrumental`
- Supported statuses (`TRACK_STATUSES`): `available`, `missing`, `unconfirmed-variant`

Each track stores:
- `id`, `title` (max 180 chars), `artist` (max 160 chars), `album` (max 160 chars), `artworkUrl` (`https?://` only), `durationMs`, `variant`, `preferredProviderId`, `status`, `addedAt`
- `references[]`: Array of `{ providerId, providerName, uri, variant, confidence, confirmed, addedAt }`

## Cross-Provider Match Scoring & Variant Guard

`scoreCrossProviderMatch(trackA, trackB)` prevents silent mismatches across providers (for example, auto-substituting a remix or cover when the saved track is an original):
- Normalizes title & artist tokens cleanly (stripping parenthetical suffixes only for base-title comparison while comparing explicit/detected variants separately).
- Applies a `-0.25` confidence penalty on `variantMismatch` (`varA !== varB`) and `-0.20` when duration differs by more than `12,000 ms`.
- Sets `requiresConfirmation: variantMismatch || confidence < 0.85`.
- When `addTrackReference(..., { confirm: false })` encounters a variant mismatch, the track is marked `status: 'unconfirmed-variant'` until confirmed via `confirmTrackReference()`.

## Export & Import

- **JSON (`exportPlaylistJson` / `importPlaylistJson`)**: Exports `{ schema: "retune.playlist.v1", exportedAt, playlist }`. Imported playlists default to `visibility: "private"` (`forcePrivate = true`) unless explicitly changed by the owner.
- **M3U8 (`exportPlaylistM3u8`)**: Outputs standard `#EXTM3U` / `#PLAYLIST:` / `#EXTINF:` entries linking to each track's preferred provider `uri` (or `retune://track/<id>`).
- **Privacy Guarantee**: Playlists with `visibility === "private"` are strictly excluded from public profile previews and GitHub publication (`ProfilePublisher.buildPublicationPreview`).
