// FIX-social-016 (remainder) pin — the conversation-list contract.
// The circle-back re-walk (2026-12-01) proved the shipped adoption
// leg worked but the sidebar stayed empty and the header reverted:
// the page read the signed-in id from the wrong level of the
// /api/auth/me response (the user object is nested), so the list
// query never enabled; and the endpoint's row shape never matched
// the page's row shape. These pins hold the repaired contract.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const page = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'app', 'messages', 'page.tsx'),
  'utf8'
);
const layer = fs.readFileSync(path.join(__dirname, '..', 'emergent', 'social-layer.js'), 'utf8');

test('the page reads the nested user id from /api/auth/me', () => {
  assert.ok(
    page.includes('userData?.user?.id'),
    'currentUserId resolves from the nested user object'
  );
});

test('the list query normalizes endpoint rows into the page row shape', () => {
  assert.ok(page.includes('id: c.conversationId'), 'conversationId maps to id');
  assert.ok(page.includes('participantId: c.otherUserId'), 'otherUserId maps to participantId');
  assert.ok(
    page.includes('lastMessage: c.lastMessage?.content'),
    'the lastMessage object maps to its content string'
  );
});

test('the endpoint includes the other participant display name', () => {
  const start = layer.indexOf('export function getConversations');
  assert.ok(start >= 0, 'getConversations exists');
  const section = layer.slice(start, start + 2200);
  assert.ok(section.includes('otherDisplayName'), 'conversation rows carry otherDisplayName');
});
