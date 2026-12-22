'use strict';

module.exports = {
  id: 'apple-music',
  version: '1.0.0',
  name: 'Apple Music Web',
  domain: 'media',
  supportTier: 'experimental',
  origins: ['https://music.apple.com'],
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
    { id: 'original', name: 'Original Experience', description: 'Official Apple Music Web layout.' },
    { id: 'minimal-listening', name: 'Minimal Listening', description: 'Focused browsing width and calm chrome.' },
    { id: 'custom', name: 'Custom (Retune Studio)', description: 'Custom layout via Retune Studio.' }
  ],
  regions: [
    { id: 'navigation', label: 'Sidebar Navigation', selectors: ['nav', '.navigation'], dockable: ['default', 'left', 'hidden'] },
    { id: 'content', label: 'Main Content', selectors: ['main', '#scrollable-page'], dockable: ['default'] },
    { id: 'chrome-player', label: 'Top/Bottom Player Bar', selectors: ['amp-chrome-player', 'header'], dockable: ['default', 'top', 'bottom'] }
  ],
  compatibilityNotes: 'Protected media restricts Web Audio DSP. Account playback requires provider authentication.'
};
