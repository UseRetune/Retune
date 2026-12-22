'use strict';

module.exports = {
  id: 'spotify-web',
  version: '1.0.0',
  name: 'Spotify Web Player',
  domain: 'media',
  supportTier: 'experimental',
  origins: ['https://open.spotify.com'],
  capabilities: {
    general: {
      lifecycle: true,
      navigation: true,
      regionDiscovery: true,
      customCss: true,
      scripts: true,
      plugins: true,
      shortcuts: true,
      notifications: false,
      responsiveLayout: true
    },
    media: {
      playbackState: true,
      trackMetadata: true,
      artwork: true,
      playbackControls: true,
      queueManagement: false,
      libraryNavigation: true,
      lyrics: false,
      captions: false,
      transcription: false,
      audioProcessing: false,
      resonanceAudio: false,
      videoPlayback: false,
      liveStream: false,
      pictureInPicture: false,
      miniPlayer: true,
      protectedMediaExpected: true,
      presence: true
    }
  },
  layoutPresets: [
    { id: 'original', name: 'Original Experience', description: 'Official Spotify Web layout.' },
    { id: 'minimal-listening', name: 'Minimal Listening', description: 'Collapses right rail & softens browse density.' },
    { id: 'custom', name: 'Custom (Retune Studio)', description: 'Custom visual overrides via Retune Studio.' }
  ],
  regions: [
    { id: 'sidebar', label: 'Library Sidebar', selectors: ['nav[aria-label="Main"]', '[data-testid="left-sidebar"]'], dockable: ['default', 'left', 'hidden'] },
    { id: 'main-view', label: 'Main Stage', selectors: ['main', '[data-testid="main-view"]'], dockable: ['default'] },
    { id: 'now-playing-bar', label: 'Now Playing Footer', selectors: ['footer[data-testid="now-playing-bar"]', '[data-testid="now-playing-bar"]'], dockable: ['default', 'bottom', 'hidden'] },
    { id: 'right-panel', label: 'Now Playing / Queue Rail', selectors: ['aside[aria-label]', '[data-testid="NPV_Panel_Open"]'], dockable: ['default', 'right', 'hidden'] }
  ],
  compatibilityNotes: 'DRM/EME Widevine playback prevents Web Audio sample processing. Requires active Spotify login and Widevine CDM.'
};
