// FIX-vote-001 pin: the creator's own poll had no edit control — Review 3's
// SPLIT (live GB-1842) found the Edit leg FAILING in both methods while the
// Delete leg WORKED (StickyDeleteConfirm with inline 'Confirm delete?').
// The cure adds an Edit control for the creator's own poll backed by a new
// server poll-update macro. Only title + description are editable: method,
// options, quorum and deadline are set at creation and must not change once
// ballots may exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(
    root,
    "concord-frontend/components/vote/GovernanceWorkbench.tsx",
  ),
  "utf8",
);
const server = readFileSync(
  path.join(root, "server/domains/vote.js"),
  "utf8",
);

test("an Edit control exists for the creator's own poll, next to Delete", () => {
  assert.match(panel, /aria-label=\{`Edit poll \$\{poll\.title\}`\}/);
  // Gated on the same ownership check as Delete: the button lives inside
  // the `mine` block of the detail pane header.
  const mineBlock = panel.slice(panel.indexOf("const mine ="));
  assert.match(mineBlock, /aria-label=\{`Edit poll \$\{poll\.title\}`\}/);
  // Delete is the StickyDeleteConfirm arm control, so its name lives in
  // armAriaLabel, not aria-label.
  assert.match(panel, /armAriaLabel=\{`Delete poll \$\{poll\.title\}`\}/);
});

test("the edit flow calls poll-update with title and description only", () => {
  assert.match(panel, /lensRun\('vote', 'poll-update', \{/);
  assert.match(panel, /pollId: poll\.id,/);
  assert.match(panel, /title: title\.trim\(\),/);
  assert.doesNotMatch(panel, /poll-update[\s\S]{0,400}method:/);
  assert.doesNotMatch(panel, /poll-update[\s\S]{0,400}options:/);
});

test("the edit dialog reuses the New Poll modal shape with edit-scoped fields", () => {
  assert.match(panel, /function EditPollModal/);
  assert.match(panel, /fixed inset-0 z-50 flex items-center justify-center bg-black\/60 backdrop-blur-sm/);
  assert.match(panel, /Method, options, quorum and deadline are set at creation/);
});

test("server registers poll-update, owner-only, title + description only", () => {
  assert.match(server, /registerLensAction\("vote", "poll-update"/);
  assert.match(server, /only the poll owner can edit it/);
  assert.match(server, /poll\.title = title;/);
  assert.match(server, /if \(params\.description != null\) poll\.description = String\(params\.description\);/);
  // Bound to the handler body only: later macros (cast-ballot etc.) read
  // poll.method with ===, which is not an assignment.
  const start = server.indexOf('registerLensAction("vote", "poll-update"');
  const end = server.indexOf('registerLensAction', start + 1);
  const update = server.slice(start, end);
  assert.doesNotMatch(update, /poll\.method\s*=/);
  assert.doesNotMatch(update, /poll\.options\s*=/);
  assert.doesNotMatch(update, /poll\.quorum\s*=/);
  assert.doesNotMatch(update, /poll\.deadline\s*=/);
});

test("server poll-update validates like poll-create", () => {
  const update = server.slice(server.indexOf('"poll-update"'));
  assert.match(update, /if \(!title\) return \{ ok: false, error: "poll title required" \};/);
  assert.match(update, /description must be 2,000 characters or fewer/);
  assert.match(update, /saveVoteState\(\);/);
});
