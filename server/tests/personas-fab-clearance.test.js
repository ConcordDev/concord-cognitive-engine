// FIX-personas-007 pin — the 'New persona' FAB must clear the
// shared Help bubble's bottom-right corner on small screens so its
// label is fully visible, while keeping its desktop position.
// Pristine behaviour: the FAB sits at bottom-8 right-8, inside the
// Help bubble's band, and the label's tail is covered.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'app', 'lenses', 'personas', 'page.tsx'),
  'utf8'
);

test('the New persona FAB rides above the Help corner on small screens', () => {
  const at = src.indexOf('New persona (N)');
  assert.ok(at >= 0, 'the FAB is present');
  const seg = src.slice(at, at + 400);
  assert.ok(seg.includes('bottom-28 right-4'), 'small-screen position clears the Help band');
  assert.ok(seg.includes('sm:bottom-8 sm:right-8'), 'the desktop position is unchanged');
});
