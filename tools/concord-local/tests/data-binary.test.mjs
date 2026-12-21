import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decideApproval, listApprovals } from '../lib/approvals.mjs';
import { addGrant } from '../lib/grants.mjs';
import { executeTool, rollbackSnapshot } from '../lib/tools.mjs';
import { makeWorkspace, tempDir, waitFor } from './helpers.mjs';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Run a tool call, deciding its approval locally when it appears. */
async function withApproval(configDir, promise, decision = 'approved') {
  const pending = await waitFor(() => listApprovals(configDir, { status: 'pending' })[0]);
  decideApproval(configDir, pending.id, decision);
  return { result: await promise, approval: pending };
}

async function analyze(configDir, grant, p, extra = {}) {
  const { result } = await executeTool({
    configDir, grants: [grant], tool: 'data_analyze', input: { path: p }, ...extra,
  });
  return result;
}

function chunkInput(content, chunks, index, overrides = {}) {
  return {
    op: 'propose-binary-chunk',
    path: 'out.bin',
    transferId: 'transfer-1',
    chunkIndex: index,
    chunkCount: chunks.length,
    totalBytes: content.length,
    sha256: sha256(content),
    chunkSha256: sha256(chunks[index]),
    dataBase64: chunks[index].toString('base64'),
    ...overrides,
  };
}

async function proposeChunk(configDir, grant, input, extra = {}) {
  const { result } = await executeTool({
    configDir, grants: [grant], tool: 'file_write', input, ...extra,
  });
  return result;
}

// --- data_analyze --------------------------------------------------------------

test('data_analyze csv: aggregates only, quoted fields, PII + small-n, no raw values', async () => {
  const configDir = tempDir();
  const secret = 'SECRET-VALUE-xyzzy';
  const csv = [
    'amount,email,note,qty',
    `10,alice@example.com,"hello, world",777`,
    `20,bob@example.com,"line one\nline two",888`,
    `30,carol@example.com,${secret},999`,
    '40,dan@example.com,plain,',
    '50,erin@example.com,plain,',
    '60,frank@example.com,plain,',
  ].join('\r\n') + '\r\n';
  const ws = makeWorkspace({ 'data.csv': csv });
  // Read mode: data_analyze is read-class, no approval, no propose needed.
  const grant = addGrant(configDir, { path: ws, mode: 'read' });

  const result = await analyze(configDir, grant, 'data.csv');
  assert.equal(result.ok, true);
  assert.equal(result.op, 'analyze');
  assert.equal(result.format, 'csv');
  assert.equal(result.rowCount, 6);
  assert.equal(result.columnCount, 4);
  assert.equal(result.egress, 'aggregates-only');
  assert.equal(result.rawRowsReturned, false);
  assert.equal(result.truncated, false);
  assert.equal(listApprovals(configDir, { status: 'pending' }).length, 0, 'no approval for read-class');

  const byName = Object.fromEntries(result.columns.map((c) => [c.name, c]));
  assert.equal(byName.amount.type, 'number');
  assert.deepEqual(byName.amount.numeric, { count: 6, min: 10, max: 60, mean: 35 });
  assert.equal(byName.amount.nulls, 0);
  assert.equal(byName.amount.distinct, 6);
  assert.equal(byName.amount.distinctCapped, false);

  assert.equal(byName.email.type, 'string');
  assert.match(byName.email.piiWarning, /email/);
  assert.ok(result.warnings.some((w) => w.includes('PII-ish column "email"')));
  assert.equal(byName.note.piiWarning, undefined);

  // Small-n: 3 non-null numeric values -> stats suppressed + labelled.
  assert.equal(byName.qty.type, 'number');
  assert.equal(byName.qty.nulls, 3);
  assert.equal(byName.qty.numeric, undefined);
  assert.match(byName.qty.numericSuppressed, /small-n/);

  const serialized = JSON.stringify(result);
  for (const raw of [secret, 'alice@example.com', 'hello, world', 'line one', '777', '888', '999']) {
    assert.ok(!serialized.includes(raw), `raw value leaked: ${raw}`);
  }
});

test('data_analyze json: array of objects and {rows}, types/nulls, no raw values', async () => {
  const configDir = tempDir();
  const secret = 'JSON-SECRET-4242';
  const records = Array.from({ length: 5 }, (_, i) => ({
    score: (i + 1) * 2,
    active: i % 2 === 0,
    label: i === 0 ? secret : `label-${i}`,
    ...(i === 4 ? {} : { group: 'g1' }),
  }));
  const ws = makeWorkspace({
    'rows.json': JSON.stringify(records),
    'wrapped.json': JSON.stringify({ rows: records }),
    'bad.json': JSON.stringify({ nope: [] }),
    'scalars.json': JSON.stringify([1, 2, 3]),
  });
  const grant = addGrant(configDir, { path: ws, mode: 'read' });

  for (const file of ['rows.json', 'wrapped.json']) {
    const result = await analyze(configDir, grant, file);
    assert.equal(result.ok, true, file);
    assert.equal(result.format, 'json');
    assert.equal(result.rowCount, 5);
    const byName = Object.fromEntries(result.columns.map((c) => [c.name, c]));
    assert.deepEqual(byName.score.numeric, { count: 5, min: 2, max: 10, mean: 6 });
    assert.equal(byName.active.type, 'boolean');
    assert.equal(byName.group.nulls, 1, 'missing key counts as null');
    assert.ok(!JSON.stringify(result).includes(secret), 'raw JSON value leaked');
    assert.ok(!JSON.stringify(result).includes('label-1'), 'raw JSON value leaked');
  }

  for (const file of ['bad.json', 'scalars.json']) {
    const result = await analyze(configDir, grant, file);
    assert.equal(result.ok, false, file);
    assert.equal(result.errorCode, 'bad_input', file);
  }
});

test('data_analyze caps: file size refused, rows/cols truncated, distinct capped', async () => {
  const configDir = tempDir();
  const manyRows = `n\n${Array.from({ length: 100_001 }, (_, i) => i).join('\n')}\n`;
  const manyCols = `${Array.from({ length: 101 }, (_, i) => `c${i}`).join(',')}\n${Array.from({ length: 101 }, () => '1').join(',')}\n`;
  const manyDistinct = `v\n${Array.from({ length: 1001 }, (_, i) => `value-${i}`).join('\n')}\n`;
  const ws = makeWorkspace({
    'rows.csv': manyRows,
    'cols.csv': manyCols,
    'distinct.csv': manyDistinct,
    'big.csv': `a\n${'x'.repeat(8 * 1024 * 1024)}\n`,
  });
  const grant = addGrant(configDir, { path: ws, mode: 'read' });

  const rows = await analyze(configDir, grant, 'rows.csv');
  assert.equal(rows.ok, true);
  assert.equal(rows.rowCount, 100_000);
  assert.equal(rows.truncated, true);
  assert.ok(rows.warnings.some((w) => w.includes('row cap')));

  const cols = await analyze(configDir, grant, 'cols.csv');
  assert.equal(cols.columnCount, 100);
  assert.equal(cols.truncated, true);
  assert.ok(cols.warnings.some((w) => w.includes('column cap')));

  const distinct = await analyze(configDir, grant, 'distinct.csv');
  assert.equal(distinct.columns[0].distinct, 1000);
  assert.equal(distinct.columns[0].distinctCapped, true);

  const big = await analyze(configDir, grant, 'big.csv');
  assert.equal(big.ok, false);
  assert.equal(big.errorCode, 'too_large');
});

test('data_analyze refusals: never-list indistinguishable, traversal, strict hardlink', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({
    'data.csv': 'a\n1\n',
    'credentials.json': '[{"a":1}]',
    'secrets/data.csv': 'a\n1\n',
  });
  const grant = addGrant(configDir, { path: ws, mode: 'read' });
  for (const [p, code] of [
    ['credentials.json', 'not_found'],
    ['secrets/data.csv', 'not_found'],
    ['missing.csv', 'not_found'],
    ['../outside.csv', 'path_outside_workspace'],
  ]) {
    const result = await analyze(configDir, grant, p);
    assert.equal(result.ok, false, p);
    assert.equal(result.errorCode, code, p);
  }

  // Hardlinked data file: flagged in a normal grant, refused when strict.
  const outside = tempDir('concord-local-outside-');
  const outsideFile = path.join(outside, 'linked.csv');
  fs.writeFileSync(outsideFile, 'a\n1\n2\n3\n4\n5\n');
  fs.linkSync(outsideFile, path.join(ws, 'linked.csv'));
  const flagged = await analyze(configDir, grant, 'linked.csv');
  assert.equal(flagged.ok, true);
  assert.equal(flagged.hardlink, true);
  assert.ok(flagged.warnings.some((w) => w.includes('hardlinked')));

  const strict = addGrant(configDir, { path: ws, mode: 'read', strictHardlink: true });
  const refused = await analyze(configDir, strict, 'linked.csv');
  assert.equal(refused.ok, false);
  assert.equal(refused.errorCode, 'hardlink_refused');
});

// --- binary writes ---------------------------------------------------------------

test('binary: out-of-order chunks, duplicate same ok, approved write assembles exact bytes', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'keep.txt': 'x\n' });
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  const content = Buffer.from(Array.from({ length: 1500 }, (_, i) => i % 256));
  const chunks = [content.subarray(0, 600), content.subarray(600, 1100), content.subarray(1100)];

  let r = await proposeChunk(configDir, grant, chunkInput(content, chunks, 2));
  assert.equal(r.ok, true);
  assert.equal(r.complete, false);
  assert.equal(r.applied, false);
  assert.equal(r.receivedChunks, 1);
  r = await proposeChunk(configDir, grant, chunkInput(content, chunks, 0));
  assert.equal(r.receivedChunks, 2);
  // Duplicate chunk with the same hash is a no-op success.
  r = await proposeChunk(configDir, grant, chunkInput(content, chunks, 0));
  assert.equal(r.ok, true);
  assert.equal(r.receivedChunks, 2);
  r = await proposeChunk(configDir, grant, chunkInput(content, chunks, 1));
  assert.equal(r.complete, true);
  assert.equal(r.applied, false);
  assert.equal(r.path, 'out.bin');
  assert.equal(r.totalBytes, content.length);
  assert.equal(r.sha256, sha256(content));
  assert.ok(!fs.existsSync(path.join(ws, 'out.bin')), 'propose never applies');
  assert.ok(fs.existsSync(path.join(configDir, 'transfers', 'transfer-1', 'manifest.json')),
    'staged under configDir, not the workspace');

  const { result, approval } = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: {
      op: 'write-binary', path: 'out.bin', transferId: 'transfer-1',
      sha256: sha256(content), totalBytes: content.length,
    },
  }));
  assert.equal(result.result.ok, true);
  assert.equal(result.result.applied, true);
  assert.equal(result.result.afterHash, sha256(content));
  assert.ok(result.result.snapshotId);
  assert.ok(fs.readFileSync(path.join(ws, 'out.bin')).equals(content), 'exact bytes assembled');
  // Approval manifest: name/size/hash, no fabricated diff.
  assert.equal(approval.detail.name, 'out.bin');
  assert.equal(approval.detail.totalBytes, content.length);
  assert.equal(approval.detail.sha256, sha256(content));
  assert.equal(approval.detail.diff, undefined);
  assert.ok(!fs.existsSync(path.join(configDir, 'transfers', 'transfer-1')), 'staging cleaned up');
});

test('binary: overwrite snapshots prior bytes; rollback restores them exactly', async () => {
  const configDir = tempDir();
  const before = Buffer.from([0, 1, 2, 250, 251, 0, 9]);
  const ws = makeWorkspace({});
  fs.writeFileSync(path.join(ws, 'out.bin'), before);
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  const content = Buffer.from([9, 8, 7, 0, 0, 255]);
  const chunks = [content];
  await proposeChunk(configDir, grant, chunkInput(content, chunks, 0));

  const { result } = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: {
      op: 'write-binary', path: 'out.bin', transferId: 'transfer-1',
      sha256: sha256(content), totalBytes: content.length,
    },
  }));
  assert.equal(result.result.ok, true);
  assert.equal(result.result.created, false);
  assert.equal(result.result.beforeHash, sha256(before));
  assert.ok(fs.readFileSync(path.join(ws, 'out.bin')).equals(content));

  rollbackSnapshot(configDir, [grant], result.result.snapshotId);
  assert.ok(fs.readFileSync(path.join(ws, 'out.bin')).equals(before), 'rollback exact bytes');
});

test('binary refusals: bad chunk hash, strict base64, transfer mismatch, duplicate conflict, caps', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({});
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  const content = Buffer.from('hello binary world');
  const chunks = [content.subarray(0, 9), content.subarray(9)];

  let r = await proposeChunk(configDir, grant,
    chunkInput(content, chunks, 0, { chunkSha256: 'f'.repeat(64) }));
  assert.equal(r.ok, false);
  assert.equal(r.errorCode, 'chunk_hash_mismatch');

  r = await proposeChunk(configDir, grant,
    chunkInput(content, chunks, 0, { dataBase64: 'not!!base64' }));
  assert.equal(r.errorCode, 'bad_input');

  r = await proposeChunk(configDir, grant, chunkInput(content, chunks, 0));
  assert.equal(r.ok, true);

  // Same transferId, different binding (path / sha256) is refused.
  r = await proposeChunk(configDir, grant, chunkInput(content, chunks, 1, { path: 'other.bin' }));
  assert.equal(r.errorCode, 'transfer_mismatch');
  r = await proposeChunk(configDir, grant, chunkInput(content, chunks, 1, { sha256: 'a'.repeat(64) }));
  assert.equal(r.errorCode, 'transfer_mismatch');

  // Duplicate chunk index with different bytes is refused.
  const other = Buffer.from('HELLO BIN');
  r = await proposeChunk(configDir, grant, chunkInput(content, [other, chunks[1]], 0));
  assert.equal(r.errorCode, 'chunk_conflict');

  // Caps.
  r = await proposeChunk(configDir, grant, chunkInput(content, chunks, 1, {
    transferId: 'transfer-caps', totalBytes: 32 * 1024 * 1024 + 1,
  }));
  assert.equal(r.errorCode, 'too_large');
  r = await proposeChunk(configDir, grant, chunkInput(content, chunks, 1, {
    transferId: 'transfer-caps', chunkCount: 129,
  }));
  assert.equal(r.errorCode, 'bad_input');
  const bigChunk = Buffer.alloc(512 * 1024 + 1, 7);
  r = await proposeChunk(configDir, grant, {
    op: 'propose-binary-chunk', path: 'out.bin', transferId: 'transfer-caps',
    chunkIndex: 0, chunkCount: 2, totalBytes: bigChunk.length,
    sha256: sha256(bigChunk), chunkSha256: sha256(bigChunk),
    dataBase64: bigChunk.toString('base64'),
  });
  assert.equal(r.errorCode, 'too_large');
  assert.ok(!fs.existsSync(path.join(ws, 'out.bin')), 'nothing applied');
});

test('binary: incomplete and whole-hash-mismatch writes refused before approval, nothing written', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({});
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  const content = Buffer.from('0123456789abcdef');
  const chunks = [content.subarray(0, 8), content.subarray(8)];

  await proposeChunk(configDir, grant, chunkInput(content, chunks, 0));
  let { result } = await executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: {
      op: 'write-binary', path: 'out.bin', transferId: 'transfer-1',
      sha256: sha256(content), totalBytes: content.length,
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, 'transfer_incomplete');
  assert.equal(listApprovals(configDir, { status: 'pending' }).length, 0, 'no approval for incomplete');
  assert.ok(!fs.existsSync(path.join(ws, 'out.bin')));

  // Chunks individually valid but the declared whole hash is wrong:
  // completing the transfer and applying it both refuse.
  const wrongWhole = 'b'.repeat(64);
  const completing = await proposeChunk(configDir, grant,
    chunkInput(content, chunks, 1, { transferId: 'transfer-2', sha256: wrongWhole }));
  // transfer-2 has only chunk 1 so far; add chunk 0 to complete it.
  assert.equal(completing.ok, true);
  const completed = await proposeChunk(configDir, grant,
    chunkInput(content, chunks, 0, { transferId: 'transfer-2', sha256: wrongWhole }));
  assert.equal(completed.ok, false);
  assert.equal(completed.errorCode, 'hash_mismatch');

  ({ result } = await executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: {
      op: 'write-binary', path: 'out.bin', transferId: 'transfer-2',
      sha256: wrongWhole, totalBytes: content.length,
    },
  }));
  assert.equal(result.errorCode, 'hash_mismatch');
  assert.equal(listApprovals(configDir, { status: 'pending' }).length, 0);
  assert.ok(!fs.existsSync(path.join(ws, 'out.bin')), 'hash mismatch writes nothing');
});

test('binary: executable extensions and never-list refused; mode + policy classes', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({ 'data.csv': 'a\n1\n2\n3\n4\n5\n' });
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  const content = Buffer.from('MZ fake');
  const chunks = [content];

  for (const p of ['evil.exe', 'evil.EXE', 'run.sh', 'lib.dll', 'setup.msi', 'x.ps1']) {
    const r = await proposeChunk(configDir, grant, chunkInput(content, chunks, 0, { path: p }));
    assert.equal(r.ok, false, p);
    assert.equal(r.errorCode, 'executable_refused', p);
  }
  const { result: writeExe } = await executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: {
      op: 'write-binary', path: 'evil.exe', transferId: 'transfer-1',
      sha256: sha256(content), totalBytes: content.length,
    },
  });
  assert.equal(writeExe.errorCode, 'executable_refused');

  const never = await proposeChunk(configDir, grant,
    chunkInput(content, chunks, 0, { path: 'secrets/out.bin' }));
  assert.equal(never.errorCode, 'not_found');

  // Mode classes: propose needs read+propose, write-binary read+write.
  const readGrant = addGrant(configDir, { path: ws, mode: 'read' });
  const proposeRead = await proposeChunk(configDir, readGrant, chunkInput(content, chunks, 0));
  assert.equal(proposeRead.errorCode, 'mode_read_only');
  const proposeGrant = addGrant(configDir, { path: ws, mode: 'read+propose' });
  const { result: writePropose } = await executeTool({
    configDir, grants: [proposeGrant], tool: 'file_write',
    input: {
      op: 'write-binary', path: 'out.bin', transferId: 'transfer-1',
      sha256: sha256(content), totalBytes: content.length,
    },
  });
  assert.equal(writePropose.errorCode, 'mode_no_write');

  // Institution policy: cap read blocks both binary ops, not data_analyze.
  const policy = { maxGrantMode: 'read' };
  const policyChunk = await proposeChunk(configDir, grant, chunkInput(content, chunks, 0), { policy });
  assert.equal(policyChunk.errorCode, 'policy_forbidden');
  const { result: policyWrite } = await executeTool({
    configDir, grants: [grant], tool: 'file_write', policy,
    input: {
      op: 'write-binary', path: 'out.bin', transferId: 'transfer-1',
      sha256: sha256(content), totalBytes: content.length,
    },
  });
  assert.equal(policyWrite.errorCode, 'policy_forbidden');
  const policyAnalyze = await analyze(configDir, grant, 'data.csv', { policy });
  assert.equal(policyAnalyze.ok, true, 'data_analyze is read-class under policy');
});

test('binary: zero-byte write-binary applies behind approval; wrong empty hash refused', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({});
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  const emptySha = sha256(Buffer.alloc(0));

  const bad = await executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: {
      op: 'write-binary', path: 'empty.bin', transferId: 'transfer-empty',
      sha256: 'c'.repeat(64), totalBytes: 0,
    },
  });
  assert.equal(bad.result.errorCode, 'hash_mismatch');
  assert.ok(!fs.existsSync(path.join(ws, 'empty.bin')));

  const { result } = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: {
      op: 'write-binary', path: 'empty.bin', transferId: 'transfer-empty',
      sha256: emptySha, totalBytes: 0,
    },
  }));
  assert.equal(result.result.ok, true);
  assert.equal(fs.statSync(path.join(ws, 'empty.bin')).size, 0);
});

test('binary: hardlinked target needs local acknowledgement; outside name untouched', async () => {
  const configDir = tempDir();
  const ws = makeWorkspace({});
  const outside = tempDir('concord-local-outside-');
  const outsideFile = path.join(outside, 'shared.bin');
  fs.writeFileSync(outsideFile, Buffer.from('outside-bytes'));
  fs.linkSync(outsideFile, path.join(ws, 'out.bin'));
  const grant = addGrant(configDir, { path: ws, mode: 'read+write' });
  const content = Buffer.from([1, 2, 3, 4, 5]);
  await proposeChunk(configDir, grant, chunkInput(content, [content], 0));

  const { result, approval } = await withApproval(configDir, executeTool({
    configDir, grants: [grant], tool: 'file_write',
    input: {
      op: 'write-binary', path: 'out.bin', transferId: 'transfer-1',
      sha256: sha256(content), totalBytes: content.length,
    },
  }));
  assert.equal(result.result.ok, true);
  assert.equal(result.result.hardlink, true);
  assert.equal(approval.detail.hardlink, true);
  assert.match(approval.detail.warning, /hardlinked/);
  assert.equal(approval.detail.requiresLocalAcknowledgement, true);
  assert.ok(fs.readFileSync(path.join(ws, 'out.bin')).equals(content));
  assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'outside-bytes',
    'atomic rename never writes through the hardlink');
});
