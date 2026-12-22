'use strict';

module.exports = {
  id: 'generic-web',
  version: '1.0.0',
  name: 'Generic Web Application',
  domain: 'general',
  supportTier: 'generic',
  origins: [],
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
      audioProcessing: true,
      presence: false
    }
  },
  layoutPresets: [
    { id: 'original', name: 'Original Experience', description: 'Unmodified site layout.' },
    { id: 'focused-feed', name: 'Focused Reading', description: 'Centers <main> and softens secondary <aside> panels.' },
    { id: 'custom', name: 'Custom (Retune Studio)', description: 'Element Picker & Studio overrides.' }
  ],
  regions: [
    { id: 'header', label: 'Header / Banner', selectors: ['header', '[role="banner"]'], dockable: ['default', 'top', 'hidden'] },
    { id: 'nav', label: 'Navigation', selectors: ['nav', '[role="navigation"]'], dockable: ['default', 'left', 'hidden'] },
    { id: 'main', label: 'Main Content', selectors: ['main', '[role="main"]', '#main', '#content'], dockable: ['default'] },
    { id: 'aside', label: 'Sidebar / Complementary', selectors: ['aside', '[role="complementary"]'], dockable: ['default', 'right', 'hidden'] },
    { id: 'footer', label: 'Footer', selectors: ['footer', '[role="contentinfo"]'], dockable: ['default', 'bottom', 'hidden'] }
  ],
  compatibilityNotes: 'Universal fallback adapter for user-defined Bring-Your-Own-Web applications using semantic ARIA/HTML5 landmarks and Retune Studio Element Picker.'
};
