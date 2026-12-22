import type { ExternalActivityPayload, MusicTrackPayload, ResonanceClientOptions, ResonanceTokens } from "./types.js";
import { ResonanceRealtimeSession } from "./ws.js";
export declare class ResonanceClient {
    private readonly options;
    private tokens;
    private refreshInFlight;
    private realtime;
    private sequence;
    private readonly sessionKey;
    private readonly defaultTtlSeconds;
    private readonly fetchImpl;
    constructor(options: ResonanceClientOptions);
    get currentTokens(): ResonanceTokens | null;
    setTokens(tokens: ResonanceTokens | null): void;
    private ensureAccessToken;
    private authedFetch;
    getMe(): Promise<{
        actor: {
            id: string;
            username?: string;
            nickname?: string;
            picture?: string | null;
        };
        appId: string;
        clientId: string;
        grantId: string;
        scopes: string[];
        state?: unknown;
    }>;
    connectRealtime(): Promise<ResonanceRealtimeSession>;
    disconnectRealtime(): void;
    publishActivity(payload: ExternalActivityPayload, options?: {
        sessionKey?: string;
        preferWebSocket?: boolean;
    }): Promise<any>;
    heartbeatActivity(options?: {
        sessionKey?: string;
        ttlSeconds?: number;
        playback?: ExternalActivityPayload["playback"];
        preferWebSocket?: boolean;
    }): Promise<any>;
    clearActivity(sessionKey?: string): Promise<any>;
    publishMusic(track: MusicTrackPayload, options?: {
        syncWidget?: boolean;
        preferWebSocket?: boolean;
    }): Promise<any>;
    pauseMusic(track: MusicTrackPayload, positionMs: number): Promise<any>;
    resumeMusic(track: MusicTrackPayload, positionMs: number): Promise<any>;
    seekMusic(track: MusicTrackPayload, positionMs: number): Promise<any>;
    stopMusic(sessionKey?: string): Promise<any>;
    updateMusicWidget(track: MusicTrackPayload): Promise<unknown>;
    clearMusicWidgetLive(): Promise<unknown>;
    revokeSelf(): Promise<{
        revoked: boolean;
    }>;
}
