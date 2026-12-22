import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/saved/SavedItemCard.tsx', import.meta.url), 'utf8');

test('Tags/note editor closes on Escape', () => {
  assert.match(src, /e\.key !== 'Escape'/);
  assert.match(src, /setEditing\(false\)/);
});
