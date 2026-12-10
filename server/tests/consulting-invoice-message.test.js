/**
 * FIX-consulting-013 (message leg): invoice-create's empty refusal was
 * the raw code 'no unbilled time entries', which the panel toasted
 * verbatim. Pins: the refusal keeps its code and gains the helpful
 * message; with unbilled time logged the generate succeeds.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import registerConsultingActions from "../domains/consulting.js";

const actions = new Map();
registerConsultingActions((d, a, h) => actions.set(`${d}:${a}`, h));
globalThis._concordSTATE = {};
const ctx = { actor: { userId: "u1" }, userId: "u1" };
const run = (a, p = {}) => actions.get(`consulting:${a}`)(ctx, null, p);

describe("invoice-create refusal message", () => {
  it("empty engagement refuses with code + helpful message; logged time generates", () => {
    const eng = run("engagement-create", { name: "Advisory", client: "Acme", rate: 200 });
    assert.equal(eng.ok, true);
    const id = eng.result.engagement.id;
    const refused = run("invoice-create", { engagementId: id });
    assert.equal(refused.ok, false);
    assert.equal(refused.error, "no unbilled time entries");
    assert.match(refused.message, /Log time on this engagement first/);
    assert.equal(run("time-log", { engagementId: id, hours: 2 }).ok, true);
    const made = run("invoice-create", { engagementId: id });
    assert.equal(made.ok, true);
    assert.equal(made.result.invoice.total, 400);
  });
});
