// End-to-end: pair -> grant -> poll file_read -> propose -> approve write
// via the real CLI -> exec approved via CLI -> receipts verify throughout.
// Mock server implements the pinned protocol; approvals only ever happen
// through `bin/concord-local.mjs approvals approve`, as on a real machine.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { pairDevice } from '../lib/client.mjs';
import { createDaemon } from '../lib/daemon.mjs';
import { addGrant } from '../lib/grants.mjs';
import { verifyReceipt } from '../lib/receipts.mjs';
import { KEY_OPTS, makeWorkspace, startMockServer, tempDir, waitFor } from './helpers.mjs';

const BIN = fileURLToPath(new URL('../bin/concord-local.mjs', import.meta.url));

function cli(configDir, ...argv) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [BIN, '--config-dir', configDir, '--json', ...argv],
      { env: { ...process.env, CONCORD_LOCAL_KEY_STORAGE: 'file' } },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`cli ${argv.join(' ')} failed: ${stderr || stdout}`));
        else resolve(stdout ? JSON.parse(stdout) : null);
      });
  });
}

/** Poll the CLI approval list and approve whatever appears. */
async function approveViaCli(configDir) {
  const pending = await waitFor(async () => {
    const list = await cli(configDir, 'approvals', 'list');
    return list[0] ?? null;
  });
  const decided = await cli(configDir, 'approvals', 'approve', pending.id);
  assert.equal(decided.status, 'approved');
  assert.equal(decided.decidedBy, 'local-cli');
  return pending;
}

test('e2e: pair -> grant -> read -> propose -> CLI-approved write -> CLI-approved exec -> receipts', async () => {
  const mock = await startMockServer();
  const configDir = tempDir();
  const ws = makeWorkspace({
    'notes.txt': 'draft one\n',
    'check.mjs': 'console.log("check ok");\n',
  });
  try {
    // pair (key generated on device, raw pubkey claimed)
    const device = await pairDevice({ configDir, server: mock.url, code: '424242', deviceName: 'E2E Mac', keyOpts: KEY_OPTS });
    assert.equal(device.deviceId, 'dev_test_1');

    // grant via CLI, read+write + exec
    const grant = await cli(configDir, 'grant', 'add', ws, '--name', 'e2e', '--mode', 'read+write', '--exec');
    assert.equal(grant.mode, 'read+write');
    assert.equal(grant.exec, true);
    const status = await cli(configDir, 'status');
    assert.equal(status.paired, true);
    assert.equal(status.grants.length, 1);
    assert.ok(!JSON.stringify(status).includes('tok_test_secret'), 'status never prints the token');

    const daemon = createDaemon({ configDir, keyOpts: KEY_OPTS, pollWaitMs: 10, watch: false, approvalTimeoutMs: 15_000 });
    await daemon.heartbeat();
    assert.deepEqual(mock.state.heartbeats[0].grants, [{
      id: grant.id, name: 'e2e', mode: 'read+write', exec: true,
      strictHardlink: false, sandbox: 'auto',
    }]);

    // 1. file_read via poll
    mock.queueCall({ id: 'c1', tool: 'file_read', input: { op: 'read', path: 'notes.txt', workspaceId: grant.id } });
    let polled = await daemon.pollOnce();
    assert.equal(polled.result.content, 'draft one\n');

    // 2. propose: diff only, disk untouched, no approval needed
    mock.queueCall({ id: 'c2', tool: 'file_write', input: { op: 'propose', path: 'notes.txt', content: 'draft two\n', workspaceId: grant.id } });
    polled = await daemon.pollOnce();
    assert.equal(polled.result.ok, true);
    assert.match(polled.result.diff, /-draft one/);
    assert.match(polled.result.diff, /\+draft two/);
    assert.equal(fs.readFileSync(path.join(ws, 'notes.txt'), 'utf8'), 'draft one\n');

    // 3. write: server even claims approval — still waits for local CLI
    mock.queueCall({
      id: 'c3', tool: 'file_write',
      input: { op: 'write', path: 'notes.txt', content: 'draft two\n', workspaceId: grant.id, approval: true, approvedBy: 'server' },
      context: { cockpitApproved: true },
    });
    const writePoll = daemon.pollOnce();
    const writeApproval = await approveViaCli(configDir);
    assert.equal(writeApproval.kind, 'file_write');
    assert.match(writeApproval.detail.diff, /\+draft two/);
    polled = await writePoll;
    assert.equal(polled.result.ok, true);
    assert.ok(polled.result.snapshotId);
    assert.equal(fs.readFileSync(path.join(ws, 'notes.txt'), 'utf8'), 'draft two\n');

    // 4. exec: allowlisted node script, CLI approval
    mock.queueCall({ id: 'c4', tool: 'code_execute', input: { command: ['node', 'check.mjs'], workspaceId: grant.id } });
    const execPoll = daemon.pollOnce();
    const execApproval = await approveViaCli(configDir);
    assert.equal(execApproval.kind, 'code_execute');
    assert.deepEqual(execApproval.detail.command, ['node', 'check.mjs']);
    polled = await execPoll;
    assert.equal(polled.result.ok, true);
    assert.match(polled.result.stdout, /check ok/);

    // every result posted with a receipt that verifies against the paired key
    assert.equal(mock.state.results.length, 4);
    for (const { callId, result } of mock.state.results) {
      assert.deepEqual(verifyReceipt(result.receipt, mock.state.device.publicKeyB64), { valid: true }, callId);
      assert.equal(result.receipt.callId, callId);
      assert.ok(!JSON.stringify(result.receipt).includes('draft'), 'no content in receipts');
    }

    // pause via CLI blocks execution; resume restores
    await cli(configDir, 'pause');
    mock.queueCall({ id: 'c5', tool: 'file_read', input: { op: 'read', path: 'notes.txt' } });
    polled = await daemon.pollOnce();
    assert.equal(polled.paused, true);
    await cli(configDir, 'resume');
    polled = await daemon.pollOnce();
    assert.equal(polled.result.content, 'draft two\n');

    daemon.stop();
  } finally {
    await mock.close();
  }
});

test('cli run --once: heartbeat + one poll against mock server', async () => {
  const mock = await startMockServer();
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'via cli\n' });
  try {
    await pairDevice({ configDir, server: mock.url, code: '424242', keyOpts: KEY_OPTS });
    addGrant(configDir, { path: ws });
    mock.queueCall({ id: 'c_once', tool: 'file_read', input: { op: 'read', path: 'a.txt' } });
    const out = await cli(configDir, 'run', '--once');
    assert.equal(out.heartbeat.ok, true);
    assert.equal(out.poll.callId, 'c_once');
    assert.equal(mock.state.results[0].result.content, 'via cli\n');
    assert.equal(verifyReceipt(mock.state.results[0].result.receipt, mock.state.device.publicKeyB64).valid, true);
  } finally { await mock.close(); }
});

test('cli: grant list/remove, approvals empty, help-shaped errors', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({});
  const grant = addGrant(configDir, { path: ws });
  const list = await cli(configDir, 'grant', 'list');
  assert.equal(list.length, 1);
  assert.deepEqual(await cli(configDir, 'approvals', 'list'), []);
  await cli(configDir, 'grant', 'remove', grant.id);
  assert.deepEqual(await cli(configDir, 'grant', 'list'), []);
  await assert.rejects(cli(configDir, 'grant', 'remove', 'nope'), /no grant/);
});
