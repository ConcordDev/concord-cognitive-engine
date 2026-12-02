// FIX-healthcare-007 pin (form legs) — the New patient form must be
// dismissible: Escape closes it and a Cancel control sits beside
// Register patient. Before the fix the form's only button was
// Register patient and Escape did nothing (the Export menu leg was
// already cured and is not asserted here).
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'healthcare', 'PatientsPanel.tsx'),
  'utf8'
);

test('Escape closes the New patient form', () => {
  assert.ok(
    src.includes("e.key === 'Escape'") && src.includes('setCreating(false)'),
    'the form container handles Escape by closing the form'
  );
});

test('a Cancel control closes the form without registering', () => {
  const at = src.indexOf('>Cancel</button>');
  assert.ok(at >= 0, 'a Cancel button renders');
  const btn = src.slice(Math.max(0, at - 200), at);
  assert.ok(btn.includes('setCreating(false)'), 'Cancel closes the form');
});
