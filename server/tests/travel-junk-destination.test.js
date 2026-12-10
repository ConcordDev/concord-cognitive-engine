// travel-003 pin — a junk destination is refused visibly
// and does not save. Pristine behaviour: any non-empty
// destination string saves and persists after reload.
import { test } from 'node:test';
import assert from 'node:assert';
import registerTravel from '../domains/travel.js';

test('junk destination refused, real destination saves', async () => {
  globalThis._concordSTATE = {};
  const handlers = new Map();
  registerTravel((d, a, fn) => handlers.set(`${d}.${a}`, fn));
  const ctx = { actor: { userId: 'u1' } };
  const junk = await handlers.get('travel.trip-create')(ctx, null, { name: 'Probe', destination: '!!!123###' });
  assert.equal(junk.ok, false);
  assert.match(junk.error, /real destination/);
  const real = await handlers.get('travel.trip-create')(ctx, null, { name: 'Probe', destination: 'Kyoto' });
  assert.equal(real.ok, true, JSON.stringify(real));
  const list = await handlers.get('travel.trip-list')(ctx, null, {});
  assert.equal(list.result.count, 1, 'only the real trip persisted');
  const upd = await handlers.get('travel.trip-update')(ctx, null, { id: real.result.trip.id, destination: '42' });
  assert.equal(upd.ok, false, 'junk update refused');
});
