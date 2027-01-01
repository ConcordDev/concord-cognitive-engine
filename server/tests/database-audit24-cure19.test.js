// Database AUDIT-24 pass-19 cure pins: structural shared scrub /
// classifier — gymnasium/auditorium/stadium/coliseum/chapel/
// cathedral/monastery/convent/seminary/rectory/vicarage/mosque/
// temple/shrine/pagoda/synagogue/basilica/abbey/priory/hermitage
// code + vrrp/hsrp/glbp/segment-routing/srte/flex-algo/ti-lfa/
// gre/dot1x/macsec/dhcpv6/slaac/ndp config contents labels with
// benign metadata carve-outs (delivery-mode / issuer-url /
// protection-level keep), pveum/az-ad/koyeb/hostinger/namecheap/
// cloudns/dynu/noip/freedns/afraid/zoneedit/dnsmadeeasy/easydns,
// syntax variant (mantisbt crypto-master-salt), canonical vendor
// shapes (e2b_/dtn_/bb_live_/fal_/dvc_/exa_/serper_/zenrows_/
// browserbase_/steel_/hyperbrowser_/daytona_/stackai_; short +
// public kin keep), signature/query granting-ticket/netntlm-hash/
// shadow-entry.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure19-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["gymnasiumCode", "auditoriumCode", "stadiumCode",
  "coliseumCode", "chapelCode", "cathedralCode", "monasteryCode",
  "conventCode", "seminaryCode", "rectoryCode", "vicarageCode",
  "mosqueCode", "templeCode", "shrineCode", "pagodaCode",
  "synagogueCode", "basilicaCode", "abbeyCode", "prioryCode",
  "hermitageCode",
  "vrrpConfigContents", "hsrpConfigContents", "glbpConfigContents",
  "segmentRoutingConfigContents", "srteConfigContents",
  "flexAlgoConfigContents", "tiLfaConfigContents",
  "greConfigContents", "dot1xConfigContents", "macsecConfigContents",
  "dhcpv6ConfigContents", "slaacConfigContents", "ndpConfigContents",
  "gymnasium_code", "hermitage_code", "vrrp_config_contents",
  "ndp_config_content", "gymnasiumcode", "hermitagecode",
  "vrrpconfigcontents", "ndpconfigcontents",
  "segment_routing_config_contents", "flex_algo_config_contents",
  "ti_lfa_config_contents"];
const BENIGN = ["webhookDeliveryMode", "credentialIssuerUrl",
  "keyProtectionLevel", "webhook_delivery_mode",
  "credential_issuer_url", "key_protection_level",
  "tokenDeliveryMode", "secretIssuerUrl", "credentialProtectionLevel"];

describe("AUDIT-24 pass19 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main19", engine: "postgresql", host: "h19.example", username: "u19",
      database: "d19", port: 5449, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault19",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL19-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("place code + config contents mask, benign metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL19-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL19-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN19-${c}`).includes(`ASGN19-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep19-${c}`), new RegExp(`keep19-${c}`), `benign assign ${c}`);
    }
    assert.equal(bench("webhookDeliveryModeValue=ASGN19-delivval").includes("ASGN19-delivval"), false);
    assert.equal(bench("credentialIssuerUrlValue=ASGN19-issuerval").includes("ASGN19-issuerval"), false);
    assert.equal(bench("keyProtectionLevelValue=ASGN19-protval").includes("ASGN19-protval"), false);
  });

  it("pveum/az/koyeb/hostinger/ddns positional scrub bench/history/board", () => {
    const cases = [
      ["pveum passwd bob19@pve <<< G19PVEUM7", "G19PVEUM7"],
      ["pveum passwd bob19G19PVEUM7pve <<< G19PVEUM7", "G19PVEUM7"],
      ["az ad user update --id bob19@example --password G19AZAD9 --force-change-password-next-sign-in true", "G19AZAD9"],
      ["az ad user update --id bob19G19AZAD9example --password G19AZAD9 --force-change-password-next-sign-in true", "G19AZAD9"],
      ["koyeb secrets create app19-key G19KOYEB11", "G19KOYEB11"],
      ["hostinger vps password set vm19 G19HOSTINGER19", "G19HOSTINGER19"],
      ["namecheap ddns set host19.example G19NAMECHEAP20", "G19NAMECHEAP20"],
      ["cloudns api set-password bob19 G19CLOUDNS21", "G19CLOUDNS21"],
      ["dynu ddns update host19.example G19DYNU22", "G19DYNU22"],
      ["noip2 -U 30 -u bob19 -p G19NOIP23", "G19NOIP23"],
      ["curl 'https://freedns.afraid.org/dynamic/update.php?G19FREEDNS25'", "G19FREEDNS25"],
      ["afraid ddns update host19.example G19AFRAID26", "G19AFRAID26"],
      ["zoneedit ddns update host19.example G19ZONEEDIT27", "G19ZONEEDIT27"],
      ["dnsmadeeasy api set-secret bob19 G19DNSMADEEASY28", "G19DNSMADEEASY28"],
      ["easydns api set-token bob19 G19EASYDNS29", "G19EASYDNS29"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure19-a")) s.history.set("cure19-a", []);
    for (const [sql] of cases) {
      s.history.get("cure19-a").unshift({
        id: "lh19-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main19", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("security login show"), /security login show/);
    assert.match(bench("esxcli system account list"), /esxcli system account list/);
    assert.match(bench("koyeb secrets create app19-key --from-file token19.txt"), /token19\.txt/);
    assert.match(bench("pveum user list"), /pveum user list/);
    assert.match(bench("az ad user show --id bob19@example"), /bob19@example/);
  });

  it("syntax variants scrub through the shared classifier, benign controls keep", () => {
    const cases = [
      ["mantisbt --crypto-master-salt SYN19MANTIS24", "SYN19MANTIS24"],
      ["mantisbt --crypto-master-salt=SYN19MANTIS24", "SYN19MANTIS24"],
      ["cryptoMasterSalt=SYN19MANTIS24", "SYN19MANTIS24"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("mealie --help"), /mealie --help/);
    assert.match(bench("grafana server --admin-password-path key19.txt"), /key19\.txt/);
    assert.match(bench("mealie --password-env MEALIE_PASSWORD19"), /MEALIE_PASSWORD19/);
    assert.match(bench("traefik --api.password=''"), /traefik/);
  });

  it("canonical vendor shapes mask export + bench, short + public shapes keep", () => {
    const vendors = [
      ["e2b_EXAMPLEEXAMPLEEXAMPLE1919", "e2b_EXAMPLEEXAMPLE"],
      ["dtn_EXAMPLEEXAMPLEEXAMPLE1919", "dtn_EXAMPLEEXAMPLE"],
      ["bb_live_EXAMPLEEXAMPLEEXAMPLE1919", "bb_live_EXAMPLEEXAMPLE"],
      ["fal_EXAMPLEEXAMPLEEXAMPLE19191919", "fal_EXAMPLEEXAMPLE"],
      ["dvc_EXAMPLEEXAMPLEEXAMPLE1919", "dvc_EXAMPLEEXAMPLE"],
      ["exa_EXAMPLEEXAMPLEEXAMPLE19191919", "exa_EXAMPLEEXAMPLE"],
      ["serper_EXAMPLEEXAMPLEEXAMPLE1919", "serper_EXAMPLEEXAMPLE"],
      ["zenrows_EXAMPLEEXAMPLEEXAMPLE1919", "zenrows_EXAMPLEEXAMPLE"],
      ["browserbase_EXAMPLEEXAMPLEEXAMPLE19", "browserbase_EXAMPLEEXAMPLE"],
      ["steel_EXAMPLEEXAMPLEEXAMPLE191919", "steel_EXAMPLEEXAMPLE"],
      ["hyperbrowser_EXAMPLEEXAMPLEEXAMPLE19", "hyperbrowser_EXAMPLEEXAMPLE"],
      ["daytona_EXAMPLEEXAMPLEEXAMPLE1919", "daytona_EXAMPLEEXAMPLE"],
      ["stackai_EXAMPLEEXAMPLEEXAMPLE1919", "stackai_EXAMPLEEXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    for (const short of ["e2b_short", "dtn_short", "bb_live_short",
      "fal_short", "dvc_short", "exa_short", "serper_short",
      "zenrows_short", "browserbase_short", "steel_short",
      "hyperbrowser_short", "daytona_short", "stackai_short"]) {
      assert.match(bench(short), new RegExp(short), `short ${short} keeps`);
    }
    assert.match(bench("e2b_publicEXAMPLEEXAMPLE1919"), /e2b_publicEXAMPLE/);
    assert.match(bench("fal_publicEXAMPLEEXAMPLE1919"), /fal_publicEXAMPLE/);
    assert.match(bench("exa_publicEXAMPLEEXAMPLE1919"), /exa_publicEXAMPLE/);
    assert.match(bench("dvc_publicEXAMPLEEXAMPLE1919"), /dvc_publicEXAMPLE/);
  });

  it("signature/query variants scrub, benign controls keep", () => {
    const cases = [
      ["X-Adyen-Signature: URL19ADYEN1", "URL19ADYEN1"],
      ["Cookie: MoodleSession=URL19MOODLE16", "URL19MOODLE16"],
      ["https://api.example/me?granting_ticket=URL19GRANT32", "URL19GRANT32"],
      ["https://api.example/me?netntlm_hash=URL19NETNTLM37", "URL19NETNTLM37"],
      ["https://api.example/me?shadow_entry=URL19SHADOW38", "URL19SHADOW38"],
      ["grantingTicket=URL19GRANT32", "URL19GRANT32"],
      ["netntlmHash=URL19NETNTLM37", "URL19NETNTLM37"],
      ["shadowEntry=URL19SHADOW38", "URL19SHADOW38"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("x-event-id: evt_19example"), /evt_19example/);
    assert.match(bench("X-Delivery-Attempt: 19"), /19/);
    assert.match(bench("signature_algorithm=hmac-sha512-19"), /hmac-sha512-19/);
    assert.match(bench("signature19 on file at office"), /signature19 on file/);
    assert.match(bench("grant_type=client_credentials19"), /client_credentials19/);
    assert.match(bench("session_count=19"), /session_count=19/);
    assert.match(bench("token_type=dpop19"), /dpop19/);
    assert.match(bench("csrf_cookie_name=csrftoken19"), /csrftoken19/);
  });
});
