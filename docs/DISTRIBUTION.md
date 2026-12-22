# Decentralized Community Distribution

Retune uses portable files, Git repositories, and static JSON indexes rather than a centralized proprietary marketplace.

## Supported Sources (`src/core/package-distribution.js`)
- Local `.retune` / `.retune-theme.json` files and local plugin directories
- Static JSON community indexes (local offline `packages/community-index.json` or user-added HTTPS index URLs)
- GitHub, GitLab, Codeberg, and generic static Git manifest URLs (`retune-package.json` / `manifest.json`)

## Audit & Safety Workflow
1. **Preview:** Metadata and SHA-256 integrity are inspected before installation (`previewPackage`).
2. **Audit:** `native/retune-core` (or Node fallback) rejects `../` traversal, escaping symlinks, packages over 10 MiB, and embedded credential/cookie patterns.
3. **Explicit Consent:** Executable packages (`plugin`, `script`, `adapter`) cannot install without `explicitConsent: true`.
4. **Pinned Versions & Rollback:** Previous installed versions are retained for one-click `rollbackPackage(id)`.
