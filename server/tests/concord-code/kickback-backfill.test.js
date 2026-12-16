// CC-MEM-09 pins: the kickback parser and backfill.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseKickbackNote, kickbackFromRecord, parseBridgeLine, backfill } from "../../../scripts/concord-code/kickback-backfill.mjs";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));

test("record notes: 'Kicked back to X: reason' and 'Kicked back: reason'", () => {
  assert.deepEqual(parseKickbackNote("Kicked back to Sonnet-level: state-flow fix, not copy."), { to: "Sonnet-level", reason: "state-flow fix, not copy." });
  assert.deepEqual(parseKickbackNote("Kicked back: the ticket has no repro."), { to: null, reason: "the ticket has no repro." });
  assert.equal(parseKickbackNote("Fixed the null check."), null);
});

test("a record becomes {ticket, by, to, reason, at}; non-OPEN records carry none", () => {
  const rec = { id: "FIX-cri-003", status: "OPEN", fixed_by: "sonnet-haiku", fix_note: "Kicked back to Sonnet-level: validation logic, not copy.", ts: "2026-11-13T20:32:20Z" };
  assert.deepEqual(kickbackFromRecord(rec), { ticket: "FIX-cri-003", by: "sonnet-haiku", to: "Sonnet-level", reason: "validation logic, not copy.", at: "2026-11-13T20:32:20Z" });
  assert.equal(kickbackFromRecord({ ...rec, status: "FIXED_PENDING_VERIFY" }), null);
});

test("bridge lines in the three accepted shapes", () => {
  assert.deepEqual(parseBridgeLine("- 2026-11-13T20:32:20Z sonnet-haiku KICKBACK FIX-cri-003 → sonnet: needs state work"),
    { ticket: "FIX-cri-003", by: "sonnet-haiku", to: "sonnet", reason: "needs state work", at: "2026-11-13T20:32:20Z" });
  assert.deepEqual(parseBridgeLine("[haiku-lane] kicked back FIX-goals-012 to Sonnet-level: no repro text (2026-11-13T20:32Z)"),
    { ticket: "FIX-goals-012", by: "haiku-lane", to: "Sonnet-level", reason: "no repro text", at: "2026-11-13T20:32Z" });
  assert.deepEqual(parseBridgeLine("FIX-self-006 kicked back by b7: chart layout, not text length"),
    { ticket: "FIX-self-006", by: "b7", to: null, reason: "chart layout, not text length", at: null });
  assert.equal(parseBridgeLine("FIX-self-006 fixed by b7"), null);
  assert.equal(parseBridgeLine("kicked back the whole batch"), null, "no ticket id, no kickback");
});

test("later lines override: a ticket fixed after its kickback drops out", () => {
  const rows = backfill({ records: [
    { id: "FIX-a-001", status: "OPEN", fixed_by: "x", fix_note: "Kicked back: no repro", ts: "1" },
    { id: "FIX-a-001", status: "FIXED_PENDING_VERIFY", fix_note: "fixed", ts: "2" },
    { id: "FIX-b-002", status: "OPEN", fixed_by: "x", fix_note: "Kicked back: no repro", ts: "3" },
  ], bridgeLines: ["FIX-b-002 kicked back by y: dup", "FIX-c-003 kicked back by y: from bridge"] });
  assert.deepEqual(rows.map((r) => [r.id, r.kickback.by]), [["FIX-b-002", "x"], ["FIX-c-003", "y"]]);
});

test("the in-repo records yield every kickback note they contain", () => {
  const dir = path.join(REPO, "audit/fix-list/records");
  const records = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).flatMap((f) => fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })).filter(Boolean);
  const withNote = records.filter((r) => r.status === "OPEN" && /kick(ed)?[ -]?back/i.test(r.fix_note || ""));
  const ks = withNote.map(kickbackFromRecord);
  assert.ok(withNote.length > 0);
  for (const k of ks) {
    assert.match(k.ticket, /^FIX-/);
    assert.ok(k.by && k.reason && k.at, JSON.stringify(k));
  }
});
