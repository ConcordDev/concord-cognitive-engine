// daily-004 pin — the saved Today journal entry carries a working
// delete control. Pristine behaviour: the entry hook exposes no
// remove and the Journal Entry card renders no delete control.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/daily/DailyTodayPanel.tsx', import.meta.url), 'utf8');

test('saved Today journal entry can be deleted', () => {
  assert.match(src, /remove: removeEntry \} = useLensData\('daily', 'entry'/, 'entry remove wired');
  assert.match(src, /void removeEntry\(entryForDate\.id\)/, 'delete removes the saved entry');
  assert.match(src, /\{entryForDate && \(/, 'control renders for a saved entry');
  assert.match(src, /Delete entry/, 'delete control labelled');
  assert.match(src, /Delete this entry\?/, 'two-step confirm');
});
