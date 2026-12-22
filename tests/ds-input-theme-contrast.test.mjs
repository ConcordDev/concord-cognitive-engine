// Pin for FIX-ar-009 (shared root cause): ds.input typed-text contrast.
//
// ds.input renders typed text on its own bg-lattice-surface background, so
// the text token and the surface token must flip together across themes.
// The old class hardcoded `text-white`: 18.63:1 in dark (fine) but 1.0:1 in
// light (white on #ffffff — invisible typed text). The cure uses the theme
// token `text-lattice-text`: 14.68:1 dark, 17.72:1 light.
//
// Token hex values are the resolved values from
// concord-frontend/app/globals.css ([data-theme="light"] block) and the dark
// defaults in the same file, verified against the live tokens on 2026-12-08:
//   dark:  surface #12121a, text #e4e4e7
//   light: surface #ffffff, text #18181b
// If globals.css ever changes those tokens, update this table to match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(
  join(here, '..', 'concord-frontend', 'lib', 'design-system.ts'),
  'utf8',
);

const TOKENS = {
  dark: { surface: '#12121a', 'text-white': '#ffffff', 'text-lattice-text': '#e4e4e7' },
  light: { surface: '#ffffff', 'text-white': '#ffffff', 'text-lattice-text': '#18181b' },
};

function luminance(hex) {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i + 1, i + 3), 16) / 255);
  const f = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [lr, lg, lb] = [f(r), f(g), f(b)];
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The single `input` const is the source of the class string; textarea and
// select derive from it, so this is the one place the fix lives.
const inputMatch = source.match(/const input =\n\s*'([^']+)';/);
assert.ok(inputMatch, 'ds.input const not found in design-system.ts');
const inputClasses = inputMatch[1];
const textToken = (inputClasses.match(/\btext-(white|lattice-text)\b/) || [])[0];
assert.ok(textToken, 'no text color token found in ds.input');

test('ds.input uses the theme text token, not a hardcoded white', () => {
  assert.equal(textToken, 'text-lattice-text');
});

test('ds.input contains no hardcoded text-white', () => {
  assert.ok(!/\btext-white\b/.test(inputClasses));
});

test('typed-text contrast in light theme meets AA (4.5:1)', () => {
  const ratio = contrast(TOKENS.light[textToken], TOKENS.light.surface);
  assert.ok(ratio >= 4.5, `light-theme typed contrast ${ratio.toFixed(2)}:1 < 4.5:1`);
});

test('typed-text contrast in dark theme meets AA (4.5:1)', () => {
  const ratio = contrast(TOKENS.dark[textToken], TOKENS.dark.surface);
  assert.ok(ratio >= 4.5, `dark-theme typed contrast ${ratio.toFixed(2)}:1 < 4.5:1`);
});

test('ds.textarea derives from ds.input, so it inherits the fix', () => {
  assert.ok(/const textarea = `\$\{input\} resize-none`;/.test(source));
});

test('ds.select derives from ds.input, so it inherits the fix', () => {
  assert.ok(/const select = input;/.test(source));
});
