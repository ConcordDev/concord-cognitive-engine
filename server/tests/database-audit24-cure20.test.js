// Database AUDIT-24 pass-20 cure pins: structural shared scrub /
// classifier — amphitheatre/arena/ballroom/concert-hall/opera-house/
// theatre/cinema/dome/minaret/gurdwara/mandir/stupa/ziggurat/pyramid/
// mausoleum/catacomb/ossuary/morgue/mortuary/crematorium code +
// netflow/sflow/ipfix/ospfv3/telnet/http/https/capwap/dmvpn/getvpn/
// lisp/otv/fabricpath config contents labels with benign metadata
// carve-outs (creation-date / assurance-level / delivery-url keep),
// synology/qnap/omv/xigmanas/netcup/doctl/hostwinds/interserver/
// ramnode/buyvm/racknerd/gandi/porkbun/njalla/desec/dynv6/changeip/
// dnsexit/dyndns/sitelutions/dnsomatic/opendns/entrydns positional,
// syntax app/encryption/signing/hash/db salt, canonical vendor
// shapes (modal_/baseten_/beam_/banana_/vastai_/lambda_/coreweave_/
// crusoe_/together_/anyscale_/runpod_/deepinfra_/novita_; short +
// public kin keep), signature/query service-ticket/proxy-ticket.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure20-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["amphitheatreCode", "arenaCode", "ballroomCode",
  "concertHallCode", "operaHouseCode", "theatreCode", "cinemaCode",
  "domeCode", "minaretCode", "gurdwaraCode", "mandirCode", "stupaCode",
  "zigguratCode", "pyramidCode", "mausoleumCode", "catacombCode",
  "ossuaryCode", "morgueCode", "mortuaryCode", "crematoriumCode",
  "netflowConfigContents", "sflowConfigContents", "ipfixConfigContents",
  "ospfv3ConfigContents", "telnetConfigContents", "httpConfigContents",
  "httpsConfigContents", "capwapConfigContents", "dmvpnConfigContents",
  "getvpnConfigContents", "lispConfigContents", "otvConfigContents",
  "fabricpathConfigContents",
  "amphitheatre_code", "concert_hall_code", "opera_house_code",
  "crematorium_code", "netflow_config_contents", "https_config_content",
  "fabricpath_config_contents", "amphitheatrecode", "concerthallcode",
  "operahousecode", "crematoriumcode", "netflowconfigcontents",
  "httpsconfigcontents", "fabricpathconfigcontents"];
const BENIGN = ["keyCreationDate", "credentialAssuranceLevel",
  "webhookDeliveryUrl", "key_creation_date", "credential_assurance_level",
  "webhook_delivery_url", "secretCreationDate", "tokenAssuranceLevel",
  "credentialDeliveryUrl"];

describe("AUDIT-24 pass20 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main20", engine: "postgresql", host: "h20.example", username: "u20",
      database: "d20", port: 5450, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault20",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL20-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("place code + config contents mask, benign metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL20-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL20-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN20-${c}`).includes(`ASGN20-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep20-${c}`), new RegExp(`keep20-${c}`), `benign assign ${c}`);
    }
    assert.equal(bench("keyCreationDateValue=ASGN20-createdval").includes("ASGN20-createdval"), false);
    assert.equal(bench("credentialAssuranceLevelValue=ASGN20-assureval").includes("ASGN20-assureval"), false);
    assert.equal(bench("webhookDeliveryUrlValue=ASGN20-delivval").includes("ASGN20-delivval"), false);
  });

  it("nas/vps/ddns positional scrub bench/history/board", () => {
    const cases = [
      ["synouser --setpasswd bob20 G20SYNOLOGY20", "G20SYNOLOGY20"],
      ["qnap user set-password bob20 G20QNAP20", "G20QNAP20"],
      ["omv user set-password bob20 G20OMV20", "G20OMV20"],
      ["xigmanas user password bob20 G20XIGMANAS20", "G20XIGMANAS20"],
      ["netcup server password set vm20 G20NETCUP20", "G20NETCUP20"],
      ["doctl compute droplet password reset 20 G20DOCTL20", "G20DOCTL20"],
      ["hostwinds vps password set vm20 G20HOSTWINDS20", "G20HOSTWINDS20"],
      ["interserver vps password vm20 G20INTERSERVER20", "G20INTERSERVER20"],
      ["ramnode vps password set vm20 G20RAMNODE20", "G20RAMNODE20"],
      ["buyvm vps password vm20 G20BUYVM20", "G20BUYVM20"],
      ["racknerd vps password set vm20 G20RACKNERD20", "G20RACKNERD20"],
      ["gandi ddns update host20.example G20GANDI20", "G20GANDI20"],
      ["porkbun ddns update host20.example G20PORKBUN20", "G20PORKBUN20"],
      ["njalla ddns update host20.example G20NJALLA20", "G20NJALLA20"],
      ["desec ddns update host20.example G20DESEC20", "G20DESEC20"],
      ["dynv6 ddns update host20.example G20DYNV620", "G20DYNV620"],
      ["changeip ddns update host20.example G20CHANGEIP20", "G20CHANGEIP20"],
      ["dnsexit ddns update host20.example G20DNSEXIT20", "G20DNSEXIT20"],
      ["dyndns update host20.example G20DYNDNS20", "G20DYNDNS20"],
      ["sitelutions ddns update host20.example G20SITELUTIONS20", "G20SITELUTIONS20"],
      ["dnsomatic update host20.example G20DNSOMATIC20", "G20DNSOMATIC20"],
      ["opendns-updater -u bob20 -p G20OPENDNS20", "G20OPENDNS20"],
      ["curl 'https://entrydns.net/records/modify/G20ENTRYDNS20'", "G20ENTRYDNS20"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure20-a")) s.history.set("cure20-a", []);
    for (const [sql] of cases) {
      s.history.get("cure20-a").unshift({
        id: "lh20-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main20", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("synouser --help"), /synouser --help/);
    assert.match(bench("hcloud server list"), /hcloud server list/);
    assert.match(bench("gandi ddns update host20.example --from-file token20.txt"), /token20\.txt/);
    assert.match(bench("qnap user list"), /qnap user list/);
  });

  it("syntax salt variants scrub through the shared classifier, benign controls keep", () => {
    const cases = [
      ["bookstack --app-salt SYN20BOOKSTACK20", "SYN20BOOKSTACK20"],
      ["outline --encryption-salt SYN20OUTLINE20", "SYN20OUTLINE20"],
      ["cryptpad --signing-salt=SYN20CRYPTPAD20", "SYN20CRYPTPAD20"],
      ["nextcloud --hash-salt SYN20NEXTCLOUD20", "SYN20NEXTCLOUD20"],
      ["jellyfin --db-salt SYN20JELLYFIN20", "SYN20JELLYFIN20"],
      ["appSalt=SYN20BOOKSTACK20", "SYN20BOOKSTACK20"],
      ["encryptionSalt=SYN20OUTLINE20", "SYN20OUTLINE20"],
      ["dbSalt=SYN20JELLYFIN20", "SYN20JELLYFIN20"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("nextcloud --help"), /nextcloud --help/);
    assert.match(bench("jellyfin --admin-password-path key20.txt"), /key20\.txt/);
    assert.match(bench("nextcloud --password-env NEXTCLOUD_PASSWORD20"), /NEXTCLOUD_PASSWORD20/);
    assert.match(bench("jellyfin --admin-password="), /jellyfin/);
  });

  it("canonical vendor shapes mask export + bench, short + public shapes keep", () => {
    const vendors = ["modal", "baseten", "beam", "banana", "vastai",
      "lambda", "coreweave", "crusoe", "together", "anyscale", "runpod",
      "deepinfra", "novita"].map((p) => [`${p}_EXAMPLEEXAMPLEEXAMPLE2020`, `${p}_EXAMPLEEXAMPLE`]);
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
      assert.match(bench(`${v.split("_")[0]}_short`), new RegExp(`${v.split("_")[0]}_short`));
    }
    for (const p of ["modal", "baseten", "beam", "banana"]) {
      assert.match(bench(`${p}_publicEXAMPLEEXAMPLE2020`), new RegExp(`${p}_publicEXAMPLE`));
    }
  });

  it("signature/query ticket variants scrub, benign controls keep", () => {
    const cases = [
      ["https://api.example/me?service_ticket=URL20SERVICE20", "URL20SERVICE20"],
      ["https://api.example/me?proxy_ticket=URL20PROXY20", "URL20PROXY20"],
      ["serviceTicket=URL20SERVICE20", "URL20SERVICE20"],
      ["proxyTicket=URL20PROXY20", "URL20PROXY20"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("x-event-id: evt_20example"), /evt_20example/);
    assert.match(bench("X-Delivery-Attempt: 20"), /20/);
    assert.match(bench("signature_algorithm=hmac-sha256-20"), /hmac-sha256-20/);
    assert.match(bench("signature20 on file at office"), /signature20 on file/);
    assert.match(bench("grant_type=authorization_code20"), /authorization_code20/);
    assert.match(bench("session_count=20"), /session_count=20/);
    assert.match(bench("token_type=bearer20"), /bearer20/);
    assert.match(bench("csrf_cookie_name=csrftoken20"), /csrftoken20/);
  });
});
