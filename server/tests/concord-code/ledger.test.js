// CC-PL-02 pins: the Concord Code ledger store. The round-trip fixture is 200
// real lines read straight from audit/fix-list (150 ticket lines + 50 record
// lines), not a copy.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ccDb, ccColumns, migration523Present, CC_FALLBACK_DDL } from "./_db.js";
import Database from "better-sqlite3";
import {
  createRequest, openTicket, appendEvent, getTicket, listTickets, listEvents,
  importJsonl, exportJsonl, recordKickback, foldRows, normalizeStatus, tablesReady,
} from "../../lib/concord-code/ledger.js";
import { codeFlag } from "../../lib/concord-code/flags.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(here, "..", "..", "..", "audit", "fix-list");

function fixture200() {
  const recLines = fs.readdirSync(path.join(FIX, "records")).filter((n) => n.endsWith(".jsonl")).sort()
    .flatMap((n) => fs.readFileSync(path.join(FIX, "records", n), "utf8").split("\n").filter((l) => l.trim())).slice(0, 50);
  const recIds = new Set(recLines.map((l) => JSON.parse(l).id));
  const all = fs.readFileSync(path.join(FIX, "fix_tickets.jsonl"), "utf8").split("\n").filter((l) => l.trim());
  const forRecs = all.filter((l) => recIds.has(JSON.parse(l).id));
  const mixedCase = all.filter((l) => /"severity": "(Low|Medium|High)"/.test(l)).slice(0, 10);
  const picked = [...new Set([...forRecs, ...mixedCase, ...all])].slice(0, 150);
  return { ticketLines: picked, recLines, text: `${[...picked, ...recLines].join("\n")}\n` };
}

describe("ledger store (CC-PL-02)", () => {
  test("200-row fix-list fixture round-trips byte for byte", async () => {
    const db = await ccDb();
    const { text, ticketLines, recLines } = fixture200();
    assert.equal(ticketLines.length + recLines.length, 200);
    const r = importJsonl(db, "u1", text);
    assert.deepEqual(r, { ok: true, imported: 200, malformed: [] });
    assert.equal(exportJsonl(db, "u1"), text);
  });

  test("later lines override, statuses and mixed-case severity are normalised in the fold only", async () => {
    const db = await ccDb();
    const { text, recLines } = fixture200();
    importJsonl(db, "u1", text);
    const rec = JSON.parse(recLines[0]);
    const t = getTicket(db, rec.id, "u1");
    assert.equal(t.status, normalizeStatus(rec.status), "the record line (later) overrides the ticket line");
    assert.equal(t.fix_note, rec.fix_note);
    const mixed = listTickets(db, "u1").filter((x) => x.severity);
    assert.ok(mixed.length > 0);
    assert.ok(mixed.every((x) => x.severity === x.severity.toLowerCase()), "severity lowercased in the fold");
    assert.match(exportJsonl(db, "u1"), /"severity": "(Low|Medium|High)"/, "raw export keeps the original bytes");
    assert.deepEqual(foldRows([{ status: "open" }, { severity: "High" }]), { status: "OPEN", severity: "high" });
  });

  test("malformed lines are counted, not dropped silently", async () => {
    const db = await ccDb();
    const r = importJsonl(db, "u1", '{"id":"A","title":"a"}\nnot json\n{"title":"no id"}\n\n');
    assert.deepEqual(r, { ok: true, imported: 1, malformed: [2, 3] });
  });

  test("pipeline transitions are policed; tickets are per member", async () => {
    const db = await ccDb();
    assert.equal(createRequest(db, { userId: "u1", repoKind: "github", repoRef: "o/r", request: "fix" }).ok, true);
    assert.equal(createRequest(db, { userId: "u1", repoKind: "svn", repoRef: "o/r", request: "fix" }).reason, "invalid_input");
    assert.equal(openTicket(db, { userId: "u1", ticket: { id: "CC-1", title: "t", severity: "High" } }).ok, true);
    assert.equal(openTicket(db, { userId: "u1", ticket: { id: "CC-1", title: "t" } }).reason, "exists");
    assert.equal(appendEvent(db, { ticketId: "CC-1", userId: "u1", kind: "status", data: { status: "VERIFIED" } }).reason, "illegal_transition");
    assert.equal(appendEvent(db, { ticketId: "CC-1", userId: "u1", kind: "status", data: { status: "DONE" } }).reason, "unknown_status");
    assert.equal(appendEvent(db, { ticketId: "CC-1", userId: "u1", kind: "status", data: { status: "FIXED_PENDING_VERIFY" } }).ticket.status, "FIXED_PENDING_VERIFY");
    assert.equal(appendEvent(db, { ticketId: "CC-1", userId: "u2", kind: "update", data: { title: "x" } }).reason, "not_owner");
    assert.equal(getTicket(db, "CC-1", "u2"), null);
    assert.equal(appendEvent(db, { ticketId: "CC-1", userId: "u1", kind: "bogus", data: {} }).reason, "invalid_input");
  });

  test("a kick-back is structured, re-opens an FPV ticket and counts an attempt", async () => {
    const db = await ccDb();
    openTicket(db, { userId: "u1", ticket: { id: "CC-2", title: "t" } });
    appendEvent(db, { ticketId: "CC-2", userId: "u1", kind: "status", data: { status: "FIXED_PENDING_VERIFY" } });
    const r = recordKickback(db, { ticketId: "CC-2", userId: "u1", by: "reviewer", reason: "suite_failed" });
    assert.equal(r.ok, true);
    assert.equal(r.ticket.status, "OPEN");
    assert.equal(r.ticket.attempts, 1);
    assert.equal(r.ticket.kickback.reason, "suite_failed");
    assert.deepEqual(listEvents(db, "CC-2", "u1").map((e) => e.kind), ["opened", "status", "kickback"]);
    assert.match(exportJsonl(db, "u1"), /"kickback":\{"by":"reviewer","reason":"suite_failed"/);
  });

  test("without the tables every call is an honest refusal", () => {
    const db = new Database(":memory:");
    assert.equal(tablesReady(db), false);
    assert.equal(importJsonl(db, "u", "{}").reason, "tables_missing");
    assert.deepEqual(listTickets(db, "u"), []);
  });

  test("flags are off by default", () => {
    assert.equal(codeFlag("PIPELINE", {}), false);
    assert.equal(codeFlag("PIPELINE", { CONCORD_CODE_PIPELINE: "1" }), true);
    assert.equal(codeFlag("NOT_A_FLAG", { CONCORD_CODE_NOT_A_FLAG: "1" }), false);
  });

  test("the fallback DDL matches migration 523 when both exist", { skip: !migration523Present() && "migration 523 not on this branch yet" }, async () => {
    const viaMigration = ccColumns(await ccDb());
    const fallback = new Database(":memory:");
    fallback.exec(CC_FALLBACK_DDL);
    assert.deepEqual(ccColumns(fallback), viaMigration);
  });
});
