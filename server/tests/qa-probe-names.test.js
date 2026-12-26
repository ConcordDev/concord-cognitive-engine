// The probe-name patterns that public lists use to hide QA leftovers.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isQaProbeName, hideQaProbes } from "../lib/qa-probe-names.js";

describe("isQaProbeName", () => {
  it("matches the Auction House probe lots the walk found", () => {
    for (const n of ["Whiteboard: PR2WB Board 1203", "Whiteboard: FIX-whiteboard-004 test", "PR5MK1 probe",
      "PR2MKT-LISTING-1203", "PR3MKT-PROBE-1201", "CB1451 walker lot", "F0 Scope A CC Listing 58316"]) {
      assert.equal(isQaProbeName(n), true, n);
    }
  });
  it("leaves ordinary titles alone", () => {
    for (const n of ["Glulam beam sizing table", "Whiteboard: kitchen plan", "Probate checklist", "PR tips for founders", "F1 car poster",
      "Multimeter probe set", "Wireless meat probe", "Space probe model", "QA handbook for small teams", "", null]) {
      assert.equal(isQaProbeName(n), false, String(n));
    }
  });
});

describe("hideQaProbes", () => {
  it("drops probe rows unless the keep test says they're the caller's own", () => {
    const rows = [{ t: "PR5MK1 probe", mine: false }, { t: "PR3MKT-PROBE-1201", mine: true }, { t: "Real lot", mine: false }];
    const out = hideQaProbes(rows, (r) => r.t, (r) => r.mine);
    assert.deepEqual(out.rows.map((r) => r.t), ["PR3MKT-PROBE-1201", "Real lot"]);
    assert.equal(out.hidden, 1);
  });
});
