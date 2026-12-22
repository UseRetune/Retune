'use strict';

module.exports = {
  id: 'youtube',
  version: '2.0.0',
  name: 'YouTube',
  domain: 'media',
  supportTier: 'official',
  origins: ['https://www.youtube.com', 'https://youtube.com', 'https://m.youtube.com'],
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
      captions: true,
      transcription: true,
      audioProcessing: true,
      resonanceAudio: true,
      videoPlayback: true,
      liveStream: true,
      pictureInPicture: true,
      miniPlayer: true,
      protectedMediaExpected: false,
      presence: true
    }
  },
  layoutPresets: [
    { id: 'signature-video', name: 'Signature Video', description: 'Refined daily-use YouTube Canvas with floating masthead, crisp 16:9 grids, and calm Up Next rail.' },
    { id: 'cinema', name: 'Cinema', description: 'Full-bleed theater video canvas with auto-receding chrome and dimmed context.' },
    { id: 'focus', name: 'Focus', description: 'Distraction-free centered viewing hiding Up Next recommendations and Shorts shelves.' },
    { id: 'studio', name: 'Studio', description: 'Split video + docked Transcript/Lyrics, Audio/Dialogue, and Visualizer workspace.' },
    { id: 'gallery', name: 'Gallery', description: 'Editorial discovery grid with sculpted lead hero video and spacious 16:9 cards.' },
    { id: 'original', name: 'Original Experience', description: 'Unmodified official YouTube web layout.' },
    { id: 'custom', name: 'Custom (Retune Studio)', description: 'Visual layout rules configured in Retune Studio.' }
  ],
  regions: [
    { id: 'masthead', label: 'Top Masthead', selectors: ['ytd-masthead', '#masthead-container'], dockable: ['default', 'top', 'hidden'] },
    { id: 'guide', label: 'Navigation Drawer', selectors: ['tp-yt-app-drawer#guide', '#guide-inner-content'], dockable: ['default', 'left', 'hidden'] },
    { id: 'primary-player', label: 'Video Player', selectors: ['#player', 'ytd-player'], dockable: ['default'] },
    { id: 'watch-metadata', label: 'Title & Description', selectors: ['ytd-watch-metadata', '#below #title'], dockable: ['default', 'hidden'] },
    { id: 'recommendations', label: 'Related / Up Next', selectors: ['#secondary', 'ytd-watch-next-secondary-results-renderer'], dockable: ['default', 'right', 'hidden'] },
    { id: 'comments', label: 'Comments', selectors: ['#comments', 'ytd-comments'], dockable: ['default', 'hidden'] },
    { id: 'studio-panel', label: 'Retune Video Studio', selectors: ['#retune-yt-studio-panel'], dockable: ['default', 'right', 'hidden'] }
  ],
  compatibilityNotes: 'First-class OMNIVERSE video adapter. Supports 5 video layouts, native fullscreen, Dialogue/Audio DSP, opt-in Resonance Live neural audio, official captions, LRCLIB music lyrics, local Whisper transcription, Mini Player, PiP, and Watching Discord Rich Presence.'
};
