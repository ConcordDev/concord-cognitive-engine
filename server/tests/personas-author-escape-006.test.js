// personas-006 pin — Escape must close the Author a new persona form
// like Cancel does. Pristine behaviour: the form has no Escape
// handling, so Escape leaves it open.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/app/lenses/personas/page.tsx', import.meta.url), 'utf8');

test('Author form Escape closes it', () => {
  assert.match(src, /if \(!creating\) return;[\s\S]*?e\.key === 'Escape'[\s\S]*?setCreating\(false\)/, 'creating-scoped Escape listener closes the form');
});
