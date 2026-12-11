// FIX-plumbing-008: the Pipe sizer's nominal-size wheel must wrap at mobile
// widths. Unwrapped, the nine swatches' min-content is ~570-630px, which blows
// out the calculator's single mobile grid column and clips the panel (and the
// 'Size pipe' button) at 390px. With flex-wrap the row's min-content is its
// widest single swatch, so the panel fits and every swatch stays visible.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = fs.readFileSync(
  path.join(__dirname, '../../concord-frontend/components/plumbing/PlumbCalc.tsx'),
  'utf8',
);

function nominalSizes() {
  const m = SRC.match(/NOMINAL_SIZES\s*=\s*\[([^\]]+)\]/);
  assert.ok(m, 'NOMINAL_SIZES literal found');
  return m[1].split(',').map((s) => parseFloat(s.trim())).filter(Number.isFinite);
}

function wheelRowClass() {
  // the flex row that directly wraps the NOMINAL_SIZES.map render
  const idx = SRC.indexOf('NOMINAL_SIZES.map');
  assert.ok(idx > 0, 'wheel render found');
  const before = SRC.slice(Math.max(0, idx - 400), idx);
  const matches = [...before.matchAll(/className="([^"]*flex[^"]*)"/g)];
  assert.ok(matches.length > 0, 'wheel container class found');
  return matches[matches.length - 1][1];
}

test('unwrapped wheel min-content exceeds a 390px viewport (the defect)', () => {
  const sizes = nominalSizes();
  // swatch: square 14 + size*16 px, px-2 (16px) padding, gap-1 (4px) between
  const squares = sizes.map((s) => 14 + s * 16);
  const total = squares.reduce((a, b) => a + b, 0) + sizes.length * 16 + (sizes.length - 1) * 4;
  assert.ok(total > 390, `unwrapped min-content ${total}px should exceed 390px`);
});

test('wheel container wraps, so its min-content is one swatch', () => {
  const cls = wheelRowClass();
  assert.match(cls, /\bflex-wrap\b/, 'wheel row must carry flex-wrap');
  const sizes = nominalSizes();
  const widest = Math.max(...sizes.map((s) => 14 + s * 16)) + 16;
  assert.ok(widest < 390, `widest swatch ${widest}px fits a 390px viewport`);
});

test('the Size pipe button stays full-width of its column (not fixed-pixel)', () => {
  assert.match(SRC, /className="w-full rounded bg-blue-600[^"]*">\s*{compute\.isPending/);
});
