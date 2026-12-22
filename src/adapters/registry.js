'use strict';

const { buildCapabilityMatrix } = require('../core/capabilities');

const youtubeMusic = require('./youtube-music');
const youtube = require('./youtube');
const spotifyWeb = require('./spotify-web');
const appleMusic = require('./apple-music');
const soundcloud = require('./soundcloud');
const twitch = require('./twitch');
const xSocial = require('./x-social');
const instagramSocial = require('./instagram-social');
const genericWeb = require('./generic-web');

const ADAPTERS = new Map([
  [youtubeMusic.id, youtubeMusic],
  [youtube.id, youtube],
  [spotifyWeb.id, spotifyWeb],
  [appleMusic.id, appleMusic],
  [soundcloud.id, soundcloud],
  [twitch.id, twitch],
  [xSocial.id, xSocial],
  [instagramSocial.id, instagramSocial],
  [genericWeb.id, genericWeb]
]);

function getAdapter(adapterId) {
  return ADAPTERS.get(adapterId) || genericWeb;
}

function listAdapters() {
  return Array.from(ADAPTERS.values()).map((a) => JSON.parse(JSON.stringify(a)));
}

function getCapabilityMatrix() {
  return buildCapabilityMatrix(Array.from(ADAPTERS.values()));
}

module.exports = {
  getAdapter,
  listAdapters,
  getCapabilityMatrix
};
