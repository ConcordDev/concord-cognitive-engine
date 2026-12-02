// FIX-death-insurance-002 pin (amounts leg) — a 0 payout (or
// premium) must not be silently rewritten to 1 in the field. The
// re-walk proved legs (b)-(d) already refuse honestly; leg (a)
// reproduced because both amount inputs clamped on change with
// Math.max(1, ...). The inputs now keep the entered value, the
// form's existing canSubmit gate (amount > 0) disables Write, and a
// named message says why — the same pattern the split validation
// already uses on this form.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'death-insurance', 'PactWriter.tsx'),
  'utf8'
);

test('the payout input no longer clamps 0 up to 1', () => {
  assert.ok(!src.includes('setPayoutSparks(Math.max(1'), 'no silent payout clamp');
});

test('the premium input no longer clamps 0 up to 1', () => {
  assert.ok(!src.includes('setPremiumSparks(Math.max(1'), 'no silent premium clamp');
});

test('a zero amount is refused with a named message', () => {
  assert.ok(src.includes('Payout must be at least 1'), 'payout refusal is named');
  assert.ok(src.includes('Premium must be at least 1'), 'premium refusal is named');
});
