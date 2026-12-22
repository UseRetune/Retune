# Retune Public Profile Schema (`retune.public-profile.v1`)

Retune supports optional, self-hosted public identity manifests (`retune.public-profile.v1`) without requiring any account, login server, or centralized registry. Retune continues functioning completely offline or anonymously if the user never configures a profile.

## Storage & Validation

- Local storage file: `retune-identity.json` (`IdentityManager`, `src/core/identity-manager.js`)
- Maximum manifest size: `2 MiB` (`2 * 1024 * 1024` bytes, `MAX_MANIFEST_BYTES`)
- Strict validator: `validatePublicProfileManifest(rawInput)`

## Top-Level Fields

| Field | Type | Constraints / Semantics |
| --- | --- | --- |
| `schema` | `string` | Always `"retune.public-profile.v1"` (`PUBLIC_PROFILE_SCHEMA`) |
| `identityNote` | `string` | Honest note clarifying handles are non-unique display labels unless anchored to a verified Git repository |
| `handle` | `string` | Sanitized `[a-zA-Z0-9._-]`, max 40 chars |
| `displayName` | `string` | Plaintext string, max 80 chars (rendered exclusively via `.textContent`) |
| `avatarUrl` | `string` | Optional `https:` URL (max 512 chars); rejects `javascript:`, `vbscript:`, `file:`, `data:` |
| `bannerUrl` | `string` | Optional `https:` URL (max 512 chars) |
| `bio` | `string` | Plaintext bio, max 400 chars |
| `accentColor` | `string` | Hex color `#RRGGBB` (defaults to `#00E5FF`) |
| `links` | `Array<{ label, url }>` | Max 12 external links; `https:` strictly enforced |
| `provenance` | `object` | `{ provider, repoRef, verifiedOwner, publishedAt }` |
| `favorites` | `object` | `{ artists[], albums[], tracks[] }` (caps: 24 / 24 / 32 strings) |
| `listeningHighlights` | `Array<{ title, artist, note }>` | Up to 12 highlights |
| `playlists` | `Array<object>` | Only playlists with `visibility === "public"` (up to 30) |
| `collections` | `Array<string>` | Public collection labels (up to 20) |
| `customizations` | `object` | `{ layouts, themes, miniPlayerPresets, visualizerPresets, audioPresets, packageRefs }` (up to 12 each) |
| `updatedAt` | `string` | ISO 8601 timestamp |

## Security Rejections

`validatePublicProfileManifest` rejects any manifest containing:
- Credential / secret keys detected by `detectForbiddenKeys()` (tokens, passwords, cookies, secrets, PATs).
- Path traversal sequences (`../` or `..\`).
- Executable HTML or script payloads (`<script>`, `<iframe>`, `<object>`, `<embed>`, inline `<tag on...=>` handlers, or `javascript:` / `vbscript:` URIs).
- Non-HTTPS URLs in `avatarUrl`, `bannerUrl`, or `links`.
