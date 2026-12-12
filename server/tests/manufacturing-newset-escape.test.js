'use strict';
/**
 * FIX-manufacturing-007 — Escape must close the inline 'New Set' create
 * form in the manufacturing Shop Floor suite. Pristine ShopFloorSuite.tsx
 * contains no 'Escape' handling at all, so these assertions fail before
 * the fix and pass after it.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'manufacturing', 'ShopFloorSuite.tsx'),
  'utf8',
);

test('an Escape listener is installed while the New Set form is open', () => {
  assert.match(SRC, /useEffect\(\(\) => \{\s*\n\s*if \(!showNew\) return;/);
  assert.match(SRC, /e\.key === 'Escape'\) setShowNew\(false\)/);
  assert.match(SRC, /window\.addEventListener\('keydown', onKey\)/);
});

test('the listener is cleaned up and keyed on showNew', () => {
  assert.match(SRC, /window\.removeEventListener\('keydown', onKey\)/);
  assert.match(SRC, /\}, \[showNew\]\);/);
});

test('the effect lives in WorkInstructionsTab, before the next tab component', () => {
  const wi = SRC.indexOf('function WorkInstructionsTab()');
  const io = SRC.indexOf('function IoTTab()');
  const fx = SRC.indexOf("e.key === 'Escape') setShowNew(false)");
  assert.ok(wi >= 0 && io > wi, 'tab components located');
  assert.ok(fx > wi && fx < io, 'Escape effect must be inside WorkInstructionsTab');
});
