export class ResonanceError extends Error {
    status;
    code;
    constructor(message, status, code = "resonance_error") {
        super(message);
        this.status = status;
        this.code = code;
        this.name = "ResonanceError";
    }
}
export class ResonanceAuthError extends ResonanceError {
    constructor(message, status = 401, code = "unauthorized") {
        super(message, status, code);
        this.name = "ResonanceAuthError";
    }
}
export class ResonanceRevokedError extends ResonanceAuthError {
    constructor(message = "Application authorization has been revoked.") {
        super(message, 401, "revoked");
        this.name = "ResonanceRevokedError";
    }
}
export class ResonanceRateLimitError extends ResonanceError {
    retryAfterSec;
    constructor(message, retryAfterSec = 5) {
        super(message, 429, "rate_limited");
        this.retryAfterSec = retryAfterSec;
        this.name = "ResonanceRateLimitError";
    }
}
