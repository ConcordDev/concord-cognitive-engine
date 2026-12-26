// Concordia's shared lists hide QA and probe leftovers; owners still see theirs.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isQaLeftoverName, isQaLeftoverOwner, hideQaLeftovers } from "../lib/concordia-qa-leftovers.js";

describe("concordia QA leftovers", () => {
  it("matches the names the walk found", () => {
    for (const n of [
      "Hand-walk test quest 2026-11-29 B", "Hand-walk test quest FIX-quests-001",
      "Sweep realm skmmv85q4oo", "PR4 Kingdoms Review 2026-10-30", "QA LT3 kingdoms 2026-11-09 Mobile",
      "PR4 Deities Probe 2026-12-02", "qa-lt2-deities-2026-11-09-a",
      "B2PROBE-CB002-NEG5", "B4P7 responder probe", "PR2CB6-pass2-xxxx", "QA Cap Bond 1205", "PR2CB12-1205 probe", "probe",
      "walk-mvausm7j p0", "Sweep bond scbmv84tcoq", "Probe World 008", "QA 12 World",
      "qa-lt2-world-creator-2026-11-09-c", "tz1026220427mi name harness value",
    ]) assert.equal(isQaLeftoverName(n), true, n);
  });

  it("leaves ordinary names alone", () => {
    for (const n of [
      "The Coalition of Ash", "The Lost Probe", "Recover the crashed probe", "Probability Garden", "Quarry Bond for the North Gate", "QAnon is not a realm name",
      "Sweeping Hills", "A New Compact", "Walking the Wall", "Prairie Realm", "Harness the River",
    ]) assert.equal(isQaLeftoverName(n), false, n);
  });

  it("matches test-runner owners only", () => {
    assert.equal(isQaLeftoverOwner("qa_sweep_c_20261013"), true);
    assert.equal(isQaLeftoverOwner("zukotest10101358"), true);
    assert.equal(isQaLeftoverOwner("Dizzy"), false);
    assert.equal(isQaLeftoverOwner(null), false);
  });

  it("hides leftovers from others, keeps them for their owner, and counts them", () => {
    const rows = [
      { id: 1, name: "Sweep realm a", owner: "u1" },
      { id: 2, name: "Second realm skm", owner: "u1", handle: "qa_sweep_c" },
      { id: 3, name: "Riverholt", owner: "u2" },
    ];
    const opts = { nameOf: (r) => r.name, ownerOf: (r) => r.handle };
    const other = hideQaLeftovers(rows, { ...opts, mine: (r) => r.owner === "u2" });
    assert.deepEqual(other.rows.map((r) => r.id), [3]);
    assert.equal(other.hidden, 2);
    const owner = hideQaLeftovers(rows, { ...opts, mine: (r) => r.owner === "u1" });
    assert.deepEqual(owner.rows.map((r) => r.id), [1, 2, 3]);
    assert.equal(owner.hidden, 0);
  });
});
