import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync as Database } from "node:sqlite";
const { normalizeRef, parseCodeList, recordSignupAttribution } =
  await import("../lib/referral-attribution.js");

const config = { codes: ["alpha", "beta"], assignees: ["one", "two"] };

test("normalize: allowlist, lowercase, organic/unknown -> null", () => {
  assert.equal(normalizeRef("ALPHA", config.codes), "alpha");
  assert.equal(normalizeRef(" beta ", config.codes), "beta");
  assert.equal(normalizeRef("organic", config.codes), null);
  assert.equal(normalizeRef("not-a-code", config.codes), null);
  assert.equal(normalizeRef("", config.codes), null);
  assert.equal(normalizeRef(null, config.codes), null);
  assert.deepEqual(parseCodeList("A, b,A,,bad code!"), ["a", "b"]);
});

test("durable: referral permanent, organic round-robin, replay safe", () => {
  const db = new Database(":memory:");
  const r1 = recordSignupAttribution(db, "u1", "ALPHA", config);
  assert.deepEqual([r1.ref_code, r1.assignee, r1.source], ["alpha", "alpha", "referral"]);
  // Replay with a different ref never overwrites first touch.
  const replay = recordSignupAttribution(db, "u1", "beta", config);
  assert.equal(replay.ref_code, "alpha");
  assert.equal(replay.replay, true);
  // Organic paths: literal, unknown, missing — round-robin one,two,one.
  const o1 = recordSignupAttribution(db, "u2", "organic", config);
  const o2 = recordSignupAttribution(db, "u3", "not-a-code", config);
  const o3 = recordSignupAttribution(db, "u4", null, config);
  assert.deepEqual([o1.assignee, o2.assignee, o3.assignee], ["one", "two", "one"]);
  assert.deepEqual([o1.source, o1.ref_code], ["organic", null]);
  // Replay does not consume a round-robin slot.
  recordSignupAttribution(db, "u2", null, config);
  const o4 = recordSignupAttribution(db, "u5", null, config);
  assert.equal(o4.assignee, "two");
  db.close();
});
