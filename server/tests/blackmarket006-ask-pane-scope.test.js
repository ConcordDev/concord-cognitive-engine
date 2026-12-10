import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/chat/ChatWorkspacePanel.tsx', import.meta.url), 'utf8');

test('Ask pane does not carry the previous thread into a lens-scoped thread', () => {
  assert.match(src, /if \(!selectedConversation\) \{ setLocalMessages\(\[\]\); setThreadLoading\(false\); return; \}/);
  assert.match(src, /setLocalMessages\(saved\);\n    if \(saved\.length > 0\) \{/);
});
