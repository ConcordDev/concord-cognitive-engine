'use strict';
/**
 * FIX-construction-006 (the .dtu leg) — the construction lens offered JSON
 * and CSV export but no .dtu anywhere, though its records are DTU-shaped and
 * peer lenses offer the standard control. The fix mounts the shared
 * DTUExportButton for the construction domain on the lens page; the control
 * loads the lens's own export rows (field records included) at click time.
 * All assertions fail on the pristine source.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend/app/lenses/construction/page.tsx'), 'utf8');

test('the construction page mounts the standard DTU export control for its domain', () => {
  assert.match(SRC, /import \{ DTUExportButton \} from '@\/components\/lens\/DTUExportButton';/);
  assert.match(SRC, /<DTUExportButton domain="construction" data=\{\{\}\} compact \/>/);
});
