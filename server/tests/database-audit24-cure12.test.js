// Database AUDIT-24 pass-12 cure pins: structural shared scrub /
// classifier — atrium/mezzanine/penthouse/terrace/balcony/parking/
// loadingDock/freight/custodian/bellhop/groundskeeper/pool/spa/gym/
// sauna/gatehouse/guardhouse/watchman/patrol/clubhouse/wineCellar/
// storageUnit code + terraformState/ansibleVault/wireguardConfig/
// openvpnConfig/azureProfile contents labels with benign metadata
// carve-outs (expiry/renewal/retry-delay/change+audit-interval/
// complexity-score/rotation-schedule/age-limit/lifetime-days/
// storage-backend/endpoint+reset-url/key-size-bits keep),
// accumulo createuser -p / boundary set-password / vault operator
// unseal / securityadmin -p / solr -credentials / rqlite -auth /
// arangodb users.save (PASSWORD EXPIRED keeps), syntax variants
// (swift -K, rclone crypt password pair, boundary authenticate
// -password, gsql/nebula-console/accumulo-shell/sqlline -p, isql
// -password, ybsql -W, arangosh --server.password), canonical
// vendor shapes (DigitalOcean DO00, Baidu ALTAK-, PayPal E21AA,
// Braintree access_token$production$, Alpaca PK, Mandrill md-,
// Postman PMAK-, GitBook gb_api_, ReadMe rdme_, Asana 2/; short
// shapes + Radar prj_test_pk_ publishable + Turnstile 0x4AAAAAAA
// sitekey keep), AWS4-HMAC-SHA256 Signature= (plain signature/host
// text keeps).
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure12-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["atriumCode", "mezzanineCode", "penthouseCode", "terraceCode",
  "balconyCode", "parkingCode", "loadingDockCode", "freightCode",
  "custodianCode", "bellhopCode", "groundskeeperCode", "poolCode",
  "spaCode", "gymCode", "saunaCode", "gatehouseCode", "guardhouseCode",
  "watchmanCode", "patrolCode", "clubhouseCode", "wineCellarCode",
  "storageUnitCode", "terraformStateContents", "ansibleVaultContents",
  "wireguardConfigContents", "openvpnConfigContents", "azureProfileContents",
  "atrium_code", "loading_dock_code", "wine_cellar_code",
  "storage_unit_code", "terraform_state_contents",
  "wireguard_config_content", "azure_profile_content",
  "atriumcode", "loadingdockcode", "terraformstatecontents"];
const BENIGN = ["passwordExpiryDays", "tokenExpirySeconds",
  "secretExpiryWindow", "credentialRenewalDays", "webhookRetryDelaySeconds",
  "passwordChangeIntervalDays", "credentialAuditIntervalDays",
  "passwordComplexityScore", "secretRotationSchedule",
  "keyRenewalIntervalDays", "passwordAgeLimitDays", "credentialLifetimeDays",
  "secretStorageBackend", "webhookEndpointUrl", "passwordResetUrl",
  "keySizeBits", "password_expiry_days", "token_expiry_seconds",
  "secret_rotation_schedule", "credential_lifetime_days",
  "webhook_endpoint_url", "key_size_bits"];

describe("AUDIT-24 pass12 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main12", engine: "postgresql", host: "h12.example", username: "u12",
      database: "d12", port: 5442, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault12",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL12-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("building/staff code + credential-file contents mask, benign metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL12-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL12-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN12-${c}`).includes(`ASGN12-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep12-${c}`), new RegExp(`keep12-${c}`), `benign assign ${c}`);
    }
    // Metadata carve-outs do not unmask the credential itself.
    assert.equal(bench("passwordExpiryValue=ASGN12-expval").includes("ASGN12-expval"), false);
    assert.equal(bench("secretRotationValue=ASGN12-rotval").includes("ASGN12-rotval"), false);
    assert.equal(bench("webhookEndpointToken=ASGN12-endtok").includes("ASGN12-endtok"), false);
    assert.equal(bench("passwordResetToken=ASGN12-resettok").includes("ASGN12-resettok"), false);
    assert.equal(bench("keySizeValue=ASGN12-sizeval").includes("ASGN12-sizeval"), false);
  });

  it("accumulo/boundary/vault/securityadmin/solr/rqlite/arango scrub bench/history/board, EXPIRED keeps", () => {
    const cases = [
      ["accumulo shell -u root -e 'createuser bob -p W12ACCUMULO1'", "W12ACCUMULO1"],
      ["boundary accounts set-password -id acct_123 -password W12BOUNDARY2", "W12BOUNDARY2"],
      ["vault operator unseal W12UNSEAL3", "W12UNSEAL3"],
      ["securityadmin.sh -cd config -icl -nhnv -key key.pem -cert cert.pem -cacert ca.pem -p W12OPENSEARCH4", "W12OPENSEARCH4"],
      ["solr auth enable -type basicAuth -credentials bob:W12SOLR5 -blockUnknown true", "W12SOLR5"],
      ["rqlite -auth bob:W12RQLITE6 http://db.example:4001", "W12RQLITE6"],
      ["arangosh --javascript.execute-string \"require('@arangodb/users').save('bob','W12ARANGO7')\"", "W12ARANGO7"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure12-a")) s.history.set("cure12-a", []);
    for (const [sql] of cases) {
      s.history.get("cure12-a").unshift({
        id: "lh12-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main12", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("ALTER USER bob12 PASSWORD EXPIRED"), /PASSWORD EXPIRED/);
    assert.match(bench("CREATE USER bob12 WITH LOGIN"), /WITH LOGIN/);
    assert.match(bench("vault operator unseal -check"), /unseal -check/);
    assert.match(bench("solr auth list"), /auth list/);
  });

  it("syntax variants scrub through the shared classifier, benign paths keep", () => {
    const cases = [
      ["swift -A https://auth.example/v1.0 -U bob -K SYN12SWIFT1 list", "SYN12SWIFT1"],
      ["rclone config create crypt12 crypt remote=app: password SYN12RCLONE2", "SYN12RCLONE2"],
      ["boundary authenticate password -login-name bob -password SYN12BOUNDARY3", "SYN12BOUNDARY3"],
      ["gsql -u bob -p SYN12GSQL4 'SHOW USER'", "SYN12GSQL4"],
      ["nebula-console -addr graph.example -port 9669 -u bob -p SYN12NEBULA5", "SYN12NEBULA5"],
      ["accumulo shell -u bob -p SYN12ACCUMULO6", "SYN12ACCUMULO6"],
      ["sqlline.sh -u jdbc:ignite:thin://db.example -n bob -p SYN12SQLLINE7", "SYN12SQLLINE7"],
      ["sqlline -u jdbc:drill:zk=zk.example -n bob -p SYN12DRILL8", "SYN12DRILL8"],
      ["isql -user bob -password SYN12ISQL9 db.example:app", "SYN12ISQL9"],
      ["ybsql -h db.example -U bob -W SYN12YBSQL10 app", "SYN12YBSQL10"],
      ["arangosh --server.endpoint tcp://db.example:8529 --server.username bob --server.password SYN12ARANGOSH11", "SYN12ARANGOSH11"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("kubectl config set-credentials bob --client-certificate=/home/bob/cert12.crt --client-key=/home/bob/key12.key"), /cert12\.crt/);
    assert.match(bench("kubectl --token-file=/home/bob/token12.txt get pods"), /token12\.txt/);
    assert.match(bench("docker secret create app /home/bob/secret12.txt"), /secret12\.txt/);
    assert.match(bench("echo placeholder12 | docker login --username bob --password-stdin registry.example"), /password-stdin/);
    assert.match(bench("curl --netrc-file /home/bob/netrc12.txt https://api.example"), /netrc12\.txt/);
    assert.match(bench("arangosh --server.endpoint tcp://db.example:8529 --server.username bob"), /server\.username bob/);
    assert.match(bench("swift list container12"), /container12/);
  });

  it("canonical vendor shapes mask export + bench, short + listed sitekeys keep", () => {
    const vendors = [
      ["DO00EXAMPLEEXAMPLEEXAMPLE1212", "DO00EXAMPLE"],
      ["ALTAK-EXAMPLEEXAMPLEEXAMPLE1212", "ALTAK-EXAMPLE"],
      ["E21AAEXAMPLEEXAMPLEEXAMPLE1212", "E21AAEXAMPLE"],
      ["access_token$production$EXAMPLEEXAMPLE1212$EXAMPLEEXAMPLEEXAMPLE1212", "access_token$production$EXAMPLE"],
      ["PKEXAMPLEEXAMPLEEXAMPLE1212", "PKEXAMPLE"],
      ["md-EXAMPLEEXAMPLEEXAMPLE1212", "md-EXAMPLE"],
      ["PMAK-EXAMPLEEXAMPLEEXAMPLE1212", "PMAK-EXAMPLE"],
      ["gb_api_EXAMPLEEXAMPLEEXAMPLE1212", "gb_api_EXAMPLE"],
      ["rdme_EXAMPLEEXAMPLEEXAMPLE1212", "rdme_EXAMPLE"],
      ["2/EXAMPLEEXAMPLEEXAMPLE1212", "2/EXAMPLEEXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    for (const short of ["DO00short", "ALTAK-short", "E21AAshort",
      "PKshort", "md-short", "PMAK-short", "gb_api_short", "rdme_short",
      "2/short"]) {
      assert.match(bench(short), new RegExp(short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        `short ${short} keeps`);
    }
    assert.match(bench("prj_test_pk_EXAMPLEEXAMPLEEXAMPLE1212"), /prj_test_pk_EXAMPLE/);
    assert.match(bench("prj_live_pk_EXAMPLEEXAMPLEEXAMPLE1212"), /prj_live_pk_EXAMPLE/);
    assert.equal(bench("prj_live_sk_EXAMPLEEXAMPLEEXAMPLE1212").includes("prj_live_sk_EXAMPLE"), false);
    assert.match(bench("0x4AAAAAAAEXAMPLEEXAMPLE1212"), /0x4AAAAAAAEXAMPLE/);
    assert.equal(bench("0x4AAAAEXAMPLEEXAMPLEEXAMPLEEXAMPLE1212").includes("0x4AAAAEXAMPLE"), false);
    assert.match(bench("pubkey-EXAMPLEEXAMPLEEXAMPLE1212"), /pubkey-EXAMPLE/);
    assert.match(bench("phc_EXAMPLEEXAMPLEEXAMPLE1212"), /phc_EXAMPLE/);
    assert.match(bench("Iv1.EXAMPLEEXAMPLE1212"), /Iv1\.EXAMPLE/);
  });

  it("AWS signature scrubs, plain signature/host text keeps", () => {
    const cases = [
      ["Authorization: AWS4-HMAC-SHA256 Credential=bob/20261229/us-east-1/s3/aws4_request, SignedHeaders=host, Signature=URL12AWS1", "URL12AWS1"],
      ["Authorization: AWS4-HMAC-SHA256 Credential=bob/20261229/eu-west-1/ec2/aws4_request, SignedHeaders=host;x-amz-date, Signature=URL12AWS2", "URL12AWS2"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault12 WHERE passwordExpiryDays = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases) assert.equal(hist.includes(secret), false, `history ${secret}`);
    assert.match(bench("signature required12 for host12"), /signature required12/);
    assert.match(bench("Signature: verified by bob12"), /verified by bob12/);
    assert.match(bench("Host: host12.example"), /host12\.example/);
    assert.match(bench("SignedHeaders=host"), /SignedHeaders=host/);
  });
});
