import type { ExternalActivityPayload, RealtimeConnectionState, WebSocketFactory } from "./types.js";
export declare class ResonanceRealtimeSession {
    private readonly getWsTicket;
    private readonly options;
    private ws;
    private cleanupListeners;
    private closedByClient;
    private permanentlyRevoked;
    private state;
    private reconnectAttempts;
    private reconnectTimer;
    private heartbeatTimer;
    private pendingAcks;
    private lastSessionKey;
    private lastActivity;
    private seq;
    constructor(getWsTicket: () => Promise<{
        ticket: string;
        wsUrl: string;
    }>, options?: {
        webSocketFactory?: WebSocketFactory;
        heartbeatIntervalMs?: number;
        onStateChange?: (state: RealtimeConnectionState) => void;
        onRevoked?: (reason: string) => void | Promise<void>;
    });
    get connectionState(): RealtimeConnectionState;
    private setState;
    connect(): Promise<void>;
    private openSocket;
    private startHeartbeat;
    private scheduleReconnect;
    private stopTimers;
    private rejectPending;
    sendPing(): Promise<{
        serverNowMs: number;
    }>;
    publish(sessionKey: string, payload: ExternalActivityPayload): Promise<any>;
    heartbeat(sessionKey: string, payload?: Record<string, unknown>): Promise<any>;
    clear(sessionKey: string): Promise<any>;
    private sendCommand;
    private sendFrame;
    close(): void;
}
