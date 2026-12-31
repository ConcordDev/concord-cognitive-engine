// Database AUDIT-24 cure pins: one anon predicate everywhere, one
// tokenized sensitive-label classifier (scrub/mask/explain/errors),
// typed+scrubbed legacy projection, strict designer + bench inputs,
// read-only destruction refused, empty-table DDL valid-or-omitted.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure-a" } };
let connId, dsId, roId, roDsId, rwId;

describe("AUDIT-24 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    const s = globalThis._concordSTATE.databaseLens;
    for (const id of ["anon", "anonymous", "guest", "Guest", "ANON", "Anonymous", " guest "]) {
      s.connections.set(id, [{ id: "legacy-" + id, name: "Legacy-" + id, engine: "in-memory", host: "lh", username: "lu", database: "ld", port: 1, passwordEnc: "x", readOnly: false, relations: [], indexes: [], datasets: [{ id: "lds", name: "legacy_ds", columns: [{ name: "id", type: "integer" }], rows: [{ _rid: 1, id: 9 }], rowSeq: 1, x: 1, y: 1 }], createdAt: "2020", lastUsedAt: null }]);
      s.schemas.set(id, [{ id: "lsc", name: "LegacySchema-" + id, tables: [{ id: "lt", name: "lt", columns: [{ id: "lc", name: "id", type: "integer" }] }], relations: [], createdAt: "2020" }]);
      s.history.set(id, [{ id: "lh", connectionId: "legacy", connectionName: "Legacy", sql: "SELECT 1", durationMs: 1, rowCount: 1, success: true, error: "boom credential=LEGACYERRPW", at: "2020-01-01" }]);
    }
    connId = run("connection-create", A, { name: "Main", engine: "in-memory", readOnly: false }).result.connection.id;
    dsId = run("dataset-create", A, {
      connectionId: connId, name: "orders",
      columns: [
        { name: "id", type: "integer" }, { name: "userPassword", type: "text" },
        { name: "authToken", type: "text" }, { name: "passwordHash", type: "text" },
        { name: "client_secret", type: "text" }, { name: "apiKey", type: "text" },
        { name: "sessionId", type: "text" }, { name: "author", type: "text" },
        { name: "secretary", type: "text" }, { name: "note", type: "text" },
      ],
    }).result.dataset.id;
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: { id: 1, userPassword: "PWONE", authToken: "TOKONE", passwordHash: "HASHONE", client_secret: "CSECONE", apiKey: "KEYONE", sessionId: "SESSONE", author: "Ada TEST", secretary: "Grace TEST", note: "plain note" } });
    roId = run("connection-create", A, { name: "RO", readOnly: true }).result.connection.id;
    roDsId = run("dataset-create", A, { connectionId: roId, name: "rods", columns: [{ name: "id", type: "integer" }] }).result.dataset.id;
    rwId = run("connection-create", A, { name: "RW", readOnly: false }).result.connection.id;
  });

  it("every anon spelling is signed-out on board/export/list/history/detail", () => {
    for (const id of ["anon", "anonymous", "guest", "Guest", "ANON", "Anonymous", " guest ", "", null]) {
      const ctx = id == null ? { actor: {} } : { actor: { userId: id } };
      const board = run("cardindex-board", ctx);
      assert.equal(board.result.viewer.signedIn, false, `board ${JSON.stringify(id)}`);
      assert.doesNotMatch(JSON.stringify(board), /Legacy|legacy_ds|LEGACY/, `board ${id}`);
      assert.equal(run("cardindex-export", ctx).ok, false, `export ${id}`);
      assert.doesNotMatch(JSON.stringify(run("connection-list", ctx)), /Legacy/, `list ${id}`);
      assert.doesNotMatch(JSON.stringify(run("query-history", ctx)), /LEGACY|Legacy/, `history ${id}`);
      assert.doesNotMatch(JSON.stringify(run("schema-list", ctx)), /LegacySchema/, `schemas ${id}`);
      assert.equal(run("schema-detail", ctx, { id: "lsc" }).ok, false, `detail ${id}`);
      assert.equal(run("schema-export-sql", ctx, { id: "lsc" }).ok, false, `ddl ${id}`);
      assert.equal(run("dataset-list", ctx, { connectionId: "legacy-" + id }).ok, false, `datasets ${id}`);
      assert.doesNotMatch(JSON.stringify(run("sql-autocomplete", ctx, { connectionId: "legacy-" + id, prefix: "leg" })), /legacy_ds/, `autocomplete ${id}`);
      const q = run("query-run", ctx, { sql: "SELECT * FROM legacy_ds" });
      assert.equal(q.result?.success, false, `guest legacy_ds ${id}`);
      const ex = run("query-explain", ctx, { sql: "SELECT * FROM legacy_ds" });
      assert.match(String(ex.result?.error || ""), /not found/, `explain legacy ${id}`);
    }
  });

  it("tokenized classifier masks camel/snake/kebab sensitive columns, benign controls export", () => {
    const ex = run("cardindex-export", A).result;
    for (const secret of ["PWONE", "TOKONE", "HASHONE", "CSECONE", "KEYONE", "SESSONE"]) {
      assert.equal(ex.content.includes(secret), false, `export ${secret}`);
    }
    assert.match(ex.content, /Ada TEST/, "author is benign");
    assert.match(ex.content, /Grace TEST/, "secretary is benign");
    assert.match(ex.content, /plain note/);
    const cols = ["userPassword", "authToken", "passwordHash", "client_secret", "apiKey", "access-token", "sessionId", "cookieValue", "privateKey", "creditCard", "ssn", "author", "note"];
    const row = Object.fromEntries(cols.map((c) => [c, "V_" + c]));
    row.author = "Ada TEST"; row.note = "plain note";
    for (const format of ["csv", "json"]) {
      const qe = run("query-export", A, { columns: cols, rows: [row], format }).result;
      for (const c of cols.slice(0, 11)) assert.equal(qe.content.includes("V_" + c), false, `${format} ${c}`);
      assert.match(qe.content, /Ada TEST/);
      assert.match(qe.content, /plain note/);
    }
  });

  it("scrub covers assignments, vendor shapes and WHERE literals in history/board/bench", () => {
    const sqls = [
      "SELECT * FROM orders WHERE note = 'credential=CREDAA'",
      "SELECT * FROM orders WHERE note = 'client_secret=CSECBB'",
      "SELECT * FROM orders WHERE note = 'auth_token=TOKCC'",
      "SELECT * FROM orders WHERE note = 'session=SESSDD'",
      "SELECT * FROM orders WHERE note = 'password: \"two words PWEE\"'",
      "SELECT * FROM orders WHERE note = 'sk-proj-EXAMPLEEXAMPLE1234567890'",
      "SELECT * FROM orders WHERE note = 'npm_EXAMPLEEXAMPLE1234567890'",
      "SELECT * FROM orders WHERE note = 'postgres://u:URLPWFF@h/db'",
      "SELECT * FROM orders WHERE userPassword = 'PLAINPWGG'",
      "SELECT * FROM orders WHERE authToken LIKE 'TOKLIKEHH'",
      "SELECT * FROM orders WHERE note = 'apiKey: KEYII'",
      "SELECT * FROM orders WHERE note = 'Bearer BEARERJJ1234567890'",
      "SELECT * FROM orders WHERE note = 'password: two words BAREPWKK'",
      "SELECT * FROM orders WHERE note = 'error: password: NESTPWLL'",
      "SELECT * FROM orders WHERE note = 'https://h.example/db?token=URLTOKMM'",
    ];
    for (const sql of sqls) run("query-run", A, { connectionId: connId, sql });
    const secrets = ["CREDAA", "CSECBB", "TOKCC", "SESSDD", "PWEE", "sk-proj-EXAMPLE", "npm_EXAMPLE", "URLPWFF", "PLAINPWGG", "TOKLIKEHH", "KEYII", "BEARERJJ", "BAREPWKK", "NESTPWLL", "URLTOKMM"];
    const hist = JSON.stringify(run("query-history", A, { limit: 50 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const secret of secrets) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    const qo = run("queryOptimize", A, { input: { query: "SELECT * FROM t WHERE credential='BENCHPW' AND userPassword='BENCHPW3'" } });
    assert.doesNotMatch(JSON.stringify(qo), /BENCHPW/);
    const mp = run("migrationPlan", A, { input: { changes: [{ type: "add", table: "t", column: "c", description: "set credential=BENCHPW2" }] } });
    assert.doesNotMatch(JSON.stringify(mp), /BENCHPW2/);
  });

  it("explain masks sensitive literals and labels its estimate basis", () => {
    const ex = run("query-explain", A, { connectionId: connId, sql: "SELECT * FROM orders WHERE userPassword = 'EXPLAINPW' AND note = 'plain'" });
    assert.doesNotMatch(JSON.stringify(ex), /EXPLAINPW/);
    assert.match(JSON.stringify(ex.result), /estimat/i, "basis labelled in server result");
    const typed = run("query-run", A, { connectionId: connId, sql: "EXPLAIN SELECT * FROM orders WHERE authToken = 'TYPEDPW'" });
    assert.doesNotMatch(JSON.stringify(typed), /TYPEDPW/);
    assert.match(JSON.stringify(typed.result), /estimat/i);
  });

  it("type errors never echo the raw rejected value", () => {
    const bad = run("row-insert", A, { connectionId: connId, datasetId: dsId, values: { id: "ERRPWVALUE" } });
    assert.equal(bad.ok, false);
    assert.doesNotMatch(JSON.stringify(bad), /ERRPWVALUE/);
    assert.match(bad.error, /column "id" expects integer/);
    const upd = run("row-update", A, { connectionId: connId, datasetId: dsId, rid: 1, column: "id", value: "UPDPWVALUE" });
    assert.doesNotMatch(JSON.stringify(upd), /UPDPWVALUE/);
    const sqlUpd = run("query-run", A, { connectionId: connId, sql: "UPDATE orders SET id = 'SQLPWVALUE' WHERE id = 1" });
    assert.doesNotMatch(JSON.stringify(sqlUpd), /SQLPWVALUE/);
    const sqlIns = run("query-run", A, { connectionId: connId, sql: "INSERT INTO orders (id) VALUES ('INSPWVALUE')" });
    assert.doesNotMatch(JSON.stringify(sqlIns), /INSPWVALUE/);
    const hist = JSON.stringify(run("query-history", A, { limit: 50 }));
    assert.doesNotMatch(hist, /SQLPWVALUE|INSPWVALUE/);
  });

  it("legacy projection is typed and scrubbed (history error, index name, x/y)", () => {
    const s = globalThis._concordSTATE.databaseLens;
    s.connections.get("cure-a").push({
      id: "legA", name: "LegA credential=CONNPW", engine: "in-memory", host: "lh2", username: "lu2", database: "ld2", port: 9, passwordEnc: "enc", readOnly: false,
      relations: [{ id: "r1", fromDataset: "orders", fromColumn: "id", toDataset: "orders", toColumn: "id", evil: "EVILREL" }],
      indexes: [{ id: "i1", name: "idx credential=INDEXPW", dataset: "orders", columns: ["id", { evil: "EVILIDXCOL" }], type: "btree", unique: "yes", sizeBytes: { evil: "EVILIDXSIZE" }, rowCount: "3", createdAt: "2020", evil: "EVILIDX" }],
      datasets: [{ id: "ldsA", name: "legds", columns: [{ name: "id", type: "integer", evil: "EVILCOL" }], rows: [{ _rid: 1, id: 1 }], rowSeq: 1, x: { evil: "EVILX" }, y: "EVILY" }],
      createdAt: "2020", lastUsedAt: null,
    });
    s.history.get("cure-a").unshift({ id: "lhA", connectionId: connId, connectionName: "Main credential= HISTNAMEPW", sql: "SELECT 1", durationMs: { evil: "EVILDUR" }, rowCount: "2", success: false, error: "fail credential=HISTERRPW", at: new Date().toISOString() });
    const board = JSON.stringify(run("cardindex-board", A));
    for (const evil of ["EVILREL", "EVILIDX", "EVILCOL", "EVILX", "EVILY", "INDEXPW", "HISTERRPW", "CONNPW", "lh2", "lu2"]) {
      assert.equal(board.includes(evil), false, `board ${evil}`);
    }
    const dl = run("dataset-list", A, { connectionId: "legA" });
    const dlRaw = JSON.stringify(dl);
    for (const evil of ["EVILREL", "EVILIDX", "EVILCOL", "EVILX", "EVILY", "INDEXPW"]) {
      assert.equal(dlRaw.includes(evil), false, `dataset-list ${evil}`);
    }
    assert.equal(typeof dl.result.datasets[0].x, "number");
    assert.equal(typeof dl.result.datasets[0].y, "number");
    const hist = JSON.stringify(run("query-history", A, { limit: 50 }));
    assert.doesNotMatch(hist, /HISTERRPW|HISTNAMEPW|EVILDUR/);
  });

  it("designer strict: non-string/over-long names refuse and change nothing", () => {
    const sc = run("schema-create", A, { name: "StrictDDL" }).result.schema;
    assert.equal(run("table-add", A, { schemaId: sc.id, name: 123 }).ok, false);
    assert.equal(run("table-add", A, { schemaId: sc.id, name: {} }).ok, false);
    assert.equal(run("table-add", A, { schemaId: sc.id, name: "t".repeat(100) }).ok, false);
    const tbl = run("table-add", A, { schemaId: sc.id, name: "t1" }).result.table;
    assert.equal(run("column-add", A, { schemaId: sc.id, tableId: tbl.id, name: {} }).ok, false);
    assert.equal(run("column-add", A, { schemaId: sc.id, tableId: tbl.id, name: "c".repeat(100) }).ok, false);
    assert.equal(run("schema-rename", A, { id: sc.id, name: 123 }).ok, false);
    assert.equal(run("schema-rename", A, { id: sc.id, name: "s".repeat(200) }).ok, false);
    assert.equal(run("table-rename", A, { schemaId: sc.id, tableId: tbl.id, name: 123 }).ok, false);
    assert.equal(run("table-rename", A, { schemaId: sc.id, tableId: tbl.id, name: "t".repeat(100) }).ok, false);
    const colId = tbl.columns[0].id;
    assert.equal(run("column-rename", A, { schemaId: sc.id, tableId: tbl.id, columnId: colId, name: {} }).ok, false);
    assert.equal(run("column-rename", A, { schemaId: sc.id, tableId: tbl.id, columnId: colId, name: "c".repeat(100) }).ok, false);
    assert.equal(run("relation-add", A, { schemaId: sc.id, fromTable: 123, fromColumn: "id", toTable: "t1", toColumn: "id" }).ok, false);
    const det = run("schema-detail", A, { id: sc.id }).result.schema;
    assert.equal(det.name, "StrictDDL");
    assert.equal(det.tables.length, 1);
    assert.equal(det.tables[0].name, "t1");
    assert.equal(det.tables[0].columns.length, 1);
    assert.equal(det.tables[0].columns[0].name, "id");
  });

  it("bench quartet refuses wrong-typed input instead of throwing", () => {
    const cases = [
      () => run("migrationPlan", A, { input: { changes: [{ type: 123, table: "t" }] } }),
      () => run("migrationPlan", A, { input: { changes: [{ type: "add", table: 123 }] } }),
      () => run("migrationPlan", A, { input: { changes: [{ type: "add", table: "t", column: {} }] } }),
      () => run("migrationPlan", A, { input: { changes: [{ type: "add", table: "t", description: 123 }] } }),
      () => run("migrationPlan", A, { input: { changes: [null] } }),
      () => run("indexRecommendation", A, { input: { tables: [], queries: [123] } }),
      () => run("indexRecommendation", A, { input: { tables: [], queries: [{ query: 123 }] } }),
      () => run("indexRecommendation", A, { input: { tables: [], queries: [null] } }),
      () => run("indexRecommendation", A, { input: { tables: [null], queries: [] } }),
      () => run("schemaAnalysis", A, { input: { tables: [{ name: "t", columns: [null] }] } }),
      () => run("schemaAnalysis", A, { input: { tables: [{ name: "t", columns: [123] }] } }),
      () => run("schemaAnalysis", A, { input: { tables: [{ name: 123, columns: [] }] } }),
      () => run("schemaAnalysis", A, { input: { tables: [null] } }),
      () => run("queryOptimize", A, { input: { query: 123 } }),
    ];
    for (const fn of cases) {
      let r;
      assert.doesNotThrow(() => { r = fn(); });
      assert.equal(r.ok, false, JSON.stringify(r));
    }
  });

  it("read-only refuses delete/rename/transfer and import adds nothing to existing RO", () => {
    assert.equal(run("dataset-delete", A, { connectionId: roId, datasetId: roDsId }).ok, false);
    assert.equal(run("dataset-rename", A, { connectionId: roId, datasetId: roDsId, name: "renamed" }).ok, false);
    assert.equal(run("dataset-transfer", A, { fromConnectionId: roId, toConnectionId: rwId, datasetId: roDsId }).ok, false);
    const rwDs = run("dataset-create", A, { connectionId: rwId, name: "keep", columns: [{ name: "id", type: "integer" }] }).result.dataset;
    assert.equal(run("dataset-transfer", A, { fromConnectionId: rwId, toConnectionId: roId, datasetId: rwDs.id }).ok, false, "transfer into RO refused");
    const board = run("cardindex-board", A).result;
    assert.equal(board.connections.find((c) => c.id === roId).datasets[0].name, "rods", "RO dataset unchanged");
    assert.equal(board.connections.find((c) => c.id === rwId).datasets[0].name, "keep", "RW dataset unchanged");
    // import into existing RO: datasets, relations and indexes all skipped+counted
    const imp = {
      kind: "concord-card-index",
      connections: [{
        name: "RO",
        datasets: [{ name: "sneak", columns: [{ name: "id", type: "integer" }], rows: [{ id: 1 }] }],
        relations: [{ fromDataset: "rods", fromColumn: "id", toDataset: "rods", toColumn: "id" }],
        indexes: [{ dataset: "rods", columns: ["id"] }],
      }],
      schemas: [],
    };
    const r = run("cardindex-import", A, { content: JSON.stringify(imp) });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.added.datasets, 0);
    assert.equal(r.result.added.relations, 0);
    assert.equal(r.result.added.indexes, 0);
    assert.ok(r.result.added.relationsSkipped >= 1 && r.result.added.indexesSkipped >= 1, JSON.stringify(r.result.added));
    assert.equal(run("connection-delete", A, { id: roId }).ok, false, "RO connection delete refused");
    const s = globalThis._concordSTATE.databaseLens;
    const ro = s.connections.get("cure-a").find((c) => c.id === roId);
    assert.equal(ro.datasets.length, 1);
    assert.equal(ro.relations.length, 0);
    assert.equal(ro.indexes.length, 0);
  });

  it("DDL omits empty tables with a named note, never invalid CREATE", () => {
    const sc = run("schema-create", A, { name: "EmptyDDL" }).result.schema;
    run("table-add", A, { schemaId: sc.id, name: "empty_t" });
    run("table-add", A, { schemaId: sc.id, name: "full_t" });
    const det = run("schema-detail", A, { id: sc.id }).result.schema;
    const empty = det.tables.find((t) => t.name === "empty_t");
    run("column-delete", A, { schemaId: sc.id, tableId: empty.id, columnId: empty.columns[0].id });
    const ddl = run("schema-export-sql", A, { id: sc.id });
    assert.equal(ddl.ok, true);
    assert.doesNotMatch(ddl.result.sql, /\(\s*\n\s*\);/);
    assert.doesNotMatch(ddl.result.sql, /CREATE TABLE empty_t/);
    assert.match(ddl.result.sql, /empty_t/, "omission named");
    assert.match(ddl.result.sql, /CREATE TABLE full_t/);
  });
});
