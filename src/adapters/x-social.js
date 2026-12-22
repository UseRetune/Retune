'use strict';

module.exports = {
  id: 'x-social',
  version: '1.0.0',
  name: 'X (Twitter)',
  domain: 'social',
  supportTier: 'official',
  origins: ['https://x.com', 'https://twitter.com'],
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
    { id: 'original', name: 'Original Experience', description: 'Official X web layout.' },
    { id: 'focused-feed', name: 'Focused Feed', description: 'Hides right-hand trends/promotions rail and centers timeline cleanly.' },
    { id: 'wide-desktop', name: 'Wide Desktop', description: 'Expands timeline reading width up to 840px for desktop monitors.' },
    { id: 'custom', name: 'Custom (Retune Studio)', description: 'Custom structural layout via Retune Studio.' }
  ],
  regions: [
    { id: 'left-nav', label: 'Navigation Rail', selectors: ['header[role="banner"]', 'nav[aria-label="Primary"]'], dockable: ['default', 'left', 'hidden'] },
    { id: 'timeline', label: 'Primary Timeline', selectors: ['main[role="main"]', '[data-testid="primaryColumn"]'], dockable: ['default'] },
    { id: 'right-sidebar', label: 'Trends & Search Rail', selectors: ['[data-testid="sidebarColumn"]', 'aside'], dockable: ['default', 'right', 'hidden'] }
  ],
  compatibilityNotes: 'Non-media social adapter. Presence broadcasting is locked off by default to preserve privacy.'
};
