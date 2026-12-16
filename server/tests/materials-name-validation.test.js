// FIX-materials-004 pin — the material editor's name failures must
// not be silent: an empty name shows a hint (Save stays disabled),
// and a name over the store's 200-character limit shows an inline
// alert and disables Save, instead of saving nothing behind a
// transient toast.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'materials', 'MaterialsLibraryPanel.tsx'),
  'utf8'
);

test('an empty name carries a visible hint', () => {
  assert.ok(src.includes('A name is required.'), 'the required hint renders');
  assert.ok(src.includes('{!formName.trim() &&'), 'the hint shows exactly when the name is blank');
});

test('an over-limit name carries an inline alert and disables Save', () => {
  assert.ok(src.includes('Name must be at most 200 characters.'), 'the limit message renders');
  assert.ok(src.includes('role="alert"'), 'the limit message is an alert');
  assert.ok(src.includes('disabled={!formName.trim() || formName.length > 200}'), 'Save is disabled over the limit');
});
