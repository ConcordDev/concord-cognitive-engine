// P0-02 pin: UNITY_BUILD_DIR stable dir prepended; unset = legacy candidates.
// Structural on the TS source (no TS runner in sparse checkout — named);
// behavioural on the relink/verify script with TEST fixtures.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = fs.readFileSync(path.join(ROOT, "concord-frontend/lib/unity-web-files.ts"), "utf8");
describe("P0-02 UNITY_BUILD_DIR", () => {
  it("env dir is prepended, unset keeps legacy list first", () => {
    assert.match(src, /UNITY_BUILD_DIR/);
    assert.match(src, /unityWebRootCandidates\(\s*cwd = process\.cwd\(\),[\s\S]{0,80}= process\.env/);
    const fn = src.slice(src.indexOf("unityWebRootCandidates"));
    assert.ok(fn.indexOf("UNITY_BUILD_DIR") < fn.indexOf("'public', 'unity-client'"), "env candidate before legacy");
    assert.match(fn, /trim\(\)/); // blank env ignored = unchanged
  });
  it("relink/verify script verifies a fixture build and refuses a non-build", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p002-TEST-"));
    const build = path.join(tmp, "build"); fs.mkdirSync(path.join(build, "Build"), { recursive: true });
    fs.writeFileSync(path.join(build, "Build/concordia.loader.js"), "// TEST");
    fs.writeFileSync(path.join(build, "export-index.html"), "<html>TEST</html>");
    const script = path.join(ROOT, "scripts/concordia/relink-unity-build.mjs");
    const out = execFileSync("node", [script, "--dir", build], { encoding: "utf8" });
    assert.match(out, /UNITY_BUILD OK/);
    const link = path.join(tmp, "stable");
    execFileSync("node", [script, "--dir", build, "--link-to", link], { encoding: "utf8" });
    assert.equal(fs.realpathSync(link), fs.realpathSync(build));
    assert.throws(() => execFileSync("node", [script, "--dir", tmp], { encoding: "utf8", stdio: "pipe" }));
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
