// pharmacy-004 (GB-1828) pin — the recalls range encodes
// with spaces, never %2BTO%2B. Pristine behaviour:
// encodeURIComponent turns literal "+TO+" into %2BTO%2B,
// which openFDA rejects with HTTP 500.
import { test } from 'node:test';
import assert from 'node:assert';
import registerPharmacyLive from '../domains/pharmacy-live.js';

test('live_recalls URL carries %20TO%20, never %2BTO%2B', async () => {
  const handlers = new Map();
  registerPharmacyLive((d, a, fn) => handlers.set(`${d}.${a}`, fn));
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return { ok: true, status: 200, json: async () => ({ results: [] }) };
  };
  const out = await handlers.get('pharmacy.live_recalls')({ actor: { userId: 'u1' } }, {});
  assert.ok(urls.length >= 1, 'a fetch fired');
  assert.ok(urls[0].includes('%20TO%20'), `range encodes with spaces: ${urls[0]}`);
  assert.ok(!urls[0].includes('%2BTO%2B'), 'never the literal-plus encoding');
  assert.equal(out.ok, true);
});
