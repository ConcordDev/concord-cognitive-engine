// P0-09 pin — slice L1 (.Aura/**) landed, docs/tools only.
// Acceptance: PR diff touches only .Aura/; CI green. The diff half is
// history (slice already in tree); this pin guards what can regress:
// the landed inventory exists, stays text-only (no binary/LFS creep),
// project.json parses, and the two tools parse in their runtimes.
// CI-green half: proof-blocked-runner (workflow authored P0-18).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const AURA = path.join(ROOT, "apps/concordia-living-world/unity-client/.Aura");
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);

describe("P0-09 slice L1 .Aura presence", () => {
  it("the landed inventory is present", () => {
    for (const rel of ["ROADMAP.md", "QUEST_AUDIT.md", "REQUESTS_FOR_CLAUDE.md",
      "PROGRESS_LOG.md", "LIVE_PATH.md", "BACKUP_DELTA_REPORT.md", "project.json",
      "tools/quest_audit.py", "tools/weapon_classes.mjs"])
      assert.ok(fs.existsSync(path.join(AURA, rel)), rel);
  });
  it("every file is text (no binary/LFS creep into the docs slice)", () => {
    const files = walk(AURA);
    assert.ok(files.length >= 12, `expected >=12 files, got ${files.length}`);
    for (const f of files) {
      const buf = fs.readFileSync(f);
      assert.ok(!buf.includes(0), `${path.relative(AURA, f)} contains NUL bytes`);
      assert.ok(!buf.toString("utf8", 0, 64).startsWith("version https://git-lfs"),
        `${path.relative(AURA, f)} is an LFS pointer`);
    }
  });
  it("project.json parses; ROADMAP carries ticked and unticked tasks", () => {
    JSON.parse(fs.readFileSync(path.join(AURA, "project.json"), "utf8"));
    const roadmap = fs.readFileSync(path.join(AURA, "ROADMAP.md"), "utf8");
    assert.ok((roadmap.match(/^- \[x\]/gm) || []).length >= 1, "ticked tasks present");
    assert.ok((roadmap.match(/^- \[ \]/gm) || []).length >= 1, "unticked tasks present");
  });
  it("tools parse: weapon_classes.mjs (node --check), quest_audit.py (py_compile)", () => {
    execFileSync(process.execPath, ["--check", path.join(AURA, "tools/weapon_classes.mjs")]);
    // Compile in-memory: py_compile would write __pycache__/*.pyc
    // into the slice and fail the text-only pin on the next run.
    execFileSync("python3", ["-c",
      "import sys; compile(open(sys.argv[1]).read(), sys.argv[1], 'exec')",
      path.join(AURA, "tools/quest_audit.py")]);
  });
});
