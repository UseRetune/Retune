# DESIGN.md — YTM CyberNeon Desktop

> **Design System & Aesthetic Specification**  
> Synthesizing **Impeccable UI Craft**, **Taste-Skill** (kinetic micro-interactions, specular lighting, purposeful motion, zero dead states), and **Awesome DESIGN.md** token architecture—built around the signature **CyberNeon (`#00f3ff` / `#ff007f` / `#8a2be2`)** visual identity.

---

## 1. Aesthetic Direction & Core Philosophy

- **Aesthetic Persona:** High-Contrast Kinetic Cyberpunk Audio HUD (`x.ai` / `Linear` / `ElevenLabs` precision fused with Neon Synthwave luminescence).
- **Core Principle:** The application must feel **alive and reactive to playback state**. When music is playing (`html[data-ytm-playback-state="playing"]`), surfaces breathe with subtle cyan/magenta specular energy, lyric lines choreograph with depth-of-field focus, and cursor movement casts a real-time radial neon spotlight across glassmorphic containers.

---

## 2. Color & Atmospheric Tokens

| Token | Value | Role |
| :--- | :--- | :--- |
| `--neon-cyan` | `#00f3ff` | Primary interactive accent, active lyric bloom, focus rings, primary border glow |
| `--neon-magenta` | `#ff007f` | Secondary kinetic accent, scrollbar thumb, active toggle state, peak energy |
| `--neon-violet` | `#8a2be2` | Mid-tone gradient bridge, chip hover fill, ambient aura depth |
| `--cyber-bg-deep` | `#05060b` | Deep obsidian canvas base behind ambient cover-art projection |
| `--cyber-bg-glass` | `rgba(10, 11, 16, 0.48)` | Primary glassmorphism surface (`backdrop-filter: blur(20px) saturate(180%)`) |
| `--cyber-bg-glass-heavy` | `rgba(10, 11, 16, 0.78)` | Context menus, dialogs, manual LRCLIB search cards (`blur(26px)`) |
| `--cyber-text-primary` | `#f4f9ff` | High-contrast crisp headline and active lyric typography |
| `--cyber-text-secondary` | `#94a3b8` | Metadata, bylines, and secondary controls |

---

## 3. Typography & Scannable Hierarchy

- **Display / HUD Font:** `'Orbitron'`, `'Rajdhani'`, `'Chakra Petch'` — geometric futuristic letterforms with tracked uppercase badges (`letter-spacing: 0.08em–0.16em`).
- **Synced Lyrics Choreography:**
  - **Active Line (`.is-active`):** `clamp(19px, 1.75vw, 25px)` in side panel (`clamp(24px, 3vw, 40px)` in fullscreen), `#00f3ff`, `scale(1.04) translateX(10px)`, multi-layered neon text-shadow, and a glowing left indicator bar.
  - **Adjacent Lines (`.is-prev`, `.is-next`):** `opacity: 0.62`, `scale(0.98)`, preparing the eye for the next vocal cue.
  - **Distant Lines (`.is-past`, `.is-upcoming`):** `opacity: 0.28`, `scale(0.94)`, creating natural depth-of-field without clutter.
  - **Hover Seek Timecode (`::after`):** Hovering any lyric line reveals its exact `.lrc` timestamp pill (`01:42`) on the right edge.

---

## 4. Layout, Spatial Architecture & Living Micro-Interactions

1. **Cursor-Tracked Specular Border & Surface Spotlight (`--mouse-x`, `--mouse-y`):**
   - Cards (`ytmusic-two-row-item-renderer`), queue rows (`ytmusic-player-queue-item`), and the Floating Island player bar respond to pointer coordinates with a soft radial `#00f3ff` / `#ff007f` specular highlight.
2. **Playback-State Reactive Atmosphere (`data-ytm-playback-state`):**
   - Album art stage (`ytmusic-player`) projects a rotating conic neon border aura when `playing` and settles into a calm static cyan rim when `paused`.
3. **Floating Island Player Bar (`ytmusic-player-bar`):**
   - Detached `95%` width floating dock (`bottom: 20px`, `border-radius: 20px`) with a top-mounted neon scrubber, centered transport pill, and dedicated one-click toggles for **Audio Visualizer** (opt-in), **Fullscreen Lyrics**, and **Cyber PiP**.
4. **Isolated Side-Panel Lyrics Host (`#ytm-cyber-side-lyrics-host`):**
   - Mounted directly on `#side-panel` (outside `ytmusic-player-queue`) with full pointer/gesture event isolation, a live Now-Playing mini header, one-click Resync, and Manual LRCLIB Search & Binding.
