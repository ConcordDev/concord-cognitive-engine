import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decideApproval, listApprovals } from '../lib/approvals.mjs';
import { addGrant } from '../lib/grants.mjs';
import { executeTool, rollbackSnapshot } from '../lib/tools.mjs';
import { makeWorkspace, tempDir, waitFor } from './helpers.mjs';

/** Run a tool call, deciding its approval locally when it appears. */
async function withApproval(configDir, promise, decision = 'approved') {
  const pending = await waitFor(() => listApprovals(configDir, { status: 'pending' })[0]);
  decideApproval(configDir, pending.id, decision);
  return { result: await promise, approval: pending };
}

test('write apply: approval required, snapshot + verify + rollback', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'before\n' });
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });

  // approval:true from the caller counts for nothing; local rejection wins
  const rejected = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'write', path: 'a.txt', content: 'after\n', approval: true, cockpitApproved: true },
  }), 'rejected');
  assert.equal(rejected.result.result.ok, false);
  assert.equal(rejected.result.result.errorCode, 'approval_rejected');
  assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'before\n');

  const approved = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'write', path: 'a.txt', content: 'after\n' },
  }));
  assert.equal(approved.result.result.ok, true);
  assert.ok(approved.result.result.snapshotId);
  assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'after\n');
  assert.equal(listApprovals(configDir, { status: 'consumed' }).length, 1, 'approval single-use consumed');

  const rolled = rollbackSnapshot(configDir, [grant], approved.result.result.snapshotId);
  assert.equal(rolled.ok, true);
  assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'before\n');
});

test('write apply: new file creation, conflict-stop on baseHash and mid-approval change', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'v1\n' });
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });

  const created = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'write', path: 'new.txt', content: 'fresh\n' },
  }));
  assert.equal(created.result.result.created, true);
  rollbackSnapshot(configDir, [grant], created.result.result.snapshotId);
  assert.ok(!fs.existsSync(path.join(ws, 'new.txt')), 'rollback deletes created file');

  const conflict = await executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'write', path: 'a.txt', content: 'v2\n', baseHash: 'deadbeef' },
  });
  assert.equal(conflict.result.errorCode, 'conflict');
  assert.equal(listApprovals(configDir, { status: 'pending' }).length, 0, 'conflict stops before approval');

  const racing = executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'write', path: 'a.txt', content: 'v2\n' },
  });
  const pending = await waitFor(() => listApprovals(configDir, { status: 'pending' })[0]);
  fs.writeFileSync(path.join(ws, 'a.txt'), 'someone else\n');
  decideApproval(configDir, pending.id, 'approved');
  const raced = await racing;
  assert.equal(raced.result.errorCode, 'conflict');
  assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'someone else\n', 'never clobbers');
});

test('approval timeout: no local decision, no write', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'before\n' });
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  const { result } = await executeTool({
    configDir, grants: [grant], tool: 'file_write', approvalTimeoutMs: 300,
    input: { op: 'write', path: 'a.txt', content: 'after\n' },
  });
  assert.equal(result.errorCode, 'approval_timeout');
  assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'before\n');
  assert.equal(listApprovals(configDir, { status: 'expired' }).length, 1);
});

test('write refusals: never-list target and traversal, indistinguishable/not applied', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ '.env': 'SECRET=1\n', 'a.txt': 'x\n' });
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  for (const [p, code] of [['.env', 'not_found'], ['new.pem', 'not_found'], ['../evil.txt', 'path_outside_workspace'], ['sub/../../evil.txt', 'path_outside_workspace']]) {
    const { result } = await executeTool({
      configDir, grants: [grant], tool: 'file_write',
      input: { op: 'write', path: p, content: 'pwned\n' },
    });
    assert.equal(result.ok, false, p);
    assert.equal(result.errorCode, code, p);
  }
  assert.equal(fs.readFileSync(path.join(ws, '.env'), 'utf8'), 'SECRET=1\n');
  assert.equal(listApprovals(configDir, { status: 'pending' }).length, 0, 'refused before approval');
});

test('approval bound to args: tampered record hash cannot approve a write', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'before\n' });
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  const running = executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'write', path: 'a.txt', content: 'after\n' },
  });
  const pending = await waitFor(() => listApprovals(configDir, { status: 'pending' })[0]);
  const file = path.join(configDir, 'approvals', `${pending.id}.json`);
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  rec.argsHash = 'f'.repeat(64);
  fs.writeFileSync(file, JSON.stringify(rec));
  decideApproval(configDir, pending.id, 'approved');
  const { result } = await running;
  assert.equal(result.errorCode, 'approval_mismatch');
  assert.equal(fs.readFileSync(path.join(ws, 'a.txt'), 'utf8'), 'before\n');
});

test('exec gate: exec flag, allowlist, no shell, approval always', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'script.mjs': 'console.log("ran", process.env.CONCORD_TEST_SECRET ?? "scrubbed");\n' });
  const noExec = addGrant(configDir, { path: ws, mode: 'read+write', exec: false });
  let r = await executeTool({ configDir, grants: [noExec], tool: 'code_execute', input: { command: ['node', 'script.mjs'] } });
  assert.equal(r.result.errorCode, 'exec_not_enabled');

  const grant = addGrant(configDir, { path: ws, mode: 'read+write', exec: true });
  for (const command of [['rm', '-rf', '.'], ['git', 'push'], ['sh', '-c', 'id'], ['node', '-e', 'process.exit(0)'], ['./node', 'script.mjs'], ['git', '-c', 'core.pager=id', 'status']]) {
    r = await executeTool({ configDir, grants: [grant], tool: 'code_execute', input: { command } });
    assert.equal(r.result.ok, false, command.join(' '));
    assert.equal(r.result.errorCode, 'exec_not_allowed', command.join(' '));
  }
  assert.equal(listApprovals(configDir, { status: 'pending' }).length, 0, 'disallowed commands never reach approval');

  // cwd escape refused before approval
  r = await executeTool({ configDir, grants: [grant], tool: 'code_execute', input: { command: ['node', 'script.mjs'], cwd: '..' } });
  assert.equal(r.result.errorCode, 'path_outside_workspace');

  process.env.CONCORD_TEST_SECRET = 'leak-me-not';
  try {
    const approved = await withApproval(configDir, executeTool({
      configDir, grants: [grant], tool: 'code_execute',
      input: { command: ['node', 'script.mjs'], approval: true },
    }));
    assert.equal(approved.result.result.ok, true);
    assert.match(approved.result.result.stdout, /ran scrubbed/, 'env scrubbed of secrets');
    assert.equal(approved.result.result.exitCode, 0);
  } finally {
    delete process.env.CONCORD_TEST_SECRET;
  }
});

test('exec: git status via exec class, timeout kills, output capped', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({
    'a.txt': 'x\n',
    'sleep.mjs': 'setTimeout(() => console.log("done"), 10000);\n',
    'loud.mjs': 'console.log("y".repeat(600000));\n',
  });
  execFileSync('git', ['init', '-q'], { cwd: ws });
  const grant = addGrant(configDir, { path: ws, mode: 'read+propose', exec: true });

  const status = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'code_execute', input: { command: ['git', 'status', '--porcelain'] },
  }));
  assert.equal(status.result.result.ok, true);
  assert.equal(status.result.result.execClass, 'git-read');
  assert.match(status.result.result.stdout, /a\.txt/);

  const timed = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'code_execute',
    input: { command: ['node', 'sleep.mjs'], timeoutMs: 300 },
  }));
  assert.equal(timed.result.result.timedOut, true);
  assert.equal(timed.result.result.errorCode, 'exec_timeout');
  assert.ok(timed.result.result.durationMs < 5000);

  const loud = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'code_execute', input: { command: ['node', 'loud.mjs'] },
  }));
  assert.equal(loud.result.result.truncated, true);
  assert.ok(loud.result.result.stdout.length <= 256 * 1024);
});
