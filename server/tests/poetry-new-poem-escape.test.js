// poetry-004 pin — Escape dismisses the New poem form.
// Pristine behaviour: the composing form has no Escape
// handling, so it remains shown after Escape.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/app/lenses/poetry/page.tsx', import.meta.url), 'utf8');

test('New poem form dismisses on Escape', () => {
  assert.match(src, /poetry-004: Escape dismisses the New poem form/);
  assert.match(src, /e\.key === 'Escape'\) setComposing\(false\)/);
});
