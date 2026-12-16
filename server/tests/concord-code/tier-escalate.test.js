// CC-PL-06 + CC-PL-08 pins: tier classifier (20 table fixtures) and the
// escalation fold (event sequences -> tier and status). Pure; no DB, no model.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { classifyTier, effectiveTags, tierAbove, TIERS } from "../../lib/concord-code/tier.js";
import { escalate } from "../../lib/concord-code/escalate.js";

const held = { patternHeld: 3, diffTemplate: true, repro: "r" };

// [name, features, expected tier, expected why, needsHumanReview]
const FIXTURES = [
  ["held pattern, 1 file", { files: ["src/a.js"], ...held }, "CHEAP", "held_pattern", false],
  ["held pattern, 2 files same module", { files: ["src/a.js", "src/b.js"], ...held }, "CHEAP", "held_pattern", false],
  ["held pattern but 3 files", { files: ["src/a.js", "src/b.js", "src/c.js"], ...held }, "MID", "single_module_with_repro", false],
  ["held only twice", { files: ["src/a.js"], ...held, patternHeld: 2 }, "MID", "single_module_with_repro", false],
  ["held pattern, no diff template", { files: ["src/a.js"], ...held, diffTemplate: false }, "MID", "single_module_with_repro", false],
  ["held pattern, cross-module", { files: ["src/a.js", "lib/b.js"], ...held }, "STRONG", "cross_module", false],
  ["single module with repro", { files: ["src/a.js"], repro: "call a() -> 2" }, "MID", "single_module_with_repro", false],
  ["six files, one module", { files: [1, 2, 3, 4, 5, 6].map((n) => `src/f${n}.js`), repro: "r" }, "MID", "single_module_with_repro", false],
  ["seven files, one module", { files: [1, 2, 3, 4, 5, 6, 7].map((n) => `src/f${n}.js`), repro: "r" }, "STRONG", "too_many_files", false],
  ["no repro", { files: ["src/a.js"] }, "STRONG", "no_repro", false],
  ["blank repro", { files: ["src/a.js"], repro: "   " }, "STRONG", "no_repro", false],
  ["no files", { files: [], repro: "r" }, "STRONG", "no_files", false],
  ["concurrency tag", { files: ["src/a.js"], repro: "r", tags: ["concurrency"] }, "STRONG", "tag:concurrency", false],
  ["data-loss tag", { files: ["src/a.js"], repro: "r", tags: ["Data-Loss"] }, "STRONG", "tag:data-loss", false],
  ["security tag beats held pattern", { files: ["src/a.js"], ...held, patternHeld: 50, tags: ["security"] }, "STRONG", "tag:security", true],
  ["auth path, untagged", { files: ["src/auth/session.js"], repro: "r" }, "STRONG", "tag:auth", true],
  ["migration path, untagged", { files: ["server/migrations/12_x.js"], ...held }, "STRONG", "tag:migration", true],
  ["payments path, untagged", { files: ["src/payments/charge.js"], repro: "r" }, "STRONG", "tag:money", true],
  ["root file, held pattern", { files: ["index.js"], ...held }, "CHEAP", "held_pattern", false],
  ["escalated floor overrides MID", { files: ["src/a.js"], repro: "r", floor: "STRONG" }, "STRONG", "escalated:single_module_with_repro", false],
];

describe("classifyTier (CC-PL-06)", () => {
  test("there are 20 fixtures", () => assert.equal(FIXTURES.length, 20));
  for (const [name, f, tier, why, human] of FIXTURES) {
    test(name, () => {
      const r = classifyTier(f);
      assert.equal(r.tier, tier);
      assert.equal(r.why, why);
      assert.equal(r.needsHumanReview, human);
    });
  }

  test("a security-tagged ticket is never below STRONG, whatever the other features", () => {
    const fileSets = [["src/a.js"], ["a.js"], ["src/a.js", "src/b.js"], []];
    for (const files of fileSets) {for (const patternHeld of [0, 3, 100]) {for (const diffTemplate of [true, false]) {for (const repro of ["", "r"]) {for (const floor of [undefined, "CHEAP", "MID"]) {
      const r = classifyTier({ files, tags: ["security"], patternHeld, diffTemplate, repro, floor });
      assert.equal(r.tier, "STRONG");
      assert.equal(r.needsHumanReview, true);
    }}}}}
  });

  test("a floor never lowers a tier; unknown floors are ignored", () => {
    assert.equal(classifyTier({ files: ["src/a.js", "lib/b.js"], repro: "r", floor: "CHEAP" }).tier, "STRONG");
    assert.equal(classifyTier({ files: ["src/a.js"], ...held, floor: "MID" }).tier, "MID");
    assert.equal(classifyTier({ files: ["src/a.js"], ...held, floor: "ULTRA" }).tier, "CHEAP");
  });

  test("helpers", () => {
    assert.deepEqual(effectiveTags(["Security", "security", " "], ["./src/login.ts"]), ["auth", "security"]);
    assert.deepEqual(effectiveTags([], ["src/authors.js", "src/fees-table.md"]), ["money"]);
    assert.equal(tierAbove("CHEAP"), "MID");
    assert.equal(tierAbove("MID"), "STRONG");
    assert.equal(tierAbove("STRONG"), null);
    assert.deepEqual(TIERS, ["CHEAP", "MID", "STRONG"]);
  });
});

const ev = (kind, payload) => ({ kind, payload });
const F = ev("failure");

describe("escalate (CC-PL-08)", () => {
  // [name, start, events, tier, status]
  const SEQS = [
    ["no events", "CHEAP", [], "CHEAP", "OPEN"],
    ["one failure stays", "CHEAP", [F], "CHEAP", "OPEN"],
    ["second failure moves up", "CHEAP", [F, F], "MID", "OPEN"],
    ["kickback moves up at once", "CHEAP", [ev("kickback")], "MID", "OPEN"],
    ["count resets after a move", "CHEAP", [F, F, F], "MID", "OPEN"],
    ["CHEAP to STRONG", "CHEAP", [F, F, F, F], "STRONG", "OPEN"],
    ["two kickbacks from CHEAP", "CHEAP", [ev("kickback"), ev("kickback")], "STRONG", "OPEN"],
    ["one STRONG failure", "STRONG", [F], "STRONG", "OPEN"],
    ["two STRONG failures need a human", "STRONG", [F, F], "STRONG", "NEEDS_HUMAN"],
    ["kickback at STRONG counts as a STRONG failure", "STRONG", [ev("kickback"), F], "STRONG", "NEEDS_HUMAN"],
    ["claim_failed is a failure", "MID", [ev("claim_failed"), ev("claim_failed")], "STRONG", "OPEN"],
    ["pin that did not hold is a failure", "MID", [ev("pin", { holds: false }), ev("pin", { holds: false })], "STRONG", "OPEN"],
    ["pin that held is not a failure", "MID", [ev("pin", { holds: true }), ev("pin", { holds: true })], "MID", "OPEN"],
    ["unrelated events are ignored", "MID", [ev("claimed"), ev("update"), F, ev("batched")], "MID", "OPEN"],
    ["all the way to NEEDS_HUMAN", "CHEAP", [F, F, ev("kickback"), F, F], "STRONG", "NEEDS_HUMAN"],
    ["events after NEEDS_HUMAN do nothing", "STRONG", [F, F, F, ev("kickback")], "STRONG", "NEEDS_HUMAN"],
    ["a person reopens; the count starts again", "STRONG", [F, F, ev("status", { to: "OPEN" }), F], "STRONG", "OPEN"],
    ["a person sets the tier", "MID", [F, ev("tier", { tier: "CHEAP" }), F], "CHEAP", "OPEN"],
  ];
  for (const [name, start, events, tier, status] of SEQS) {
    test(name, () => {
      const r = escalate(start, events);
      assert.equal(r.tier, tier);
      assert.equal(r.status, status);
    });
  }

  test("history names each move", () => {
    const r = escalate("CHEAP", [F, F, ev("kickback"), F, F]);
    assert.deepEqual(r.history, [
      { from: "CHEAP", to: "MID", why: "second_failure" },
      { from: "MID", to: "STRONG", why: "kickback" },
      { from: "STRONG", to: "NEEDS_HUMAN", why: "second_strong_failure" },
    ]);
    assert.equal(r.attempts, 5);
  });

  test("bad input", () => {
    assert.throws(() => escalate("ULTRA", []), /unknown tier/);
    assert.equal(escalate("MID", [null, 3, "x"]).tier, "MID");
    assert.equal(escalate("MID", undefined).status, "OPEN");
  });
});
