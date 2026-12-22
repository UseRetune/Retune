# Application Adapters & Capability Detection

Adapters live in `src/adapters/` and register via `src/adapters/registry.js`.

## Adapter Contract
Each adapter exports:
- `id`, `version`, `name`, `domain` (`'media' | 'social' | 'general'`), `supportTier` (`'official' | 'community' | 'generic' | 'experimental'`)
- `origins`: Trusted origin list
- `capabilities`: Explicit boolean matrix (`general`, `media`, `social`)
- `layoutPresets`: Structural preset descriptors (`original` is always required)
- `regions`: Array of `{ id, label, selectors, dockable }` using semantic tags/ARIA/data-testids instead of obfuscated class hashes
- `compatibilityNotes`: Honest documentation of DRM or platform constraints

## Adding a Community Adapter
1. Create `src/adapters/<your-service>.js` following the schema above.
2. Register it in `src/adapters/registry.js` and add structural CSS rules in `src/runtime/retune-layouts.css` keyed by `html[data-retune-adapter="<id>"][data-retune-layout="<preset>"]`.
3. Never assume `audioProcessing: true` on Widevine/FairPlay DRM streams.
