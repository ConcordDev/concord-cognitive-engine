// October's log rows were still in the live database in December: the cleanup
// was a heartbeat, and a host with 16 GB or less pauses every heartbeat. These
// run it against the real schema.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { pruneLog, runLogRetention, startLogRetention, capPositiveInteractions, capEmbeddings, RETAINED_LOGS } from "../lib/log-retention.js";
import { aggregateBilledTelemetry } from "../lib/runtime/provider-billing.js";
import { compactDatabase } from "../scripts/compact-db.mjs";
import { recordIdleOutcome } from "../lib/idle-budget.js";

const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days) => NOW - days * DAY;
const sec = (days) => Math.floor(ago(days) / 1000);
let root, template;

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "log-cleanup-"));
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
  db.pragma("ignore_check_constraints = ON"); // put() fills required text with "x"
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

const WINDOWS = {
  emergent_activity_feed: ["created_at", 14, "ms"],
  inference_spans: ["recorded_at", 14, "text"],
  emergent_communications: ["initiated_at", 14, "ms"],
  event_timeline_log: ["created_at", 14, "s"],
  emergent_quality_history: ["created_at", 30, "ms"],
  skill_experience_events: ["timestamp", 30, "s"],
  affect_events_log: ["occurred_at", 30, "s"],
  provider_billing_telemetry: ["created_at", 30, "s"],
  embodied_signal_log: ["observed_at", 7, "s"],
  runtime_execution_ledger: ["created_at", 30, "s"],
  dhtp_metrics: ["created_at", 30, "s"],
  dhtp_field_outcomes: ["created_at", 30, "s"],
  creature_affect_trace: ["occurred_at", 30, "s"],
  combat_flows: ["ts", 30, "s"],
  npc_schedules: ["generated_at", 3, "s"],
  npc_ambition_log: ["logged_at", 30, "s"],
  economy_flows: ["occurred_at", 30, "s"],
  ecology_imbalance_log: ["resolved_at", 30, "s"],
  npc_travel_intents: ["created_at", 30, "s"],
  faction_strategy_log: ["occurred_at", 90, "s"],
  goddess_dispatches: ["composed_at", 90, "s"],
  world_consequences: ["created_at", 30, "ms"],
  forward_predictions: ["expires_at", 30, "s"],
  emergent_observations: ["created_at", 60, "ms"],
  health_check_log: ["checked_at", 30, "s"],
  runtime_workspace_snapshots: ["created_at", 30, "s"],
  pce_bench_runs: ["created_at", 30, "s"],
  pce_metrics: ["created_at", 30, "s"],
  pce_transform_log: ["created_at", 30, "s"],
};
// Rows no shorter window applies to.
const ORDINARY = { emergent_communications: { status: "responded" }, emergent_quality_history: { decision: "reject" }, affect_events_log: { magnitude: 0.4 },
  ecology_imbalance_log: { get signature() { return `s_${n++}`; } }, npc_schedules: { get npc_id() { return `npc_${n++}`; } }, npc_travel_intents: { status: "arrived" }, world_consequences: { actor_kind: "system", target_kind: "creature", importance: 0.4 } };
const NOT_ARCHIVED = ["event_timeline_log", "embodied_signal_log", "provider_billing_telemetry", "npc_schedules", "health_check_log",
  "runtime_workspace_snapshots", "pce_bench_runs", "pce_metrics", "pce_transform_log"];

test("every log keeps its own window on the real schema, and the archived ones land on disk first", async () => {
  const { db, archiveRoot } = fresh();
  const at = (kind, days) => kind === "ms" ? ago(days) : kind === "s" ? sec(days) : new Date(ago(days)).toISOString().slice(0, 19).replace("T", " ");
  for (const [table, [col, days, kind]] of Object.entries(WINDOWS)) {
    for (let i = 0; i < 3; i++) put(db, table, { ...ORDINARY[table], [col]: at(kind, days + 2) });
    put(db, table, { ...ORDINARY[table], [col]: at(kind, days - 1) });
  }
  const r = await runLogRetention(db, { archiveRoot });
  assert.deepEqual(r.errors, {});
  assert.deepEqual(r.unfinished, []);
  for (const [table, [, days, kind]] of Object.entries(WINDOWS)) {
    assert.equal(count(db, table), 1, table);
    const file = path.join(archiveRoot, table, `${new Date(kind === "ms" ? ago(days + 2) : sec(days + 2) * 1000).toISOString().slice(0, 10)}.jsonl.gz`);
    assert.equal(fs.existsSync(file), !NOT_ARCHIVED.includes(table), `${table} archive`);
    if (!NOT_ARCHIVED.includes(table)) assert.equal(zlib.gunzipSync(fs.readFileSync(file)).toString().trim().split("\n").length, 3, table);
  }
});

test("what people and NPCs did, and anything still open, stays however old it is", async () => {
  const { db, archiveRoot } = fresh();
  const old = { created_at: ago(400) };
  put(db, "world_consequences", { ...old, actor_kind: "player", target_kind: "npc", importance: 0.2 });
  put(db, "world_consequences", { ...old, actor_kind: "npc", target_kind: "npc", importance: 0.2 });
  put(db, "world_consequences", { ...old, actor_kind: "system", target_kind: "npc", importance: 0.2 });
  put(db, "world_consequences", { ...old, actor_kind: "world", importance: 0.9 });
  put(db, "npc_travel_intents", { status: "pending", created_at: sec(400) });
  put(db, "ecology_imbalance_log", { created_at: sec(400), resolved_at: null });
  put(db, "forward_predictions", { expires_at: sec(400), realised_at: sec(401) });
  const r = await runLogRetention(db, { archiveRoot });
  assert.deepEqual([r.errors, r.removed], [{}, {}]);
});

test("the citizens' daily counters go a whole day at a time, once the table exists", async () => {
  const { db, archiveRoot } = fresh();
  assert.deepEqual((await runLogRetention(db, { archiveRoot })).errors, {});
  recordIdleOutcome(db, "em_new", "deterministic");
  const today = db.prepare("SELECT day FROM emergent_idle_daily").get().day;
  const day = (days) => new Date(ago(days)).toISOString().slice(0, 10);
  for (const d of [day(40), day(39), day(20)]) for (let i = 0; i < 25; i++) put(db, "emergent_idle_daily", { emergent_id: `em_${i}`, day: d });
  await runLogRetention(db, { archiveRoot, batchSize: 10 });
  assert.deepEqual(db.prepare("SELECT DISTINCT day FROM emergent_idle_daily ORDER BY day").all().map((x) => x.day), [day(20), today]);
  assert.equal(count(db, "emergent_idle_daily", `day = '${day(20)}'`), 25);
});

test("no clean-up reads a whole table to find a row it already has", async () => {
  // Deleting the daily counters by `day`, which has no index of its own, held the server for 12 s.
  const { db, archiveRoot } = fresh();
  recordIdleOutcome(db, "em_new", "deterministic"); // makes its table
  const deletes = new Set();
  const spy = new Proxy(db, { get(t, k) {
    if (k === "prepare") return (sql) => { if (/^\s*DELETE/i.test(sql)) deletes.add(sql); return t.prepare(sql); };
    return typeof t[k] === "function" ? t[k].bind(t) : t[k];
  } });
  for (const spec of RETAINED_LOGS) assert.equal((await pruneLog(spy, spec, { archiveRoot })).ok, true, spec.table);
  assert.equal(new Set([...deletes].map((q) => q.match(/FROM (\w+)/)[1])).size, new Set(RETAINED_LOGS.map((s) => s.table)).size);
  for (const sql of deletes) {
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("x").map((r) => r.detail).join("; ");
    assert.doesNotMatch(plan, /\bSCAN\b/, `${sql} -> ${plan}`);
  }
});

test("a task waiting or a message unanswered for a day goes; younger ones and tasks under way stay", async () => {
  const { db, archiveRoot } = fresh();
  put(db, "emergent_tasks", { status: "active", created_at: ago(90) });
  for (let i = 0; i < 5; i++) put(db, "emergent_tasks", { status: "failed", created_at: ago(20) });
  for (const [table, col] of [["emergent_tasks", "created_at"], ["emergent_communications", "initiated_at"]]) {
    for (let i = 0; i < 25; i++) put(db, table, { status: "pending", [col]: ago(2) });
    put(db, table, { status: "pending", [col]: ago(0.9) });
  }
  put(db, "emergent_tasks", { status: "failed", created_at: ago(2) });
  put(db, "emergent_communications", { status: "responded", initiated_at: ago(5) });
  await runLogRetention(db, { archiveRoot, batchSize: 10 });
  assert.equal(count(db, "emergent_tasks", "status = 'pending'"), 1);
  assert.equal(count(db, "emergent_tasks", "status = 'active'"), 1);
  assert.equal(count(db, "emergent_tasks", "status = 'failed'"), 1);
  assert.equal(count(db, "emergent_communications", "status = 'pending'"), 1);
  assert.equal(count(db, "emergent_communications", "status = 'responded'"), 1);
});

test("an expired conversation is closed, and deleted a week after it expired", async () => {
  const { db, archiveRoot } = fresh();
  const talk = (id, days, status = "active") => put(db, "npc_conversations", { id, npc_a: "a", npc_b: "b", expires_at: sec(days), status });
  for (let i = 0; i < 25; i++) talk(`old${i}`, 40);
  talk("justOver", 1);
  talk("stillTalking", -1);
  const r = await runLogRetention(db, { archiveRoot, batchSize: 10 });
  assert.equal(r.closed, 26);
  assert.deepEqual(db.prepare("SELECT id, status FROM npc_conversations ORDER BY id").all(), [{ id: "justOver", status: "closed" }, { id: "stillTalking", status: "active" }]);
});

test("calls that cost something are kept 90 days, the rest 30", async () => {
  const { db, archiveRoot } = fresh();
  for (const days of [20, 45, 100]) {
    put(db, "macro_call_log", { ts: sec(days), status: "ok", cost_units: 0 });
    put(db, "macro_call_log", { ts: sec(days), status: "ok", cost_units: 2 });
    put(db, "macro_call_log", { ts: sec(days), status: "ok", cost_units: 0, cascade_payment_id: "p" });
  }
  await runLogRetention(db, { archiveRoot });
  assert.equal(count(db, "macro_call_log", "cost_units = 0 AND cascade_payment_id IS NULL"), 1);
  assert.equal(count(db, "macro_call_log", "cost_units > 0 OR cascade_payment_id IS NOT NULL"), 4);
});

test("billing rows go but every total stays the same", async () => {
  const { db, archiveRoot } = fresh();
  const bill = (days, extra) => put(db, "provider_billing_telemetry", { created_at: sec(days), path: "chat", model: "m", prompt_tokens: 100, completion_tokens: 10, total_usd: 0.5, latency_ms: 200, ...extra });
  for (let i = 0; i < 4; i++) bill(40, { mission_id: "m1", latency_ms: 400 });
  for (let i = 0; i < 3; i++) bill(41, {});
  bill(2, {});
  const before = aggregateBilledTelemetry(db);
  const mission = aggregateBilledTelemetry(db, { missionId: "m1" });
  assert.equal(before.invocations, 8);
  await runLogRetention(db, { archiveRoot, batchSize: 2 });
  assert.equal(count(db, "provider_billing_telemetry"), 1);
  assert.deepEqual(aggregateBilledTelemetry(db), before);
  assert.deepEqual(aggregateBilledTelemetry(db, { missionId: "m1" }), mission);
  assert.equal(aggregateBilledTelemetry(db, { path: "nothing" }).invocations, 0);

  // One row can cover a hundred calls; its tokens and cost are already their total.
  bill(40, { path: "background", detail_json: JSON.stringify({ calls: 100 }) });
  await runLogRetention(db, { archiveRoot });
  const s = aggregateBilledTelemetry(db, { path: "background" });
  assert.deepEqual([s.invocations, s.promptTokens, s.totalUsd, s.avgLatencyMs], [100, 100, 0.5, 200]);
});

test("a rollup that fails deletes nothing", async () => {
  const { db, archiveRoot } = fresh();
  put(db, "provider_billing_telemetry", { created_at: sec(40) });
  db.exec("DROP TABLE provider_billing_daily");
  const r = await runLogRetention(db, { archiveRoot });
  assert.match(r.errors["provider_billing_telemetry:30d"], /provider_billing_daily/);
  assert.equal(count(db, "provider_billing_telemetry"), 1);
});

test("training rows are capped per brain, newest kept", () => {
  const { db, archiveRoot } = fresh();
  for (const brain of ["utility", "conscious"]) for (let i = 1; i <= 8; i++) put(db, "brain_interactions", { id: `${brain}${i}`, brain_id: brain, outcome: "positive", created_at: sec(i) });
  put(db, "brain_interactions", { id: "waiting", brain_id: "utility", outcome: "pending", created_at: sec(100) });
  while (!capPositiveInteractions(db, { archiveRoot, keep: 3, batchSize: 2 }).done);
  assert.deepEqual(db.prepare("SELECT id FROM brain_interactions ORDER BY id").all().map((r) => r.id),
    ["conscious1", "conscious2", "conscious3", "utility1", "utility2", "utility3", "waiting"]);
});

test("stored vectors are capped in every model's table, oldest out first", () => {
  const { db } = fresh();
  for (const t of ["embedding_cache", "embedding_cache__small"]) {
    db.exec(`CREATE TABLE IF NOT EXISTS ${t} (dtu_id TEXT PRIMARY KEY, embedding BLOB NOT NULL, hash TEXT, created_at TEXT NOT NULL)`);
    for (let i = 0; i < 9; i++) db.prepare(`INSERT INTO ${t} VALUES (?, x'00', NULL, 'x')`).run(`d${i}`);
  }
  while (!capEmbeddings(db, { keep: 4, batchSize: 2 }).done);
  for (const t of ["embedding_cache", "embedding_cache__small"]) assert.deepEqual(db.prepare(`SELECT dtu_id FROM ${t} ORDER BY rowid`).all().map((r) => r.dtu_id), ["d5", "d6", "d7", "d8"]);
});

test("what people made can't be pruned, even by asking", async () => {
  const { db, archiveRoot } = fresh();
  for (const table of ["dtus", "dtu_store", "chat_messages", "social_posts", "posts", "marketplace_listings", "users", "user_photos", "artifacts", "creative_artifacts"]) {
    const r = await pruneLog(db, { table, tsColumn: "created_at", tsKind: "s", keyColumn: "id", defaultDays: 1 }, { archiveRoot });
    assert.equal(r.ok, false, table);
    assert.match(r.reason, /never pruned/);
    assert.ok(!RETAINED_LOGS.some((s) => s.table === table));
  }
});

test("a backlog drains over several short runs", async () => {
  const { db, archiveRoot } = fresh();
  const ins = db.prepare("INSERT INTO skill_experience_events (id, skill_dtu_id, world_id, event_type, experience_gained, timestamp) VALUES (?, 's', 'w', 'e', 1, ?)");
  db.transaction(() => { for (let i = 0; i < 3000; i++) ins.run(`e${i}`, sec(60)); })();
  let runs = 0, left = 3000, r;
  do {
    r = await runLogRetention(db, { archiveRoot, budgetMs: 40, batchSize: 100 });
    const now = count(db, "skill_experience_events");
    // On a busy machine 40 ms can be gone before this table's turn, so one run may remove nothing.
    assert.ok(now <= left);
    left = now;
  } while (r.unfinished.length && ++runs < 200);
  assert.equal(left, 0);
  assert.ok(runs > 0, "one short run is not enough for all of it");
});

test("it runs on a clock of its own, and again", async () => {
  const { db, archiveRoot } = fresh();
  put(db, "embodied_signal_log", { observed_at: sec(30) });
  const seen = [];
  const stop = startLogRetention(db, { archiveRoot, firstMs: 1, everyMs: 1, log: (level, name, r) => seen.push([level, name, r.removed]) });
  const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => { setTimeout(r, 10); }); assert.ok(ok()); };
  await until(() => count(db, "embodied_signal_log") === 0);
  put(db, "embodied_signal_log", { observed_at: sec(30) });
  await until(() => count(db, "embodied_signal_log") === 0);
  stop();
  await until(() => seen.length >= 2);
  assert.deepEqual(seen[0], ["info", "log_retention", { "embodied_signal_log:7d": 1 }]);

  // The heartbeat registry is what a small host pauses, so it must not be there.
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(server, /startLogRetention\(db, \{/);
  assert.doesNotMatch(server, /registerHeartbeat\("(activity-log-retention|event-timeline-prune)"/);
});

test("compacting is by hand, refuses while the server is up, and leaves search working", () => {
  const { db, file } = fresh();
  db.pragma("journal_mode = WAL");
  const add = db.prepare("INSERT INTO dtus (id, title, body_json, tags_json, owner_user_id) VALUES (?, ?, ?, '[]', 'u')");
  for (let i = 0; i < 400; i++) add.run(`d${i}`, `note word${i}`, JSON.stringify({ t: "x".repeat(4000) }));
  db.exec("DELETE FROM dtus WHERE CAST(substr(id, 2) AS INTEGER) < 390");
  const find = (d, word) => d.prepare("SELECT d.id FROM dtus_fts f JOIN dtus d ON d.rowid = f.rowid WHERE dtus_fts MATCH ?").all(word).map((r) => r.id);
  assert.deepEqual(find(db, "word395"), ["d395"]);

  assert.match(compactDatabase(file, { yes: true }).reason, /in use/);
  db.close();
  assert.match(compactDatabase(file, { yes: true, freeBytes: () => 10 }).reason, /free beside the database/);
  assert.ok(compactDatabase(file).wouldSave > 1e6);
  assert.ok(!fs.existsSync(`${file}.before-compact`), "asking changes nothing");

  const r = compactDatabase(file, { yes: true });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.after < r.before - 1e6);
  assert.ok(fs.existsSync(r.kept));
  const again = new Database(file);
  assert.deepEqual(find(again, "word395"), ["d395"]);
  assert.equal(count(again, "dtus"), 10);
  again.close();
});
