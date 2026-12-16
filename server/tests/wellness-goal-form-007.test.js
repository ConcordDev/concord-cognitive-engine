// wellness-007 pin — New goal opens an inline create form and an
// over-limit name shows an inline length message. Pristine
// behaviour: New goal ran a window.prompt chain (no form opens),
// and the length failure surfaced only via alert.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/wellness/WellnessSection.tsx', import.meta.url), 'utf8');

test('New goal opens its create form with an inline length message', () => {
  assert.match(src, /setGoalFormOpen\(v => !v\)/, 'New goal toggles the form');
  assert.match(src, /\{goalFormOpen && \(/, 'form renders when open');
  assert.match(src, /aria-label="Goal name"/, 'name field present');
  assert.match(src, /name\.length > 200/, 'length checked against the 200 limit');
  assert.match(src, /setGoalError\(`Goal names can be up to 200 characters/, 'inline length message set');
  assert.match(src, /role="alert"/, 'message rendered inline as an alert');
  assert.doesNotMatch(src, /prompt\('Goal name\?'\)/, 'prompt chain removed');
});
