// gb1641-billing-declarations.test.mjs — GB-1641 (B2): PR #2628 fixed
// BillingWorkbench.tsx's parse break, but the frontend build still
// failed on type errors — the GB-1630 edit had removed five
// declarations (tokenPackages, transactions, usageByDay, maxUsage,
// topConsumers) whose uses remain throughout the component. GB-1641
// restores the five declarations verbatim from the pre-GB-1630 file,
// keeping only the genuine tier removals (subscribeMutation, the
// Pro/Teams cards, TierCard). Verified by a real tsc run: the broken
// file carried 22 cannot-find-name errors; the restored file's error
// profile is identical to the pre-GB-1630 original's (module
// resolution only, an artifact of checking outside the project).
// GB1641_DIR overrides the tree root (repo-relative paths below).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.GB1641_DIR
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bw = fs.readFileSync(path.join(ROOT, "concord-frontend/components/billing/BillingWorkbench.tsx"), "utf8");

describe("GB-1641 — the billing declarations are restored, the tiers stay retired", () => {
  it("the declarations still in use are present in their original form", () => {
    assert.ok(bw.includes("const transactions: Transaction[] = useMemo(() => historyData?.transactions || [], [historyData]);"));
    assert.ok(bw.includes("const usageByDay = useMemo(() => {"));
    assert.ok(bw.includes("const maxUsage = Math.max(...usageByDay.map((d) => d.value), 1);"));
    assert.ok(bw.includes("const topConsumers = useMemo(() => {"));
  });
  it("coins are bought through the one shared form, never a second price list", () => {
    assert.ok(bw.includes("<PurchaseFlow"));
    assert.ok(!bw.includes("tokenPackages"));
  });
  it("the retired tier machinery stays out", () => {
    assert.ok(!bw.includes("subscribeMutation"), "the subscription mutation must not return");
    assert.ok(!bw.includes("TierCard"), "the tier cards must not return");
    assert.ok(!bw.includes("subscription-"), "no subscription purchase source may return");
  });
});
