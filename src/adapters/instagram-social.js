'use strict';

module.exports = {
  id: 'instagram-social',
  version: '1.0.0',
  name: 'Instagram',
  domain: 'social',
  supportTier: 'official',
  origins: ['https://www.instagram.com', 'https://instagram.com'],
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
      playbackState: false,
      trackMetadata: false,
      artwork: false,
      playbackControls: false,
      queueManagement: false,
      libraryNavigation: false,
      lyrics: false,
      audioProcessing: false,
      presence: false
    },
    social: {
      columnLayout: true,
      sidebarOrganization: true,
      densityControl: true,
      accessibilityFocus: true
    }
  },
  layoutPresets: [
    { id: 'original', name: 'Original Experience', description: 'Official Instagram web interface.' },
    { id: 'desktop-editorial', name: 'Desktop Editorial', description: 'Wide desktop grid framing with calm distraction-free background.' },
    { id: 'compact-focus', name: 'Compact Focus', description: 'Hides suggestions rail and centers the main feed.' },
    { id: 'custom', name: 'Custom (Retune Studio)', description: 'Custom layout via Retune Studio.' }
  ],
  regions: [
    { id: 'nav-rail', label: 'Navigation Rail', selectors: ['nav', 'div[role="navigation"]'], dockable: ['default', 'left', 'hidden'] },
    { id: 'main-feed', label: 'Main Feed', selectors: ['main[role="main"]', 'main'], dockable: ['default'] },
    { id: 'suggestions-rail', label: 'Suggestions Rail', selectors: ['aside'], dockable: ['default', 'right', 'hidden'] }
  ],
  compatibilityNotes: 'Non-media social adapter. Preserves official account controls without scraping private messages or feeds.'
};
