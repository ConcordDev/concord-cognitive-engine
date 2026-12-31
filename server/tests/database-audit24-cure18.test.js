// Database AUDIT-24 pass-18 cure pins: structural shared scrub /
// classifier — observatory/planetarium/aquarium/arboretum/
// herbarium/vivarium/terrarium/brewery/winery/creamery/cannery/
// refinery/colliery/saltworks/gasworks/brickworks/ironworks/
// steelworks/glassworks/pottery code + isis/eigrp/rip/ldp/rsvp/
// pim/igmp/mld/bfd/lldp/lacp/evpn/vxlan config contents labels
// with benign metadata carve-outs (classification / archived-at /
// last-delivered-at keep), ipmicfg/arcconf/vyos/juniper/cisco/
// arista/fortigate/pfsense/vercel-env/restic/borg/kanidm, syntax
// variants (lightningd-rpcpassword/lnd-adminmacaroonpath),
// canonical vendor shapes (rapyd rak_/turbopuffer tpuf_/
// gocardless sandbox_/increase increase_; short + rak_public/
// tpuf_public/csk-public/sk_car_public keep), signature held.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure18-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["observatoryCode", "planetariumCode", "aquariumCode",
  "arboretumCode", "herbariumCode", "vivariumCode", "terrariumCode",
  "breweryCode", "wineryCode", "creameryCode", "canneryCode",
  "refineryCode", "collieryCode", "saltworksCode", "gasworksCode",
  "brickworksCode", "ironworksCode", "steelworksCode",
  "glassworksCode", "potteryCode",
  "isisConfigContents", "eigrpConfigContents", "ripConfigContents",
  "ldpConfigContents", "rsvpConfigContents", "pimConfigContents",
  "igmpConfigContents", "mldConfigContents", "bfdConfigContents",
  "lldpConfigContents", "lacpConfigContents", "evpnConfigContents",
  "vxlanConfigContents",
  "observatory_code", "pottery_code", "isis_config_contents",
  "vxlan_config_content", "observatorycode", "potterycode",
  "isisconfigcontents", "vxlanconfigcontents"];
const BENIGN = ["secretClassification", "secretArchivedAt",
  "webhookLastDeliveredAt", "secret_classification",
  "secret_archived_at", "webhook_last_delivered_at",
  "tokenClassification", "credentialArchivedAt",
  "tokenLastDeliveredAt"];

describe("AUDIT-24 pass18 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main18", engine: "postgresql", host: "h18.example", username: "u18",
      database: "d18", port: 5448, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault18",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL18-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("place code + config contents mask, benign metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL18-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL18-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN18-${c}`).includes(`ASGN18-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep18-${c}`), new RegExp(`keep18-${c}`), `benign assign ${c}`);
    }
    // Metadata carve-outs do not unmask the credential itself.
    assert.equal(bench("secretClassificationValue=ASGN18-classval").includes("ASGN18-classval"), false);
    assert.equal(bench("secretArchivedAtValue=ASGN18-archval").includes("ASGN18-archval"), false);
    assert.equal(bench("webhookLastDeliveredAtValue=ASGN18-delivval").includes("ASGN18-delivval"), false);
  });

  it("ipmicfg/arcconf/vyos/juniper/cisco/arista/fortigate/pfsense/vercel/restic/borg/kanidm scrub bench/history/board", () => {
    const cases = [
      ["ipmicfg -user set password 2 G18IPMICFG1", "G18IPMICFG1"],
      ["arcconf setpassword 1 G18ARCCONF4", "G18ARCCONF4"],
      ["set system login user bob18 authentication plaintext-password G18VYOS7", "G18VYOS7"],
      ["set system login user bob18 authentication plain-text-password <<< G18JUNIPER8", "G18JUNIPER8"],
      ["username bob18 secret G18CISCO9", "G18CISCO9"],
      ["username bob18 secret sha512 G18ARISTA10", "G18ARISTA10"],
      ["config user local edit bob18 set passwd G18FORTIGATE12 end", "G18FORTIGATE12"],
      ["pfSsh.php playback changepassword bob18 <<< G18PFSENSE13", "G18PFSENSE13"],
      ["vercel env add APP18_KEY production <<< G18VERCEL20", "G18VERCEL20"],
      ["restic -r /repo18 init <<< G18RESTIC27", "G18RESTIC27"],
      ["borg init --encryption repokey /repo18 <<< G18BORG28", "G18BORG28"],
      ["kanidm person credential set-password bob18 <<< G18KANIDM30", "G18KANIDM30"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure18-a")) s.history.set("cure18-a", []);
    for (const [sql] of cases) {
      s.history.get("cure18-a").unshift({
        id: "lh18-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main18", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("ipmicfg --help"), /ipmicfg --help/);
    assert.match(bench("storcli /c0 show"), /storcli \/c0 show/);
    assert.match(bench("wrangler secret put APP18_KEY --from-file token18.txt"), /token18\.txt/);
    assert.match(bench("vercel env ls"), /vercel env ls/);
    assert.match(bench("restic snapshots"), /restic snapshots/);
    assert.match(bench("borg list"), /borg list/);
    assert.match(bench("username bob18 privilege 15"), /privilege 15/);
  });

  it("syntax variants scrub through the shared classifier, benign controls keep", () => {
    const cases = [
      ["lightningd --rpcpassword=SYN18LIGHTNINGD20", "SYN18LIGHTNINGD20"],
      ["lnd --adminmacaroonpath=SYN18LND21", "SYN18LND21"],
      ["lightningd --rpcpassword SYN18LIGHTNINGD20", "SYN18LIGHTNINGD20"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("navidrome --help"), /navidrome --help/);
    assert.match(bench("jackett --api-key-path key18.txt"), /key18\.txt/);
    assert.match(bench("navidrome --password-env NAVIDROME_PASSWORD18"), /NAVIDROME_PASSWORD18/);
    assert.match(bench("aria2c --rpc-secret=''"), /aria2c/);
    assert.match(bench("lightningd --help"), /lightningd --help/);
  });

  it("canonical vendor shapes mask export + bench, short + public shapes keep", () => {
    const vendors = [
      ["rak_EXAMPLEEXAMPLEEXAMPLE1818", "rak_EXAMPLEEXAMPLE"],
      ["tpuf_EXAMPLEEXAMPLEEXAMPLE1818", "tpuf_EXAMPLEEXAMPLE"],
      ["sandbox_EXAMPLEEXAMPLEEXAMPLE1818", "sandbox_EXAMPLEEXAMPLE"],
      ["increase_EXAMPLEEXAMPLEEXAMPLE1818", "increase_EXAMPLEEXAMPLE"],
      ["csk-EXAMPLEEXAMPLEEXAMPLE1818", "csk-EXAMPLEEXAMPLE"],
      ["sk_car_EXAMPLEEXAMPLEEXAMPLE1818", "sk_car_EXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    for (const short of ["rak_short", "tpuf_short", "sandbox_short",
      "increase_short", "csk-short", "sk_car_short"]) {
      assert.match(bench(short), new RegExp(short), `short ${short} keeps`);
    }
    assert.match(bench("rak_publicEXAMPLEEXAMPLE1818"), /rak_publicEXAMPLE/);
    assert.match(bench("tpuf_publicEXAMPLEEXAMPLE1818"), /tpuf_publicEXAMPLE/);
    assert.match(bench("csk-publicEXAMPLEEXAMPLE1818"), /csk-publicEXAMPLE/);
    assert.match(bench("sk_car_publicEXAMPLEEXAMPLE1818"), /sk_car_publicEXAMPLE/);
  });

  it("signature variants scrub, benign controls keep", () => {
    const cases = [
      ["X-Rapyd-Signature: URL18RAPYD1", "URL18RAPYD1"],
      ["Cookie: laravel_session=URL18LARAVEL16", "URL18LARAVEL16"],
      ["https://api.example/me?secret_key=URL18SECRETKEY34", "URL18SECRETKEY34"],
      ["X-Plex-Token: URL18PLEX32", "URL18PLEX32"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("x-event-id: evt_18example"), /evt_18example/);
    assert.match(bench("X-Delivery-Attempt: 18"), /18/);
    assert.match(bench("signature_algorithm=hmac-sha256-18"), /hmac-sha256-18/);
    assert.match(bench("signature18 on file at office"), /signature18 on file/);
    assert.match(bench("grant_type=authorization_code18"), /authorization_code18/);
    assert.match(bench("session_count=18"), /session_count=18/);
    assert.match(bench("token_type=bearer18"), /bearer18/);
    assert.match(bench("csrf_cookie_name=csrftoken18"), /csrftoken18/);
  });
});
