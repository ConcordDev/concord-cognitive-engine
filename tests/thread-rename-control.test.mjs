// FIX-thread-001 pin: an own thread must carry a rename control whose
// change persists. Review 3's FAILING (live 7b05948273, dossier 5286)
// found ThreadMapPanel rows showing title + Delete only, with no
// rename/edit control. The cure adds a per-row Rename control that calls
// the useLensData update mutation (PUT /api/lens/thread/:id, { title }).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(root, "concord-frontend/components/thread/ThreadMapPanel.tsx"),
  "utf8",
);

test("each thread row carries a Rename control", () => {
  assert.match(panel, /aria-label="Rename thread"/);
  assert.match(panel, /title="Rename thread"/);
  assert.match(panel, /<Pencil className="w-3\.5 h-3\.5" \/>/);
});

test("the panel destructures update from useLensData and renames through it", () => {
  assert.match(panel, /update: updateThread,/);
  assert.match(panel, /await updateThread\(id, \{ title \}\)/);
});

test("renaming opens an inline editor that saves on submit and cancels on Escape", () => {
  assert.match(panel, /renamingThreadId === thread\.id/);
  assert.match(panel, /aria-label="Rename thread"/);
  assert.match(panel, /onSubmit=\{.*void handleRenameThread\(thread\.id\)/);
  assert.match(panel, /if \(e\.key === 'Escape'\)/);
  assert.match(panel, />Save</);
  assert.match(panel, />Cancel</);
});

test("blank or unchanged titles never reach the update call", () => {
  assert.match(panel, /if \(!title \|\| title === current\) \{ setRenamingThreadId\(null\); return; \}/);
});
