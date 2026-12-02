// FIX-law-005 pin (display leg) — the billing calculator's headline
// Billable hours tile must show the exact hours, not the shared
// compact formatter's integer rounding (1.25 -> "1", 3.75 -> "4")
// while the tables below show the exact figures. The tile now
// carries an exact-hours formatValue override. (The validation legs
// — negative rate / negative or blank hours refused by name — were
// already cured on the live build and are not asserted here.)
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'law', 'BillingCalculator.tsx'),
  'utf8'
);

test('the Billable hours tile formats hours exactly', () => {
  const at = src.indexOf('label="Billable hours"');
  assert.ok(at >= 0, 'the Billable hours tile exists');
  const tile = src.slice(at, at + 220);
  assert.ok(tile.includes('formatValue'), 'the tile overrides the compact formatter');
  assert.ok(tile.includes('toFixed(2)'), 'hours render to two decimals, matching the tables');
});
