// materials-002 pin — the New Material editor modal must be a dialog
// so the shared overlay keyboard closes it on Escape. Pristine
// behaviour: the panel is a role=button div, invisible to the overlay
// keyboard, so Escape leaves it open.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/materials/MaterialsLibraryPanel.tsx', import.meta.url), 'utf8');

test('editor modal is a dialog with a Close control', () => {
  assert.match(src, /role="dialog" aria-modal="true"/, 'editor panel carries dialog semantics');
  assert.match(src, /aria-label="Close"/, 'editor carries a Close control for Escape to activate');
});
