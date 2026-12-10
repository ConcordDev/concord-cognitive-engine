// masonry-001 pin — draft proposals must be editable: proposal-update
// rewrites a draft's fields (repriced), and refuses non-drafts.
// Pristine behaviour: no proposal-update verb exists, so drafts have
// no edit path at all.
import { test } from 'node:test';
import assert from 'node:assert';
import registerMasonryActions from '../domains/masonry.js';

function harness() {
  globalThis._concordSTATE = {};
  const handlers = new Map();
  registerMasonryActions((domain, name, fn) => handlers.set(`${domain}.${name}`, fn));
  return handlers;
}

const ctx = { actor: { userId: 'u1' } };

test('draft proposal updates fields and reprices; sent proposal refuses', () => {
  const h = harness();
  const created = h.get('masonry.proposal-create')(ctx, null, {
    client: 'Acme', projectTitle: 'Wall', lineItems: [{ description: 'Brickwork', quantity: 1, unitCost: 100 }],
  });
  assert.equal(created.ok, true);
  const id = created.result.id;
  const createdTotal = created.result.total;

  const updated = h.get('masonry.proposal-update')(ctx, null, {
    id, client: 'Acme Co', projectTitle: 'Wall v2', lineItems: [{ description: 'Brickwork', quantity: 2, unitCost: 100 }],
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.result.client, 'Acme Co');
  assert.equal(updated.result.projectTitle, 'Wall v2');
  assert.ok(updated.result.total > createdTotal, 'repriced on the new lines');

  h.get('masonry.proposal-update-status')(ctx, null, { id, status: 'sent' });
  const refused = h.get('masonry.proposal-update')(ctx, null, {
    id, client: 'Acme Co', lineItems: [{ description: 'Brickwork', quantity: 1, unitCost: 100 }],
  });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Only draft proposals can be edited/);
});
