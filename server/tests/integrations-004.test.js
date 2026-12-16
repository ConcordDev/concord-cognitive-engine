// FIX-integrations-004 pin: the integrations lens must theme its stat cards
// and tooling panel from the lattice theme tokens, not a hard-coded dark
// surface. B4's filing: in Light theme the stat cards and tooling panel stay
// black (bg-[#111] + border-white/10 + a text-white heading) — dark-on-dark.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PAGE = path.join(here, "..", "..", "concord-frontend", "app", "lenses", "integrations", "page.tsx");
const page = fs.readFileSync(PAGE, "utf8");

describe("integrations-004: stat cards and tooling panel follow the theme", () => {
  test("no hard-coded dark surface remains on the lens page", () => {
    assert.ok(!page.includes("bg-[#111]"), "bg-[#111] hard-codes a black surface in both themes");
    assert.ok(!page.includes("border-white/10"), "border-white/10 is invisible on a light surface");
  });

  test("the four stat cards use the lattice surface token", () => {
    const cards = page.match(/bg-lattice-surface p-4 flex items-center gap-3/g) || [];
    assert.equal(cards.length, 4, `expected 4 themed stat cards, found ${cards.length}`);
    for (const label of ["Linked apps", "OAuth-authorized", "Active workflows", "Webhooks"]) {
      assert.ok(page.includes(label), `stat card ${label} must still render`);
    }
  });

  test("the tooling section uses the lattice surface and no forced-white heading", () => {
    assert.ok(/<section className="rounded-2xl border border-lattice-border bg-lattice-surface p-4">/.test(page),
      "the Integration tooling section must use the lattice surface token");
    assert.ok(!page.includes("font-semibold text-white"), "the tooling heading must inherit the theme text colour");
    assert.ok(page.includes("Integration tooling (external reference)"), "the tooling section must still render");
  });
});
