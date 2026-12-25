// server/tests/unity-ci-workflow.test.js
//
// P0-18 — Unity CI lock-in.
//
// .github/workflows/unity-ci.yml is the Concordia Unity client's
// only CI. Its load-bearing properties are not stylistic:
//
//   * every job runs ONLY on the self-hosted `concordia-build`
//     label (the dedicated build machine, P0-30). GitHub-hosted
//     runners cannot hold this project (~14 GB of Assets, packs on
//     the R2 rail), and the workflow must never land on the owner's
//     Mac — hence also: no schedule trigger anywhere.
//   * it runs only when started by hand, until the build machine
//     exists (owner decision 2026-12-15; it used to trigger on
//     changes to the Unity client, the asset rail scripts, or itself).
//   * the Unity version it pins agrees with the project's
//     ProjectVersion.txt (drift between the two silently tests the
//     wrong editor).
//   * the §2.4 pipeline order holds: pull assets → EditMode →
//     PlayMode → builds → R2 upload → size report → coverage
//     report, driving the project's own batch entry points.
//   * PlayMode runs WITHOUT -nographics (the proofs render; the
//     build machine provides the GPU) while EditMode runs with it.
//
// This test reads the workflow as text, the same way
// platinum-codeql-drift.test.js pins codeql.yml: no YAML parser
// dependency, and a failure names the property that moved.
// Reference: CONCORDIA_PLAN.md §2.4; apps/concordia-living-world/
// unity-client/CI.md.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const REPO_ROOT = join(HERE, "..", "..");
const WORKFLOW = join(REPO_ROOT, ".github", "workflows", "unity-ci.yml");
const PROJECT_VERSION = join(
  REPO_ROOT,
  "apps",
  "concordia-living-world",
  "unity-client",
  "ProjectSettings",
  "ProjectVersion.txt",
);

const yml = existsSync(WORKFLOW) ? readFileSync(WORKFLOW, "utf8") : "";

test("unity-ci.yml exists (P0-18 deliverable)", () => {
  assert.ok(
    existsSync(WORKFLOW),
    ".github/workflows/unity-ci.yml is missing — the Unity client has no CI",
  );
});

test("every job runs only on the self-hosted concordia-build label", () => {
  const runsOn = yml
    .split("\n")
    .filter((line) => /^\s*runs-on:/.test(line));
  assert.ok(runsOn.length >= 1, "no runs-on found in unity-ci.yml");
  for (const line of runsOn) {
    assert.match(line, /self-hosted/, `runs-on lacks self-hosted: ${line}`);
    assert.match(line, /concordia-build/, `runs-on lacks the concordia-build label: ${line}`);
    assert.doesNotMatch(
      line,
      /ubuntu-|windows-|macos-/,
      `runs-on names a GitHub-hosted label: ${line}`,
    );
  }
});

test("no schedule trigger — the workflow can never fire on a timer", () => {
  assert.doesNotMatch(yml, /^\s*schedule:/m);
  assert.doesNotMatch(yml, /^\s*- cron:/m);
});

test("manual dispatch only until the concordia-build runner is online", () => {
  // Owner decision (2026-12-15): no runner takes the concordia-build
  // label yet, so push/pull_request runs only queued for a day and
  // were cancelled. Restore the path-filtered triggers (unity client,
  // scripts/assets, this workflow) when the build machine is up.
  const onBlock = yml.match(/^on:\n((?:[ \t]+.*\n?)*)/m);
  assert.ok(onBlock, "unity-ci.yml has no on: block");
  const triggers = onBlock[1]
    .split("\n")
    .filter((line) => /^ {2}[a-z_]+:/.test(line))
    .map((line) => line.trim().replace(/:.*$/, ""));
  assert.deepEqual(triggers, ["workflow_dispatch"]);
});

test("the pinned Unity version agrees with ProjectVersion.txt", () => {
  const pin = yml.match(/UNITY_VERSION:\s*'([0-9.]+[a-z0-9]*)'/);
  assert.ok(pin, "unity-ci.yml does not pin UNITY_VERSION");
  const project = readFileSync(PROJECT_VERSION, "utf8");
  const declared = project.match(/^m_EditorVersion:\s*(\S+)/m);
  assert.ok(declared, "ProjectVersion.txt carries no m_EditorVersion");
  assert.equal(
    pin[1],
    declared[1],
    `workflow pins ${pin[1]} but the project is ${declared[1]}`,
  );
});

test("the §2.4 pipeline order holds and drives the project's own entry points", () => {
  const at = (needle) => {
    const i = yml.indexOf(needle);
    assert.ok(i >= 0, `unity-ci.yml is missing: ${needle}`);
    return i;
  };
  const pull = at("scripts/assets/pull-assets.mjs");
  const editMode = at("-testPlatform EditMode");
  const playMode = at("-testPlatform PlayMode");
  const webgl = at("Concordia.Editor.ConcordiaWebExport.Export");
  const desktop = at("Concordia.Editor.ConcordiaServerExport.BuildLinuxServer");
  const upload = at("builds/webgl/$GITHUB_SHA/");
  const size = at("scripts/assets/budget.mjs");
  const coverage = at("- name: AnimationCoverage report (AN-05)");
  assert.ok(pull < editMode, "assets must be pulled before EditMode tests");
  assert.ok(editMode < playMode, "EditMode runs before PlayMode");
  assert.ok(playMode < webgl && playMode < desktop, "tests run before builds");
  assert.ok(webgl < upload && desktop < upload, "builds complete before the R2 upload");
  assert.ok(upload < size, "the size report follows the upload");
  assert.ok(size < coverage, "the coverage report is the last report step");
  assert.match(yml, /builds\/desktop-linux\/\$GITHUB_SHA\//);
});

test("EditMode runs with -nographics; PlayMode runs without it", () => {
  const steps = yml.split(/^\s*- name:/m).slice(1);
  const byName = (name) => {
    const step = steps.find((s) => s.startsWith(` ${name}`));
    assert.ok(step, `step not found: ${name}`);
    // Only the invocation counts — comments may name the flag to
    // explain its absence.
    return step
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#"))
      .join("\n");
  };
  assert.match(byName("EditMode tests"), /-nographics/);
  assert.doesNotMatch(byName("PlayMode tests"), /-nographics/);
});

test("least-privilege token scope is declared", () => {
  assert.match(yml, /permissions:\s*\n\s*contents: read/);
});

test("batch-1: headless JS pins + P0-26 round-trip step + store fallback", () => {
  // Headless pins run inside the same job (runner discipline unchanged):
  // guard/ledger/asset-rail logic proven before the editor even starts.
  assert.match(yml, /- name: Headless pins \(guard, ledger, asset rail\)/);
  assert.match(yml, /node --test scripts\/concordia\/guard\.test\.mjs scripts\/concordia\/ledger\.test\.mjs/);
  // P0-26 round-trip: harness step present, activates with the harness
  // files, named not-landed otherwise — never a silent pass.
  assert.match(yml, /- name: Save round-trip proof \(P0-26\)/);
  assert.match(yml, /concordia-roundtrip-diff\.mjs/);
  assert.match(yml, /SaveRoundTripProof/);
  // Store home undecided (Q2): unconfigured R2 must not fail an
  // otherwise-green pipeline — builds go to workflow artifacts with a
  // named warning; configured R2 stays strict.
  assert.match(yml, /R2 upload not configured.*workflow artifacts/s);
  assert.doesNotMatch(yml, /R2 upload is not configured on this runner: set/);
});

test("P0-19 CI_GATES.md records the branch-protection conflict, unresolved", () => {
  const gates = readFileSync(join(REPO_ROOT, "docs", "concordia", "CI_GATES.md"), "utf8");
  assert.match(gates, /GB-1556/);
  assert.match(gates, /RECORD CONFLICT, UNRESOLVED/);
  assert.match(gates, /merge-blocking is NOT claimed/);
  assert.match(gates, /Headless pins green/);
  assert.match(gates, /Save round-trip diff empty \(P0-26\)/);
});
