// FIX-graph-008 (completion) pin: the node's Properties save goes through
// node-update's props merge; a string 'notes' property must mirror into
// node.notes so the linked DTU receives the edited text in the same write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import registerGraphActions from '../domains/graph.js';

const handlers = {};
registerGraphActions((domain, name, fn) => { handlers[`${domain}:${name}`] = fn; });
const nodeUpdate = handlers['graph:node-update'];
assert.equal(typeof nodeUpdate, 'function');

function setup() {
  const dtu = { id: 'dtu_1', title: 'Alpha', content: '', human: { summary: '' }, ownerId: 'user-a' };
  const node = { id: 'nd_1', label: 'Alpha', notes: '', dtuId: 'dtu_1', props: {} };
  const map = { id: 'mp_1', title: 'M', nodes: [node], edges: [] };
  globalThis._concordSTATE = {
    graphLens: { maps: new Map([['user-a', [map]]]) },
    dtus: new Map([['dtu_1', dtu]]),
  };
  globalThis._concordUpsertDTU = () => {};
  return { dtu, node };
}
const ctx = { actor: { userId: 'user-a' } };

test('a props notes edit propagates to the linked DTU in the same write', () => {
  const { dtu, node } = setup();
  const out = nodeUpdate(ctx, null, { mapId: 'mp_1', nodeId: 'nd_1', props: { notes: 'Edited notes text' } });
  assert.equal(out.ok, true);
  assert.equal(node.notes, 'Edited notes text');
  assert.equal(dtu.content, 'Edited notes text');
  assert.equal(dtu.human.summary, 'Edited notes text');
});

test('the notes field path still propagates (regression)', () => {
  const { dtu } = setup();
  const out = nodeUpdate(ctx, null, { mapId: 'mp_1', nodeId: 'nd_1', notes: 'Field notes' });
  assert.equal(out.ok, true);
  assert.equal(dtu.content, 'Field notes');
});

test('an unrelated props edit leaves the DTU content alone', () => {
  const { dtu } = setup();
  dtu.content = 'keep me';
  const out = nodeUpdate(ctx, null, { mapId: 'mp_1', nodeId: 'nd_1', props: { color: 'red' } });
  assert.equal(out.ok, true);
  assert.equal(dtu.content, 'keep me');
});
