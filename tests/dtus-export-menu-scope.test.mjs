// FIX-dtus-001 pin: the DTUs lens Export menu stated 'DTU vault records
// are not included' while the export already carries the caller's vault
// DTUs through the library leg in lens-export.js (MST-W1-23) — the B2
// live walk, 2026-12-08 17:21–17:27 EST, downloaded 77 items in both
// formats. The menu note predates the leg and is false as of it. The
// cure corrects the note to the true scope. The library leg's live
// behaviour was also exercised end to end in the stub-macro harness
// (harness.mjs): the caller's DTUs return, another user's and a
// system-owned row do not.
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

function dtusBranch() {
  const start = menu.indexOf("domain === 'dtus'");
  assert.notEqual(start, -1, "no dtus menu branch");
  // The branch ends where the next branch opens: a line reading
  // `      : ` at the same indent (the fallback `      : [` on the base
  // the pin was written against; on current main a forum branch shipped
  // in #3126 sits between the dtus branch and the fallback, so the
  // terminator is any branch opener at this indent).
  const end = menu.indexOf("\n      : ", start);
  assert.notEqual(end, -1);
  return menu.slice(start, end);
}

test("the dtus menu no longer claims vault records are excluded", () => {
  const branch = dtusBranch();
  // The comment quotes the old wording (in single quotes) — the assertion
  // is on the desc values the user actually reads, not the comment.
  const descs = [...branch.matchAll(/desc: '([^']+)'/g)].map((m) => m[1]);
  assert.equal(descs.length, 2, "expected the two dtus descs");
  for (const d of descs) {
    assert.doesNotMatch(d, /not included/);
    assert.doesNotMatch(d, /Saved lens items only/);
  }
});

test("the dtus menu states the export carries the caller's vault records", () => {
  const branch = dtusBranch();
  assert.match(branch, /Your DTU vault records and saved lens items/);
  assert.match(branch, /One row per vault record and saved item/);
});

test("the comment records the library leg that carries the vault", () => {
  const branch = dtusBranch();
  assert.match(branch, /library leg/);
  assert.match(branch, /MST-W1-23/);
  assert.match(branch, /owner-only/);
});

test("the other menu branches are untouched", () => {
  assert.match(menu, /Saved models and the current study/);
  assert.match(menu, /Full DTU bundle/);
  assert.match(menu, /Tabular data/);
});
