// Database AUDIT-24 pass-14 cure pins: structural shared scrub /
// classifier — conservatory/sunroom/mudroom/vestibule/alcove/cellar/
// boathouse/lighthouse/treehouse/guesthouse/poolhouse/carriageHouse/
// summerhouse/orangery/loggia/portico/pergola/patio/veranda/breezeway
// code + kerberos/dhcp/dns/smtp/imap/pop3/ftp/ipsec/l2tp/pptp/sstp/
// openconnect/ikev2 config contents labels with benign metadata
// carve-outs (change-required/rotation-enabled/created-by/last-used-at/
// last-delivery-at keep), ejabberdctl register / prosodyctl heredoc /
// synapse register -p / neo4j set-initial-password / ftpasswd stdin /
// pure-pw heredoc / ocpasswd heredoc / microsocks -P / influx user
// create -p / gsec -pw / vsql -w / ghost config password positional /
// discourse admin:create heredoc, syntax variants (b2 authorize-account
// positional, xl2tpd -s, gost empty-host URL auth, v2ray -password,
// pinggy token-as-username, zrok enable positional, duplicacy heredoc,
// signify heredoc, transcrypt -p; file-path/recipient/empty-passphrase
// controls keep), canonical vendor shapes (Flutterwave FLWSECK, Figma
// figu_, Plane plane_api_, YouTrack perm:, Mintlify mint_, FCM
// AAAA...:APA91b, ConfigCat configcat-sdk, OpenWeather appid query;
// short shapes + FLWPUBK/phc_/app_id/AC-sid keep), signature edges
// (PhonePe X-VERIFY, Braintree bt_signature, Adyen hmacSignature,
// CCAvenue encResp, Doku Signature HMACSHA256=; plain signature/host
// text + challenge/redirect/scope/device controls keep).
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure14-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["conservatoryCode", "sunroomCode", "mudroomCode", "vestibuleCode",
  "alcoveCode", "cellarCode", "boathouseCode", "lighthouseCode", "treehouseCode",
  "guesthouseCode", "poolhouseCode", "carriageHouseCode", "summerhouseCode",
  "orangeryCode", "loggiaCode", "porticoCode", "pergolaCode", "patioCode",
  "verandaCode", "breezewayCode",
  "kerberosConfigContents", "dhcpConfigContents", "dnsConfigContents",
  "smtpConfigContents", "imapConfigContents", "pop3ConfigContents",
  "ftpConfigContents", "ipsecConfigContents", "l2tpConfigContents",
  "pptpConfigContents", "sstpConfigContents", "openconnectConfigContents",
  "ikev2ConfigContents",
  "conservatory_code", "carriage_house_code", "kerberos_config_contents",
  "ikev2_config_content", "conservatorycode", "carriagehousecode",
  "kerberosconfigcontents", "ikev2configcontents"];
const BENIGN = ["passwordChangeRequired", "secretRotationEnabled", "keyCreatedBy",
  "credentialLastUsedAt", "webhookLastDeliveryAt",
  "password_change_required", "secret_rotation_enabled", "key_created_by",
  "credential_last_used_at", "webhook_last_delivery_at",
  "tokenChangeRequired", "passwordRotationEnabled", "secretCreatedBy"];

describe("AUDIT-24 pass14 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main14", engine: "postgresql", host: "h14.example", username: "u14",
      database: "d14", port: 5444, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault14",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL14-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("place code + config contents mask, benign metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL14-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL14-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN14-${c}`).includes(`ASGN14-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep14-${c}`), new RegExp(`keep14-${c}`), `benign assign ${c}`);
    }
    // Metadata carve-outs do not unmask the credential itself.
    assert.equal(bench("passwordChangeRequiredValue=ASGN14-chgval").includes("ASGN14-chgval"), false);
    assert.equal(bench("secretRotationEnabledValue=ASGN14-rotenval").includes("ASGN14-rotenval"), false);
    assert.equal(bench("keyCreatedByValue=ASGN14-cbyval").includes("ASGN14-cbyval"), false);
    assert.equal(bench("credentialLastUsedAtValue=ASGN14-luaval").includes("ASGN14-luaval"), false);
    assert.equal(bench("webhookLastDeliveryAtToken=ASGN14-ldatok").includes("ASGN14-ldatok"), false);
  });

  it("ejabberd/prosody/synapse/neo4j/ftpasswd/pure-pw/ocpasswd/microsocks/influx/gsec/vsql/ghost/discourse scrub bench/history/board", () => {
    const cases = [
      ["ejabberdctl register bob14 chat.example G14EJABBERD5", "G14EJABBERD5"],
      ["prosodyctl adduser bob14@chat.example <<< G14PROSODY6", "G14PROSODY6"],
      ["register_new_matrix_user -u bob14 -p G14SYNAPSE7 -a -c homeserver14.yaml http://localhost:8008", "G14SYNAPSE7"],
      ["neo4j-admin dbms set-initial-password G14NEO4J8", "G14NEO4J8"],
      ["ftpasswd --passwd --name=bob14 --stdin <<< G14FTPASSWD9", "G14FTPASSWD9"],
      ["pure-pw useradd bob14 -u ftp14 -d /home/bob14 -m <<< G14PUREFTP10", "G14PUREFTP10"],
      ["ocpasswd -c ocpasswd14 bob14 <<< G14OCPASSWD11", "G14OCPASSWD11"],
      ["microsocks -i 0.0.0.0 -p 1080 -u bob14 -P G14MICROSOCKS12", "G14MICROSOCKS12"],
      ["influx user create -n bob14 -p G14INFLUX16", "G14INFLUX16"],
      ["gsec -user sysdba -add bob14 -pw G14FIREBIRD17", "G14FIREBIRD17"],
      ["vsql -h db.example -U bob14 -w G14VERTICA18 -c 'SELECT 1'", "G14VERTICA18"],
      ["ghost config database.connection.password G14GHOST22", "G14GHOST22"],
      ["bundle exec rake admin:create <<< $'bob14@host.example\\nG14DISCOURSE24\\nG14DISCOURSE24'", "G14DISCOURSE24"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure14-a")) s.history.set("cure14-a", []);
    for (const [sql] of cases) {
      s.history.get("cure14-a").unshift({
        id: "lh14-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main14", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("ejabberdctl registered_users chat.example"), /registered_users/);
    assert.match(bench("prosodyctl adduser --help"), /adduser --help/);
    assert.match(bench("ghost config database.connection.host db.example"), /db\.example/);
    assert.match(bench("influx user list"), /user list/);
  });

  it("syntax variants scrub through the shared classifier, benign controls keep", () => {
    const cases = [
      ["b2 authorize-account EXAMPLE14 SYN14B2AUTH41", "SYN14B2AUTH41"],
      ["xl2tpd -c xl2tpd14.conf -s SYN14XL2TPD13", "SYN14XL2TPD13"],
      ["gost -L socks5://bob14:SYN14GOST14@:1080", "SYN14GOST14"],
      ["v2ray run -config v2ray14.json -password SYN14V2RAY19", "SYN14V2RAY19"],
      ["ssh -p 443 -R0:localhost:8080 SYN14PINGGY24@a.pinggy.io", "SYN14PINGGY24"],
      ["zrok enable SYN14ZROK25", "SYN14ZROK25"],
      ["duplicacy init -e app14 s3://bucket14 <<< SYN14DUPLICACY42", "SYN14DUPLICACY42"],
      ["signify -S -s key14.sec -m file14.txt -x file14.sig <<< SYN14SIGNIFY34", "SYN14SIGNIFY34"],
      ["transcrypt -p SYN14TRANSCRYPT37 -c aes-256-cbc", "SYN14TRANSCRYPT37"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("b2 authorize-account EXAMPLE14"), /EXAMPLE14/);
    assert.match(bench("zrok enable --help"), /enable --help/);
    assert.match(bench("ssh-keygen -t ed25519 -f id14 -N ''"), /ssh-keygen/);
    assert.match(bench("age -r age1exampleexampleexample14 -o file14.age file14.txt"), /age1example/);
    assert.match(bench("kubectl create secret generic app14 --from-file=token=token14.txt"), /token14\.txt/);
    assert.match(bench("tailscale up --authkey-file=authkey14.txt"), /authkey14\.txt/);
    assert.match(bench("netbird up --setup-key-file setup14.txt"), /setup14\.txt/);
    assert.match(bench("ssh bob14@host.example"), /bob14@host\.example/);
  });

  it("canonical vendor shapes mask export + bench, short + public shapes keep", () => {
    const vendors = [
      ["FLWSECK_TEST-EXAMPLEEXAMPLEEXAMPLE1414-X", "FLWSECK_TEST-EXAMPLE"],
      ["figu_EXAMPLEEXAMPLEEXAMPLE1414EXAMPLE", "figu_EXAMPLEEXAMPLE"],
      ["plane_api_EXAMPLEEXAMPLEEXAMPLE1414", "plane_api_EXAMPLE"],
      ["perm:EXAMPLEEXAMPLEEXAMPLE1414.EXAMPLEEXAMPLE", "perm:EXAMPLEEXAMPLE"],
      ["mint_EXAMPLEEXAMPLEEXAMPLE1414", "mint_EXAMPLEEXAMPLE"],
      ["AAAAEXAMPLE14:APA91bEXAMPLEEXAMPLEEXAMPLE1414EXAMPLEEXAMPLE", "APA91bEXAMPLEEXAMPLE"],
      ["configcat-sdk-1/EXAMPLEEXAMPLEEXAMPLE1414/EXAMPLEEXAMPLE14", "configcat-sdk-1/EXAMPLE"],
      ["https://api.openweathermap.example/data/2.5/weather?q=London&appid=EXAMPLEEXAMPLEEXAMPLE1414", "appid=EXAMPLEEXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    for (const short of ["FLWSECK_TEST-short", "figu_short", "plane_api_short",
      "perm:short", "mint_short", "AAAAshort:APA91bshort",
      "configcat-sdk-1/short/short"]) {
      assert.match(bench(short), new RegExp(short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        `short ${short} keeps`);
    }
    assert.match(bench("FLWPUBK_TEST-EXAMPLEEXAMPLEEXAMPLE1414-X"), /FLWPUBK_TEST-EXAMPLE/);
    assert.match(bench("phc_EXAMPLEEXAMPLEEXAMPLE1414"), /phc_EXAMPLE/);
    assert.match(bench("app_id=EXAMPLEEXAMPLE-1414-EXAMPLE-EXAMPLEEXAMPLE14"), /app_id=EXAMPLE/);
    assert.match(bench("ACEXAMPLEEXAMPLEEXAMPLE1414EXAMPLE"), /ACEXAMPLEEXAMPLE/);
  });

  it("signature edges scrub, benign controls + plain signature text keep", () => {
    const cases = [
      ["X-VERIFY: URL14PHONEPE11###1", "URL14PHONEPE11"],
      ["bt_signature=URL14BRAINTREE12", "URL14BRAINTREE12"],
      ["hmacSignature=URL14ADYEN16", "URL14ADYEN16"],
      ["encResp=URL14CCAVENUE31", "URL14CCAVENUE31"],
      ["Signature: HMACSHA256=URL14DOKU33", "URL14DOKU33"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases.slice(0, 3)) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault14 WHERE passwordChangeRequired = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases.slice(0, 3)) assert.equal(hist.includes(secret), false, `history ${secret}`);
    assert.match(bench("https://api.example/authorize?code_challenge=CHALLENGE14&code_challenge_method=S256"), /CHALLENGE14/);
    assert.match(bench("https://api.example/authorize?redirect_uri=https://app.example/callback14"), /callback14/);
    assert.match(bench("https://api.example/authorize?scope=openid%20profile14"), /profile14/);
    assert.match(bench("https://api.example/order?device_id=DEVICE14"), /DEVICE14/);
    assert.match(bench("X-Order-Id: order14-example"), /order14-example/);
    assert.match(bench("signature_method=HMAC-SHA256-14"), /HMAC-SHA256-14/);
    assert.match(bench("checksum_algorithm=SHA256-14"), /SHA256-14/);
    assert.match(bench("host14 signature on file"), /host14 signature/);
    assert.match(bench("Signature: verified by bob14"), /verified by bob14/);
  });
});
