// Pins scripts/lens-broken-calls.mjs in both directions.
//
// Macros registered through a wrapper helper (chem.js:
// `const registerCalc = (name, fn) => registerLensAction("chem", name, fn)`) are real,
// and a button calling one is not a broken wire. A test file that mentions a
// made-up macro is a fixture, not a button. But a real component calling a macro
// nobody registers must still fail the gate.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/lens-broken-calls.mjs");

const DOMAIN = `export default function registerChem(registerLensAction) {
  registerLensAction("chem", "explore-element", () => ({ ok: true }));
  const registerCalc = (name, fn) => registerLensAction("chem", name, fn);
  registerCalc("calc-ph", () => ({ ok: true }));
}
`;

function tree(feFiles) {
  const root = mkdtempSync(path.join(tmpdir(), "broken-calls-"));
  mkdirSync(path.join(root, "server", "domains"), { recursive: true });
  writeFileSync(path.join(root, "server", "domains", "chem.js"), DOMAIN);
  for (const [rel, body] of Object.entries(feFiles)) {
    const p = path.join(root, "concord-frontend", rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  return root;
}

const roots = [];
function run(feFiles) {
  const root = tree(feFiles);
  roots.push(root);
  const json = spawnSync(process.execPath, [SCRIPT, `--root=${root}`, "--json"], { encoding: "utf8" });
  const ci = spawnSync(process.execPath, [SCRIPT, `--root=${root}`, "--ci", "0"], { encoding: "utf8" });
  const out = JSON.parse(json.stdout);
  return { genuine: out.broken.filter((b) => !b.aiCatchall).map((b) => b.macro).sort(), ciStatus: ci.status };
}

const call = (dom, act) => `import { lensRun } from '@/lib/lens';\nexport function Btn() { return <button onClick={() => lensRun('${dom}', '${act}', {})}>Go</button>; }\n`;

describe("lens-broken-calls: wrapper registrations and test fixtures", () => {
  after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

  it("a call to a wrapper-registered macro is not a broken wire", () => {
    const r = run({ "components/chem/Calc.tsx": call("chem", "calc-ph") });
    assert.deepEqual(r.genuine, []);
    assert.equal(r.ciStatus, 0);
  });

  it("a made-up macro inside a test file is not a broken wire", () => {
    const r = run({
      "components/chem/Calc.test.tsx": call("chem", "made-up-in-a-test"),
      "components/chem/__tests__/More.tsx": call("chem", "also-made-up"),
    });
    assert.deepEqual(r.genuine, []);
    assert.equal(r.ciStatus, 0);
  });

  it("a real component calling an unregistered macro still fails the gate", () => {
    const r = run({ "components/chem/Calc.tsx": call("chem", "calc-does-not-exist") });
    assert.deepEqual(r.genuine, ["chem.calc-does-not-exist"]);
    assert.equal(r.ciStatus, 1);
  });

  it("the real tree has no genuine broken wires", () => {
    const ci = spawnSync(process.execPath, [SCRIPT, "--ci", "0"], { encoding: "utf8" });
    assert.equal(ci.status, 0, ci.stdout.slice(-2000) + ci.stderr);
  });
});
