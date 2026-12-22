// FIX-achievements-005 pin: the list showed 41 cards while the header
// advertised 44 in the catalog, and the muted tier-label (4.14:1) and
// card description (4.38:1) sat below AA (Review 3 SPLIT, live
// 708345fb0c, run 2026-12-05 16:40–16:44 ET). Live re-measurement on the
// current build confirmed both legs: 41 cards with the header reading
// '1 / 41 earned · 44 total in catalog', and a locked card's tier label
// at 4.44:1. The cure lists all 44 (unearned hidden ones as locked
// mystery placeholders) and lifts both texts to slate-300.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(
  path.join(root, "concord-frontend/app/lenses/achievements/page.tsx"),
  "utf8",
);
const card = readFileSync(
  path.join(root, "concord-frontend/components/achievements/AchievementCard.tsx"),
  "utf8",
);

test("all 44 catalog entries list — none dropped for being hidden", () => {
  assert.doesNotMatch(page, /catalog\.filter\(\(a\) => earnedIds\.has\(a\.id\) \|\| !a\.hidden\)/);
  assert.match(page, /catalog\.map\(\(a\) =>/);
  assert.match(page, /earnedIds\.has\(a\.id\) \|\| !a\.hidden/);
});

test("an unearned hidden entry renders as a mystery placeholder", () => {
  assert.match(page, /title: 'Hidden achievement'/);
  assert.match(page, /description: 'Keep playing to reveal it\.'/);
  assert.match(page, /icon: 'Lock'/);
  assert.match(page, /rewardSparks: 0/);
  assert.match(page, /rewardTitle: null/);
});

test("the mystery placeholder reveals no real title, description, or reward", () => {
  // The placeholder object carries only the generic strings and zeroed
  // rewards — the real catalog entry's fields are never passed through.
  const start = page.indexOf("FIX-achievements-005");
  const body = page.slice(start, page.indexOf(");", page.indexOf("catalog.map", start)));
  assert.doesNotMatch(body, /a\.title|a\.description|a\.rewardSparks|a\.rewardTitle/);
});

test("the tier label and description meet AA on locked cards", () => {
  // slate-400 at the locked card's opacity-80 measured 4.44:1 (tier) and
  // 4.38:1 (description) — below AA. slate-300 computes to ~7.6:1 locked
  // and ~11:1 earned, on the same card backgrounds.
  assert.match(card, /uppercase tracking-wider text-slate-300/);
  assert.match(card, /<p className="mt-0\.5 text-\[11px\] text-slate-300">\{a\.description\}<\/p>/);
  assert.doesNotMatch(card, /tracking-wider text-slate-400/);
  assert.doesNotMatch(card, /text-\[11px\] text-slate-400/);
});
