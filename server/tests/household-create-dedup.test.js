/**
 * FIX-household-006 — the Family/Pets empty state must not stack a THIRD
 * create button ('Add {currentType}') on top of the header 'New
 * {currentType}' button and the shell CTA. Pristine HouseholdHome.tsx
 * renders all three at once in the empty state.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'household', 'HouseholdHome.tsx'),
  'utf8',
);

test('no Add {currentType} button is rendered anywhere', () => {
  assert.ok(!/> Add \{currentType\}</.test(SRC), 'the duplicate empty-state create button must be gone');
  assert.ok(!/Add \{currentType\}<\/button>/.test(SRC));
});

// Changed on purpose (Home step 12): one create action per room. The shell button (MODE_CTA)
// is it; the in-list 'New {type}' button is gone.
test('one create action per room: the shell button stays, the in-list New button is gone', () => {
  assert.ok(!/New \{TYPE_NAMES\[currentType as ArtifactType\]\?\.one \?\? 'record'\}<\/button>/.test(SRC));
  assert.match(SRC, /cta=\{mode === 'Projects'[^}]*label: MODE_CTA\[mode\]/);
});

// Changed on purpose (Home step 4): plain words. The empty state reads from TYPE_NAMES.
test('the empty state keeps a plain-words heading', () => {
  assert.match(SRC, /TYPE_NAMES\[currentType as ArtifactType\]\?\.none \?\? 'Nothing here yet'/);
  assert.match(SRC, /none: 'No one added yet'/);
});
