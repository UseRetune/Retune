# Retune Local Bundled Fonts & Licensing

Retune bundles open-licensed variable `.woff2` typefaces directly inside `assets/fonts/` for zero-network, offline-first rendering across both the Retune desktop shell and opt-in media surfaces.

## Bundled Packages (SIL Open Font License 1.1)

| Family | Version | Subsets Included | License | Source Package |
| --- | --- | --- | --- | --- |
| **Plus Jakarta Sans** (Display / Track Titles / Headings) | `5.3.1` | `latin`, `latin-ext` (supports European diacritics including `ADÉLA`) | **OFL-1.1** | `@fontsource-variable/plus-jakarta-sans` |
| **Inter** (UI Body / Metadata / Lyrics / Controls) | `5.3.2` | `latin`, `latin-ext`, `cyrillic` | **OFL-1.1** | `@fontsource-variable/inter` |
| **Geist Mono** (Tabular Clocks, Timestamps, Diagnostics, Shortcuts) | `5.3.1` | `latin`, `latin-ext`, `cyrillic` | **OFL-1.1** | `@fontsource-variable/geist-mono` |

Multilingual & BiDi fallback scripts (Hebrew, Arabic, CJK, Devanagari, Thai) resolve cleanly through system fonts (`Segoe UI`, `Tahoma`, `Meiryo`, `Microsoft YaHei`, `Malgun Gothic`, `Noto Sans`) with `unicode-bidi` / `dir="auto"` preserved.

---

## SIL Open Font License (OFL) Version 1.1 Notice

These fonts are licensed under the SIL Open Font License, Version 1.1.  
This license permits bundling, redistribution, modification, and offline embedding in open-source software without royalty fees, provided the font files themselves are not sold independently and the OFL notice is preserved with the software distribution.
