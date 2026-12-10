// FIX-sports-003 pin: the junk title '{bad' created a match in both
// methods, and Save score with blank or -1 scores closed silently with
// no refusal message (Review 3 SPLIT, dossier 7064, live 95687a6b, run
// 2026-12-06 04:25–04:28 ET). The working legs stand: empty Add match
// submit is disabled, and -1 create scores are refused in words
// (scorePair parses -1 to null and the create handler's junk-score
// branch errors on blank-with-typed-content). The gaps: handleCreate
// checked only that the title was non-empty, saveScore had no
// blank-with-typed-content branch (so -1/-1 fell through to a 0–0
// update and closed the editor), and the edit path had the same
// junk-title gap as create. The cure: a shared title check (must start
// with a letter or digit, refused in words) in create and edit, and
// the create handler's junk-score refusal mirrored into saveScore.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(
  path.join(root, "concord-frontend/components/sports/SportsMatchesPanel.tsx"),
  "utf8",
);

test("a title must start with a letter or digit", () => {
  assert.match(panel, /const titleStartsValid = \(title: string\): boolean => \/\^\[\\p\{L\}\\p\{N\}\]\/u\.test\(title\);/);
});

test("create refuses a junk title in words", () => {
  const start = panel.indexOf("const handleCreate");
  assert.notEqual(start, -1);
  const body = panel.slice(start, panel.indexOf("const saveScore", start));
  assert.match(body, /if \(!titleStartsValid\(newGame\.title\.trim\(\)\)\) \{/);
  assert.match(body, /Titles start with a letter or number/);
});

test("saveScore refuses blank-with-typed-content in words, like create", () => {
  const start = panel.indexOf("const saveScore");
  assert.notEqual(start, -1);
  const body = panel.slice(start, panel.indexOf("FIX-sports-002", start));
  assert.match(body, /if \(pair\.kind === 'blank' && \(draftHome\.trim\(\) \|\| draftAway\.trim\(\)\)\) \{/);
  assert.match(body, /Scores must be whole numbers of 0 or more/);
});

test("the edit path refuses a junk title too", () => {
  const start = panel.indexOf("const saveDetails");
  assert.notEqual(start, -1);
  const body = panel.slice(start, panel.indexOf("if (isError)", start));
  assert.match(body, /if \(!titleStartsValid\(title\)\) \{/);
  assert.match(body, /Titles start with a letter or number/);
});
