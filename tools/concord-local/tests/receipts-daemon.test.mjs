import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { claimApproval, createApproval, decideApproval } from '../lib/approvals.mjs';
import { pairDevice } from '../lib/client.mjs';
import { isPaused, setPaused } from '../lib/config.mjs';
import { createDaemon } from '../lib/daemon.mjs';
import { addGrant } from '../lib/grants.mjs';
import { getDeviceToken } from '../lib/keys.mjs';
import { createReceipt, verifyReceipt } from '../lib/receipts.mjs';
import { ensureDeviceKey } from '../lib/keys.mjs';
import { KEY_OPTS, makeWorkspace, startMockServer, tempDir, waitFor } from './helpers.mjs';

test('receipt: signed, verifies, tamper fails, no file content', () => {
  const configDir = tempDir();
  const key = ensureDeviceKey(configDir, KEY_OPTS);
  const receipt = createReceipt({
    deviceId: 'dev_1', callId: 'call_1', tool: 'file_write',
    input: { op: 'write', path: 'a.txt', content: 'TOP SECRET CONTENT', approval: true },
    workspaceId: 'ws_1',
    result: { ok: true, beforeHash: 'a'.repeat(64), afterHash: 'b'.repeat(64), snapshotId: 'snap_1' },
    signer: key.sign, publicKeyB64: key.publicKeyB64,
  });
  assert.equal(receipt.receiptSchema, 'concord-local-tier2-receipt/1');
  assert.equal(receipt.signature.canon, 'sorted-json-v1');
  assert.ok(!JSON.stringify(receipt).includes('TOP SECRET CONTENT'));
  assert.deepEqual(verifyReceipt(receipt, key.publicKeyB64), { valid: true });

  const tampered = { ...receipt, afterHash: 'c'.repeat(64) };
  assert.equal(verifyReceipt(tampered).valid, false);
  const tamperedOutcome = { ...receipt, outcome: { ok: false, errorCode: 'x' } };
  assert.equal(verifyReceipt(tamperedOutcome).valid, false);
  const otherKey = ensureDeviceKey(tempDir(), KEY_OPTS);
  assert.equal(verifyReceipt(receipt, otherKey.publicKeyB64).reason, 'key_mismatch');
});

test('approval records: args-bound, single-use, expiring', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({});
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  const rec = createApproval(configDir, {
    kind: 'file_write', grant, summary: 'Write a.txt',
    args: { op: 'write', path: 'a.txt', afterHash: 'x' }, timeoutMs: 60_000,
  });
  decideApproval(configDir, rec.id, 'approved');
  assert.throws(() => decideApproval(configDir, rec.id, 'approved'), /already approved/);
  claimApproval(configDir, rec.id);
  assert.throws(() => claimApproval(configDir, rec.id), /already used/);

  const short = createApproval(configDir, {
    kind: 'code_execute', grant, summary: 'Run node', args: { command: ['node'] }, timeoutMs: 1,
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.throws(() => decideApproval(configDir, short.id, 'approved'), /expired/);
});

test('pairing claim vs mock server; bad code refused', async () => {
  const mock = await startMockServer();
  try {
    const configDir = tempDir();
    await assert.rejects(
      pairDevice({ configDir, server: mock.url, code: '000000', keyOpts: KEY_OPTS }),
      /bad_code/,
    );
    const device = await pairDevice({ configDir, server: mock.url, code: '424242', deviceName: 'Test Mac', keyOpts: KEY_OPTS });
    assert.equal(device.deviceId, 'dev_test_1');
    assert.equal(device.userId, 'user_1');
    assert.equal(mock.state.device.deviceName, 'Test Mac');
    assert.equal(Buffer.from(mock.state.device.publicKeyB64, 'base64').length, 32, 'raw 32-byte pubkey sent');
    assert.equal(getDeviceToken(configDir, KEY_OPTS), 'tok_test_secret');
  } finally { await mock.close(); }
});

async function pairedDaemon() {
  const mock = await startMockServer();
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'hello daemon\n' });
  await pairDevice({ configDir, server: mock.url, code: '424242', keyOpts: KEY_OPTS });
  const grant = addGrant(configDir, { path: ws, mode: 'read+propose' });
  const daemon = createDaemon({ configDir, keyOpts: KEY_OPTS, pollWaitMs: 10, watch: false });
  return { mock, configDir, ws, grant, daemon };
}

test('daemon: heartbeat shape, poll file_read, signed receipt posted', async () => {
  const { mock, grant, daemon } = await pairedDaemon();
  try {
    const hb = await daemon.heartbeat();
    assert.equal(hb.ok, true);
    const beat = mock.state.heartbeats[0];
    // strictHardlink/sandbox ride the heartbeat so the server/UI can
    // label them; still no local paths.
    assert.deepEqual(beat.grants, [{
      id: grant.id, name: grant.name, mode: 'read+propose', exec: false,
      strictHardlink: false, sandbox: 'auto',
    }]);
    assert.equal(beat.paused, false);
    assert.equal(beat.version, '0.2.0');
    assert.deepEqual(beat.watchEvents, []);
    assert.ok(!JSON.stringify(beat).includes(grant.root), 'no local paths in heartbeat');

    mock.queueCall({ id: 'call_1', tool: 'file_read', input: { op: 'read', path: 'a.txt' } });
    const polled = await daemon.pollOnce();
    assert.equal(polled.result.ok, true);
    assert.equal(polled.result.content, 'hello daemon\n');
    assert.equal(mock.state.results.length, 1);
    assert.equal(mock.state.results[0].callId, 'call_1');
    const receipt = mock.state.results[0].result.receipt;
    assert.deepEqual(verifyReceipt(receipt, mock.state.device.publicKeyB64), { valid: true });
    assert.ok(!JSON.stringify(receipt).includes('hello daemon'), 'receipt carries no content');

    const empty = await daemon.pollOnce();
    assert.equal(empty.call, null);
  } finally { daemon.stop(); await mock.close(); }
});

test('daemon: pause blocks poll/execution offline; resume restores', async () => {
  const { mock, configDir, daemon } = await pairedDaemon();
  try {
    mock.queueCall({ id: 'call_p', tool: 'file_read', input: { op: 'read', path: 'a.txt' } });
    setPaused(configDir, true);
    assert.equal(isPaused(configDir), true);
    const hb = await daemon.heartbeat();
    assert.equal(hb.paused, true, 'heartbeat reports paused');
    const polled = await daemon.pollOnce();
    assert.equal(polled.paused, true);
    assert.equal(mock.state.polls.length, 0, 'no poll while paused');
    assert.equal(mock.state.results.length, 0);
    setPaused(configDir, false);
    const resumed = await daemon.pollOnce();
    assert.equal(resumed.result.ok, true);
  } finally { daemon.stop(); await mock.close(); }
});

test('daemon: revoke (401) stops and wipes token', async () => {
  const { mock, configDir, daemon } = await pairedDaemon();
  try {
    assert.equal(getDeviceToken(configDir, KEY_OPTS), 'tok_test_secret');
    mock.state.revoked = true;
    const polled = await daemon.pollOnce();
    assert.equal(polled.revoked, true);
    assert.equal(daemon.revoked, true);
    assert.equal(getDeviceToken(configDir, KEY_OPTS), null, 'token wiped');
    const again = await daemon.pollOnce();
    assert.equal(again.revoked, true, 'stays stopped');
  } finally { daemon.stop(); await mock.close(); }
});

test('daemon: expired call refused with receipt, never executed', async () => {
  const { mock, daemon } = await pairedDaemon();
  try {
    mock.queueCall({
      id: 'call_old', tool: 'file_read', input: { op: 'read', path: 'a.txt' },
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    const polled = await daemon.pollOnce();
    assert.equal(polled.result.ok, false);
    assert.equal(polled.result.errorCode, 'call_expired');
    assert.equal(verifyReceipt(polled.result.receipt).valid, true);
  } finally { daemon.stop(); await mock.close(); }
});

test('daemon start loop: heartbeats, executes queued call, stops cleanly', async () => {
  const { mock, configDir, daemon } = await pairedDaemon();
  try {
    const loop = createDaemon({ configDir, keyOpts: KEY_OPTS, pollWaitMs: 10, watch: false, heartbeatIntervalMs: 100 });
    mock.queueCall({ id: 'call_loop', tool: 'file_read', input: { op: 'read', path: 'a.txt' } });
    const running = loop.start();
    await waitFor(() => mock.state.results.length === 1);
    assert.equal(mock.state.results[0].result.content, 'hello daemon\n');
    assert.ok(mock.state.heartbeats.length >= 1);
    loop.stop();
    const outcome = await running;
    assert.equal(outcome.revoked, false);
  } finally { daemon.stop(); await mock.close(); }
});

test('watch: file change surfaces as watchEvents in heartbeat', async () => {
  const mock = await startMockServer();
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'one\n', '.env': 'secret\n' });
  await pairDevice({ configDir, server: mock.url, code: '424242', keyOpts: KEY_OPTS });
  addGrant(configDir, { path: ws });
  const daemon = createDaemon({ configDir, keyOpts: KEY_OPTS, pollWaitMs: 10, watch: true });
  try {
    await daemon.heartbeat(); // arms watchers
    await new Promise((r) => setTimeout(r, 200));
    fs.writeFileSync(path.join(ws, 'a.txt'), 'two\n');
    fs.writeFileSync(path.join(ws, '.env'), 'rotated\n');
    const events = await waitFor(async () => {
      await daemon.heartbeat();
      const all = mock.state.heartbeats.flatMap((h) => h.watchEvents ?? []);
      return all.some((e) => e.path === 'a.txt') ? all : null;
    }, { timeoutMs: 8000 });
    assert.ok(events.every((e) => e.path !== '.env'), 'never-listed changes never reported');
    assert.ok(events.every((e) => !('content' in e)), 'no content in watch events');
  } finally { daemon.stop(); await mock.close(); }
});
