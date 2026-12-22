// pets-005 pin — Escape dismisses Quick actions and the
// Add pet form. Pristine behaviour: the drawer carries no
// dialog semantics (the overlay contract never sees it) and
// the Add pet form has no Escape handling.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const drawer = readFileSync(new URL('../../concord-frontend/components/pets/PetActionDrawer.tsx', import.meta.url), 'utf8');
const section = readFileSync(new URL('../../concord-frontend/components/pets/PetCareSection.tsx', import.meta.url), 'utf8');

test('Quick actions drawer joins the overlay contract', () => {
  assert.match(drawer, /role="dialog"\s*\n\s*aria-modal="true"\s*\n\s*aria-label="Quick actions"/);
  assert.match(drawer, /aria-label="Close"/);
});

test('Add pet form dismisses on Escape', () => {
  assert.match(section, /if \(!showAdd\) return;/);
  assert.match(section, /e\.key === 'Escape'\) setShowAdd\(false\)/);
});
