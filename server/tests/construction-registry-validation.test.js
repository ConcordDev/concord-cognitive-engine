'use strict';
/**
 * FIX-construction-002 — the construction registry saved negative money and
 * quantities and reversed dates with no message, and totals computed from
 * the negatives. The fix validates in the panel's one save path (create and
 * update alike): a negative money/quantity field or an end date before the
 * start date is refused with a named inline message and nothing is saved.
 * All assertions fail on the pristine source.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend/components/construction/ProjectRegistryPanel.tsx'), 'utf8');

test('negative money/quantity fields are refused with a named message', () => {
  assert.match(SRC, /can't be negative\./);
  assert.match(SRC, /\['Contract value', data\.contractValue\]/);
  assert.match(SRC, /\['Quantity', data\.quantity\]/);
  assert.match(SRC, /\['Unit cost', data\.unitCost\]/);
});

test('reversed dates are refused with a named message', () => {
  assert.match(SRC, /End date can't be before the start date\./);
  assert.match(SRC, /formEndDate < formStartDate/);
});

test('the refusal renders inline in the editor and blocks the save', () => {
  assert.match(SRC, /role="alert" className="mt-3 text-xs text-red-400">\{formError\}/);
  const guard = SRC.indexOf("can't be negative.");
  const save = SRC.indexOf('await create(');
  assert.ok(guard > -1 && save > -1 && guard < save, 'validation must run before the create call');
});
