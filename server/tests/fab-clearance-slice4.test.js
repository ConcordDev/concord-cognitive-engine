// FIX-meta-008 / FIX-timeline-005 / FIX-eco-009 — the three lenses'
// hand-rolled CTA pills carried the pre-H6a placement
// `fixed bottom-8 right-8 z-30`, which puts the pill's right end under
// the shell Help launcher and its bottom edge in the mobile bottom
// nav's band. The fix applies the fleet's H6a form (cf.
// concord-frontend/tests/mobile-fab-h6a.test.ts, FIX-agents-007):
// below md the pill sits above the nav and left of Help; from md up it
// keeps the desktop placement. Source pins, one per lens.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MOBILE = "fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] right-[4.75rem] z-30";
const DESKTOP = "md:bottom-8 md:right-8";
const OLD = "fixed bottom-8 right-8 z-30";

for (const [lens, label] of [["meta", "Refresh inventory"], ["timeline", "New post"], ["eco", "Log a sighting"]]) {
  test(`FIX slice4 FAB clearance: ${lens} ("${label}") clears Help and the bottom nav on phones`, () => {
    const src = readFileSync(join(root, `concord-frontend/app/lenses/${lens}/page.tsx`), "utf8");
    assert.ok(src.includes(label), `${lens} CTA still present`);
    assert.ok(src.includes(MOBILE), `${lens} CTA carries the H6a mobile placement`);
    assert.ok(src.includes(DESKTOP), `${lens} CTA keeps the desktop placement from md up`);
    assert.ok(!src.includes(OLD), `${lens} CTA no longer carries the bare bottom-8 right-8 placement`);
  });
}
