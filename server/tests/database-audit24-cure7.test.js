// Database AUDIT-24 pass-7 cure pins: structural shared scrub /
// classifier — emergency/invite/keypad/vault code + samlResponse
// labels with benign metadata carve-outs (passwordStrength/
// passwordExpiry/webhookEvent/tokenIssuer/tokenAudience/
// passwordChangedAt/keyCreatedAt keep), Redis ACL SETUSER /
// redis.conf user >password + Db2 CONNECT … USER … USING,
// syntax variants (doctl -t, schtasks /rp, signtool /p, arj -g
// attached, influx -password, tsql -P, pulumi config set
// --secret name value, nmap smbpass=, hydra -p; --key-file path
// keeps), canonical vendor shapes (phx_/pk_/pat-na1-/rzp_live_/
// fo1_/HRKU-/apify_api_/BSA/6L/0x4AAAA/suiprivkey1/st./DeepL
// :fx/Telnyx KEY/amzn.mws./Atza|/secret-; pk_live_ publishable
// keeps), URL triple-slash no-scheme userinfo + ;sid= session id.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure7-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["emergencyCode", "inviteCode", "keypadCode", "vaultCode",
  "samlResponse", "emergencyCodes", "invite_code", "saml_response"];
const BENIGN = ["passwordStrength", "passwordExpiry", "webhookEvent",
  "tokenIssuer", "tokenAudience", "passwordChangedAt", "keyCreatedAt",
  "tokenExpiresAt", "secretUpdatedAt", "codeType", "statusCode"];

describe("AUDIT-24 pass7 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main7", engine: "postgresql", host: "h7.example", username: "u7",
      database: "d7", port: 5437, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault7",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL7-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("emergency/invite/keypad/vault code + samlResponse mask, metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL7-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL7-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN7-${c}`).includes(`ASGN7-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep7-${c}`), new RegExp(`keep7-${c}`), `benign assign ${c}`);
    }
  });

  it("Redis ACL/user >password + Db2 CONNECT USING scrub bench/history/board", () => {
    const cases = [
      ["ACL SETUSER bob on >W7REDISACL1 ~* &* +@all", "W7REDISACL1"],
      ["user bob on >W7REDISUSER2 ~* +@all", "W7REDISUSER2"],
      ["ACL SETUSER bob reset on >W7REDISACL3 -@all +get", "W7REDISACL3"],
      ["CONNECT TO app USER bob USING 'W7DB24'", "W7DB24"],
      ['CONNECT TO app USER bob USING "W7DB25"', "W7DB25"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure7-a")) s.history.set("cure7-a", []);
    for (const [sql] of cases) {
      s.history.get("cure7-a").unshift({
        id: "lh7-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main7", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("ACL SETUSER bob on ~app:* +@read"), /~app:\*/);
    assert.match(bench("CONNECT TO app"), /CONNECT TO app/);
    assert.match(bench("SELECT * FROM notes WHERE score > 7"), /score > 7/);
  });

  it("syntax variants scrub through the shared classifier, key-file path keeps", () => {
    const cases = [
      ["doctl auth init -t SYN7DOCTL1", "SYN7DOCTL1"],
      ["schtasks /create /tn Job /tr app.exe /ru bob /rp SYN7SCHTASKS2", "SYN7SCHTASKS2"],
      ["signtool sign /f cert.pfx /p SYN7SIGNTOOL3 app.exe", "SYN7SIGNTOOL3"],
      ["arj a -gSYN7ARJ4 archive.arj file.txt", "SYN7ARJ4"],
      ["influx -host db.example -username bob -password SYN7INFLUX5", "SYN7INFLUX5"],
      ["tsql -S srv -U bob -P SYN7TSQL6", "SYN7TSQL6"],
      ["pulumi config set --secret password SYN7PULUMI7", "SYN7PULUMI7"],
      ["nmap --script smb-enum-shares --script-args smbuser=bob,smbpass=SYN7NMAP8 host.example", "SYN7NMAP8"],
      ["hydra -l bob -p SYN7HYDRA9 ssh://host.example", "SYN7HYDRA9"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("gcloud auth activate-service-account --key-file=/home/bob/key7.json"),
      /\/home\/bob\/key7\.json/);
    assert.match(bench("pulumi config set --secret password SYN7PULUMI7"), /--secret password/);
    assert.match(bench("hydra -l bob -P /usr/share/wordlist7.txt ssh://host.example"),
      /wordlist7\.txt/);
    assert.match(bench("doctl compute droplet list"), /droplet list/);
  });

  it("canonical vendor shapes mask export + bench, publishable pk_live_ keeps", () => {
    const vendors = [
      ["phx_EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "phx_EXAMPLE"],
      ["pk_EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "pk_EXAMPLE"],
      ["pat-"+"na1-EXAMPLEEXAMP" + "LEEXAMPLEEXAMPLE7777", "pat-"+"na1-EXAMPLE"],
      ["rzp_live_EXAMPLEEXAMPLE77", "rzp_live_EXAMPLE"],
      ["rzp_test_EXAMPLEEXAMPLE77", "rzp_test_EXAMPLE"],
      ["fo1_EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "fo1_EXAMPLE"],
      ["HRKU-EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "HRKU-EXAMPLE"],
      ["apify_api_EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "apify_api_EXAMPLE"],
      ["BSAEXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "BSAEXAMPLE"],
      ["6LEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "6LEXAMPLE"],
      ["0x4AAAAEXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "0x4AAAAEXAMPLE"],
      ["suiprivkey1EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "suiprivkey1EXAMPLE"],
      ["st.EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "st.EXAMPLE"],
      ["EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777:fx", "EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777:fx"],
      ["KEYEXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "KEYEXAMPLE"],
      ["amzn.mws.EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "amzn.mws.EXAMPLE"],
      ["Atza|EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "Atza|EXAMPLE"],
      ["secret-EXAMPLEEXAMPLEEXAMPLEEXAMPLE7777", "secret-EXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    assert.match(bench("pk_live_EXAMPLEEXAMPLEEXAMPLE7777"), /pk_live_EXAMPLE/);
    assert.match(bench("pk_test_EXAMPLEEXAMPLEEXAMPLE7777"), /pk_test_EXAMPLE/);
    assert.match(bench("pk.eyJ1IjoiEXAMPLEEXAMPLE7777"), /pk\.eyJ1IjoiEXAMPLE/);
    assert.match(bench("phc_EXAMPLEEXAMPLEEXAMPLE7777"), /phc_EXAMPLE/);
    assert.match(bench("secret-keeping"), /secret-keeping/, "short secret- keeps");
    assert.match(bench("pk_short"), /pk_short/, "short pk_ keeps");
  });

  it("URL triple-slash no-scheme userinfo + ;sid= scrub, plain keep", () => {
    const cases = [
      ["///bob:URL7TRIPLE1@db.example/app", "URL7TRIPLE1"],
      ["https://db.example/app;sid=URL7SID2", "URL7SID2"],
      ["https://db.example/app;jsessionid=URL7JSESSION3", "URL7JSESSION3"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault7 WHERE statusCode = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases) assert.equal(hist.includes(secret), false, `history ${secret}`);
    assert.match(bench("file:///home/bob/notes7.txt"), /\/home\/bob\/notes7\.txt/);
    assert.match(bench("https://db.example/app?email=bob7@example.com"), /bob7@example\.com/);
    assert.match(bench("ada7@example.com"), /ada7@example\.com/);
    assert.match(bench("https://bob7@db.example/app"), /bob7@db\.example/);
  });
});
