'use strict';

const WebSocket = require('ws');
const { loadResonanceSdk } = require('./oauth-flow');
const {
  DreamcodLocalRpcClient,
  discoverLocalDreamcodRpc
} = require('./local-rpc');
const { sanitizePublicHttpsUrl, validateServerBaseUrl } = require('../../src/plugins/playback-types');

/**
 * Provider-independent Dreamcod Resonance activity & Music Widget publisher.
 *
 * Coordinates two transports seamlessly without duplicate activity:
 * 1. Native Dreamcod Desktop Local RPC (loopback, mutual identity check, explicit token)
 * 2. Remote Resonance (/ws/v1/activity WebSocket with automatic REST fallback)
 *
 * Separately tracks Rich Presence (`activity:write`) and Persistent Music Widget
 * (`widget:music:write`) authorization, server configuration, and live sync states.
 */
class DreamcodResonancePublisher {
  constructor(options = {}) {
    this.secretStore = options.secretStore;
    this.fetchImpl = options.fetchImpl || fetch;
    this.webSocketFactory = options.webSocketFactory || ((url) => new WebSocket(url));
    this.onStateChange = options.onStateChange || (() => {});
    this.onDiscoveredEndpoint = options.onDiscoveredEndpoint || (() => {});
    this.discoveryPaths = options.discoveryPaths;
    this.candidatePorts = options.candidatePorts;

    this.client = null;
    this.localRpcClient = null;
    this.account = null;
    this.running = false;
    this.lifecycleEpoch = 0;

    this.config = {
      publishRichPresence: true,
      syncMusicWidget: true,
      allowOfflinePublishing: true,
      autoConnectLocalRpc: true,
      requestActivityRead: true,
      requestMusicWidgetRead: true,
      ttlSeconds: 45,
      sessionKey: 'ytm-desktop',
      ...(options.config || {})
    };

    this.connectionState = 'idle'; // idle | connecting | connected | rest_fallback | reconnecting | offline | revoked | error
    this.transport = 'none'; // none | local_rpc | ws | rest
    this.lastError = null;
    this.widgetServerError = null; // null | 'not_configured_on_server' | 'permission_denied_on_server' | 'error'
    this.widgetServerErrorMessage = null;
    this.lastPublishedAtMs = null;
    this.lastHeartbeatAtMs = null;
    this.serverState = null;

    this.localRpcState = {
      status: 'idle', // idle | probing | connected | unavailable | auth_required | account_mismatch | revoked | error
      host: null,
      port: null,
      actor: null,
      capabilities: [],
      accountMismatch: false,
      detail: null,
      checkedAtMs: null
    };

    this.latestSnapshot = null;
    this.publishedActivity = null;
    this.lastSentSig = '';
    this.lastSentStartedAtMs = 0;
    this.lastSentPositionMs = 0;
    this.lastSentWidgetActive = false;
    this.lastSentRichPresenceActive = false;
    this.lastSentRichTransport = 'none';
    this.lastPublishedHadAlbum = false;
    this.activeSessionKey = this.config.sessionKey;
    this.useAltSessionKey = false;

    this.publishInFlight = false;
    this.pendingPublish = false;
    this.sequence = Date.now();
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.widgetHeartbeatTimer = null;
    this.serverPollTimer = null;
    this.localRpcPollTimer = null;
  }

  _emitChange() {
    try {
      this.onStateChange(this.getPublicState());
    } catch {
      // Ignore UI observer errors
    }
  }

  _getGrantedScopes() {
    if (Array.isArray(this.serverState?.scopes) && this.serverState.scopes.length > 0) {
      return this.serverState.scopes;
    }
    if (Array.isArray(this.account?.scopes) && this.account.scopes.length > 0) {
      return this.account.scopes;
    }
    const raw = this.account?.tokens?.scope || '';
    return raw ? raw.split(/\s+/).filter(Boolean) : [];
  }

  getRequiredScopes(cfg = this.config) {
    const scopes = ['profile:identity:read'];
    if (cfg.publishRichPresence !== false) {
      scopes.push('activity:write');
      if (cfg.requestActivityRead !== false) scopes.push('activity:read');
    }
    if (cfg.syncMusicWidget !== false) {
      scopes.push('widget:music:write');
      if (cfg.requestMusicWidgetRead !== false) scopes.push('widget:music:read');
    }
    if (scopes.length === 1) {
      scopes.push('activity:write', 'activity:read');
    }
    return scopes;
  }

  getPermissionReport() {
    const requiredScopes = this.getRequiredScopes(this.config);
    const grantedScopes = this._getGrantedScopes();
    const hasAccount = Boolean(this.account && this.account.tokens?.accessToken && this.account.status !== 'revoked');
    const missingScopes = hasAccount
      ? requiredScopes.filter((s) => !grantedScopes.includes(s))
      : [];

    const missingRichPresence = Boolean(
      hasAccount &&
      this.config.publishRichPresence !== false &&
      !grantedScopes.includes('activity:write')
    );
    const missingMusicWidget = Boolean(
      hasAccount &&
      this.config.syncMusicWidget !== false &&
      !grantedScopes.includes('widget:music:write')
    );
    const missingWidgetRead = Boolean(
      hasAccount &&
      this.config.syncMusicWidget !== false &&
      !grantedScopes.includes('widget:music:read') &&
      !grantedScopes.includes('activity:read')
    );

    return {
      hasAccount,
      requiredScopes,
      grantedScopes,
      missingScopes,
      missingRichPresence,
      missingMusicWidget,
      missingWidgetRead
    };
  }

  getCapabilityStates() {
    const perms = this.getPermissionReport();
    const localConnected =
      this.localRpcState.status === 'connected' && !this.localRpcState.accountMismatch;
    const localHasWidget =
      localConnected && this.localRpcState.capabilities.includes('music_widget');

    const pausedOffline = Boolean(
      this.config.allowOfflinePublishing === false &&
      this.serverState &&
      this.serverState.isDreamcodOnline === false &&
      !localConnected
    );

    // 1. Rich Presence capability
    const rpEnabled = this.config.publishRichPresence !== false;
    let rpStatus = 'ready';
    let rpReason = null;
    let rpAction = null;

    if (!rpEnabled) {
      rpStatus = 'disabled';
      rpReason = 'Turned off in Dreamcod Connect.';
    } else if (this.connectionState === 'revoked') {
      rpStatus = 'revoked';
      rpReason = 'Authorization was revoked on Dreamcod.';
      rpAction = 'reconnect_account';
    } else if (!perms.hasAccount && !localConnected) {
      rpStatus = 'not_connected';
      rpReason = 'Connect your Dreamcod account to publish listening activity.';
      rpAction = 'connect_account';
    } else if (perms.missingRichPresence && !localConnected) {
      rpStatus = 'missing_scope';
      rpReason = 'Permission activity:write is missing from your current connection.';
      rpAction = 'authorize_missing_scopes';
    } else if (this.serverState?.externalActivityEnabled === false && !localConnected) {
      rpStatus = 'disabled_on_server';
      rpReason = 'External Rich Presence is turned off in your Dreamcod Integrations settings.';
      rpAction = 'open_integrations';
    } else if (pausedOffline) {
      rpStatus = 'paused_offline';
      rpReason = 'Paused because Dreamcod is closed and offline publishing is disabled.';
    } else if (this.lastSentRichPresenceActive && this.publishedActivity) {
      rpStatus = 'active';
    } else if (this.connectionState === 'connecting' || this.connectionState === 'reconnecting') {
      rpStatus = 'connecting';
    } else if (this.connectionState === 'error' || this.connectionState === 'offline') {
      rpStatus = 'error';
      rpReason = this.lastError || 'Waiting to reconnect to Dreamcod.';
    }

    // 2. Persistent Music Widget capability
    const widgetEnabled = this.config.syncMusicWidget !== false;
    const widgetServerInfo = this.serverState?.musicWidget || null;
    const hasWidgetReadScope =
      perms.grantedScopes.includes('activity:read') ||
      perms.grantedScopes.includes('widget:music:read');
    let widgetStatus = 'ready';
    let widgetReason = null;
    let widgetAction = null;

    if (!widgetEnabled) {
      widgetStatus = 'disabled';
      widgetReason = 'Turned off in Dreamcod Connect.';
    } else if (this.connectionState === 'revoked') {
      widgetStatus = 'revoked';
      widgetReason = 'Authorization was revoked on Dreamcod.';
      widgetAction = 'reconnect_account';
    } else if (!perms.hasAccount && !localHasWidget) {
      widgetStatus = 'not_connected';
      widgetReason = 'Connect your Dreamcod account to sync your Persistent Music Widget.';
      widgetAction = 'connect_account';
    } else if (perms.missingMusicWidget && !localHasWidget) {
      widgetStatus = 'missing_scope';
      widgetReason =
        'Your current Dreamcod connection does not include Music Widget write access (widget:music:write).';
      widgetAction = 'authorize_music_widget';
    } else if (this.widgetServerError === 'permission_denied_on_server') {
      widgetStatus = 'permission_denied_on_server';
      widgetReason =
        this.widgetServerErrorMessage ||
        'Music Widget updates are disabled for this app grant on Dreamcod. Reauthorize and allow Music Widget updates.';
      widgetAction = 'authorize_music_widget';
    } else if (
      this.widgetServerError === 'not_configured_on_server' ||
      (this.serverState && hasWidgetReadScope && (!widgetServerInfo || widgetServerInfo.enabled === false))
    ) {
      widgetStatus = 'not_configured_on_server';
      widgetReason =
        'Persistent Music Widget is turned off on your Dreamcod profile. Enable it in Dreamcod Integrations.';
      widgetAction = 'open_widget_settings';
    } else if (pausedOffline) {
      widgetStatus = 'paused_offline';
      widgetReason = 'Paused because Dreamcod is closed and offline publishing is disabled.';
    } else if (this.lastSentWidgetActive && widgetServerInfo?.enabled === true) {
      widgetStatus = 'active';
    } else if (this.lastSentWidgetActive && !hasWidgetReadScope) {
      widgetStatus = 'active_unverified';
      widgetReason = 'Widget updates are being sent; grant widget:music:read to display live widget mode.';
    } else if (this.widgetServerError === 'error') {
      widgetStatus = 'error';
      widgetReason = this.widgetServerErrorMessage || 'Could not update Music Widget.';
    }

    return {
      richPresence: {
        enabledByUser: rpEnabled,
        hasScope: perms.grantedScopes.includes('activity:write') || localConnected,
        status: rpStatus,
        transport: this.lastSentRichPresenceActive ? this.lastSentRichTransport : this.transport,
        reason: rpReason,
        actionRequired: rpAction
      },
      musicWidget: {
        enabledByUser: widgetEnabled,
        hasScope: perms.grantedScopes.includes('widget:music:write') || localHasWidget,
        hasReadScope: hasWidgetReadScope,
        serverConfigured: widgetServerInfo ? Boolean(widgetServerInfo.enabled) : (this.serverState && hasWidgetReadScope ? false : null),
        serverMode: widgetServerInfo?.mode || null,
        showWhileOffline: widgetServerInfo?.showWhileOffline ?? null,
        widgetState: widgetServerInfo?.state || null,
        status: widgetStatus,
        reason: widgetReason,
        actionRequired: widgetAction
      },
      localRpc: { ...this.localRpcState },
      remoteResonance: {
        connected: Boolean(this.client && (this.connectionState === 'connected' || this.connectionState === 'rest_fallback')),
        transport: this.transport === 'ws' || this.transport === 'rest' ? this.transport : 'none',
        isDreamcodOnline: this.serverState?.isDreamcodOnline ?? null,
        isInvisible: this.serverState?.isInvisible ?? null,
        allowOfflinePublishing: this.config.allowOfflinePublishing !== false
      }
    };
  }

  getPublicState() {
    return {
      connectionState: this.connectionState,
      transport: this.transport,
      lastError: this.lastError,
      lastPublishedAtMs: this.lastPublishedAtMs,
      lastHeartbeatAtMs: this.lastHeartbeatAtMs,
      publishedActivity: this.publishedActivity ? { ...this.publishedActivity } : null,
      serverState: this.serverState ? { ...this.serverState } : null,
      permissions: this.getPermissionReport(),
      capabilities: this.getCapabilityStates(),
      localRpc: { ...this.localRpcState }
    };
  }

  async configure(nextConfig = {}) {
    const prevRich = Boolean(this.config.publishRichPresence !== false);
    const prevWidget = Boolean(this.config.syncMusicWidget !== false);
    const prevOffline = Boolean(this.config.allowOfflinePublishing !== false);

    this.config = {
      ...this.config,
      ...nextConfig,
      ttlSeconds: Math.max(15, Math.min(90, Number(nextConfig.ttlSeconds ?? this.config.ttlSeconds) || 45)),
      sessionKey: String(nextConfig.sessionKey || this.config.sessionKey || 'ytm-desktop').slice(0, 64)
    };

    if (!this.running) {
      this._emitChange();
      return;
    }

    const nextRich = Boolean(this.config.publishRichPresence !== false);
    const nextWidget = Boolean(this.config.syncMusicWidget !== false);

    if (prevRich && !nextRich) {
      await this._safeClearActivityOnly();
    }
    if (prevWidget && !nextWidget) {
      this.widgetServerError = null;
      this.widgetServerErrorMessage = null;
      await this._safeClearWidgetOnly();
    }

    if (!nextRich && !nextWidget) {
      await this.clear();
      this._disconnectSocket();
      this._disconnectLocalRpc();
      this.connectionState = 'idle';
      this.transport = 'none';
      this._emitChange();
      return;
    }

    if (prevOffline !== Boolean(this.config.allowOfflinePublishing !== false)) {
      await this.refreshServerState().catch(() => {});
    }

    if (this.client && !prevRich && nextRich) {
      await this._ensureRealtimeConnected();
    }

    if (this.latestSnapshot) {
      this.lastSentSig = '';
      await this.publishSnapshot(this.latestSnapshot, { force: true });
    } else {
      this._emitChange();
    }
  }

  async start(account, config) {
    if (config) {
      this.config = { ...this.config, ...config };
    }
    await this.stop({ clearRemote: false });

    const epoch = ++this.lifecycleEpoch;
    this.account =
      account !== undefined ? account : this.secretStore.getActiveAccountForBaseUrl(this.config.baseUrl);
    this.serverState = null;
    this.running = true;
    this.lastError = null;
    this.widgetServerError = null;
    this.widgetServerErrorMessage = null;
    this.reconnectAttempts = 0;

    if (this.config.autoConnectLocalRpc !== false) {
      await this.probeAndConnectLocalRpc(epoch).catch(() => {});
    }
    if (epoch !== this.lifecycleEpoch || !this.running) return;

    this.localRpcPollTimer = setInterval(() => {
      if (this.running && epoch === this.lifecycleEpoch && this.config.autoConnectLocalRpc !== false) {
        if (this.localRpcState.status !== 'connected' && this.localRpcState.status !== 'account_mismatch') {
          void this.probeAndConnectLocalRpc(epoch).catch(() => {});
        }
      }
    }, 15_000);
    this.localRpcPollTimer.unref?.();

    if (!this.account || !this.account.tokens?.accessToken) {
      if (this.localRpcState.status === 'connected' && !this.localRpcState.accountMismatch) {
        this.connectionState = 'connected';
        this.transport = 'local_rpc';
      } else {
        this.connectionState = this.account?.status === 'revoked' ? 'revoked' : 'idle';
        this.transport = 'none';
      }
      this._emitChange();
      if (this.latestSnapshot && this.localRpcState.status === 'connected') {
        await this.publishSnapshot(this.latestSnapshot, { force: true });
      }
      return;
    }

    const validBaseUrl = validateServerBaseUrl(this.account.baseUrl);
    if (!validBaseUrl) {
      this.connectionState = 'error';
      this.lastError = 'Configured Dreamcod server URL is invalid.';
      this._emitChange();
      return;
    }

    const sdk = await loadResonanceSdk();
    if (epoch !== this.lifecycleEpoch || !this.running) return;
    const accountId = this.account.accountId;

    this.client = new sdk.ResonanceClient({
      baseUrl: validBaseUrl,
      clientId: this.account.clientId,
      tokens: this.account.tokens,
      sessionKey: this.config.sessionKey,
      defaultTtlSeconds: this.config.ttlSeconds,
      fetchImpl: this.fetchImpl,
      webSocketFactory: this.webSocketFactory,
      onTokensUpdated: async (nextTokens) => {
        if (epoch !== this.lifecycleEpoch) return;
        this.secretStore.updateAccountTokens(accountId, nextTokens);
        if (this.account && this.account.accountId === accountId) {
          this.account.tokens = nextTokens;
        }
        this._emitChange();
      },
      onRevoked: async (reason) => {
        if (epoch !== this.lifecycleEpoch) return;
        this.secretStore.markAccountRevoked(accountId, reason);
        if (this.account && this.account.accountId === accountId) {
          this.account.status = 'revoked';
          this.account.tokens = null;
        }
        this._handleRevoked(reason);
      },
      onRealtimeStateChange: (wsState) => {
        if (epoch !== this.lifecycleEpoch || !this.running || this.connectionState === 'revoked') return;
        if (this._isLocalRpcActiveOwner()) {
          // Local RPC is the active owner transport; do not overwrite transport label with remote WS transitions.
          this._emitChange();
          return;
        }
        if (wsState === 'connected') {
          this.connectionState = 'connected';
          this.transport = 'ws';
          this.lastError = null;
          this.reconnectAttempts = 0;
        } else if (wsState === 'reconnecting') {
          this.connectionState = 'reconnecting';
        } else if (wsState === 'connecting') {
          this.connectionState = 'connecting';
        } else if (wsState === 'revoked') {
          this.connectionState = 'revoked';
          this.transport = 'none';
        } else if (wsState === 'disconnected' && this.transport === 'ws') {
          this.transport = 'none';
          this.connectionState = 'idle';
        }
        this._emitChange();
      }
    });

    await this.refreshServerState().catch(() => {});
    if (epoch !== this.lifecycleEpoch || !this.running) return;

    await this._ensureRealtimeConnected(epoch);
    if (epoch !== this.lifecycleEpoch || !this.running) return;

    this.serverPollTimer = setInterval(() => {
      if (this.running && epoch === this.lifecycleEpoch && this.client && this.connectionState !== 'revoked') {
        void this.refreshServerState().catch(() => {});
      }
    }, 60_000);
    this.serverPollTimer.unref?.();

    if (this.latestSnapshot) {
      await this.publishSnapshot(this.latestSnapshot, { force: true });
    }
  }

  _isLocalRpcActiveOwner() {
    if (this.localRpcState.status !== 'connected' || this.localRpcState.accountMismatch) {
      return false;
    }
    if (
      this.account?.accountId &&
      this.localRpcState.actor?.id &&
      String(this.localRpcState.actor.id) !== String(this.account.accountId)
    ) {
      return false;
    }
    return true;
  }

  async probeAndConnectLocalRpc(epoch = this.lifecycleEpoch) {
    if (!this.running || epoch !== this.lifecycleEpoch) return false;
    if (this.localRpcClient && this.localRpcState.status === 'connected') {
      return true;
    }

    this.localRpcState = {
      ...this.localRpcState,
      status: 'probing',
      checkedAtMs: Date.now()
    };

    const discovery = await discoverLocalDreamcodRpc({
      fetchImpl: this.fetchImpl,
      discoveryPaths: this.discoveryPaths,
      candidatePorts: this.candidatePorts
    });

    if (epoch !== this.lifecycleEpoch || !this.running) return false;

    if (!discovery.available) {
      this.localRpcState = {
        status: 'unavailable',
        host: null,
        port: null,
        actor: null,
        capabilities: [],
        accountMismatch: false,
        detail: discovery.detail,
        checkedAtMs: Date.now()
      };
      this._emitChange();
      return false;
    }

    if (discovery.baseUrl || discovery.clientId) {
      try {
        this.onDiscoveredEndpoint({
          baseUrl: discovery.baseUrl,
          clientId: discovery.clientId
        });
      } catch {}
    }

    const endpointKey = `${discovery.host}:${discovery.port}`;
    const storedToken = this.secretStore.getLocalRpcToken?.(endpointKey) || this.secretStore.getLocalRpcToken?.('default');
    const rpcToken = storedToken || discovery.fileToken || null;

    if (discovery.requiresToken !== false && !rpcToken) {
      this.localRpcState = {
        status: 'auth_required',
        host: discovery.host,
        port: discovery.port,
        actor: discovery.actor || null,
        capabilities: discovery.capabilities || [],
        accountMismatch: false,
        detail: 'Dreamcod Desktop found, awaiting explicit local authorization.',
        checkedAtMs: Date.now()
      };
      this._emitChange();
      return false;
    }

    const client = new DreamcodLocalRpcClient({
      endpoint: discovery,
      token: rpcToken,
      clientId: this.config.clientId || discovery.clientId || null,
      expectedActorId: this.account?.accountId || null,
      webSocketFactory: this.webSocketFactory,
      onStateChange: (next) => {
        if (epoch !== this.lifecycleEpoch || !this.running) return;
        const mismatch = next.state === 'account_mismatch';
        this.localRpcState = {
          status: next.state === 'unauthorized' ? 'revoked' : next.state,
          host: discovery.host,
          port: discovery.port,
          actor: next.actor || discovery.actor || null,
          capabilities: next.capabilities || discovery.capabilities || [],
          accountMismatch: mismatch,
          detail: next.detail || null,
          checkedAtMs: Date.now()
        };

        if (next.state === 'disconnected') {
          // Seamless failover back to Remote Resonance when Dreamcod Desktop closes
          if (this.transport === 'local_rpc') {
            this.transport = this.client?.currentTokens ? (this.connectionState === 'connected' ? 'ws' : 'rest') : 'none';
            if (!this.client) {
              this.connectionState = 'idle';
            }
          }
          if (this.latestSnapshot && this.client && this.connectionState !== 'revoked') {
            this.lastSentSig = '';
            void this.publishSnapshot(this.latestSnapshot, { force: true });
          }
        }
        this._emitChange();
      },
      onRevoked: () => {
        if (epoch !== this.lifecycleEpoch) return;
        this.secretStore.setLocalRpcToken?.(endpointKey, null);
      }
    });

    try {
      await client.connect();
      if (epoch !== this.lifecycleEpoch || !this.running) {
        client.close();
        return false;
      }
      this.localRpcClient = client;

      // Clear any previously sent remote Rich Presence before local RPC takes ownership to guarantee zero duplicate activity
      if (this.lastSentRichPresenceActive && this.lastSentRichTransport !== 'local_rpc') {
        await this._safeClearActivityOnly();
      }

      this.connectionState = 'connected';
      this.transport = 'local_rpc';
      this.lastError = null;
      this._emitChange();

      if (this.latestSnapshot) {
        this.lastSentSig = '';
        await this.publishSnapshot(this.latestSnapshot, { force: true });
      }
      return true;
    } catch (err) {
      client.close();
      if (epoch !== this.lifecycleEpoch) return false;
      if (this.localRpcState.status !== 'account_mismatch' && this.localRpcState.status !== 'revoked') {
        this.localRpcState = {
          status: 'error',
          host: discovery.host,
          port: discovery.port,
          actor: discovery.actor || null,
          capabilities: discovery.capabilities || [],
          accountMismatch: false,
          detail: err?.message || 'Local Dreamcod Desktop RPC connection failed.',
          checkedAtMs: Date.now()
        };
      }
      this._emitChange();
      return false;
    }
  }

  async refreshServerState() {
    if (!this.client || this.connectionState === 'revoked') return null;
    const epoch = this.lifecycleEpoch;
    try {
      const me = await this.client.getMe();
      if (epoch !== this.lifecycleEpoch || !this.running) return null;

      const scopes = Array.isArray(me.scopes) ? me.scopes : [];
      if (this.account?.accountId) {
        this.secretStore.updateAccountProfile(this.account.accountId, {
          username: me.actor?.username,
          nickname: me.actor?.nickname,
          picture: me.actor?.picture,
          scopes
        });
        if (scopes.length > 0) {
          this.account.scopes = scopes;
        }
      }

      let musicWidgetState = me.state?.musicWidget ?? null;
      if (musicWidgetState === null && scopes.includes('widget:music:read')) {
        try {
          const token = this.client.currentTokens?.accessToken;
          if (token && this.account?.baseUrl) {
            const res = await this.fetchImpl(new URL('/api/v1/activity/music-widget', this.account.baseUrl), {
              method: 'GET',
              headers: { Authorization: `Bearer ${token}` }
            });
            if (res.ok) {
              const widgetJson = await res.json().catch(() => null);
              if (widgetJson && 'musicWidget' in widgetJson) {
                musicWidgetState = widgetJson.musicWidget ?? null;
              }
            }
          }
        } catch {
          // Non-fatal fallback lookup
        }
      }

      if (epoch !== this.lifecycleEpoch || !this.running) return null;

      if (musicWidgetState?.enabled === true && this.widgetServerError === 'not_configured_on_server') {
        this.widgetServerError = null;
        this.widgetServerErrorMessage = null;
      }

      this.serverState = {
        actor: me.actor || null,
        scopes,
        externalActivityEnabled: me.state?.externalActivityEnabled ?? null,
        isDreamcodOnline: me.state?.isDreamcodOnline ?? null,
        isInvisible: me.state?.isInvisible ?? null,
        musicWidget: musicWidgetState,
        checkedAtMs: me.state?.checkedAtMs || Date.now()
      };

      // Verify local RPC actor matches if both became known after startup
      if (
        this.localRpcState.status === 'connected' &&
        me.actor?.id &&
        this.localRpcState.actor?.id &&
        String(this.localRpcState.actor.id) !== String(me.actor.id)
      ) {
        this._disconnectLocalRpc();
        this.localRpcState = {
          ...this.localRpcState,
          status: 'account_mismatch',
          accountMismatch: true,
          detail: 'Dreamcod Desktop is signed into a different account than Remote Resonance.'
        };
      }

      this._emitChange();
      return this.serverState;
    } catch (err) {
      if (epoch === this.lifecycleEpoch) {
        this._handleError(err);
      }
      return null;
    }
  }

  async _ensureRealtimeConnected(epoch = this.lifecycleEpoch) {
    if (!this.running || !this.client || this.connectionState === 'revoked' || epoch !== this.lifecycleEpoch) {
      return false;
    }
    const scopes = this._getGrantedScopes();
    if (!scopes.includes('activity:write')) {
      if (!this._isLocalRpcActiveOwner()) {
        this.transport = 'rest';
        this.connectionState = 'rest_fallback';
        this._emitChange();
      }
      return false;
    }

    try {
      if (!this._isLocalRpcActiveOwner()) {
        this.connectionState = this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting';
        this._emitChange();
      }
      await this.client.connectRealtime();
      if (epoch !== this.lifecycleEpoch || !this.running) return false;
      if (!this._isLocalRpcActiveOwner()) {
        this.connectionState = 'connected';
        this.transport = 'ws';
      }
      this.lastError = null;
      this.reconnectAttempts = 0;
      this._emitChange();
      return true;
    } catch (err) {
      if (epoch !== this.lifecycleEpoch) return false;
      this._handleError(err);
      if (this.connectionState !== 'revoked') {
        this._scheduleReconnect(epoch);
      }
      return false;
    }
  }

  _scheduleReconnect(epoch = this.lifecycleEpoch) {
    if (!this.running || this.reconnectTimer || this.connectionState === 'revoked' || !this.client || epoch !== this.lifecycleEpoch) {
      return;
    }
    const delayMs = Math.min(30_000, 2000 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts++;
    if (!this._isLocalRpcActiveOwner()) {
      this.connectionState = 'reconnecting';
      this._emitChange();
    }

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (!this.running || !this.client || this.connectionState === 'revoked' || epoch !== this.lifecycleEpoch) return;
      const ok = await this._ensureRealtimeConnected(epoch);
      if (ok && this.latestSnapshot && epoch === this.lifecycleEpoch) {
        this.lastSentSig = '';
        await this.publishSnapshot(this.latestSnapshot, { force: true });
      }
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  _nextSequence() {
    this.sequence = Math.max(this.sequence + 1, Date.now());
    return this.sequence;
  }

  _buildActivityPayload(snapshot, syncWidget) {
    const track = this._buildMusicTrackPayload(snapshot);
    const status = track.status ?? 'playing';
    const nowMs = Date.now();
    return {
      activityType: 'listening',
      title: track.title,
      subtitle: track.artist,
      ...(track.album ? { album: track.album } : {}),
      providerName: track.providerName ?? 'YouTube Music',
      providerId: track.providerId ?? 'youtube-music',
      ...(track.artworkUrl ? { artwork: { url: track.artworkUrl, alt: track.title } } : {}),
      playback: {
        status,
        ...(track.durationMs !== undefined ? { durationMs: track.durationMs } : {}),
        ...(track.positionMs !== undefined ? { positionMs: track.positionMs } : {}),
        startedAtMs: track.startedAtMs ?? (status === 'playing' ? nowMs : undefined),
        ...(status === 'paused' ? { pausedAtMs: track.pausedAtMs ?? nowMs } : {})
      },
      ...(track.listenUrl ? { links: [{ label: 'Listen', url: track.listenUrl }] } : {}),
      ttlSeconds: track.ttlSeconds ?? this.config.ttlSeconds,
      sequence: this._nextSequence(),
      syncMusicWidget: Boolean(syncWidget)
    };
  }

  _buildMusicTrackPayload(snapshot) {
    const artworkUrl = sanitizePublicHttpsUrl(snapshot.artworkUrl);
    const listenUrl = sanitizePublicHttpsUrl(snapshot.listenUrl);
    const isVideo = snapshot.mediaType === 'video';
    const album = snapshot.album || (isVideo ? 'Music Video' : undefined);
    return {
      title: snapshot.title,
      artist: snapshot.artist,
      ...(album ? { album } : {}),
      ...(artworkUrl ? { artworkUrl } : {}),
      ...(listenUrl ? { listenUrl } : {}),
      providerName: snapshot.providerName || 'YouTube Music',
      providerId: snapshot.providerId || 'youtube-music',
      status: snapshot.status === 'paused' ? 'paused' : snapshot.status === 'stopped' ? 'stopped' : 'playing',
      ...(snapshot.durationMs !== undefined ? { durationMs: snapshot.durationMs } : {}),
      ...(snapshot.positionMs !== undefined ? { positionMs: snapshot.positionMs } : {}),
      ...(snapshot.startedAtMs !== undefined ? { startedAtMs: snapshot.startedAtMs } : {}),
      ...(snapshot.pausedAtMs !== undefined ? { pausedAtMs: snapshot.pausedAtMs } : {}),
      ttlSeconds: this.config.ttlSeconds,
      sessionKey: this.activeSessionKey || this.config.sessionKey
    };
  }

  async publishSnapshot(snapshot, options = {}) {
    if (!snapshot) {
      await this.clear();
      return;
    }
    this.latestSnapshot = snapshot;

    const epoch = this.lifecycleEpoch;
    const localOwner = this._isLocalRpcActiveOwner();

    if (!this.running || this.connectionState === 'revoked' || (!this.client && !localOwner)) {
      return;
    }

    const scopes = this._getGrantedScopes();
    const canRemoteRich = Boolean(this.client && this.config.publishRichPresence !== false && scopes.includes('activity:write'));
    const canLocalRich = Boolean(localOwner && this.config.publishRichPresence !== false);
    const canRich = canLocalRich || canRemoteRich;

    const canRemoteWidget = Boolean(this.client && this.config.syncMusicWidget !== false && scopes.includes('widget:music:write'));
    const canLocalWidget = Boolean(localOwner && this.config.syncMusicWidget !== false && this.localRpcState.capabilities.includes('music_widget'));
    const canWidget = canLocalWidget || canRemoteWidget;

    if (!canRich && !canWidget) {
      this._emitChange();
      return;
    }

    if (
      !localOwner &&
      this.config.allowOfflinePublishing === false &&
      this.serverState &&
      this.serverState.isDreamcodOnline === false
    ) {
      if (this.lastSentRichPresenceActive || this.lastSentWidgetActive) {
        await this.clear();
      }
      this.publishedActivity = null;
      this.lastError = 'Paused: Offline publishing is disabled locally while Dreamcod clients are offline.';
      this._emitChange();
      return;
    }

    const ownerTransport = canLocalRich ? 'local_rpc' : (this.client?.realtime?.connectionState === 'connected' ? 'ws' : 'rest');
    const sig = [
      snapshot.generation || 0,
      snapshot.trackId || '',
      snapshot.mediaType || 'song',
      snapshot.title,
      snapshot.artist,
      snapshot.album || '',
      snapshot.artworkUrl || '',
      snapshot.listenUrl || '',
      snapshot.status,
      snapshot.durationMs || 0,
      canRich ? '1' : '0',
      canWidget ? '1' : '0',
      ownerTransport
    ].join('::');

    const startedAtMs = snapshot.startedAtMs || 0;
    const positionMs = snapshot.positionMs || 0;
    const driftMs = Math.abs(startedAtMs - this.lastSentStartedAtMs);
    const pausedSeekDelta =
      snapshot.status === 'paused' ? Math.abs(positionMs - this.lastSentPositionMs) : 0;
    const isSeekOrWrap =
      snapshot.reason === 'seeked' ||
      snapshot.reason === 'repeat-one' ||
      pausedSeekDelta > 1000 ||
      (snapshot.status === 'playing' && this.lastSentStartedAtMs > 0 && driftMs > 2500);

    if (!options.force && !isSeekOrWrap && sig === this.lastSentSig) {
      return;
    }

    if (this.publishInFlight) {
      this.pendingPublish = true;
      return;
    }

    this.publishInFlight = true;
    try {
      let trackPayload = this._buildMusicTrackPayload(snapshot);
      // Guard against Dreamcod server retaining prior `album` on $set upsert when a song has no album
      if (canRich && !trackPayload.album && this.lastPublishedHadAlbum && this.lastSentRichPresenceActive) {
        await this._safeClearActivityOnly();
        this.useAltSessionKey = !this.useAltSessionKey;
        const baseKey = String(this.config.sessionKey || 'ytm-desktop').slice(0, 60);
        this.activeSessionKey = this.useAltSessionKey ? `${baseKey}-2` : baseKey;
        trackPayload = this._buildMusicTrackPayload(snapshot);
      }
      const targetSessionKey = this.activeSessionKey || this.config.sessionKey;
      let widgetConfirmedActive = false;

      if (canLocalRich) {
        const activityPayload = this._buildActivityPayload(snapshot, canLocalWidget);
        await this.localRpcClient.publishActivity(targetSessionKey, activityPayload);
        if (epoch !== this.lifecycleEpoch || !this.running) return;

        this.lastSentRichPresenceActive = true;
        this.lastSentRichTransport = 'local_rpc';
        this.transport = 'local_rpc';
        this.connectionState = 'connected';

        if (canLocalWidget) {
          widgetConfirmedActive = true;
          this.lastSentWidgetActive = true;
          this._stopWidgetHeartbeat();
        } else if (canRemoteWidget) {
          // Local RPC handles Rich Presence; Remote Resonance handles Music Widget cleanly without duplicating Rich Presence
          await this._publishRemoteWidgetOnly(trackPayload);
          widgetConfirmedActive = this.widgetServerError === null;
        } else {
          this._stopWidgetHeartbeat();
          this.lastSentWidgetActive = false;
        }
      } else if (canRemoteRich) {
        const activityPayload = this._buildActivityPayload(snapshot, canRemoteWidget);
        await this.client.publishActivity(activityPayload, {
          sessionKey: targetSessionKey,
          preferWebSocket: true
        });
        if (epoch !== this.lifecycleEpoch || !this.running) return;

        this._stopWidgetHeartbeat();
        this.lastSentRichPresenceActive = true;
        this.lastSentRichTransport = this.transport === 'ws' ? 'ws' : 'rest';
        this.lastSentWidgetActive = canRemoteWidget;
        const hasWidgetReadScope =
          scopes.includes('activity:read') || scopes.includes('widget:music:read');
        widgetConfirmedActive = Boolean(
          canRemoteWidget &&
          this.widgetServerError === null &&
          (hasWidgetReadScope
            ? this.serverState?.musicWidget?.enabled === true
            : true)
        );
      } else if (canRemoteWidget) {
        if (this.lastSentRichPresenceActive) {
          await this._safeClearActivityOnly();
        }
        await this._publishRemoteWidgetOnly(trackPayload);
        widgetConfirmedActive = this.widgetServerError === null;
      }

      if (epoch !== this.lifecycleEpoch || !this.running) return;

      this.lastSentSig = sig;
      this.lastSentStartedAtMs = startedAtMs;
      this.lastSentPositionMs = positionMs;
      this.lastPublishedHadAlbum = Boolean(trackPayload.album);
      this.lastPublishedAtMs = Date.now();
      this.lastHeartbeatAtMs = this.lastPublishedAtMs;
      this.lastError = null;
      if (!canLocalRich && this.transport !== 'ws') {
        this.transport = 'rest';
        this.connectionState = canRich ? 'rest_fallback' : 'connected';
      } else if (!canLocalRich) {
        this.connectionState = 'connected';
      }

      this.publishedActivity = {
        ...trackPayload,
        mediaType: snapshot.mediaType === 'video' ? 'video' : 'song',
        richPresenceActive: canRich,
        widgetSyncActive: widgetConfirmedActive,
        transport: this.transport,
        publishedAtMs: this.lastPublishedAtMs
      };
      this._emitChange();
    } catch (err) {
      if (epoch === this.lifecycleEpoch) {
        this._handleError(err);
      }
    } finally {
      this.publishInFlight = false;
      if (this.pendingPublish && epoch === this.lifecycleEpoch) {
        this.pendingPublish = false;
        if (this.latestSnapshot && this.running) {
          void this.publishSnapshot(this.latestSnapshot, { force: true });
        }
      }
    }
  }

  async _publishRemoteWidgetOnly(trackPayload) {
    try {
      await this.client.updateMusicWidget(trackPayload);
      this.widgetServerError = null;
      this.widgetServerErrorMessage = null;
      this.lastSentWidgetActive = true;
      this._startWidgetHeartbeat();
    } catch (err) {
      if (err?.status === 403) {
        const msg = String(err.message || '');
        if (/disabled by this account/i.test(msg)) {
          this.widgetServerError = 'not_configured_on_server';
          this.widgetServerErrorMessage = msg;
        } else if (/write permission.*disabled or revoked/i.test(msg)) {
          this.widgetServerError = 'permission_denied_on_server';
          this.widgetServerErrorMessage = msg;
        } else {
          this.widgetServerError = 'error';
          this.widgetServerErrorMessage = msg;
        }
        this.lastSentWidgetActive = false;
        this._stopWidgetHeartbeat();
        this._emitChange();
        return;
      }
      throw err;
    }
  }

  _startWidgetHeartbeat() {
    if (this.widgetHeartbeatTimer) return;
    const epoch = this.lifecycleEpoch;
    this.widgetHeartbeatTimer = setInterval(() => {
      if (!this.running || epoch !== this.lifecycleEpoch || !this.client || !this.latestSnapshot || this.connectionState === 'revoked') {
        return;
      }
      const scopes = this._getGrantedScopes();
      const usingRemoteRich = !this._isLocalRpcActiveOwner() && this.config.publishRichPresence !== false && scopes.includes('activity:write');
      if (usingRemoteRich) return;
      if (this.config.syncMusicWidget === false || !scopes.includes('widget:music:write')) return;
      const trackPayload = this._buildMusicTrackPayload(this.latestSnapshot);
      void this._publishRemoteWidgetOnly(trackPayload)
        .then(() => {
          if (epoch === this.lifecycleEpoch) {
            this.lastHeartbeatAtMs = Date.now();
            this._emitChange();
          }
        })
        .catch((err) => {
          if (epoch === this.lifecycleEpoch) this._handleError(err);
        });
    }, 25_000);
    this.widgetHeartbeatTimer.unref?.();
  }

  _stopWidgetHeartbeat() {
    if (this.widgetHeartbeatTimer) {
      clearInterval(this.widgetHeartbeatTimer);
      this.widgetHeartbeatTimer = null;
    }
  }

  async _safeClearActivityOnly() {
    if (!this.lastSentRichPresenceActive) return;
    const prevTransport = this.lastSentRichTransport;
    this.lastSentRichPresenceActive = false;
    this.lastSentRichTransport = 'none';

    const clearSessionKey = this.activeSessionKey || this.config.sessionKey;
    if (prevTransport === 'local_rpc' && this.localRpcClient && this.localRpcState.status === 'connected') {
      try {
        await this.localRpcClient.clearActivity(clearSessionKey);
      } catch {}
    }

    if (this.client && this._getGrantedScopes().includes('activity:write')) {
      try {
        await this.client.stopMusic(clearSessionKey);
      } catch {}
    }
  }

  async _safeClearWidgetOnly() {
    this._stopWidgetHeartbeat();
    if (!this.client || !this.lastSentWidgetActive) return;
    this.lastSentWidgetActive = false;
    const scopes = this._getGrantedScopes();
    if (!scopes.includes('widget:music:write')) return;
    try {
      await this.client.clearMusicWidgetLive();
    } catch {
      // Ignore clear errors when offline/revoked
    }
  }

  async clear({ preserveSnapshot = false } = {}) {
    if (!preserveSnapshot) {
      this.latestSnapshot = null;
    }
    this.lastSentSig = '';
    this.lastSentStartedAtMs = 0;
    this.publishedActivity = null;
    this._stopWidgetHeartbeat();

    if (this.connectionState !== 'revoked') {
      await this._safeClearActivityOnly();
      await this._safeClearWidgetOnly();
    }
    this._emitChange();
  }

  async revokeAndDisconnect() {
    this.lifecycleEpoch++;
    await this.clear();
    if (this.client) {
      try {
        await this.client.revokeSelf();
      } catch {
        // Ignore network errors while revoking locally
      }
    }
    this._disconnectSocket();
    this._disconnectLocalRpc();
    this.client = null;
    this.account = null;
    this.serverState = null;
    this.widgetServerError = null;
    this.widgetServerErrorMessage = null;
    this.connectionState = 'idle';
    this.transport = 'none';
    this.lastError = null;
    this._emitChange();
  }

  _handleRevoked(reason) {
    this.lifecycleEpoch++;
    this._stopTimers();
    this._disconnectSocket();
    this.publishedActivity = null;
    this.lastSentSig = '';
    this.lastSentRichPresenceActive = false;
    this.lastSentRichTransport = 'none';
    this.lastSentWidgetActive = false;
    this.connectionState = 'revoked';
    this.transport = 'none';
    this.lastError = reason || 'Authorization revoked on Dreamcod. Please reconnect your account.';
    this._emitChange();
  }

  _handleError(err) {
    if (!err) return;
    if (err.name === 'ResonanceRevokedError' || err.code === 'revoked' || err.code === 'token_reused') {
      if (this.account?.accountId) {
        this.secretStore.markAccountRevoked(this.account.accountId, err.message);
      }
      this._handleRevoked(err.message);
      return;
    }

    const msg = String(err.message || 'Could not reach Dreamcod.');
    this.lastError = msg;

    if (err.status === 401 || err.name === 'ResonanceAuthError') {
      this.connectionState = 'error';
      this.transport = 'none';
    } else if (err.status === 403) {
      this.connectionState = 'error';
    } else if (err.status === 409) {
      this.sequence = Math.max(this.sequence + 1000, Date.now() + 1000);
      this.connectionState = 'error';
    } else if (!this._isLocalRpcActiveOwner()) {
      this.connectionState = 'offline';
      this.transport = 'none';
      this._scheduleReconnect(this.lifecycleEpoch);
    }
    this._emitChange();
  }

  _stopTimers() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.serverPollTimer) {
      clearInterval(this.serverPollTimer);
      this.serverPollTimer = null;
    }
    if (this.localRpcPollTimer) {
      clearInterval(this.localRpcPollTimer);
      this.localRpcPollTimer = null;
    }
    this._stopWidgetHeartbeat();
  }

  _disconnectSocket() {
    if (this.client) {
      try {
        this.client.disconnectRealtime();
      } catch {}
    }
  }

  _disconnectLocalRpc() {
    if (this.localRpcClient) {
      try {
        this.localRpcClient.close();
      } catch {}
      this.localRpcClient = null;
    }
    if (this.localRpcState.status === 'connected') {
      this.localRpcState = {
        ...this.localRpcState,
        status: 'idle'
      };
    }
  }

  async stop({ clearRemote = true } = {}) {
    this.lifecycleEpoch++;
    this.running = false;
    this._stopTimers();
    if (clearRemote) {
      await this.clear();
    }
    this._disconnectSocket();
    this._disconnectLocalRpc();
    this.client = null;
    this.serverState = null;
    if (this.connectionState !== 'revoked') {
      this.connectionState = 'idle';
      this.transport = 'none';
    }
    this._emitChange();
  }
}

module.exports = { DreamcodResonancePublisher };
