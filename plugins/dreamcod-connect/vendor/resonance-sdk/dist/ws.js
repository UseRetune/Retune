import { ResonanceRevokedError } from "./errors.js";
function defaultWebSocketFactory(url) {
    if (typeof globalThis.WebSocket !== "function") {
        throw new Error("Global WebSocket is unavailable in this runtime. Pass webSocketFactory in ResonanceClientOptions.");
    }
    return new globalThis.WebSocket(url);
}
function attachWsListeners(ws, handlers) {
    if (typeof ws.addEventListener === "function") {
        const openFn = () => handlers.onOpen();
        const msgFn = (ev) => {
            const data = typeof ev?.data === "string" ? ev.data : String(ev?.data ?? "");
            handlers.onMessage(data);
        };
        const closeFn = (ev) => handlers.onClose(Number(ev?.code ?? 1000), String(ev?.reason ?? ""));
        const errFn = (ev) => handlers.onError(ev);
        ws.addEventListener("open", openFn);
        ws.addEventListener("message", msgFn);
        ws.addEventListener("close", closeFn);
        ws.addEventListener("error", errFn);
        return () => {
            ws.removeEventListener?.("open", openFn);
            ws.removeEventListener?.("message", msgFn);
            ws.removeEventListener?.("close", closeFn);
            ws.removeEventListener?.("error", errFn);
        };
    }
    if (typeof ws.on === "function") {
        const openFn = () => handlers.onOpen();
        const msgFn = (buf) => handlers.onMessage(typeof buf === "string" ? buf : Buffer.from(buf).toString("utf8"));
        const closeFn = (code, reason) => handlers.onClose(Number(code ?? 1000), String(reason ?? ""));
        const errFn = (err) => handlers.onError(err);
        ws.on("open", openFn);
        ws.on("message", msgFn);
        ws.on("close", closeFn);
        ws.on("error", errFn);
        return () => {
            ws.off?.("open", openFn);
            ws.off?.("message", msgFn);
            ws.off?.("close", closeFn);
            ws.off?.("error", errFn);
        };
    }
    throw new Error("Unsupported WebSocket implementation.");
}
export class ResonanceRealtimeSession {
    getWsTicket;
    options;
    ws = null;
    cleanupListeners = null;
    closedByClient = false;
    permanentlyRevoked = false;
    state = "disconnected";
    reconnectAttempts = 0;
    reconnectTimer = null;
    heartbeatTimer = null;
    pendingAcks = new Map();
    lastSessionKey = null;
    lastActivity = null;
    seq = 0;
    constructor(getWsTicket, options = {}) {
        this.getWsTicket = getWsTicket;
        this.options = options;
    }
    get connectionState() {
        return this.state;
    }
    setState(next) {
        if (this.state === next)
            return;
        this.state = next;
        this.options.onStateChange?.(next);
    }
    async connect() {
        if (this.permanentlyRevoked) {
            throw new ResonanceRevokedError();
        }
        this.closedByClient = false;
        await this.openSocket();
    }
    async openSocket() {
        if (this.closedByClient || this.permanentlyRevoked)
            return;
        this.setState(this.reconnectAttempts > 0 ? "reconnecting" : "connecting");
        const { ticket, wsUrl } = await this.getWsTicket();
        const factory = this.options.webSocketFactory ?? defaultWebSocketFactory;
        const ws = factory(wsUrl);
        this.ws = ws;
        await new Promise((resolve, reject) => {
            let settled = false;
            const failConn = (err) => {
                if (settled)
                    return;
                settled = true;
                reject(err);
            };
            const connectTimeout = setTimeout(() => {
                failConn(new Error("WebSocket handshake timed out."));
            }, 8000);
            this.cleanupListeners = attachWsListeners(ws, {
                onOpen: () => {
                    ws.send(JSON.stringify({ type: "auth", ticket }));
                },
                onMessage: (raw) => {
                    let frame;
                    try {
                        frame = JSON.parse(raw);
                    }
                    catch {
                        return;
                    }
                    if (frame.type === "hello") {
                        clearTimeout(connectTimeout);
                        this.reconnectAttempts = 0;
                        this.setState("connected");
                        this.startHeartbeat(this.options.heartbeatIntervalMs ??
                            (typeof frame.heartbeatIntervalMs === "number"
                                ? Math.min(25000, frame.heartbeatIntervalMs)
                                : 25000));
                        if (!settled) {
                            settled = true;
                            resolve();
                        }
                        if (this.lastSessionKey && this.lastActivity) {
                            void this.sendCommand("publish", this.lastSessionKey, this.lastActivity).catch(() => { });
                        }
                        return;
                    }
                    if (frame.type === "revoked") {
                        clearTimeout(connectTimeout);
                        this.permanentlyRevoked = true;
                        this.setState("revoked");
                        this.stopTimers();
                        this.rejectPending(new ResonanceRevokedError());
                        void this.options.onRevoked?.(String(frame.reason || "revoked"));
                        failConn(new ResonanceRevokedError());
                        return;
                    }
                    if (frame.type === "ack" || frame.type === "pong") {
                        const pending = frame.id ? this.pendingAcks.get(frame.id) : null;
                        if (pending) {
                            clearTimeout(pending.timer);
                            this.pendingAcks.delete(frame.id);
                            pending.resolve(frame.result ?? frame);
                        }
                        return;
                    }
                    if (frame.type === "error") {
                        const pending = frame.id ? this.pendingAcks.get(frame.id) : null;
                        const err = new Error(String(frame.message || "WebSocket error."));
                        if (pending) {
                            clearTimeout(pending.timer);
                            this.pendingAcks.delete(frame.id);
                            pending.reject(err);
                        }
                        else if (!settled && frame.code === "unauthorized") {
                            clearTimeout(connectTimeout);
                            failConn(err);
                        }
                    }
                },
                onClose: (code, reason) => {
                    clearTimeout(connectTimeout);
                    this.stopTimers();
                    this.cleanupListeners?.();
                    this.cleanupListeners = null;
                    this.ws = null;
                    if (code === 4001 && /revoked/i.test(reason || "")) {
                        this.permanentlyRevoked = true;
                        this.setState("revoked");
                        this.rejectPending(new ResonanceRevokedError());
                        void this.options.onRevoked?.(reason || "revoked");
                        failConn(new ResonanceRevokedError());
                        return;
                    }
                    if (!settled) {
                        failConn(new Error(`WebSocket closed (${code}).`));
                    }
                    if (!this.closedByClient && !this.permanentlyRevoked) {
                        this.scheduleReconnect();
                    }
                    else if (!this.permanentlyRevoked) {
                        this.setState("disconnected");
                    }
                },
                onError: () => {
                    if (!settled) {
                        clearTimeout(connectTimeout);
                        failConn(new Error("WebSocket transport error."));
                    }
                },
            });
        });
    }
    startHeartbeat(intervalMs) {
        if (this.heartbeatTimer)
            clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = setInterval(() => {
            if (this.state !== "connected")
                return;
            if (this.lastSessionKey) {
                void this.sendCommand("heartbeat", this.lastSessionKey, {
                    ttlSeconds: this.lastActivity?.ttlSeconds ?? 75,
                }).catch(() => { });
            }
            else {
                void this.sendPing().catch(() => { });
            }
        }, Math.max(3000, intervalMs));
    }
    scheduleReconnect() {
        if (this.reconnectTimer || this.closedByClient || this.permanentlyRevoked)
            return;
        const base = Math.min(30000, 1000 * Math.pow(2, this.reconnectAttempts));
        const jitter = Math.floor(Math.random() * 400);
        this.reconnectAttempts++;
        this.setState("reconnecting");
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            void this.openSocket().catch(() => {
                if (!this.closedByClient && !this.permanentlyRevoked) {
                    this.scheduleReconnect();
                }
            });
        }, base + jitter);
    }
    stopTimers() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }
    rejectPending(error) {
        for (const [id, entry] of this.pendingAcks) {
            clearTimeout(entry.timer);
            entry.reject(error);
            this.pendingAcks.delete(id);
        }
    }
    async sendPing() {
        const id = `cmd_${++this.seq}`;
        return this.sendFrame({ type: "ping", id }, id);
    }
    async publish(sessionKey, payload) {
        this.lastSessionKey = sessionKey;
        this.lastActivity = payload;
        return this.sendCommand("publish", sessionKey, payload);
    }
    async heartbeat(sessionKey, payload = {}) {
        return this.sendCommand("heartbeat", sessionKey, payload);
    }
    async clear(sessionKey) {
        if (this.lastSessionKey === sessionKey) {
            this.lastSessionKey = null;
            this.lastActivity = null;
        }
        return this.sendCommand("clear", sessionKey);
    }
    async sendCommand(type, sessionKey, payload) {
        const id = `cmd_${++this.seq}`;
        return this.sendFrame({
            type,
            id,
            sessionKey,
            ...(payload !== undefined ? { payload } : {}),
        }, id);
    }
    sendFrame(frame, id) {
        if (this.permanentlyRevoked) {
            return Promise.reject(new ResonanceRevokedError());
        }
        if (!this.ws || this.state !== "connected") {
            return Promise.reject(new Error("Resonance WebSocket is not connected."));
        }
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pendingAcks.delete(id);
                reject(new Error("Activity command timed out."));
            }, 8000);
            this.pendingAcks.set(id, { resolve, reject, timer });
            this.ws.send(JSON.stringify(frame));
        });
    }
    close() {
        this.closedByClient = true;
        this.stopTimers();
        this.rejectPending(new Error("WebSocket closed."));
        this.cleanupListeners?.();
        this.cleanupListeners = null;
        try {
            this.ws?.close(1000, "client_closed");
        }
        catch { }
        this.ws = null;
        if (!this.permanentlyRevoked) {
            this.setState("disconnected");
        }
    }
}
