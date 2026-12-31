// Database AUDIT-24 pass-22 structural cure pins: generic rules,
// not name lists — invented nonsense heads throughout.
// (1) Positional command grammar scrubs regardless of the leading
//     token: (user|vps|server|instance|vm|…) password set/reset
//     <name> <secret>, set-password <name> <secret>, ddns
//     update/set <host> <secret>; help/list/--from-file keep.
// (2) Label classes: *ConfigContents (and bare configContents),
//     *houseCode and --<word>-salt mask for any head; benign
//     country/zip/status/response codes and salt metadata tails
//     (algorithm/length/name) keep.
// (3) Benign metadata classes: credential-head labels ending in a
//     Date or Level tail and flow-URL labels (validation/
//     callback/enrollment kin) keep for any middle; *Value kin,
//     databaseUrl/signedUrl/secretUrl/tokenUrl still mask, and a
//     secret-shaped value under a benign label still redacts.
// (4) Primary-key uniqueness + non-null enforced atomically on
//     row-insert, row-update, SQL INSERT/UPDATE, CSV import and
//     card-index import (duplicates rejected and counted);
//     parallel duplicates land at most once; refused writes
//     change nothing.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure22-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = [
  // *ConfigContents class, nonsense heads + bare + spellings
  "zorblaxConfigContents", "flibbertyConfigContents", "quuxConfigContent",
  "wibbleConfigContents", "configContents", "zorblax_config_contents", "zorblaxconfigcontents",
  // *houseCode class, nonsense heads + spellings
  "zorblaxhouseCode", "flibbertyhouseCode", "quuxHouseCode",
  "zorblax_house_code", "zorblaxhousecode",
  "houseCode",
  // *Salt class (label form of --<word>-salt), nonsense heads
  "zorblaxSalt", "flibbertySalt", "quux_salt",
  // class + Value tail still masks
  "zorblaxConfigContentsValue", "zorblaxhouseCodeValue", "zorblaxSaltValue",
];
const BENIGN = [
  // Date / Level metadata, nonsense middles
  "secretZorblaxDate", "credentialFlibbertyDate", "tokenQuuxDate",
  "keyWibbleDate", "webhookZorblaxDate", "passwordFlibbertyDate",
  "secretReviewDate", "credentialRenewalDate",
  "secretZorblaxLevel", "tokenFlibbertyLevel", "credentialQuuxLevel",
  "keyWibbleLevel", "secretSensitivityLevel", "tokenRiskLevel",
  "secret_zorblax_date", "token_flibberty_level",
  // flow-URL metadata, nonsense heads/middles around the flow token
  "tokenValidationUrl", "webhookCallbackUrl", "credentialEnrollmentUrl",
  "secretZorblaxValidationUrl", "credentialFlibbertyCallbackUrl",
  "tokenQuuxEnrollmentUrl", "webhookVerificationUrl",
  "credentialRegistrationUrl", "tokenConfirmationUrl",
  // benign codes + salt/config metadata tails
  "countryCode", "zipCode", "statusCode", "responseCode",
  "zorblaxSaltAlgorithm", "zorblaxSaltLength", "zorblaxSaltName",
  "saltAlgorithm", "zorblaxConfigName", "zorblaxConfigContentsLength",
  "houseName",
];

describe("AUDIT-24 pass22 structural cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main22", engine: "postgresql", host: "h22.example", username: "u22",
      database: "d22", port: 5452, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault22",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL22-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
    // A secret-shaped value under a benign metadata label.
    run("row-insert", A, {
      connectionId: connId, datasetId: dsId,
      values: { id: 2, secretZorblaxDate: "sk_live_EXAMPLEEXAMPLE2222" },
    });
  });

  it("label classes mask for nonsense heads, benign metadata classes keep", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes('"VAL22-' + c.toUpperCase() + '"'), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL22-" + c.toUpperCase()), `export keeps ${c}`);
    // Secret-shaped value redacts even under a benign label.
    assert.equal(ex.includes("sk_live_EXAMPLE"), false, "export secret-shaped value under benign label");
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN22-${c}`).includes(`ASGN22-${c}`), false, `assign ${c}`);
    }
    for (const c of ["flibberty-config-contents", "flibberty-house-code", "wibble-salt"]) {
      assert.equal(bench(`${c}=ASGN22-${c}`).includes(`ASGN22-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep22-${c}`), new RegExp(`keep22-${c}`), `benign assign ${c}`);
    }
    assert.equal(bench("secretZorblaxDate=sk_live_EXAMPLEEXAMPLE2222").includes("sk_live_EXAMPLE"), false);
    // *Value kin and credential URLs still mask.
    for (const c of ["secretZorblaxDateValue", "tokenFlibbertyLevelValue",
      "tokenValidationUrlValue", "databaseUrl", "signedUrl", "secretUrl",
      "tokenUrl", "webhookUrl"]) {
      assert.equal(bench(`${c}=ASGN22-${c}`).includes(`ASGN22-${c}`), false, `value-kin ${c}`);
    }
    // --<word>-salt flags scrub for nonsense words; metadata tails keep.
    for (const [q, secret] of [
      ["zorblax --flibberty-salt SYN22FLIB22", "SYN22FLIB22"],
      ["quux --wibble-salt=SYN22WIBBLE22", "SYN22WIBBLE22"],
      ["zorblax --database-salt SYN22DBSALT22", "SYN22DBSALT22"],
    ]) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("zorblax --flibberty-salt-algorithm sha256-22"), /sha256-22/);
    assert.match(bench("zorblax --salt-length 22"), /--salt-length 22/);
    assert.match(bench("zorblax --salt-name main22"), /main22/);
    assert.match(bench("zorblax --help"), /zorblax --help/);
  });

  it("positional grammar scrubs regardless of leading token, bench/history/board", () => {
    const cases = [
      ["zorblax user password set bob22 G22ZORUSER22", "G22ZORUSER22"],
      ["flibberty vps password set vm22 G22FLIBVPS22", "G22FLIBVPS22"],
      ["quuxhost ddns update host22.example G22QUUXDDNS22", "G22QUUXDDNS22"],
      ["wibble user set-password bob22 G22WIBBLE22", "G22WIBBLE22"],
      ["zorblax server password set vm22 G22ZORSERVER22", "G22ZORSERVER22"],
      ["flibberty instance password set vm22 G22FLIBINST22", "G22FLIBINST22"],
      ["quux vm password set vm22 G22QUUXVM22", "G22QUUXVM22"],
      ["wibble account password reset bob22 G22WIBRESET22", "G22WIBRESET22"],
      ["zorblax ddns set host22.example G22ZORDDNSSET22", "G22ZORDDNSSET22"],
      ["flibberty user password bob22 G22FLIBUSERPW22", "G22FLIBUSERPW22"],
      ["somehost22 user password set bob22 G22SOMEHOST22", "G22SOMEHOST22"],
      ["somehost22 ddns update host22.example G22SOMEDDNS22", "G22SOMEDDNS22"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure22-a")) s.history.set("cure22-a", []);
    for (const [sql] of cases) {
      s.history.get("cure22-a").unshift({
        id: "lh22-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main22", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("zorblax --help"), /zorblax --help/);
    assert.match(bench("zorblax vps list"), /zorblax vps list/);
    assert.match(bench("zorblax user list"), /zorblax user list/);
    assert.match(bench("zorblax ddns update host22.example --from-file token22.txt"), /token22\.txt/);
    assert.match(bench("zorblax user password policy on file"), /policy on file/);
  });

  it("pk uniqueness + non-null: row-insert/update, parallel duplicates atomic", async () => {
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "pk22",
      columns: [{ name: "id", type: "integer" }, { name: "note", type: "text" }],
    }).result.dataset.id;
    const ins = (values) => run("row-insert", A, { connectionId: connId, datasetId: dsId, values });
    const count = () => run("query-run", A, { connectionId: connId, sql: "SELECT COUNT(*) FROM pk22" }).result.rows[0].count;
    assert.equal(ins({ id: 1, note: "first" }).ok, true);
    const dup = ins({ id: 1, note: "dupe" });
    assert.equal(dup.ok, false, "duplicate pk refused");
    assert.match(dup.error, /primary key/i);
    assert.equal(count(), 1, "refused duplicate changed nothing");
    assert.equal(ins({ note: "noid" }).ok, false, "null pk refused");
    assert.equal(ins({ id: null, note: "nullid" }).ok, false, "explicit null pk refused");
    assert.equal(count(), 1);
    const par = await Promise.all([2, 2, 2].map((id) => Promise.resolve(ins({ id, note: "par" }))));
    assert.equal(par.filter((r) => r.ok).length, 1, "parallel duplicates land once");
    assert.equal(count(), 2);
    const third = ins({ id: 3, note: "third" });
    assert.equal(third.ok, true);
    const rid = third.result.row._rid;
    const updDup = run("row-update", A, { connectionId: connId, datasetId: dsId, rid, column: "id", value: 1 });
    assert.equal(updDup.ok, false, "row-update to duplicate pk refused");
    const updNull = run("row-update", A, { connectionId: connId, datasetId: dsId, rid, column: "id", value: "" });
    assert.equal(updNull.ok, false, "row-update pk to null refused");
    const sel = run("query-run", A, { connectionId: connId, sql: "SELECT id, note FROM pk22 WHERE id = 3" });
    assert.equal(sel.result.rows.length, 1, "refused updates changed nothing");
    assert.equal(run("row-update", A, { connectionId: connId, datasetId: dsId, rid, column: "note", value: "third2" }).ok, true);
    assert.equal(run("row-update", A, { connectionId: connId, datasetId: dsId, rid, column: "id", value: 4 }).ok, true);
    assert.equal(count(), 3);
  });

  it("pk uniqueness: SQL INSERT/UPDATE atomic, parallel duplicates once", async () => {
    const sql = (s) => run("query-run", A, { connectionId: connId, sql: s }).result;
    const count = () => sql("SELECT COUNT(*) FROM pk22").rows[0].count;
    assert.equal(count(), 3);
    const dup = sql("INSERT INTO pk22 (id, note) VALUES (1, 'dupe')");
    assert.equal(dup.success, false, "SQL duplicate pk refused");
    assert.match(dup.error, /primary key/i);
    assert.equal(count(), 3, "refused SQL insert changed nothing");
    const multi = sql("INSERT INTO pk22 (id, note) VALUES (5, 'a'), (5, 'b')");
    assert.equal(multi.success, false, "multi-row self-duplicate refused");
    assert.equal(count(), 3, "multi-row duplicate is atomic");
    const mixed = sql("INSERT INTO pk22 (id, note) VALUES (6, 'a'), (1, 'b')");
    assert.equal(mixed.success, false);
    assert.equal(sql("SELECT id FROM pk22 WHERE id = 6").rows.length, 0, "no partial multi-row insert");
    const noid = sql("INSERT INTO pk22 (note) VALUES ('noid')");
    assert.equal(noid.success, false, "SQL null pk refused");
    assert.equal(count(), 3);
    const par = await Promise.all([7, 7, 7].map((id) =>
      Promise.resolve(sql(`INSERT INTO pk22 (id, note) VALUES (${id}, 'par')`))));
    assert.equal(par.filter((r) => r.success).length, 1, "parallel SQL duplicates land once");
    assert.equal(count(), 4);
    const updDup = sql("UPDATE pk22 SET id = 1 WHERE id = 4");
    assert.equal(updDup.success, false, "SQL update to duplicate pk refused");
    assert.equal(sql("SELECT id FROM pk22 WHERE id = 4").rows.length, 1, "refused SQL update changed nothing");
    const updMany = sql("UPDATE pk22 SET id = 9 WHERE id >= 2");
    assert.equal(updMany.success, false, "SQL update collapsing rows onto one pk refused");
    assert.equal(count(), 4);
    assert.equal(sql("SELECT id FROM pk22 WHERE id = 9").rows.length, 0, "collapsed update atomic");
    assert.equal(sql("UPDATE pk22 SET note = 'ok' WHERE id = 4").success, true);
  });

  it("pk duplicates in CSV + card-index import rejected and counted", () => {
    const dsId = run("dataset-list", A, { connectionId: connId }).result.datasets
      .find((d) => d.name === "pk22").id;
    const csv = run("dataset-import-csv", A, {
      connectionId: connId, datasetId: dsId,
      csv: "id,note\n1,dupe\n8,fresh\n8,dupe2\n,blank",
    });
    assert.equal(csv.ok, true);
    assert.equal(csv.result.imported, 1, "only the fresh csv row lands");
    assert.equal(csv.result.rejected, 3, "duplicate/null csv rows rejected and counted");
    assert.equal(csv.result.imported + csv.result.rejected, csv.result.totalRows, "csv counts reconcile");
    assert.match(JSON.stringify(csv.result.errors), /primary key/i);
    const fresh = run("dataset-import-csv", A, {
      connectionId: connId, name: "pkcsv22", csv: "id,note\n1,a\n1,b\n2,c",
    });
    assert.equal(fresh.result.imported, 2);
    assert.equal(fresh.result.rejected, 1, "within-file csv duplicate counted");
    const payload = {
      kind: "concord-card-index",
      connections: [{
        name: "Import22", engine: "in-memory", readOnly: false,
        datasets: [
          { name: "pkimp22", columns: [{ name: "id", type: "integer", pk: true }, { name: "note", type: "text" }],
            rows: [{ id: 1, note: "a" }, { id: 1, note: "b" }, { id: 2, note: "c" }, { note: "noid" }] },
          { name: "pkimp22b", columns: [{ name: "id", type: "integer" }, { name: "note", type: "text" }],
            rows: [{ id: 1, note: "a" }, { id: 1, note: "b" }] },
        ],
        relations: [], indexes: [],
      }],
      schemas: [],
    };
    const imp = run("cardindex-import", A, { content: JSON.stringify(payload) });
    assert.equal(imp.ok, true);
    assert.equal(imp.result.added.rows, 3, "only unique non-null pk rows filed");
    assert.equal(imp.result.added.rejectedRows, 3, "duplicate/null import rows rejected and counted");
    const board = JSON.stringify(run("cardindex-board", A));
    assert.equal(board.includes('"note":"b"'), false, "duplicate import row never filed");
  });
});
