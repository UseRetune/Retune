export type ResonanceScope = "activity:write" | "activity:read" | "widget:music:write" | "widget:music:read" | "profile:identity:read";
export type ResonanceActivityType = "listening" | "playing" | "watching" | "streaming" | "coding" | "reading" | "custom";
export type MusicPlaybackStatus = "playing" | "paused" | "buffering" | "stopped";
export interface ResonanceTokens {
    accessToken: string;
    refreshToken?: string;
    expiresAtMs: number;
    scope?: string;
    wsUrl?: string;
    actor?: {
        id: string;
        username?: string;
        nickname?: string;
    };
}
export interface ActivityPlayback {
    status: MusicPlaybackStatus;
    durationMs?: number;
    positionMs?: number;
    startedAtMs?: number;
    pausedAtMs?: number;
}
export interface ActivityLink {
    label: string;
    url: string;
}
export interface ActivityArtwork {
    url: string;
    alt?: string;
}
export interface ExternalActivityPayload {
    activityType: ResonanceActivityType;
    title: string;
    subtitle?: string;
    state?: string;
    album?: string;
    providerName?: string;
    providerId?: string;
    artwork?: ActivityArtwork;
    playback?: ActivityPlayback;
    links?: ActivityLink[];
    sequence?: number;
    ttlSeconds?: number;
    syncMusicWidget?: boolean;
}
export interface MusicTrackPayload {
    title: string;
    artist: string;
    album?: string;
    artworkUrl?: string;
    providerName?: string;
    providerId?: string;
    listenUrl?: string;
    status?: "playing" | "paused" | "stopped";
    durationMs?: number;
    positionMs?: number;
    startedAtMs?: number;
    pausedAtMs?: number;
    ttlSeconds?: number;
    sessionKey?: string;
}
export interface DeviceAuthorizationStart {
    deviceCode: string;
    userCode: string;
    verificationUri: string;
    verificationUriComplete: string;
    expiresIn: number;
    interval: number;
    scopes: ResonanceScope[];
    appName: string;
}
export type RealtimeConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting" | "revoked";
export interface WebSocketLike {
    readyState: number;
    send(data: string): void;
    close(code?: number, reason?: string): void;
    addEventListener?(type: string, listener: (event: any) => void): void;
    removeEventListener?(type: string, listener: (event: any) => void): void;
    on?(type: string, listener: (...args: any[]) => void): void;
    off?(type: string, listener: (...args: any[]) => void): void;
}
export type WebSocketFactory = (url: string) => WebSocketLike;
export interface ResonanceClientOptions {
    baseUrl: string;
    clientId: string;
    clientSecret?: string;
    tokens?: ResonanceTokens;
    fetchImpl?: typeof fetch;
    webSocketFactory?: WebSocketFactory;
    sessionKey?: string;
    defaultTtlSeconds?: number;
    onTokensUpdated?: (tokens: ResonanceTokens) => void | Promise<void>;
    onRevoked?: (reason: string) => void | Promise<void>;
    onRealtimeStateChange?: (state: RealtimeConnectionState) => void;
}
