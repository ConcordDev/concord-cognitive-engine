// gb1637-billing-parse-repair.test.mjs — GB-1637 desk fixes (B2):
// (1) BillingWorkbench.tsx did not parse on main — the GB-1630 edit
// removed the head of a useMemo (whose result nothing referenced; the
// transaction breakdown computes its own map inline) and left its
// tail behind: an orphaned `return Array.from(map.entries()) ... },
// [transactions]);` that failed every frontend build at 168:4. The
// tail is deleted; nothing referenced the memo. (2) The invariants
// gate test still asserted 13 invariants in its live-repo case after
// GB-1630 retired the three share rows; both count sites now say 10.
// GB1637_DIR overrides the tree root (repo-relative paths below).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.GB1637_DIR
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bw = fs.readFileSync(path.join(ROOT, "concord-frontend/components/billing/BillingWorkbench.tsx"), "utf8");
const gate = fs.readFileSync(path.join(ROOT, "server/tests/verify-economic-invariants-gate.test.js"), "utf8");

describe("GB-1637 — the billing build parses and the invariants count agrees", () => {
  it("no orphaned memo tail: the return never appears without its declaration", () => {
    // GB-1644: the original assertion banned the memo's return string
    // outright, which was right only while the memo was gone. GB-1641
    // restored topConsumers legitimately, so the return is back — the
    // defect shape was never the string itself, it was the return
    // appearing with NO declaration above it. Assert exactly that.
    const ret = bw.indexOf("return Array.from(map.entries())");
    if (ret !== -1) {
      const decl = "const topConsumers = useMemo(() => {";
      assert.equal(bw.split(decl).length - 1, 1, "topConsumers must be declared exactly once");
      assert.ok(bw.indexOf(decl) < ret, "the declaration must precede the return");
    }
    assert.ok(bw.includes("// CSV Export"), "the neighbouring section must survive");
    assert.ok(bw.includes("const purchaseMutation = useMutation({"), "the purchase mutation must survive");
  });
  it("the gate test asserts the post-GB-1630 count in both cases", () => {
    assert.ok(!gate.includes("out.invariants.length, 13"), "a stale 13 assertion remains");
    assert.equal(gate.split("out.invariants.length, 10").length - 1, 2, "both cases must assert 10");
  });
});
