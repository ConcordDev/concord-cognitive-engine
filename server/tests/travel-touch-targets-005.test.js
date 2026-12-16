// travel-005 pin — travel-local touch targets meet the
// 40px floor. Pristine behaviour: the section tab buttons
// measure 33px tall and the Open workspace affordance
// ~20px at 390px.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const section = readFileSync(new URL('../../concord-frontend/components/travel/TravelTripsSection.tsx', import.meta.url), 'utf8');
const workspace = readFileSync(new URL('../../concord-frontend/components/travel/TripWorkspaceSection.tsx', import.meta.url), 'utf8');

test('travel tab buttons carry the 40px floor', () => {
  assert.match(section, /flex min-h-10 items-center gap-1\.5 px-3 py-2/);
});

test('Open workspace affordance carries the 40px floor', () => {
  assert.equal((workspace.match(/flex min-h-10 items-center text-\[10px\] text-sky-400/g) || []).length, 2);
});
