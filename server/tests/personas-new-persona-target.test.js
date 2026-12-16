'use strict';
/**
 * FIX-personas-010 REMAINDER — the re-walk of the shipped personas fix
 * (2026-12-01) found every named leg cured except the '+ New persona
 * from scratch' button: it still measured 36px (py-2 only) while its
 * sibling buttons carry min-h-11. This pin covers that one button.
 * Fails on the pristine source, passes on the fixed source.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PAGE = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend/app/lenses/personas/page.tsx'), 'utf8');

test('the New persona from scratch button is a >= 44px target', () => {
  assert.match(PAGE, /w-full min-h-11 bg-purple-700 hover:bg-purple-600 text-white text-sm py-2 rounded-lg/);
});
