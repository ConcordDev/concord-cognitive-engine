// Pin: FIX-saved-003 — a blank collection name must not be a silent no-op.
// The Saved lens's FoldersSidebar create submit used to `return` on a blank
// name (an earlier partial added a passive role="note" hint, but the submit
// itself still did nothing, and B4's Pair 7 cycle graded it FAILING). The
// completed cure: submitCreate sets a named refusal rendered role="alert"
// at the attempt, clears on input, and the server keeps refusing blank
// names with need_name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const sidebar = readFileSync(
  join(here, "..", "..", "concord-frontend", "components", "saved", "FoldersSidebar.tsx"),
  "utf8",
);
const domain = readFileSync(join(here, "..", "domains", "saved.js"), "utf8");

test("blank create submit produces a named refusal state", () => {
  assert.match(sidebar, /const \[createError, setCreateError\] = useState\(''\)/);
  assert.match(sidebar, /if \(!name\) \{ setCreateError\('Name the collection to create it\.'\); return; \}/);
});

test("the refusal renders as an alert at the attempt, not a passive note", () => {
  assert.match(sidebar, /\{creating && createError && \(/);
  assert.match(sidebar, /role="alert">\{createError\}<\/p>/);
  assert.doesNotMatch(sidebar, /role="note">Name the collection to create it\.<\/p>/);
});

test("typing clears the refusal; the server still refuses blank names", () => {
  assert.match(sidebar, /if \(createError\) setCreateError\(''\)/);
  assert.match(domain, /if \(!name\) return \{ ok: false, error: "need_name" \}/);
});
