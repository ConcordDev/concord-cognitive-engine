// CC-RV-03 pins: each recipe kind against fixtures; deferred kinds never pass;
// applyStatus only promotes FIXED_PENDING_VERIFY → VERIFIED.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { validateRecipe, classify, applyStatus, VERDICT, DEFERRED_KINDS } from "../../lib/concord-code/reverify.js";

const dev = (over) => ({ execution: "DEVICE_EXECUTED", ran: true, timedOut: false, ...over });
const tests = (...t) => dev({ tests: t });

describe("test-id recipes", () => {
  const r = { kind: "test-id", file: "src/cart.test.ts", testId: "cart › applies qty" };
  test("passed → FIXED, failed → STILL_FAILING, labelled as a device run", () => {
    assert.deepEqual(classify(r, tests({ file: r.file, name: r.testId, ok: true }, { file: r.file, name: "other", ok: false })), { verdict: "FIXED", reason: "test_passed", label: "ran on your device" });
    assert.equal(classify(r, tests({ file: r.file, name: r.testId, ok: false })).verdict, VERDICT.STILL_FAILING);
  });
  test("missing, ambiguous, skipped or same name in another file → NEEDS_HUMAN", () => {
    assert.equal(classify(r, tests({ file: "src/other.test.ts", name: r.testId, ok: true })).reason, "test_not_found");
    assert.equal(classify(r, tests({ file: r.file, name: r.testId, ok: true }, { file: r.file, name: r.testId, ok: false })).reason, "test_id_ambiguous");
    assert.equal(classify(r, tests({ file: r.file, name: r.testId, ok: true, skipped: true })).reason, "test_skipped");
    assert.equal(classify(r, dev({})).reason, "no_test_results");
  });
});

describe("cli recipes", () => {
  test("exit code and stdout equals / contains", () => {
    const eq = { kind: "cli", file: "report.py", stdout: { equals: "mean=3.0" } };
    assert.equal(classify(eq, dev({ exitCode: 0, stdout: "mean=3.0\r\n" })).verdict, VERDICT.FIXED, "CRLF and trailing newlines ignored");
    assert.deepEqual(classify(eq, dev({ exitCode: 0, stdout: "mean=2.5\n" })), { verdict: "STILL_FAILING", reason: "stdout_differs", label: "ran on your device" });
    assert.equal(classify(eq, dev({ exitCode: 1, stdout: "mean=3.0\n" })).reason, "exit_code_differs");
    const co = { kind: "cli", file: "main.js", exitCode: 2, stdout: { contains: "usage:" } };
    assert.equal(classify(co, dev({ exitCode: 2, stdout: "error\nusage: main <file>\n" })).verdict, VERDICT.FIXED);
    assert.equal(classify({ kind: "cli", file: "a.js" }, dev({ exitCode: 0, stdout: "" })).verdict, VERDICT.FIXED, "default expectation: exit 0");
  });
  test("regex expectations are refused (no ReDoS on member input)", () => {
    assert.equal(validateRecipe({ kind: "cli", file: "a.js", stdout: { regex: "(a+)+$" } }).reason, "bad_stdout_expectation");
    assert.equal(validateRecipe({ kind: "cli", file: "a.js", stdout: { equals: "x", contains: "y" } }).reason, "bad_stdout_expectation");
    assert.equal(validateRecipe({ kind: "cli", file: "a.js", exitCode: 256 }).reason, "bad_exit_code");
    assert.equal(classify({ kind: "cli", file: "a.js", stdout: { regex: "x" } }, dev({ exitCode: 0, stdout: "x" })).verdict, VERDICT.NEEDS_HUMAN);
  });
  test("missing exit code or oversize stdout → NEEDS_HUMAN", () => {
    assert.equal(classify({ kind: "cli", file: "a.js" }, dev({ stdout: "" })).reason, "no_exit_code");
    assert.equal(classify({ kind: "cli", file: "a.js" }, dev({ exitCode: 0, stdout: "x".repeat(256 * 1024 + 1) })).reason, "no_stdout");
  });
});

describe("deferred kinds and unclean evidence", () => {
  test("http, playwright and dom never pass, whatever the result says", () => {
    for (const kind of Object.keys(DEFERRED_KINDS)) {
      const c = classify({ kind, url: "/", expect: 200 }, dev({ exitCode: 0, stdout: "", tests: [] }));
      assert.equal(c.verdict, VERDICT.NEEDS_HUMAN, kind);
      assert.equal(c.reason, "not_on_device_v1");
      assert.match(c.note, /cannot|has not shipped/);
    }
    assert.match(DEFERRED_KINDS.dom, /jsdom \(not a real browser\)/);
  });
  test("not executed on device, forged execution, or timed out → NEEDS_HUMAN", () => {
    const r = { kind: "cli", file: "a.js" };
    assert.equal(classify(r, null).reason, "not_executed");
    assert.equal(classify(r, { execution: "EXECUTED", ran: true, exitCode: 0, stdout: "" }).reason, "not_executed");
    assert.equal(classify(r, dev({ ran: false, exitCode: 0, stdout: "" })).reason, "not_executed");
    assert.equal(classify(r, dev({ timedOut: true, exitCode: 0, stdout: "" })).reason, "timed_out");
    assert.equal(classify({ kind: "shell", cmd: "rm -rf /" }, dev({})).reason, "invalid_recipe:unknown_kind");
  });
});

describe("applyStatus", () => {
  const FIXED = { verdict: "FIXED", reason: "test_passed" };
  test("only FIXED_PENDING_VERIFY + FIXED becomes VERIFIED", () => {
    assert.deepEqual(applyStatus("FIXED_PENDING_VERIFY", FIXED), { status: "VERIFIED", changed: true, why: "test_passed" });
    for (const s of ["OPEN", "REOPENED", "NEEDS_HUMAN", "VERIFIED", "IN_PROGRESS", undefined]) {
      assert.equal(applyStatus(s, FIXED).changed, false, String(s));
      assert.equal(applyStatus(s, FIXED).status, s);
    }
  });
  test("STILL_FAILING and NEEDS_HUMAN never change the status (no reopen here)", () => {
    for (const v of [{ verdict: "STILL_FAILING" }, { verdict: "NEEDS_HUMAN" }, null]) {
      const r = applyStatus("FIXED_PENDING_VERIFY", v);
      assert.equal(r.status, "FIXED_PENDING_VERIFY");
      assert.equal(r.changed, false);
    }
  });
});
