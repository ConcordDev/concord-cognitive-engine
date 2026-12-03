// CB-1592 (GB-1712) pins: the flag-gated lane-ticket creation hook.
// Create -> claimed/listed -> cleanup, cc_* tables only. With either flag off
// the hook refuses and writes nothing.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { ccDb } from "./_db.js";
import { createLaneTicket, deleteLaneTicket } from "../../lib/concord-code/ticket-create.js";
import { getTicket, listTickets } from "../../lib/concord-code/ledger.js";
import { formBatches } from "../../lib/concord-code/lanes.js";
import { claimTicket } from "../../lib/concord-code/claims.js";

const ON = { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_LANES: "1" };
const OFF = {};
const T0 = 1_800_000_000;
const TICKET = { id: "CB1592-T1", title: "lane ticket creation hook probe", tier: "MID", suspected_area: ["lib/cart.js"], repro: "1. open cart" };
const rows = (d, t) => d.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;

describe("lane-ticket creation hook (CB-1592)", () => {
  test("flags off: create refuses and writes nothing", async () => {
    const d = await ccDb();
    const r = createLaneTicket(d, { userId: "u1", ticket: TICKET, env: OFF });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "disabled");
    assert.equal(rows(d, "cc_tickets"), 0);
    assert.equal(rows(d, "cc_ticket_events"), 0);
    const r2 = createLaneTicket(d, { userId: "u1", ticket: TICKET, env: { CONCORD_CODE_PIPELINE: "1" } });
    assert.equal(r2.ok, false, "LANES off alone must also refuse");
    assert.equal(rows(d, "cc_tickets"), 0);
  });

  test("create -> claimed/listed -> cleanup", async () => {
    const d = await ccDb();
    // create
    const c = createLaneTicket(d, { userId: "u1", ticket: TICKET, env: ON });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.ticketId, TICKET.id);
    const t = getTicket(d, TICKET.id, "u1");
    assert.equal(t.status, "OPEN");
    assert.equal(t.batch_id, null);
    // a duplicate create is refused, not duplicated
    assert.equal(createLaneTicket(d, { userId: "u1", ticket: TICKET, env: ON }).reason, "exists");
    assert.equal(rows(d, "cc_tickets"), 1);
    // claimed: the lane batches it (held) and a worker claim lands
    const b = formBatches(d, { userId: "u1", now: T0 });
    assert.equal(b.batches.length, 1);
    const claim = claimTicket(d, { ticketId: TICKET.id, userId: "u1", workerId: "w1", now: T0 });
    assert.equal(claim.ok, true, JSON.stringify(claim));
    assert.equal(rows(d, "cc_claims"), 1);
    // listed
    const listed = listTickets(d, "u1", {});
    assert.deepEqual(listed.map((x) => x.id), [TICKET.id]);
    // cleanup: refused with flags off (rows stay), then succeeds with flags on
    assert.equal(deleteLaneTicket(d, { userId: "u1", ticketId: TICKET.id, env: OFF }).ok, false);
    assert.equal(rows(d, "cc_tickets"), 1);
    const del = deleteLaneTicket(d, { userId: "u1", ticketId: TICKET.id, env: ON });
    assert.equal(del.ok, true, JSON.stringify(del));
    assert.equal(getTicket(d, TICKET.id, "u1"), null);
    assert.equal(listTickets(d, "u1", {}).length, 0);
    assert.equal(rows(d, "cc_claims"), 0);
    assert.equal(rows(d, "cc_ticket_events"), 0);
    assert.equal(rows(d, "cc_tickets"), 0);
  });

  test("cleanup refuses another owner's ticket", async () => {
    const d = await ccDb();
    assert.equal(createLaneTicket(d, { userId: "u1", ticket: TICKET, env: ON }).ok, true);
    const del = deleteLaneTicket(d, { userId: "u2", ticketId: TICKET.id, env: ON });
    assert.equal(del.ok, false);
    assert.equal(rows(d, "cc_tickets"), 1);
  });

  test("invalid input is refused without writes", async () => {
    const d = await ccDb();
    assert.equal(createLaneTicket(d, { userId: "", ticket: TICKET, env: ON }).ok, false);
    assert.equal(createLaneTicket(d, { userId: "u1", ticket: { title: "no id" }, env: ON }).ok, false);
    assert.equal(createLaneTicket(d, { userId: "u1", ticket: { id: "X" }, env: ON }).ok, false);
    assert.equal(rows(d, "cc_tickets"), 0);
  });
});
