// CC-RV-02 pins: the batch suite gate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeBatchSuite, SUITE_KICKBACK_BY } from "../../lib/concord-code/batch-suite.js";

const batch = { id: "b1", patchHash: "sha256:aaa", ticketIds: ["T1", "T2"] };
const report = (o = {}) => ({ execution: "DEVICE_EXECUTED", runner: "browser", batchId: "b1", patchHash: "sha256:aaa", total: 10, passed: 10, failed: 0, receiptId: "rcpt_1", ...o });
const now = () => Date.UTC(2026, 11, 3);

test("a batch whose suite fails returns to the lanes with kickback suite_failed", () => {
  const r = judgeBatchSuite(batch, report({ passed: 8, failed: 2 }), { now });
  assert.equal(r.release, false);
  assert.equal(r.verdict, "suite_failed");
  assert.deepEqual(r.events.map((e) => [e.ticketId, e.kind]), [["T1", "kickback"], ["T1", "status"], ["T2", "kickback"], ["T2", "status"]]);
  assert.deepEqual(r.events[0].data, { ticket: "T1", by: SUITE_KICKBACK_BY, to: null, reason: "suite_failed: 2 of 10 tests failed", at: "2026-12-03T00:00:00.000Z", batch_id: "b1", receipt_id: "rcpt_1" });
  assert.deepEqual(r.events[1].data, { status: "OPEN", batch_id: null, held: false });
});

test("an all-green device run releases, and verifies nothing", () => {
  const r = judgeBatchSuite(batch, report(), { now });
  assert.deepEqual(r, { release: true, verdict: "passed", events: [] });
});

test("an empty suite is a failure, not a pass", () => {
  const r = judgeBatchSuite(batch, report({ total: 0, passed: 0, failed: 0 }), { now });
  assert.equal(r.verdict, "suite_failed");
  assert.match(r.why, /ran no tests/);
});

test("anything that is not a device run of this patch keeps the batch held and kicks nothing back", () => {
  const cases = [
    [null, "no_report"],
    [report({ execution: "EXECUTED" }), "not_device_executed"],
    [report({ execution: "TYPECHECKED" }), "not_device_executed"],
    [report({ runner: "server" }), "not_browser_runner"],
    [report({ batchId: "b2" }), "other_batch"],
    [report({ patchHash: "sha256:old" }), "patch_mismatch"],
    [report({ total: 5, passed: 4, failed: 3 }), "malformed_counts"],
    [report({ failed: -1 }), "malformed_counts"],
    [report({ total: "10" }), "malformed_counts"],
  ];
  for (const [rep, why] of cases) {
    assert.deepEqual(judgeBatchSuite(batch, rep, { now }), { release: false, verdict: "not_run", why, events: [] }, why);
  }
  assert.equal(judgeBatchSuite({ ...batch, patchHash: "" }, report({ patchHash: "" })).why, "patch_mismatch");
  assert.equal(judgeBatchSuite({ ...batch, ticketIds: [] }, report()).why, "empty_batch");
});
