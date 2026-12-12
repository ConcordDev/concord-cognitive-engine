'use strict';
/**
 * FIX-household-003 — Escape must close the Household editor (create/edit)
 * modal from any focus context. Pristine HouseholdHome.tsx contains no
 * 'Escape' handling at all, so these assertions fail before the fix.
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

test('an Escape keydown listener is installed while the editor is open', () => {
  assert.match(SRC, /useEffect\(\(\) => \{\s*\n\s*if \(!showEditor\) return;/);
  assert.match(SRC, /e\.key === 'Escape'\) setShowEditor\(false\)/);
  assert.match(SRC, /window\.addEventListener\('keydown', onKey\)/);
});

test('the listener is cleaned up and keyed on showEditor', () => {
  assert.match(SRC, /window\.removeEventListener\('keydown', onKey\)/);
  assert.match(SRC, /\}, \[showEditor\]\);/);
});

test('useEffect is imported from react', () => {
  assert.match(SRC, /import \{[^}]*useEffect[^}]*\} from 'react';/);
});
