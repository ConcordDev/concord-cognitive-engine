// When the project's tests fail on a lane's fix, the next try is told which
// tests failed and sees the patch that failed, and is told not to edit tests.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/concord-code/lane-suite-feedback.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeBatchSuite, reportedFailures, MAX_REPORTED_FAILURES } from "../../lib/concord-code/batch-suite.js";
import { earlierSuiteFailures, lanePrompt } from "../../lib/concord-code/lane-step.js";

const batch = { id: "b1", patchHash: "sha256:aaa", ticketIds: ["T1"] };
const report = (o = {}) => ({ execution: "DEVICE_EXECUTED", runner: "browser", batchId: "b1", patchHash: "sha256:aaa", total: 4, passed: 3, failed: 1, receiptId: "r1", ...o });
const now = () => Date.UTC(2026, 11, 4);

test("a failed suite's kickback carries the failing tests the device named, cleaned and capped", () => {
  const failures = [
    { name: "total > applies qty", error: "expected 30 to equal 10\n    at total.test.js:4" },
    { name: "x".repeat(500), error: "e\u0000r\u001br".padEnd(3000, "!") },
    { name: 42, error: null },
    ...Array.from({ length: 20 }, (_, i) => ({ name: `t${i}`, error: "boom" })),
  ];
  const r = judgeBatchSuite(batch, report({ failures }), { now });
  const d = r.events[0].data;
  assert.equal(d.failures_attested_by, "client");
  assert.equal(d.failures.length, MAX_REPORTED_FAILURES);
  assert.deepEqual(d.failures[0], { name: "total > applies qty", error: "expected 30 to equal 10\n    at total.test.js:4" });
  assert.equal(d.failures[1].name.length, 200);
  assert.equal(d.failures[1].error.length, 1000);
  assert.ok(![...d.failures[1].error].some((c) => c === "\u0000" || c === "\u001b"), "control characters dropped");
  assert.equal(d.failures[2].name, "t0", "entries with neither a string name nor error are dropped");
  assert.equal(r.verdict, "suite_failed");
});

test("the counts decide, never the failure list: a pass with a stray failure list still passes", () => {
  assert.equal(judgeBatchSuite(batch, report({ passed: 4, failed: 0, failures: [{ name: "x", error: "y" }] }), { now }).verdict, "passed");
  assert.deepEqual(reportedFailures({ failures: "nope" }), []);
  const noList = judgeBatchSuite(batch, report(), { now }).events[0].data;
  assert.equal("failures" in noList, false);
});

const ev = (kind, data) => ({ kind, data });
const patch = (path, content) => ev("lane_patch", { lane_patch: { path, content, run_id: "run" } });
const kick = (failures) => ev("kickback", { by: "batch-suite", reason: "suite_failed: 1 of 4 tests failed", failures });

test("earlierSuiteFailures pairs each suite kickback with the patch that failed, and a member reopen clears them", () => {
  const events = [
    patch("src/total.js", "v1"),
    kick([{ name: "qty", error: "expected 30" }]),
    ev("status", { status: "OPEN", batch_id: null, held: false }),
    patch("src/total.js", "v2"),
    patch("src/total.js", "v2b"),
    ev("kickback", { by: "member", reason: "nope" }),
    kick([]),
  ];
  const out = earlierSuiteFailures(events);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].patches, [{ path: "src/total.js", content: "v1" }]);
  assert.deepEqual(out[1].patches, [{ path: "src/total.js", content: "v2b" }], "the last patch of each file");
  assert.deepEqual(earlierSuiteFailures([...events, ev("status", { id: "T1", status: "OPEN", to: "OPEN", reopened_by: "member" })]), []);
});

test("the next lane prompt names the failing tests, shows the failed patch, and forbids editing tests", () => {
  const sf = earlierSuiteFailures([patch("src/total.js", "export const total = (p) => p;"), kick([{ name: "total > applies qty", error: "expected 30 to equal 10" }])]);
  const { text } = lanePrompt({ id: "T1", title: "Total ignores qty" }, [{ path: "src/total.js", content: "current" }], { suiteFailures: sf });
  assert.match(text, /run against the project's tests on the member's device, and they failed \(1 of 4 tests failed\)/);
  assert.match(text, /- total > applies qty: expected 30 to equal 10/);
  assert.match(text, /--- YOUR EARLIER src\/total\.js \(failed the tests\) ---\nexport const total = \(p\) => p;/);
  assert.match(text, /This is try 2\..*Do not edit test files/);

  const unnamed = lanePrompt({ id: "T1", title: "t" }, [], { suiteFailures: earlierSuiteFailures([kick([])]) }).text;
  assert.match(unnamed, /The device did not name the failing tests\./);
  assert.doesNotMatch(lanePrompt({ id: "T1", title: "t" }, []).text, /failed the tests|did not name/);
});

test("a failed patch too big for the prompt is named, not sent", () => {
  const big = "x".repeat(130_000);
  const { text } = lanePrompt({ id: "T1", title: "t" }, [], { suiteFailures: earlierSuiteFailures([patch("src/big.js", big), kick([])]) });
  assert.match(text, /Your earlier src\/big\.js is not shown: over the size budget/);
  assert.ok(text.length < 10_000);
});
