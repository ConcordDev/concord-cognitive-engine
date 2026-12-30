// Database AUDIT-24 pass-21 cure pins: structural shared scrub /
// classifier — sawmill/gristmill/smelter/slaughterhouse/kennel/
// windpump/pumphouse/tollhouse/courthouse/firehouse/schoolhouse/
// farmhouse/townhouse/doghouse/cowhouse/storehouse/coachhouse/
// winterhouse/goosehouse/pigsty code + iscsi/fcoe/infiniband/
// lorawan/modbus/bacnet/dnp3/profinet/ethercat/devicenet/canopen/
// knx/enocean config contents labels with benign metadata
// carve-outs (rotation/archival/destruction/issuance/activation/
// retirement date, retry/refresh/recovery url, classification/
// trust level keep), asustor/terramaster/unraid/xcp-ng/esxi/spdyn/
// twodns/selfhost/strato/inwx/timeweb/beget/firstvds/pqhosting/
// aeza/hostkey/melbicom/zomro/vdsina/ihc/vultr/ovh/ionos/contabo/
// upcloud/kamatera/duckdns/ydns/adminvps/cityhost positional,
// syntax api/admin/user/server/client/storage/backup/identity
// salt, canonical vendor shapes (sambanova_/hyperbolic_/akash_/
// salad_/paperspace_/shadeform_/lambdalabs_/voltagepark_/oblivus_/
// primeintellect_/exolabs_; short + public kin keep), signature/
// query assertion held.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure21-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["sawmillCode", "gristmillCode", "smelterCode",
  "slaughterhouseCode", "kennelCode", "windpumpCode", "pumphouseCode",
  "tollhouseCode", "courthouseCode", "firehouseCode", "schoolhouseCode",
  "farmhouseCode", "townhouseCode", "doghouseCode", "cowhouseCode",
  "storehouseCode", "coachhouseCode", "winterhouseCode", "goosehouseCode",
  "pigstyCode", "iscsiConfigContents", "fcoeConfigContents",
  "infinibandConfigContents", "lorawanConfigContents",
  "modbusConfigContents", "bacnetConfigContents", "dnp3ConfigContents",
  "profinetConfigContents", "ethercatConfigContents",
  "devicenetConfigContents", "canopenConfigContents", "knxConfigContents",
  "enoceanConfigContents",
  "sawmill_code", "slaughterhouse_code", "schoolhouse_code", "pigsty_code",
  "iscsi_config_contents", "infiniband_config_content",
  "enocean_config_contents", "sawmillcode", "slaughterhousecode",
  "schoolhousecode", "pigstycode", "iscsiconfigcontents",
  "infinibandconfigcontents", "enoceanconfigcontents"];
const BENIGN = ["keyRotationDate", "secretArchivalDate", "webhookRetryUrl",
  "tokenRefreshUrl", "credentialRecoveryUrl", "secretClassificationLevel",
  "credentialTrustLevel", "keyDestructionDate", "tokenIssuanceDate",
  "credentialActivationDate", "keyRetirementDate",
  "key_rotation_date", "secret_archival_date", "webhook_retry_url",
  "token_refresh_url", "credential_recovery_url",
  "secret_classification_level", "credential_trust_level",
  "secretRotationDate", "tokenArchivalDate", "credentialRetryUrl",
  "webhookRefreshUrl", "tokenRecoveryUrl", "credentialClassificationLevel",
  "secretTrustLevel"];

describe("AUDIT-24 pass21 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main21", engine: "postgresql", host: "h21.example", username: "u21",
      database: "d21", port: 5450, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault21",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL21-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("place code + config contents mask, benign metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL21-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL21-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN21-${c}`).includes(`ASGN21-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep21-${c}`), new RegExp(`keep21-${c}`), `benign assign ${c}`);
    }
    assert.equal(bench("keyRotationDateValue=ASGN21-rotval").includes("ASGN21-rotval"), false);
    assert.equal(bench("webhookRetryUrlValue=ASGN21-retryval").includes("ASGN21-retryval"), false);
    assert.equal(bench("secretClassificationLevelValue=ASGN21-classval").includes("ASGN21-classval"), false);
    assert.equal(bench("credentialTrustLevelValue=ASGN21-trustval").includes("ASGN21-trustval"), false);
  });

  it("nas/vps/ddns positional scrub bench/history/board", () => {
    const cases = [
      ["asustor user set-password bob21 G21ASUSTOR21", "G21ASUSTOR21"],
      ["terramaster user set-password bob21 G21TERRA21", "G21TERRA21"],
      ["unraid user set-password bob21 G21UNRAID21", "G21UNRAID21"],
      ["xcp-ng vm password set vm21 G21XCPNG21", "G21XCPNG21"],
      ["esxi user password set bob21 G21ESXI21", "G21ESXI21"],
      ["spdyn ddns update host21.example G21SPDY21", "G21SPDY21"],
      ["twodns ddns update host21.example G21TWODNS21", "G21TWODNS21"],
      ["selfhost ddns update host21.example G21SELF21", "G21SELF21"],
      ["strato ddns update host21.example G21STRATO21", "G21STRATO21"],
      ["inwx ddns update host21.example G21INWX21", "G21INWX21"],
      ["timeweb vps password set vm21 G21TIMEWEB21", "G21TIMEWEB21"],
      ["beget vps password set vm21 G21BEGET21", "G21BEGET21"],
      ["firstvds vps password set vm21 G21FIRST21", "G21FIRST21"],
      ["pqhosting vps password set vm21 G21PQ21", "G21PQ21"],
      ["aeza vps password set vm21 G21AEZA21", "G21AEZA21"],
      ["hostkey vps password set vm21 G21HOSTKEY21", "G21HOSTKEY21"],
      ["melbicom vps password set vm21 G21MELBI21", "G21MELBI21"],
      ["zomro vps password set vm21 G21ZOMRO21", "G21ZOMRO21"],
      ["vdsina vps password set vm21 G21VDSINA21", "G21VDSINA21"],
      ["ihc vps password set vm21 G21IHC21", "G21IHC21"],
      ["vultr instance password set vm21 G21VULTR21", "G21VULTR21"],
      ["ovh server password set vm21 G21OVH21", "G21OVH21"],
      ["ionos server password set vm21 G21IONOS21", "G21IONOS21"],
      ["contabo vps password set vm21 G21CONTABO21", "G21CONTABO21"],
      ["upcloud server password set vm21 G21UPCLOUD21", "G21UPCLOUD21"],
      ["kamatera server password set vm21 G21KAMATERA21", "G21KAMATERA21"],
      ["duckdns update host21.example G21DUCK21", "G21DUCK21"],
      ["ydns ddns update host21.example G21YDNS21", "G21YDNS21"],
      ["adminvps vps password set vm21 G21ADMINVPS21", "G21ADMINVPS21"],
      ["cityhost vps password set vm21 G21CITY21", "G21CITY21"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure21-a")) s.history.set("cure21-a", []);
    for (const [sql] of cases) {
      s.history.get("cure21-a").unshift({
        id: "lh21-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main21", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("asustor --help"), /asustor --help/);
    assert.match(bench("vultr instance list"), /vultr instance list/);
    assert.match(bench("spdyn ddns update host21.example --from-file token21.txt"), /token21\.txt/);
    assert.match(bench("unraid user list"), /unraid user list/);
  });

  it("syntax salt variants scrub through the shared classifier, benign controls keep", () => {
    const cases = [
      ["joplin --api-salt SYN21JOPLIN21", "SYN21JOPLIN21"],
      ["docmost --admin-salt SYN21DOCMOST21", "SYN21DOCMOST21"],
      ["logseq --user-salt=SYN21LOGSEQ21", "SYN21LOGSEQ21"],
      ["planka --server-salt SYN21PLANKA21", "SYN21PLANKA21"],
      ["vikunja --client-salt SYN21VIKUNJA21", "SYN21VIKUNJA21"],
      ["nodebb --storage-salt SYN21NODEBB21", "SYN21NODEBB21"],
      ["flarum --backup-salt SYN21FLARUM21", "SYN21FLARUM21"],
      ["phpbb --identity-salt SYN21PHPBB21", "SYN21PHPBB21"],
      ["apiSalt=SYN21JOPLIN21", "SYN21JOPLIN21"],
      ["adminSalt=SYN21DOCMOST21", "SYN21DOCMOST21"],
      ["identitySalt=SYN21PHPBB21", "SYN21PHPBB21"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("memos --help"), /memos --help/);
    assert.match(bench("memos --admin-password-path key21.txt"), /key21\.txt/);
    assert.match(bench("memos --password-env MEMOS_PASSWORD21"), /MEMOS_PASSWORD21/);
    assert.match(bench("memos --admin-password="), /memos/);
  });

  it("canonical vendor shapes mask export + bench, short + public shapes keep", () => {
    const vendors = ["sambanova", "hyperbolic", "akash", "salad",
      "paperspace", "shadeform", "lambdalabs", "voltagepark", "oblivus",
      "primeintellect", "exolabs"]
      .map((p) => [`${p}_EXAMPLEEXAMPLEEXAMPLE2121`, `${p}_EXAMPLEEXAMPLE`]);
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
      assert.match(bench(`${v.split("_")[0]}_short`), new RegExp(`${v.split("_")[0]}_short`));
    }
    for (const p of ["sambanova", "hyperbolic", "akash", "salad"]) {
      assert.match(bench(`${p}_publicEXAMPLEEXAMPLE2121`), new RegExp(`${p}_publicEXAMPLE`));
    }
  });

  it("signature/query assertion variants scrub, benign controls keep", () => {
    const cases = [
      ["https://api.example/me?auth_assertion=URL21AUTH21", "URL21AUTH21"],
      ["https://api.example/me?assertion_value=URL21VALUE21", "URL21VALUE21"],
      ["X-Payline-Signature: URL21PAYLINE21", "URL21PAYLINE21"],
      ["Cookie: sails.sid=URL21SAILS21", "URL21SAILS21"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("x-event-id: evt_21example"), /evt_21example/);
    assert.match(bench("X-Delivery-Attempt: 21"), /21/);
    assert.match(bench("signature_algorithm=hmac-sha256-21"), /hmac-sha256-21/);
    assert.match(bench("signature21 on file at office"), /signature21 on file/);
    assert.match(bench("grant_type=authorization_code21"), /authorization_code21/);
    assert.match(bench("session_count=21"), /session_count=21/);
    assert.match(bench("token_type=bearer21"), /bearer21/);
    assert.match(bench("csrf_cookie_name=csrftoken21"), /csrftoken21/);
  });
});
