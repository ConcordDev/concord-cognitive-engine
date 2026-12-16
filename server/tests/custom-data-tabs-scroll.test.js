// FIX-custom-010 pin (Data Transform leg) — the Data utilities tab
// row must scroll horizontally at phone width so every tab stays
// reachable; the re-walk measured the Data Transform tab clipped at
// 338-440px in a 390px viewport with no scrollable ancestor, while
// the lens's view-tab strip (which scrolls) passed. Tabs keep their
// natural width (shrink-0, no wrapping) inside the scrolling row.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'custom', 'DataUtilities.tsx'),
  'utf8'
);

test('the Data utilities tab row scrolls horizontally', () => {
  assert.ok(
    src.includes('overflow-x-auto') && src.includes('border-b border-zinc-800'),
    'the tab row carries overflow-x-auto'
  );
});

test('the tab buttons keep their width inside the scrolling row', () => {
  assert.ok(src.includes('shrink-0'), 'tab buttons are shrink-0');
  assert.ok(src.includes('whitespace-nowrap'), 'tab labels do not wrap');
});
