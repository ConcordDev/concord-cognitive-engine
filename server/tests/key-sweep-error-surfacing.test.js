// KEY-SWEEP pin (check b): when an outside service refuses, the lens must
// surface the service's own error (status + its message), not a bare status
// wrapped in "unreachable". Each staged file routes its refusal branch
// through a helper that reads the provider's error body. Pristine sources
// fail every assertion (they throw `HTTP ${status}` / `<svc> ${status}`).
// Paths overridable via KEYSWEEP_DIR (points at a tree of pristine copies).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = process.env.KEYSWEEP_DIR || join(here, '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('registrar (FRED/NPS): the shared fetch helper carries the provider message', () => {
  const s = read('domains/key-required-live.js');
  assert.match(s, /body\?\.error_message \|\| body\?\.message/);
  assert.match(s, /HTTP \$\{r\.status\}: \$\{detail\}/);
});

test('landscaping (Trefle): both actions route refusals through trefleRefusal', () => {
  const s = read('domains/landscaping.js');
  assert.match(s, /async function trefleRefusal\(r\)/);
  assert.equal((s.match(/return trefleRefusal\(r\)/g) || []).length, 2);
});

test('photography (Pexels): refusals route through pexelsRefusal', () => {
  const s = read('domains/photography.js');
  assert.match(s, /async function pexelsRefusal\(r\)/);
  assert.match(s, /return pexelsRefusal\(r\)/);
});

test('materials (Materials Project): both direct actions route through mpRefusal', () => {
  const s = read('domains/materials.js');
  assert.match(s, /async function mpRefusal\(r\)/);
  assert.equal((s.match(/return mpRefusal\(r\)/g) || []).length, 2);
});

test('energy (EIA): both actions route non-403 refusals through eiaRefusal', () => {
  const s = read('domains/energy.js');
  assert.match(s, /async function eiaRefusal\(r\)/);
  assert.equal((s.match(/return eiaRefusal\(r\)/g) || []).length, 2);
});

test('fashion (Remove.bg): the refusal surfaces the errors[] title/detail', () => {
  const s = read('domains/fashion.js');
  assert.match(s, /body\?\.errors/);
  assert.match(s, /remove\.bg \$\{r\.status\}: \$\{detail\}/);
});

test('food (Spoonacular): the refusal message enters the UpstreamError', () => {
  const s = read('lib/food-feed-sources.js');
  assert.match(s, /spoonacular \$\{r\.status\}: \$\{detail\}/);
});
