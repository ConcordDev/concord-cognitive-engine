// Database AUDIT-24 pass-17 cure pins: structural shared scrub /
// classifier — smokehouse/springhouse/watchtower/granary/silo/
// millhouse/bakehouse/brewhouse/distillery/tannery/foundry/
// smithy/forge/kiln/quarry code + firewall/mail/web/app/db/tls/
// ssl/voip/ethernet/vlan/trunk/spanning-tree config contents
// labels with benign metadata carve-outs (response-code /
// last-accessed-at keep), ipmitool/racadm/net-snmp/freeipa/
// keepassxc/pass/gcloud-secrets/hcloud, syntax variants
// (prosodyctl-register/wp-user_pass), canonical vendor shapes
// (worldpay T_S_/adyen AQEv/braintree access_token$production$;
// short + conekta key_public/resend re_public keep), signature
// group held.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure17-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["smokehouseCode", "springhouseCode", "watchtowerCode",
  "granaryCode", "siloCode", "millhouseCode", "bakehouseCode",
  "brewhouseCode", "distilleryCode", "tanneryCode", "foundryCode",
  "smithyCode", "forgeCode", "kilnCode", "quarryCode",
  "firewallConfigContents", "mailConfigContents", "webConfigContents",
  "appConfigContents", "dbConfigContents", "tlsConfigContents",
  "sslConfigContents", "voipConfigContents", "ethernetConfigContents",
  "vlanConfigContents", "trunkConfigContents",
  "spanningTreeConfigContents",
  "smokehouse_code", "quarry_code", "firewall_config_contents",
  "spanning_tree_config_content", "smokehousecode", "quarrycode",
  "firewallconfigcontents", "spanningtreeconfigcontents"];
const BENIGN = ["webhookResponseCode", "secretLastAccessedAt",
  "webhook_response_code", "secret_last_accessed_at",
  "tokenResponseCode", "credentialLastAccessedAt"];

describe("AUDIT-24 pass17 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main17", engine: "postgresql", host: "h17.example", username: "u17",
      database: "d17", port: 5447, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault17",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL17-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("place code + config contents mask, benign metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL17-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL17-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN17-${c}`).includes(`ASGN17-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep17-${c}`), new RegExp(`keep17-${c}`), `benign assign ${c}`);
    }
    // Metadata carve-outs do not unmask the credential itself.
    assert.equal(bench("webhookResponseCodeValue=ASGN17-responseval").includes("ASGN17-responseval"), false);
    assert.equal(bench("secretLastAccessedAtValue=ASGN17-accessedval").includes("ASGN17-accessedval"), false);
  });

  it("ipmitool/racadm/net-snmp/freeipa/keepassxc/pass/gcloud/hcloud scrub bench/history/board", () => {
    const cases = [
      ["ipmitool user set password 2 G17IPMI1", "G17IPMI1"],
      ["racadm set iDRAC.Users.2.Password G17RACADM2", "G17RACADM2"],
      ["net-snmp-config --create-snmpv3-user -ro -a SHA -A G17SNMP4 bob17", "G17SNMP4"],
      ["ipa user-add bob17 --first Bob --last Seventeen --password <<< G17FREEIPA7", "G17FREEIPA7"],
      ["keepassxc-cli db-create --set-password vault17.kdbx <<< G17KEEPASS19", "G17KEEPASS19"],
      ["pass insert -e team17/bob <<< G17PASS20", "G17PASS20"],
      ["gcloud secrets create app17 --data-file=- <<< G17GCLOUD23", "G17GCLOUD23"],
      ["hcloud context create prod17 <<< G17HCLOUD25", "G17HCLOUD25"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure17-a")) s.history.set("cure17-a", []);
    for (const [sql] of cases) {
      s.history.get("cure17-a").unshift({
        id: "lh17-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main17", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("ipmitool --help"), /ipmitool --help/);
    assert.match(bench("consul acl token list"), /consul acl token list/);
    assert.match(bench("doctl auth init --access-token-file token17.txt"), /token17\.txt/);
    assert.match(bench("net-snmp-config --create-snmpv3-user -ro -a SHA bob17"), /SHA bob17/);
    assert.match(bench("hcloud context list"), /hcloud context list/);
    assert.match(bench("gcloud secrets list"), /gcloud secrets list/);
  });

  it("syntax variants scrub through the shared classifier, benign controls keep", () => {
    const cases = [
      ["prosodyctl register bob17 chat.example SYN17PROSODY3", "SYN17PROSODY3"],
      ["wp user create bob17 bob17@example.example --user_pass=SYN17WORDPRESS5", "SYN17WORDPRESS5"],
      // Account-create email positional is PII in bench/history.
      ["wp user create bob17 bob17SYN17WORDPRESS5example.example --user_pass=@", "SYN17WORDPRESS5"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("mosquitto_passwd --help"), /mosquitto_passwd --help/);
    assert.match(bench("stash --api-key-path key17.txt"), /key17\.txt/);
    assert.match(bench("gitea --password-env GITEA_PASSWORD17"), /GITEA_PASSWORD17/);
    assert.match(bench("mosquitto_passwd -b passwd17 bob17 ''"), /mosquitto_passwd/);
    assert.match(bench("prosodyctl --help"), /prosodyctl --help/);
  });

  it("canonical vendor shapes mask export + bench, short + public shapes keep", () => {
    const vendors = [
      ["T_S_EXAMPLEEXAMPLEEXAMPLE171717", "T_S_EXAMPLEEXAMPLE"],
      ["AQEvEXAMPLEEXAMPLEEXAMPLE1717171717", "AQEvEXAMPLEEXAMPLE"],
      ["access_token$production$EXAMPLEEXAMPLEEXAMPLE1717", "access_token$production$EXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    for (const short of ["T_S_short", "AQEvshort",
      "access_token$production$short"]) {
      assert.match(bench(short), new RegExp(short.replace(/[$]/g, "\\$")), `short ${short} keeps`);
    }
    assert.match(bench("pk_test_EXAMPLEEXAMPLEEXAMPLE1717"), /pk_test_EXAMPLE/);
    assert.match(bench("pk_sbox_EXAMPLEEXAMPLEEXAMPLE1717"), /pk_sbox_EXAMPLE/);
    assert.match(bench("key_publicEXAMPLEEXAMPLE1717"), /key_publicEXAMPLE/);
    assert.match(bench("re_publicEXAMPLEEXAMPLE1717"), /re_publicEXAMPLE/);
  });

  it("signature variants scrub, benign controls keep", () => {
    const cases = [
      ["X-Checkout-Signature: URL17CHECKOUT1", "URL17CHECKOUT1"],
      ["X-TransKey: URL17TRANSKEY15", "URL17TRANSKEY15"],
      ["X-Merchant-Secret: URL17MERCHANT40", "URL17MERCHANT40"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("x-event-id: evt_17example"), /evt_17example/);
    assert.match(bench("X-Delivery-Attempt: 17"), /17/);
    assert.match(bench("signature_algorithm=hmac-sha512-17"), /hmac-sha512-17/);
    assert.match(bench("signature17 on file at office"), /signature17 on file/);
    assert.match(bench("grant_type=client_credentials17"), /client_credentials17/);
    assert.match(bench("session_count=17"), /session_count=17/);
    assert.match(bench("token_type=bearer17"), /bearer17/);
    assert.match(bench("csrf_cookie_name=csrftoken17"), /csrftoken17/);
  });
});
