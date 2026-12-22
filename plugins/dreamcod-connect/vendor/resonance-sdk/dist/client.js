import { parseErrorResponse, refreshAccessToken, revokeToken, } from "./auth.js";
import { ResonanceAuthError, ResonanceRevokedError } from "./errors.js";
import { ResonanceRealtimeSession } from "./ws.js";
export class ResonanceClient {
    options;
    tokens;
    refreshInFlight = null;
    realtime = null;
    sequence = 0;
    sessionKey;
    defaultTtlSeconds;
    fetchImpl;
    constructor(options) {
        this.options = options;
        this.tokens = options.tokens ? { ...options.tokens } : null;
        this.sessionKey = options.sessionKey ?? "default";
        this.defaultTtlSeconds = options.defaultTtlSeconds ?? 75;
        this.fetchImpl = options.fetchImpl ?? fetch;
    }
    get currentTokens() {
        return this.tokens ? { ...this.tokens } : null;
    }
    setTokens(tokens) {
        this.tokens = tokens ? { ...tokens } : null;
    }
    async ensureAccessToken(forceRefresh = false) {
        if (!this.tokens) {
            throw new ResonanceAuthError("No Resonance tokens configured.");
        }
        const needsRefresh = forceRefresh || Date.now() >= this.tokens.expiresAtMs - 30000;
        if (!needsRefresh) {
            return this.tokens.accessToken;
        }
        if (!this.tokens.refreshToken) {
            if (forceRefresh || Date.now() >= this.tokens.expiresAtMs) {
                throw new ResonanceAuthError("Access token expired and no refresh token is available.");
            }
            return this.tokens.accessToken;
        }
        if (!this.refreshInFlight) {
            const refreshToken = this.tokens.refreshToken;
            this.refreshInFlight = refreshAccessToken({
                baseUrl: this.options.baseUrl,
                clientId: this.options.clientId,
                clientSecret: this.options.clientSecret,
                refreshToken,
                fetchImpl: this.fetchImpl,
            })
                .then(async (nextTokens) => {
                this.tokens = nextTokens;
                await this.options.onTokensUpdated?.(nextTokens);
                return nextTokens;
            })
                .catch(async (err) => {
                if (err instanceof ResonanceRevokedError) {
                    await this.options.onRevoked?.(err.message);
                }
                throw err;
            })
                .finally(() => {
                this.refreshInFlight = null;
            });
        }
        const fresh = await this.refreshInFlight;
        return fresh.accessToken;
    }
    async authedFetch(path, init = {}, retried = false) {
        const token = await this.ensureAccessToken(false);
        const headers = new Headers(init.headers);
        headers.set("Authorization", `Bearer ${token}`);
        if (init.body && !headers.has("Content-Type")) {
            headers.set("Content-Type", "application/json");
        }
        const response = await this.fetchImpl(new URL(path, this.options.baseUrl), {
            ...init,
            headers,
        });
        if (response.status === 401 && !retried && this.tokens?.refreshToken) {
            await this.ensureAccessToken(true);
            return this.authedFetch(path, init, true);
        }
        if (!response.ok) {
            await parseErrorResponse(response, `Request to ${path} failed.`);
        }
        return (await response.json());
    }
    async getMe() {
        return this.authedFetch("/api/v1/activity/me", { method: "GET" });
    }
    async connectRealtime() {
        if (!this.realtime) {
            this.realtime = new ResonanceRealtimeSession(async () => {
                const data = await this.authedFetch("/api/v1/activity/ws-ticket", { method: "POST" });
                return { ticket: data.ticket, wsUrl: data.wsUrl };
            }, {
                webSocketFactory: this.options.webSocketFactory,
                onStateChange: this.options.onRealtimeStateChange,
                onRevoked: this.options.onRevoked,
            });
        }
        if (this.realtime.connectionState !== "connected") {
            await this.realtime.connect();
        }
        return this.realtime;
    }
    disconnectRealtime() {
        this.realtime?.close();
        this.realtime = null;
    }
    async publishActivity(payload, options = {}) {
        const key = options.sessionKey ?? this.sessionKey;
        const enriched = {
            ...payload,
            sequence: payload.sequence ?? ++this.sequence,
            ttlSeconds: payload.ttlSeconds ?? this.defaultTtlSeconds,
        };
        if (options.preferWebSocket !== false &&
            this.realtime?.connectionState === "connected") {
            return this.realtime.publish(key, enriched);
        }
        return this.authedFetch(`/api/v1/activity/sessions/${encodeURIComponent(key)}`, {
            method: "PUT",
            body: JSON.stringify(enriched),
        });
    }
    async heartbeatActivity(options = {}) {
        const key = options.sessionKey ?? this.sessionKey;
        const body = {
            sequence: ++this.sequence,
            ttlSeconds: options.ttlSeconds ?? this.defaultTtlSeconds,
            ...(options.playback ? { playback: options.playback } : {}),
        };
        if (options.preferWebSocket !== false &&
            this.realtime?.connectionState === "connected") {
            return this.realtime.heartbeat(key, body);
        }
        return this.authedFetch(`/api/v1/activity/sessions/${encodeURIComponent(key)}/heartbeat`, {
            method: "POST",
            body: JSON.stringify(body),
        });
    }
    async clearActivity(sessionKey = this.sessionKey) {
        if (this.realtime?.connectionState === "connected") {
            return this.realtime.clear(sessionKey);
        }
        return this.authedFetch(`/api/v1/activity/sessions/${encodeURIComponent(sessionKey)}`, { method: "DELETE" });
    }
    async publishMusic(track, options = {}) {
        const status = track.status ?? "playing";
        const nowMs = Date.now();
        const activityPayload = {
            activityType: "listening",
            title: track.title,
            subtitle: track.artist,
            ...(track.album ? { album: track.album } : {}),
            providerName: track.providerName ?? "YouTube Music",
            providerId: track.providerId ?? "youtube-music",
            ...(track.artworkUrl ? { artwork: { url: track.artworkUrl, alt: track.title } } : {}),
            playback: {
                status,
                ...(track.durationMs !== undefined ? { durationMs: track.durationMs } : {}),
                ...(track.positionMs !== undefined ? { positionMs: track.positionMs } : {}),
                startedAtMs: track.startedAtMs ?? (status === "playing" ? nowMs : undefined),
                ...(status === "paused"
                    ? { pausedAtMs: track.pausedAtMs ?? nowMs }
                    : {}),
            },
            ...(track.listenUrl
                ? { links: [{ label: "Listen", url: track.listenUrl }] }
                : {}),
            ttlSeconds: track.ttlSeconds ?? this.defaultTtlSeconds,
            syncMusicWidget: options.syncWidget ?? true,
        };
        return this.publishActivity(activityPayload, {
            sessionKey: track.sessionKey ?? this.sessionKey,
            preferWebSocket: options.preferWebSocket,
        });
    }
    async pauseMusic(track, positionMs) {
        return this.publishMusic({
            ...track,
            status: "paused",
            positionMs,
            pausedAtMs: Date.now(),
        });
    }
    async resumeMusic(track, positionMs) {
        return this.publishMusic({
            ...track,
            status: "playing",
            positionMs,
            startedAtMs: Date.now() - Math.max(0, positionMs),
        });
    }
    async seekMusic(track, positionMs) {
        return this.publishMusic({
            ...track,
            positionMs,
            startedAtMs: track.status === "paused"
                ? track.startedAtMs
                : Date.now() - Math.max(0, positionMs),
        });
    }
    async stopMusic(sessionKey = this.sessionKey) {
        return this.clearActivity(sessionKey);
    }
    async updateMusicWidget(track) {
        return this.authedFetch("/api/v1/activity/music-widget", {
            method: "PUT",
            body: JSON.stringify(track),
        });
    }
    async clearMusicWidgetLive() {
        return this.authedFetch("/api/v1/activity/music-widget/live", {
            method: "DELETE",
        });
    }
    async revokeSelf() {
        this.disconnectRealtime();
        const token = this.tokens?.refreshToken || this.tokens?.accessToken;
        if (!token)
            return { revoked: false };
        const result = await revokeToken({
            baseUrl: this.options.baseUrl,
            token,
            fetchImpl: this.fetchImpl,
        });
        this.tokens = null;
        return result;
    }
}
