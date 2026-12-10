// pharmacy-004 pin — live_recalls must not send the sort parameter
// openFDA 500s on, must sort locally newest-first, and must survive a
// transient first failure. Pristine behaviour: one attempt with
// sort=recall_initiation_date:desc, HTTP 500 → openfda_unreachable.
import { test } from 'node:test';
import assert from 'node:assert';
import registerPharmacyLiveMacros from '../domains/pharmacy-live.js';

function harness() {
  const handlers = new Map();
  registerPharmacyLiveMacros((domain, name, fn) => handlers.set(`${domain}.${name}`, fn));
  return handlers;
}

const payload = {
  meta: { results: { total: 2 } },
  results: [
    { recall_number: 'D-0001', recall_initiation_date: '20261101', product_description: 'Old', reason_for_recall: 'x', classification: 'Class II', status: 'Ongoing', recalling_firm: 'A' },
    { recall_number: 'D-0002', recall_initiation_date: '20261201', product_description: 'New', reason_for_recall: 'y', classification: 'Class I', status: 'Ongoing', recalling_firm: 'B' },
  ],
};

test('recalls query drops the 500-triggering sort, retries once, sorts locally', async () => {
  const realFetch = globalThis.fetch;
  const urls = [];
  let calls = 0;
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    calls += 1;
    if (calls === 1) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => payload };
  };
  try {
    const h = harness();
    const out = await h.get('pharmacy.live_recalls')({}, {});
    assert.equal(out.ok, true);
    assert.equal(out.recalls.length, 2);
    assert.equal(out.recalls[0].recallNumber, 'D-0002', 'newest first');
    assert.ok(urls.every((u) => !u.includes('sort=')), 'no server-side sort parameter');
    assert.equal(calls, 2, 'one retry after the transient 500');
  } finally {
    globalThis.fetch = realFetch;
  }
});
