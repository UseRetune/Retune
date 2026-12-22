# Retune Studio & Structural Layouts

Retune Studio (`src/runtime/retune-runtime.js` + `src/runtime/retune-layouts.css`) transforms application geometry without replacing official services.

## YouTube Music Reference Presets
- **Original Experience (`original`):** Preserves official YouTube Music layout while keeping Retune Audio, LRCLIB lyrics, Discord RPC, and plugins optional.
- **Library-Centric (`library-centric`):** Docks a persistent left library sidebar, aligns browse/player content alongside it, places a full-width 3-zone playback deck at the bottom, and presents a structured side Queue/Lyrics panel.
- **Minimal Listening (`minimal-listening`):** Auto-collapses the sidebar off-canvas (hover to reveal), centers an artwork-focused listening stage, and anchors a compact pill transport bar at the bottom.
- **Custom (`custom`):** Visual edits created in Retune Studio.

## Visual Editor & Recovery
- Select semantic regions to drag, snap to screen edges (`left`, `right`, `top`, `bottom`, `float`), resize, or hide.
- Use **Pick Element** on Bring-Your-Own-Web sites to create rules using stable structural/ARIA selectors instead of minified class hashes.
- Full **Undo / Redo**, **Reset Layout**, **Restore Official Interface (`Ctrl+Shift+0`)**, and **Safe Mode (`Ctrl+Shift+S`)** remain permanently reachable in the Shell chrome.
