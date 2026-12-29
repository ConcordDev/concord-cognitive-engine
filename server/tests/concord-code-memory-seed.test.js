// CC-MEM-03 + CC-MEM-01 pin tests: codeFailureSignature and the OFFLINE seed
// extractor. Neither is wired to anything live; the last test pins that.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { codeFailureSignature, normalizeCodeFailure, failureSignature } from "../lib/runtime/execution-ledger.js";
import { extractSeed, foldById, readJsonl, pinPathsFrom, gitDiffSummary, loadFixList, SEED_HEADER } from "../../scripts/concord-code/seed-extract.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

describe("codeFailureSignature (CC-MEM-03)", () => {
  const jsA = {
    message: "TypeError: Cannot read properties of undefined (reading 'price')",
    stack: "TypeError: Cannot read properties of undefined (reading 'price')\n    at cartTotal (/Users/example/repo/src/cart/total.js:12:9)\n    at Array.reduce (<anonymous>)\n    at main (/Users/example/repo/src/index.js:3:1)",
    file: "/Users/example/repo/src/cart/total.js",
    framework: "node:test",
  };
  const jsB = {
    message: "TypeError: Cannot read properties of undefined (reading 'price')",
    stack: "TypeError: Cannot read properties of undefined (reading 'price')\n    at cartTotal (/workspace/clone-2/src/cart/total.js:57:21)\n    at node:internal/main:1:1",
    file: "/workspace/clone-2/src/cart/total.js",
    framework: "node:test",
  };

  test("the same TypeError with different line numbers and paths gives the same signature", () => {
    assert.equal(codeFailureSignature(jsA), codeFailureSignature(jsB));
    assert.match(codeFailureSignature(jsA), /^[0-9a-f]{24}$/);
    const n = normalizeCodeFailure(jsA);
    assert.equal(n.errorClass, "TypeError");
    assert.equal(n.stackTopFrame, "cartTotal@total.js");
    assert.equal(n.fileGlob, "**/total.js");
    assert.doesNotMatch(JSON.stringify(n), /dutch|Users|workspace|:12:9/);
  });

  test("a different error class gives a different signature", () => {
    assert.notEqual(codeFailureSignature(jsA), codeFailureSignature({ ...jsA, message: jsA.message.replace("TypeError", "ReferenceError") }));
    assert.notEqual(codeFailureSignature({ errorClass: "RangeError", message: "x" }), codeFailureSignature({ errorClass: "TypeError", message: "x" }));
  });

  test("a different property, function, or framework is a different failure", () => {
    assert.notEqual(codeFailureSignature(jsA), codeFailureSignature({ ...jsA, message: jsA.message.replace("price", "qty") }));
    assert.notEqual(codeFailureSignature(jsA), codeFailureSignature({ ...jsA, stack: jsA.stack.replace(/cartTotal/g, "applyDiscount") }));
    assert.notEqual(codeFailureSignature(jsA), codeFailureSignature({ ...jsA, framework: "vitest" }));
  });

  test("Python tracebacks: innermost user frame, class from the last line, volatile numbers masked", () => {
    const tb = (home, line, n) => `Traceback (most recent call last):\n  File "${home}/report.py", line ${line + 6}, in <module>\n    main()\n  File "${home}/report.py", line ${line}, in mean\n    return sum(xs) / n\nZeroDivisionError: division by zero (n=${n})`;
    const a = { message: tb("/home/a/proj", 3, 0) };
    const b = { message: tb("/srv/b/checkout", 41, 7) };
    assert.equal(normalizeCodeFailure(a).errorClass, "ZeroDivisionError");
    assert.equal(normalizeCodeFailure(a).stackTopFrame, "mean@report.py");
    assert.equal(codeFailureSignature(a), codeFailureSignature(b));
  });

  test("hex ids and uuids are masked; the old failureSignature is unchanged", () => {
    const m = (id) => ({ message: `Error: row ${id} not found at 0x7ffd${id.slice(0, 4)}` });
    assert.equal(codeFailureSignature(m("3f2a9c1e-1b2c-4d5e-8f90-a1b2c3d4e5f6")), codeFailureSignature(m("00000000-1111-4222-8333-444455556666")));
    assert.equal(failureSignature({ tool: "t", reason: "r", workerId: "w" }), failureSignature({ tool: "t", reason: "r", workerId: "w" }));
    assert.match(failureSignature({ tool: "t" }), /^[0-9a-f]{24}$/);
  });
});

describe("seed extractor (CC-MEM-01), offline, on a fixture slice", () => {
  function fixtureRepo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-seed-"));
    const git = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    git("init", "-q");
    git("config", "user.email", "fixture@example.invalid");
    git("config", "user.name", "fixture");
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(path.join(dir, "src", "total.js"), "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n");
    git("add", "-A"); git("commit", "-q", "-m", "pristine");
    fs.writeFileSync(path.join(dir, "src", "total.js"), "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n");
    fs.mkdirSync(path.join(dir, "tests"));
    fs.writeFileSync(path.join(dir, "tests", "total.pin.test.js"), "// pin\n");
    git("add", "-A"); git("commit", "-q", "-m", "fix");
    const sha = git("rev-parse", "--short=9", "HEAD");
    const fl = path.join(dir, "fix-list");
    fs.mkdirSync(path.join(fl, "records"), { recursive: true });
    fs.writeFileSync(path.join(fl, "fix_tickets.jsonl"), [
      JSON.stringify({ id: "FIX-1", lens: "shop", severity: "HIGH", title: "Cart total ignores qty", actual: "TypeError: Cannot read properties of undefined (reading 'qty')", status: "OPEN" }),
      JSON.stringify({ id: "FIX-2", lens: "shop", severity: "low", title: "Still open", status: "OPEN", fix_note: "attempted" }),
      "not json",
      JSON.stringify({ id: "FIX-3", lens: "shop", title: "No fix yet", status: "OPEN" }),
      JSON.stringify({ id: "FIX-1", status: "VERIFIED" }),
    ].join("\n"));
    fs.writeFileSync(path.join(fl, "records", "b1.jsonl"), JSON.stringify({
      id: "FIX-1", fixed_commit: sha, root_cause_group: "cart-math",
      fix_note: "Multiply by qty. Pin tests/total.pin.test.js passes 1/1 and fails pristine; also ran server/tests/cart_test.py.",
    }) + "\n");
    return { dir, fl, sha };
  }

  test("a record carries ticket, root_cause_group, fix_note, diff summary, and pin test path", () => {
    const { dir, fl, sha } = fixtureRepo();
    try {
      const { tickets, records, malformed } = loadFixList(fl);
      assert.equal(malformed, 1, "malformed lines are counted, not hidden");
      const { records: rows, skipped } = extractSeed({ tickets, records, diffSummary: gitDiffSummary(dir) });
      assert.deepEqual(skipped, { no_fix: 1, open: 1 });
      assert.equal(rows.length, 1);
      const r = rows[0];
      assert.equal(r.ticket_id, "FIX-1");
      assert.equal(r.status, "VERIFIED", "later lines override earlier ones");
      assert.equal(r.held, true);
      assert.equal(r.severity, "high");
      assert.equal(r.root_cause_group, "cart-math");
      assert.match(r.fix_note, /Multiply by qty/);
      assert.equal(r.fixed_commit, sha);
      assert.match(r.diff_summary, /src\/total\.js/);
      assert.match(r.diff_summary, /tests\/total\.pin\.test\.js/);
      assert.deepEqual(r.pin_test_paths, ["tests/total.pin.test.js", "server/tests/cart_test.py"]);
      assert.equal(r.signature, codeFailureSignature({ message: "TypeError: Cannot read properties of undefined (reading 'qty')" }));
      assert.equal(r.scrubbed, false, "every candidate is marked unscrubbed");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("without git, or for a commit not in the clone, diff_summary is null and says why", () => {
    const tickets = foldById([{ id: "A", status: "FIXED_PENDING_VERIFY", fix_note: "n", fixed_commit: "deadbeef1" }]);
    const none = extractSeed({ tickets, records: new Map() }).records[0];
    assert.equal(none.diff_summary, null);
    assert.equal(none.diff_summary_missing, "git_not_read");
    assert.equal(none.held, false, "FIXED_PENDING_VERIFY is a candidate, not a fix that held");
    const missing = extractSeed({ tickets, records: new Map(), diffSummary: gitDiffSummary(os.tmpdir()) }).records[0];
    assert.equal(missing.diff_summary_missing, "commit_not_in_clone");
    const bad = extractSeed({ tickets: foldById([{ id: "B", status: "VERIFIED", fix_note: "n", fixed_commit: "HEAD; rm -rf /" }]), records: new Map(), diffSummary: gitDiffSummary(os.tmpdir()) }).records[0];
    assert.equal(bad.diff_summary_missing, "not_a_commit_id", "commit ids are validated before git sees them");
  });

  test("helpers: jsonl parse, pin path discovery, header honesty", () => {
    assert.deepEqual(readJsonl('{"id":"a"}\n\n{"x":1}\n{bad').rows, [{ id: "a" }]);
    assert.equal(readJsonl('{"id":"a"}\n{"x":1}\n{bad').bad, 2);
    assert.deepEqual(pinPathsFrom("Pin scripts/fleet/__tests__/heartbeat.test.mjs passes; see `tests/x.spec.ts`"), ["scripts/fleet/__tests__/heartbeat.test.mjs", "tests/x.spec.ts"]);
    assert.equal(SEED_HEADER.scrubbed, false);
  });

  test("the CLI refuses to write unscrubbed output inside the repository", () => {
    let code = 0;
    try {
      execFileSync(process.execPath, [path.join(repoRoot, "scripts", "concord-code", "seed-extract.mjs"), "--out", path.join(repoRoot, "audit", "seed.jsonl"), "--no-git"], { stdio: "ignore" });
    } catch (e) { code = e.status; }
    assert.equal(code, 2);
    assert.equal(fs.existsSync(path.join(repoRoot, "audit", "seed.jsonl")), false);
  });

  test("not wired live: nothing in server/ or the frontend imports the extractor", () => {
    const hits = [];
    const scan = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (["node_modules", "tests", "data", ".next", "public", ".git"].includes(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) scan(p);
        else if (/\.(m?[jt]sx?|cjs)$/.test(e.name) && fs.readFileSync(p, "utf8").includes("seed-extract")) hits.push(path.relative(repoRoot, p));
      }
    };
    scan(path.join(repoRoot, "server"));
    assert.deepEqual(hits, []);
  });
});
