// FIX-agents-007 pin: Escape must close the Create New Agent dialog
// (opened by the N hotkey). The overlay click and X button were the
// only close paths, so Escape from a field or the dialog did nothing.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const panel = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'agents', 'FleetPanel.tsx'), 'utf8');

test('Create dialog closes on Escape via a showCreate-scoped keydown listener', () => {
  assert.match(panel, /if \(e\.key === 'Escape'\) setShowCreate\(false\);/);
  assert.match(panel, /window\.addEventListener\('keydown', onKey\);/);
  assert.match(panel, /window\.removeEventListener\('keydown', onKey\);/);
  assert.match(panel, /\}, \[showCreate\]\);/);
});
