// server/tests/conkay-bom.test.js
// ConKay Phase 2 lane C — BOM bridge/procurement pins.
// Hand-checked math is spelled out per case; no live calls, no STATE.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeMpn, unifyBom, planShortages, buildRfq, buildMarketplaceCart,
  attemptCheckout, scoreSuppliers, bomRevisionReceipt, verifyBomReceipt,
} from "../lib/conkay/bom/index.js";

describe("MPN/SKU identity normalization", () => {
  it("case/space/hyphen/underscore-insensitive, significant punctuation kept", () => {
    assert.equal(normalizeMpn(" abc-123_x "), "ABC123X");
    assert.equal(normalizeMpn("ABC 123 X"), "ABC123X");
    assert.notEqual(normalizeMpn("RC0603FR-0710KL"), normalizeMpn("RC0603FR.0710KL"));
    assert.equal(normalizeMpn(""), null);
    assert.equal(normalizeMpn(null), null);
  });
});

describe("unify three BOM sources", () => {
  it("dedupes/merges same MPN across ERP + ops (sum mode), scrap + buildQty applied", () => {
    // ERP: 3/unit. Ops: 4/unit at 25% scrap = 5 effective. buildQty 2.
    // Merged per-unit effective 3 + 5 = 8; x2 builds = 16. Raw (3+4)x2 = 14.
    const r = unifyBom([
      { kind: "erp", data: { lines: [{ partNumber: "CK-BRACKET-1", mpn: "abc-123", name: "Bracket", qty: 3, uom: "EA", material: "aluminum_6061", revision: "B", unitCostUsd: 2.5, vendorName: "Acme", leadTimeDays: 7 }] } },
      { kind: "ops", data: [{ component: "BRK-01", mpn: "ABC 123", quantity: 4, unit: "ea", scrapPct: 25, unitCost: 2.5, material: "aluminum_6061", revision: "B" }] },
    ], { buildQty: 2 });
    assert.equal(r.ok, true, r.errors.join("; "));
    assert.equal(r.lines.length, 1);
    const [l] = r.lines;
    assert.equal(l.quantity, 16);
    assert.equal(l.rawQuantity, 14);
    assert.equal(l.extendedCostUsd, 40); // 16 x $2.50
    assert.deepEqual(l.sources.map((s) => s.source), ["erp", "ops"]);
    assert.equal(l.supplier.name, "Acme");
    assert.equal(r.rollup.costComplete, true);
  });

  it("realization CSV rows aggregate; 'not computed' cost stays unpriced, never $0", () => {
    const csv = [
      "id,name,kind,parent,material,mass_kg,material_cost_usd,notes",
      "n1,Bolt M6,Bolt,frame,steel,0.0100,0.20,",
      "n2,Bolt M6,Bolt,frame,steel,0.0100,0.20,",
      "n3,Panel,Plate,frame,aluminum_6061,1.2000,not computed,cost not computed: no rate",
    ].join("\n");
    const r = unifyBom([{ kind: "realization", data: csv }]);
    assert.equal(r.ok, true, r.errors.join("; "));
    assert.equal(r.lines.length, 2);
    const bolt = r.lines.find((l) => l.name === "Bolt M6");
    assert.equal(bolt.quantity, 2);
    assert.equal(bolt.extendedCostUsd, 0.4);
    const panel = r.lines.find((l) => l.name === "Panel");
    assert.equal(panel.unitCostUsd, null);
    assert.equal(panel.extendedCostUsd, null);
    assert.equal(r.rollup.unpricedLines, 1);
    assert.equal(r.rollup.costComplete, false);
    assert.equal(r.rollup.extendedCostUsd, 0.4); // priced lines only, labelled partial
  });

  it("reconcile mode: alternate views of one design do not double-count; disagreement flagged", () => {
    const r = unifyBom([
      { kind: "erp", data: { lines: [{ partNumber: "CK-1", mpn: "XYZ-9", name: "Motor", qty: 2, uom: "EA", material: "steel", revision: "A", unitCostUsd: 50 }] } },
      { kind: "ops", data: [{ component: "MTR-1", mpn: "xyz9", quantity: 3, unit: "ea", unitCost: 50, material: "steel", revision: "A" }] },
    ], { mergeMode: "reconcile" });
    assert.equal(r.lines.length, 1);
    assert.equal(r.lines[0].quantity, 3); // largest stands, not 2+3=5
    assert.ok(r.lines[0].conflicts.some((c) => c.type === "quantity_conflict"));
  });

  it("invalid quantity is an error, not a silent line", () => {
    const r = unifyBom([{ kind: "ops", data: [{ component: "X", quantity: 0 }] }]);
    assert.equal(r.ok, false);
    assert.equal(r.lines.length, 0);
    assert.match(r.errors[0], /quantity/);
  });
});

describe("identity conflicts", () => {
  it("same SKU, different spec: kept separate, both flagged, blocked from procurement", () => {
    const r = unifyBom([
      { kind: "ops", data: [
        { component: "PLATE-1", quantity: 2, unit: "ea", material: "steel", revision: "A" },
        { component: "plate 1", quantity: 1, unit: "ea", material: "aluminum_6061", revision: "A" },
      ] },
    ]);
    assert.equal(r.lines.length, 2);
    assert.ok(r.lines.every((l) => l.conflicts.some((c) => c.type === "spec_conflict")));
    const plan = planShortages(r.lines, {});
    assert.equal(plan.shortages.length, 0);
    assert.equal(plan.blocked.length, 2);
  });

  it("same SKU claimed by two MPNs is an identity conflict", () => {
    const r = unifyBom([
      { kind: "erp", data: { lines: [
        { partNumber: "CK-9", mpn: "AAA-1", name: "Sensor", qty: 1, uom: "EA", material: "abs", revision: "A" },
        { partNumber: "CK-9", mpn: "BBB-2", name: "Sensor", qty: 1, uom: "EA", material: "abs", revision: "A" },
      ] } },
    ]);
    assert.equal(r.lines.length, 2);
    assert.ok(r.lines.every((l) => l.conflicts.some((c) => c.type === "identity_conflict")));
  });

  it("same MPN, different revision: spec conflict, no merge", () => {
    const r = unifyBom([
      { kind: "erp", data: { lines: [
        { partNumber: "CK-2", mpn: "M-1", name: "Gear", qty: 1, uom: "EA", material: "steel", revision: "A" },
        { partNumber: "CK-3", mpn: "m1", name: "Gear", qty: 1, uom: "EA", material: "steel", revision: "B" },
      ] } },
    ]);
    assert.equal(r.lines.length, 2);
    assert.ok(r.lines.every((l) => l.conflicts.some((c) => c.type === "spec_conflict")));
  });
});

describe("MRP shortage math (hand-checked)", () => {
  it("gross + safety − available − on-order, pack rounding, order-by from lead time", () => {
    // Per unit 2, scrap 10% -> 2.2; buildQty 10 -> gross 22.
    // Stock: onHand 5, allocated 1 -> available 4. Safety stock 2.
    // Open PO: 10 ordered, 4 received -> onOrder 6. Closed PO ignored.
    // Net = 22 + 2 − 4 − 6 = 14. Pack 5 -> orderQty 15.
    // Lead 7d (BOM line), needBy 2027-01-20 -> orderBy 2027-01-13.
    const { lines } = unifyBom([
      { kind: "erp", data: { lines: [{ partNumber: "CK-B1", mpn: "ABC-123", name: "Bracket", qty: 2, uom: "EA", material: "aluminum_6061", revision: "B", scrapPct: 10, unitCostUsd: 2.5, leadTimeDays: 7, vendorName: "Acme" }] } },
    ], { buildQty: 10 });
    const plan = planShortages(lines, {
      stock: [{ sku: "CK-B1", onHand: 5, allocated: 1, safetyStock: 2, packSize: 5, unitCost: 2.5 }],
      purchaseOrders: [
        { sku: "CK-B1", quantity: 10, receivedQty: 4, stage: "open", supplier: "Acme" },
        { sku: "CK-B1", quantity: 100, receivedQty: 0, stage: "closed" },
      ],
      needBy: "2027-01-20",
      now: Date.parse("2027-01-01T00:00:00Z"),
    });
    assert.equal(plan.shortages.length, 1);
    const [s] = plan.shortages;
    assert.equal(s.gross, 22);
    assert.equal(s.available, 4);
    assert.equal(s.onOrder, 6);
    assert.equal(s.net, 14);
    assert.equal(s.orderQty, 15);
    assert.equal(s.extendedCostUsd, 37.5); // 15 x $2.50
    assert.equal(s.leadTimeDays, 7);
    assert.equal(s.leadTimeSource, "bom_line");
    assert.equal(s.orderBy, "2027-01-13");
    assert.equal(s.late, false);
  });

  it("covered line produces no shortage; assumed lead time is labelled; late flagged", () => {
    const { lines } = unifyBom([
      { kind: "ops", data: [
        { component: "IN-STOCK", quantity: 3, unit: "ea" },
        { component: "LATE-1", quantity: 5, unit: "ea" },
      ] },
    ]);
    const plan = planShortages(lines, {
      stock: [{ sku: "IN-STOCK", onHand: 10, allocated: 0 }],
      needBy: "2027-01-10",
      now: Date.parse("2027-01-09T00:00:00Z"),
    });
    assert.equal(plan.covered.length, 1);
    assert.equal(plan.covered[0].sku, "IN-STOCK");
    assert.equal(plan.shortages.length, 1);
    const [s] = plan.shortages;
    assert.equal(s.net, 5);
    assert.equal(s.leadTimeDays, 14);
    assert.match(s.leadTimeSource, /assumed/);
    assert.equal(s.orderBy, "2026-12-27"); // 2027-01-10 − 14d
    assert.equal(s.late, true);
    assert.equal(s.expediteDays, 13); // Jan 9 − Dec 27
  });

  it("min order qty floors the order quantity", () => {
    const { lines } = unifyBom([{ kind: "ops", data: [{ component: "SCREW", quantity: 2, unit: "ea" }] }]);
    const plan = planShortages(lines, { stock: [{ sku: "SCREW", onHand: 0, allocated: 0, minOrderQty: 100 }] });
    assert.equal(plan.shortages[0].net, 2);
    assert.equal(plan.shortages[0].orderQty, 100);
  });
});

describe("RFQ / cart shapes + money gate", () => {
  const shortages = () => {
    const { lines } = unifyBom([
      { kind: "erp", data: { lines: [
        { partNumber: "CK-B1", mpn: "ABC-123", name: "Bracket", qty: 4, uom: "EA", material: "aluminum_6061", revision: "B", unitCostUsd: 2.5, vendorName: "Acme" },
        { partNumber: "CK-Z9", name: "Custom housing", qty: 1, uom: "EA", material: "abs", revision: "A" },
      ] } },
    ]);
    return planShortages(lines, {}).shortages;
  };

  it("RFQ groups by supplier, unpriced target stays null, quote allowed money-off", () => {
    const rfq = buildRfq(shortages(), { rfqId: "rfq-1" });
    assert.equal(rfq.quoteOnly, true);
    assert.equal(rfq.lineCount, 2);
    const acme = rfq.groups.find((g) => g.supplier?.name === "Acme");
    assert.equal(acme.lines[0].qty, 4);
    assert.equal(acme.lines[0].targetUnitPriceUsd, 2.5);
    const unassigned = rfq.groups.find((g) => g.supplier === null);
    assert.equal(unassigned.lines[0].targetUnitPriceUsd, null);
    assert.match(rfq.supplierScoring.label, /supplierScore/);
    const decision = attemptCheckout(rfq, { env: {} });
    assert.equal(decision.ok, true);
    assert.equal(decision.kind, "quote");
    assert.equal(decision.settled, false);
  });

  it("cart matches real listings only; unmatched shortage falls back to RFQ lines", () => {
    const cart = buildMarketplaceCart(shortages(), [
      { id: "lst-1", sellerId: "seller-1", title: "Bracket ABC123", priceUsd: 3, shippingCostUsd: 0.5, mpn: "abc123", status: "published" },
      { id: "lst-2", sellerId: "seller-2", title: "Draft housing", priceUsd: 9, sku: "CK-Z9", status: "draft" },
    ]);
    assert.deepEqual(cart.cartAddParams, [{ sellerId: "seller-1", listingId: "lst-1", qty: 4 }]);
    assert.equal(cart.totalUsd, 14); // 4 x ($3.00 + $0.50)
    assert.equal(cart.rfqLines.length, 1);
    assert.equal(cart.rfqLines[0].sku, "CK-Z9");
  });

  it("paid checkout refused money_off; allowed (shape only) when money live", () => {
    const cart = buildMarketplaceCart(shortages(), [
      { id: "lst-1", sellerId: "seller-1", title: "Bracket", priceUsd: 3, shippingCostUsd: 0, mpn: "ABC-123", status: "published" },
    ]);
    const off = attemptCheckout(cart, { env: {} });
    assert.equal(off.ok, false);
    assert.equal(off.error, "money_off");
    assert.equal(off.totalUsd, 12);
    assert.equal(off.settled, false);
    // "true" is not the switch — only exact "1" turns money on.
    assert.equal(attemptCheckout(cart, { env: { CONCORD_MONEY_LIVE: "true" } }).error, "money_off");
    const on = attemptCheckout(cart, { env: { CONCORD_MONEY_LIVE: "1" } });
    assert.equal(on.ok, true);
    assert.equal(on.kind, "paid");
    assert.equal(on.settled, false); // decision only; settlement is elsewhere
  });

  it("price-0 cart allowed money-off; unpriced cart refused (free must be proven)", () => {
    const free = buildMarketplaceCart(shortages(), [
      { id: "lst-0", sellerId: "seller-1", title: "Free bracket", priceUsd: 0, shippingCostUsd: 0, mpn: "ABC-123", status: "published" },
    ]);
    const d = attemptCheckout(free, { env: {} });
    assert.equal(d.ok, true);
    assert.equal(d.kind, "free");

    const unpriced = { kind: "marketplace_cart", cartLines: [{ listingId: "x", qty: 1, unitPriceUsd: null, shippingCostUsd: 0 }] };
    const refused = attemptCheckout(unpriced, { env: {} });
    assert.equal(refused.ok, false);
    assert.equal(refused.error, "unpriced_lines");
  });

  it("supplier scoring hook: labelled absent without scorer, passes through with one", () => {
    const absent = scoreSuppliers([{ name: "Acme" }]);
    assert.equal(absent.status, "absent");
    assert.equal(absent.suppliers[0].totalScore, null);
    const scored = scoreSuppliers([{ name: "Acme" }], (list) => list.map((s) => ({ ...s, totalScore: 91, tier: "preferred" })));
    assert.equal(scored.status, "scored");
    assert.equal(scored.suppliers[0].totalScore, 91);
  });
});

describe("BOM revision receipt / digest", () => {
  const bom = (qty, price) => unifyBom([
    { kind: "erp", data: { lines: [
      { partNumber: "CK-1", mpn: "A-1", name: "Alpha", qty, uom: "EA", material: "steel", revision: "A", unitCostUsd: price },
      { partNumber: "CK-2", mpn: "B-2", name: "Beta", qty: 1, uom: "EA", material: "abs", revision: "A", unitCostUsd: 1 },
    ] } },
  ]).lines;

  it("digest is order-independent, price-independent, quantity-sensitive; verify catches drift", () => {
    const lines = bom(2, 5);
    const receipt = bomRevisionReceipt(lines, { designId: "d1", revision: "A", createdAt: "2026-12-21T00:00:00Z" });
    assert.match(receipt.digest, /^[0-9a-f]{64}$/);
    assert.equal(receipt.lineCount, 2);
    assert.deepEqual(verifyBomReceipt([...lines].reverse(), receipt), { ok: true, digest: receipt.digest });
    // Price change: procurement state, same design revision.
    assert.equal(bomRevisionReceipt(bom(2, 99)).digest, receipt.digest);
    // Quantity change: new revision; old receipt no longer verifies.
    assert.notEqual(bomRevisionReceipt(bom(3, 5)).digest, receipt.digest);
    const drift = verifyBomReceipt(bom(3, 5), receipt);
    assert.equal(drift.ok, false);
    assert.equal(drift.error, "digest_mismatch");
  });
});

describe("adversarial money gate / shortage suppression", () => {
  it("negative price, shipping offset, negative/zero qty, sub-cent total never check out free", () => {
    const off = { env: {} };
    for (const cartLines of [
      [{ qty: 1, unitPriceUsd: -100, shippingCostUsd: 0 }],
      [{ qty: 1, unitPriceUsd: 100, shippingCostUsd: -100 }],
      [{ qty: -1, unitPriceUsd: 100, shippingCostUsd: 0 }],
      [{ qty: 0, unitPriceUsd: 100, shippingCostUsd: 0 }],
    ]) {
      const d = attemptCheckout({ cartLines }, off);
      assert.equal(d.ok, false, JSON.stringify(cartLines));
      assert.equal(d.error, "invalid_lines");
    }
    const subCent = attemptCheckout({ cartLines: [{ qty: 1, unitPriceUsd: 0.004, shippingCostUsd: 0 }] }, off);
    assert.equal(subCent.ok, false);
    assert.equal(subCent.error, "money_off"); // paid, however small — not price-0
    // Unknown shipping on a price-0 line is unpriced, not free shipping.
    const unknownShipping = attemptCheckout(
      { cartLines: [{ qty: 1, unitPriceUsd: 0, shippingCostUsd: null }] }, off);
    assert.equal(unknownShipping.error, "unpriced_lines");
  });

  it("negative unit cost is an invalid BOM line; unknown listing shipping stays unpriced", () => {
    const bad = unifyBom([{ kind: "erp", data: { lines: [
      { partNumber: "CK-1", name: "Alpha", qty: 1, unitCostUsd: -5 },
    ] } }]);
    assert.equal(bad.ok, false);
    assert.match(bad.errors.join(" "), /unit cost cannot be negative/);

    const cart = buildMarketplaceCart(
      [{ mpn: "X1", mpnNorm: "X1", sku: null, skuNorm: null, name: "x", orderQty: 1 }],
      [{ id: "l1", sellerId: "s1", title: "Free?", priceUsd: 0, mpn: "X1", status: "published" }]);
    assert.equal(cart.cartLines[0].shippingCostUsd, null);
    assert.equal(cart.totalUsd, null);
    assert.equal(attemptCheckout(cart, { env: {} }).error, "unpriced_lines");
  });

  it("negative allocated/safety stock cannot suppress a shortage", () => {
    const line = { key: "k", mpn: "X1", mpnNorm: "X1", sku: null, skuNorm: null,
      name: "x", spec: { uom: "ea" }, quantity: 10, unitCostUsd: 1, conflicts: [] };
    for (const stock of [
      [{ mpn: "X1", onHand: 0, allocated: -100 }],
      [{ mpn: "X1", onHand: 0, safetyStock: -100 }],
      [{ mpn: "X1", onHand: -50, allocated: 0 }],
    ]) {
      const plan = planShortages([line], { stock });
      assert.equal(plan.shortages.length, 1, JSON.stringify(stock));
      assert.equal(plan.shortages[0].net, 10);
    }
  });
});
