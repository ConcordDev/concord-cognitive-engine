'use strict';
/**
 * FIX-classroom-009 — an assignment due date picked as a day with the time
 * left blank was silently dropped (dueAt null, no message): the form used a
 * single datetime-local input, whose value reads '' whenever its time part
 * is unset, so the day never reached the (already correct) compose logic.
 * The fix splits the control into a date input plus an optional time input;
 * the compose step prefers a picked time and otherwise applies the promised
 * 11:59pm default. All assertions fail on the pristine source.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend/components/classroom/ClassroomWorkspace.tsx'), 'utf8');

test('the due control is a date input, not a datetime-local input', () => {
  assert.match(SRC, /id="classroom-assignment-due" name="dueAt" className=\{inputCls\} type="date"/);
  assert.doesNotMatch(SRC, /id="classroom-assignment-due"[^>]*type="datetime-local"/);
});

test('an optional time input rides beside the date input', () => {
  assert.match(SRC, /id="classroom-assignment-due-time" name="dueTime" className=\{inputCls\} type="time"/);
});

test('the compose step prefers a picked time and defaults a bare day to 23:59', () => {
  assert.match(SRC, /dueAt = `\$\{dueRaw\}T\$\{form\.dueTime\}`/);
  assert.match(SRC, /dueAt = `\$\{dueRaw\}T23:59`/);
});
