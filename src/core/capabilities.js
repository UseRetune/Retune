'use strict';

const CAPABILITY_SCHEMA_VERSION = 'retune.capability.v2';

const SUPPORT_TIERS = ['official', 'community', 'generic', 'experimental'];

const GENERAL_CAPABILITIES = [
  'lifecycle',
  'navigation',
  'regionDiscovery',
  'customCss',
  'scripts',
  'plugins',
  'shortcuts',
  'notifications',
  'responsiveLayout'
];

const MEDIA_CAPABILITIES = [
  'playbackState',
  'trackMetadata',
  'artwork',
  'playbackControls',
  'queueManagement',
  'libraryNavigation',
  'lyrics',
  'captions',
  'transcription',
  'audioProcessing',
  'resonanceAudio',
  'videoPlayback',
  'liveStream',
  'pictureInPicture',
  'miniPlayer',
  'protectedMediaExpected',
  'presence'
];

const SOCIAL_CAPABILITIES = [
  'columnLayout',
  'sidebarOrganization',
  'densityControl',
  'accessibilityFocus'
];

function hasCapability(target, group, capability) {
  if (!target || typeof target !== 'object') return false;
  const caps = target.capabilities || {};
  return Boolean(caps[group] && caps[group][capability] === true);
}

function buildCapabilityMatrix(adapters = []) {
  return adapters.map((adapter) => ({
    id: adapter.id,
    name: adapter.name,
    domain: adapter.domain || 'general',
    supportTier: adapter.supportTier || 'generic',
    origins: Array.isArray(adapter.origins) ? adapter.origins.slice() : [],
    capabilities: adapter.capabilities || {},
    notes: adapter.compatibilityNotes || ''
  }));
}

module.exports = {
  CAPABILITY_SCHEMA_VERSION,
  SUPPORT_TIERS,
  GENERAL_CAPABILITIES,
  MEDIA_CAPABILITIES,
  SOCIAL_CAPABILITIES,
  hasCapability,
  buildCapabilityMatrix
};
