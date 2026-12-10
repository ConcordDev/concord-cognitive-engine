// landscaping-008 pin — the floating "New design" control must visibly
// start a fresh design. Pristine behaviour: the designRequest effect
// only focuses the name field, leaving the open layout and draft in
// place, so the control appears to open nothing.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/landscaping/GardenStudio.tsx', import.meta.url), 'utf8');

test('New design clears the active layout and draft before focusing', () => {
  assert.match(src, /if \(!designRequest\) return;[\s\S]*?setActiveId\(null\);[\s\S]*?setNewName\(''\);[\s\S]*?nameRef\.current\?\.focus\(\);/, 'designRequest effect resets to a fresh design');
});
