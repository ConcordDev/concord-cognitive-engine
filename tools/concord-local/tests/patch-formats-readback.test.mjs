// Patch ops, SQLite/Parquet data-in-place, binary read-back.
// Adversarial pins included: patch traversal/context spoof, raw-row
// leak (sqlite/parquet), binary exfil caps/token binding.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decideApproval, listApprovals } from '../lib/approvals.mjs';
import { addGrant } from '../lib/grants.mjs';
import { executeTool, rollbackSnapshot } from '../lib/tools.mjs';
import { applyPatch, applyUnifiedDiff } from '../lib/patch.mjs';
import { profileParquet, profileSqlite } from '../lib/data-formats.mjs';
import { makeWorkspace, tempDir, waitFor } from './helpers.mjs';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function withApproval(configDir, promise, decision = 'approved') {
  const pending = await waitFor(() => listApprovals(configDir, { status: 'pending' })[0]);
  decideApproval(configDir, pending.id, decision);
  return { result: await promise, approval: pending };
}
async function run(configDir, grant, tool, input, extra = {}) {
  const { result } = await executeTool({ configDir, grants: [grant], tool, input, ...extra });
  return result;
}
function setup(files, mode = 'read+write') {
  const configDir = tempDir();
  const root = makeWorkspace(files);
  const grant = addGrant(configDir, { path: root, name: 'ws', mode });
  return { configDir, root, grant };
}

// --- patch engine -------------------------------------------------------------

test('patch: structured hunks apply exactly; context mismatch conflict-stops', () => {
  const before = 'one\ntwo\nthree\nfour\n';
  const after = applyPatch(before, {
    version: 1,
    hunks: [{ startLine: 2, deleteCount: 1, insertLines: ['TWO', 'two-b'], contextBefore: ['one'], contextAfter: ['three'] }],
  });
  assert.equal(after, 'one\nTWO\ntwo-b\nthree\nfour\n');
  assert.throws(
    () => applyPatch(before, { hunks: [{ startLine: 2, deleteCount: 1, insertLines: ['x'], contextBefore: ['WRONG'] }] }),
    (e) => e.code === 'patch_conflict',
  );
  assert.throws(
    () => applyPatch(before, { hunks: [{ startLine: 99, deleteCount: 1, insertLines: ['x'] }] }),
    (e) => e.code === 'patch_conflict',
  );
  assert.throws(
    () => applyPatch(before, { hunks: [
      { startLine: 3, deleteCount: 1, insertLines: ['x'] },
      { startLine: 2, deleteCount: 1, insertLines: ['y'] },
    ] }),
    (e) => e.code === 'bad_patch',
  );
});

test('patch: unified diff parses, deleted lines verified, rename/create refused', () => {
  const before = 'alpha\nbeta\ngamma\n';
  const diff = [
    '--- a/src/app.txt', '+++ b/src/app.txt',
    '@@ -1,3 +1,3 @@', ' alpha', '-beta', '+BETA', ' gamma', '',
  ].join('\n');
  assert.equal(applyUnifiedDiff(before, diff, 'src/app.txt').after, 'alpha\nBETA\ngamma\n');
  // Deleted line that is not on disk: conflict, never best-effort.
  assert.throws(
    () => applyUnifiedDiff(before, diff.replace('-beta', '-delta'), 'src/app.txt'),
    (e) => e.code === 'patch_conflict',
  );
  // Path traversal / other-file diff: refused by name.
  assert.throws(
    () => applyUnifiedDiff(before, diff.replaceAll('src/app.txt', '../.env'), 'src/app.txt'),
    (e) => e.code === 'bad_patch',
  );
  assert.throws(
    () => applyUnifiedDiff(before, diff.replace('--- a/src/app.txt', '--- /dev/null'), 'src/app.txt'),
    (e) => e.code === 'bad_patch',
  );
  // Hunk count lying about body: refused.
  assert.throws(
    () => applyUnifiedDiff(before, diff.replace('@@ -1,3 +1,3 @@', '@@ -1,3 +1,9 @@'), 'src/app.txt'),
    (e) => e.code === 'bad_patch',
  );
});

test('patch ops: propose shows diff without writing; apply needs approval + rollback works', async () => {
  const { configDir, root, grant } = setup({ 'a.txt': 'one\ntwo\nthree\n' });
  const baseHash = sha256('one\ntwo\nthree\n');
  const patch = { version: 1, hunks: [{ startLine: 2, deleteCount: 1, insertLines: ['TWO'] }] };
  const proposed = await run(configDir, grant, 'file_write', {
    op: 'propose-patch', path: 'a.txt', baseHash, patch,
  });
  assert.equal(proposed.ok, true, JSON.stringify(proposed));
  assert.equal(proposed.applied, false);
  assert.match(proposed.diff, /\+TWO/);
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'one\ntwo\nthree\n');

  const { result: applied, approval } = await withApproval(configDir, run(configDir, grant, 'file_write', {
    op: 'apply-patch', path: 'a.txt', baseHash, patch,
    approval: true, approvedBy: 'model', // stripped, must not self-approve
  }));
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.applied, true);
  assert.ok(applied.patchHash);
  assert.equal(approval.detail.patch.patchHash, applied.patchHash);
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'one\nTWO\nthree\n');
  const rolled = rollbackSnapshot(configDir, [grant], applied.snapshotId);
  assert.equal(rolled.ok, true);
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'one\ntwo\nthree\n');
});

test('patch ops: stale baseHash, never-list, traversal, read mode all refuse', async () => {
  const { configDir, grant } = setup({ 'a.txt': 'one\n', '.env': 'SECRET=1\n' }, 'read+propose');
  const patch = { hunks: [{ startLine: 1, deleteCount: 1, insertLines: ['x'] }] };
  const stale = await run(configDir, grant, 'file_write', {
    op: 'propose-patch', path: 'a.txt', baseHash: sha256('other'), patch,
  });
  assert.equal(stale.ok, false); assert.equal(stale.errorCode, 'conflict');
  const noHash = await run(configDir, grant, 'file_write', { op: 'propose-patch', path: 'a.txt', patch });
  assert.equal(noHash.ok, false); assert.equal(noHash.errorCode, 'bad_input');
  const never = await run(configDir, grant, 'file_write', {
    op: 'propose-patch', path: '.env', baseHash: sha256('SECRET=1\n'), patch,
  });
  assert.equal(never.ok, false);
  const trav = await run(configDir, grant, 'file_write', {
    op: 'propose-patch', path: '../outside.txt', baseHash: sha256('x'), patch,
  });
  assert.equal(trav.ok, false);
  const applyInPropose = await run(configDir, grant, 'file_write', {
    op: 'apply-patch', path: 'a.txt', baseHash: sha256('one\n'), patch,
  });
  assert.equal(applyInPropose.ok, false); assert.equal(applyInPropose.errorCode, 'mode_no_write');
});

// --- SQLite -------------------------------------------------------------------

test('data_analyze sqlite: aggregates only, no raw values, small-n + PII', async () => {
  const { configDir, root, grant } = setup({});
  const dbPath = path.join(root, 'data.sqlite');
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE people (id INTEGER, email TEXT, salary REAL, note TEXT)');
  const ins = db.prepare('INSERT INTO people VALUES (?, ?, ?, ?)');
  const secret = 'SECRET-NOTE-xyzzy';
  for (let i = 1; i <= 6; i += 1) ins.run(i, `user${i}@example.com`, i * 1000, i === 3 ? secret : 'plain');
  db.exec('CREATE TABLE tiny (v REAL)');
  db.prepare('INSERT INTO tiny VALUES (42.5), (43.5)').run();
  db.close();

  const result = await run(configDir, grant, 'data_analyze', { path: 'data.sqlite' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.format, 'sqlite');
  assert.equal(result.status, 'computed');
  assert.equal(result.egress, 'aggregates-only');
  assert.equal(result.rawRowsReturned, false);
  const people = result.tables.find((t) => t.name === 'people');
  assert.equal(people.rowCount, 6);
  const salary = people.columns.find((c) => c.name === 'salary');
  assert.equal(salary.numeric.count, 6);
  assert.equal(salary.numeric.min, 1000);
  const email = people.columns.find((c) => c.name === 'email');
  assert.ok(email.piiWarning);
  assert.equal(email.numeric, undefined);
  const tiny = result.tables.find((t) => t.name === 'tiny');
  assert.match(tiny.columns[0].numericSuppressed, /small-n/);
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes(secret), 'raw cell leaked');
  assert.ok(!serialized.includes('user1@example.com'), 'raw email leaked');
  assert.ok(!serialized.includes('42.5'), 'small-n value leaked');
});

test('sqlite without engine: honest NOT_COMPUTED shape, no fake parse', () => {
  const out = profileSqlite('/nonexistent/x.sqlite', { sqliteModule: null });
  assert.equal(out.status, 'NOT_COMPUTED');
  assert.match(out.reason, /sqlite_engine_unavailable/);
  assert.deepEqual(out.columns, []);
  assert.equal(out.rowCount, null);
});

// --- Parquet ------------------------------------------------------------------
// Minimal Thrift-compact encoder to build a spec-shaped footer fixture.
function varint(n) {
  let v = BigInt(n); const bytes = [];
  do { let b = Number(v & 0x7fn); v >>= 7n; if (v) b |= 0x80; bytes.push(b); } while (v);
  return Buffer.from(bytes);
}
const zigzag = (n) => varint((BigInt(n) << 1n) ^ (BigInt(n) >> 63n));
const CT = { BYTE: 3, I32: 5, I64: 6, BINARY: 8, LIST: 9, STRUCT: 12 };
function field(lastId, id, type, payload) {
  const delta = id - lastId;
  const header = delta > 0 && delta <= 15
    ? Buffer.from([(delta << 4) | type])
    : Buffer.concat([Buffer.from([type]), zigzag(id)]);
  return { bytes: Buffer.concat([header, payload]), lastId: id };
}
function structOf(fields) { // fields: [id, type, payload] sorted
  let lastId = 0; const parts = [];
  for (const [id, type, payload] of fields) {
    const f = field(lastId, id, type, payload); parts.push(f.bytes); lastId = f.lastId;
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}
const bin = (s) => Buffer.concat([varint(Buffer.byteLength(s)), Buffer.from(s)]);
function listOf(elemType, items) {
  const header = items.length < 15
    ? Buffer.from([(items.length << 4) | elemType])
    : Buffer.concat([Buffer.from([0xf0 | elemType]), varint(items.length)]);
  return Buffer.concat([header, ...items]);
}
function parquetFixture() {
  const schemaEl = (name, type) => structOf([
    ...(type === null ? [] : [[1, CT.I32, zigzag(type)]]),
    [4, CT.BINARY, bin(name)],
    ...(type === null ? [[5, CT.I32, zigzag(2)]] : []),
  ]);
  const stats = (nullCount, distinctCount) => structOf([
    // max/min raw bytes present in footer — must never surface.
    [1, CT.BINARY, bin('SECRET-MAX-VALUE')],
    [2, CT.BINARY, bin('SECRET-MIN-VALUE')],
    [3, CT.I64, zigzag(nullCount)],
    [4, CT.I64, zigzag(distinctCount)],
  ]);
  const chunk = (colName, numValues, nulls, distinct) => structOf([
    [3, CT.STRUCT, structOf([
      [1, CT.I32, zigzag(1)],
      [3, CT.LIST, listOf(CT.BINARY, [bin(colName)])],
      [5, CT.I64, zigzag(numValues)],
      [12, CT.STRUCT, stats(nulls, distinct)],
    ])],
  ]);
  const rowGroup = structOf([
    [1, CT.LIST, listOf(CT.STRUCT, [chunk('amount', 100, 2, 90), chunk('email', 100, 0, 100)])],
    [3, CT.I64, zigzag(100)],
  ]);
  const footer = structOf([
    [1, CT.I32, zigzag(1)],
    [2, CT.LIST, listOf(CT.STRUCT, [schemaEl('schema', null), schemaEl('amount', 1), schemaEl('email', 6)])],
    [3, CT.I64, zigzag(100)],
    [4, CT.LIST, listOf(CT.STRUCT, [rowGroup])],
  ]);
  const len = Buffer.alloc(4); len.writeUInt32LE(footer.length);
  return Buffer.concat([Buffer.from('PAR1'), Buffer.from('data-pages-not-decoded'), footer, len, Buffer.from('PAR1')]);
}

test('data_analyze parquet: footer aggregates only, min/max raw stats withheld', async () => {
  const { configDir, root, grant } = setup({});
  fs.writeFileSync(path.join(root, 't.parquet'), parquetFixture());
  const result = await run(configDir, grant, 'data_analyze', { path: 't.parquet' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.format, 'parquet');
  assert.equal(result.rowCount, 100);
  const amount = result.columns.find((c) => c.name === 'amount');
  assert.equal(amount.nulls, 2);
  assert.equal(amount.distinct, 90);
  const email = result.columns.find((c) => c.name === 'email');
  assert.ok(email.piiWarning);
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes('SECRET-MAX-VALUE'), 'parquet max statistic leaked');
  assert.ok(!serialized.includes('SECRET-MIN-VALUE'), 'parquet min statistic leaked');
  // Malformed footer refuses, never guesses.
  const bad = Buffer.concat([Buffer.from('PAR1'), Buffer.from([255, 255, 255, 255]), Buffer.from('PAR1')]);
  assert.throws(() => profileParquet(bad), (e) => e.code === 'bad_input');
});

// --- binary read-back -----------------------------------------------------------

test('binary read-back: approval open, hash-verified chunks, token binding, conflict-stop', async () => {
  const content = crypto.randomBytes(600 * 1024);
  const { configDir, root, grant } = setup({ 'model.step': content, 'other.bin': Buffer.from('x') }, 'read');
  // No token, no read.
  const noToken = await run(configDir, grant, 'file_read', {
    op: 'read-binary-chunk', path: 'model.step', offset: 0,
  });
  assert.equal(noToken.ok, false);
  assert.equal(noToken.errorCode, 'binary_read_not_approved');

  const { result: opened, approval } = await withApproval(configDir, run(configDir, grant, 'file_read', {
    op: 'read-binary-open', path: 'model.step', approval: true,
  }));
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.totalBytes, content.length);
  assert.equal(opened.sha256, sha256(content));
  assert.equal(approval.kind, 'file_read_binary');
  assert.ok(opened.readToken);

  const parts = [];
  let offset = 0;
  for (;;) {
    const chunk = await run(configDir, grant, 'file_read', {
      op: 'read-binary-chunk', path: 'model.step', readToken: opened.readToken, offset,
    });
    assert.equal(chunk.ok, true, JSON.stringify(chunk));
    assert.equal(chunk.sha256, opened.sha256);
    const bytes = Buffer.from(chunk.dataBase64, 'base64');
    assert.equal(sha256(bytes), chunk.chunkSha256);
    parts.push(bytes);
    offset = chunk.nextOffset;
    if (chunk.complete) break;
  }
  assert.deepEqual(Buffer.concat(parts), content);

  // Token is bound to its file: other path refuses.
  const wrongFile = await run(configDir, grant, 'file_read', {
    op: 'read-binary-chunk', path: 'other.bin', readToken: opened.readToken, offset: 0,
  });
  assert.equal(wrongFile.ok, false);
  // Oversize chunk request refuses (exfil cap).
  const tooBig = await run(configDir, grant, 'file_read', {
    op: 'read-binary-chunk', path: 'model.step', readToken: opened.readToken,
    offset: 0, length: 1024 * 1024,
  });
  assert.equal(tooBig.ok, false);
  // File changed after approval: session dead.
  fs.writeFileSync(path.join(root, 'model.step'), Buffer.from('tampered'));
  const conflicted = await run(configDir, grant, 'file_read', {
    op: 'read-binary-chunk', path: 'model.step', readToken: opened.readToken, offset: 0,
  });
  assert.equal(conflicted.ok, false);
  assert.equal(conflicted.errorCode, 'conflict');
});

test('binary read-back: never-list and rejected approval refuse', async () => {
  const { configDir, grant } = setup({ '.env': 'SECRET=1', 'a.bin': Buffer.from([1, 2, 3]) }, 'read');
  const never = await run(configDir, grant, 'file_read', { op: 'read-binary-open', path: '.env' });
  assert.equal(never.ok, false);
  const { result: rejected } = await withApproval(
    configDir,
    run(configDir, grant, 'file_read', { op: 'read-binary-open', path: 'a.bin' }),
    'rejected',
  );
  assert.equal(rejected.ok, false);
});
