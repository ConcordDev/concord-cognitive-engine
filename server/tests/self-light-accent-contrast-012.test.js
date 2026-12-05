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
  assert.match(css, /\[data-theme="light"\] \.text-rose-200[^{]*\{ color: #9f1239; \}/);
  assert.match(css, /\[data-theme="light"\] \.text-rose-400[^{]*\{ color: #be123c; \}/);
  assert.match(css, /\[data-theme="light"\] \.text-emerald-400[^{]*\{ color: #047857; \}/);
});

test('bg-black island keeps pale rose text for inputs authored on black', () => {
  assert.match(css, /\.bg-black\.text-rose-100[^{]*\{ color: #ffe4e6; \}/);
});
