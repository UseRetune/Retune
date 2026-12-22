/**
 * Retune Integrated Video Bridge (src/runtime/retune-video-bridge.js)
 *
 * Streams ONLY the video track from the authoritative guest `<video>` element to the
 * Retune Mini Player over a local in-process WebRTC loopback (or bounded 24fps canvas
 * fallback when WebRTC is blocked by provider policy).
 *
 * Guarantees:
 * - Zero second provider playback stream
 * - Zero audio track attached (Audio DSP remains exclusively in this tab)
 * - Honest DRM/EME (`video.mediaKeys`) & audio-only reporting; zero DRM circumvention
 */
(() => {
  'use strict';

  if (window.__retuneVideoBridge && window.__retuneVideoBridge.version >= 1) {
    return;
  }

  let pc = null;
  let active = false;
  let activeSessionId = '';
  let fallbackTimer = null;
  let watchTimer = null;
  let frameCanvas = null;
  let frameCtx = null;
  let lastReportedKey = '';
  let trackedVideo = null;
  let trackStopped = false;

  function findVideo() {
    const preferred = [
      document.querySelector('#movie_player video.html5-main-video'),
      document.querySelector('#movie_player video'),
      document.querySelector('ytmusic-player video')
    ].filter((v) => v && v.id !== 'rt-stage-video' && v.id !== 'rt-scene-video');
    if (preferred.length > 0) {
      return preferred.find((v) => v.videoWidth > 0 && v.videoHeight > 0 && !v.ended) || preferred[0];
    }
    const videos = Array.from(document.querySelectorAll('video')).filter(
      (v) => v.id !== 'rt-stage-video' && v.id !== 'rt-scene-video' && !v.closest('#retune-aether-scene-root')
    );
    if (videos.length === 0) return null;
    return videos.find((v) => v.videoWidth > 0 && v.videoHeight > 0 && !v.ended) || videos[0];
  }

  function detectVideoCapability() {
    const video = findVideo();
    const sessSnap = window.__retuneMediaSession?.getSnapshot?.() || null;
    if (!video) {
      return {
        state: 'unavailable',
        videoState: 'video-presentation-unavailable',
        hasVideo: false,
        width: 0,
        height: 0,
        reason: 'No video surface present in the active application.'
      };
    }
    if (video.mediaKeys) {
      return {
        state: 'drm-protected',
        videoState: 'video-protected',
        hasVideo: false,
        drmProtected: true,
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
        reason: 'Protected DRM video cannot be mirrored directly. Use Native Picture-in-Picture.'
      };
    }
    const vw = Number(video.videoWidth) || 0;
    const vh = Number(video.videoHeight) || 0;
    if (vw === 0 || vh === 0 || video.readyState < 1) {
      const providerClaimsVideo = sessSnap?.mediaVariant === 'video' || Boolean(document.querySelector('ytmusic-player[video-mode]'));
      if (providerClaimsVideo) {
        return {
          state: video.readyState < 2 ? 'loading' : 'unavailable',
          videoState: video.readyState < 2 ? 'video-loading' : 'video-presentation-unavailable',
          hasVideo: false,
          width: vw,
          height: vh,
          reason: video.readyState < 2 ? 'Music video stream is loading.' : 'Video stream active in provider but mirror dimensions are unavailable.'
        };
      }
      return {
        state: 'audio-only',
        videoState: 'audio-only',
        hasVideo: false,
        width: 0,
        height: 0,
        reason: 'Audio-only track or no active video dimensions.'
      };
    }
    return {
      state: 'ready',
      videoState: 'video-available',
      hasVideo: true,
      drmProtected: false,
      width: vw,
      height: vh,
      paused: Boolean(video.paused),
      transport: 'webrtc',
      reason: ''
    };
  }

  function reportStatus(override = null) {
    const cap = override || detectVideoCapability();
    const key = `${cap.state}|${cap.transport || ''}|${cap.width}x${cap.height}|${cap.paused ? 1 : 0}|${cap.reason || ''}`;
    if (key === lastReportedKey) return cap;
    lastReportedKey = key;
    window.retuneApp?.reportMiniVideoStatus?.({
      ...cap,
      sessionId: activeSessionId,
      updatedAt: Date.now()
    });
    return cap;
  }

  function stopFallbackFrames() {
    if (fallbackTimer) {
      clearInterval(fallbackTimer);
      fallbackTimer = null;
    }
  }

  function isLocalHostCandidate(cand) {
    const line = String(cand?.candidate || cand || '');
    if (!line) return false;
    return /\btyp host\b/i.test(line) && !/\btyp (srflx|prflx|relay)\b/i.test(line);
  }

  function startFallbackFrames(sessionId) {
    stopFallbackFrames();
    const cap = detectVideoCapability();
    if (!cap.hasVideo) {
      reportStatus(cap);
      return;
    }
    const video = findVideo();
    if (!video) return;
    if (!frameCanvas) {
      frameCanvas = document.createElement('canvas');
      frameCtx = frameCanvas.getContext('2d', { alpha: false });
    }
    if (!frameCtx) return;

    reportStatus({ ...cap, state: 'streaming', transport: 'canvas' });

    fallbackTimer = setInterval(() => {
      if (!active || activeSessionId !== sessionId) {
        stopFallbackFrames();
        return;
      }
      const v = findVideo();
      if (!v || v.mediaKeys || v.videoWidth === 0 || v.videoHeight === 0) {
        stopFallbackFrames();
        reportStatus();
        return;
      }
      if (v.paused && lastReportedKey.includes('paused:1')) return;
      const maxW = 640;
      const scale = Math.min(1, maxW / Math.max(1, v.videoWidth));
      const cw = Math.max(160, Math.round(v.videoWidth * scale));
      const ch = Math.max(90, Math.round(v.videoHeight * scale));
      if (frameCanvas.width !== cw || frameCanvas.height !== ch) {
        frameCanvas.width = cw;
        frameCanvas.height = ch;
      }
      try {
        frameCtx.drawImage(v, 0, 0, cw, ch);
        const dataUrl = frameCanvas.toDataURL('image/webp', 0.72);
        window.retuneApp?.sendMiniVideoSignal?.({
          type: 'frame',
          sessionId,
          width: cw,
          height: ch,
          dataUrl
        });
      } catch {
        stopFallbackFrames();
        reportStatus({
          state: 'drm-protected',
          hasVideo: false,
          drmProtected: true,
          width: v.videoWidth || 0,
          height: v.videoHeight || 0,
          reason: 'Provider video surface blocks frame capture. Use Native Picture-in-Picture.'
        });
      }
    }, 42);
  }

  function teardownPeer() {
    stopFallbackFrames();
    if (pc) {
      try {
        pc.getSenders?.().forEach((s) => {
          try {
            s.track?.stop?.();
          } catch {
            // ignore
          }
        });
        pc.close();
      } catch {
        // ignore
      }
      pc = null;
    }
  }

  async function startStream(opts = {}) {
    activeSessionId = String(opts.sessionId || `${Date.now()}`);
    active = true;
    trackStopped = false;
    lastReportedKey = '';
    teardownPeer();

    const cap = detectVideoCapability();
    if (!cap.hasVideo) {
      reportStatus(cap);
      ensureWatcher();
      return cap;
    }

    const video = findVideo();
    trackedVideo = video;
    const captureFn = video.captureStream || video.mozCaptureStream;
    if (typeof captureFn !== 'function' || typeof RTCPeerConnection !== 'function') {
      startFallbackFrames(activeSessionId);
      ensureWatcher();
      return reportStatus();
    }

    let rawStream = null;
    let videoTrack = null;
    try {
      rawStream = captureFn.call(video, 30);
      const videoTracks = rawStream ? rawStream.getVideoTracks() : [];
      // Stop any captured audio tracks immediately: NEVER duplicate audio or create second AudioContext
      if (rawStream && typeof rawStream.getAudioTracks === 'function') {
        rawStream.getAudioTracks().forEach((at) => {
          try {
            at.stop();
          } catch {
            // ignore
          }
        });
      }
      videoTrack = videoTracks[0] || null;
    } catch {
      videoTrack = null;
    }

    if (!videoTrack) {
      startFallbackFrames(activeSessionId);
      ensureWatcher();
      return reportStatus();
    }

    const sessionId = activeSessionId;
    try {
      pc = new RTCPeerConnection({ iceServers: [] });
      // Explicitly attach ONLY videoTrack (no audio)
      pc.addTrack(videoTrack, new MediaStream([videoTrack]));

      const fallbackGuard = setTimeout(() => {
        if (active && activeSessionId === sessionId && pc && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
          teardownPeer();
          startFallbackFrames(sessionId);
        }
      }, 2200);

      pc.onicecandidate = (ev) => {
        if (!active || activeSessionId !== sessionId) return;
        if (ev.candidate) {
          const serialized = ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate;
          if (!isLocalHostCandidate(serialized)) return;
          window.retuneApp?.sendMiniVideoSignal?.({
            type: 'ice',
            sessionId,
            candidate: serialized
          });
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (!pc || activeSessionId !== sessionId) return;
        const st = pc.iceConnectionState;
        if (st === 'connected' || st === 'completed') {
          clearTimeout(fallbackGuard);
          reportStatus({
            state: 'streaming',
            hasVideo: true,
            width: video.videoWidth || 0,
            height: video.videoHeight || 0,
            paused: Boolean(video.paused),
            transport: 'webrtc'
          });
        } else if (st === 'failed' || st === 'disconnected') {
          clearTimeout(fallbackGuard);
          teardownPeer();
          if (active && activeSessionId === sessionId) {
            startFallbackFrames(sessionId);
          }
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      window.retuneApp?.sendMiniVideoSignal?.({
        type: 'offer',
        sessionId,
        sdp: offer.sdp,
        width: video.videoWidth || 0,
        height: video.videoHeight || 0
      });
    } catch {
      teardownPeer();
      startFallbackFrames(sessionId);
    }

    ensureWatcher();
    return reportStatus();
  }

  async function handleSignal(msg) {
    if (!active || !pc || !msg || msg.sessionId !== activeSessionId) return;
    try {
      if (msg.type === 'answer' && msg.sdp) {
        await pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
      } else if (msg.type === 'ice' && msg.candidate) {
        if (!isLocalHostCandidate(msg.candidate)) return;
        await pc.addIceCandidate(msg.candidate);
      }
    } catch {
      if (active) {
        const sid = activeSessionId;
        teardownPeer();
        startFallbackFrames(sid);
      }
    }
  }

  function ensureWatcher() {
    if (watchTimer) return;
    watchTimer = setInterval(() => {
      if (!active) {
        stopStream();
        return;
      }
      const v = findVideo();
      const cap = detectVideoCapability();
      if (v !== trackedVideo) {
        trackedVideo = v;
        if (cap.hasVideo) {
          startStream({ sessionId: `${Date.now()}` });
          return;
        }
      }
      if (!cap.hasVideo) {
        teardownPeer();
        reportStatus(cap);
      } else if (!pc && !fallbackTimer && !trackStopped) {
        startStream({ sessionId: `${Date.now()}` });
      }
    }, 900);
  }

  function stopStream() {
    active = false;
    trackStopped = true;
    activeSessionId = '';
    lastReportedKey = '';
    if (watchTimer) {
      clearInterval(watchTimer);
      watchTimer = null;
    }
    teardownPeer();
    trackedVideo = null;
  }

  window.addEventListener('beforeunload', stopStream);

  window.__retuneVideoBridge = {
    version: 1,
    startStream,
    stopStream,
    handleSignal,
    getVideoStatus: detectVideoCapability
  };
})();
