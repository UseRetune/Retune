'use strict';

module.exports = {
  id: 'soundcloud',
  version: '1.2.0',
  name: 'SoundCloud',
  domain: 'media',
  supportTier: 'community',
  origins: ['https://soundcloud.com'],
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
      audioProcessing: true,
      resonanceAudio: true,
      videoPlayback: false,
      liveStream: false,
      pictureInPicture: false,
      miniPlayer: true,
      protectedMediaExpected: false,
      presence: true
    }
  },
  layoutPresets: [
    { id: 'original', name: 'Original Experience', description: 'Official SoundCloud web interface.' },
    { id: 'minimal-listening', name: 'Minimal Listening', description: 'Hides right promotion rails and centers feed.' },
    { id: 'custom', name: 'Custom (Retune Studio)', description: 'Custom layout via Retune Studio.' }
  ],
  regions: [
    { id: 'header', label: 'Top Header', selectors: ['header.header', 'header'], dockable: ['default', 'top', 'hidden'] },
    { id: 'content', label: 'Stream / Track Stage', selectors: ['#content', 'main'], dockable: ['default'] },
    { id: 'play-controls', label: 'Play Controls', selectors: ['.playControls'], dockable: ['default', 'bottom', 'float'] }
  ],
  compatibilityNotes: 'Community adapter; standard HTML5 audio streams support Web Audio EQ and speed presets.'
};
