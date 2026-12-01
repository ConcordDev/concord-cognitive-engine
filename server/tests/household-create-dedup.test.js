'use strict';
/**
 * FIX-household-006 — the Family/Pets empty state must not stack a THIRD
 * create button ('Add {currentType}') on top of the header 'New
 * {currentType}' button and the shell CTA. Pristine HouseholdHome.tsx
 * renders all three at once in the empty state.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'household', 'HouseholdHome.tsx'),
  'utf8',
);

test('no Add {currentType} button is rendered anywhere', () => {
  assert.ok(!/> Add \{currentType\}</.test(SRC), 'the duplicate empty-state create button must be gone');
  assert.ok(!/Add \{currentType\}<\/button>/.test(SRC));
});

test('the header New {currentType} create button survives', () => {
  assert.match(SRC, /New \{currentType\}<\/button>/);
});

test('the empty state keeps its heading and guidance text', () => {
  assert.match(SRC, /No \{currentType\}s found/);
  assert.match(SRC, /Create one to get started\./);
});
