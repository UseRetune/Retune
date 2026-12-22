'use strict';

const fs = require('fs');
const path = require('path');
const manifest = require('./manifest.json');
const { DreamcodSecretStore } = require('./secret-store');
const { startPkceFlow, startDeviceFlow, loadResonanceSdk } = require('./oauth-flow');
const { DreamcodResonancePublisher } = require('./publisher');
const { discoverServerWellKnownResonance } = require('./local-rpc');
const { validateServerBaseUrl } = require('../../src/plugins/playback-types');

function loadDefaultClientIdFromAppConfig() {
  if (process.env.YTM_DREAMCOD_CLIENT_ID && process.env.YTM_DREAMCOD_CLIENT_ID.trim()) {
    return process.env.YTM_DREAMCOD_CLIENT_ID.trim();
  }
  const candidates = [
    path.join(path.dirname(process.execPath), 'config.json'),
    path.join(__dirname, '..', '..', 'config.json')
  ];
  for (const cfgPath of candidates) {
    try {
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (parsed && typeof parsed.dreamcodClientId === 'string' && parsed.dreamcodClientId.trim()) {
          return parsed.dreamcodClientId.trim();
        }
      }
    } catch {
      // Ignore malformed config.json
    }
  }
  return '';
}

function loadDefaultBaseUrlFromAppConfig() {
  if (process.env.YTM_DREAMCOD_BASE_URL) {
    const validEnv = validateServerBaseUrl(process.env.YTM_DREAMCOD_BASE_URL);
    if (validEnv) return validEnv;
  }
  const candidates = [
    path.join(path.dirname(process.execPath), 'config.json'),
    path.join(__dirname, '..', '..', 'config.json')
  ];
  for (const cfgPath of candidates) {
    try {
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (parsed && typeof parsed.dreamcodBaseUrl === 'string') {
          const valid = validateServerBaseUrl(parsed.dreamcodBaseUrl);
          if (valid) return valid;
        }
      }
    } catch {
      // Ignore malformed config.json
    }
  }
  return manifest.defaultBaseUrl;
}

/**
 * Creates the official optional Dreamcod Connect plugin definition for PluginHost.
 */
function createDreamcodConnectPlugin(options = {}) {
  const defaultConfig = {
    baseUrl: loadDefaultBaseUrlFromAppConfig(),
    clientId: loadDefaultClientIdFromAppConfig(),
    publishRichPresence: true,
    syncMusicWidget: true,
    allowOfflinePublishing: true,
    autoConnectLocalRpc: true,
    requestActivityRead: true,
    requestMusicWidgetRead: true,
    ttlSeconds: 45,
    sessionKey: 'ytm-desktop'
  };

  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    official: manifest.official,
    optional: manifest.optional,
    description: manifest.description,
    defaultConfig,

    getUninstalledState(config) {
      return {
        encryptionBackend: 'os-keychain',
        accounts: [],
        activeAccount: null,
        authFlow: { status: 'idle', flow: null, userCode: null, verificationUri: null, error: null, reason: null },
        publisher: {
          connectionState: 'idle',
          transport: 'none',
          lastError: null,
          lastPublishedAtMs: null,
          lastHeartbeatAtMs: null,
          publishedActivity: null,
          serverState: null,
          permissions: {
            hasAccount: false,
            requiredScopes: ['profile:identity:read', 'activity:write', 'activity:read', 'widget:music:write', 'widget:music:read'],
            grantedScopes: [],
            missingScopes: [],
            missingRichPresence: false,
            missingMusicWidget: false,
            missingWidgetRead: false
          },
          capabilities: {
            richPresence: { enabledByUser: true, hasScope: false, status: 'not_connected', transport: 'none', reason: null, actionRequired: 'connect_account' },
            musicWidget: { enabledByUser: true, hasScope: false, hasReadScope: false, serverConfigured: null, serverMode: null, showWhileOffline: null, widgetState: null, status: 'not_connected', reason: null, actionRequired: 'connect_account' },
            localRpc: { status: 'idle', host: null, port: null, actor: null, capabilities: [], accountMismatch: false, detail: null, checkedAtMs: null },
            remoteResonance: { connected: false, transport: 'none', isDreamcodOnline: null, isInvisible: null, allowOfflinePublishing: true }
          },
          localRpc: { status: 'idle', host: null, port: null, actor: null, capabilities: [], accountMismatch: false, detail: null, checkedAtMs: null }
        },
        supportedScopes: manifest.supportedScopes,
        config
      };
    },

    create(ctx) {
      const secretStore = new DreamcodSecretStore({
        userDataDir: ctx.userDataDir,
        safeStorage: options.safeStorage
      });
      const publisher = new DreamcodResonancePublisher({
        secretStore,
        fetchImpl: options.fetchImpl,
        webSocketFactory: options.webSocketFactory,
        discoveryPaths: options.discoveryPaths,
        candidatePorts: options.candidatePorts || manifest.localRpcPorts,
        config: ctx.getConfig(),
        onDiscoveredEndpoint: ({ baseUrl, clientId }) => {
          const cur = ctx.getConfig();
          const patch = {};
          const validCurBase = validateServerBaseUrl(cur.baseUrl || manifest.defaultBaseUrl);
          const validDiscoveredBase = baseUrl ? validateServerBaseUrl(baseUrl) : null;
          if (validDiscoveredBase && !cur.baseUrl) {
            patch.baseUrl = validDiscoveredBase;
          }
          if (clientId && !cur.clientId && (!validDiscoveredBase || validDiscoveredBase === validCurBase)) {
            patch.clientId = clientId;
          }
          if (Object.keys(patch).length > 0) {
            ctx.updateConfig(patch);
            ctx.notifyStateChanged();
          }
        },
        onStateChange: () => ctx.notifyStateChanged()
      });

      let activeAuthFlow = null;
      let authFlowState = {
        status: 'idle', // idle | pending | error | success
        flow: null,
        userCode: null,
        verificationUri: null,
        verificationUriComplete: null,
        authorizeUrl: null,
        requestedScopes: [],
        reason: null,
        error: null
      };

      const buildScopesForAuth = (cfg, requestedOverrides) => {
        const scopes = ['profile:identity:read'];
        const wantRich = requestedOverrides?.publishRichPresence ?? cfg.publishRichPresence !== false;
        const wantWidget = requestedOverrides?.syncMusicWidget ?? cfg.syncMusicWidget !== false;
        if (wantRich) {
          scopes.push('activity:write');
          if (cfg.requestActivityRead !== false) scopes.push('activity:read');
        }
        if (wantWidget) {
          scopes.push('widget:music:write');
          if (cfg.requestMusicWidgetRead !== false) scopes.push('widget:music:read');
        }
        if (Array.isArray(requestedOverrides?.extraScopes)) {
          for (const s of requestedOverrides.extraScopes) {
            if (manifest.supportedScopes.includes(s) && !scopes.includes(s)) {
              scopes.push(s);
            }
          }
        }
        if (scopes.length === 1) {
          scopes.push('activity:write', 'activity:read');
        }
        return scopes;
      };

      const resolveBaseAndClientId = async (cfg, payload = {}) => {
        let baseUrl = validateServerBaseUrl(payload.baseUrl || cfg.baseUrl || manifest.defaultBaseUrl);
        let clientId = String(payload.clientId || cfg.clientId || '').trim();

        if (!baseUrl) {
          throw new Error('Enter a valid Dreamcod server URL (port 8080 is not allowed).');
        }

        if (!clientId) {
          const wellKnown = await discoverServerWellKnownResonance(baseUrl, options.fetchImpl);
          if (wellKnown?.clientId) {
            baseUrl = wellKnown.baseUrl || baseUrl;
            clientId = wellKnown.clientId;
            ctx.updateConfig({ baseUrl, clientId });
          }
        }

        return { baseUrl, clientId };
      };

      const cancelOngoingAuth = () => {
        if (activeAuthFlow) {
          try {
            activeAuthFlow.cancel();
          } catch {}
          activeAuthFlow = null;
        }
        authFlowState = {
          status: 'idle',
          flow: null,
          userCode: null,
          verificationUri: null,
          verificationUriComplete: null,
          authorizeUrl: null,
          requestedScopes: [],
          reason: null,
          error: null
        };
      };

      const launchAuthFlow = async (flowType, payload = {}) => {
        cancelOngoingAuth();
        const cfg = ctx.getConfig();
        const { baseUrl, clientId } = await resolveBaseAndClientId(cfg, payload);
        if (!clientId) {
          throw new Error(
            'No Dreamcod Application Client ID is configured for this server yet. Open Advanced Developer Settings to enter or register one.'
          );
        }
        ctx.updateConfig({ baseUrl, clientId });

        const scopes = Array.isArray(payload.scopes) && payload.scopes.length > 0
          ? payload.scopes
          : buildScopesForAuth({ ...cfg, baseUrl, clientId }, payload);

        if (flowType === 'pkce') {
          const flow = await startPkceFlow({
            baseUrl,
            clientId,
            scopes,
            preferredPorts: manifest.callbackPorts,
            openExternalUrl: options.openExternalUrl || ctx.openExternalUrl,
            fetchImpl: options.fetchImpl
          });
          activeAuthFlow = flow;
          authFlowState = {
            status: 'pending',
            flow: 'pkce',
            userCode: null,
            verificationUri: null,
            verificationUriComplete: null,
            authorizeUrl: flow.authorizeUrl,
            requestedScopes: scopes,
            reason: payload.reason || null,
            error: null
          };
          ctx.notifyStateChanged();

          void flow
            .waitForTokens()
            .then(async (result) => {
              if (activeAuthFlow !== flow) return;
              activeAuthFlow = null;
              const saved = secretStore.saveAccount(result);
              authFlowState = {
                status: 'success',
                flow: 'pkce',
                userCode: null,
                verificationUri: null,
                verificationUriComplete: null,
                authorizeUrl: null,
                requestedScopes: scopes,
                reason: null,
                error: null
              };
              await publisher.start(saved, ctx.getConfig());
              ctx.notifyStateChanged();
            })
            .catch((err) => {
              if (activeAuthFlow !== flow) return;
              activeAuthFlow = null;
              authFlowState = {
                status: 'error',
                flow: 'pkce',
                userCode: null,
                verificationUri: null,
                verificationUriComplete: null,
                authorizeUrl: null,
                requestedScopes: scopes,
                reason: null,
                error: err?.message || 'PKCE authorization failed.'
              };
              ctx.notifyStateChanged();
            });

          return { started: true, flow: 'pkce', authorizeUrl: flow.authorizeUrl, redirectUri: flow.redirectUri, scopes };
        }

        const flow = await startDeviceFlow({
          baseUrl,
          clientId,
          scopes,
          openExternalUrl: payload.openBrowser === false ? undefined : (options.openExternalUrl || ctx.openExternalUrl),
          fetchImpl: options.fetchImpl
        });
        activeAuthFlow = flow;
        authFlowState = {
          status: 'pending',
          flow: 'device',
          userCode: flow.userCode,
          verificationUri: flow.verificationUri,
          verificationUriComplete: flow.verificationUriComplete,
          authorizeUrl: null,
          requestedScopes: scopes,
          reason: payload.reason || null,
          error: null
        };
        ctx.notifyStateChanged();

        void flow
          .waitForTokens()
          .then(async (result) => {
            if (activeAuthFlow !== flow) return;
            activeAuthFlow = null;
            const saved = secretStore.saveAccount(result);
            authFlowState = {
              status: 'success',
              flow: 'device',
              userCode: null,
              verificationUri: null,
              verificationUriComplete: null,
              authorizeUrl: null,
              requestedScopes: scopes,
              reason: null,
              error: null
            };
            await publisher.start(saved, ctx.getConfig());
            ctx.notifyStateChanged();
          })
          .catch((err) => {
            if (activeAuthFlow !== flow) return;
            activeAuthFlow = null;
            authFlowState = {
              status: 'error',
              flow: 'device',
              userCode: null,
              verificationUri: null,
              verificationUriComplete: null,
              authorizeUrl: null,
              requestedScopes: scopes,
              reason: null,
              error: err?.message || 'Device authorization failed.'
            };
            ctx.notifyStateChanged();
          });

        return {
          started: true,
          flow: 'device',
          userCode: flow.userCode,
          verificationUri: flow.verificationUri,
          verificationUriComplete: flow.verificationUriComplete,
          scopes
        };
      };

      return {
        async install() {
          // No network activity on install; wait for explicit enable.
        },

        async start(cfg) {
          const activeAccount = secretStore.getActiveAccountForBaseUrl(cfg.baseUrl || manifest.defaultBaseUrl);
          await publisher.start(activeAccount, cfg);
          if (!cfg.clientId && cfg.baseUrl) {
            const wellKnown = await discoverServerWellKnownResonance(cfg.baseUrl, options.fetchImpl).catch(() => null);
            if (wellKnown?.clientId) {
              ctx.updateConfig({
                baseUrl: wellKnown.baseUrl || cfg.baseUrl,
                clientId: wellKnown.clientId
              });
              ctx.notifyStateChanged();
            }
          }
        },

        async stop() {
          cancelOngoingAuth();
          await publisher.stop({ clearRemote: true });
        },

        async uninstall() {
          cancelOngoingAuth();
          await publisher.revokeAndDisconnect();
          secretStore.clearAll();
        },

        async configure(nextConfig, rawPatch = null, prevConfig = null) {
          const prevBase = validateServerBaseUrl(
            (prevConfig && prevConfig.baseUrl) || publisher.config?.baseUrl || manifest.defaultBaseUrl
          );
          const validated = { ...nextConfig };
          if (validated.baseUrl !== undefined) {
            const validBase = validateServerBaseUrl(validated.baseUrl);
            if (!validBase) {
              throw new Error('Invalid Dreamcod server URL. Use HTTPS or local loopback (never port 8080).');
            }
            validated.baseUrl = validBase;
          }
          if (validated.clientId !== undefined) {
            validated.clientId = String(validated.clientId).trim();
          }

          const nextBase = validated.baseUrl !== undefined ? validated.baseUrl : prevBase;
          const serverChanged = Boolean(prevBase && nextBase && nextBase !== prevBase);
          const matchingAccount = secretStore.getActiveAccountForBaseUrl(nextBase);
          const explicitClientId =
            rawPatch && typeof rawPatch === 'object' && Object.prototype.hasOwnProperty.call(rawPatch, 'clientId');

          if (serverChanged && !explicitClientId) {
            const prevServerAccount = secretStore.getActiveAccountForBaseUrl(prevBase);
            if (matchingAccount?.clientId) {
              validated.clientId = matchingAccount.clientId;
            } else if (
              prevConfig?.clientId &&
              (prevServerAccount?.clientId === prevConfig.clientId || prevBase !== nextBase)
            ) {
              validated.clientId = loadDefaultClientIdFromAppConfig() || '';
            }
          }

          ctx.updateConfig(validated);
          if (serverChanged) {
            await publisher.clear({ preserveSnapshot: true });
            await publisher.start(matchingAccount, ctx.getConfig());
            const curAfter = ctx.getConfig();
            if (!curAfter.clientId && nextBase) {
              const wellKnown = await discoverServerWellKnownResonance(nextBase, options.fetchImpl).catch(() => null);
              if (wellKnown?.clientId) {
                ctx.updateConfig({ clientId: wellKnown.clientId });
                ctx.notifyStateChanged();
              }
            }
          } else {
            await publisher.configure(validated);
          }
        },

        async onPlaybackUpdate(snapshot) {
          await publisher.publishSnapshot(snapshot);
        },

        async onPlaybackClear() {
          await publisher.clear();
        },

        getPublicState() {
          const cfg = ctx.getConfig();
          const validCfgBase = validateServerBaseUrl(cfg.baseUrl || manifest.defaultBaseUrl);
          const accounts = secretStore.listPublicAccounts().map((acc) => ({
            ...acc,
            matchesCurrentServer: validateServerBaseUrl(acc.baseUrl) === validCfgBase
          }));
          const activeAccount =
            accounts.find((a) => a.isActive && a.matchesCurrentServer) ||
            accounts.find((a) => a.matchesCurrentServer && a.status !== 'revoked') ||
            accounts.find((a) => a.matchesCurrentServer) ||
            null;
          return {
            encryptionBackend: secretStore.getEncryptionStatus(),
            accounts,
            activeAccount,
            authFlow: { ...authFlowState },
            publisher: publisher.getPublicState(),
            supportedScopes: manifest.supportedScopes
          };
        },

        async handleAction(action, payload = {}) {
          const cfg = ctx.getConfig();

          if (action === 'startPkceAuth') {
            return launchAuthFlow('pkce', payload);
          }

          if (action === 'startDeviceAuth') {
            return launchAuthFlow('device', payload);
          }

          if (action === 'authorizeMissingScopes' || action === 'reconcilePermissions') {
            const perms = publisher.getPermissionReport();
            const flow = payload.flow === 'device' ? 'device' : 'pkce';
            const unionScopes = [
              ...new Set([
                ...perms.requiredScopes,
                ...(Array.isArray(payload.extraScopes) ? payload.extraScopes : [])
              ])
            ];
            return launchAuthFlow(flow, {
              ...payload,
              scopes: unionScopes,
              reason:
                payload.reason ||
                (perms.missingMusicWidget
                  ? 'Grant Persistent Music Widget permission (widget:music:write) on Dreamcod.'
                  : 'Grant missing Dreamcod permissions.')
            });
          }

          if (action === 'cancelAuth') {
            cancelOngoingAuth();
            ctx.notifyStateChanged();
            return { cancelled: true };
          }

          if (action === 'switchAccount') {
            const accountId = String(payload.accountId || '').trim();
            await publisher.clear({ preserveSnapshot: true });
            const nextAccount = secretStore.setActiveAccount(accountId);
            if (nextAccount?.baseUrl) {
              ctx.updateConfig({
                baseUrl: nextAccount.baseUrl,
                ...(nextAccount.clientId ? { clientId: nextAccount.clientId } : {})
              });
            }
            await publisher.start(nextAccount, ctx.getConfig());
            return { activeAccountId: accountId };
          }

          if (action === 'disconnectAccount') {
            const targetId = String(
              payload.accountId || secretStore.getActiveAccountForBaseUrl(cfg.baseUrl)?.accountId || ''
            ).trim();
            if (!targetId) return { disconnected: true };
            const target = secretStore.getAccount(targetId);
            const currentServerActive = secretStore.getActiveAccountForBaseUrl(cfg.baseUrl);
            const wasActive = currentServerActive?.accountId === targetId;

            if (wasActive) {
              await publisher.revokeAndDisconnect();
            } else if (target?.tokens && (target.tokens.refreshToken || target.tokens.accessToken)) {
              try {
                const sdk = await loadResonanceSdk();
                await sdk.revokeToken({
                  baseUrl: target.baseUrl,
                  token: target.tokens.refreshToken || target.tokens.accessToken,
                  fetchImpl: options.fetchImpl
                });
              } catch {}
            }

            secretStore.removeAccount(targetId);
            const nextActive = secretStore.getActiveAccountForBaseUrl(ctx.getConfig().baseUrl);
            if (wasActive || nextActive) {
              await publisher.start(nextActive, ctx.getConfig());
            }
            return { disconnected: true, activeAccountId: nextActive?.accountId || null };
          }

          if (action === 'refreshStatus') {
            await publisher.refreshServerState();
            if (cfg.autoConnectLocalRpc !== false) {
              await publisher.probeAndConnectLocalRpc().catch(() => {});
            }
            if (publisher.latestSnapshot) {
              await publisher.publishSnapshot(publisher.latestSnapshot, { force: true });
            }
            return { ok: true };
          }

          if (action === 'probeLocalRpc') {
            const connected = await publisher.probeAndConnectLocalRpc();
            return { connected, localRpc: publisher.localRpcState };
          }

          if (action === 'authorizeLocalRpc') {
            const lr = publisher.localRpcState;
            if (!lr.host || !lr.port) {
              throw new Error('Dreamcod Desktop local RPC is not currently detected.');
            }
            const fetchImpl = options.fetchImpl || fetch;
            const pairRes = await fetchImpl(`http://${lr.host}:${lr.port}/rpc/v1/pair`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                appName: 'YouTube Music Desktop',
                clientId: cfg.clientId || undefined,
                scopes: publisher.getRequiredScopes(cfg)
              })
            });
            const pairData = await pairRes.json().catch(() => null);
            if (!pairRes.ok || !pairData?.approved || !pairData?.token) {
              throw new Error(pairData?.message || 'Dreamcod Desktop declined or did not support local pairing.');
            }
            secretStore.setLocalRpcToken(`${lr.host}:${lr.port}`, pairData.token);
            const connected = await publisher.probeAndConnectLocalRpc();
            return { authorized: true, connected };
          }

          if (action === 'reconnect') {
            const active = secretStore.getActiveAccountForBaseUrl(cfg.baseUrl || manifest.defaultBaseUrl);
            await publisher.start(active, cfg);
            return { ok: true };
          }

          if (action === 'openDreamcodIntegrations' || action === 'openWidgetSettings') {
            const validBase = validateServerBaseUrl(payload.baseUrl || cfg.baseUrl || manifest.defaultBaseUrl);
            if (!validBase) {
              throw new Error('Invalid Dreamcod server URL.');
            }
            const hash = action === 'openWidgetSettings' ? '#music-widget' : '';
            const url = `${validBase}/app/settings/integrations${hash}`;
            await (options.openExternalUrl || ctx.openExternalUrl)(url);
            return { opened: url };
          }

          if (action === 'exportSafeConfig') {
            return {
              id: manifest.id,
              version: manifest.version,
              config: {
                baseUrl: cfg.baseUrl,
                clientId: cfg.clientId,
                publishRichPresence: Boolean(cfg.publishRichPresence),
                syncMusicWidget: Boolean(cfg.syncMusicWidget),
                allowOfflinePublishing: Boolean(cfg.allowOfflinePublishing),
                autoConnectLocalRpc: cfg.autoConnectLocalRpc !== false,
                ttlSeconds: Number(cfg.ttlSeconds) || 45,
                sessionKey: cfg.sessionKey || 'ytm-desktop'
              }
            };
          }

          throw new Error(`Unsupported Dreamcod Connect action: ${action}`);
        }
      };
    }
  };
}

module.exports = { createDreamcodConnectPlugin };
