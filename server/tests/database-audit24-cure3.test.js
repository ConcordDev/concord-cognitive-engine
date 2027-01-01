// Database AUDIT-24 pass-3 cure pins: structural shared scrub /
// classifier — plural stemming + abbreviation labels, WHERE
// dialect grammar (cast/collate/bracket/N-E literals/concat/
// DISTINCT/SIMILAR/escaped/IN variants/reversed), syntax variants
// (escaped JSON, XML, sshpass/docker/netrc/aws/COPY/single-col
// CSV/prose colon/fullwidth/zero-width/multipart/DSN), bare
// hash/key-block/vendor shapes, protocol-relative + no-scheme
// URL userinfo. Benign controls stay clean.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure3-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

describe("AUDIT-24 pass3 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    connId = run("connection-create", A, { name: "Main3", engine: "in-memory", readOnly: false }).result.connection.id;
    const sens = ["passwords", "apiKeys", "accessTokens", "backupCodes", "verificationCodes",
      "resetCodes", "secretKeys", "privateKeys", "creds", "apiCreds", "dbPass", "passHash",
      "authz", "smsCode", "emailCode", "recoveryKey", "seedPhrase", "bearer", "csrf",
      "securityQuestion", "keystore", "privateSeed", "otpCodes", "pinCodes"];
    const benign = ["zipCode", "codeReview", "pincode", "spinning", "pinboard", "author",
      "publicKey", "tokenCount", "monkey", "keyboard", "note"];
    const cols = ["id", ...sens, ...benign];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "vault3",
      columns: cols.map((c) => ({ name: c, type: c === "id" || c === "tokenCount" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1, tokenCount: 42, zipCode: "12601", codeReview: "looks good",
      pincode: "411001", spinning: "yarn", pinboard: "cork", author: "Ada TEST",
      publicKey: "ssh-rsa AAAAB3TEST", monkey: "banana", keyboard: "qwerty", note: "plain note" };
    for (const c of sens) vals[c] = "VAL-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("plural-stemmed + abbreviation labels mask export, benign controls keep", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of ["passwords", "apiKeys", "accessTokens", "backupCodes", "verificationCodes",
      "resetCodes", "secretKeys", "privateKeys", "creds", "apiCreds", "dbPass", "passHash",
      "authz", "smsCode", "emailCode", "recoveryKey", "seedPhrase", "bearer", "csrf",
      "securityQuestion", "keystore", "privateSeed", "otpCodes", "pinCodes"]) {
      assert.equal(ex.includes("VAL-" + c.toUpperCase()), false, `export ${c}`);
    }
    for (const keep of ["12601", "looks good", "411001", "yarn", "cork", "Ada TEST",
      "banana", "qwerty", "plain note"]) assert.match(ex, new RegExp(keep), `keeps ${keep}`);
    assert.match(ex, /42/, "tokenCount metadata exports");
    const cols = ["passwords", "apiKeys", "backupCodes", "creds", "dbPass", "smsCode", "author"];
    const row = Object.fromEntries(cols.map((c) => [c, "V_" + c]));
    row.author = "Ada TEST";
    const qe = run("query-export", A, { columns: cols, rows: [row], format: "csv" }).result.content;
    for (const c of cols.slice(0, 6)) assert.equal(qe.includes("V_" + c), false, `query-export ${c}`);
    assert.match(qe, /Ada TEST/);
    for (const c of ["passwords", "apiKeys", "accessTokens", "backupCodes", "creds", "apiCreds",
      "dbPass", "passHash", "authz", "smsCode", "emailCode", "recoveryKey", "seedPhrase",
      "csrf", "securityQuestion", "keystore"]) {
      assert.doesNotMatch(bench(`${c}=ASGN-${c}`), new RegExp(`ASGN-${c}`), `assign ${c}`);
    }
    for (const c of ["zipCode", "codeReview", "pincode", "author"]) {
      assert.match(bench(`${c}=keep-${c}`), new RegExp(`keep-${c}`), `benign assign ${c}`);
    }
  });

  it("WHERE dialect grammar scrubs bench/history/board, benign WHERE keeps", () => {
    const cases = [
      ["SELECT * FROM t WHERE password::text = 'WCAST1'", "WCAST1"],
      ["SELECT * FROM t WHERE password COLLATE utf8_bin = 'WCOL2'", "WCOL2"],
      ["SELECT * FROM t WHERE [password] = 'WBRK3'", "WBRK3"],
      ["SELECT * FROM t WHERE password = N'WNPRE4'", "WNPRE4"],
      ["SELECT * FROM t WHERE password = E'WEPRE5'", "WEPRE5"],
      ["SELECT * FROM t WHERE password = 'WCAT6' || 'WCAT7'", "WCAT7"],
      ["SELECT * FROM t WHERE password IS DISTINCT FROM 'WDIST8'", "WDIST8"],
      ["SELECT * FROM t WHERE password SIMILAR TO 'WSIM9'", "WSIM9"],
      ["SELECT * FROM t WHERE password = 'it''s WESC10'", "WESC10"],
      ["SELECT * FROM t WHERE password IN (('WNEST11'))", "WNEST11"],
      ["SELECT * FROM t WHERE password IN (LOWER('WFUNC12'))", "WFUNC12"],
      ["SELECT * FROM t WHERE 'WREV13' IN (password)", "WREV13"],
    ];
    for (const [sql, secret] of cases) {
      assert.equal(bench(sql).includes(secret), false, `bench ${sql}`);
      run("query-run", A, { connectionId: connId, sql: sql.replace("FROM t", "FROM vault3") });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const [, secret] of cases) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.match(bench("SELECT * FROM t WHERE note = 'hello-note'"), /hello-note/);
    assert.match(bench("SELECT * FROM t WHERE status IN ('open','closed')"), /open/);
    assert.match(bench("SELECT * FROM t WHERE note::text = 'keep-cast'"), /keep-cast/);
  });

  it("syntax variants scrub through the shared classifier", () => {
    const cases = [
      [String.raw`{\"password\": \"SYNESC1\"}`, "SYNESC1"],
      ['<password value="SYNXML2"/>', "SYNXML2"],
      ["sshpass -p SYNSSH3 ssh host.example", "SYNSSH3"],
      ["docker login -p SYNDOCK4 -u bob", "SYNDOCK4"],
      ["machine x.example login bob password SYNNET5", "SYNNET5"],
      ["aws configure set aws_secret_access_key SYNAWS6", "SYNAWS6"],
      ["COPY t(password) FROM stdin;\nSYNCOPY7", "SYNCOPY7"],
      ["password\nSYNCSV8", "SYNCSV8"],
      ["my password is: SYNPRO9", "SYNPRO9"],
      ["password＝SYNFW10", "SYNFW10"],
      ["pass\u200bword=SYNZW11", "SYNZW11"],
      ['Content-Disposition: form-data; name="password"\n\nSYNMP12', "SYNMP12"],
      ["bob:SYNDSN13@tcp(db.example:3306)/app", "SYNDSN13"],
    ];
    for (const [q, secret] of cases) assert.equal(bench(q).includes(secret), false, q);
    assert.match(bench("note,status\nhello,open"), /hello/, "benign csv keeps");
    assert.match(bench("note\nhello-single"), /hello-single/, "benign single-col keeps");
    assert.match(bench('<note value="keep-xml"/>'), /keep-xml/, "benign xml keeps");
  });

  it("bare hash / key-block / vendor shapes mask export + bench", () => {
    const vendors = [
      ["$2b$12$EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMP", "EXAMPLEEXAMPLEEXAMPLEEXAMPLE"],
      ["$argon2id$v=19$m=65536,t=3,p=4$EXAMPLESALT3$EXAMPLEHASH3", "EXAMPLEHASH3"],
      ["$6$rounds=5000$examplesalt$EXAMPLEHASHVALUE3", "EXAMPLEHASHVALUE3"],
      ["AGE-SECRET-KEY-1EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEX", "AGE-SECRET-KEY-1EXAMPLE"],
      ["-----BEGIN PGP PRIVATE KEY BLOCK-----\nEXAMPLEPGP3\n-----END PGP PRIVATE KEY BLOCK-----", "EXAMPLEPGP3"],
      ["https://hooks.slack.com/services/TEXAMPLE3/BEXAMPLE3/EXAMPLESECRET3", "EXAMPLESECRET3"],
      ["123456789:AAEXAMPLEEXAMPLEEXAMPLEEXAMPLE33", "AAEXAMPLEEXAMPLE"],
      ["secret_EXAMPLEEXAMPLEEXAMPLEEXAMPLE3333", "secret_EXAMPLE"],
      ["lin_api_EXAMPLEEXAMPLEEXAMPLE33", "lin_api_EXAMPLE"],
    ];
    const qv = run("query-export", A, {
      columns: ["note"], rows: vendors.map(([v]) => ({ note: v })), format: "csv",
    }).result.content;
    for (const [v, marker] of vendors) {
      assert.equal(qv.includes(marker), false, `export ${marker}`);
      assert.equal(bench(v).includes(marker), false, `bench ${marker}`);
    }
  });

  it("protocol-relative + no-scheme URL userinfo scrubs, email/host keep", () => {
    for (const [q, secret] of [
      ["//bob:URLPR1@db.example/app", "URLPR1"],
      ["bob:URLNS2@db.example/app", "URLNS2"],
    ]) {
      assert.equal(bench(q).includes(secret), false, q);
      run("query-run", A, { connectionId: connId, sql: `SELECT * FROM vault3 WHERE zipCode = '${q}'` });
    }
    const hist = JSON.stringify(run("query-history", A, { limit: 100 }));
    for (const secret of ["URLPR1", "URLNS2"]) assert.equal(hist.includes(secret), false, `history ${secret}`);
    assert.match(bench("https://x.example/docs/guide"), /x\.example\/docs\/guide/);
    assert.match(bench("mail bob@db.example today"), /bob@db\.example/, "plain email keeps");
    assert.match(bench("//cdn.example/lib.js"), /cdn\.example/, "protocol-relative host keeps");
  });
});
