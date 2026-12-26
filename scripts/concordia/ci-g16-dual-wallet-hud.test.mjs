import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveDualWallet, walletSpendDecision }
  from "../../server/lib/concordia-dual-wallet-hud.js";
describe("CI-G16 dual wallet HUD", () => {
  it("Sparks spendable, CC record-only, missing honest null", () => {
    const w = deriveDualWallet({ sparks: 120, concordCoinRecord: 5 });
    assert.equal(w.sparks.spendableInWorld, true);
    assert.equal(w.concordCoin.spendableInWorld, false);
    assert.equal(w.concordCoin.recordOnly, true);
    assert.equal(w.legacyCredits, null);
    const missing = deriveDualWallet({});
    assert.equal(missing.sparks.balance, null);
    assert.equal(missing.concordCoin.balance, null);
    assert.match(missing.sparks.balanceReason, /not-loaded/);
    const legacy = deriveDualWallet({ legacyCredits: 777 });
    assert.match(legacy.legacyCredits.note, /not Concord Coin/);
    assert.equal(legacy.legacyCredits.spendableInWorld, false);
  });
  it("CC spend refused pinned ccMoved 0; Sparks decision real", () => {
    const w = deriveDualWallet({ sparks: 50, concordCoinRecord: 9999 });
    for (const currency of ["concord_coin", "cc", "concordia_credits"]) {
      const d = walletSpendDecision(w, { currency, amount: 1 });
      assert.equal(d.ok, false, currency); assert.equal(d.ccMoved, 0);
    }
    assert.equal(walletSpendDecision(w,
      { currency: "sparks", amount: 50 }).ok, true);
    assert.equal(walletSpendDecision(w,
      { currency: "sparks", amount: 51 }).ok, false);
    assert.equal(walletSpendDecision(deriveDualWallet({}),
      { currency: "sparks", amount: 1 }).reason, "sparks-balance-unknown");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomyDualWalletHud, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.dualWalletHud': false/);
  });
});
