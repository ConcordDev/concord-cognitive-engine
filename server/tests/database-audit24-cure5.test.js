// Database AUDIT-24 pass-5 cure pins: structural shared scrub /
// classifier — connect-string + entry-code labels, GRANT
// IDENTIFIED BY, syntax variants (XML property value-attr, JSON
// pair array, pgpass, redis AUTH/requirepass, mongo db.auth,
// fish set, 7z/zip/ssh-keygen/keytool/net-user/psexec signed-URL
// params, useradd/usermod, lftp), canonical vendor shapes with
// export/bench consistency (RSA PEM, Discord bot, bare JWT),
// URL userinfo edges (unicode host, triple slash, nats token,
// email user, trailing dot, sub-delim password). Benign
// controls (codes, metadata, mailto, plain email/host) keep.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure5-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["connectString", "connectUrl", "connectUri", "activationCode",
  "doorCode", "unlockCode", "entryCode", "gateCode"];
const BENIGN = ["countryCode", "couponCode", "productCode", "statusCode",
  "codeName", "connectionName", "connectCount", "doorCount", "authorName"];

describe("AUDIT-24 pass5 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main5", engine: "postgresql", host: "h5.example", username: "u5",
      database: "d5", port: 5435, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault5",
      columns: cols.map((c) => ({
        name: c,
        type: c === "id" || c.endsWith("Count") ? "integer" : "text",
      })),
    }).result.dataset.id;
    const vals = { id: 1, connectCount: 3, doorCount: 2 };
    for (const c of [...SENS, ...BENIGN]) if (!(c in vals)) vals[c] = "VAL5-" + c.toUpperCase();
    Object.assign(vals, {
      countryCode: "US", couponCode: "SAVE10", productCode: "SKU-1",
      statusCode: "200", codeName: "bluebird", connectionName: "Main5",
      authorName: "Ada Lovelace",
    });
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("connect-string + entry-code labels mask export + assignments, benign keep", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL5-" + c.toUpperCase()), false, `export ${c}`);
    for (const keep of ["SAVE10", "SKU-1", "bluebird", "Ada Lovelace"]) {
      assert.match(ex, new RegExp(keep), `keeps ${keep}`);
    }
    const cols = ["connectString", "activationCode", "doorCode", "unlockCode", "couponCode"];
    const row = Object.fromEntries(cols.map((c) => [c, "VAL5-" + c.toUpperCase()]));
    row.couponCode = "SAVE10";
    const qe = run("query-export", A, { columns: cols, rows: [row], format: "csv" }).result.content;
    for (const c of cols.slice(0, 4)) assert.equal(qe.includes("VAL5-" + c.toUpperCase()), false, `query-export ${c}`);
    assert.match(qe, /SAVE10/);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN5-${c}`).includes(`ASGN5-${c}`), false, `assign ${c}`);
    }
    for (const c of ["countryCode", "couponCode", "codeName", "connectionName"]) {
      assert.match(bench(`${c}=keep5-${c}`), new RegExp(`keep5-${c}`), `benign assign ${c}`);
    }
  });

  it("GRANT IDENTIFIED BY literal scrubs bench/history/board, benign keep", () => {
    const cases = [
      ["GRANT ALL ON app.* TO bob IDENTIFIED BY 'W5GRANT1'", "W5GRANT1"],
      ["CREATE USER bob IDENTIFIED BY 'W5IDENT2'", "W5IDENT2"],
      ["ALTER USER bob IDENTIFIED WITH mysql_native_password BY 'W5IDENT3'", "W5IDENT3"],
      ["GRANT SELECT ON app.* TO bob IDENTIFIED BY PASSWORD 'W5GRANT4'", "W5GRANT4"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure5-a")) s.history.set("cure5-a", []);
    for (const [sql] of cases) {
      s.history.get("cure5-a").unshift({
        id: "lh5-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main5", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("SELECT * FROM t WHERE note = 'hello-note5'"), /hello-note5/);
  });

  it("syntax variants scrub through the shared classifier, benign keep", () => {
    const cases = [
      ['<property name="password" value="SYN5XMLPROP1" />', "SYN5XMLPROP1"],
      ['<property name="note" value="hello-xml5" />', null],
      ['["password","SYN5JSONPAIR2"]', "SYN5JSONPAIR2"],
      ['["note","hello-json5"]', null],
      ["db.example:5432:app:bob:SYN5PGPASS3", "SYN5PGPASS3"],
      ["redis-cli AUTH SYN5REDISAUTH4", "SYN5REDISAUTH4"],
      ["redis-cli AUTH bob SYN5REDISAUTH5", "SYN5REDISAUTH5"],
      ["CONFIG SET requirepass SYN5REQUIRE6", "SYN5REQUIRE6"],
      ['db.auth("bob","SYN5MONGOAUTH7")', "SYN5MONGOAUTH7"],
      ["set -x PASSWORD SYN5FISH8", "SYN5FISH8"],
      ["set -gx API_TOKEN SYN5FISH9", "SYN5FISH9"],
      ["7z a -pSYN5SEVENZIP10 archive.7z file.txt", "SYN5SEVENZIP10"],
      ["zip -P SYN5ZIP11 archive.zip file.txt", "SYN5ZIP11"],
      ["ssh-keygen -t ed25519 -P SYN5SSHKEYGEN12 -f id_key", "SYN5SSHKEYGEN12"],
      ["ssh-keygen -t ed25519 -N SYN5SSHKEYGEN13 -f id_key", "SYN5SSHKEYGEN13"],
      ["keytool -genkeypair -storepass SYN5KEYTOOL14 -keypass SYN5KEYTOOL15", "SYN5KEYTOOL14"],
      ["keytool -genkeypair -storepass SYN5KEYTOOL14 -keypass SYN5KEYTOOL15", "SYN5KEYTOOL15"],
      ["net user bob SYN5NETUSER16 /add", "SYN5NETUSER16"],
      ["psexec \\\\host -u bob -p SYN5PSEXEC17 cmd", "SYN5PSEXEC17"],
      ["https://x.example/file?X-Amz-Signature=SYN5SIG18&note=keep", "SYN5SIG18"],
      ["https://acct.blob.core.windows.net/c/f?sv=2023-01-01&sig=SYN5SAS19&se=2030-01-01", "SYN5SAS19"],
      ["useradd -p SYN5USERADD20 bob", "SYN5USERADD20"],
      ["usermod -p SYN5USERMOD21 bob", "SYN5USERMOD21"],
      ["lftp -u bob,SYN5LFTP22 ftp.example", "SYN5LFTP22"],
    ];
    for (const [q, secret] of cases) {
      if (secret) assert.equal(bench(q).includes(secret), false, q);
    }
    assert.match(bench('<property name="note" value="hello-xml5" />'), /hello-xml5/, "benign xml property keeps");
    assert.match(bench('["note","hello-json5"]'), /hello-json5/, "benign json pair keeps");
    assert.match(bench("export NOTE=keep5note"), /keep5note/);
    assert.match(bench("https://x.example/file?note=keep5q"), /keep5q/);
    assert.match(bench("net user bob"), /net user bob/, "net user query keeps");
  });

  it("canonical vendor shapes mask export + bench consistently, short shapes keep", () => {
    const vendors = [
      ["EAAAEXAMPLEEXAMPLEEXAMPLEEXAMPLE5555", "EAAAEXAMPLE"],
      ["access-token$production$EXAMPLEEXAMPLE5555$EXAMPLEEXAMPLEEXAMPLE5555", "access-token$production$EXAMPLE"],
      ["do.o1_EXAMPLEEXAMPLEEXAMPLE5555", "do.o1_EXAMPLE"],
      ["re_EXAMPLEEXAMPLEEXAMPLE5555", "re_EXAMPLE"],
      ["pcsk_EXAMPLEEXAMPLEEXAMPLEEXAMPLE5555", "pcsk_EXAMPLE"],
      ["lsv2_pt_EXAMPLEEXAMPLEEXAMPLE5555_0123456789", "lsv2_pt_EXAMPLE"],
      ["fw_EXAMPLEEXAMPLEEXAMPLEEXAMPLE5555", "fw_EXAMPLE"],
      ["ops_eyJEXAMPLEEXAMPLEEXAMPLEEXAMPLE5555", "ops_eyJEXAMPLE"],
      ["syt_EXAMPLEEXAMPLEEXAMPLE5555", "syt_EXAMPLE"],
      ["nsec1EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE5555", "nsec1EXAMPLE"],
      ["EAACEdEose0cBAEXAMPLEEXAMPLEEXAMPLE5555", "EAACEdEose0cBAEXAMPLE"],
      ["AAAAAAAAAAAAAAAAAAAAAEXAMPLEEXAMPLE5555%3DEXAMPLEEXAMPLE5555", "AAAAAAAAAAAAAAAAAAAAAEXAMPLE"],
      ["oauth:EXAMPLEEXAMPLEEXAMPLE5555", "oauth:EXAMPLE"],
      ["sec-c-EXAMPLEEXAMPLEEXAMPLE5555", "sec-c-EXAMPLE"],
      ["live_EXAMPLEEXAMPLEEXAMPLE5555", "live_EXAMPLE"],
      ["secret-token-live-EXAMPLEEXAMPLEEXAMPLE5555", "secret-token-live-EXAMPLE"],
      ["sk_EXAMPLEEXAMPLEEXAMPLEEXAMPLE5555", "sk_EXAMPLE"],
      ["-----BEGIN RSA PRIVATE KEY-----\nEXAMPLEEXAMPLEEXAMPLE5555\n-----END RSA PRIVATE KEY-----", "EXAMPLEEXAMPLEEXAMPLE5555"],
      ["MTI"+"zNDU2Nzg5MDEyMzQ1Njc4OTA.Gabcd" + "e.EXAMPLEEXAMPLEEXAMPLEEXAMPLE5555", "EXAMPLEEXAMPLEEXAMPLEEXAMPLE5555"],
      ["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.EXAMPLEEXAMPLEEXAMPLE5555", "EXAMPLEEXAMPLEEXAMPLE5555"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    assert.match(bench("re_short"), /re_short/, "short re_ keeps");
    assert.match(bench("sk_short"), /sk_short/, "short sk_ keeps");
    assert.match(bench("hf_short"), /hf_short/, "short hf_ keeps");
  });

  it("URL userinfo edges scrub bench + history, mailto/email/host keep", () => {
    const cases = [
      ["bob:URL5UNI1@münchen.example/app", "URL5UNI1"],
      ["https:///bob:URL5TRIPLE2@db.example/app", "URL5TRIPLE2"],
      ["nats://URL5NATS3@broker.example:4222", "URL5NATS3"],
      ["https://ada@example.com:URL5EMAILUSER4@db.example/app", "URL5EMAILUSER4"],
      ["bob:URL5DOT5@db.example./app", "URL5DOT5"],
      ["https://bob:p!$&'()*+,;=URL5SUBDELIM6@db.example/app", "URL5SUBDELIM6"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases.slice(0, 3)) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault5 WHERE countryCode = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases.slice(0, 3)) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
    }
    assert.match(bench("mailto:ada5@example.com"), /ada5@example\.com/, "mailto keeps");
    assert.match(bench("https://ada@x.example/docs5"), /https:\/\/ada@x\.example\/docs5/);
    assert.match(bench("git@github.example:org/repo.git"), /git@github\.example:org\/repo\.git/);
    assert.match(bench("ada5@example.com"), /ada5@example\.com/);
    assert.match(bench("db5.example:5432/app"), /db5\.example:5432\/app/);
  });
});
