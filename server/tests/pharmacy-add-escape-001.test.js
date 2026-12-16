// pharmacy-001 pin — Escape must close and reset the unsaved
// Add-medication form. Pristine behaviour: the form has no Escape
// handling and no Cancel control.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/pharmacy/RxMedicationsPanel.tsx', import.meta.url), 'utf8');

test('Add-medication Escape closes and resets', () => {
  assert.match(src, /if \(!showAdd\) return;[\s\S]*?e\.key === 'Escape'[\s\S]*?setShowAdd\(false\);[\s\S]*?setForm\(\{ name: '', strength: '', form: 'tablet', quantity: '', refillsRemaining: '' \}\)/, 'showAdd-scoped Escape closes and resets');
  assert.match(src, />Cancel<\/button>/, 'form carries a Cancel control');
});
