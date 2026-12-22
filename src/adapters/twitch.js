'use strict';

module.exports = {
  id: 'twitch',
  version: '1.0.0',
  name: 'Twitch',
  domain: 'media',
  supportTier: 'community',
  origins: ['https://www.twitch.tv', 'https://twitch.tv'],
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
      resonanceAudio: false,
      videoPlayback: true,
      liveStream: true,
      pictureInPicture: true,
      miniPlayer: true,
      protectedMediaExpected: false,
      presence: true
    }
  },
  layoutPresets: [
    { id: 'original', name: 'Original Experience', description: 'Unmodified official Twitch web layout.' },
    { id: 'cinema-stream', name: 'Cinema Stream', description: 'Wide theater stream view with collapsed side navigation.' },
    { id: 'focus-stream', name: 'Focus Stream', description: 'Distraction-free live stream hiding chat and side chrome.' },
    { id: 'custom', name: 'Custom (Retune Studio)', description: 'Visual layout rules configured in Retune Studio.' }
  ],
  regions: [
    { id: 'top-nav', label: 'Top Navigation', selectors: ['nav.top-nav', '[data-a-target="top-nav-container"]'], dockable: ['default', 'top', 'hidden'] },
    { id: 'side-nav', label: 'Followed Channels Rail', selectors: ['.side-nav', '[data-a-target="side-nav-bar"]'], dockable: ['default', 'left', 'hidden'] },
    { id: 'video-player', label: 'Live Stream Player', selectors: ['.video-player', '[data-a-target="video-player"]'], dockable: ['default'] },
    { id: 'chat-rail', label: 'Stream Chat', selectors: ['.right-column', '[data-test-selector="chat-room-component-layout"]'], dockable: ['default', 'right', 'hidden'] }
  ],
  compatibilityNotes: 'Community live-stream adapter. Supports Web Audio EQ/dynamics, Mini Player, native PiP, and Watching Discord Rich Presence. Neural stem separation is disabled by default for live low-latency streams.'
};
