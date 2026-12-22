# Local-First Profiles & Independent Themes

## `.retune` Portable Profiles (`retune.profile.v1`)
Profiles store:
- `layoutPreset` & `studioLayout` (region visibility, docking, widths, generic element rules)
- `themeId`, `themeTokens`, `customCss`
- `audioPreset`, `shortcuts`, `presencePrefs`, `lyricsPrefs`
- Non-authoritative references to `extensions.plugins` / `extensions.scripts`

### Security Guarantees
- Provider cookies, tokens, passwords, and `localStorage`/`sessionStorage` are **never** exported.
- Importing a `.retune` profile previews all settings and flags any requested plugins/scripts into `pendingApprovals` without enabling executable code silently.

## Independent Themes
Themes (`src/core/theme-engine.js`) compile CSS tokens (`--retune-accent`, `--retune-bg`, `--retune-surface`, `--retune-radius`, `--retune-blur`, `--ytm-wallpaper-opacity`) independently of the chosen structural layout preset. Example theme packages live in `themes/examples/`.
