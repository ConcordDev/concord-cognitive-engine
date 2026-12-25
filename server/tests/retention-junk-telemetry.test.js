// Junk telemetry (PR-A3, PR-D1): signals past their decay, affect that moved
// nothing, messages nobody answered, old approvals and conversations nobody
// closed. Only the expired rows may go. Runs against the real schema.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { pruneRetainedLogs } from "../lib/log-retention.js";

const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days) => NOW - days * DAY;
const sec = (days) => Math.floor(ago(days) / 1000);
let root, template;

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "junk-telemetry-"));
  template = path.join(root, "template.db");
  const db = new Database(template);
  await runMigrations(db);
  db.close();
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

let n = 0;
function fresh() {
  const dir = path.join(root, `t${n++}`);
  fs.mkdirSync(dir);
  const file = path.join(dir, "c.db");
  fs.copyFileSync(template, file);
  const db = new Database(file);
  db.pragma("foreign_keys = OFF");
  return { db, file, archiveRoot: path.join(dir, "archive") };
}

/** Insert a row, filling what the schema insists on. */
function put(db, table, row) {
  const full = { ...row };
  for (const c of db.pragma(`table_info(${table})`)) {
    if (c.name in full || c.dflt_value !== null || (!c.notnull && !(c.pk && c.type === "TEXT"))) continue;
    if (c.pk && c.type === "INTEGER") continue;
    full[c.name] = c.pk ? `r${n++}` : c.type === "TEXT" ? "x" : 0;
  }
  const names = Object.keys(full);
  db.prepare(`INSERT INTO ${table} (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`).run(...Object.values(full));
}
const count = (db, table, where = "1") => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get().n;

test("signals past their decay, affect that moved nothing and old approvals go early; the rest keep their window", async () => {
  const { db, archiveRoot } = fresh();
  for (let i = 0; i < 1200; i++) put(db, "embodied_signal_log", { id: `sensor${i}`, observed_at: sec(3) });
  put(db, "embodied_signal_log", { id: "faded", observed_at: sec(2), decay_at: sec(1.9) });
  put(db, "embodied_signal_log", { id: "fading", observed_at: sec(0.5), decay_at: sec(0.4) });
  for (const days of [6, 10]) {
    put(db, "affect_events_log", { id: `zero${days}`, magnitude: 0, entity_id: "u1", occurred_at: sec(days) });
    put(db, "affect_events_log", { id: `tick${days}`, magnitude: 0.4, entity_id: "system:chat", event_type: "SUCCESS", occurred_at: sec(days) });
    put(db, "affect_events_log", { id: `felt${days}`, magnitude: 0.4, entity_id: "u1", occurred_at: sec(days) });
    put(db, "affect_events_log", { id: `zeroMs${days}`, magnitude: 0, entity_id: "u1", occurred_at: ago(days) });
  }
  put(db, "affect_events_log", { id: "feltMs40", magnitude: 0.4, entity_id: "u1", occurred_at: ago(40) });
  for (const decision of ["approve", "reject"]) for (const days of [13, 20]) put(db, "emergent_quality_history", { id: `${decision}${days}`, decision, created_at: ago(days) });
  const r = await pruneRetainedLogs(db, { archiveRoot });
  assert.ok(r.every((x) => x.ok || /no such/.test(x.reason)));
  const ids = (t) => db.prepare(`SELECT id FROM ${t} ORDER BY id`).all().map((x) => x.id);
  assert.deepEqual(ids("embodied_signal_log").filter((id) => !id.startsWith("sensor")), ["fading"]);
  assert.equal(count(db, "embodied_signal_log"), 1201, "a signal with no decay keeps its week");
  assert.deepEqual(ids("affect_events_log"), ["felt10", "felt6", "tick6", "zero6", "zeroMs6"]);
  assert.deepEqual(ids("emergent_quality_history"), ["approve13", "reject13", "reject20"]);
});

test("a conversation still open a week after it expired is deleted even if no sweep closed it", async () => {
  const { db, archiveRoot } = fresh();
  for (const [id, days] of [["old", 8], ["recent", 2], ["talking", -1]]) put(db, "npc_conversations", { id, npc_a: "a", npc_b: "b", expires_at: sec(days), status: "active" });
  await pruneRetainedLogs(db, { archiveRoot });
  assert.deepEqual(db.prepare("SELECT id, status FROM npc_conversations ORDER BY id").all(), [{ id: "recent", status: "active" }, { id: "talking", status: "active" }]);
});

test("messages and tasks still pending after a day go; answered ones and tasks under way stay", async () => {
  const { db, archiveRoot } = fresh();
  put(db, "emergent_tasks", { id: "underway", status: "active", created_at: ago(40) });
  for (const [t, col] of [["emergent_tasks", "created_at"], ["emergent_communications", "initiated_at"]]) for (const [id, status, days] of [["stuck", "pending", 2], ["waiting", "pending", 0.5], ["done", "completed", 2]]) put(db, t, { id, status, [col]: ago(days) });
  await pruneRetainedLogs(db, { archiveRoot });
  const ids = (t) => db.prepare(`SELECT id FROM ${t} ORDER BY id`).all().map((x) => x.id);
  assert.deepEqual(ids("emergent_tasks"), ["done", "underway", "waiting"]);
  assert.deepEqual(ids("emergent_communications"), ["done", "waiting"]);
});
