// Database AUDIT-24 pass-10 cure pins: structural shared scrub /
// classifier — elevator/turnstile/barrier/shutter/storeroom/
// janitor/cleaner/concierge/doorman/caretaker/superintendent/
// landlord code + envFile/dotenv/vaultFile/walletFile contents
// labels with benign metadata carve-outs (password/token/key/
// secret/credential max+min age, webhook scheme/path/protocol,
// key/secret/credential/token path+protocol, passwordProtocol
// keep), HANA bare PASSWORD / dsadd -pwd / consul kv put +
// etcdctl put secret-path values, syntax variants (sqlldr
// user/pw, bteq .logon, nodetool -pw, vault login positional,
// ansible-vault encrypt_string, cf/fly login -p, jenkins-cli
// -auth, echo|gh --with-token, echo|pass insert, age/rage/
// minisign heredoc passphrase), canonical vendor shapes (glft-/
// dt0c01./dt0s16./LTAI/AKID/SCWSECRET-/oy2/FQoGZXIv/AX/cu_/
// uptimerobot u<id>-/asana 1:/elastic ApiKey/grafana eyJrIjoi/
// sumo su/wandb_v1_/appwrite standard_/apollo service:app:/
// hive_/xau_/fnAE+fnAF/convex prod:dep|/dp.admin./hvp./clarifai
// Key/ghost id:hex/A21AA/AQEx/zoho 1000./3MVG/acc_; short
// shapes keep), signature headers (X-Signature/X-Twilio-
// Signature/X-Shopify-Hmac-Sha256 bare values; plain signature/
// host text keeps).
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure10-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["elevatorCode", "turnstileCode", "barrierCode", "shutterCode",
  "storeroomCode", "janitorCode", "cleanerCode", "conciergeCode",
  "doormanCode", "caretakerCode", "superintendentCode", "landlordCode",
  "envFileContents", "dotenvContents", "vaultFileContents",
  "walletFileContents", "elevator_code", "janitorCodes",
  "env_file_contents", "dotenv_content", "vault_file_content",
  "wallet_file_contents", "landlordcode", "envfilecontents"];
const BENIGN = ["passwordMaxAge", "tokenMaxAge", "keyMaxAge", "secretMaxAge",
  "credentialMaxAge", "passwordMinAge", "tokenMinAge", "keyMinAge",
  "secretMinAge", "credentialMinAge", "webhookScheme", "webhookPath",
  "keyPath", "secretPath", "credentialPath", "tokenPath",
  "webhookProtocol", "tokenProtocol", "keyProtocol", "secretProtocol",
  "credentialProtocol", "passwordProtocol", "password_max_age",
  "token_path", "webhook_scheme"];

describe("AUDIT-24 pass10 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main10", engine: "postgresql", host: "h10.example", username: "u10",
      database: "d10", port: 5440, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault10",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL10-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("building/staff code + credential-file contents mask, metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL10-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL10-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN10-${c}`).includes(`ASGN10-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep10-${c}`), new RegExp(`keep10-${c}`), `benign assign ${c}`);
    }
  });

  it("HANA/dsadd/consul-kv/etcd-put scrub bench/history/board, benign keep", () => {
    const cases = [
      ["CREATE USER bob PASSWORD W10HANA1", "W10HANA1"],
      ["ALTER USER bob PASSWORD W10HANA2", "W10HANA2"],
      ['dsadd user "cn=bob,dc=example,dc=com" -pwd W10DSADD3 -disabled no', "W10DSADD3"],
      ["dsmod user cn=bob,dc=example -pwd W10DSMOD4", "W10DSMOD4"],
      ["consul kv put secret/bob W10CONSULKV5", "W10CONSULKV5"],
      ["consul kv put app/password W10CONSULKV6", "W10CONSULKV6"],
      ["etcdctl put /secret/bob W10ETCDPUT7", "W10ETCDPUT7"],
      ["etcdctl put /app/token W10ETCDPUT8", "W10ETCDPUT8"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure10-a")) s.history.set("cure10-a", []);
    for (const [sql] of cases) {
      s.history.get("cure10-a").unshift({
        id: "lh10-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main10", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("CREATE ROLE bob10 WITH LOGIN"), /WITH LOGIN/);
    assert.match(bench("ALTER USER bob10 NOLOGIN"), /NOLOGIN/);
    assert.match(bench("CREATE USER bob10 WITH PASSWORD NULL"), /PASSWORD NULL/);
    assert.match(bench("ALTER USER bob10 PASSWORD EXPIRE INTERVAL 90 DAY"), /90 DAY/);
    assert.match(bench("consul kv put config/app keep10-consul"), /keep10-consul/);
    assert.match(bench("etcdctl put /config/app keep10-etcd"), /keep10-etcd/);
    assert.match(bench("consul kv get secret/bob"), /secret\/bob/);
    assert.match(bench("dsadd user cn=bob10,dc=example -disabled no"), /bob10/);
  });

  it("syntax variants scrub through the shared classifier, benign keep", () => {
    const cases = [
      ["sqlldr bob/SYN10SQLLDR1@db.example control=load.ctl", "SYN10SQLLDR1"],
      ["bteq .logon db.example/bob,SYN10BTEQ2", "SYN10BTEQ2"],
      ["nodetool -h db.example -u bob -pw SYN10NODETOOL3 status", "SYN10NODETOOL3"],
      ["vault login SYN10VAULTLOGIN4", "SYN10VAULTLOGIN4"],
      ["vault login -method=token SYN10VAULTLOGIN5", "SYN10VAULTLOGIN5"],
      ["ansible-vault encrypt_string SYN10ANSVAULT6 --name db_pass", "SYN10ANSVAULT6"],
      ["cf login -a https://api.example -u bob -p SYN10CFLOGIN7", "SYN10CFLOGIN7"],
      ["fly -t main login -u bob -p SYN10FLY8", "SYN10FLY8"],
      ["java -jar jenkins-cli.jar -s https://ci.example -auth bob:SYN10JENKINS9 version", "SYN10JENKINS9"],
      ["echo SYN10GH10 | gh auth login --with-token", "SYN10GH10"],
      ["echo SYN10PASS11 | pass insert app/bob", "SYN10PASS11"],
      ["age -p -o file.age file.txt <<< SYN10AGE12", "SYN10AGE12"],
      ["rage -p -o file.age file.txt <<< SYN10RAGE13", "SYN10RAGE13"],
      ["minisign -S -s minisign.key -m file.txt <<< SYN10MINISIGN14", "SYN10MINISIGN14"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("vault login -method=userpass username=bob10"), /username=bob10/);
    assert.match(bench("ansible-vault view secrets10.yml"), /secrets10\.yml/);
    assert.match(bench("echo hello10 | grep hello"), /hello10/);
    assert.match(bench("gh auth status"), /auth status/);
    assert.match(bench("pass show app/bob10"), /app\/bob10/);
    assert.match(bench("age -r age1exampleexampleexampleexampleexample1010 file10.txt"), /file10\.txt/);
    assert.match(bench("myapp --token-file /home/bob/token10.txt"), /token10\.txt/);
  });

  it("canonical vendor shapes mask export + bench, short shapes keep", () => {
    const vendors = [
      ["glft-EXAMPLEEXAMPLEEXAMPLE9999", "glft-EXAMPLE"],
      ["gloas-EXAMPLEEXAMPLEEXAMPLE9999", "gloas-EXAMPLE"],
      ["dt0c01.EXAMPLEEXAMPLEEXAMPLE9999.EXAMPLEEXAMPLEEXAMPLE9999", "dt0c01.EXAMPLE"],
      ["dt0s16.EXAMPLEEXAMPLEEXAMPLE9999.EXAMPLEEXAMPLEEXAMPLE9999", "dt0s16.EXAMPLE"],
      ["LTAI5tEXAMPLEEXAMPLEEXAMPLE9999", "LTAI5tEXAMPLE"],
      ["AKIDEXAMPLEEXAMPLEEXAMPLE9999", "AKIDEXAMPLE"],
      ["SCWSECRET-EXAMPLEEXAMPLEEXAMPLE9999", "SCWSECRET-EXAMPLE"],
      ["oy2aEXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "oy2aEXAMPLE"],
      ["FQoGZXIvYXdzEXAMPLEEXAMPLEEXAMPLE9999", "FQoGZXIvYXdzEXAMPLE"],
      ["AXEXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "AXEXAMPLEEXAMPLE"],
      ["cu_EXAMPLEEXAMPLEEXAMPLE9999", "cu_EXAMPLE"],
      ["u1234567-EXAMPLEEXAMPLEEXAMPLE9999", "u1234567-EXAMPLE"],
      ["1/1201234567890123:EXAMPLEEXAMPLEEXAMPLE9999", "1/1201234567890123:EXAMPLE"],
      ["ApiKey EXAMPLEEXAMPLEEXAMPLE9999:EXAMPLEEXAMPLEEXAMPLE9999", "ApiKey EXAMPLE"],
      ["eyJrIjoiEXAMPLEEXAMPLEEXAMPLE9999", "eyJrIjoiEXAMPLE"],
      ["suEXAMPLEEXAMPLEEXAMPLE9999", "suEXAMPLEEXAMPLE"],
      ["wandb_v1_EXAMPLEEXAMPLEEXAMPLE9999", "wandb_v1_EXAMPLE"],
      ["standard_EXAMPLEEXAMPLEEXAMPLE9999", "standard_EXAMPLE"],
      ["service:app:EXAMPLEEXAMPLEEXAMPLE9999", "service:app:EXAMPLE"],
      ["hive_EXAMPLEEXAMPLEEXAMPLE9999", "hive_EXAMPLE"],
      ["xau_EXAMPLEEXAMPLEEXAMPLE9999", "xau_EXAMPLE"],
      ["fnAEEXAMPLEEXAMPLEEXAMPLE9999", "fnAEEXAMPLE"],
      ["fnAFEXAMPLEEXAMPLEEXAMPLE9999", "fnAFEXAMPLE"],
      ["prod:app-123|EXAMPLEEXAMPLEEXAMPLE9999", "prod:app-123|EXAMPLE"],
      ["dp.admin.EXAMPLEEXAMPLEEXAMPLE9999", "dp.admin.EXAMPLE"],
      ["hvp.EXAMPLEEXAMPLEEXAMPLE9999", "hvp.EXAMPLE"],
      ["Key EXAMPLEEXAMPLEEXAMPLE9999", "Key EXAMPLE"],
      ["0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcd",
        "0123456789abcdef01234567:0123456789abcdef"],
      ["A21AAEXAMPLEEXAMPLEEXAMPLE9999", "A21AAEXAMPLE"],
      ["AQExEXAMPLEEXAMPLEEXAMPLE9999", "AQExEXAMPLE"],
      ["1000.EXAMPLEEXAMPLEEXAMPLE9999.EXAMPLEEXAMPLEEXAMPLE9999", "1000.EXAMPLE"],
      ["3MVGEXAMPLEEXAMPLEEXAMPLE9999", "3MVGEXAMPLE"],
      ["acc_EXAMPLEEXAMPLEEXAMPLE9999", "acc_EXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    for (const short of ["glft-short", "dt0c01.short", "LTAIshort", "AKIDshort",
      "SCWSECRET-short", "oy2short", "FQoGZXIvshort", "AXshort", "cu_short",
      "u123-short", "ApiKey short", "eyJrIjoishort", "sushort",
      "wandb_v1_short", "standard_short", "service:app:short", "hive_short",
      "xau_short", "fnAEshort", "prod:app|short", "dp.admin.short",
      "hvp.short", "Key short", "A21AAshort", "AQExshort", "1000.short",
      "3MVGshort", "acc_short"]) {
      assert.match(bench(short), new RegExp(short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        `short ${short} keeps`);
    }
    assert.match(bench("G-EXAMPLE1010"), /G-EXAMPLE1010/);
    assert.match(bench("phc_EXAMPLEEXAMPLEEXAMPLE1010"), /phc_EXAMPLE/);
    assert.match(bench("bc1qexampleexampleexampleexample1010"), /bc1qexampleexample/);
  });

  it("signature headers scrub bare values, plain signature/host text keeps", () => {
    const cases = [
      ["X-Signature: URL10XSIG1", "URL10XSIG1"],
      ["X-Twilio-Signature: URL10TWILIOSIG2", "URL10TWILIOSIG2"],
      ["X-Shopify-Hmac-Sha256: URL10SHOPIFYHMAC3", "URL10SHOPIFYHMAC3"],
      ["X-Webhook-Signature: URL10WEBHOOKSIG4", "URL10WEBHOOKSIG4"],
      ["Stripe-Signature: t=123,v1=URL10STRIPESIG5", "URL10STRIPESIG5"],
      ["X-Hub-Signature-256: sha256=URL10HUBSIG6", "URL10HUBSIG6"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault10 WHERE passwordMaxAge = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases) assert.equal(hist.includes(secret), false, `history ${secret}`);
    assert.match(bench("signature status open10"), /open10/);
    assert.match(bench("Signature: verified by bob10"), /verified by bob10/);
    assert.match(bench("Host: host10.example"), /host10\.example/);
    assert.match(bench("https://host10.example/status"), /host10\.example\/status/);
  });
});
