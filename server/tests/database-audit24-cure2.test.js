// Database AUDIT-24 pass-2 cure pins: structural shared scrub /
// classifier — WHERE IN/BETWEEN/function-wrapped literals,
// credential-code labels (otp/pin/verification/reset), CLI-space /
// INSERT-VALUES / CSV / mysql -p / curl -u / prose syntax, vendor
// full-body masking, empty-user URL passwords. Benign controls
// (zipCode, codeReview, pincode, tokenCount, author) stay clean.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerDatabaseActions from "../domains/database.js";

const handlers = new Map();
registerDatabaseActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`database.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "cure2-a" } };
let connId;
const bench = (query) => JSON.stringify(run("queryOptimize", A, { input: { query } }));

describe("AUDIT-24 pass2 cure", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map([["d1", { id: "d1", title: "T", tier: "x", tags: [] }]]) };
    delete process.env.CONCORD_DB_REMOTE_DIAL;
    connId = run("connection-create", A, { name: "Main", engine: "in-memory", readOnly: false }).result.connection.id;
    const cols = ["id", "otpCode", "pinCode", "verificationCode", "resetCode", "totpSecret", "mfaCode", "passcode", "authCode", "zipCode", "codeReview", "pincode", "tokenCount", "author", "note"];
    const dsId = run("dataset-create", A, {
      connectionId: connId, name: "codes",
      columns: cols.map((c) => ({ name: c, type: c === "id" || c === "tokenCount" ? "integer" : "text" })),
    }).result.dataset.id;
    const vals = { id: 1, tokenCount: 42, zipCode: "ZIPKEEP", codeReview: "REVIEWKEEP", pincode: "AREAKEEP", author: "Ada TEST", note: "plain note" };
    for (const c of cols) if (!(c in vals)) vals[c] = "VAL-" + c.toUpperCase();
    run("row-insert", A, { connectionId: connId, datasetId: dsId, values: vals });
  });

  it("credential-code labels mask in card-index + query export, benign code labels keep", () => {
    const ex = run("cardindex-export", A).result.content;
    for (const c of ["otpCode", "pinCode", "verificationCode", "resetCode", "totpSecret", "mfaCode", "passcode", "authCode"]) {
      assert.equal(ex.includes("VAL-" + c.toUpperCase()), false, `export ${c}`);
    }
    for (const keep of ["ZIPKEEP", "REVIEWKEEP", "AREAKEEP", "Ada TEST", "plain note"]) {
      assert.match(ex, new RegExp(keep), `export keeps ${keep}`);
    }
    assert.match(ex, /42/, "tokenCount metadata exports");
    const cols = ["otp", "pin", "otp_code", "verification_code", "reset-code", "totp", "mfa", "zipCode", "codeReview", "pincode", "tokenCount"];
    const row = Object.fromEntries(cols.map((c) => [c, "V_" + c]));
    row.zipCode = "ZIPKEEP"; row.codeReview = "REVIEWKEEP"; row.pincode = "AREAKEEP"; row.tokenCount = 42;
    for (const format of ["csv", "json"]) {
      const qe = run("query-export", A, { columns: cols, rows: [row], format }).result.content;
      for (const c of cols.slice(0, 7)) assert.equal(qe.includes("V_" + c), false, `${format} ${c}`);
      assert.match(qe, /ZIPKEEP/); assert.match(qe, /REVIEWKEEP/);
      assert.match(qe, /AREAKEEP/); assert.match(qe, /42/);
    }
  });

  it("WHERE IN / BETWEEN / function-wrapped sensitive literals scrub history/board/bench", () => {
    const sqls = [
      "SELECT * FROM codes WHERE otpCode IN ('INAA1','INAA2')",
      "SELECT * FROM codes WHERE refreshToken NOT IN ('INBB1', 'INBB2')",
      "SELECT * FROM codes WHERE pinCode BETWEEN 'BETCC1' AND 'BETCC2'",
      "SELECT * FROM codes WHERE LOWER(otpCode) = 'FUNCDD1'",
      "SELECT * FROM codes WHERE TRIM(LOWER(masterPassword)) LIKE 'FUNCEE1'",
      "SELECT * FROM codes WHERE LOWER(pinCode) BETWEEN 'BETFF1' AND 'BETFF2'",
      "SELECT * FROM codes WHERE LOWER(verificationCode) IN ('INGG1')",
      "SELECT * FROM codes WHERE 'REVHH1' = resetCode",
      "SELECT * FROM codes WHERE note IN ('keepme1','keepme2')",
      "SELECT * FROM codes WHERE zipCode BETWEEN '10001' AND '10002'",
    ];
    for (const sql of sqls) run("query-run", A, { connectionId: connId, sql });
    const hist = JSON.stringify(run("query-history", A, { limit: 50 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const secret of ["INAA1", "INAA2", "INBB1", "INBB2", "BETCC1", "BETCC2", "FUNCDD1", "FUNCEE1", "BETFF1", "BETFF2", "INGG1", "REVHH1"]) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
    assert.doesNotMatch(bench("SELECT * FROM t WHERE refreshToken IN ('BENCHINAA')"), /BENCHINAA/);
    assert.doesNotMatch(bench("SELECT * FROM t WHERE pinCode BETWEEN 'BENCHBET1' AND 'BENCHBET2'"), /BENCHBET/);
    assert.doesNotMatch(bench("SELECT * FROM t WHERE LOWER(masterPassword) = 'BENCHFUNC1'"), /BENCHFUNC1/);
    assert.match(bench("SELECT * FROM t WHERE note IN ('keepme1')"), /keepme1/, "benign IN keeps");
  });

  it("syntax variants scrub: CLI space, INSERT VALUES, CSV, mysql -p, curl -u, prose is", () => {
    const cases = [
      ["--password CLIPWAA", /CLIPWAA/],
      ["--api-key CLIKEYBB", /CLIKEYBB/],
      ["--token=CLITOKCC", /CLITOKCC/],
      ["run --otp CLIIOTPDD --verbose", /CLIIOTPDD/],
      ["INSERT INTO t (id, password, note) VALUES (1, 'INSPWEE', 'keepnote'), (2, 'INSPWFF', 'keep2')", /INSPWEE|INSPWFF/],
      ["REPLACE INTO t (otpCode, note) VALUES ('INSOTPGG', 'keep3')", /INSOTPGG/],
      ["password,note\nCSVPWHH,hello\nCSVPWII,world", /CSVPWHH|CSVPWII/],
      ["id,otpCode,note\n1,CSVOTPJJ,hello", /CSVOTPJJ/],
      ["mysql -pMYSQLPWKK -u root", /MYSQLPWKK/],
      ["mysql -u root -p MYSQLPWLL", /MYSQLPWLL/],
      ["curl -u admin:CURLPWMM https://x.example", /CURLPWMM/],
      ["curl --user admin:CURLPWNN https://x.example", /CURLPWNN/],
      ["password is PROSEPWOO", /PROSEPWOO/],
      ["the api key is PROSEKEYPP.", /PROSEKEYPP/],
      ["otpCode=ASSIGNOTPQQ", /ASSIGNOTPQQ/],
      ["pin: ASSIGNPINRR", /ASSIGNPINRR/],
    ];
    for (const [q, re] of cases) assert.doesNotMatch(bench(q), re, q);
    // benign controls survive the same syntax pass
    assert.match(bench("--note hello"), /hello/);
    assert.match(bench("INSERT INTO t (id, note) VALUES (1, 'keepnote')"), /keepnote/);
    assert.match(bench("zipCode,note\n10001,hello"), /10001/);
    assert.match(bench("mysql -u root"), /root/);
    assert.match(bench("curl -u admin https://x.example"), /admin/);
    assert.match(bench("note is hello"), /hello/);
    // history/board carry the same scrub
    run("query-run", A, { connectionId: connId, sql: "SELECT * FROM codes WHERE note = '--password HISTCLISS'" });
    run("query-run", A, { connectionId: connId, sql: "SELECT * FROM codes WHERE note = 'redis://:HISTREDISTT@cache.example:6379'" });
    const hist = JSON.stringify(run("query-history", A, { limit: 50 }));
    const board = JSON.stringify(run("cardindex-board", A));
    for (const secret of ["HISTCLISS", "HISTREDISTT"]) {
      assert.equal(hist.includes(secret), false, `history ${secret}`);
      assert.equal(board.includes(secret), false, `board ${secret}`);
    }
  });

  it("vendor patterns consume the full body and cover rk/shpat/sq0 shapes", () => {
    const vendors = [
      "sk_live_EXAMPLEEXAMPLE1234", "sk_test_EXAMPLEEXAMPLE1234",
      "rk_live_EXAMPLEEXAMPLE1234", "rk_test_EXAMPLEEXAMPLE1234",
      // pk_live_/pk_test_ are publishable by design and keep
      // (AUDIT-24 pass 7 ruling supersedes the pass-2 pin).
      "whsec_EXAMPLEEXAMPLE1234", "shpat_EXAMPLEEXAMPLE123456",
      "sq0atp-EXAMPLEEXAMPLE1234", "sq0csp-EXAMPLEEXAMPLE1234",
    ];
    const qv = run("query-export", A, { columns: ["note"], rows: vendors.map((v) => ({ note: v })), format: "csv" }).result.content;
    for (const v of vendors) {
      assert.equal(qv.includes(v), false, `export ${v.slice(0, 12)}`);
      assert.equal(qv.includes("EXAMPLEEXAMPLE"), false, "no vendor body tail survives");
      assert.doesNotMatch(bench(v), /EXAMPLEEXAMPLE/, `bench ${v.slice(0, 12)}`);
    }
    assert.match(bench("pk_live_EXAMPLEEXAMPLE1234"), /pk_live_EXAMPLE/);
    assert.match(bench("pk_test_EXAMPLEEXAMPLE1234"), /pk_test_EXAMPLE/);
  });

  it("queryOptimize refuses non-object input instead of empty-query message", () => {
    for (const input of ["SELECT 1", 123, ["SELECT 1"], true]) {
      const r = run("queryOptimize", A, { input });
      assert.equal(r.ok, false, JSON.stringify(input));
    }
  });

  it("empty-user URL passwords scrub, user URLs keep scrubbing", () => {
    for (const [q, re] of [
      ["redis://:REDISPWAA@cache.example:6379", /REDISPWAA/],
      ["amqp://:AMQPPWBB@mq.example/vhost", /AMQPPWBB/],
      ["mongodb+srv://user:MONGOPWCC@db.example/x", /MONGOPWCC/],
      ["postgres://:PGPWDD@db.example/x", /PGPWDD/],
    ]) assert.doesNotMatch(bench(q), re, q);
    assert.match(bench("https://example.com/path"), /example\.com/, "plain URL keeps");
  });
});
