// CC-PL-12 pins: the gate per change. The label is never EXECUTED (only
// DEVICE_EXECUTED, and only with a device receipt whose pin held); a user's
// eslint config is never read or imported on the host (spy + marker).
import { test, describe, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gateChange, withDeviceReceipt, lintFile, LABEL, EXECUTION, LINT_RULES } from "../../lib/concord-code/gates.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const cart = { path: "src/cart/total.ts", content: "export function cartTotal(xs: { price: number; qty: number }[]): number {\n  return xs.reduce((s, x) => s + x.price * x.qty, 0);\n}\n" };
const pin = { path: "src/cart/total.pin.test.ts", content: "import { cartTotal } from \"./total\";\nimport { test } from \"node:test\";\ntest(\"qty\", () => { if (cartTotal([{ price: 2, qty: 3 }]) !== 6) throw new Error(\"no\"); });\n" };
const legs = (pf, ff, total = 2) => ({ pristine: { ran: true, total, passed: total - pf, failed: pf }, fixed: { ran: true, total, passed: total - ff, failed: ff } });

describe("gateChange", () => {
  test("a clean TS change with its pin is TYPECHECKED, NOT EXECUTED", () => {
    const g = gateChange({ changed: [cart, pin], pinPath: pin.path });
    assert.equal(g.ok, true, JSON.stringify(g.checks.typecheck.errors));
    assert.equal(g.label, LABEL.TYPECHECKED);
    assert.equal(g.label, "TYPECHECKED, NOT EXECUTED");
    assert.equal(g.execution, EXECUTION.NOT_EXECUTED);
    assert.deepEqual(g.checks.typecheck.checked, [cart.path, pin.path]);
    assert.equal(g.checks.typecheck.unresolvedImports, 1, "node:test is not in the change set: counted, not called an error");
  });

  test("a type error fails the gate with the real TypeScript diagnostic", () => {
    const bad = { path: cart.path, content: "export const n: number = \"six\";\n" };
    const g = gateChange({ changed: [bad, pin], pinPath: pin.path });
    assert.equal(g.ok, false);
    assert.equal(g.label, LABEL.FAILED);
    assert.match(g.checks.typecheck.errors[0].message, /not assignable to type 'number'/);
    assert.equal(g.checks.typecheck.errors[0].rule, "ts(2322)");
  });

  test("context files resolve imports; a wrong call across files is caught", () => {
    const caller = { path: "src/cart/use.ts", content: "import { cartTotal } from \"./total\";\nexport const t: string = cartTotal([]);\n" };
    const g = gateChange({ changed: [caller, pin], context: [cart], pinPath: pin.path });
    assert.equal(g.ok, false);
    assert.ok(g.checks.typecheck.errors.some((e) => e.path === caller.path && /not assignable to type 'string'/.test(e.message)));
  });

  test("no pin, or the wrong pin path, fails the gate", () => {
    assert.equal(gateChange({ changed: [cart], pinPath: pin.path }).checks.pin.reason, "pin_missing");
    assert.equal(gateChange({ changed: [cart] }).checks.pin.reason, "no_test_file");
    assert.equal(gateChange({ changed: [cart, pin] }).checks.pin.ok, true, "without a pinPath any test file counts");
  });

  test("Python is NOT CHECKED on the host, and says so", () => {
    const g = gateChange({ changed: [{ path: "report.py", content: "def mean(xs):\n    return sum(xs) / len(xs)\n" }, { path: "test_report.py", content: "from report import mean\n" }] });
    assert.equal(g.ok, true);
    assert.equal(g.label, LABEL.NOT_CHECKED);
    assert.deepEqual(g.checks.typecheck.notChecked.map((n) => n.why), ["no_host_checker_for_this_language", "no_host_checker_for_this_language"]);
  });
});

describe("the fixed Concord lint ruleset", () => {
  const rulesHit = (p, src, o) => lintFile(p, src, o).problems.map((x) => x.rule);
  test("each rule fires on its case and not on a near miss", () => {
    assert.deepEqual(rulesHit("a.js", "debugger;\n"), ["no-debugger"]);
    assert.deepEqual(rulesHit("a.js", "eval('1');\nglobalThis.eval('2');\n"), ["no-eval", "no-eval"]);
    assert.deepEqual(rulesHit("a.js", "new Function('return 1');\nFunction('x');\n"), ["no-new-function", "no-new-function"]);
    assert.deepEqual(rulesHit("a.test.js", "describe.only('x', () => {});\nit.only('y', () => {});\nfit('z');\n"), ["no-focused-tests", "no-focused-tests", "no-focused-tests"]);
    assert.deepEqual(rulesHit("a.pin.test.js", "test.skip('p', () => {});\n", { isPin: true }), ["no-skipped-pin"]);
    assert.deepEqual(rulesHit("a.test.js", "test.skip('p', () => {});\n"), [], "skip is only refused in the pin");
    assert.deepEqual(rulesHit("a.py", "<<<<<<< HEAD\nx = 1\n=======\nx = 2\n>>>>>>> fix\n"), ["no-conflict-markers", "no-conflict-markers", "no-conflict-markers"]);
    assert.deepEqual(rulesHit("a.js", "const evaluation = 1; const o = { only: 1 }; o.only; // debugger\n"), []);
    assert.deepEqual([...LINT_RULES].sort(), ["no-conflict-markers", "no-debugger", "no-eval", "no-focused-tests", "no-new-function", "no-skipped-pin"]);
  });

  test("a lint problem fails the gate", () => {
    const g = gateChange({ changed: [{ ...cart, content: cart.content + "debugger;\n" }, pin], pinPath: pin.path });
    assert.equal(g.ok, false);
    assert.deepEqual(g.checks.lint.problems.map((p) => p.rule), ["no-debugger"]);
  });
});

describe("a user's eslint config is never imported on the host", () => {
  test("spy: no eslint config is read, no marker is written, nothing from the repo is loaded", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-gate-"));
    const marker = path.join(dir, "CONFIG_RAN");
    const evil = `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(marker)}, "x"); globalThis.__ccEslintConfigRan = true; export default [];\n`;
    for (const n of ["eslint.config.js", "eslint.config.mjs", ".eslintrc.js", ".eslintrc.cjs"]) fs.writeFileSync(path.join(dir, n), evil);
    const cwd = process.cwd();
    const reads = [];
    const spy = mock.method(fs, "readFileSync", function (p, ...rest) { reads.push(String(p)); return spy.mock.original.call(this, p, ...rest); });
    try {
      process.chdir(dir);
      const g = gateChange({ changed: [cart, pin, { path: "eslint.config.js", content: evil }, { path: ".eslintrc.cjs", content: "module.exports = (globalThis.__ccEslintConfigRan = true, {});" }], pinPath: pin.path });
      assert.equal(typeof g.ok, "boolean");
    } finally {
      process.chdir(cwd);
      spy.mock.restore();
    }
    try {
      assert.equal(fs.existsSync(marker), false, "the config never ran");
      assert.equal(globalThis.__ccEslintConfigRan, undefined);
      assert.ok(reads.some((p) => /lib\.[\w.]*d\.ts$/.test(p)), "the spy is live: it saw TypeScript read its own lib files");
      assert.deepEqual(reads.filter((p) => /eslint/i.test(p)), [], "no eslint file or package was read");
      assert.deepEqual(reads.filter((p) => p.startsWith(dir)), [], "nothing in the member's checkout was read");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the gate source never loads eslint or dynamically imports anything", () => {
    const src = fs.readFileSync(path.join(here, "..", "..", "lib", "concord-code", "gates.js"), "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(src, /from\s+["']eslint|require\(["']eslint|import\(/);
    const code = src.replace(/"[^"\n]*"|'[^'\n]*'|`[^`\n]*`/g, '""'); // messages may name eval(); code may not call it
    assert.doesNotMatch(code, /child_process|node:vm|worker_threads|\beval\(/);
  });
});

describe("labels: never EXECUTED", () => {
  const ok = () => gateChange({ changed: [cart, pin], pinPath: pin.path });

  test("a held DEVICE_EXECUTED receipt gives DEVICE_EXECUTED and 'ran on your device'", () => {
    const g = withDeviceReceipt(ok(), { execution: "DEVICE_EXECUTED", holds: true, ...legs(1, 0) });
    assert.equal(g.execution, "DEVICE_EXECUTED");
    assert.equal(g.label, "TYPECHECKED, ran on your device");
    assert.equal(g.receipt.attestedBy, "client");
  });

  test("forged or incomplete receipts are refused and execution stays NOT_EXECUTED", () => {
    const cases = [
      { execution: "EXECUTED", holds: true, ...legs(1, 0) },
      { execution: "SERVER_EXECUTED", holds: true, ...legs(1, 0) },
      { holds: true, ...legs(1, 0) },
      { execution: "DEVICE_EXECUTED", holds: false, ...legs(1, 0) },
      { execution: "DEVICE_EXECUTED", holds: true, ...legs(0, 0) },
      { execution: "DEVICE_EXECUTED", holds: true, ...legs(1, 1) },
      { execution: "DEVICE_EXECUTED", holds: true, ...legs(0, 0, 0) },
      { execution: "DEVICE_EXECUTED", holds: true },
    ];
    for (const r of cases) {
      const g = withDeviceReceipt(ok(), r);
      assert.equal(g.execution, "NOT_EXECUTED", JSON.stringify(r));
      assert.equal(g.receiptRefused, true);
      assert.equal(g.label, LABEL.TYPECHECKED);
    }
  });

  test("a failed gate never becomes executed, even with a good receipt", () => {
    const bad = gateChange({ changed: [cart], pinPath: pin.path });
    const g = withDeviceReceipt(bad, { execution: "DEVICE_EXECUTED", holds: true, ...legs(1, 0) });
    assert.equal(g.execution, "NOT_EXECUTED");
    assert.equal(g.label, LABEL.FAILED);
  });

  test("Python with a device receipt says NOT TYPECHECKED, ran on your device", () => {
    const py = gateChange({ changed: [{ path: "r.py", content: "x = 1\n" }, { path: "test_r.py", content: "" }] });
    assert.equal(withDeviceReceipt(py, { execution: "DEVICE_EXECUTED", holds: true, ...legs(1, 0) }).label, "NOT TYPECHECKED, ran on your device");
  });

  test("no output anywhere is the bare word EXECUTED", () => {
    const outs = [ok(), gateChange({ changed: [cart] }), withDeviceReceipt(ok(), { execution: "EXECUTED", holds: true, ...legs(1, 0) }), withDeviceReceipt(ok(), { execution: "DEVICE_EXECUTED", holds: true, ...legs(1, 0) })];
    for (const o of outs) {
      assert.ok(["NOT_EXECUTED", "DEVICE_EXECUTED"].includes(o.execution));
      assert.doesNotMatch(JSON.stringify(o), /(^|[^_A-Z ])EXECUTED|"EXECUTED"/);
    }
  });
});
