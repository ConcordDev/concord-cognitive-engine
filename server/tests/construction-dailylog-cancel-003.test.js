// FIX-construction-003 pin — the Daily Log form's Cancel must discard
// the draft. Pristine behaviour: Cancel only closes the modal, so a
// typed value (Workers -1) survives into the reopened form; the
// modal's own onClose already resets via resetLog().
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/construction/FieldManagementPanel.tsx', import.meta.url), 'utf8');

test('Daily Log Cancel resets the form before closing', () => {
  const modal = src.slice(src.indexOf('<Modal title="New Daily Log"'));
  const cancel = modal.match(/<button onClick=\{([\s\S]*?)\} className=\{ds\.btnSecondary\}>Cancel<\/button>/);
  assert.ok(cancel, 'Cancel button present');
  assert.ok(cancel[1].includes('resetLog()'), 'Cancel discards the draft via resetLog()');
  assert.ok(cancel[1].includes('setCreateOpen(false)'), 'Cancel still closes the modal');
});
