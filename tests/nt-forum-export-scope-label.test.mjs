// FIX-NT-forum-export_nothing-006 return-leg pin: Review 3's re-review of
// the #3052 cure found the forum export carries only the PR4 fixture set
// (5 records) while the lens shows 9, silently omitting topics and
// categories, while the dialog labels the JSON 'Full DTU bundle'.
//
// The premise-read answered Review 3's question: the filter IS scoped
// per-lens by design (server/lib/lens-export.js: a provider MUST scope rows
// to its caller; fmExportRows carries only records the caller authored).
// The omitted records are ones the caller can see but did not author —
// correctly excluded. The defect is the label, so the cure is the
// honest-exclusion branch: the forum menu states the scope before the
// click, following the FIX-dtus-001 precedent in the same file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const menu = readFileSync(
  path.join(root, "concord-frontend/components/common/ExportMenu.tsx"),
  "utf8",
);

test("the forum menu states the caller-scoped export honestly", () => {
  assert.match(menu, /domain === 'forum'/);
  assert.match(
    menu,
    /desc: 'Your own records only — records by other people are not included'/,
  );
});

test("the forum branch does not promise a full bundle", () => {
  // The forum branch sits before the default branch, which still carries
  // 'Full DTU bundle' for other lenses — slice up to that first occurrence.
  const start = menu.indexOf("domain === 'forum'");
  assert.notEqual(start, -1);
  const end = menu.indexOf("desc: 'Full DTU bundle'", start);
  assert.notEqual(end, -1);
  // The branch's own comment names the old label for context — strip
  // comment lines before checking the rendered descriptions.
  const forumBranch = menu
    .slice(start, end)
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
  assert.doesNotMatch(forumBranch, /Full DTU bundle/);
  assert.match(
    forumBranch,
    /Your own records only — records by other people are not included/,
  );
});

test("other lenses keep the generic descriptions (dtus-001 test locks this in)", () => {
  // The default branch still carries 'Full DTU bundle' for other lenses;
  // relabelling every lens's export is a product call beyond this leg.
  assert.match(menu, /desc: 'Full DTU bundle'/);
});

test("the forum provider itself is not the defect — no provider change rides here", () => {
  // This cure touches the menu only; the caller-scoped provider stands.
  assert.doesNotMatch(menu, /fmExportRows/);
});
