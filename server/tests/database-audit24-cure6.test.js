// Database AUDIT-24 pass-6 cure pins: structural shared scrub /
// classifier — recovery/service-account/webhook/assertion/
// pairing/device/garage/combination labels with benign metadata
// carve-outs (tokenSymbol/keyAlgorithm/keyUsage/passwordPolicy/
// keyFingerprint keep), MariaDB IDENTIFIED VIA … USING, syntax
// variants (redis.conf bare requirepass/masterauth, SSHPASS,
// plink -pw, ncftp -p, net use positional, winexe -U user%pw,
// rar/unrar -p attached, jarsigner -storepass, SecureString,
// FTP/POP3 PASS, IMAP LOGIN, NickServ IDENTIFY, curl-config
// user, htpasswd $apr1$ line), canonical vendor shapes, URL
// quad/single-slash userinfo + ;jsessionid= session id.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure6-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

const SENS = ["recoveryWords", "serviceAccountJson", "webhookUrl",
  "discordWebhook", "recoveryAnswer", "samlAssertion", "pairingCode",
  "deviceCode", "garageCode", "safeCombination", "combinationCode",
  "lockCombination", "clientAssertion"];
const BENIGN = ["tokenSymbol", "keyAlgorithm", "keyUsage", "passwordPolicy",
  "keyFingerprint", "certFingerprint", "statusCode", "codeName"];

describe("AUDIT-24 pass6 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    run("connection-create", A, { name: "seed", readOnly: false });
    connId = run("connection-create", A, {
      name: "Main6", engine: "postgresql", host: "h6.example", username: "u6",
      database: "d6", port: 5436, readOnly: false,
    }).result.connection.id;
    const cols = ["id", ...SENS, ...BENIGN];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault6",
      columns: cols.map((c) => ({ name: c, type: c === "id" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1 };
    for (const c of [...SENS, ...BENIGN]) vals[c] = "VAL6-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("recovery/service-account/webhook/assertion/code/combination labels mask, metadata keeps", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of SENS) assert.equal(ex.includes("VAL6-" + c.toUpperCase()), false, `export ${c}`);
    for (const c of BENIGN) assert.match(ex, new RegExp("VAL6-" + c.toUpperCase()), `export keeps ${c}`);
    for (const c of SENS) {
      assert.equal(bench(`${c}=ASGN6-${c}`).includes(`ASGN6-${c}`), false, `assign ${c}`);
    }
    for (const c of BENIGN) {
      assert.match(bench(`${c}=keep6-${c}`), new RegExp(`keep6-${c}`), `benign assign ${c}`);
    }
  });

  it("MariaDB IDENTIFIED VIA plugin USING literal scrubs bench/history/board", () => {
    const cases = [
      ["CREATE USER bob IDENTIFIED VIA ed25519 USING 'W6VIA1'", "W6VIA1"],
      ["GRANT ALL ON app.* TO bob IDENTIFIED VIA pam USING 'W6VIA2'", "W6VIA2"],
      ["CREATE USER bob IDENTIFIED VIA mysql_native_password USING PASSWORD('W6VIA3')", "W6VIA3"],
    ];
    for (const [sql, secret] of cases) assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
    const s = globalThis._concordSTATE.databaseLens;
    if (!s.history.has("cure6-a")) s.history.set("cure6-a", []);
    for (const [sql] of cases) {
      s.history.get("cure6-a").unshift({
        id: "lh6-" + sql.length + "-" + Math.random(), connectionId: connId,
        connectionName: "Main6", sql, durationMs: 1, rowCount: 1, success: true,
        error: null, at: "2026-12-29",
      });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("GRANT SELECT ON app.notes TO bob"), /app\.notes/);
  });

  it("syntax variants scrub through the shared classifier, benign keep", () => {
    const cases = [
      ["requirepass SYN6REDISCONF1", "SYN6REDISCONF1"],
      ["masterauth SYN6MASTERAUTH2", "SYN6MASTERAUTH2"],
      ["SSHPASS=SYN6SSHPASS3 sshpass -e ssh bob@host", "SYN6SSHPASS3"],
      ["plink -ssh bob@host -pw SYN6PLINK4", "SYN6PLINK4"],
      ["ncftp -u bob -p SYN6NCFTP5 ftp.example", "SYN6NCFTP5"],
      ["net use \\\\srv\\share SYN6NETUSE6 /user:bob", "SYN6NETUSE6"],
      ["winexe -U bob%SYN6WINEXE7 //host cmd", "SYN6WINEXE7"],
      ["rar a -pSYN6RAR8 archive.rar file.txt", "SYN6RAR8"],
      ["unrar x -pSYN6UNRAR9 archive.rar", "SYN6UNRAR9"],
      ["jarsigner -keystore ks.jks -storepass SYN6JARSIGN10 app.jar alias", "SYN6JARSIGN10"],
      ['ConvertTo-SecureString "SYN6PSSECURE11" -AsPlainText -Force', "SYN6PSSECURE11"],
      ["PASS SYN6FTPPASS12", "SYN6FTPPASS12"],
      ["a001 LOGIN bob SYN6IMAP13", "SYN6IMAP13"],
      ["/msg NickServ IDENTIFY SYN6NICKSERV14", "SYN6NICKSERV14"],
      ['user = "bob:SYN6CURLCFG15"', "SYN6CURLCFG15"],
      ["bob:$apr1$saltstr$SYN6HTLINE16EXAMPLEEXAMPLE16", "SYN6HTLINE16"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("username=keep6user"), /keep6user/);
    assert.match(bench("net use \\\\srv\\share /user:bob"), /srv/);
    assert.match(bench("ssh-ed25519 AAAAC3NzaC6EXAMPLEPUBLICKEY bob@host"), /AAAAC3NzaC6EXAMPLEPUBLICKEY/);
  });

  it("canonical vendor shapes mask export + bench, public shapes keep", () => {
    const vendors = [
      ["tvly-EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "tvly-EXAMPLE"],
      ["fc-EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "fc-EXAMPLE"],
      ["pa-EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "pa-EXAMPLE"],
      ["jina_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "jina_EXAMPLE"],
      ["figd_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "figd_EXAMPLE"],
      ["sl.EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "sl.EXAMPLE"],
      ["ck_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "ck_EXAMPLE"],
      ["cs_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "cs_EXAMPLE"],
      ["xkeysib-EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "xkeysib-EXAMPLE"],
      ["IGQVJEXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "IGQVJEXAMPLE"],
      ["pina_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "pina_EXAMPLE"],
      ["act.EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "act.EXAMPLE"],
      ["sk.eyJ1IjoiEXAMPLEEXAMPLEEXAMPLE6666", "sk.eyJ1IjoiEXAMPLE"],
      ["CFPAT-EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "CFPAT-EXAMPLE"],
      ["dbtc_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "dbtc_EXAMPLE"],
      ["pnu_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "pnu_EXAMPLE"],
      ["signkey-prod-EXAMPLEEXAMPLEEXAMPLE6666", "signkey-prod-EXAMPLE"],
      ["ATBBEXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "ATBBEXAMPLE"],
      ["EXAMPLEEXAMPLE6666.atlasv1.EXAMPLEEXAMPLEEXAMPLE6666", "atlasv1.EXAMPLE"],
      ["pul-EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "pul-EXAMPLE"],
      ["00DEXAMPLEEXAMPLE66!AQEXAMPLEEXAMPLEEXAMPLE6666", "00DEXAMPLE"],
      ["AQVEXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "AQVEXAMPLE"],
      ["S" + "EXAMPLE".repeat(7) + "EX6666", "SEXAMPLEEXAMPLE"],
      ["edskEXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "edskEXAMPLE"],
      ["ed25519_sk1EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "ed25519_sk1EXAMPLE"],
      ["cqt_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "cqt_EXAMPLE"],
      ["as-EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "as-EXAMPLE"],
      ["ddp_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "ddp_EXAMPLE"],
      ["ek_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "ek_EXAMPLE"],
      ["S=s66:U=EXAMPLE:E=EXAMPLE6666:C=EXAMPLE:P=1:A=en-devtoken:V=2:H=0123456789abcdef6666", "0123456789abcdef6666"],
      ["mct_EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666", "mct_EXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
    assert.match(bench("npub1EXAMPLEEXAMPLEEXAMPLEEXAMPLE6666"), /npub1EXAMPLE/);
    assert.match(bench("G" + "EXAMPLE".repeat(7) + "EX6666"), /GEXAMPLEEXAMPLE/);
    assert.match(bench("edpkEXAMPLEEXAMPLEEXAMPLEEXAMPLE6666"), /edpkEXAMPLE/);
    assert.match(bench("fc_short"), /fc_short/, "short fc- keeps");
    assert.match(bench("as_short"), /as_short/, "short as- keeps");
  });

  it("URL quad/single-slash userinfo + jsessionid scrub, plain keep", () => {
    const cases = [
      ["https:////bob:URL6QUAD1@db.example/app", "URL6QUAD1"],
      ["https:/bob:URL6SINGLE2@db.example/app", "URL6SINGLE2"],
      ["https://db.example/app;jsessionid=URL6JSESSION3", "URL6JSESSION3"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    for (const [q] of cases) {
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault6 WHERE statusCode = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const [, secret] of cases) assert.equal(hist.includes(secret), false, `history ${secret}`);
    assert.match(bench("file:///home/bob/notes6.txt"), /\/home\/bob\/notes6\.txt/);
    assert.match(bench("ftp://ftp.example/pub6"), /ftp:\/\/ftp\.example\/pub6/);
    assert.match(bench("https://x.example/pkg@1.2.6"), /pkg@1\.2\.6/);
    assert.match(bench("ada6@example.com"), /ada6@example\.com/);
  });
});
