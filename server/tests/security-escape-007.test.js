// security-007 pin — Escape dismisses the Open Incident
// form and the advisory Actions overlay. Pristine
// behaviour: neither panel carries dialog semantics, so
// the shared overlay contract never sees them.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const ops = readFileSync(new URL('../../concord-frontend/components/security/SecurityOpsPanel.tsx', import.meta.url), 'utf8');
const menu = readFileSync(new URL('../../concord-frontend/components/security/AdvisoryActionMenu.tsx', import.meta.url), 'utf8');

test('incident editor joins the overlay contract', () => {
  assert.match(ops, /role="dialog" aria-modal="true" aria-label=\{`\$\{editingId \? 'Edit' : 'New'\} \$\{currentType\}`\}/);
  assert.match(ops, /aria-label="Close"><X className="w-5 h-5" \/>/);
});

test('advisory Actions overlay joins the overlay contract', () => {
  assert.match(menu, /role="dialog"\s*\n\s*aria-modal="true"\s*\n\s*aria-label="Advisory actions"/);
  assert.match(menu, /aria-label="Close"/);
});
