// Database AUDIT-24 pass-16 cure pins: structural shared scrub /
// classifier — bandstand/cloister/arcade/colonnade/playhouse/
// dollhouse/windmill/watermill/henhouse/duckhouse/bathhouse/
// lodge/cabin/chalet/villa/manor/castle/tower/turret/crypt code
// + bgp/ospf/mpls/vrf/qos/acl/nat/cache/queue/broker/registry/
// search/metrics config contents labels with benign metadata
// carve-outs (suffix/last-error/id/environment/notes keep),
// htdigest/samba-tool/realm-join/adcli/slapadd/groupadd-p/
// weblogic/glassfish/etcdctl/terraform-login/seaweedfs/gluster/
// filebrowser/seafile, syntax variants (domoticz-wwwpasswd/
// fhem-telnet/occ-secret/squeezelite-W/PLEX_CLAIM), canonical
// vendor shapes (xnd_production_/SB-Mid-server-/APP_USR-/TEST-;
// short + xnd_public/SB-Mid-client/rzp_test key-id keep),
// signature variants (verif-hash/X-Paytm-Checksum).
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure16-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["bandstandCode", "cloisterCode", "arcadeCode", "colonnadeCode",
  "playhouseCode", "dollhouseCode", "windmillCode", "watermillCode",
  "henhouseCode", "duckhouseCode", "bathhouseCode", "lodgeCode",
  "cabinCode", "chaletCode", "villaCode", "manorCode", "castleCode",
  "towerCode", "turretCode", "cryptCode",
  "bgpConfigContents", "ospfConfigContents", "mplsConfigContents",
  "vrfConfigContents", "qosConfigContents", "aclConfigContents",
  "natConfigContents", "cacheConfigContents", "queueConfigContents",
  "brokerConfigContents", "registryConfigContents", "searchConfigContents",
  "metricsConfigContents",
  "bandstand_code", "crypt_code", "bgp_config_contents",
  "metrics_config_content", "bandstandcode", "cryptcode",
  "bgpconfigcontents", "metricsconfigcontents"];
const BENIGN = ["tokenSuffix", "webhookLastError", "credentialId",
  "credentialEnvironment", "tokenNotes", "secretNotes", "keyNotes",
  "token_suffix", "webhook_last_error", "credential_id",
  "credential_environment", "token_notes", "passwordSuffix",
  "tokenLastError", "tokenEnvironment"];

describe("AUDIT-24 pass16 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main16", engine: "postgresql", host: "h16.example", username: "u16",
      database: "d16", port: 5446, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault16",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL16-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("place code + config contents mask, benign metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL16-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL16-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN16-${c}`).includes(`ASGN16-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep16-${c}`), new RegExp(`keep16-${c}`), `benign assign ${c}`);
    }
    // Metadata carve-outs do not unmask the credential itself.
    assert.equal(bench("tokenSuffixValue=ASGN16-suffixval").includes("ASGN16-suffixval"), false);
    assert.equal(bench("webhookLastErrorValue=ASGN16-errorval").includes("ASGN16-errorval"), false);
    assert.equal(bench("credentialIdValue=ASGN16-idval").includes("ASGN16-idval"), false);
    assert.equal(bench("credentialEnvironmentValue=ASGN16-envval").includes("ASGN16-envval"), false);
    assert.equal(bench("tokenNotesValue=ASGN16-notesval").includes("ASGN16-notesval"), false);
    assert.equal(bench("sessionId=ASGN16-sessionid").includes("ASGN16-sessionid"), false);
    assert.equal(bench("secret_id=ASGN16-secretid").includes("ASGN16-secretid"), false);
  });

  it("htdigest/samba/realm/adcli/slapadd/groupadd/weblogic/glassfish/etcd/terraform/seaweed/gluster/filebrowser/seafile scrub bench/history/board", () => {
    const cases = [
      ["htdigest -b /etc/apache2/.htdigest realm16 bob16 G16HTDIGEST1", "G16HTDIGEST1"],
      ["samba-tool user create bob16 G16SAMBA2", "G16SAMBA2"],
      ["realm join --user=admin16 example16.internal <<< G16REALM4", "G16REALM4"],
      ["adcli join --stdin-password example16.internal <<< G16ADCLI5", "G16ADCLI5"],
      ["slapadd <<< 'dn: olcDatabase={1}mdb,cn=config\nolcRootPW: G16SLAPADD12'", "G16SLAPADD12"],
      ["groupadd -p G16GROUPADD13 team16", "G16GROUPADD13"],
      ["wlst.sh -c \"connect('admin16','G16WEBLOGIC14','t3://wls.example:7001')\"", "G16WEBLOGIC14"],
      ["asadmin change-admin-password --domain_name domain16 <<< G16GLASSFISH15", "G16GLASSFISH15"],
      ["etcdctl user add bob16 <<< G16ETCD17", "G16ETCD17"],
      ["terraform login app.terraform.example <<< G16TERRAFORM18", "G16TERRAFORM18"],
      ["weed shell -master=seaweed.example <<< 's3.configure -access_key ACCESS16 -secret_key G16SEAWEED24 -apply'", "G16SEAWEED24"],
      ["gluster volume set vol16 auth.password G16GLUSTER26", "G16GLUSTER26"],
      ["filebrowser users add bob16 G16FILEBROWSER29 --database /srv/filebrowser.db", "G16FILEBROWSER29"],
      ["seafile-admin reset-password bob16@example.example <<< G16SEAFILE30", "G16SEAFILE30"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure16-a")) s.history.set("cure16-a", []);
    for (const [sql] of cases) {
      s.history.get("cure16-a").unshift({
        id: "lh16-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main16", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("htdigest --help"), /htdigest --help/);
    assert.match(bench("samba-tool user list"), /samba-tool user list/);
    assert.match(bench("pulumi login --access-token-file token16.txt"), /token16\.txt/);
    assert.match(bench("adcli join example16.internal"), /example16\.internal/);
    assert.match(bench("gluster volume set vol16 auth.allow 10.0.0.16"), /10\.0\.0\.16/);
  });

  it("syntax variants scrub through the shared classifier, benign controls keep", () => {
    const cases = [
      ["domoticz -wwwport 8080 -wwwpasswd SYN16DOMOTICZ18", "SYN16DOMOTICZ18"],
      ["attr telnet16 password SYN16FHEM20", "SYN16FHEM20"],
      ["occ config:system:set secret --value=SYN16OWNCLOUD26", "SYN16OWNCLOUD26"],
      ["squeezelite -s lms.example -W SYN16SQUEEZE33", "SYN16SQUEEZE33"],
      ["PLEX_CLAIM=SYN16PLEXCLAIM40 docker compose up -d", "SYN16PLEXCLAIM40"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("icecast --help"), /icecast --help/);
    assert.match(bench("syncthing --api-key-path key16.txt"), /key16\.txt/);
    assert.match(bench("jellyfin --password-env JELLYFIN_PASSWORD16"), /JELLYFIN_PASSWORD16/);
    assert.match(bench("domoticz -wwwpasswd ''"), /domoticz/);
    assert.match(bench("occ config:system:set theme --value=dark16"), /dark16/);
  });

  it("canonical vendor shapes mask export + bench, short + public shapes keep", () => {
    const vendors = [
      ["xnd_production_EXAMPLEEXAMPLEEXAMPLE1616", "xnd_production_EXAMPLE"],
      ["SB-Mid-server-EXAMPLEEXAMPLEEXAMPLE1616", "SB-Mid-server-EXAMPLE"],
      ["APP_USR-EXAMPLEEXAMPLEEXAMPLE1616-EXAMPLE", "APP_USR-EXAMPLEEXAMPLE"],
      ["TEST-EXAMPLEEXAMPLEEXAMPLE1616-EXAMPLE", "TEST-EXAMPLEEXAMPLEEXAMPLE1616"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    for (const short of ["xnd_production_short", "SB-Mid-server-short",
      "APP_USR-short", "TEST-short"]) {
      assert.match(bench(short), new RegExp(short.replace(/[-]/g, "\\-")), `short ${short} keeps`);
    }
    assert.match(bench("xnd_public_EXAMPLEEXAMPLEEXAMPLE1616"), /xnd_public_EXAMPLE/);
    assert.match(bench("SB-Mid-client-EXAMPLEEXAMPLEEXAMPLE1616"), /SB-Mid-client-EXAMPLE/);
    assert.match(bench("rzp_test_keyid16example"), /rzp_test_keyid16/);
    assert.match(bench("pro_01exampleexample1616"), /pro_01example/);
    assert.match(bench("FLWPUBK_TEST-EXAMPLEEXAMPLEEXAMPLE1414-X"), /FLWPUBK_TEST-EXAMPLE/);
  });

  it("signature variants scrub, benign controls keep", () => {
    const cases = [
      ["verif-hash: URL16FLUTTERWAVE2", "URL16FLUTTERWAVE2"],
      ["X-Paytm-Checksum: URL16PAYTM13", "URL16PAYTM13"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("x-callback-id: evt_16example"), /evt_16example/);
    assert.match(bench("X-Delivery-Attempt: 16"), /16/);
    assert.match(bench("signature_algorithm=hmac-sha256-16"), /hmac-sha256-16/);
    assert.match(bench("signature16 on file at office"), /signature16 on file/);
    assert.match(bench("grant_type=authorization_code16"), /authorization_code16/);
    assert.match(bench("session_count=16"), /session_count=16/);
    assert.match(bench("token_type=bearer16"), /bearer16/);
    assert.match(bench("csrf_cookie_name=csrftoken16"), /csrftoken16/);
  });
});
