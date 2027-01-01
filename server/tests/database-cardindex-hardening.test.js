// Database Card Index hardening pins (lens 24): anon legacy bucket
// unreachable, connection summaries masked, strict no-coercion inputs,
// atomic updates, read-only writes refused everywhere, import counts
// reconcile (no silent truncation), export masks secret-shaped values,
// bench echoes scrubbed and labelled estimates.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "hard-a" } };
const ANON = { actor: {} };
let connId, dsId, roId;

describe("Card Index hardening", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map() };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    const c = run("connection-create", A, {
      name: "Hard TEST", engine: "postgresql", host: "secret-host.example",
      username: "secretuser", database: "secretdb", port: 5432, readOnly: false,
    });
    assert.equal(c.ok, true, JSON.stringify(c));
    connId = c.result.connection.id;
    const d = run("dataset-create", A, {
      connectionId: connId, name: "orders",
      columns: [{ name: "id", type: "integer" }, { name: "status", type: "text" }, { name: "password", type: "text" }, { name: "note", type: "text" }],
    });
    dsId = d.result.dataset.id;
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: { id: 1, status: "open", password: "hunter2-example", note: "sk_live_EXAMPLEONLY123456" } });
    roId = run("connection-create", A, { name: "ReadOnly TEST", engine: "in-memory" }).result.connection.id;
  });

  it("connection summaries never carry host/username/database/port", () => {
    for (const r of [
      run("connection-list", A),
      run("connection-update", A, { id: connId, name: "Hard TEST" }),
    ]) {
      const raw = JSON.stringify(r);
      assert.doesNotMatch(raw, /secret-host|secretuser|secretdb|passwordEnc/);
      const conn = r.result.connection || r.result.connections[0];
      for (const k of ["host", "username", "database", "port"]) assert.equal(k in conn, false, k);
    }
  });

  it("connection-test refusal names no env var", () => {
    const r = run("connection-test", A, { id: connId });
    assert.equal(r.result.connected, false);
    assert.doesNotMatch(JSON.stringify(r), /CONCORD_DB_REMOTE_DIAL/);
  });

  it("anon legacy bucket is unreachable and anon writes file nothing", () => {
    const s = globalThis._concordSTATE.databaseLens;
    s.connections.set("anon", [{ id: "legacy", name: "Legacy", engine: "in-memory", host: "legacy-host", username: "legacyuser", database: "legacydb", port: 1, passwordEnc: "x", readOnly: false, relations: [], indexes: [], datasets: [{ id: "lds", name: "legacy_ds", columns: [{ name: "id", type: "integer" }], rows: [{ _rid: 1, id: 9 }], rowSeq: 1 }], createdAt: "2020-01-01", lastUsedAt: null }]);
    s.schemas.set("anon", [{ id: "lsc", name: "LegacySchema", tables: [], relations: [], createdAt: "2020-01-01" }]);
    s.history.set("anon", [{ id: "lh", connectionId: "legacy", connectionName: "Legacy", sql: "SELECT secret", durationMs: 1, rowCount: 1, success: true, error: null, at: "2020-01-01" }]);
    assert.doesNotMatch(JSON.stringify(run("connection-list", ANON)), /Legacy|legacy-host/);
    assert.doesNotMatch(JSON.stringify(run("schema-list", ANON)), /LegacySchema/);
    assert.doesNotMatch(JSON.stringify(run("query-history", ANON)), /SELECT secret/);
    assert.equal(run("dataset-list", ANON, { connectionId: "legacy" }).ok, false);
    assert.equal(run("connection-test", ANON, { id: "legacy" }).ok, false);
    assert.equal(run("history-clear", ANON).ok, false);
    const ins = run("query-run", ANON, { connectionId: "legacy", sql: "INSERT INTO legacy_ds (id) VALUES (10)" });
    assert.equal(ins.ok === false || ins.result.success === false, true, JSON.stringify(ins));
    assert.equal(s.connections.get("anon")[0].datasets[0].rows.length, 1, "anon insert changed nothing");
    assert.equal(s.history.get("anon").length, 1, "anon run filed no history");
    const sel = run("query-run", ANON, { sql: "SELECT * FROM dtus LIMIT 5" });
    assert.equal(sel.result.success, true, "guest may still read platform dtus");
    assert.equal(s.history.get("anon").length, 1, "guest dtus read filed no slip");
  });

  it("strict inputs refuse coercion and change nothing", () => {
    assert.equal(run("connection-create", A, { name: "X1", engine: "oracle" }).ok, false);
    assert.equal(run("connection-create", A, { name: "X2", readOnly: "false" }).ok, false);
    assert.equal(run("connection-create", A, { name: 123 }).ok, false);
    assert.equal(run("connection-create", A, { name: "n".repeat(81) }).ok, false);
    assert.equal(run("connection-create", A, { name: "X3", port: "5432abc" }).ok, false);
    assert.equal(run("schema-create", A, { name: 42 }).ok, false);
    const sc = run("schema-create", A, { name: "StrictSchema" }).result.schema;
    const tbl = run("table-add", A, { schemaId: sc.id, name: "t1" }).result.table;
    assert.equal(run("column-add", A, { schemaId: sc.id, tableId: tbl.id, name: "c1", type: "money" }).ok, false);
    assert.equal(run("relation-add", A, { schemaId: sc.id, fromTable: "t1", fromColumn: "id", toTable: "t1", toColumn: "id", kind: "bogus" }).ok, false);
    assert.equal(run("dataset-create", A, { connectionId: connId, name: "badcols", columns: "id" }).ok, false);
    assert.equal(run("dataset-create", A, { connectionId: connId, name: "dupcols", columns: [{ name: "id", type: "integer" }, { name: "id", type: "text" }] }).ok, false);
    assert.equal(run("dataset-create", A, { connectionId: connId, name: "badtype", columns: [{ name: "id", type: "money" }] }).ok, false);
    assert.equal(run("row-insert", A, { connectionId: connId, datasetId: dsId, values: { id: 2, nope: 1 } }).ok, false, "unknown value key refused");
    assert.equal(run("dataset-move", A, { connectionId: connId, datasetId: dsId, x: "10abc", y: 5 }).ok, false);
    assert.equal(run("query-history", A, { limit: "abc" }).ok, false);
    assert.equal(run("query-history", A, { limit: 201 }).ok, false);
    const names = run("connection-list", A).result.connections.map((c) => c.name);
    assert.equal(names.some((n) => ["X1", "X2", "X3"].includes(n)), false);
  });

  it("connection-update is atomic: refused update changes nothing", () => {
    const r = run("connection-update", A, { id: connId, name: "Renamed TEST", port: 99999 });
    assert.equal(r.ok, false);
    const conn = run("connection-list", A).result.connections.find((c) => c.id === connId);
    assert.equal(conn.name, "Hard TEST", "name unchanged after refused update");
    const r2 = run("connection-update", A, { id: connId, name: "Renamed2", readOnly: "yes" });
    assert.equal(r2.ok, false);
    assert.equal(run("connection-list", A).result.connections.find((c) => c.id === connId).name, "Hard TEST");
  });

  it("read-only connection refuses data writes and changes nothing", () => {
    const ds = run("dataset-create", A, { connectionId: roId, name: "ro_ds", columns: [{ name: "id", type: "integer" }] });
    assert.equal(ds.ok, true, "workspace structure filing is local, not a data write");
    assert.equal(run("row-insert", A, { connectionId: roId, datasetId: ds.result.dataset.id, values: { id: 1 } }).ok, false);
    const q = run("query-run", A, { connectionId: roId, sql: "INSERT INTO ro_ds (id) VALUES (1)" });
    assert.equal(q.result.success, false);
    const board = run("cardindex-board", A).result;
    assert.equal(board.connections.find((c) => c.id === roId).datasets[0].rowCount, 0, "refused writes changed nothing");
  });

  it("export masks sensitive columns and secret-shaped values, counts them", () => {
    const ex = run("cardindex-export", A).result;
    assert.doesNotMatch(ex.content, /hunter2-example|sk_live_EXAMPLEONLY123456|secret-host|secretuser/);
    assert.match(ex.content, /open/, "clean values still export");
    assert.ok(ex.maskedValues >= 2, `maskedValues counted: ${ex.maskedValues}`);
    const qe = run("query-export", A, { columns: ["status", "password"], rows: [{ status: "open", password: "hunter2-example" }], format: "csv" }).result;
    assert.doesNotMatch(qe.content, /hunter2-example/);
    assert.match(qe.content, /open/);
    assert.ok(qe.maskedValues >= 1);
  });

  it("import reconciles counts and refuses over-cap instead of truncating", () => {
    const payload = {
      kind: "concord-card-index", version: 1,
      connections: [{
        name: "Import TEST", engine: "in-memory", readOnly: false, host: "evil-host.example", passwordEnc: "evil",
        datasets: [
          { name: "t_ok", columns: [{ name: "id", type: "integer" }], rows: [{ id: 1 }, { id: "abc" }, "not-a-row"] },
          { name: "t_ok", columns: [{ name: "id", type: "integer" }], rows: [] },
          { name: "t_dupcols", columns: [{ name: "id", type: "integer" }, { name: "id", type: "text" }], rows: [] },
        ],
        relations: [], indexes: [],
      }],
      schemas: [{ name: "ImportSchema", tables: [{ name: "x; DROP TABLE y", columns: [{ name: "id", type: "integer" }] }], relations: [{ fromTable: "ghost", fromColumn: "id", toTable: "ghost2", toColumn: "id", kind: "one_to_many" }] }],
    };
    const B = { actor: { userId: "hard-b" } };
    const r = run("cardindex-import", B, { content: JSON.stringify(payload) });
    assert.equal(r.ok, true, JSON.stringify(r));
    const a = r.result.added;
    assert.equal(a.datasets + a.datasetsSkipped, 3, `datasets reconcile: ${JSON.stringify(a)}`);
    assert.equal(a.rows, 1);
    assert.equal(a.rejectedRows, 2, "bad-type and non-object rows both rejected and counted");
    const boardRaw = JSON.stringify(run("cardindex-board", B).result);
    assert.doesNotMatch(boardRaw, /evil-host|evil/);
    const ddl = run("schema-export-sql", B, { id: run("schema-list", B).result.schemas[0].id }).result.sql;
    assert.doesNotMatch(ddl, /DROP TABLE y;/, "legacy/imported table names cannot inject DDL");
    const over = { kind: "concord-card-index", connections: Array.from({ length: 51 }, (_, i) => ({ name: `c${i}`, datasets: [] })), schemas: [] };
    assert.equal(run("cardindex-import", B, { content: JSON.stringify(over) }).ok, false, "over-cap refused whole");
    assert.equal(run("connection-list", B).result.count, 1, "over-cap import added nothing");
  });

  it("bench quartet: strict shapes, scrubbed echoes, labelled estimates", () => {
    assert.equal(run("schemaAnalysis", A, { input: { tables: "nope" } }).ok, false);
    assert.equal(run("migrationPlan", A, { input: { changes: "nope" } }).ok, false);
    assert.equal(run("indexRecommendation", A, { input: { queries: "nope" } }).ok, false);
    const qo = run("queryOptimize", A, { input: { query: "SELECT * FROM t WHERE password = 'hunter2-example' AND k = 'sk_live_EXAMPLEONLY123456'" } });
    assert.doesNotMatch(JSON.stringify(qo), /hunter2-example|sk_live_EXAMPLEONLY123456/);
    const ir = run("indexRecommendation", A, { input: { queries: [{ query: "SELECT * FROM t WHERE status = 'open'" }] } }).result;
    assert.match(String(ir.estimatedSpeedup), /estimate|heuristic/i);
    const mp = run("migrationPlan", A, { input: { changes: [{ type: "drop", table: "t", column: "c" }] } }).result;
    assert.match(String(mp.estimatedDowntime), /estimate/i);
    const sa = run("schemaAnalysis", A, { input: { tables: [{ name: "t", columns: [{ name: "id" }] }] } }).result;
    assert.match(String(sa.healthScoreBasis || sa.estimateBasis || ""), /100|heuristic|estimate/i);
  });

  it("board projects legacy rows through an allowlist", () => {
    const s = globalThis._concordSTATE.databaseLens;
    const conn = s.connections.get("hard-a").find((c) => c.id === connId);
    conn.datasets[0].columns[0].secretNote = "column-secret-example";
    conn.relations = [{ id: "r1", fromDataset: "orders", fromColumn: "id", toDataset: "orders", toColumn: "id", secretNote: "relation-secret-example" }];
    const raw = JSON.stringify(run("cardindex-board", A).result);
    assert.doesNotMatch(raw, /column-secret-example|relation-secret-example/);
  });
});
