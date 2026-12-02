// FIX-government-012 pin (zoom-target leg) — the government lens's
// MapLibre zoom buttons must measure 44px at phone widths. A rule
// already existed but was gated on (pointer: coarse), so the buttons
// stayed at MapLibre's 29px default whenever the pointer type did
// not report coarse — the re-walk measured 29x29 on both maps. The
// rule now keys on width alone.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'government', 'PinDropMap.tsx'),
  'utf8'
);

test('the zoom-button enlargement keys on width alone, not pointer type', () => {
  assert.ok(src.includes('@media (max-width: 767px)'), 'width-only media query present');
  assert.ok(!src.includes('pointer: coarse'), 'no coarse-pointer condition remains');
});

test('the zoom buttons are sized to the 44px tap target', () => {
  const at = src.indexOf('.gov-pin-map .maplibregl-ctrl-group button');
  assert.ok(at >= 0, 'the scoped button rule exists');
  const rule = src.slice(at, at + 120);
  assert.ok(rule.includes('width: 44px') && rule.includes('height: 44px'), 'buttons are 44x44');
});
