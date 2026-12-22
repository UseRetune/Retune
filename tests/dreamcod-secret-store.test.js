'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DreamcodSecretStore } = require('../plugins/dreamcod-connect/secret-store');

function makeMockSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (str) => Buffer.from(str, 'utf8').map((b) => b ^ 0x5a),
    decryptString: (buf) => Buffer.from(buf).map((b) => b ^ 0x5a).toString('utf8')
  };
}

test('DreamcodSecretStore encrypts tokens via safeStorage, rotates, switches, and redacts public output', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytm-dc-secrets-'));
  const safeStorage = makeMockSafeStorage();

  const store = new DreamcodSecretStore({ userDataDir: dir, safeStorage });
  assert.equal(store.getEncryptionStatus(), 'os-keychain');

  store.saveAccount({
    baseUrl: 'http://127.0.0.1:3000',
    clientId: 'dca_test_client',
    tokens: {
      accessToken: 'dcr_at_secret_one',
      refreshToken: 'dcr_rt_secret_one',
      expiresAtMs: Date.now() + 3600_000,
      scope: 'activity:write widget:music:write profile:identity:read'
    },
    actor: { id: 'user_1', username: 'alice', nickname: 'Alice' }
  });

  const rawFileText = fs.readFileSync(path.join(dir, 'dreamcod-connect-secrets.bin'), 'utf8');
  assert.ok(rawFileText.startsWith('DCSC1:'));
  assert.ok(!rawFileText.includes('dcr_at_secret_one'), 'Access token must not appear in plaintext on disk');
  assert.ok(!rawFileText.includes('dcr_rt_secret_one'), 'Refresh token must not appear in plaintext on disk');

  // Public listing must never contain tokens
  const publicList = store.listPublicAccounts();
  assert.equal(publicList.length, 1);
  assert.equal(publicList[0].username, 'alice');
  assert.equal(JSON.stringify(publicList).includes('dcr_at_secret_one'), false);
  assert.equal(JSON.stringify(publicList).includes('dcr_rt_secret_one'), false);

  // Rotate tokens & reload from disk
  store.updateAccountTokens('user_1', {
    accessToken: 'dcr_at_rotated_two',
    refreshToken: 'dcr_rt_rotated_two',
    expiresAtMs: Date.now() + 7200_000
  });
  const reloaded = new DreamcodSecretStore({ userDataDir: dir, safeStorage });
  assert.equal(reloaded.getActiveAccount().tokens.refreshToken, 'dcr_rt_rotated_two');

  // Multi-account add + switch
  reloaded.saveAccount({
    baseUrl: 'http://127.0.0.1:3000',
    clientId: 'dca_test_client',
    tokens: { accessToken: 'dcr_at_bob', refreshToken: 'dcr_rt_bob', expiresAtMs: Date.now() + 3600_000 },
    actor: { id: 'user_2', username: 'bob', nickname: 'Bob' }
  });
  assert.equal(reloaded.getActiveAccount().accountId, 'user_2');
  reloaded.setActiveAccount('user_1');
  assert.equal(reloaded.getActiveAccount().accountId, 'user_1');

  // Origin-scoped account lookup separates localhost dev from https://dreamcod.now
  assert.equal(reloaded.getActiveAccountForBaseUrl('http://127.0.0.1:3000')?.accountId, 'user_1');
  assert.equal(reloaded.getActiveAccountForBaseUrl('https://dreamcod.now'), null);

  reloaded.saveAccount({
    baseUrl: 'https://dreamcod.now',
    clientId: 'dca_prod_client',
    tokens: { accessToken: 'dcr_at_prod', refreshToken: 'dcr_rt_prod', expiresAtMs: Date.now() + 3600_000 },
    actor: { id: 'user_prod_1', username: 'prod_user', nickname: 'Prod User' }
  });
  assert.equal(reloaded.getActiveAccountForBaseUrl('https://dreamcod.now')?.accountId, 'user_prod_1');
  assert.ok(['user_1', 'user_2'].includes(reloaded.getActiveAccountForBaseUrl('http://127.0.0.1:3000')?.accountId));

  // Revocation purges tokens while marking revoked
  reloaded.markAccountRevoked('user_1', 'Token revoked');
  assert.equal(reloaded.getAccount('user_1').status, 'revoked');
  assert.equal(reloaded.getAccount('user_1').tokens, null);

  // Full clear deletes secret file
  reloaded.clearAll();
  assert.equal(fs.existsSync(path.join(dir, 'dreamcod-connect-secrets.bin')), false);

  fs.rmSync(dir, { recursive: true, force: true });
});
