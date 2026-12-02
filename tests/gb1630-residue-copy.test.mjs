// gb1630-residue-copy.test.mjs — GB-1630 live circle-back residues (B2).
// The deployed build enforced the ruled model everywhere it binds, but
// two display-prose holdouts still stated the superseded numbers:
// (1) WalletCashOutPanel's policy line said "Min 20 CC" while the
// enforced withdrawal minimum is 10 CC (server defaults and both
// withdraw surfaces); (2) BillingWorkbench's "Marketplace Fees"
// explainer listed a 70/20/10 split (creator / referenced DTUs /
// treasury) that matches no ruled model — the fee split the endpoint
// actually serves is 80/10/10 (treasury reserves / operating /
// payroll). Both fixes are prose only; no amounts or fee logic move.
// GB1630R_DIR overrides the tree root (repo-relative paths below).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.GB1630R_DIR
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cash = fs.readFileSync(path.join(ROOT, "concord-frontend/components/wallet/WalletCashOutPanel.tsx"), "utf8");
const bw = fs.readFileSync(path.join(ROOT, "concord-frontend/components/billing/BillingWorkbench.tsx"), "utf8");

describe("GB-1630 residues — display prose states the ruled model", () => {
  it("the cash-out policy line states the enforced 10 CC minimum", () => {
    assert.ok(cash.includes("Min 10 CC on the"), "policy line must state 10 CC");
    assert.ok(!cash.includes("Min 20 CC"), "the superseded 20 CC figure must be gone");
  });
  it("the Marketplace Fees explainer states the served 80/10/10 fee split", () => {
    assert.ok(bw.includes("Of the fees collected, 80% goes to treasury reserves"));
    assert.ok(bw.includes("<li>* 10% goes to operating costs</li>"));
    assert.ok(bw.includes("<li>* 10% goes to payroll</li>"));
    assert.ok(!bw.includes("70% goes to the creator"), "the superseded split must be gone");
    assert.ok(!bw.includes("20% goes to referenced DTUs"), "the superseded split must be gone");
  });
});
