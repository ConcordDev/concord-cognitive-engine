// FIX-social-016 — a new DM thread kept the synthetic id `new:<userId>`
// forever and never adopted the real conversationId the POST returned.
// The old /messages page that these source pins read is now a redirect
// into the Messages lens (PR 3323); the same legs live in TubeDesk.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const desk = readFileSync(join(root, "concord-frontend/components/message/tube/TubeDesk.tsx"), "utf8");

test("a first message goes to the picked person and the thread adopts the real conversationId", () => {
  assert.match(desk, /api\.post\('\/api\/social\/dm', \{ toUserId: userId, content: text \}/);
  assert.match(desk, /const convId = r\.data\?\.message\?\.conversationId;/);
  assert.match(desk, /if \(convId\) await onSent\(convId\);/);
});

test("the old standalone page no longer holds any thread logic", () => {
  const old = readFileSync(join(root, "concord-frontend/app/messages/page.tsx"), "utf8");
  assert.match(old, /redirect\('\/lenses\/message'\)/);
});
