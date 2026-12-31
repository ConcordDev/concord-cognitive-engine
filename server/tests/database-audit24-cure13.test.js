// Database AUDIT-24 pass-13 cure pins: structural shared scrub /
// classifier — concourse/courtyard/driveway/carport/attic/porch/
// pantry/laundry/workshop/greenhouse/cabana/gazebo/pavilion/marina/
// hangar/stable/barn/shed/cottage/loft code + openrc/saslConfig/
// ldapConfig/radiusConfig/tacacsConfig/wifiConfig/vpnProfile/
// proxyConfig/bluetoothConfig contents labels with benign metadata
// carve-outs (reuse-limit/namespace/encoding/charset/last-changed/
// label/history-limit keep), wrangler secret heredoc / pocketbase
// admin / mediawiki createAndPromote / hdbsql -p / dbmcli comma /
// exaplus slash / nextcloud reset heredoc / memsql -p, syntax
// variants (ngrok authtoken, frpc -t, iodine -P, ss-local -k,
// conan -p, rabbitmqadmin -p, wildfly add-user -p, wsadmin
// -password, notary heredoc, zerotier -T, rclone obscure, bw
// unlock; kubectl --from-file=password=<path> keeps), canonical
// vendor shapes (PubNub pub-c-, Ably keyName:keySecret, Infura/
// QuickNode/Ankr URL-path keys, WhatsApp EAA; short shapes + AWS
// AIPA/ANPA/AROA principal ids + PubNub sub-c- keep), signature
// params (Paytm CHECKSUMHASH, user_code, code_verifier,
// oauth_verifier; promo/coupon/referral codes + plain signature
// text keep).
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure13-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["concourseCode", "courtyardCode", "drivewayCode", "carportCode",
  "atticCode", "porchCode", "pantryCode", "laundryCode", "workshopCode",
  "greenhouseCode", "cabanaCode", "gazeboCode", "pavilionCode", "marinaCode",
  "hangarCode", "stableCode", "barnCode", "shedCode", "cottageCode", "loftCode",
  "openrcContents", "saslConfigContents", "ldapConfigContents",
  "radiusConfigContents", "tacacsConfigContents", "wifiConfigContents",
  "vpnProfileContents", "proxyConfigContents", "bluetoothConfigContents",
  "concourse_code", "vpn_profile_contents", "sasl_config_content",
  "bluetooth_config_content", "concoursecode", "openrccontents",
  "saslconfigcontents", "vpnprofilecontents"];
const BENIGN = ["passwordReuseLimit", "secretNamespace", "tokenEncoding",
  "passwordCharset", "passwordLastChangedDays", "secretLabel",
  "passwordHistoryLimit", "password_reuse_limit", "secret_namespace",
  "token_encoding", "password_charset", "password_last_changed_days",
  "secret_label", "password_history_limit", "credentialNamespace",
  "webhookLabel"];

describe("AUDIT-24 pass13 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main13", engine: "postgresql", host: "h13.example", username: "u13",
      database: "d13", port: 5443, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault13",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL13-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("place code + config contents mask, benign metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL13-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL13-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN13-${c}`).includes(`ASGN13-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep13-${c}`), new RegExp(`keep13-${c}`), `benign assign ${c}`);
    }
    // Metadata carve-outs do not unmask the credential itself.
    assert.equal(bench("passwordReuseValue=ASGN13-reuseval").includes("ASGN13-reuseval"), false);
    assert.equal(bench("secretNamespaceToken=ASGN13-nstok").includes("ASGN13-nstok"), false);
    assert.equal(bench("tokenEncodingValue=ASGN13-encval").includes("ASGN13-encval"), false);
    assert.equal(bench("passwordHistoryValue=ASGN13-histval").includes("ASGN13-histval"), false);
    assert.equal(bench("secretLabelValue=ASGN13-labelval").includes("ASGN13-labelval"), false);
  });

  it("wrangler/pocketbase/mediawiki/hdbsql/dbmcli/exaplus/nextcloud/memsql scrub bench/history/board", () => {
    const cases = [
      ["wrangler secret put DB_PASSWORD <<< G13WRANGLER2", "G13WRANGLER2"],
      ["./pocketbase admin create bob13@host.example G13POCKET4", "G13POCKET4"],
      ["php createAndPromote.php bob13 G13MEDIAWIKI5", "G13MEDIAWIKI5"],
      ["hdbsql -n db.example:30015 -u bob13 -p G13HDBSQL21 'SELECT 1 FROM DUMMY'", "G13HDBSQL21"],
      ["dbmcli -d app13 -u bob13,G13MAXDB23 db_state", "G13MAXDB23"],
      ["exaplus -c bob13/G13EXAPLUS24@db.example/app13", "G13EXAPLUS24"],
      ["occ user:resetpassword bob13 <<< G13NEXTCLOUD27", "G13NEXTCLOUD27"],
      ["memsql -h db.example -u bob13 -pG13MEMSQL29 -e 'SELECT 1'", "G13MEMSQL29"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure13-a")) s.history.set("cure13-a", []);
    for (const [sql] of cases) {
      s.history.get("cure13-a").unshift({
        id: "lh13-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main13", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("wrangler secret list"), /secret list/);
    assert.match(bench("pocketbase admin delete bob13@host.example"), /admin delete/);
    assert.match(bench("occ user:resetpassword --help"), /resetpassword --help/);
    assert.match(bench("CREATE USER bob13 CONNECTION LIMIT 5"), /CONNECTION LIMIT 5/);
  });

  it("syntax variants scrub through the shared classifier, kubectl from-file path keeps", () => {
    const cases = [
      ["ngrok config add-authtoken SYN13NGROK1", "SYN13NGROK1"],
      ["frpc -c frpc13.toml -t SYN13FRPC3", "SYN13FRPC3"],
      ["iodine -P SYN13IODINE5 tunnel.example", "SYN13IODINE5"],
      ["ss-local -s host.example -p 8388 -l 1080 -k SYN13SSLOCAL6 -m aes-256-gcm", "SYN13SSLOCAL6"],
      ["conan user bob13 -p SYN13CONAN9 -r app13", "SYN13CONAN9"],
      ["rabbitmqadmin -H mq.example -u bob13 -p SYN13RABBITADMIN11 list queues", "SYN13RABBITADMIN11"],
      ["add-user.sh -u bob13 -p SYN13WILDFLY13 -g admin", "SYN13WILDFLY13"],
      ["wsadmin.sh -user bob13 -password SYN13WSADMIN14 -c 'print(1)'", "SYN13WSADMIN14"],
      ["notary -s https://notary.example publish app13 <<< SYN13NOTARY24", "SYN13NOTARY24"],
      ["zerotier-cli -j info -T SYN13ZEROTIER27", "SYN13ZEROTIER27"],
      ["rclone obscure SYN13RCLONEOBSCURE31", "SYN13RCLONEOBSCURE31"],
      ["bw unlock --raw SYN13BITWARDEN32", "SYN13BITWARDEN32"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("kubectl create secret generic app13 --from-file=password=/home/bob/pw13.txt"), /pw13\.txt/);
    assert.match(bench("kubectl create secret generic app13 --from-file=/home/bob/app13.txt"), /app13\.txt/);
    assert.equal(bench("kubectl create secret generic app13 --from-literal=password=SYN13LITERAL").includes("SYN13LITERAL"), false);
    assert.match(bench("ngrok config check"), /ngrok config check/);
    assert.match(bench("sshpass -e ssh bob13@host.example"), /sshpass -e/);
    assert.match(bench("helm upgrade app13 chart13 --set db.passwordSecretName=app13-secret"), /app13-secret/);
    assert.match(bench("terraform apply -var-file=prod13.tfvars"), /prod13\.tfvars/);
    assert.match(bench("rclone obscure --help"), /obscure --help/);
    assert.match(bench("bw unlock --check"), /unlock --check/);
  });

  it("canonical vendor shapes mask export + bench, short + AWS principal ids keep", () => {
    const vendors = [
      ["pub-c-EXAMPLEEXAMPLEEXAMPLE1313", "pub-c-EXAMPLE"],
      ["EXAMPLE13.example13:EXAMPLEEXAMPLEEXAMPLE1313", "EXAMPLE13.example13:EXAMPLE"],
      ["https://mainnet.infura.io/v3/EXAMPLEEXAMPLEEXAMPLE1313", "infura.io/v3/EXAMPLE"],
      ["https://app13.quiknode.pro/EXAMPLEEXAMPLEEXAMPLE1313/", "quiknode.pro/EXAMPLE"],
      ["https://rpc.ankr.com/eth/EXAMPLEEXAMPLEEXAMPLE1313", "ankr.com/eth/EXAMPLE"],
      ["EAAEXAMPLEEXAMPLEEXAMPLE1313EXAMPLEEXAMPLEEXAMPLE1313", "EAAEXAMPLEEXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    for (const short of ["pub-c-short", "EXAMPLE13.example13:short",
      "https://mainnet.infura.io/v3/short", "https://app13.quiknode.pro/short/",
      "https://rpc.ankr.com/eth/short", "EAAshort"]) {
      assert.match(bench(short), new RegExp(short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        `short ${short} keeps`);
    }
    assert.match(bench("sub-c-EXAMPLEEXAMPLEEXAMPLE1313"), /sub-c-EXAMPLE/);
    assert.match(bench("AIPAEXAMPLEEXAMPLE1313"), /AIPAEXAMPLE/);
    assert.match(bench("ANPAEXAMPLEEXAMPLE1313"), /ANPAEXAMPLE/);
    assert.match(bench("AROAEXAMPLEEXAMPLE1313"), /AROAEXAMPLE/);
    assert.equal(bench("AKIAEXAMPLEEXAMPLE1313").includes("AKIAEXAMPLE"), false);
    assert.match(bench("APIEXAMPLEEXAMPLE1313"), /APIEXAMPLE/);
    assert.match(bench("G-EXAMPLE1313"), /G-EXAMPLE1313/);
    assert.match(bench("GTM-EXAMPLE13"), /GTM-EXAMPLE13/);
  });

  it("checksum/verifier params scrub, benign codes + plain signature text keep", () => {
    const cases = [
      ["CHECKSUMHASH: URL13PAYTM4", "URL13PAYTM4"],
      ["https://api.example/device?user_code=URL13USERCODE23", "URL13USERCODE23"],
      ["https://api.example/token?code_verifier=URL13VERIFIER24", "URL13VERIFIER24"],
      ["https://api.example/callback?oauth_verifier=URL13OAUTHVER25", "URL13OAUTHVER25"],
      ["CHECKSUMHASH=URL13PAYTM4B", "URL13PAYTM4B"],
      ["codeVerifier=URL13VERIFIER24B", "URL13VERIFIER24B"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases.slice(0, 3)) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault13 WHERE secretNamespace = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases.slice(0, 3)) assert.equal(hist.includes(secret), false, `history ${secret}`);
    assert.match(bench("https://api.example/cart?promo_code=SAVE13"), /SAVE13/);
    assert.match(bench("https://api.example/cart?coupon_code=SAVE13"), /SAVE13/);
    assert.match(bench("https://api.example/signup?referral_code=FRIEND13"), /FRIEND13/);
    assert.match(bench("https://api.example/order?tracking_id=TRACK13"), /TRACK13/);
    assert.match(bench("X-Request-Id: req13-example"), /req13-example/);
    assert.match(bench("signature required13 for host13"), /signature required13/);
    assert.match(bench("Signature: verified by bob13"), /verified by bob13/);
  });
});
