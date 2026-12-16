// FIX-world-observatory-005 pin: the world slug was filed at 2.67:1 and
// a mini-stat label at 3.69:1 (Review 3 FAILING, dossier 5949, live
// 708345fb0c, run 2026-12-05 17:41–17:44 ET). Live re-measure on the
// current build (Tester, 2026-12-07 23:58 ET) sampled the slug at
// 7.11:1 and the stat label at 4.54:1 — both passing, the label by
// 0.04 — so the filed numbers do not reproduce, but the 8px slate-400
// label samples far darker than its authored color and the leg is
// fragile under any sampling. The cure lifts both texts to slate-300
// (12.28:1 and 12.65:1 on the sampled backgrounds), keeping both AA
// under any sampling. The header leg (filed '32px') is not built: the
// header is the shared NorthStarFrame h1 (28px mobile / 48px desktop,
// live measured ~48px), no 32px text exists in the lens, and any size
// change there is a shared-frame product call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(
  path.join(root, "concord-frontend/app/lenses/world-observatory/page.tsx"),
  "utf8",
);

test("the world slug is slate-300, not slate-400", () => {
  assert.match(page, /<p className="truncate font-mono text-\[10px\] text-slate-300">\{w\.worldId\}<\/p>/);
});

test("the mini-stat label is slate-300, not slate-400", () => {
  assert.match(page, /<span className="text-\[8px\] uppercase tracking-wide text-slate-300">\{label\}<\/span>/);
});

test("the stat value stays bright slate-100", () => {
  assert.match(page, /<span className="font-mono text-\[11px\] font-semibold text-slate-100">\{value\}<\/span>/);
});

test("the cure names the ticket and the live re-measure", () => {
  assert.match(page, /FIX-world-observatory-005/);
  assert.match(page, /live re-measure 7\.11:1/);
  assert.match(page, /live re-measure 4\.54:1/);
});
