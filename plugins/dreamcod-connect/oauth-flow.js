'use strict';

const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { validateServerBaseUrl } = require('../../src/plugins/playback-types');

let sdkPromise = null;

async function loadResonanceSdk() {
  if (!sdkPromise) {
    const sdkEntry = path.join(__dirname, 'vendor', 'resonance-sdk', 'dist', 'index.js');
    sdkPromise = import(pathToFileURL(sdkEntry).href);
  }
  return sdkPromise;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderCallbackHtml({ ok, title, message }) {
  const accent = ok ? '#00f3ff' : '#ff007f';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)} — Dreamcod Connect</title>
  <style>
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #05060b; color: #f4f9ff;
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    }
    .card {
      max-width: 440px; padding: 28px 30px; border-radius: 20px;
      background: rgba(14, 16, 26, 0.94); border: 1px solid ${accent};
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.75), 0 0 28px ${accent}33;
      text-align: center;
    }
    h1 { margin: 0 0 10px; font-size: 18px; letter-spacing: 0.06em; text-transform: uppercase; color: ${accent}; }
    p { margin: 0; font-size: 14px; line-height: 1.5; color: #cbd5e1; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
}

async function listenCallbackServer(preferredPorts = [43891, 43892, 43893, 43894, 43895], onRequest) {
  const safePorts = preferredPorts.filter((p) => Number.isInteger(p) && p >= 1024 && p !== 8080);

  for (const port of [...safePorts, 0]) {
    const server = http.createServer(onRequest);
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.removeListener('error', reject);
          resolve();
        });
      });
      const address = server.address();
      if (address && typeof address === 'object' && address.port !== 8080) {
        return { server, port: address.port };
      }
      await new Promise((r) => server.close(r));
    } catch {
      try {
        server.close();
      } catch {}
    }
  }
  throw new Error('Could not bind a local loopback callback port for Dreamcod OAuth.');
}

async function fetchAuthorizedIdentity({ baseUrl, clientId, tokens, fetchImpl }) {
  const sdk = await loadResonanceSdk();
  const client = new sdk.ResonanceClient({
    baseUrl,
    clientId,
    tokens,
    fetchImpl
  });
  return client.getMe();
}

/**
 * Starts a PKCE S256 browser authorization session using an ephemeral loopback callback.
 * Never embeds client secrets and never reads Dreamcod browser cookies.
 */
async function startPkceFlow({
  baseUrl,
  clientId,
  scopes,
  preferredPorts = [43891, 43892, 43893, 43894, 43895],
  openExternalUrl,
  fetchImpl = fetch,
  timeoutMs = 300_000
}) {
  const validBaseUrl = validateServerBaseUrl(baseUrl);
  if (!validBaseUrl) {
    throw new Error('Invalid Dreamcod server URL (port 8080 is reserved and private non-loopback HTTP is rejected).');
  }
  const cleanClientId = String(clientId || '').trim();
  if (!cleanClientId) {
    throw new Error('Dreamcod Application Client ID (dca_...) is required.');
  }
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new Error('Select at least one permission scope before connecting.');
  }

  const sdk = await loadResonanceSdk();
  const { codeVerifier, codeChallenge } = await sdk.createPkcePair();
  const expectedState = crypto.randomBytes(16).toString('hex');

  let resolveCb;
  let rejectCb;
  let settled = false;
  let timeoutHandle = null;

  const callbackPromise = new Promise((resolve, reject) => {
    resolveCb = resolve;
    rejectCb = reject;
  });

  const { server, port } = await listenCallbackServer(preferredPorts, (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (reqUrl.pathname !== '/callback') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    const error = reqUrl.searchParams.get('error');
    const errorDescription = reqUrl.searchParams.get('error_description');
    const code = reqUrl.searchParams.get('code');
    const state = reqUrl.searchParams.get('state');

    if (error) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderCallbackHtml({
          ok: false,
          title: 'Authorization Denied',
          message: errorDescription || 'Access was not granted. You can close this tab.'
        })
      );
      if (!settled) {
        settled = true;
        rejectCb(new Error(errorDescription || `Authorization failed (${error}).`));
      }
      return;
    }

    if (!code || state !== expectedState) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderCallbackHtml({
          ok: false,
          title: 'Invalid Callback',
          message: 'State verification failed or authorization code was missing.'
        })
      );
      if (!settled) {
        settled = true;
        rejectCb(new Error('OAuth callback state mismatch or missing authorization code.'));
      }
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      renderCallbackHtml({
        ok: true,
        title: 'Dreamcod Connected',
        message: 'Authorization succeeded. You may close this browser tab and return to YouTube Music Desktop.'
      })
    );
    if (!settled) {
      settled = true;
      resolveCb({ code });
    }
  });

  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const authorizeUrl = sdk.buildAuthorizeUrl({
    baseUrl: validBaseUrl,
    clientId: cleanClientId,
    redirectUri,
    scopes,
    codeChallenge,
    state: expectedState
  });

  const cleanupServer = () => {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
    try {
      server.close();
    } catch {}
  };

  timeoutHandle = setTimeout(() => {
    if (!settled) {
      settled = true;
      cleanupServer();
      rejectCb(new Error('Browser authorization timed out. Please try again.'));
    }
  }, timeoutMs);

  const cancel = () => {
    if (!settled) {
      settled = true;
      cleanupServer();
      rejectCb(new Error('Authorization cancelled.'));
    }
  };

  if (typeof openExternalUrl === 'function') {
    await Promise.resolve(openExternalUrl(authorizeUrl));
  }

  const waitForTokens = async () => {
    try {
      const { code } = await callbackPromise;
      const tokens = await sdk.exchangeAuthorizationCode({
        baseUrl: validBaseUrl,
        clientId: cleanClientId,
        code,
        redirectUri,
        codeVerifier,
        fetchImpl
      });
      const me = await fetchAuthorizedIdentity({
        baseUrl: validBaseUrl,
        clientId: cleanClientId,
        tokens,
        fetchImpl
      });
      return {
        baseUrl: validBaseUrl,
        clientId: cleanClientId,
        tokens: {
          ...tokens,
          actor: me.actor || tokens.actor,
          scope: Array.isArray(me.scopes) ? me.scopes.join(' ') : tokens.scope
        },
        actor: {
          ...(me.actor || {}),
          scopes: Array.isArray(me.scopes) ? me.scopes : scopes
        },
        me
      };
    } finally {
      cleanupServer();
    }
  };

  return {
    flow: 'pkce',
    authorizeUrl,
    redirectUri,
    cancel,
    waitForTokens
  };
}

/**
 * Starts an RFC 8628 Device Authorization Flow (zero loopback server required).
 */
async function startDeviceFlow({
  baseUrl,
  clientId,
  scopes,
  openExternalUrl,
  fetchImpl = fetch,
  timeoutMs = 600_000
}) {
  const validBaseUrl = validateServerBaseUrl(baseUrl);
  if (!validBaseUrl) {
    throw new Error('Invalid Dreamcod server URL (port 8080 is reserved and private non-loopback HTTP is rejected).');
  }
  const cleanClientId = String(clientId || '').trim();
  if (!cleanClientId) {
    throw new Error('Dreamcod Application Client ID (dca_...) is required.');
  }
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new Error('Select at least one permission scope before connecting.');
  }

  const sdk = await loadResonanceSdk();
  const device = await sdk.startDeviceAuthorization({
    baseUrl: validBaseUrl,
    clientId: cleanClientId,
    scopes,
    fetchImpl
  });

  if (typeof openExternalUrl === 'function' && device.verificationUriComplete) {
    await Promise.resolve(openExternalUrl(device.verificationUriComplete)).catch(() => {});
  }

  const controller = new AbortController();

  const waitForTokens = async () => {
    const tokens = await sdk.pollDeviceToken({
      baseUrl: validBaseUrl,
      clientId: cleanClientId,
      deviceCode: device.deviceCode,
      intervalSeconds: device.interval,
      timeoutMs,
      signal: controller.signal,
      fetchImpl
    });
    const me = await fetchAuthorizedIdentity({
      baseUrl: validBaseUrl,
      clientId: cleanClientId,
      tokens,
      fetchImpl
    });
    return {
      baseUrl: validBaseUrl,
      clientId: cleanClientId,
      tokens: {
        ...tokens,
        actor: me.actor || tokens.actor,
        scope: Array.isArray(me.scopes) ? me.scopes.join(' ') : tokens.scope
      },
      actor: {
        ...(me.actor || {}),
        scopes: Array.isArray(me.scopes) ? me.scopes : scopes
      },
      me
    };
  };

  return {
    flow: 'device',
    userCode: device.userCode,
    verificationUri: device.verificationUri,
    verificationUriComplete: device.verificationUriComplete,
    expiresIn: device.expiresIn,
    interval: device.interval,
    cancel: () => controller.abort(),
    waitForTokens
  };
}

module.exports = {
  loadResonanceSdk,
  startPkceFlow,
  startDeviceFlow,
  fetchAuthorizedIdentity
};
