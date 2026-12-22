# Publishing & Local Security Architecture (`RetuneSecretStore` & `ProfilePublisher`)

## 1. OS Secret Storage (`src/core/secret-store.js`)

Optional GitHub fine-grained Personal Access Tokens (`github-pat`) are managed exclusively by `RetuneSecretStore` and stored in `retune-secrets.json`:
- **Encryption**: Uses Electron `safeStorage.encryptString()` / `decryptString()` (Windows DPAPI / macOS Keychain / Linux `libsecret`), storing `{ encoding: "safeStorage-base64", cipher, updatedAt }`.
- **Headless fallback**: In non-Electron test harnesses where OS encryption is unavailable, secrets stay in process memory only (`memoryCache`) and are never written in plaintext to disk.
- **UI masking**: Renderer surfaces only ever receive `getRedactedStatus(key)` (`{ configured, osEncryptionAvailable, maskedPreview }`), never the raw token.

## 2. Explicit Preview & Confirmation Before Public Push (`src/core/profile-publisher.js`)

`ProfilePublisher` supports:
- `github`: Direct `PUT /repos/{owner}/{repo}/contents/{path}` Contents API commits to a user-owned repository.
- `local`: Portable static `.retune-profile.json` file export.
- `static`: Any user-controlled HTTPS raw JSON URL.
- `gitlab` / `codeberg`: Compatible manifest format marked honestly as foundation adapters.

Mandatory safeguards in `buildPublicationPreview()` and `publishToGitHub()`:
1. **Explicit consent**: `publishToGitHub()` throws unless `{ confirmPublic: true }` is explicitly passed after generating the preview.
2. **No embedded secrets**: Retune embeds zero third-party OAuth client secrets; `startDeviceFlow(clientId)` requires a user-supplied OAuth Client ID.
3. **Private playlist exclusion**: Filters `playlist.visibility === 'public'` and reports `excludedPrivatePlaylistCount` in preview metrics.
4. **Secret & path traversal fail-safe**: Runs `validatePublicProfileManifest()`, `detectForbiddenKeys()`, checks that no file content contains the active `github-pat` string, and blocks `..` relative paths before network upload.
5. **Typed error classification (`classifyGitHubHttpError`)**:
   - `401` / `403` -> `code: 'auth'`
   - `404` -> `code: 'not-found'`
   - `409` -> `code: 'conflict'` (SHA mismatch)
   - `429` -> `code: 'rate-limit'`
   - Network failures -> `code: 'offline'`

## 3. Untrusted Public Profile Rendering & Offline Cache (`src/core/profile-discovery.js`)

- Resolves `github:owner/repo`, `https://github.com/owner/repo`, HTTPS URLs, loopback URLs (test harnesses), and existing local `.json` manifests.
- Caches every validated manifest under `<userDataDir>/retune-profile-cache/<sha256-20hex>.json` so bookmarked/visited profiles remain readable offline (`fromCache: true`).
- Renders untrusted remote strings in the Desktop Shell (`src/desktop/shell/shell.js`) strictly via DOM `.textContent`, never `innerHTML`.
