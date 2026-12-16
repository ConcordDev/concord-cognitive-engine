// Pin: Law contract delete must not gate on the native confirm() dialog
// (defect class: native-dialog dead controls — the walker proved five
// activations inert: no dialog, no toast, no state change, contract intact
// across reload). The delete uses the standing StickyDeleteConfirm two-step
// and surfaces a refused delete instead of swallowing the server's answer.
// Run: node --test concord-frontend/tests/law-contract-delete-confirm.test.mjs
// The component path can be overridden with LAW_CONTRACTS_PATH (used to run
// the pristine control against the pre-fix source).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const path = process.env.LAW_CONTRACTS_PATH || join(here, '..', 'components', 'law', 'LawContracts.tsx');
const src = readFileSync(path, 'utf8');

test('no native confirm() anywhere in LawContracts', () => {
  assert.equal(/(^|[^.\w])confirm\s*\(/.test(src), false, 'native confirm() still present');
});

test('the delete control is the standing StickyDeleteConfirm pattern', () => {
  assert.match(src, /import \{ StickyDeleteConfirm \} from '\.\.\/common\/StickyDeleteConfirm';/);
  assert.match(src, /<StickyDeleteConfirm[\s\S]*?onConfirm=\{\(\) => remove\(active\.id\)\}/);
});

test('remove() checks the server answer and surfaces a refusal', () => {
  assert.match(src, /const r = await lensRun\('law', 'contract-delete', \{ id \}\);/);
  assert.match(src, /if \(!r\.data\?\.ok\) \{ setDeleteError\(/);
  assert.match(src, /\{deleteError && <p role="alert"/);
});
