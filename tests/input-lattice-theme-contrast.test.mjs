// Pin: FIX-input-lattice (F0) — shared .input-lattice token must be readable
// in BOTH themes. The token sits on bg-lattice-deep, which flips with the
// theme (#0d0d14 dark / #f5f5f7 light). A hardcoded text-white is 19.36:1
// in dark but 1.09:1 in light — invisible. text-lattice-text flips with the
// same variables, so the pairing is self-contained in both themes.
//
// Usage: INPUT_LATTICE_CSS=/path/to/globals.css node --test tests/input-lattice-theme-contrast.test.mjs
// Default css-path is the stage copy beside this test's tree.
// Pristine expectation: 3/6 (legs 1, 5, 6 pass by design; 2, 3, 4 fail).
// Fixed expectation: 6/6.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const cssPath =
  process.env.INPUT_LATTICE_CSS ||
  path.resolve(here, '../concord-frontend/app/globals.css');
const css = readFileSync(cssPath, 'utf8');

function luminance(hex) {
  const c = [0, 2, 4]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// Theme variables, read from the file itself (not hardcoded).
// First occurrence of each var is the dark :root value; second is the
// light [data-theme="light"] value. (The file carries hundreds of
// [data-theme="light"] selectors, so section-splitting on that string
// does not isolate the variable blocks.)
function varValues(name) {
  const re = new RegExp(`--${name}:\\s*#([0-9a-fA-F]{6})`, 'g');
  const found = [...css.matchAll(re)].map((m) => m[1].toLowerCase());
  assert.ok(found.length >= 2, `--${name} must be defined in both themes`);
  return found;
}
const [darkDeep, lightDeep] = varValues('lattice-deep');
const [darkText, lightText] = varValues('lattice-text');

const blocks = css.match(/\.input-lattice\s*\{[^}]*\}/g) || [];
assert.equal(blocks.length, 1, '.input-lattice must be defined exactly once');
const block = blocks[0];

// Resolve the token's effective text color per theme from the block itself.
function textColor(theme) {
  if (/text-white/.test(block)) return 'ffffff';
  if (/text-lattice-text/.test(block)) return theme === 'light' ? lightText : darkText;
  throw new Error('unrecognised text color in .input-lattice block');
}

test('theme tokens present in both themes', () => {
  assert.equal(darkDeep, '0d0d14');
  assert.equal(lightDeep, 'f5f5f7');
  assert.equal(darkText, 'e4e4e7');
  assert.equal(lightText, '18181b');
});

test('no hardcoded white in .input-lattice', () => {
  assert.ok(!/text-white/.test(block), 'block must not hardcode text-white');
});

test('text uses the theme token', () => {
  assert.ok(/text-lattice-text/.test(block), 'block must use text-lattice-text');
});

test('light-theme contrast >= 4.5', () => {
  const r = contrast(textColor('light'), lightDeep);
  assert.ok(r >= 4.5, `light contrast ${r.toFixed(2)}:1 is below 4.5:1`);
});

test('dark-theme contrast >= 4.5', () => {
  const r = contrast(textColor('dark'), darkDeep);
  assert.ok(r >= 4.5, `dark contrast ${r.toFixed(2)}:1 is below 4.5:1`);
});

test('background pairing is self-contained', () => {
  assert.ok(/bg-lattice-deep/.test(block), 'block must keep bg-lattice-deep');
  const opens = (css.match(/\{/g) || []).length;
  const closes = (css.match(/\}/g) || []).length;
  assert.equal(opens, closes, 'braces must balance across the file');
});
