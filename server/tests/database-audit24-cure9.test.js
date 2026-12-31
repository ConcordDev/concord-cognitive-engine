// Database AUDIT-24 pass-9 cure pins: structural shared scrub /
// classifier — disarm/keybox/lockbox/mailbox/parcel/pickup/guest/
// visitor/master/engineer/technician/installer/maintenance/setup
// code + dockerconfig/npmrc/pypirc contents labels with benign
// metadata carve-outs (passwordComplexity/tokenLifetime/
// keyLocation/credentialProvider/credentialRegion/secret+key+
// credential description/passwordRequirement/webhookHost keep),
// ZooKeeper addauth / rabbitmqctl add_user+change_password /
// mosquitto_passwd -b / etcdctl user add / mc admin user add +
// alias set / sentinel set auth-pass, syntax variants
// (mongoexport/nerdctl -p, http/xh -a, smbpasswd/pdbedit stdin,
// net rpc/rpcclient, echo|kinit/saslpasswd2/ipa passwd/op signin/
// secret-tool/keyring/gopass, kadmin -w/-pw, ldappasswd -w/-s,
// ipmipower/putty/mkpasswd/caddy/haproxy/doveadm/wpa_passphrase/
// nmcli/radtest/grafana/elasticsearch-users/evil-winrm/xfreerdp/
// crackmapexec/medusa/ncrack; openvpn --auth-user-pass path
// keeps), canonical vendor shapes (npg_/cfat_/ak-/ser./unleash
// production/A3-/uprv/vprv/WIF 5+K/p2sk/Mtpv/RWS-/ico-/key_/
// luma-; short shapes keep), URL ?code=/?ticket= + Stripe/X-Hub
// signature headers (status-code/host text keeps).
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure9-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["disarmCode", "keyboxCode", "lockboxCode", "mailboxCode",
  "parcelCode", "pickupCode", "guestCode", "visitorCode", "masterCode",
  "engineerCode", "technicianCode", "installerCode", "maintenanceCode",
  "matterSetupCode", "homekitSetupCode", "dockerConfigContents",
  "npmrcContents", "pypircContents", "disarm_code", "guestCodes",
  "setupCode", "dockerconfig_contents", "npmrc_content"];
const BENIGN = ["passwordComplexity", "tokenLifetime", "keyLocation",
  "credentialProvider", "credentialRegion", "secretDescription",
  "keyDescription", "credentialDescription", "passwordRequirement",
  "webhookHost", "tokenProvider", "secretRegion", "passwordDescription",
  "keyHost", "credentialLifetime"];

describe("AUDIT-24 pass9 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main9", engine: "postgresql", host: "h9.example", username: "u9",
      database: "d9", port: 5439, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault9",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL9-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("entry/setup code + credential-file contents mask, metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL9-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL9-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN9-${c}`).includes(`ASGN9-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep9-${c}`), new RegExp(`keep9-${c}`), `benign assign ${c}`);
    }
  });

  it("zookeeper/rabbitmq/mosquitto/etcd/mc/sentinel-set scrub bench/history/board, benign keep", () => {
    const cases = [
      ["addauth digest bob:W9ZOOKEEP1", "W9ZOOKEEP1"],
      ["rabbitmqctl add_user bob W9RABBIT2", "W9RABBIT2"],
      ["rabbitmqctl change_password bob W9RABBIT3", "W9RABBIT3"],
      ["mosquitto_passwd -b /etc/mosquitto/passwd bob W9MOSQUITTO4", "W9MOSQUITTO4"],
      ["etcdctl user add bob:W9ETCD5", "W9ETCD5"],
      ["mc admin user add myminio bob W9MINIO6", "W9MINIO6"],
      ["mc alias set myminio https://minio.example bob W9MINIO7", "W9MINIO7"],
      ["sentinel set mymaster auth-pass W9SENTINEL8", "W9SENTINEL8"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure9-a")) s.history.set("cure9-a", []);
    for (const [sql] of cases) {
      s.history.get("cure9-a").unshift({
        id: "lh9-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main9", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("rabbitmqctl list_users"), /list_users/);
    assert.match(bench("mosquitto_passwd /etc/mosquitto/passwd bob"), /mosquitto\/passwd bob/);
    assert.match(bench("etcdctl user list"), /user list/);
    assert.match(bench("mc alias list myminio"), /alias list myminio/);
    assert.match(bench("sentinel set mymaster down-after-milliseconds 5000"), /5000/);
  });

  it("syntax variants scrub through the shared classifier, openvpn auth path keeps", () => {
    const cases = [
      ["mongoexport --host db.example -u bob -p SYN9MONGOEXP1 --db app", "SYN9MONGOEXP1"],
      ["nerdctl login registry.example -u bob -p SYN9NERDCTL2", "SYN9NERDCTL2"],
      ["http -a bob:SYN9HTTPIE3 https://api.example/data", "SYN9HTTPIE3"],
      ["xh -a bob:SYN9XH4 https://api.example/data", "SYN9XH4"],
      ["printf 'SYN9SMBPASS5\\nSYN9SMBPASS5\\n' | smbpasswd -s -a bob", "SYN9SMBPASS5"],
      ["pdbedit -a -u bob -t <<< 'SYN9PDBEDIT6'", "SYN9PDBEDIT6"],
      ["net rpc password bob SYN9NETRPC7 -U admin%SYN9NETRPC7B -S dc.example", "SYN9NETRPC7"],
      ["rpcclient -U bob%SYN9RPCCLIENT8 dc.example -c enumdomusers", "SYN9RPCCLIENT8"],
      ["echo SYN9KINIT9 | kinit bob@EXAMPLE.COM", "SYN9KINIT9"],
      ["kadmin -p admin -w SYN9KADMIN10 -q 'listprincs'", "SYN9KADMIN10"],
      ["kadmin.local -q \"addprinc -pw SYN9ADDPRINC11 bob\"", "SYN9ADDPRINC11"],
      ["ldappasswd -x -D cn=admin -w SYN9LDAPPW12 -s SYN9LDAPPW12B uid=bob,dc=example", "SYN9LDAPPW12"],
      ["ipmipower -h bmc.example -u bob -p SYN9FREEIPMI13 --stat", "SYN9FREEIPMI13"],
      ["putty -ssh bob@host.example -pw SYN9PUTTY14", "SYN9PUTTY14"],
      ["mkpasswd -m sha-512 SYN9MKPASSWD15", "SYN9MKPASSWD15"],
      ["caddy hash-password --plaintext SYN9CADDY16", "SYN9CADDY16"],
      ["user bob insecure-password SYN9HAPROXY17", "SYN9HAPROXY17"],
      ["echo SYN9SASL18 | saslpasswd2 -p -c bob", "SYN9SASL18"],
      ["doveadm pw -s SHA512-CRYPT -p SYN9DOVEADM19", "SYN9DOVEADM19"],
      ["wpa_passphrase HomeNet SYN9WPAPASS20", "SYN9WPAPASS20"],
      ["nmcli device wifi connect HomeNet password SYN9NMCLI21", "SYN9NMCLI21"],
      ["nmcli connection modify HomeNet wifi-sec.psk SYN9NMCLIPSK22", "SYN9NMCLIPSK22"],
      ["radtest bob SYN9RADTEST23 radius.example 0 SYN9RADTEST23B", "SYN9RADTEST23"],
      ["grafana-cli admin reset-admin-password SYN9GRAFANA24", "SYN9GRAFANA24"],
      ["elasticsearch-users passwd bob -p SYN9ELASTIC25", "SYN9ELASTIC25"],
      ["echo SYN9IPAPASSWD26 | ipa passwd bob", "SYN9IPAPASSWD26"],
      ["evil-winrm -i host.example -u bob -p SYN9WINRM27", "SYN9WINRM27"],
      ["xfreerdp /v:host.example /u:bob /p:SYN9RDP28", "SYN9RDP28"],
      ["crackmapexec smb host.example -u bob -p SYN9CME29", "SYN9CME29"],
      ["medusa -h host.example -u bob -P SYN9MEDUSA30 -M ssh", "SYN9MEDUSA30"],
      ["ncrack -U bob -P SYN9NCRACK31 ssh://host.example", "SYN9NCRACK31"],
      ["echo SYN9ONEPASS32 | op signin --account my", "SYN9ONEPASS32"],
      ["printf SYN9SECRETTOOL33 | secret-tool store --label=app service app username bob", "SYN9SECRETTOOL33"],
      ["echo SYN9KEYRING34 | keyring set app bob", "SYN9KEYRING34"],
      ["echo SYN9GOPASS35 | gopass insert app/bob", "SYN9GOPASS35"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("openvpn --config client9.ovpn --auth-user-pass /home/bob/auth9.txt"),
      /auth9\.txt/);
    assert.match(bench("echo hello9 | grep hello"), /hello9/);
    assert.match(bench("wpa_passphrase HomeNet"), /wpa_passphrase HomeNet/);
    assert.match(bench("grafana-cli admin reset-admin-password --password-from-stdin"),
      /--password-from-stdin/);
    assert.match(bench("hydra -l bob -P wordlist9.txt host.example ssh"), /wordlist9\.txt/);
  });

  it("canonical vendor shapes mask export + bench, short shapes keep", () => {
    const vendors = [
      ["npg_EXAMPLEEXAMPLEEXAMPLE9999", "npg_EXAMPLE"],
      ["cfat_EXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "cfat_EXAMPLE"],
      ["ak-EXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "ak-EXAMPLE"],
      ["ser.EXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "ser.EXAMPLE"],
      ["default:production.EXAMPLEEXAMPLEEXAMPLE9999", "default:production.EXAMPLE"],
      ["A3-EXAMPLE-EXAMPLEEXAMPLE-EXAMPLE-99999", "A3-EXAMPLE-EXAMPLE"],
      ["uprvEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "uprvEXAMPLE"],
      ["vprvEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "vprvEXAMPLE"],
      ["p2skEXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "p2skEXAMPLE"],
      ["MtpvEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "MtpvEXAMPLE"],
      ["5EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE99999", "5EXAMPLEEXAMPLE"],
      ["KEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE99999", "KEXAMPLEEXAMPLE"],
      ["RWS-EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "RWS-EXAMPLE"],
      ["ico-EXAMPLEEXAMPLEEXAMPLE9999", "ico-EXAMPLE"],
      ["key_EXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "key_EXAMPLE"],
      ["luma-EXAMPLEEXAMPLEEXAMPLEEXAMPLE9999", "luma-EXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    assert.match(bench("npg_short"), /npg_short/, "short npg_ keeps");
    assert.match(bench("ak-short"), /ak-short/, "short ak- keeps");
    assert.match(bench("key_notes"), /key_notes/, "short key_ keeps");
    assert.match(bench("luma-notes"), /luma-notes/, "short luma- keeps");
    assert.match(bench("bc1qexampleexampleexampleexample9999"), /bc1qexampleexample/);
  });

  it("URL code/ticket params + signature headers scrub, plain text keeps", () => {
    const cases = [
      ["https://api.example/cb?code=URL9AUTHCODE1&state=xyz", "URL9AUTHCODE1"],
      ["https://api.example/data?ticket=URL9TICKET2", "URL9TICKET2"],
      ["Stripe-Signature: t=123,v1=URL9STRIPESIG3", "URL9STRIPESIG3"],
      ["X-Hub-Signature-256: sha256=URL9HUBSIG4", "URL9HUBSIG4"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault9 WHERE tokenLifetime = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases) assert.equal(hist.includes(secret), false, `history ${secret}`);
    assert.match(bench("https://api.example/data?statusCode=200"), /statusCode=200/);
    assert.match(bench("https://host9.example/status"), /host9\.example\/status/);
    assert.match(bench("ticket status open9"), /open9/);
    assert.match(bench("https://bob9@db.example/app9"), /bob9@db\.example/);
  });
});
