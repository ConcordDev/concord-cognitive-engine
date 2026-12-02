// FIX-custom-007 pin — the Builder canvas empty-state hints must not
// sit at text-gray-600 (measured live at 2.47:1 on the lens's dark
// canvas background). Both hints ride text-gray-400, the level the
// re-walk measured at 7.33:1+ for this lens's other meta text.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'custom', 'CanvasBuilder.tsx'),
  'utf8'
);

function hintDiv(text) {
  const at = src.indexOf(text);
  assert.ok(at >= 0, `hint text present: ${text}`);
  return src.slice(Math.max(0, at - 200), at);
}

test('the no-canvas hint renders at text-gray-400, not gray-600', () => {
  const div = hintDiv('Select or create a canvas to start building.');
  assert.ok(div.includes('text-gray-400'), 'hint uses text-gray-400');
  assert.ok(!div.includes('text-gray-600'), 'hint no longer uses text-gray-600');
});

test('the empty-canvas hint renders at text-gray-400, not gray-600', () => {
  const div = hintDiv('Click a palette component to place your first widget.');
  assert.ok(div.includes('text-gray-400'), 'hint uses text-gray-400');
  assert.ok(!div.includes('text-gray-600'), 'hint no longer uses text-gray-600');
});
