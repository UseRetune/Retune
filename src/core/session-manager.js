'use strict';

const path = require('path');
const { safeReadJson, atomicWriteJson } = require('./config-migration');

const DEFAULT_SESSIONS = [
  { id: 'default', name: 'Default Shared Session', isolated: false, builtin: true },
  { id: 'session-spotify', name: 'Spotify Session', isolated: true, builtin: true },
  { id: 'session-apple-music', name: 'Apple Music Session', isolated: true, builtin: true },
  { id: 'session-soundcloud', name: 'SoundCloud Session', isolated: true, builtin: true },
  { id: 'session-x', name: 'X Session', isolated: true, builtin: true },
  { id: 'session-instagram', name: 'Instagram Session', isolated: true, builtin: true }
];

function sanitizeSessionId(raw) {
  const clean = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || `session-${Date.now()}`;
}

class SessionManager {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.filePath = path.join(userDataDir, 'retune-sessions.json');
    this.sessions = this._load();
  }

  _load() {
    const saved = safeReadJson(this.filePath);
    if (saved && Array.isArray(saved.sessions) && saved.sessions.length > 0) {
      const byId = new Map(saved.sessions.map((s) => [s.id, s]));
      for (const def of DEFAULT_SESSIONS) {
        if (!byId.has(def.id)) byId.set(def.id, { ...def });
      }
      return Array.from(byId.values());
    }
    const initial = DEFAULT_SESSIONS.map((s) => ({ ...s, createdAt: Date.now() }));
    this._save(initial);
    return initial;
  }

  _save(sessions = this.sessions) {
    atomicWriteJson(this.filePath, { schema: 'retune.sessions.v1', sessions });
  }

  listSessions() {
    return this.sessions.map((s) => ({ ...s }));
  }

  getSession(sessionId) {
    const found = this.sessions.find((s) => s.id === sessionId);
    return found ? { ...found } : null;
  }

  ensureSession(sessionId, name) {
    const existing = this.getSession(sessionId);
    if (existing) return existing;
    return this.createSession({ id: sessionId, name: name || sessionId, isolated: sessionId !== 'default' });
  }

  createSession({ id, name, isolated = true } = {}) {
    const baseId = id ? sanitizeSessionId(id) : sanitizeSessionId(name || `session-${Date.now()}`);
    let finalId = baseId;
    let i = 2;
    while (this.sessions.some((s) => s.id === finalId)) {
      finalId = `${baseId}-${i++}`;
    }
    const rec = {
      id: finalId,
      name: String(name || finalId).trim().slice(0, 64),
      isolated: Boolean(isolated),
      builtin: false,
      createdAt: Date.now()
    };
    this.sessions.push(rec);
    this._save();
    return { ...rec };
  }

  /**
   * Returns Electron partition string. 'default' maps to Electron's defaultSession (null/undefined partition)
   * so existing YTM Desktop cookies/logins remain intact without re-login.
   */
  getPartitionForSession(sessionId) {
    if (!sessionId || sessionId === 'default') return null;
    return `persist:retune-${sanitizeSessionId(sessionId)}`;
  }

  describeIsolation(appId, apps = []) {
    const target = apps.find((a) => a.id === appId);
    if (!target) {
      return { sessionId: 'default', isolated: false, sharedWith: [], explanation: 'Unknown application.' };
    }
    const sessionId = target.sessionId || 'default';
    const peers = apps.filter((a) => a.id !== appId && (a.sessionId || 'default') === sessionId);
    const isolated = peers.length === 0 && sessionId !== 'default';
    const explanation =
      peers.length > 0
        ? `Shares cookies and site storage with: ${peers.map((p) => p.name).join(', ')} (session "${sessionId}").`
        : `Isolated browser storage context ("${sessionId}"). No other configured application can read these cookies or tokens.`;
    return {
      sessionId,
      partition: this.getPartitionForSession(sessionId) || 'defaultSession',
      isolated,
      sharedWith: peers.map((p) => ({ id: p.id, name: p.name })),
      explanation
    };
  }

  deleteSessionRecord(sessionId) {
    if (sessionId === 'default') {
      throw new Error('The default shared session cannot be deleted.');
    }
    const idx = this.sessions.findIndex((s) => s.id === sessionId);
    if (idx === -1) return false;
    this.sessions.splice(idx, 1);
    this._save();
    return true;
  }
}

module.exports = {
  DEFAULT_SESSIONS,
  SessionManager,
  sanitizeSessionId
};
