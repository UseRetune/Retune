import type { DeviceAuthorizationStart, ResonanceScope, ResonanceTokens } from "./types.js";
export declare function createPkcePair(): Promise<{
    codeVerifier: string;
    codeChallenge: string;
    codeChallengeMethod: "S256";
}>;
export declare function buildAuthorizeUrl(params: {
    baseUrl: string;
    clientId: string;
    redirectUri: string;
    scopes: ResonanceScope[];
    codeChallenge: string;
    state?: string;
}): string;
export declare function parseErrorResponse(response: Response, fallbackMessage: string): Promise<never>;
export declare function exchangeAuthorizationCode(params: {
    baseUrl: string;
    clientId: string;
    clientSecret?: string;
    code: string;
    redirectUri: string;
    codeVerifier: string;
    fetchImpl?: typeof fetch;
}): Promise<ResonanceTokens>;
export declare function startDeviceAuthorization(params: {
    baseUrl: string;
    clientId: string;
    scopes: ResonanceScope[];
    fetchImpl?: typeof fetch;
}): Promise<DeviceAuthorizationStart>;
export declare function pollDeviceToken(params: {
    baseUrl: string;
    clientId: string;
    clientSecret?: string;
    deviceCode: string;
    intervalSeconds?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
}): Promise<ResonanceTokens>;
export declare function refreshAccessToken(params: {
    baseUrl: string;
    clientId: string;
    clientSecret?: string;
    refreshToken: string;
    fetchImpl?: typeof fetch;
}): Promise<ResonanceTokens>;
export declare function revokeToken(params: {
    baseUrl: string;
    token: string;
    fetchImpl?: typeof fetch;
}): Promise<{
    revoked: boolean;
}>;
