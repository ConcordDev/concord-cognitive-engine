// Database AUDIT-24 pass-15 cure pins: structural shared scrub /
// classifier — rotunda/cupola/belvedere/dovecote/icehouse/bothy/
// folly/apiary/aviary/menagerie/solarium/winterGarden/glasshouse/
// hothouse/fernery/camelliaHouse/orangeryAnnex/summerKitchen/
// washhouse code + ntp/syslog/tftp/nfs/smb/afp/webdav/caldav/
// carddav/xmpp/sip/stun/turn config contents labels with benign
// metadata carve-outs (prefix/exportable/retention-days keep),
// newusers/dovecot-pw/znc-makepass/quasselcore/thelounge/emqx-
// admins/vernemq/concourse-fly-local-user/jenkins-groovy/nexus-
// admin/microk8s-join/logstash-keystore, syntax variants
// (bbb-conf-setsecret/murmurd-supw/kamctl/opensipsctl/fs_cli-p/
// otbr-pskc/ot-ctl-networkkey/wazuh-authd-P/misp-authkey;
// --token-env name keeps), canonical vendor shapes (Polar
// polar_oat_, Dub dub_, Instagram IGQV; short + polar_org/
// dub_link/pk_test keep). Signature group had zero fails pass 15.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure15-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["rotundaCode", "cupolaCode", "belvedereCode", "dovecoteCode",
  "icehouseCode", "bothyCode", "follyCode", "apiaryCode", "aviaryCode",
  "menagerieCode", "solariumCode", "winterGardenCode", "glasshouseCode",
  "hothouseCode", "ferneryCode", "camelliaHouseCode", "orangeryAnnexCode",
  "summerKitchenCode", "washhouseCode",
  "ntpConfigContents", "syslogConfigContents", "tftpConfigContents",
  "nfsConfigContents", "smbConfigContents", "afpConfigContents",
  "webdavConfigContents", "caldavConfigContents", "carddavConfigContents",
  "xmppConfigContents", "sipConfigContents", "stunConfigContents",
  "turnConfigContents",
  "rotunda_code", "winter_garden_code", "camellia_house_code",
  "ntp_config_contents", "turn_config_content", "rotundacode",
  "wintergardencode", "camelliahousecode", "ntpconfigcontents",
  "turnconfigcontents"];
const BENIGN = ["tokenPrefix", "keyExportable", "secretRetentionDays",
  "token_prefix", "key_exportable", "secret_retention_days",
  "passwordPrefix", "credentialExportable", "tokenRetentionDays"];

describe("AUDIT-24 pass15 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main15", engine: "postgresql", host: "h15.example", username: "u15",
      database: "d15", port: 5445, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault15",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL15-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("place code + config contents mask, benign metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL15-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL15-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN15-${c}`).includes(`ASGN15-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep15-${c}`), new RegExp(`keep15-${c}`), `benign assign ${c}`);
    }
    // Metadata carve-outs do not unmask the credential itself.
    assert.equal(bench("tokenPrefixValue=ASGN15-prefixval").includes("ASGN15-prefixval"), false);
    assert.equal(bench("keyExportableValue=ASGN15-exportval").includes("ASGN15-exportval"), false);
    assert.equal(bench("secretRetentionDaysValue=ASGN15-retval").includes("ASGN15-retval"), false);
  });

  it("newusers/dovecot/znc/quassel/thelounge/emqx/vernemq/fly/jenkins/nexus/microk8s/logstash scrub bench/history/board", () => {
    const cases = [
      ["newusers <<< 'bob15:G15NEWUSERS1:1000:1000::/home/bob15:/bin/bash'", "G15NEWUSERS1"],
      ["dovecot pw -s SHA512-CRYPT -p G15DOVECOT2", "G15DOVECOT2"],
      ["znc --makepass <<< G15ZNC3", "G15ZNC3"],
      ["quasselcore --add-user=bob15 <<< G15QUASSEL4", "G15QUASSEL4"],
      ["thelounge add bob15 <<< G15LOUNGE5", "G15LOUNGE5"],
      ["emqx ctl admins add bob15 G15EMQX6 admin", "G15EMQX6"],
      ["vmq-passwd -c /etc/vernemq/vmq.passwd bob15 <<< G15VERNEMQ7", "G15VERNEMQ7"],
      ["fly -t main set-team -n team15 --local-user bob15:G15CONCOURSE13", "G15CONCOURSE13"],
      ["jenkins-cli -s https://ci.example groovy = <<< \"jenkins.model.Jenkins.instance.securityRealm.createAccount('bob15','G15JENKINS14')\"", "G15JENKINS14"],
      ["nexus-admin change-password bob15 G15NEXUS16", "G15NEXUS16"],
      ["microk8s join 10.0.0.15:25000/G15MICROK8S20", "G15MICROK8S20"],
      ["logstash-keystore add ES_PWD --stdin <<< G15LOGSTASH27", "G15LOGSTASH27"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure15-a")) s.history.set("cure15-a", []);
    for (const [sql] of cases) {
      s.history.get("cure15-a").unshift({
        id: "lh15-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main15", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("znc --help"), /znc --help/);
    assert.match(bench("emqx ctl status"), /emqx ctl status/);
    assert.match(bench("k3s server --token-file token15.txt"), /token15\.txt/);
    assert.match(bench("fly -t main set-team -n team15 --local-user bob15"), /bob15/);
  });

  it("syntax variants scrub through the shared classifier, benign controls keep", () => {
    const cases = [
      ["bbb-conf --setsecret SYN15BBB4", "SYN15BBB4"],
      ["murmurd -supw SYN15MUMBLE5", "SYN15MUMBLE5"],
      ["kamctl add bob15 SYN15KAMAILIO6", "SYN15KAMAILIO6"],
      ["opensipsctl add bob15 SYN15OPENSIPS7", "SYN15OPENSIPS7"],
      ["fs_cli -H fs.example -p SYN15FREESWITCH8 -x status", "SYN15FREESWITCH8"],
      ["otbr-agent --pskc SYN15THREAD21", "SYN15THREAD21"],
      ["ot-ctl dataset networkkey SYN15OPENTHREAD22", "SYN15OPENTHREAD22"],
      ["wazuh-authd -P SYN15WAZUH34", "SYN15WAZUH34"],
      ["misp-console authkey create bob15 SYN15MISP40", "SYN15MISP40"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("telegraf --token-env TELEGRAF_TOKEN15"), /TELEGRAF_TOKEN15/);
    assert.match(bench("telegraf --password-env DB_PASS15"), /DB_PASS15/);
    assert.match(bench("nats-server --help"), /nats-server --help/);
    assert.match(bench("osqueryd --enroll_secret_path enroll15.txt"), /enroll15\.txt/);
    assert.match(bench("chirpstack --api.key-file key15.txt"), /key15\.txt/);
    assert.match(bench("murmurd -supw ''"), /murmurd/);
    assert.match(bench("kamctl show bob15"), /show bob15/);
  });

  it("canonical vendor shapes mask export + bench, short + public shapes keep", () => {
    const vendors = [
      ["polar_oat_EXAMPLEEXAMPLEEXAMPLE1515", "polar_oat_EXAMPLE"],
      ["dub_EXAMPLEEXAMPLEEXAMPLE1515", "dub_EXAMPLEEXAMPLE"],
      ["IGQVEXAMPLEEXAMPLEEXAMPLE1515EXAMPLE", "IGQVEXAMPLEEXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    for (const short of ["polar_oat_short", "dub_short", "IGQVshort"]) {
      assert.match(bench(short), new RegExp(short), `short ${short} keeps`);
    }
    assert.match(bench("polar_org_EXAMPLEEXAMPLE1515"), /polar_org_EXAMPLE/);
    assert.match(bench("dub_link_EXAMPLEEXAMPLE1515"), /dub_link_EXAMPLE/);
    assert.match(bench("AccountName=app15example"), /app15example/);
    assert.match(bench("pk_test_EXAMPLEEXAMPLEEXAMPLE1515"), /pk_test_EXAMPLE/);
  });

  it("signature controls still scrub, benign controls keep (zero-fail group held)", () => {
    const cases = [
      ["x-paystack-signature: URL15PAYSTACK1", "URL15PAYSTACK1"],
      ["svix-signature: v1,URL15SVIX2", "URL15SVIX2"],
      ["verification_token=URL15NOTION30", "URL15NOTION30"],
      ["grant_type=password&username=bob15&password=URL15GRANT40", "URL15GRANT40"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("svix-id: msg_15example"), /msg_15example/);
    assert.match(bench("signature_version=v15"), /v15/);
    assert.match(bench("signature15 on file at office"), /signature15 on file/);
    assert.match(bench("grant_type=client_credentials15"), /client_credentials15/);
    assert.match(bench("session_count=15"), /session_count=15/);
  });
});
