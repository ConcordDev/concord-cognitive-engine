// Phone approval tokens: verified on-device, args-bound, single-use,
// expiring; cannot widen grants/never-list/allowlist; local CLI still works.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { approvalArgsHash, decideApproval, listApprovals } from '../lib/approvals.mjs';
import {
  approvalTokenSigningBytes, claimApprovalTokenJti, verifyApprovalToken,
} from '../lib/approval-token.mjs';
import { pairDevice } from '../lib/client.mjs';
import { saveDevice } from '../lib/config.mjs';
import { createDaemon } from '../lib/daemon.mjs';
import { addGrant } from '../lib/grants.mjs';
import { sha256Hex } from '../lib/receipts.mjs';
import { executeTool } from '../lib/tools.mjs';
import { KEY_OPTS, makeWorkspace, startMockServer, tempDir, waitFor } from './helpers.mjs';

function approver() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return { privateKey, publicKeyB64: spki.subarray(spki.length - 32).toString('base64') };
}

let jtiCounter = 0;
function mint(privateKey, payload) {
  const nowS = Math.floor(Date.now() / 1000);
  const full = {
    v: 1, typ: 'concord-local-approval', jti: `jti-${++jtiCounter}-${crypto.randomBytes(4).toString('hex')}`,
    decision: 'approved', iat: nowS, exp: nowS + 300, ...payload,
  };
  const sig = crypto.sign(null, approvalTokenSigningBytes(full), privateKey);
  return `clat1.${Buffer.from(JSON.stringify(full)).toString('base64url')}.${sig.toString('base64url')}`;
}

function setup({ mode = 'read+write', exec = false, pinKey = true } = {}) {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'before\n', 'script.mjs': 'console.log("ran")\n' });
  const grant = addGrant(configDir, { path: ws, mode, exec });
  const appr = approver();
  saveDevice(configDir, {
    deviceId: 'dev_phone_1',
    ...(pinKey ? { approvalPublicKeyB64: appr.publicKeyB64 } : {}),
  });
  const writeArgs = {
    op: 'write', path: 'a.txt',
    beforeHash: sha256Hex(Buffer.from('before\n')),
    afterHash: sha256Hex(Buffer.from('after\n')),
  };
  const writeToken = (overrides = {}, key = appr.privateKey) => mint(key, {
    deviceId: 'dev_phone_1', kind: 'file_write', workspaceId: grant.id,
    argsHash: approvalArgsHash('file_write', grant.id, writeArgs), ...overrides,
  });
  return { configDir, ws, grant, appr, writeArgs, writeToken };
}

const writeCall = (s, token, extra = {}) => executeTool({
  configDir: s.configDir, grants: [s.grant], tool: 'file_write',
  input: { op: 'write', path: 'a.txt', content: 'after\n' },
  approvalTimeoutMs: 400, remoteApprovalToken: token, ...extra,
});

test('valid phone token approves the exact write; receipt provenance recorded', async () => {
  const s = setup();
  const { result } = await writeCall(s, s.writeToken());
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.approvalVia, 'phone-approval-token');
  assert.equal(fs.readFileSync(path.join(s.ws, 'a.txt'), 'utf8'), 'after\n');
  const consumed = listApprovals(s.configDir, { status: 'consumed' });
  assert.equal(consumed.length, 1);
  assert.equal(consumed[0].decidedBy, 'phone-approval-token');
});

test('token in tool input is ignored (model cannot present one); local CLI still approves', async () => {
  const s = setup();
  const promise = executeTool({
    configDir: s.configDir, grants: [s.grant], tool: 'file_write',
    input: { op: 'write', path: 'a.txt', content: 'after\n', approvalToken: s.writeToken() },
    approvalTimeoutMs: 10_000,
  });
  const pending = await waitFor(() => listApprovals(s.configDir, { status: 'pending' })[0]);
  decideApproval(s.configDir, pending.id, 'approved');
  const { result } = await promise;
  assert.equal(result.ok, true);
  assert.equal(result.approvalVia, 'local-cli');
});

test('invalid tokens rejected with reason, no write, local wait continues to timeout', async () => {
  const cases = [
    ['expired', (s) => s.writeToken({ iat: Math.floor(Date.now() / 1000) - 600, exp: Math.floor(Date.now() / 1000) - 60 }), 'expired'],
    ['wrong device', (s) => s.writeToken({ deviceId: 'dev_other' }), 'wrong_device'],
    ['wrong workspace', (s) => s.writeToken({ workspaceId: 'ws_other' }), 'wrong_workspace'],
    ['args mismatch', (s) => s.writeToken({ argsHash: 'f'.repeat(64) }), 'args_mismatch'],
    ['wrong kind', (s) => s.writeToken({ kind: 'code_execute' }), 'wrong_kind'],
    ['lifetime too long', (s) => s.writeToken({ exp: Math.floor(Date.now() / 1000) + 3600 }), 'lifetime_too_long'],
    ['wrong key', (s) => s.writeToken({}, approver().privateKey), 'bad_signature'],
    ['garbage', () => 'clat1.not-a-token.nope', 'malformed_token'],
  ];
  for (const [name, make, reason] of cases) {
    const s = setup();
    const { result } = await writeCall(s, make(s));
    assert.equal(result.ok, false, name);
    assert.equal(result.errorCode, 'approval_timeout', name);
    assert.match(result.message, new RegExp(`phone approval token rejected: ${reason}`), name);
    assert.equal(fs.readFileSync(path.join(s.ws, 'a.txt'), 'utf8'), 'before\n', `${name}: disk untouched`);
  }
});

test('no pinned approver key = remote approval refused, local still works', async () => {
  const s = setup({ pinKey: false });
  const { result } = await writeCall(s, s.writeToken());
  assert.equal(result.ok, false);
  assert.match(result.message, /no_approval_key_pinned/);
  assert.equal(fs.readFileSync(path.join(s.ws, 'a.txt'), 'utf8'), 'before\n');
});

test('replayed token refused even for the identical action', async () => {
  const s = setup();
  const token = s.writeToken();
  const first = await writeCall(s, token);
  assert.equal(first.result.ok, true);
  fs.writeFileSync(path.join(s.ws, 'a.txt'), 'before\n'); // identical action again
  const second = await writeCall(s, token);
  assert.equal(second.result.ok, false);
  assert.match(second.result.message, /phone approval token rejected: replayed/);
  assert.equal(fs.readFileSync(path.join(s.ws, 'a.txt'), 'utf8'), 'before\n');
  // unit-level single-use claim
  assert.equal(claimApprovalTokenJti(s.configDir, 'jti-unit-1'), true);
  assert.equal(claimApprovalTokenJti(s.configDir, 'jti-unit-1'), false);
});

test('token cannot widen grant mode, never-list, or exec allowlist', async () => {
  // read+propose grant: valid token still cannot apply a write
  const propose = setup({ mode: 'read+propose' });
  const r1 = await writeCall(propose, propose.writeToken());
  assert.equal(r1.result.errorCode, 'mode_no_write');
  assert.equal(fs.readFileSync(path.join(propose.ws, 'a.txt'), 'utf8'), 'before\n');

  // never-list path: valid token for that exact (refused) action still refused
  const s = setup();
  const envArgs = { op: 'write', path: '.env', beforeHash: null, afterHash: sha256Hex(Buffer.from('x')) };
  const envToken = mint(s.appr.privateKey, {
    deviceId: 'dev_phone_1', kind: 'file_write', workspaceId: s.grant.id,
    argsHash: approvalArgsHash('file_write', s.grant.id, envArgs),
  });
  const r2 = await executeTool({
    configDir: s.configDir, grants: [s.grant], tool: 'file_write',
    input: { op: 'write', path: '.env', content: 'x' },
    approvalTimeoutMs: 400, remoteApprovalToken: envToken,
  });
  assert.equal(r2.result.ok, false);
  assert.equal(r2.result.errorCode, 'not_found');
  assert.ok(!fs.existsSync(path.join(s.ws, '.env')));

  // exec allowlist: valid token for a disallowed command still refused
  const ex = setup({ exec: true });
  const execArgs = { command: ['rm', '-rf', 'a.txt'], cwd: '.', timeoutMs: 30_000 };
  const execToken = mint(ex.appr.privateKey, {
    deviceId: 'dev_phone_1', kind: 'code_execute', workspaceId: ex.grant.id,
    argsHash: approvalArgsHash('code_execute', ex.grant.id, execArgs),
  });
  const r3 = await executeTool({
    configDir: ex.configDir, grants: [ex.grant], tool: 'code_execute',
    input: { command: ['rm', '-rf', 'a.txt'] },
    approvalTimeoutMs: 400, remoteApprovalToken: execToken,
  });
  assert.equal(r3.result.errorCode, 'exec_not_allowed');
  assert.ok(fs.existsSync(path.join(ex.ws, 'a.txt')));
});

test('valid phone token approves allowlisted exec', async () => {
  const s = setup({ exec: true });
  const execArgs = { command: ['node', 'script.mjs'], cwd: '.', timeoutMs: 30_000 };
  const token = mint(s.appr.privateKey, {
    deviceId: 'dev_phone_1', kind: 'code_execute', workspaceId: s.grant.id,
    argsHash: approvalArgsHash('code_execute', s.grant.id, execArgs),
  });
  const { result } = await executeTool({
    configDir: s.configDir, grants: [s.grant], tool: 'code_execute',
    input: { command: ['node', 'script.mjs'] },
    approvalTimeoutMs: 400, remoteApprovalToken: token,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.stdout, /ran/);
  assert.equal(result.approvalVia, 'phone-approval-token');
});

test('verifyApprovalToken unit: tampered payload fails signature', () => {
  const s = setup();
  const token = s.writeToken();
  const [prefix, payloadB64, sig] = token.split('.');
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  payload.argsHash = 'a'.repeat(64);
  const tampered = `${prefix}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${sig}`;
  const verdict = verifyApprovalToken(tampered, {
    expect: {
      kind: 'file_write', workspaceId: s.grant.id,
      argsHash: approvalArgsHash('file_write', s.grant.id, s.writeArgs),
    },
    trust: { publicKeyB64: s.appr.publicKeyB64, deviceId: 'dev_phone_1' },
  });
  assert.deepEqual(verdict, { valid: false, reason: 'bad_signature' });
});

test('daemon: token arrives via call.context, write executes, receipt carries approvalVia', async () => {
  const mock = await startMockServer();
  try {
    const configDir = tempDir();
    const ws = makeWorkspace({ 'a.txt': 'before\n' });
    await pairDevice({ configDir, server: mock.url, code: '424242', keyOpts: KEY_OPTS });
    const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
    const appr = approver();
    // Pin approver key as pairing/trust-key would (deviceId from mock pairing).
    const { loadDevice } = await import('../lib/config.mjs');
    saveDevice(configDir, { ...loadDevice(configDir), approvalPublicKeyB64: appr.publicKeyB64 });
    const writeArgs = {
      op: 'write', path: 'a.txt',
      beforeHash: sha256Hex(Buffer.from('before\n')),
      afterHash: sha256Hex(Buffer.from('after\n')),
    };
    const token = mint(appr.privateKey, {
      deviceId: 'dev_test_1', kind: 'file_write', workspaceId: grant.id,
      argsHash: approvalArgsHash('file_write', grant.id, writeArgs),
    });
    mock.queueCall({
      id: 'call_phone_1', tool: 'file_write',
      input: { op: 'write', path: 'a.txt', content: 'after\n', workspaceId: grant.id },
      context: { approvalToken: token },
    });
    const daemon = createDaemon({ configDir, keyOpts: KEY_OPTS, pollWaitMs: 10, watch: false, approvalTimeoutMs: 2000 });
    const poll = await daemon.pollOnce();
    assert.equal(poll.result.ok, true, JSON.stringify(poll.result));
    assert.equal(poll.result.approvalVia, 'phone-approval-token');
    assert.equal(poll.result.receipt.approvalVia, 'phone-approval-token');
    assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'after\n');
    daemon.stop();
  } finally { await mock.close(); }
});

test('daemon queue flow: post approval -> phone decides -> token verified -> consume reported', async () => {
  const mock = await startMockServer();
  try {
    const configDir = tempDir();
    const ws = makeWorkspace({ 'a.txt': 'before\n' });
    await pairDevice({ configDir, server: mock.url, code: '424242', keyOpts: KEY_OPTS });
    const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
    const appr = approver();
    const { loadDevice } = await import('../lib/config.mjs');
    const { keyIdForPublicKeyB64 } = await import('../lib/approval-token.mjs');
    const keyId = keyIdForPublicKeyB64(appr.publicKeyB64);
    saveDevice(configDir, {
      ...loadDevice(configDir),
      serverPublicKeys: { [keyId]: appr.publicKeyB64 },
    });
    const seen = { created: null, consumed: false };
    const fetchImpl = async (url, opts = {}) => {
      const u = new URL(url);
      if (u.pathname === '/api/local/device/approvals' && opts.method === 'POST') {
        seen.created = JSON.parse(opts.body);
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'srv_appr_1' }) };
      }
      if (u.pathname === '/api/local/device/approvals/srv_appr_1') {
        const token = mint(appr.privateKey, {
          deviceId: 'dev_test_1', approvalId: 'srv_appr_1', userId: 'user_1', keyId,
          kind: 'file_write', workspaceId: grant.id, argsHash: seen.created.argsHash,
        });
        return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'approved', token }) };
      }
      if (u.pathname === '/api/local/device/approvals/srv_appr_1/consume') {
        seen.consumed = true;
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      }
      return fetch(url, opts);
    };
    mock.queueCall({
      id: 'call_queue_1', tool: 'file_write',
      input: { op: 'write', path: 'a.txt', content: 'after\n', workspaceId: grant.id },
    });
    const daemon = createDaemon({
      configDir, keyOpts: KEY_OPTS, fetchImpl, pollWaitMs: 10, watch: false, approvalTimeoutMs: 30_000,
    });
    const poll = await daemon.pollOnce();
    assert.equal(poll.result.ok, true, JSON.stringify(poll.result));
    assert.equal(poll.result.approvalVia, 'phone-approval-token');
    assert.equal(seen.created.kind, 'file_write');
    assert.match(seen.created.argsHash, /^[0-9a-f]{64}$/);
    await waitFor(() => seen.consumed);
    assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'after\n');
    daemon.stop();
  } finally { await mock.close(); }
});

test('daemon queue: policy_forbidden refuses, local approval cannot override', async () => {
  const mock = await startMockServer();
  try {
    const configDir = tempDir();
    const ws = makeWorkspace({ 'a.txt': 'before\n' });
    await pairDevice({ configDir, server: mock.url, code: '424242', keyOpts: KEY_OPTS });
    const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
    const fetchImpl = async (url, opts = {}) => {
      const u = new URL(url);
      if (u.pathname === '/api/local/device/approvals') {
        return { ok: false, status: 403, text: async () => JSON.stringify({ error: 'policy_forbidden' }) };
      }
      return fetch(url, opts);
    };
    mock.queueCall({
      id: 'call_policy_1', tool: 'file_write',
      input: { op: 'write', path: 'a.txt', content: 'after\n', workspaceId: grant.id },
    });
    const daemon = createDaemon({
      configDir, keyOpts: KEY_OPTS, fetchImpl, pollWaitMs: 10, watch: false, approvalTimeoutMs: 30_000,
    });
    const poll = await daemon.pollOnce();
    assert.equal(poll.result.ok, false);
    assert.equal(poll.result.errorCode, 'policy_forbidden');
    assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'before\n');
    daemon.stop();
  } finally { await mock.close(); }
});

test('heartbeat refreshes pinned approver keys + policy into device.json', async () => {
  const mock = await startMockServer();
  try {
    const configDir = tempDir();
    await pairDevice({ configDir, server: mock.url, code: '424242', keyOpts: KEY_OPTS });
    const appr = approver();
    const fetchImpl = async (url, opts = {}) => {
      const u = new URL(url);
      if (u.pathname === '/api/local/device/heartbeat') {
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify({
            ok: true,
            approvalPublicKeyB64: appr.publicKeyB64,
            serverPublicKeys: { abc123: appr.publicKeyB64 },
            policy: { maxGrantMode: 'read+propose', execAllowed: false },
          }),
        };
      }
      return fetch(url, opts);
    };
    const daemon = createDaemon({ configDir, keyOpts: KEY_OPTS, fetchImpl, watch: false });
    await daemon.heartbeat();
    const { loadDevice } = await import('../lib/config.mjs');
    const device = loadDevice(configDir);
    assert.equal(device.approvalPublicKeyB64, appr.publicKeyB64);
    assert.equal(device.serverPublicKeys.abc123, appr.publicKeyB64);
    assert.equal(device.policy.execAllowed, false);
    daemon.stop();
  } finally { await mock.close(); }
});
