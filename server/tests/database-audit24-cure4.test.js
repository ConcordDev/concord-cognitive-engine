// Database AUDIT-24 pass-4 cure pins: structural shared scrub /
// classifier — numbered + key-head + connection/DSN/hash-head
// labels, WHERE dialect/operator expression grammar, syntax
// variants (YAML block, Docker ENV space, PowerShell, hash-rocket,
// tool short flags, boolean-flag), canonical vendor shapes, URL
// userinfo edges. Benign controls stay clean.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure4-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["password2", "apiKey1", "accessToken2", "sshKey", "deployKey", "licenseKey",
  "activationKey", "keyMaterial", "connectionString", "databaseUrl", "redisUrl", "dsn",
  "jwt", "accountKey", "sharedAccessSignature", "authenticatorKey", "tlsKey", "certKey",
  "ntHash", "ntlmHash", "backupPhrase", "psk", "snmpCommunity", "radiusKey"];
const BENIGN = ["zipCode", "publicKeys", "sshPublicKey", "passwordCount", "apiKeyCount",
  "sessionCount", "areaCode", "statusCode", "errorCode", "codeName", "authorName",
  "secretaryName", "keyboardLayout", "monkeyBusiness", "keystone", "keynote",
  "boardingPass", "seasonPass", "verificationStatus", "resetStatus", "loginAttempts",
  "connectionName", "databaseName", "hostName", "emailAddress"];

describe("AUDIT-24 pass4 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main4", engine: "postgresql", host: "h4.example", username: "u4",
      database: "d4", port: 5434, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault4",
      columns: cols.map((c) => ({
        name: c,
        type: c === "id" || c.endsWith("Count") || c === "loginAttempts" ? "integer" : "text",
      })),
    }).result.dataset.id;
    const vals = { id: 1, passwordCount: 3, apiKeyCount: 2, sessionCount: 5, loginAttempts: 1 };
    for (const c of [...SENS, ...BENIGN]) if (!(c in vals)) vals[c] = "VAL4-" + c.toUpperCase();
    Object.assign(vals, {
      zipCode: "12601", authorName: "Ada Lovelace", areaCode: "845", statusCode: "200",
      errorCode: "E_NOT_FOUND", codeName: "bluebird", boardingPass: "gate-7",
      seasonPass: "winter", connectionName: "Main4", databaseName: "appdb",
      hostName: "db.internal", emailAddress: "ada@example.com",
    });
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("numbered/key-head/connection/hash labels mask export + assignments, benign keep", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL4-" + c.toUpperCase()), false, `export ${c}`);
    for (const keep of ["Ada Lovelace", "845", "E_NOT_FOUND", "bluebird", "gate-7",
      "winter", "appdb", "db.internal", "ada@example.com"]) {
      assert.match(ex, new RegExp(keep.replace(".", "\\.")), `keeps ${keep}`);
    }
    const cols = ["password2", "sshKey", "connectionString", "accountKey", "jwt", "dsn", "authorName"];
    const row = Object.fromEntries(cols.map((c) => [c, "VAL4-" + c.toUpperCase()]));
    row.authorName = "Ada Lovelace";
    const qe = run("query-export", A, { columns: cols, rows: [row], format: "csv" }).result.content;
    for (const c of cols.slice(0, 6)) assert.equal(qe.includes("VAL4-" + c.toUpperCase()), false, `query-export ${c}`);
    assert.match(qe, /Ada Lovelace/);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN4-${c}`).includes(`ASGN4-${c}`), false, `assign ${c}`);
    }
    for (const c of ["areaCode", "statusCode", "codeName", "authorName", "boardingPass", "connectionName"]) {
      assert.match(bench(`${c}=keep4-${c}`), new RegExp(`keep4-${c}`), `benign assign ${c}`);
    }
  });

  it("WHERE dialect/operator expressions scrub bench/history/board, benign keep", () => {
    const cases = [
      ["SELECT * FROM t WHERE password RLIKE 'W4RLIKE1'", "W4RLIKE1"],
      ["SELECT * FROM t WHERE password SOUNDS LIKE 'W4SOUND2'", "W4SOUND2"],
      ["SELECT * FROM t WHERE password REGEXP BINARY 'W4REGB3'", "W4REGB3"],
      ["SELECT * FROM t WHERE password LIKE BINARY 'W4LIKEB4'", "W4LIKEB4"],
      ["SELECT * FROM t WHERE (password, note) = ('W4ROW5','hello')", "W4ROW5"],
      ["SELECT * FROM t WHERE CASE password WHEN 'W4CASE6' THEN 1 END = 1", "W4CASE6"],
      ["SELECT * FROM t WHERE password = CASE WHEN true THEN 'W4CASE7' END", "W4CASE7"],
      ["SELECT * FROM t WHERE password = ('W4PAREN8')", "W4PAREN8"],
      ["SELECT * FROM t WHERE password = 'W4ADJ9' 'W4ADJ10'", "W4ADJ10"],
      ["SELECT * FROM t WHERE password = 'W4PLUS11' + 'W4PLUS12'", "W4PLUS12"],
      ["SELECT * FROM t WHERE password BETWEEN SYMMETRIC 'W4SYM13' AND 'W4SYM14'", "W4SYM13"],
      ["SELECT * FROM t WHERE password BETWEEN ('W4BP15') AND ('W4BP16')", "W4BP15"],
      ["SELECT * FROM t WHERE CHARINDEX(password, 'W4CHAR17') > 0", "W4CHAR17"],
      ["SELECT * FROM t WHERE REGEXP_LIKE(password, 'W4RGL18')", "W4RGL18"],
      ["SELECT * FROM t WHERE NULLIF(password, 'W4NULL19') IS NULL", "W4NULL19"],
      ["SELECT * FROM t WHERE password = q'[W4QQUOTE20]'", "W4QQUOTE20"],
      ["SELECT * FROM t WHERE check_login(password => 'W4NAMED21')", "W4NAMED21"],
      ["SELECT * FROM t WHERE password := 'W4COLON22'", "W4COLON22"],
      ["SELECT * FROM t WHERE password = (SELECT 'W4SUBQ23')", "W4SUBQ23"],
      ['SELECT * FROM t WHERE password COLLATE "en_US" = \'W4COLL24\'', "W4COLL24"],
      ["SELECT * FROM t WHERE password ^@ 'W4START25'", "W4START25"],
      ["SELECT * FROM t WHERE password OPERATOR(pg_catalog.=) 'W4OPER26'", "W4OPER26"],
      ["SELECT * FROM t WHERE data #>> '{password}' = 'W4JSON27'", "W4JSON27"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure4-a")) s.history.set("cure4-a", []);
    for (const [sql] of cases) {
      s.history.get("cure4-a").unshift({
        id: "lh4-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main4", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("SELECT * FROM t WHERE note = 'hello-note4'"), /hello-note4/);
    assert.match(bench("SELECT * FROM t WHERE CASE status WHEN 'open4' THEN 1 END = 1"), /open4/);
  });

  it("syntax variants scrub through the shared classifier, benign keep", () => {
    const cases = [
      ["password: >-\n  SYN4YAML1", "SYN4YAML1"],
      ["ENV PASSWORD SYN4ENV2", "SYN4ENV2"],
      ['$env:PASSWORD = "SYN4PS3"', "SYN4PS3"],
      ["'password' => 'SYN4ROCKET4'", "SYN4ROCKET4"],
      ["password=correct SYN4MULTI6 battery", "SYN4MULTI6"],
      ["sqlcmd -S db.example -U bob -P SYN4SQLCMD7", "SYN4SQLCMD7"],
      ["ldapsearch -x -D cn=admin -w SYN4LDAP8", "SYN4LDAP8"],
      ["snmpwalk -v2c -c SYN4SNMP9 host.example", "SYN4SNMP9"],
      ["htpasswd -b /etc/htpasswd bob SYN4HT10", "SYN4HT10"],
      ["echo bob:SYN4CHPASS11 | chpasswd", "SYN4CHPASS11"],
      ["openssl passwd -6 SYN4OPENSSL12", "SYN4OPENSSL12"],
      ["java -Dpassword=SYN4JAVA13 -jar app.jar", "SYN4JAVA13"],
      ["ipmitool -H host.example -U admin -P SYN4IPMI16", "SYN4IPMI16"],
      ["mongosh --host db.example -u bob -p SYN4MONGO17", "SYN4MONGO17"],
      ["sqlplus bob/SYN4SQLPLUS18@db.example/app", "SYN4SQLPLUS18"],
      ["gpg --batch --passphrase SYN4BOOL19 -c file.txt", "SYN4BOOL19"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("note: >-\n  hello-yaml4"), /hello-yaml4/, "benign yaml block keeps");
    assert.match(bench("ENV NOTE hello-env4"), /hello-env4/, "benign env space keeps");
  });

  it("canonical vendor shapes mask export + bench", () => {
    const vendors = [
      ["GOCSPX-EXAMPLEEXAMPLEEXAMPLE4444", "GOCSPX-EXAMPLE"],
      ["dckr_pat_EXAMPLEEXAMPLEEXAMPLE4444", "dckr_pat_EXAMPLE"],
      ["hvs.EXAMPLEEXAMPLEEXAMPLE4444", "hvs.EXAMPLE"],
      ["glsa_EXAMPLEEXAMPLEEXAMPLE4444_abcd", "glsa_EXAMPLE"],
      ["dp.st.example.EXAMPLEEXAMPLEEXAMPLE4444", "dp.st.example.EXAMPLE"],
      ["tskey-api-EXAMPLEEXAMPLEEXAMPLE4444", "tskey-api-EXAMPLE"],
      ["dap"+"i0123456789abcd" + "ef0123456789abcdef", "dap"+"i012345" + "6789abcdef"],
      ["r8_EXAMPLEEXAMPLEEXAMPLEEXAMPLE4444", "r8_EXAMPLE"],
      ["gsk_EXAMPLEEXAMPLEEXAMPLEEXAMPLE4444", "gsk_EXAMPLE"],
      ["https://discord.com/api/webhooks/123456789012345678/EXAMPLEEXAMPLEEXAMPLE4444", "EXAMPLEEXAMPLEEXAMPLE4444"],
      ["ABIAEXAMPLEEXAMPLE44", "ABIAEXAMPLE"],
      ["xox"+"e.xoxp-1-EXAMPL" + "EEXAMPLEEXAMPLE4444", "xox"+"e.xoxp" + "-1-EXAMPLE"],
      ["gldt-EXAMPLEEXAMPLEEXAMPLE4444", "gldt-EXAMPLE"],
      ["squ_EXAMPLEEXAMPLEEXAMPLEEXAMPLE4444", "squ_EXAMPLE"],
      ["sdk-0123456789abcdef0123456789abcdef01234567", "sdk-0123456789abcdef"],
      ["patEXAMPLEEXAMPLE44.0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcd", "patEXAMPLEEXAMPLE44"],
      ["pat-"+"na1-01234567-89ab-" + "cdef-0123-456789abcdef", "pat-"+"na1-" + "01234567"],
      ["ATATT3xFfGF0EXAMPLEEXAMPLEEXAMPLE4444=ABCD1234", "ATATT3xFfGF0EXAMPLE"],
      ["pscale_tkn_EXAMPLEEXAMPLEEXAMPLE4444", "pscale_tkn_EXAMPLE"],
      ["rnd_EXAMPLEEXAMPLEEXAMPLE4444", "rnd_EXAMPLE"],
      ["sbp_EXAMPLEEXAMPLEEXAMPLEEXAMPLE4444", "sbp_EXAMPLE"],
      ["nfp_EXAMPLEEXAMPLEEXAMPLEEXAMPLE4444", "nfp_EXAMPLE"],
      ["bkua_EXAMPLEEXAMPLEEXAMPLEEXAMPLE4444", "bkua_EXAMPLE"],
      ["xaat-EXAMPLEEXAMPLEEXAMPLE4444", "xaat-EXAMPLE"],
      ["NRAK-EXAMPLEEXAMPLEEXAMPLE4444", "NRAK-EXAMPLE"],
      ["1//0gEXAMPLEEXAMPLEEXAMPLEEXAMPLE4444", "1//0gEXAMPLE"],
      ["RGAPI-01234567-89ab-cdef-0123-456789abcdef", "RGAPI-01234567"],
      ["xprvEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE4444", "xprvEXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
  });

  it("URL userinfo edges scrub bench + history, email/host/url keep", () => {
    const cases = [
      ["bob:URL4SINGLE1@db/app", "URL4SINGLE1"],
      ["bob:URL4IP2@10.0.0.5/app", "URL4IP2"],
      ["https://URL4TOKENONLY3@db.example/app", "URL4TOKENONLY3"],
      ["https://bob:URL4SLASH5/ss@db.example/app", "URL4SLASH5"],
      ["bob:URL4UNDER7@db_host.example/app", "URL4UNDER7"],
      ["https://bob%3AURL4PCT8@db.example/app", "URL4PCT8"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases.slice(0, 3)) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault4 WHERE zipCode = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases.slice(0, 3)) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
    }
    assert.match(bench("https://x.example/docs/guide4"), /x\.example\/docs\/guide4/);
    assert.match(bench("ada4@example.com"), /ada4@example\.com/);
    assert.match(bench("db4.example/app"), /db4\.example\/app/);
  });
});
