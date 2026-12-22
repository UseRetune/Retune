import { ResonanceAuthError, ResonanceError, ResonanceRateLimitError, ResonanceRevokedError, } from "./errors.js";
function toBase64Url(bytes) {
    if (typeof Buffer !== "undefined") {
        return Buffer.from(bytes).toString("base64url");
    }
    let bin = "";
    for (const b of bytes)
        bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function getCrypto() {
    if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.subtle) {
        return globalThis.crypto;
    }
    throw new Error("Web Crypto API is required for PKCE generation.");
}
export async function createPkcePair() {
    const c = getCrypto();
    const random = new Uint8Array(32);
    c.getRandomValues(random);
    const codeVerifier = toBase64Url(random);
    const digest = await c.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
    const codeChallenge = toBase64Url(new Uint8Array(digest));
    return {
        codeVerifier,
        codeChallenge,
        codeChallengeMethod: "S256",
    };
}
export function buildAuthorizeUrl(params) {
    const url = new URL("/oauth/authorize", params.baseUrl);
    url.searchParams.set("client_id", params.clientId);
    url.searchParams.set("redirect_uri", params.redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", params.scopes.join(" "));
    url.searchParams.set("code_challenge", params.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    if (params.state)
        url.searchParams.set("state", params.state);
    return url.toString();
}
export async function parseErrorResponse(response, fallbackMessage) {
    const body = (await response.json().catch(() => ({})));
    const msg = (typeof body.error_description === "string" && body.error_description) ||
        (typeof body.message === "string" && body.message) ||
        fallbackMessage;
    const code = typeof body.error === "string" ? body.error : `http_${response.status}`;
    if (response.status === 429) {
        const retryAfter = Number(response.headers.get("retry-after") || "5");
        throw new ResonanceRateLimitError(msg, Number.isFinite(retryAfter) ? retryAfter : 5);
    }
    if (response.status === 401 || code === "token_reused" || code === "access_denied") {
        if (code === "token_reused" || /revoked/i.test(msg)) {
            throw new ResonanceRevokedError(msg);
        }
        throw new ResonanceAuthError(msg, response.status, code);
    }
    throw new ResonanceError(msg, response.status, code);
}
function mapTokenResponse(data, nowMs = Date.now()) {
    const expiresIn = typeof data.expiresIn === "number" && data.expiresIn > 0
        ? data.expiresIn
        : 7200;
    return {
        accessToken: String(data.accessToken),
        refreshToken: typeof data.refreshToken === "string" ? data.refreshToken : undefined,
        expiresAtMs: nowMs + expiresIn * 1000,
        scope: typeof data.scope === "string" ? data.scope : undefined,
        wsUrl: typeof data.wsUrl === "string" ? data.wsUrl : undefined,
        actor: data.actor && typeof data.actor === "object"
            ? data.actor
            : undefined,
    };
}
export async function exchangeAuthorizationCode(params) {
    const doFetch = params.fetchImpl ?? fetch;
    const response = await doFetch(new URL("/api/v1/oauth/token", params.baseUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            grantType: "authorization_code",
            clientId: params.clientId,
            ...(params.clientSecret ? { clientSecret: params.clientSecret } : {}),
            code: params.code,
            redirectUri: params.redirectUri,
            codeVerifier: params.codeVerifier,
        }),
    });
    if (!response.ok) {
        await parseErrorResponse(response, "Authorization code exchange failed.");
    }
    const data = (await response.json());
    return mapTokenResponse(data);
}
export async function startDeviceAuthorization(params) {
    const doFetch = params.fetchImpl ?? fetch;
    const response = await doFetch(new URL("/api/v1/oauth/device/code", params.baseUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            clientId: params.clientId,
            scopes: params.scopes,
        }),
    });
    if (!response.ok) {
        await parseErrorResponse(response, "Could not start device authorization.");
    }
    return (await response.json());
}
export async function pollDeviceToken(params) {
    const doFetch = params.fetchImpl ?? fetch;
    let intervalMs = Math.max(1000, (params.intervalSeconds ?? 5) * 1000);
    const deadline = Date.now() + (params.timeoutMs ?? 600000);
    while (Date.now() < deadline) {
        if (params.signal?.aborted) {
            throw new ResonanceError("Device authorization cancelled.", 499, "aborted");
        }
        const response = await doFetch(new URL("/api/v1/oauth/token", params.baseUrl), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                grantType: "device_code",
                clientId: params.clientId,
                ...(params.clientSecret ? { clientSecret: params.clientSecret } : {}),
                deviceCode: params.deviceCode,
            }),
            signal: params.signal,
        });
        if (response.ok) {
            const data = (await response.json());
            return mapTokenResponse(data);
        }
        const body = (await response.json().catch(() => ({})));
        const code = typeof body.error === "string" ? body.error : "";
        if (code === "authorization_pending") {
            await new Promise((r) => setTimeout(r, intervalMs));
            continue;
        }
        if (code === "slow_down") {
            intervalMs += 2000;
            await new Promise((r) => setTimeout(r, intervalMs));
            continue;
        }
        const msg = (typeof body.error_description === "string" && body.error_description) ||
            (typeof body.message === "string" && body.message) ||
            "Device authorization failed.";
        if (code === "access_denied") {
            throw new ResonanceAuthError(msg, response.status, code);
        }
        throw new ResonanceError(msg, response.status, code || "device_error");
    }
    throw new ResonanceError("Device authorization timed out.", 408, "expired_token");
}
export async function refreshAccessToken(params) {
    const doFetch = params.fetchImpl ?? fetch;
    const response = await doFetch(new URL("/api/v1/oauth/token", params.baseUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            grantType: "refresh_token",
            clientId: params.clientId,
            ...(params.clientSecret ? { clientSecret: params.clientSecret } : {}),
            refreshToken: params.refreshToken,
        }),
    });
    if (!response.ok) {
        await parseErrorResponse(response, "Token refresh failed.");
    }
    const data = (await response.json());
    return mapTokenResponse(data);
}
export async function revokeToken(params) {
    const doFetch = params.fetchImpl ?? fetch;
    const response = await doFetch(new URL("/api/v1/oauth/revoke", params.baseUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: params.token }),
    });
    if (!response.ok) {
        await parseErrorResponse(response, "Token revocation failed.");
    }
    return (await response.json());
}
