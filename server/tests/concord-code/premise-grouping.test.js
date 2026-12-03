// CC-PL-04 + CC-PL-05 pins: premise re-check and root-cause grouping (pure).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { premiseCheck, reproPlausible, repoPathSet } from "../../lib/concord-code/premise.js";
import { groupTickets, groupKey } from "../../lib/concord-code/grouping.js";
import { candidatesFromLocalFiles } from "../../lib/code-retrieval.js";

const files = new Map([
  ["src/cart/total.js", { content: "export const t = 1;" }],
  ["src/cart/discount.js", { content: "" }],
  ["src/auth/session.js", { content: "" }],
]);
const repo = candidatesFromLocalFiles(files);

describe("premise re-check (CC-PL-04)", () => {
  test("a ticket naming a missing file is dropped with premise_failed", () => {
    const r = premiseCheck([
      { id: "A", title: "Cart total", suspected_area: ["src/cart/total.js"], repro_steps: ["call cartTotal([{price:2,qty:3}])"] },
      { id: "B", title: "Payments", suspected_area: ["src/payments/charge.js"], repro: "run charge()" },
      { id: "C", title: "No area", suspected_area: [], repro: "open the page" },
    ], { repo });
    assert.deepEqual(r.issued.map((t) => t.id), ["A"]);
    assert.deepEqual(r.dropped, [
      { id: "B", reason: "premise_failed", detail: { missing_files: ["src/payments/charge.js"] } },
      { id: "C", reason: "premise_failed", detail: { missing_files: [], note: "no suspected area" } },
    ]);
  });

  test("a duplicate of a VERIFIED ticket is merged, by title+file or by signature", () => {
    const verified = [
      { id: "V1", title: "Cart total ignores qty!", suspected_area: ["src/cart/total.js"] },
      { id: "V2", title: "anything", suspected_area: ["x.js"], signature: "abc" },
    ];
    const r = premiseCheck([
      { id: "A", title: "cart total ignores QTY", suspected_area: ["src/cart/total.js"], repro: "call cartTotal()" },
      { id: "B", title: "Session expiry", suspected_area: ["src/auth/session.js"], repro: "call isExpired()", signature: "abc" },
      { id: "C", title: "Discount order", suspected_area: ["src/cart/discount.js"], repro: "call applyDiscount(10, 5)" },
    ], { repo, verified });
    assert.deepEqual(r.merged, [
      { id: "A", reason: "already_verified", merged_into: "V1" },
      { id: "B", reason: "already_verified", merged_into: "V2" },
    ]);
    assert.deepEqual(r.issued.map((t) => t.id), ["C"]);
  });

  test("no concrete repro: issued but flagged needs_repro, never silently dropped", () => {
    const r = premiseCheck([{ id: "A", title: "t", suspected_area: ["src/cart/total.js"], repro: "broken" }], { repo });
    assert.equal(r.issued[0].needs_repro, true);
    assert.equal(reproPlausible({ repro_steps: ["Open /lenses/code", "click Run"] }), true);
    assert.equal(reproPlausible({ repro: "x" }), false);
    assert.deepEqual([...repoPathSet(["a", { path: "b" }, null])], ["a", "b"]);
  });
});

describe("root-cause grouping (CC-PL-05)", () => {
  const nine = [
    { id: "1", root_cause_group: "Cart Math", suspected_area: ["src/cart/total.js"] },
    { id: "2", root_cause_group: "cart-math", suspected_area: ["src/cart/discount.js"] },
    { id: "3", root_cause_group: "cart math", suspected_area: ["src/cart/tax.js"] },
    { id: "4", signature: "sig-expiry", suspected_area: ["src/auth/session.js"] },
    { id: "5", signature: "sig-expiry", suspected_area: ["src/auth/token.js"] },
    { id: "6", signature: "sig-expiry", suspected_area: ["src/auth/refresh.js"] },
    { id: "7", suspected_area: ["scripts/report.py"] },
    { id: "8", suspected_area: ["scripts/report.py", "scripts/util.py"] },
    { id: "9", suspected_area: ["scripts/report.py"] },
  ];

  test("9 fixture tickets form 3 groups", () => {
    const g = groupTickets(nine, { scope: "req1" });
    assert.equal(g.length, 3);
    assert.deepEqual(g.map((x) => x.ticketIds), [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"]]);
    assert.deepEqual(g.map((x) => x.key), ["rcg:cart-math", "sig:sig-expiry", "file:scripts/report.py"]);
    assert.ok(g.every((x) => /^ccb_[0-9a-f]{12}$/.test(x.id) && x.pattern_id === null));
  });

  test("a group takes the pattern_id from memory when one matches", () => {
    const g = groupTickets(nine, { patternFor: (grp) => (grp.signatures.includes("sig-expiry") ? "pat_expiry" : null) });
    assert.deepEqual(g.map((x) => x.pattern_id), [null, "pat_expiry", null]);
    const throwing = groupTickets(nine, { patternFor: () => { throw new Error("memory down"); } });
    assert.ok(throwing.every((x) => x.pattern_id === null), "a memory failure never breaks grouping");
  });

  test("batch ids are stable per scope; a ticket with nothing to group on stands alone", () => {
    assert.equal(groupTickets(nine, { scope: "a" })[0].id, groupTickets(nine, { scope: "a" })[0].id);
    assert.notEqual(groupTickets(nine, { scope: "a" })[0].id, groupTickets(nine, { scope: "b" })[0].id);
    assert.equal(groupKey({ id: "z" }), "one:z");
  });
});
