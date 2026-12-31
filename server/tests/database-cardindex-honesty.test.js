// Database — The Card Index honesty pins: connections by name only
// (host/username/credentials never leave the server), counts reconcile,
// index advice checks existing indexes first, monitoring derives from
// real history only, export strips secrets, import dedupes.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
function registerLensAction(domain, action, fn) { handlers.set(`${domain}.${action}`, fn); }
registerDatabaseActions(registerLensAction);
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "card-a" } };
const B = { actor: { userId: "card-b" } };
const ANON = { actor: {} };
let connId, dsId;

describe("Card Index board honesty", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map() };
    const c = run("connection-create", A, {
      name: "Shop TEST", engine: "postgresql", host: "secret-host.example",
      username: "secretuser", database: "secretdb", port: 5432, readOnly: false,
    });
    assert.equal(c.ok, true, JSON.stringify(c));
    connId = c.result.connection.id;
    const d = run("dataset-create", A, {
      connectionId: connId, name: "orders",
      columns: [{ name: "id", type: "integer" }, { name: "status", type: "text" }, { name: "total", type: "numeric" }],
    });
    dsId = d.result.dataset.id;
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: { id: 1, status: "open", total: 10 } });
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: { id: 2, status: "closed", total: 20 } });
    const q = run("query-run", A, { connectionId: connId, sql: "SELECT id, status FROM orders WHERE status = 'open' ORDER BY total" });
    assert.equal(q.result.success, true, JSON.stringify(q));
    const bad = run("query-run", A, { connectionId: connId, sql: "SELECT nickname FROM orders" });
    assert.equal(bad.result.success, false);
    const ix = run("index-create", A, { connectionId: connId, dataset: "orders", column: "status" });
    assert.equal(ix.ok, true, JSON.stringify(ix));
    const sc = run("schema-create", A, { name: "Design TEST" }).result.schema;
    run("table-add", A, { schemaId: sc.id, name: "customers" });
  });

  it("board shows connections by name only and counts reconcile", () => {
    const b = run("cardindex-board", A).result;
    assert.equal(b.viewer.signedIn, true);
    const conn = b.connections.find((c) => c.name === "Shop TEST");
    assert.ok(conn);
    assert.equal("host" in conn, false);
    assert.equal("username" in conn, false);
    assert.equal("database" in conn, false);
    assert.equal("port" in conn, false);
    assert.equal("passwordEnc" in conn, false);
    const raw = JSON.stringify(b);
    assert.doesNotMatch(raw, /secret-host|secretuser|secretdb|passwordEnc/);
    assert.equal(b.counts.datasets, 1);
    assert.equal(b.counts.rows, 2);
    assert.equal(conn.datasetCount, 1);
    assert.equal(conn.rowTotal, 2);
    assert.equal(conn.datasets[0].rowCount, 2);
    assert.equal(conn.datasets[0].columns.length, 3);
    assert.equal(b.counts.schemas, 1);
    assert.equal(b.counts.schemaTables, 1);
    assert.equal(b.counts.indexes, 1);
    assert.equal(b.monitoring.success + b.monitoring.failed, b.monitoring.total);
    assert.equal(b.monitoring.total, b.counts.history);
    assert.ok(b.monitoring.failed >= 1, "failed query counted, not hidden");
    assert.equal(b.monitoring.byDay.reduce((n, d) => n + d.count, 0), b.monitoring.total);
    const other = run("cardindex-board", B).result;
    assert.equal(other.counts.datasets, 0, "isolation: B sees none of A's cards");
    const anon = run("cardindex-board", ANON).result;
    assert.equal(anon.viewer.signedIn, false);
    assert.equal(anon.connections.length, 0);
  });

  it("index advice checks existing indexes before recommending", () => {
    const b = run("cardindex-board", A).result;
    const status = b.advice.find((a) => a.dataset === "orders" && a.column === "status");
    const total = b.advice.find((a) => a.dataset === "orders" && a.column === "total");
    assert.ok(status, "WHERE column surfaced");
    assert.equal(status.existing, true, "idx_orders_status exists — advice must say so");
    assert.ok(total, "ORDER BY column surfaced");
    assert.equal(total.existing, false);
  });

  it("export strips secrets; import dedupes; anon refused", () => {
    const ex = run("cardindex-export", A).result;
    assert.equal(ex.filename, "card-index.json");
    assert.doesNotMatch(ex.content, /secret-host|secretuser|secretdb|password/i);
    const payload = JSON.parse(ex.content);
    assert.equal(payload.kind, "concord-card-index");
    const first = run("cardindex-import", B, { content: ex.content }).result;
    assert.ok(first.added.datasets >= 1 && first.added.schemas >= 1, JSON.stringify(first));
    const bb = run("cardindex-board", B).result;
    assert.equal(bb.counts.rows, 2);
    assert.equal(bb.connections[0].readOnly, false, "read-write opt-in travels as recorded");
    const second = run("cardindex-import", B, { content: ex.content }).result;
    assert.equal(second.added.datasets, 0);
    assert.equal(second.added.schemas, 0);
    assert.equal(second.deduped, true);
    assert.equal(run("cardindex-import", B, { content: "{\"kind\":\"nope\"}" }).ok, false);
    assert.equal(run("cardindex-export", ANON).ok, false);
    assert.equal(run("cardindex-import", ANON, { content: ex.content }).ok, false);
  });
});
