// mail-006 pin — the mail empty state must name the active constraint:
// an active search and the Starred view get their own empty text, not
// the generic line. Pristine behaviour: search falls to the generic
// "matches this filter or search" text and an empty Starred view
// reads "No mail yet".
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/mail/MailFolderPanel.tsx', import.meta.url), 'utf8');

test('empty state names search and starred constraints', () => {
  assert.match(src, /No mail matches "\$\{query\.trim\(\)\}" — try another search\./, 'search-aware empty text');
  assert.match(src, /inboxView === 'starred'[\s\S]*?'No starred mail'/, 'starred-aware empty title');
  assert.match(src, /Star a message and it will appear here\./, 'starred-aware empty description');
});
