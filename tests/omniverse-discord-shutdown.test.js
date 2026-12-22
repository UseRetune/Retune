'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const EventEmitter = require('node:events');
const {
  DiscordPresenceRouter,
  IPC_OPCODES,
  DISCORD_ACTIVITY_TYPE,
  decodeDiscordIpcFrames,
  formatDiscordActivityForClient
} = require('../src/core/discord-presence-router');

class MockIpcSocket extends EventEmitter {
  constructor(failWrite = false) {
    super();
    this.failWrite = failWrite;
    this.writes = [];
    this.ended = false;
    this.destroyed = false;
    this.writable = true;
    this.writableEnded = false;
  }
  write(buf, cb) {
    if (this.failWrite) {
      const err = new Error('write EPIPE');
      err.code = 'EPIPE';
      if (cb) cb(err);
      return false;
    }
    this.writes.push(Buffer.from(buf));
    if (cb) cb(null);
    return true;
  }
  end() {
    this.ended = true;
    this.writableEnded = true;
    this.emit('finish');
    this.emit('close');
  }
  destroy() {
    this.destroyed = true;
    this.writable = false;
    this.emit('close');
  }
}

test('OMNIVERSE Discord: shutdownGracefully sends SET_ACTIVITY(null) + CLOSE and blocks late publish', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-disc-shut-'));
  try {
    const sock = new MockIpcSocket(false);
    const router = new DiscordPresenceRouter(dir, {
      pipeScanner: async (pipeId) =>
        pipeId === 0
          ? { sock, apiEndpoint: 'https://discord.com/api', user: { username: 'tester', id: '1' }, pipeId }
          : null
    });
    await router.discoverAndConnect();
    assert.equal(router.clients.size, 1);
    router.publishActivity({ appId: 'youtube', title: 'Test Video', artist: 'Creator', isPlaying: true, duration: 120, currentTime: 10 }, true);

    await router.shutdownGracefully(300);

    const joined = Buffer.concat(sock.writes);
    const { frames } = decodeDiscordIpcFrames(joined);
    assert.equal(frames.length >= 3, true);
    const clearFrame = frames[frames.length - 2];
    const closeFrame = frames[frames.length - 1];
    assert.equal(clearFrame.op, IPC_OPCODES.FRAME);
    assert.equal(clearFrame.data.cmd, 'SET_ACTIVITY');
    assert.equal(clearFrame.data.args.activity, null);
    assert.equal(closeFrame.op, IPC_OPCODES.CLOSE);
    assert.equal(sock.ended, true);
    assert.equal(router.clients.size, 0);

    const after = router.publishActivity({ appId: 'youtube', title: 'Late', isPlaying: true }, true);
    assert.equal(after.sentCount, 0);
    assert.equal(after.destroying, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OMNIVERSE Discord: shutdownGracefully survives EPIPE sockets without throwing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retune-disc-epipe-'));
  try {
    const sock = new MockIpcSocket(true);
    const router = new DiscordPresenceRouter(dir, {
      pipeScanner: async (pipeId) =>
        pipeId === 0
          ? { sock, apiEndpoint: 'https://canary.discord.com/api', user: { username: 'canary', id: '2' }, pipeId }
          : null
    });
    await router.discoverAndConnect();
    const res = await router.shutdownGracefully(200);
    assert.equal(res.ok, true);
    assert.equal(router.clients.size, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OMNIVERSE Discord: activity formatter handles YouTube video, Twitch live, and YTM music distinctly', () => {
  const yt = formatDiscordActivityForClient({
    appId: 'youtube',
    providerName: 'YouTube',
    title: 'Keynote 2026',
    artist: 'TechChannel',
    isPlaying: true,
    duration: 300,
    currentTime: 30,
    trackUrl: 'https://www.youtube.com/watch?v=abc12345678'
  });
  assert.equal(yt.type, DISCORD_ACTIVITY_TYPE.WATCHING);
  assert.equal(yt.buttons[0].label, 'Watch on YouTube');
  assert.ok(yt.timestamps.end > yt.timestamps.start);

  const tw = formatDiscordActivityForClient({
    appId: 'twitch',
    providerName: 'Twitch',
    title: 'Speedrun Practice',
    artist: 'Runner',
    isLive: true,
    isPlaying: true,
    trackUrl: 'https://www.twitch.tv/runner'
  });
  assert.equal(tw.type, DISCORD_ACTIVITY_TYPE.WATCHING);
  assert.equal(tw.state, 'LIVE · Runner');
  assert.ok(tw.timestamps.start > 0);
  assert.equal(tw.timestamps.end, undefined);
  assert.equal(tw.buttons[0].label, 'Watch on Twitch');

  const ytm = formatDiscordActivityForClient({
    appId: 'youtube-music',
    providerName: 'YouTube Music',
    title: 'Track One',
    artist: 'Band',
    isPlaying: true,
    duration: 180,
    currentTime: 20,
    trackUrl: 'https://music.youtube.com/watch?v=xyz12345678'
  });
  assert.equal(ytm.type, DISCORD_ACTIVITY_TYPE.LISTENING);
  assert.equal(ytm.buttons[0].label, 'Open in YouTube Music');
});
