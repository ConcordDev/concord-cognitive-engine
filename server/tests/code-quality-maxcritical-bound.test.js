// code-quality-006 pin (CB-1451) — absurd Max critical
// values are refused. Pristine behaviour: the 1e6 ceiling
// accepts 999999 and evaluates it as the limit.
import { test } from 'node:test';
import assert from 'node:assert';
import registerCQ from '../domains/code-quality.js';

test('Max critical 999999 is refused with a visible message', async () => {
  const handlers = new Map();
  registerCQ((d, a, fn) => handlers.set(`${d}.${a}`, fn));
  const ctx = { actor: { userId: 'u1' } };
  const bad = await handlers.get('code-quality.setGate')(ctx, { data: {} }, { maxCritical: 999999 });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Max critical must be a number between 0 and 1,000/);
  const ok = await handlers.get('code-quality.setGate')(ctx, { data: {} }, { maxCritical: 5 });
  assert.equal(ok.ok, true);
  assert.equal(ok.result.gate.maxCritical, 5);
});
