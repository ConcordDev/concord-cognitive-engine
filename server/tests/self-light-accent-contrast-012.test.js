// self-012 pin: Light theme must flip the accent text ramps the self
// lens body uses (rose headings/rows/cards, emerald/amber deltas), and
// the bg-black island must keep its pale ramp for inputs on black.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend', 'app', 'globals.css'), 'utf8');

test('light theme flips rose text shades to dark, legible values', () => {
  assert.match(css, /\[data-theme="light"\] \.text-rose-200[^{]*\{ color: #881337; \}/);
  assert.match(css, /\[data-theme="light"\] \.text-rose-400[^{]*\{ color: #4c0519; \}/);
  assert.match(css, /\[data-theme="light"\] \.text-rose-500[^{]*\{ color: #9f1239; \}/);
  assert.match(css, /\[data-theme="light"\] \.text-emerald-400[^{]*\{ color: #047857; \}/);
});

test('return leg: orange/red/emerald-100 accent gaps flip too', () => {
  assert.match(css, /\[data-theme="light"\] \.text-orange-300[^{]*\{ color: #9a3412; \}/);
  assert.match(css, /\[data-theme="light"\] \.text-orange-400[^{]*\{ color: #9a3412; \}/);
  assert.match(css, /\[data-theme="light"\] \.text-red-400[^{]*\{ color: #991b1b; \}/);
  assert.match(css, /\[data-theme="light"\] \.text-emerald-100[^{]*\{ color: #065f46; \}/);
});

test('bg-black island keeps pale rose text for inputs authored on black', () => {
  assert.match(css, /\.bg-black\.text-rose-100[^{]*\{ color: #ffe4e6; \}/);
});

test('GB-1811 leg: StreaksPanel card labels carry the dedicated Light ink class', () => {
  const streaks = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'self', 'StreaksPanel.tsx'), 'utf8');
  assert.doesNotMatch(streaks, /text-\[10px\] uppercase tracking-wider font-semibold text-rose-400/);
  const labels = streaks.match(/text-\[11px\] uppercase tracking-wider font-bold self-streak-label/g) || [];
  assert.strictEqual(labels.length, 4);
  assert.match(css, /\.self-streak-label \{ color: #fb7185; \}/);
  assert.match(css, /\[data-theme="light"\] \.self-streak-label[^{]*\{ color: #4c0519 !important; \}/);
});
