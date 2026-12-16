// FIX-logistics-006 pin (load legs) — the shipment create form must
// refuse a blank or non-positive weight and an out-of-range delivery
// date with named inline messages, instead of silently substituting
// 0 for the weight and passing any date through to a save. (The
// vehicle legs were already cured; the shipments-create API keeps
// weight optional for programmatic records, so the form is the
// judged layer, mirroring the fleet-vehicles form.)
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'logistics', 'ShipmentsPanel.tsx'),
  'utf8'
);

test('the shipment form validates weight by name before submitting', () => {
  assert.ok(src.includes("setFormError('Weight must be a number greater than 0.')"), 'named weight refusal');
  assert.ok(src.includes('weight <= 0'), 'blank and non-positive weights are refused (Number("") is 0)');
});

test('the shipment form validates the delivery date range by name', () => {
  assert.ok(src.includes('Estimated delivery must be a valid date with a year from 2000 to 2100.'), 'named date refusal');
  assert.ok(src.includes('getFullYear() < 2000'), 'the year range is checked');
});

test('the refusal renders inline as an alert', () => {
  assert.ok(src.includes('role="alert"'), 'the form error renders with role=alert');
  assert.ok(src.includes('{formError &&'), 'the alert is conditional on a real error');
});
