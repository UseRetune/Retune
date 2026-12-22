'use strict';

module.exports = {
  id: 'youtube-music',
  version: '1.0.0',
  name: 'YouTube Music',
  domain: 'media',
  supportTier: 'official',
  origins: ['https://music.youtube.com'],
  capabilities: {
    general: {
      lifecycle: true,
      navigation: true,
      regionDiscovery: true,
      customCss: true,
      scripts: true,
      plugins: true,
      shortcuts: true,
      notifications: true,
      responsiveLayout: true
    },
    media: {
      playbackState: true,
      trackMetadata: true,
      artwork: true,
      playbackControls: true,
      queueManagement: true,
      libraryNavigation: true,
      lyrics: true,
      audioProcessing: true,
      presence: true
    }
  },
  layoutPresets: [
    {
      id: 'retune-canvas',
      name: 'Retune Canvas (Flagship Desktop)',
      description: 'Independent full-height collapsible Navigation Rail, framed OLED Content Canvas, and integrated modular Playback Deck.'
    },
    {
      id: 'retune-signature',
      name: 'Retune Signature (Flagship OLED)',
      description: 'Pure-black OLED navigation rail, centered unobstructed search, responsive desktop grids, and confirmed Playback Deck.'
    },
    {
      id: 'cinematic',
      name: 'Cinematic Showcase',
      description: 'Artwork-forward wide stage, discoverable top navigation, expansive Now Playing framing, and pure OLED default surface.'
    },
    {
      id: 'library-centric',
      name: 'Library-Centric',
      description: 'Upgraded Canvas-aligned three-pane desktop music client with docked Library rail, crisp Content Canvas, and persistent Queue/Lyrics panel.'
    },
    {
      id: 'minimal-listening',
      name: 'Minimal Listening',
      description: 'Rebuilt deliberate neutral restraint: calm centered listening column, clean minimal navigation, and refined Playback Deck.'
    },
    {
      id: 'editorial',
      name: 'Editorial Showcase',
      experimental: true,
      description: 'Experimental: artwork-led typography, generous whitespace, sculpted thumbnails, and centered Playback Deck.'
    },
    {
      id: 'original',
      name: 'Original Experience',
      description: 'Official YouTube Music layout with optional Retune Audio, lyrics, presence, and plugins.'
    },
    {
      id: 'custom',
      name: 'Custom (Retune Studio)',
      description: 'User-authored structural layout edited visually via Retune Studio.'
    }
  ],
  regions: [
    { id: 'canvas-rail', label: 'Canvas Navigation Rail', selectors: ['#retune-canvas-rail'], dockable: ['default', 'left', 'right', 'hidden'] },
    { id: 'navigation', label: 'Top Navigation Bar', selectors: ['ytmusic-nav-bar'], dockable: ['default', 'top', 'hidden'] },
    { id: 'sidebar', label: 'Library Sidebar', selectors: ['ytmusic-guide-renderer', '#guide'], dockable: ['default', 'left', 'right', 'hidden'] },
    { id: 'search', label: 'Search Box', selectors: ['ytmusic-search-box', '#ytm-cyber-search-dock'], dockable: ['default', 'top', 'hidden'] },
    { id: 'main-content', label: 'Browse Workspace', selectors: ['#browse-page', 'ytmusic-browse-response', 'ytmusic-app-layout'], dockable: ['default'] },
    { id: 'player-bar', label: 'Playback Bar', selectors: ['ytmusic-player-bar'], dockable: ['default', 'bottom', 'top', 'float'] },
    { id: 'queue-panel', label: 'Queue & Side Panel', selectors: ['#side-panel', 'ytmusic-player-queue'], dockable: ['default', 'right', 'left', 'hidden'] },
    { id: 'lyrics-panel', label: 'Lyrics Host', selectors: ['#ytm-cyber-side-lyrics-host'], dockable: ['default', 'right', 'float', 'hidden'] },
    { id: 'artwork-stage', label: 'Player Stage', selectors: ['ytmusic-player'], dockable: ['default', 'float'] },
    { id: 'sovereign-deck', label: 'Retune Playback Deck', selectors: ['#retune-sovereign-deck'], dockable: ['default', 'bottom', 'float', 'hidden'] },
    { id: 'sovereign-panel', label: 'Now Playing Side Panel', selectors: ['#retune-sovereign-panel'], dockable: ['default', 'right', 'left', 'float', 'hidden'] }
  ],
  compatibilityNotes: 'Reference official adapter. Full audio DSP, LRCLIB synced lyrics, Discord RPC, Last.fm, and Dreamcod Connect supported.'
};
