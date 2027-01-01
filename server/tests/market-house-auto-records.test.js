// Consign lists only what a member made: saved chat answers, lens activity
// logs and consolidation roll-ups stay out, as they do in the Binder.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { unsellableReason, isAutoRecord } from "../domains/market-house.js";

const me = "user_a";
const mine = (extra) => ({ id: "dtu_x", ownerId: me, title: "Bed leveling notes", tier: "regular", ...extra });

describe("Consign leaves out system-made records", () => {
  it("keeps a member's own card sellable", () => {
    assert.equal(unsellableReason(mine({}), me), null);
    assert.equal(isAutoRecord(mine({})), false);
  });
  it("refuses saved chat answers", () => {
    assert.equal(unsellableReason(mine({ title: "AI: I still couldn't confirm", tier: "shadow", machine: { kind: "chat_output" } }), me), "system_record");
  });
  it("refuses lens activity logs", () => {
    assert.equal(unsellableReason(mine({ title: "Lens:agriculture analyze Field" }), me), "system_record");
    assert.equal(unsellableReason(mine({ id: "dtu_lens_1", machine: { kind: "lens_exhaust" } }), me), "system_record");
  });
  it("refuses consolidation roll-ups", () => {
    assert.equal(unsellableReason(mine({ tier: "mega", meta: { clusterKey: "c1" } }), me), "system_record");
  });
  it("still refuses someone else's card as not yours", () => {
    assert.equal(unsellableReason(mine({ ownerId: "user_b" }), me), "not_owner");
  });
});
