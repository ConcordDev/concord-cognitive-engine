
// PF-03 pin: desktop build plan (targets/steps/artifact names),
// signing hard-gated on Q19 (no signing, no accounts, unsigned is
// labelled unsigned), workflow dispatch-only, download page honest
// not-built state with no invented links. No build runs headless:
// player build proof-blocked-runner/editor.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { desktopBuildPlan, renderDownloadPage, TARGETS } from "./desktop-build.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
describe("PF-03 desktop build pipeline + download page", () => {
  it("plan: three targets, deterministic artifact names from version input", () => {
    const plan = desktopBuildPlan({ version: "0.1.0" });
    assert.deepEqual(plan.targets.map((x) => x.id), ["windows", "macos", "linux"]);
    assert.equal(plan.targets[0].artifact, "concordia-0.1.0-windows-unsigned.zip");
    assert.equal(plan.targets[1].unityBuildTarget, "StandaloneOSX");
    assert.equal(desktopBuildPlan({}).error, "version-required");
    assert.equal(desktopBuildPlan({ version: "x; rm -rf" }).error, "invalid-version");
  });
  it("signing gated Q19: requested signing without decision is blocked, never faked", () => {
    const plan = desktopBuildPlan({ version: "0.1.0", sign: true });
    assert.equal(plan.signing.status, "blocked-q19");
    assert.match(plan.signing.note, /Q19/);
    for (const target of plan.targets) assert.match(target.artifact, /unsigned/);
    const unsigned = desktopBuildPlan({ version: "0.1.0" });
    assert.equal(unsigned.signing.status, "unsigned-by-default");
  });
  it("workflow: dispatch-only, no push/PR trigger, signing step gated off", () => {
    const wf = read(".github/workflows/concordia-desktop.yml");
    assert.match(wf, /workflow_dispatch/);
    assert.doesNotMatch(wf, /^\s{2}(push|pull_request):/m);
    assert.match(wf, /Q19/);
    assert.match(wf, /if: \$\{\{ vars\.CONCORDIA_DESKTOP_SIGNING == 'approved' \}\}/);
    assert.doesNotMatch(wf, /secrets\.[A-Z_]*SIGN/); // no signing secrets wired
  });
  it("download page: honest not-built, no invented download links", () => {
    const page = read("docs/concordia/download.html");
    assert.match(page, /No desktop build has been published yet/);
    assert.doesNotMatch(page, /href="https?:\/\/[^"]*\.(zip|dmg|exe|AppImage)"/);
    const rendered = renderDownloadPage(null);
    assert.match(rendered, /not-built/);
    const withBuild = renderDownloadPage({ version: "0.1.0", artifacts: [
      { target: "linux", file: "concordia-0.1.0-linux-unsigned.zip", sha256: "abc" }] });
    assert.match(withBuild, /concordia-0\.1\.0-linux-unsigned\.zip/);
    assert.match(withBuild, /unsigned/);
    assert.equal(TARGETS.length, 3);
  });
});
