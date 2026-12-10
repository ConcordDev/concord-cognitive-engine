// hr-005 pin — the HR People inline Add form must close and reset on
// Escape. Pristine behaviour: the form has no Escape handling and no
// Cancel control, so Escape leaves the draft open and intact.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/hr/HrPeoplePanel.tsx', import.meta.url), 'utf8');

test('Add form Escape closes and resets the draft', () => {
  assert.match(src, /if \(!showAdd\) return;[\s\S]*?e\.key === 'Escape'[\s\S]*?setShowAdd\(false\);[\s\S]*?setForm\(\{ name: '', title: '', department: '', managerId: '', salary: '' \}\)/, 'showAdd-scoped Escape listener closes and resets');
  assert.match(src, />Cancel<\/button>/, 'form carries a Cancel control');
});
