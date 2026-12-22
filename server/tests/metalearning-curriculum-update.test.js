// FIX-metalearning-003 pin: the update_curriculum macro in server.js.
// server.js cannot boot in this VM (better-sqlite3), so the pin extracts the
// macro's register block from the file under test and runs it against a fake
// ctx with the macro's collaborators stubbed. On the pristine server.js the
// block does not exist and the pin fails at extraction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const serverPath = process.env.SERVER_JS || new URL('../server.js', import.meta.url);
const src = fs.readFileSync(serverPath, 'utf8');
const start = src.indexOf('register("metalearning", "update_curriculum"');
assert.ok(start !== -1, 'update_curriculum macro is registered');
const endMarker = '}, { public: false });';
const end = src.indexOf(endMarker, start);
assert.ok(end !== -1, 'macro block terminates');
const block = src.slice(start, end + endMarker.length);

let saved = 0;
const handlers = {};
const register = (domain, name, fn) => { handlers[`${domain}:${name}`] = fn; };
const enforceEthosInvariant = () => {};
const ensureMetaLearningSystem = () => {};
const metaCallerId = (ctx) => ctx.caller;
const nowISO = () => '2026-11-29T00:00:00.000Z';
const saveStateDebounced = () => { saved += 1; };
// eslint-disable-next-line no-eval -- runs a slice of server.js to test one handler in isolation
eval(block);
const update = handlers['metalearning:update_curriculum'];
assert.equal(typeof update, 'function');

function ctxWith(curricula, caller) {
  return { caller, state: { metaLearning: { curriculum: curricula } } };
}
const mine = { id: 'cu1', topic: 'Calculus', ownerId: 'user-a', steps: [{ order: 1, title: 'Limits' }] };
const shared = { id: 'cu2', topic: 'Shared corpus', ownerId: null, steps: [] };

test('owner retitles their curriculum', () => {
  const rows = [structuredClone(mine)];
  const out = update(ctxWith(rows, 'user-a'), { curriculumId: 'cu1', topic: '  Calculus II  ' });
  assert.equal(out.ok, true);
  assert.equal(rows[0].topic, 'Calculus II');
  assert.deepEqual(out.changed, ['topic']);
  assert.equal(rows[0].steps.length, 1, 'steps untouched');
  assert.ok(saved > 0, 'state save requested');
});

test('non-owner is refused and nothing changes', () => {
  const rows = [structuredClone(mine)];
  const out = update(ctxWith(rows, 'user-b'), { curriculumId: 'cu1', topic: 'Stolen' });
  assert.equal(out.ok, false);
  assert.match(out.error, /only edit curricula you generated/);
  assert.equal(rows[0].topic, 'Calculus');
});

test('ownerless (shared corpus) curriculum is refused', () => {
  const rows = [structuredClone(shared)];
  const out = update(ctxWith(rows, 'user-a'), { curriculumId: 'cu2', topic: 'Mine now' });
  assert.equal(out.ok, false);
  assert.match(out.error, /shared platform corpus/);
});

test('empty topic and missing curriculum are refused', () => {
  const rows = [structuredClone(mine)];
  assert.equal(update(ctxWith(rows, 'user-a'), { curriculumId: 'cu1', topic: '   ' }).ok, false);
  assert.equal(update(ctxWith(rows, 'user-a'), { curriculumId: 'nope', topic: 'X' }).ok, false);
  assert.equal(update(ctxWith(rows, 'user-a'), { curriculumId: 'cu1' }).ok, false);
  assert.equal(rows[0].topic, 'Calculus');
});
