// Database AUDIT-24 pass-8 cure pins: structural shared scrub /
// classifier — panic/duress/override/supervisor/till/locker/puk
// code + keytab/pgpass/netrc/kubeconfig contents labels with
// benign metadata carve-outs (passwordEntropy/tokenScope/
// keyPurpose/keyOwner/webhookMethod/secretOwner/tokenPermissions/
// keyPermissions keep), Oracle IDENTIFIED BY VALUES / Derby
// SYSCS_SET_DATABASE_PROPERTY / Redis ACL #hash / sentinel
// auth-pass (RANDOM PASSWORD keeps), syntax variants (isql
// positional, beeline -p, dscl -passwd, security -w, curl
// --proxy-user/-U, npm config _authToken, crane/oc login -p,
// echo|docker --password-stdin / sudo -S / su, snmp -A, racadm
// -p; rsync --password-file path keeps), canonical vendor shapes
// (glc_/api-/tfp_/ATTA/okta-00/eth-0x64/aptos-priv/near-ed25519/
// Ltpv/xrp-s/cfut_/dapi/st2./tr_dev_; 40-hex address keeps), URL
// cvs :pserver: userinfo + Digest response=.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure8-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["panicCode", "duressCode", "overrideCode", "supervisorCode",
  "tillCode", "lockerCode", "pukCode", "keytabContents", "pgpassContents",
  "netrcContents", "kubeconfigContents", "panic_code", "lockerCodes",
  "keytab_contents", "kubeconfig_content"];
const BENIGN = ["passwordEntropy", "tokenScope", "keyPurpose", "keyOwner",
  "webhookMethod", "secretOwner", "tokenPermissions", "keyPermissions",
  "authMethod", "keyScope", "secretPurpose", "tokenOwner"];

describe("AUDIT-24 pass8 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main8", engine: "postgresql", host: "h8.example", username: "u8",
      database: "d8", port: 5438, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault8",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL8-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("panic/duress/override/supervisor/till/locker/puk code + credential-file contents mask, metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL8-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL8-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN8-${c}`).includes(`ASGN8-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep8-${c}`), new RegExp(`keep8-${c}`), `benign assign ${c}`);
    }
  });

  it("Oracle VALUES / Derby property / Redis ACL #hash / sentinel auth-pass scrub bench/history/board, RANDOM keeps", () => {
    const cases = [
      ["CREATE USER bob IDENTIFIED BY VALUES 'W8ORACLE1'", "W8ORACLE1"],
      ["ALTER USER bob IDENTIFIED BY VALUES 'W8ORACLE2'", "W8ORACLE2"],
      ["CALL SYSCS_UTIL.SYSCS_SET_DATABASE_PROPERTY('derby.user.bob','W8DERBY3')", "W8DERBY3"],
      ["ACL SETUSER bob on #W8REDISHASH4 ~* +@all", "W8REDISHASH4"],
      ["user bob on #W8REDISHASH5 ~* +@all", "W8REDISHASH5"],
      ["sentinel auth-pass mymaster W8SENTINEL6", "W8SENTINEL6"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure8-a")) s.history.set("cure8-a", []);
    for (const [sql] of cases) {
      s.history.get("cure8-a").unshift({
        id: "lh8-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main8", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("ALTER USER bob IDENTIFIED BY RANDOM PASSWORD"), /RANDOM PASSWORD/);
    assert.match(bench("CALL SYSCS_UTIL.SYSCS_SET_DATABASE_PROPERTY('derby.database.sqlAuthorization','true')"),
      /sqlAuthorization/);
    assert.match(bench("ACL SETUSER bob on ~app:* +@read"), /~app:\*/);
    assert.match(bench("sentinel monitor mymaster"), /sentinel monitor mymaster/);
  });

  it("syntax variants scrub through the shared classifier, password-file path keeps", () => {
    const cases = [
      ["isql -v DSN bob SYN8ISQL1", "SYN8ISQL1"],
      ["beeline -u jdbc:hive2://db.example -n bob -p SYN8BEELINE2", "SYN8BEELINE2"],
      ["dscl . -passwd /Users/bob SYN8DSCL3", "SYN8DSCL3"],
      ["security add-generic-password -a bob -s app -w SYN8KEYCHAIN4", "SYN8KEYCHAIN4"],
      ["curl --proxy-user bob:SYN8PROXY5 https://api.example/data", "SYN8PROXY5"],
      ["curl -U bob:SYN8CURLU6 -x proxy.example:8080 https://api.example/data", "SYN8CURLU6"],
      ["npm config set //registry.npmjs.org/:_authToken SYN8NPMAUTH7", "SYN8NPMAUTH7"],
      ["crane auth login registry.example -u bob -p SYN8CRANE8", "SYN8CRANE8"],
      ["oc login https://api.example -u bob -p SYN8OC9", "SYN8OC9"],
      ["echo SYN8DOCKER10 | docker login -u bob --password-stdin registry.example", "SYN8DOCKER10"],
      ["snmpget -v3 -u bob -A SYN8SNMP11 -a SHA host.example .1.3.6", "SYN8SNMP11"],
      ["racadm -r idrac.example -u bob -p SYN8RACADM12 getsysinfo", "SYN8RACADM12"],
      ["echo SYN8SUDO13 | sudo -S apt update", "SYN8SUDO13"],
      ["echo SYN8SU14 | su - bob -c id", "SYN8SU14"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("rsync --password-file=/home/bob/rsync8.secrets src/ host::mod/"),
      /rsync8\.secrets/);
    assert.match(bench("docker login -u bob8 --password-stdin registry.example"),
      /--password-stdin/);
    assert.match(bench("echo hello8 | grep hello"), /hello8/);
    assert.match(bench("isql -v DSN bob"), /isql -v DSN bob/);
    assert.match(bench("npm config set registry https://registry.example/"),
      /registry\.example/);
  });

  it("canonical vendor shapes mask export + bench, 40-hex address keeps", () => {
    const vendors = [
      ["glc_EXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "glc_EXAMPLE"],
      ["api-EXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "api-EXAMPLE"],
      ["tfp_EXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "tfp_EXAMPLE"],
      ["ATTAEXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "ATTAEXAMPLE"],
      ["00EXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "00EXAMPLE"],
      ["0xEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE88888888", "0xEXAMPLE"],
      ["ed25519-priv-EXAMPLEEXAMPLEEXAMPLE8888", "ed25519-priv-EXAMPLE"],
      ["ed25519:EXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "ed25519:EXAMPLE"],
      ["LtpvEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "LtpvEXAMPLE"],
      ["sEXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "sEXAMPLE"],
      ["cfut_EXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "cfut_EXAMPLE"],
      ["dapiEXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "dapiEXAMPLE"],
      ["st2.EXAMPLEEXAMPLEEXAMPLEEXAMPLE8888", "st2.EXAMPLE"],
      ["tr_dev_EXAMPLEEXAMPLEEXAMPLE8888", "tr_dev_EXAMPLE"],
      ["tr_prod_EXAMPLEEXAMPLEEXAMPLE8888", "tr_prod_EXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    assert.match(bench("0xEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE88888888"),
      /0xEXAMPLEEXAMPLE/, "40-char address keeps");
    assert.match(bench("glc_short"), /glc_short/, "short glc_ keeps");
    assert.match(bench("api-docs"), /api-docs/, "short api- keeps");
    assert.match(bench("tr_dev_notes"), /tr_dev_notes/, "short tr_dev_ keeps");
  });

  it("URL cvs pserver userinfo + Digest response scrub, plain keep", () => {
    const cases = [
      [":pserver:bob:URL8CVS1@cvs.example:/repo", "URL8CVS1"],
      ['Authorization: Digest username="bob", response="URL8DIGEST2"', "URL8DIGEST2"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault8 WHERE tokenScope = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases) assert.equal(hist.includes(secret), false, `history ${secret}`);
    assert.match(bench("ada8@example.com"), /ada8@example\.com/);
    assert.match(bench(":ext:bob@cvs.example:/repo"), /:ext:bob@cvs\.example/);
    assert.match(bench('{"response":200}'), /response\\":200/);
    assert.match(bench("https://bob8@db.example/app"), /bob8@db\.example/);
  });
});
