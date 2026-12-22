// Residuals hardening pins: hardlink-through-grant, exec sandboxing
// shape, local.challenge root spot-check. Real hardlinks in temp dirs;
// sandbox detection via fake lookup, plus real prlimit when present.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decideApproval, listApprovals } from '../lib/approvals.mjs';
import { pairDevice } from '../lib/client.mjs';
import { createDaemon } from '../lib/daemon.mjs';
import { addGrant, heartbeatGrant, listGrants, publicGrant } from '../lib/grants.mjs';
import { ensureDeviceKey } from '../lib/keys.mjs';
import { sha256Hex, verifyReceipt } from '../lib/receipts.mjs';
import { lookupOnPath, planSandbox, preflightSandbox, sandboxExecProfile } from '../lib/sandbox.mjs';
import { executeTool } from '../lib/tools.mjs';
import { KEY_OPTS, makeWorkspace, startMockServer, tempDir, waitFor } from './helpers.mjs';

async function withApproval(configDir, promise, decision = 'approved') {
  const pending = await waitFor(() => listApprovals(configDir, { status: 'pending' })[0]);
  decideApproval(configDir, pending.id, decision);
  return { result: await promise, approval: pending };
}

/** Workspace with a hardlink aliasing a file OUTSIDE the grant. */
function hardlinkedWorkspace() {
  const outside = tempDir('concord-local-outside-');
  const secretPath = path.join(outside, 'outside.txt');
  fs.writeFileSync(secretPath, 'outside content needle\n');
  const ws = makeWorkspace({ 'plain.txt': 'plain needle\n' });
  fs.linkSync(secretPath, path.join(ws, 'alias.txt'));
  assert.equal(fs.statSync(path.join(ws, 'alias.txt')).nlink, 2, 'fixture is a real hardlink');
  return { ws, secretPath };
}

test('hardlink: read/list/search allowed but flagged with warning', async () => {
  const configDir = tempDir();
  const { ws } = hardlinkedWorkspace();
  const grant = addGrant(configDir, { path: ws, mode: 'read+propose' });

  const read = await executeTool({
    configDir, grants: [grant], tool: 'file_read', input: { op: 'read', path: 'alias.txt' },
  });
  assert.equal(read.result.ok, true);
  assert.equal(read.result.hardlink, true);
  assert.equal(read.result.nlink, 2);
  assert.match(read.result.warnings[0], /alias a file outside/);

  const plain = await executeTool({
    configDir, grants: [grant], tool: 'file_read', input: { op: 'read', path: 'plain.txt' },
  });
  assert.equal(plain.result.hardlink, false);
  assert.equal(plain.result.warnings, undefined);

  const list = await executeTool({
    configDir, grants: [grant], tool: 'file_read', input: { op: 'list', path: '.' },
  });
  const alias = list.result.entries.find((e) => e.name === 'alias.txt');
  assert.equal(alias.hardlink, true);
  assert.equal(alias.nlink, 2);
  assert.match(list.result.warnings[0], /1 hardlinked file/);

  const search = await executeTool({
    configDir, grants: [grant], tool: 'file_read', input: { op: 'search', query: 'needle' },
  });
  const hit = search.result.matches.find((m) => m.path === 'alias.txt');
  assert.equal(hit.hardlink, true);
  assert.equal(hit.nlink, 2);
  assert.match(search.result.warnings[0], /hardlinked file\(s\) scanned/);
});

test('hardlink: strictHardlink refuses read, targeted search, propose; walk skips', async () => {
  const configDir = tempDir();
  const { ws } = hardlinkedWorkspace();
  const grant = addGrant(configDir, { path: ws, mode: 'read+write', strictHardlink: true });
  assert.equal(grant.strictHardlink, true);
  assert.equal(publicGrant(grant).strictHardlink, true);

  const read = await executeTool({
    configDir, grants: [grant], tool: 'file_read', input: { op: 'read', path: 'alias.txt' },
  });
  assert.equal(read.result.ok, false);
  assert.equal(read.result.errorCode, 'hardlink_refused');
  assert.ok(!JSON.stringify(read.result).includes('outside content'), 'no content leaked');

  const targeted = await executeTool({
    configDir, grants: [grant], tool: 'file_read',
    input: { op: 'search', path: 'alias.txt', query: 'needle' },
  });
  assert.equal(targeted.result.errorCode, 'hardlink_refused');

  const walk = await executeTool({
    configDir, grants: [grant], tool: 'file_read', input: { op: 'search', query: 'needle' },
  });
  assert.equal(walk.result.ok, true);
  assert.ok(!walk.result.matches.some((m) => m.path === 'alias.txt'), 'strict walk never scans it');
  assert.match(walk.result.warnings.join(' '), /skipped \(strictHardlink\)/);

  const propose = await executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'propose', path: 'alias.txt', content: 'new\n' },
  });
  assert.equal(propose.result.errorCode, 'hardlink_refused');
  assert.equal(listApprovals(configDir, { status: 'pending' }).length, 0);
});

test('hardlink: propose flags it; write-apply needs local acknowledgement', async () => {
  const configDir = tempDir();
  const { ws, secretPath } = hardlinkedWorkspace();
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });

  const propose = await executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'propose', path: 'alias.txt', content: 'replaced\n' },
  });
  assert.equal(propose.result.ok, true);
  assert.equal(propose.result.hardlink, true);
  assert.match(propose.result.warnings[0], /explicit local approval/);

  // A phone queue must not even be consulted for a hardlinked write.
  let queueConsulted = false;
  const running = executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'write', path: 'alias.txt', content: 'replaced\n', approval: true },
    remoteApprovalQueue: async () => { queueConsulted = true; return { rejected: true }; },
  });
  const pending = await waitFor(() => listApprovals(configDir, { status: 'pending' })[0]);
  assert.equal(pending.detail.hardlink, true);
  assert.equal(pending.detail.nlink, 2);
  assert.equal(pending.detail.requiresLocalAcknowledgement, true);
  assert.match(pending.detail.warning, /alias a file outside/);
  assert.match(pending.summary, /HARDLINKED/);
  decideApproval(configDir, pending.id, 'approved');
  const { result } = await running;
  assert.equal(queueConsulted, false, 'phone queue never consulted for hardlink write');
  assert.equal(result.ok, true);
  assert.equal(result.hardlink, true);
  assert.equal(result.approvalVia, 'local-cli');
  assert.equal(fs.readFileSync(path.join(ws, 'alias.txt'), 'utf8'), 'replaced\n');
  assert.equal(fs.readFileSync(secretPath, 'utf8'), 'outside content needle\n',
    'rename replaced the inside name; outside file untouched');
  assert.equal(fs.statSync(path.join(ws, 'alias.txt')).nlink, 1, 'link broken by rename');
});

test('hardlink: rejection and link-count change during approval write nothing', async () => {
  const configDir = tempDir();
  const { ws, secretPath } = hardlinkedWorkspace();
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });

  const rejected = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'write', path: 'alias.txt', content: 'nope\n' },
  }), 'rejected');
  assert.equal(rejected.result.result.errorCode, 'approval_rejected');
  assert.equal(fs.readFileSync(secretPath, 'utf8'), 'outside content needle\n');

  // File becomes hardlinked while approval is pending: the approver
  // saw a plain file, so the write must stop even though content and
  // hash never changed.
  const running = executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: { op: 'write', path: 'plain.txt', content: 'changed\n' },
  });
  const pending = await waitFor(() => listApprovals(configDir, { status: 'pending' })[0]);
  assert.equal(pending.detail.hardlink, false);
  fs.linkSync(path.join(ws, 'plain.txt'), path.join(path.dirname(secretPath), 'plain-alias.txt'));
  decideApproval(configDir, pending.id, 'approved');
  const { result } = await running;
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'hardlink_unacknowledged');
  assert.equal(fs.readFileSync(path.join(ws, 'plain.txt'), 'utf8'), 'plain needle\n');
});

test('hardlink: global config strictHardlink tightens every grant', async () => {
  const configDir = tempDir();
  const { ws } = hardlinkedWorkspace();
  addGrant(configDir, { path: ws, mode: 'read+propose' });
  const cfgFile = path.join(configDir, 'config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  cfg.strictHardlink = true;
  fs.writeFileSync(cfgFile, JSON.stringify(cfg));
  const [grant] = listGrants(configDir);
  assert.equal(grant.strictHardlink, true);
  const read = await executeTool({
    configDir, grants: [grant], tool: 'file_read', input: { op: 'read', path: 'alias.txt' },
  });
  assert.equal(read.result.errorCode, 'hardlink_refused');
});

// --- sandbox ---------------------------------------------------------------

const fakeLookup = (present) => (name) => (present.includes(name) ? `/usr/bin/${name}` : null);

test('sandbox detection: prlimit > firejail on linux, sandbox-exec on darwin, none elsewhere', () => {
  const grant = { root: '/home/u/ws', sandbox: 'auto' };
  const cmd = ['node', 'script.mjs'];

  let plan = planSandbox({
    command: cmd, grant, timeoutMs: 30_000, platform: 'linux',
    lookup: fakeLookup(['prlimit', 'firejail']), hardLimits: {},
  });
  assert.equal(plan.sandbox.kind, 'prlimit');
  assert.equal(plan.sandbox.applied, true);
  assert.equal(plan.argv[0], '/usr/bin/prlimit');
  assert.ok(plan.argv.includes('--cpu=32'), 'cpu limit from timeout + grace');
  assert.ok(plan.argv.some((a) => a.startsWith('--as=')), 'address-space limit');
  assert.ok(plan.argv.some((a) => a.startsWith('--nproc=')), 'process limit');
  assert.ok(plan.argv.some((a) => a.startsWith('--fsize=')), 'file-size limit');
  assert.deepEqual(plan.argv.slice(plan.argv.indexOf('--') + 1), cmd, 'argv preserved, no shell');

  plan = planSandbox({
    command: cmd, grant, timeoutMs: 30_000, platform: 'linux',
    lookup: fakeLookup(['firejail']), hardLimits: {},
  });
  assert.equal(plan.sandbox.kind, 'firejail');
  assert.equal(plan.sandbox.applied, true);
  assert.ok(plan.argv.includes('--nonewprivs'));
  assert.ok(plan.argv.some((a) => a.startsWith('--rlimit-as=')));
  assert.deepEqual(plan.argv.slice(plan.argv.indexOf('--') + 1), cmd);

  plan = planSandbox({
    command: cmd, grant, timeoutMs: 30_000, platform: 'darwin',
    lookup: fakeLookup(['sandbox-exec']),
  });
  assert.equal(plan.sandbox.kind, 'sandbox-exec');
  assert.equal(plan.sandbox.applied, true);
  assert.equal(plan.sandbox.limits, null, 'no rlimit claim for sandbox-exec');
  assert.equal(plan.argv[1], '-p');
  assert.match(plan.argv[2], /deny file-read\*/);
  assert.ok(plan.argv[2].includes('/home/u/ws'), 'profile scoped to grant root');
  assert.deepEqual(plan.argv.slice(3), cmd);

  plan = planSandbox({
    command: cmd, grant, timeoutMs: 30_000, platform: 'linux', lookup: fakeLookup([]), hardLimits: {},
  });
  assert.deepEqual(plan.sandbox, { kind: 'none', applied: false, reason: 'no_sandbox_tool_available' });
  assert.deepEqual(plan.argv, cmd, 'bare argv, honestly labelled');

  plan = planSandbox({
    command: cmd, grant, timeoutMs: 30_000, platform: 'win32', lookup: fakeLookup(['prlimit']),
  });
  assert.deepEqual(plan.sandbox, { kind: 'none', applied: false, reason: 'unsupported_platform' });

  // Explicit per-workspace opt-out wins over an available wrapper.
  plan = planSandbox({
    command: cmd, grant: { ...grant, sandbox: 'off' }, timeoutMs: 30_000,
    platform: 'linux', lookup: fakeLookup(['prlimit']), hardLimits: {},
  });
  assert.deepEqual(plan.sandbox, { kind: 'none', applied: false, reason: 'workspace_opt_out' });
  assert.deepEqual(plan.argv, cmd);

  // Hard caps clamp: never ask prlimit to raise above the hard limit.
  plan = planSandbox({
    command: cmd, grant, timeoutMs: 30_000, platform: 'linux',
    lookup: fakeLookup(['prlimit']), hardLimits: { openFiles: 256, maxProcesses: 512 },
  });
  assert.ok(plan.argv.includes('--nofile=256'));
  assert.ok(plan.argv.includes('--nproc=512'));
});

test('sandbox profile escapes paths; preflight failure is detected', () => {
  const profile = sandboxExecProfile({ root: '/Users/u/my "ws"', home: '/Users/u' });
  assert.ok(profile.includes('my \\"ws\\"'), 'quotes escaped in SBPL string');

  const plan = planSandbox({
    command: ['node', 's.mjs'], grant: { root: '/ws', sandbox: 'auto' },
    timeoutMs: 1000, platform: 'linux', lookup: fakeLookup(['prlimit']), hardLimits: {},
  });
  let seenArgv = null;
  const okPre = preflightSandbox(plan, { runner: (argv) => { seenArgv = argv; return { status: 0 }; } });
  assert.equal(okPre.ok, true);
  assert.deepEqual(seenArgv.slice(seenArgv.indexOf('--') + 1), ['/bin/true'],
    'preflight swaps in true, keeps wrapper + limits');
  const badPre = preflightSandbox(plan, { runner: () => ({ status: 1 }) });
  assert.equal(badPre.ok, false);
  assert.match(badPre.reason, /prlimit preflight/);
});

test('sandbox: broken wrapper refuses exec before approval, never downgrades', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'script.mjs': 'console.log("ran");\n' });
  const grant = addGrant(configDir, { path: ws, mode: 'read+propose', exec: true });
  const { result } = await executeTool({
    configDir, grants: [grant], tool: 'code_execute',
    input: { command: ['node', 'script.mjs'] },
    sandboxPlatform: 'linux',
    sandboxLookup: fakeLookup(['prlimit']),
    sandboxPreflightRunner: () => ({ status: 1 }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'sandbox_unavailable');
  assert.match(result.message, /refusing to run unsandboxed/);
  assert.equal(listApprovals(configDir, { status: 'pending' }).length, 0,
    'refused before asking for approval');
});

test('sandbox: workspace opt-out is labelled in approval, result, and receipt shape', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'script.mjs': 'console.log("ran");\n' });
  const grant = addGrant(configDir, { path: ws, mode: 'read+propose', exec: true, sandbox: 'off' });
  assert.equal(publicGrant(grant).sandbox, 'off');
  const approved = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'code_execute',
    input: { command: ['node', 'script.mjs'] },
  }));
  assert.equal(approved.result.result.ok, true);
  assert.deepEqual(approved.result.result.sandbox,
    { kind: 'none', applied: false, reason: 'workspace_opt_out' });
  assert.deepEqual(approved.approval.detail.sandbox,
    { kind: 'none', applied: false, reason: 'workspace_opt_out' });
  assert.match(approved.approval.detail.warning, /NOT sandboxed/);
});

test('sandbox: real prlimit applies limits when present in this environment', async (t) => {
  const prlimit = lookupOnPath('prlimit', process.env.PATH ?? '');
  if (process.platform !== 'linux' || !prlimit) {
    t.skip('prlimit not present here; detection pinned by fake-lookup tests');
    return;
  }
  const configDir = tempDir();
  const ws = makeWorkspace({
    'ok.mjs': 'console.log("sandboxed ok");\n',
    'big.mjs': 'import fs from "node:fs"; fs.writeFileSync("big.bin", Buffer.alloc(5*1024*1024)); console.log("wrote big");\n',
  });
  const grant = addGrant(configDir, { path: ws, mode: 'read+propose', exec: true });

  const ok = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'code_execute', input: { command: ['node', 'ok.mjs'] },
  }));
  assert.equal(ok.result.result.ok, true, ok.result.result.stderr);
  assert.equal(ok.result.result.sandbox.kind, 'prlimit');
  assert.equal(ok.result.result.sandbox.applied, true);
  assert.ok(ok.result.result.sandbox.limits.addressSpaceBytes > 0);
  assert.equal(ok.approval.detail.sandbox.kind, 'prlimit', 'approver saw the sandbox plan');

  // Same planned argv with a 1 MiB fsize override (proving the limit
  // without writing a 256 MiB file into a temp dir): the 5 MiB write
  // must be stopped by RLIMIT_FSIZE.
  const { spawnSync } = await import('node:child_process');
  const plan = planSandbox({
    command: ['node', 'big.mjs'], grant, timeoutMs: 30_000, platform: 'linux',
    pathEnv: process.env.PATH ?? '', limits: { fileSizeBytes: 1024 * 1024 },
  });
  assert.equal(plan.sandbox.kind, 'prlimit');
  const big = spawnSync(plan.argv[0], plan.argv.slice(1), { cwd: ws, encoding: 'utf8' });
  assert.notEqual(big.status, 0, 'file-size limit stopped the write');
  assert.ok(!String(big.stdout).includes('wrote big'));
  const bigPath = path.join(ws, 'big.bin');
  assert.ok(!fs.existsSync(bigPath) || fs.statSync(bigPath).size <= 1024 * 1024);
});

// --- local.challenge ---------------------------------------------------------

test('local.challenge: signed rootHash statement, no path leak, tamper fails', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'a.txt': 'x\n' });
  const grant = addGrant(configDir, { path: ws, mode: 'read+propose' });
  const key = ensureDeviceKey(configDir, KEY_OPTS);
  const nonce = 'nonce-abc-123';
  const { result } = await executeTool({
    configDir, grants: [grant], tool: 'local.challenge',
    input: { nonce, workspaceId: grant.id },
    signer: key.sign, publicKeyB64: key.publicKeyB64, deviceId: 'dev_1', callId: 'call_9',
  });
  assert.equal(result.ok, true);
  assert.equal(result.workspaceId, grant.id);
  assert.equal(result.nonce, nonce);
  assert.equal(result.rootHash, sha256Hex(fs.realpathSync(ws)), 'sha256 of realpath');
  assert.ok(!JSON.stringify(result).includes(ws), 'root path never leaves the device');
  assert.equal(result.receipt.tool, 'local.challenge');
  assert.equal(result.receipt.rootHash, result.rootHash, 'rootHash inside signed body');
  assert.equal(result.receipt.nonce, nonce);
  assert.equal(result.receipt.workspaceId, grant.id);
  assert.deepEqual(verifyReceipt(result.receipt, key.publicKeyB64), { valid: true });
  const tampered = { ...result.receipt, rootHash: sha256Hex('/somewhere/else') };
  assert.equal(verifyReceipt(tampered, key.publicKeyB64).valid, false,
    're-pointing the statement at another root breaks the signature');

  for (const input of [
    { workspaceId: grant.id },
    { nonce: '', workspaceId: grant.id },
    { nonce: 'x'.repeat(513), workspaceId: grant.id },
    { nonce },
    { nonce, workspaceId: 'ws_nope' },
  ]) {
    const bad = await executeTool({
      configDir, grants: [grant], tool: 'local.challenge', input,
      signer: key.sign, publicKeyB64: key.publicKeyB64,
    });
    assert.equal(bad.result.ok, false, JSON.stringify(input));
    assert.ok(!JSON.stringify(bad.result).includes(ws));
  }
});

test('local.challenge via daemon poll: receipt preserved, sandbox/hardlink labels ride receipts', async () => {
  const mock = await startMockServer();
  try {
    const configDir = tempDir();
    const ws = makeWorkspace({ 'a.txt': 'hello\n' });
    await pairDevice({ configDir, server: mock.url, code: '424242', keyOpts: KEY_OPTS });
    const grant = addGrant(configDir, { path: ws, mode: 'read+propose' });
    const daemon = createDaemon({ configDir, keyOpts: KEY_OPTS, watch: false });

    mock.queueCall({
      id: 'call_challenge_1', tool: 'local.challenge',
      input: { nonce: 'srv-nonce-1', workspaceId: grant.id },
    });
    const poll = await daemon.pollOnce();
    assert.equal(poll.result.ok, true);
    assert.equal(poll.result.rootHash, sha256Hex(fs.realpathSync(ws)));
    assert.equal(poll.result.nonce, 'srv-nonce-1');
    assert.ok(!JSON.stringify(poll.result).includes(ws), 'no root path in posted result');
    assert.equal(poll.result.receipt.rootHash, poll.result.rootHash);
    assert.equal(verifyReceipt(poll.result.receipt, mock.state.device.publicKeyB64).valid, true);
    daemon.stop();
  } finally {
    await mock.close();
  }
});

test('heartbeat grant: the local path leaves the device only when policy checks workspace roots', () => {
  const configDir = tempDir();
  const { ws } = hardlinkedWorkspace();
  const grant = addGrant(configDir, { path: ws, mode: 'read' });
  assert.equal('root' in heartbeatGrant(grant), false);
  assert.equal('root' in heartbeatGrant(grant, { workspaceRoots: { mode: 'any', roots: [] } }), false);
  assert.equal(heartbeatGrant(grant, { workspaceRoots: { mode: 'allowlist', roots: [ws] } }).root, grant.root);
  assert.equal(heartbeatGrant(grant, { workspaceRoots: { mode: 'denylist', roots: ['/x'] } }).root, grant.root);
});
