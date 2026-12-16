// CC-SBX-11 pins: kill switch, one audit line per run, code SHA only.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runnerPolicy, codeSha, auditLine, writeAuditLine, acceptDeviceRun, KILL_SWITCH_ENV, KILL_REASON_ENV } from "../../lib/concord-code/runner-policy.js";

const AUDIT_DDL = `CREATE TABLE audit_log (id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, category TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT, ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT, method TEXT, status_code INTEGER, details TEXT)`;
const db = () => { const d = new Database(":memory:"); d.exec(AUDIT_DDL); return d; };
const CODE = "export const add = (a, b) => a + b;\n// SECRET_TOKEN=abc123 in a comment\n";
const run = (over = {}) => ({ userId: "u1", ticketId: "FIX-9", language: "TypeScript", outcome: "passed", deviceMs: 812.4, codeSha: codeSha(CODE), ...over });

describe("runnerPolicy (kill switch)", () => {
  test("open to everyone by default", () => {
    assert.deepEqual(runnerPolicy({}), { enabled: true, label: "ran on your device", reason: null });
    assert.equal(runnerPolicy({ [KILL_SWITCH_ENV]: "0" }).enabled, true);
    assert.equal(runnerPolicy({ [KILL_SWITCH_ENV]: "" }).enabled, true);
  });
  test("the switch turns it off, with a plain reason (custom reason sanitised)", () => {
    for (const v of ["1", "true", "YES", " on "]) assert.equal(runnerPolicy({ [KILL_SWITCH_ENV]: v }).enabled, false, v);
    assert.match(runnerPolicy({ [KILL_SWITCH_ENV]: "1" }).reason, /switched off/);
    assert.equal(runnerPolicy({ [KILL_SWITCH_ENV]: "1", [KILL_REASON_ENV]: "Paused\nfor a fix" }).reason, "Paused for a fix");
  });
  test("the label never says sandbox or server", () => {
    for (const env of [{}, { [KILL_SWITCH_ENV]: "1" }]) assert.doesNotMatch(JSON.stringify(runnerPolicy(env)), /sandbox|server|secure/i);
  });
});

describe("audit line", () => {
  test("carries the code SHA only, never the code", () => {
    const d = db();
    const r = acceptDeviceRun(d, run(), {});
    assert.equal(r.ok, true);
    const rows = d.prepare("SELECT * FROM audit_log").all();
    assert.equal(rows.length, 1, "exactly one line per run");
    assert.equal(rows[0].category, "concord_code");
    assert.equal(rows[0].action, "device_run");
    assert.equal(rows[0].user_id, "u1");
    const details = JSON.parse(rows[0].details);
    assert.deepEqual(details, { codeSha: codeSha(CODE), ticketId: "FIX-9", language: "typescript", outcome: "passed", deviceMs: 812, execution: "DEVICE_EXECUTED", attestedBy: "client", refusedReason: null });
    const all = JSON.stringify(rows);
    assert.doesNotMatch(all, /SECRET_TOKEN|abc123|add = /);
  });
  test("refuses inputs that carry code or output", () => {
    for (const k of ["code", "source", "patch", "testCode", "stdout", "stderr", "output"]) {
      assert.throws(() => auditLine(run({ [k]: CODE })), new RegExp(`refuses '${k}'`));
    }
    assert.throws(() => auditLine(run({ codeSha: "not-a-sha" })), /sha256/);
  });
  test("unknown outcomes and odd languages are normalised, not passed through", () => {
    const l = auditLine(run({ outcome: "EXECUTED", language: "<script>" }));
    assert.equal(l.details.outcome, "refused");
    assert.equal(l.details.language, "unknown");
    assert.equal(l.details.execution, "DEVICE_EXECUTED");
  });
  test("CRLF and LF code hash the same", () => {
    assert.equal(codeSha("a\r\nb\n"), codeSha("a\nb\n"));
    assert.notEqual(codeSha("a\nb\n"), codeSha("a\nb"));
  });
});

describe("acceptDeviceRun with the switch on", () => {
  test("refuses the result and still writes one audit line saying so", () => {
    const d = db();
    const r = acceptDeviceRun(d, run(), { [KILL_SWITCH_ENV]: "1" });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "runner_disabled");
    const rows = d.prepare("SELECT details FROM audit_log").all().map((x) => JSON.parse(x.details));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].outcome, "refused");
    assert.equal(rows[0].refusedReason, "runner_disabled");
  });
  test("works against the real audit_log schema from migration 001", async () => {
    const d = new Database(":memory:");
    const m = await import("../../migrations/001_core_tables.js");
    (m.up || m.default?.up || m.default)(d);
    d.pragma("foreign_keys = ON");
    d.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES ('u1', 'u1', 'u1@example.invalid', 'x', '2026-01-01')").run();
    const id = writeAuditLine(d, auditLine(run()));
    assert.match(id, /^ccaud_/);
    assert.equal(d.prepare("SELECT COUNT(*) n FROM audit_log WHERE category = 'concord_code' AND user_id = 'u1'").get().n, 1);
    assert.throws(() => writeAuditLine(d, auditLine(run({ userId: "ghost" }))), /FOREIGN KEY/, "the user must exist, as in production");
  });
});
