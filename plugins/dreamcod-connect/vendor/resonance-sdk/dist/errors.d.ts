export declare class ResonanceError extends Error {
    readonly status: number;
    readonly code: string;
    constructor(message: string, status: number, code?: string);
}
export declare class ResonanceAuthError extends ResonanceError {
    constructor(message: string, status?: number, code?: string);
}
export declare class ResonanceRevokedError extends ResonanceAuthError {
    constructor(message?: string);
}
export declare class ResonanceRateLimitError extends ResonanceError {
    readonly retryAfterSec: number;
    constructor(message: string, retryAfterSec?: number);
}
