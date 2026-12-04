// A ticket waiting for a person is not stuck: the member can hand it back to the
// lanes, which then get their tries afresh (no-patch count and earlier reasons reset).
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { ccDb } from "./_db.js";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { openTicket, getTicket, listEvents, appendEvent } from "../../lib/concord-code/ledger.js";
import { noPatchSinceReopen } from "../../lib/concord-code/lanes.js";
import { earlierNoPatch } from "../../lib/concord-code/lane-step.js";

let server, base, db;
const env = { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: "u1" };
async function call(url, user = "u1") {
  const r = await fetch(base + url, { method: "POST", headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: "{}" });
  return { status: r.status, body: await r.json().catch(() => null) };
}
before(async () => {
  db = await ccDb();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const u = req.get("x-test-user"); if (u) req.user = { id: u }; next(); });
  mountConcordCodeRoutes({ app, db, env });
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

function gaveUp(id) {
  assert.equal(openTicket(db, { userId: "u1", ticket: { id, title: "Total ignores qty", repo_kind: "concord", repo_id: "P1", suspected_area: ["src/total.js"] } }).ok, true);
  for (const said of ["no qty field", "still none"]) appendEvent(db, { ticketId: id, userId: "u1", kind: "failure", data: { run_status: "done", run_reason: "done_without_patch", lane_said: said } });
  assert.equal(appendEvent(db, { ticketId: id, userId: "u1", kind: "status", data: { status: "NEEDS_HUMAN", no_patch: { reason: "still none", tries: 2 } } }).ok, true);
}

describe("POST /api/concord-code/tickets/:id/reopen", () => {
  test("a ticket waiting for a person goes back to the lanes with its tries reset", async () => {
    gaveUp("R1");
    assert.equal(noPatchSinceReopen(listEvents(db, "R1", "u1")).length, 2);
    const r = await call("/api/concord-code/tickets/R1/reopen");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.ticket, { id: "R1", status: "OPEN" });
    assert.equal(getTicket(db, "R1", "u1").status, "OPEN");
    const events = listEvents(db, "R1", "u1");
    assert.deepEqual(events.at(-1).data, { id: "R1", status: "OPEN", to: "OPEN", reopened_by: "member" });
    assert.equal(noPatchSinceReopen(events).length, 0);
    assert.deepEqual(earlierNoPatch(events), []);
  });

  test("refuses a ticket that is not waiting, another member's ticket, and answers 404 with the flags off", async () => {
    gaveUp("R2");
    assert.equal((await call("/api/concord-code/tickets/R2/reopen", "u2")).status, 404);
    assert.equal((await call("/api/concord-code/tickets/R2/reopen")).status, 200);
    const again = await call("/api/concord-code/tickets/R2/reopen");
    assert.equal(again.status, 409);
    assert.equal(again.body.error, "not_waiting_for_a_person");
    delete env.CONCORD_CODE_OWNER_PREVIEW;
    try { assert.equal((await call("/api/concord-code/tickets/R2/reopen")).status, 404); } finally { env.CONCORD_CODE_OWNER_PREVIEW = "1"; }
  });
});
