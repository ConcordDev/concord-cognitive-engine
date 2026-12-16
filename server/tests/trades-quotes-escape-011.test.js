// trades-011 pin — Escape closes the inline Quotes Add composer.
// Pristine behaviour: the composer (creating state) has no Escape
// listener, so it remains shown after Escape.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/trades/QuotesPanel.tsx', import.meta.url), 'utf8');

test('Escape closes the Quotes composer', () => {
  assert.match(src, /if \(!creating\) return;/, 'listener scoped to the open composer');
  assert.match(src, /e\.key === 'Escape'\) cancelEdit\(\)/, 'Escape closes and resets the composer');
  assert.match(src, /window\.addEventListener\('keydown', onKey\)/, 'keydown listener registered');
  assert.match(src, /window\.removeEventListener\('keydown', onKey\)/, 'listener cleaned up');
});
