// FIX-social-016 — a new DM thread kept the synthetic id
// `new:<userId>` forever: the header fell back to 'New Conversation'
// + '?' (the picked user was discarded), the messages query fetched
// /api/social/dm/new:<userId> and 404-polled every 10s, and the send
// never adopted the real conversationId the POST returned. Source
// pins for the three legs of the fix in app/messages/page.tsx.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const page = readFileSync(join(root, "concord-frontend/app/messages/page.tsx"), "utf8");

test("the picked recipient is kept and the header renders from it on a new thread", () => {
  assert.match(page, /const \[newRecipient, setNewRecipient\] = useState<UserSearchResult \| null>\(null\);/);
  assert.match(page, /setNewRecipient\(user\);/);
  assert.match(page, /const headerParticipant = activeConversation/);
  assert.match(page, /participantName: newRecipient\.displayName \|\| newRecipient\.username/);
  assert.match(page, /\{headerParticipant\?\.participantName \|\| 'New Conversation'\}/);
});

test("the messages query never fetches a synthetic new: id", () => {
  assert.match(page, /enabled: !!activeConversationId && !activeConversationId\.startsWith\('new:'\),/);
});

test("a successful first send adopts the real conversationId", () => {
  assert.match(page, /onSuccess: \(data\) => \{/);
  assert.match(page, /message\?\.conversationId/);
  assert.match(page, /if \(realId && activeConversationId\?\.startsWith\('new:'\)\) \{\s*setActiveConversationId\(realId\);/);
});
