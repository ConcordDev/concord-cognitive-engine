// FIX-geology-004 pin — when the USGS summary feed fails, the 24h
// quake macro must fall back to the FDSN catalog query instead of
// reporting the feed unavailable while the catalog path serves live
// events. Pristine behaviour: a summary-feed failure returns
// usgs_unreachable with no fallback.
import { test } from 'node:test';
import assert from 'node:assert';
import registerFreeApiLiveMacros from '../domains/free-api-live.js';

function harness() {
  const handlers = new Map();
  registerFreeApiLiveMacros((domain, name, fn) => handlers.set(`${domain}.${name}`, fn));
  return handlers;
}

const feature = {
  id: 'us7000test',
  properties: { mag: 4.1, place: 'Testville', time: 1700000000000, tsunami: 0, url: 'https://example.test/q' },
  geometry: { coordinates: [-122.0, 37.0, 10] },
};

test('summary-feed failure falls back to the catalog query', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/summary/')) throw new Error('HTTP 503');
    return { ok: true, json: async () => ({ features: [feature] }) };
  };
  try {
    const handlers = harness();
    const out = await handlers.get('geology.live_quakes_today')({}, { minMagnitude: 2.5 });
    assert.equal(out.ok, true);
    assert.equal(out.total, 1);
    assert.equal(out.quakes[0].id, 'us7000test');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('both USGS paths failing still reports unreachable', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('HTTP 503'); };
  try {
    const handlers = harness();
    const out = await handlers.get('geology.live_quakes_today')({}, { minMagnitude: 2.5 });
    assert.equal(out.ok, false);
    assert.equal(out.reason, 'usgs_unreachable');
  } finally {
    globalThis.fetch = realFetch;
  }
});
