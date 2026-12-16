// A lane's fix ships only after the project's tests passed on it on the
// member's device. A ticket the member already VERIFIED with its pin does not
// block the batch suite, and goes back to the lanes (REOPENED) if the suite fails.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/concord-code/suite-gate.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { ccDb } from "./_db.js";
import { openTicket, appendEvent, getTicket, listEvents } from "../../lib/concord-code/ledger.js";
import { formBatches, settleBatch, BATCH_STATUS } from "../../lib/concord-code/lanes.js";

const T0 = 1_800_000_000;
const report = (batchId, o = {}) => ({ execution: "DEVICE_EXECUTED", runner: "browser", batchId, patchHash: "h", total: 3, passed: 3, failed: 0, ...o });
let n = 0;
async function batchWithOneVerified() {
  const db = await ccDb();
  const g = `g${++n}`;
  const ids = [`${g}-A`, `${g}-B`];
  for (const id of ids) openTicket(db, { userId: "u1", ticket: { id, title: `fix ${id}`, root_cause_group: g, suspected_area: ["src/a.js"], tier: "MID" } });
  formBatches(db, { userId: "u1", now: T0 });
  const batchId = getTicket(db, ids[0], "u1").batch_id;
  for (const id of ids) assert.equal(appendEvent(db, { ticketId: id, userId: "u1", kind: "status", data: { status: "FIXED_PENDING_VERIFY" } }).ok, true);
  // The member ran A's pin on their device before the suite.
  assert.equal(appendEvent(db, { ticketId: ids[0], userId: "u1", kind: "receipt", data: { status: "VERIFIED", verification: "DEVICE_EXECUTED" } }).ok, true);
  return { db, batchId, ids };
}

test("a ticket VERIFIED by its pin no longer holds the batch suite forever: a pass makes the batch ready", async () => {
  const { db, batchId, ids } = await batchWithOneVerified();
  const s = settleBatch(db, { userId: "u1", batchId, patchHash: "h", report: report(batchId), now: T0 });
  assert.deepEqual([s.status, s.verdict], [BATCH_STATUS.READY, "passed"]);
  assert.deepEqual(ids.map((id) => getTicket(db, id, "u1").status), ["VERIFIED", "FIXED_PENDING_VERIFY"], "a passing suite verifies nothing");
});

test("a failed suite sends a VERIFIED ticket back as REOPENED and the others as OPEN, all unbatched", async () => {
  const { db, batchId, ids } = await batchWithOneVerified();
  const s = settleBatch(db, { userId: "u1", batchId, patchHash: "h", report: report(batchId, { passed: 2, failed: 1 }), now: T0 });
  assert.equal(s.status, BATCH_STATUS.RETURNED);
  const [a, b] = ids.map((id) => getTicket(db, id, "u1"));
  assert.deepEqual([a.status, a.batch_id ?? null], ["REOPENED", null]);
  assert.deepEqual([b.status, b.batch_id ?? null], ["OPEN", null]);
  assert.equal(listEvents(db, ids[0], "u1").filter((e) => e.kind === "kickback" && e.data?.by === "batch-suite").length, 1);
});

test("a ticket that is neither fixed nor verified still holds the batch", async () => {
  const { db, batchId, ids } = await batchWithOneVerified();
  appendEvent(db, { ticketId: ids[1], userId: "u1", kind: "status", data: { status: "OPEN" } });
  const s = settleBatch(db, { userId: "u1", batchId, patchHash: "h", report: report(batchId), now: T0 });
  assert.deepEqual([s.status, s.why, s.pending], [BATCH_STATUS.HELD, "tickets_pending", [ids[1]]]);
});
