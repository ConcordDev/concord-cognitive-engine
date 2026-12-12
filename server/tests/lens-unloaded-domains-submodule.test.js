// Pins scripts/lens-unloaded-domains.mjs in both directions.
//
// A domain file whose macros register under another domain and that a LOADED
// domain imports and calls (music.js -> music-releases.js) is live, and the gate
// must pass it. Everything that is genuinely dead must still fail:
//   - a domain nobody imports;
//   - a sub-module that is imported but never called;
//   - a sub-module whose only importer is itself unloaded.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/lens-unloaded-domains.mjs");

const macro = (domain, name) => `export default function reg(registerLensAction) {\n  registerLensAction("${domain}", "${name}", () => ({ ok: true }));\n}\n`;

function tree(files) {
  const root = mkdtempSync(path.join(tmpdir(), "unloaded-dom-"));
  mkdirSync(path.join(root, "server", "domains"), { recursive: true });
  writeFileSync(path.join(root, "server", "server.js"), "// fixture\n");
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(root, "server", "domains", name), body);
  return root;
}

function run(root) {
  const r = spawnSync(process.execPath, [SCRIPT, `--root=${root}`, "--json"], { encoding: "utf8" });
  const ci = spawnSync(process.execPath, [SCRIPT, `--root=${root}`, "--ci"], { encoding: "utf8" });
  return { unloaded: JSON.parse(r.stdout).unloaded.map((u) => u.domain).sort(), ciStatus: ci.status };
}

const roots = [];
const mk = (files) => { const r = tree(files); roots.push(r); return r; };

describe("lens-unloaded-domains: sub-modules of a loaded domain", () => {
  after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

  it("a sub-module a loaded domain imports and calls is loaded; the gate passes", () => {
    const root = mk({
      "index.js": "import music from './music.js';\nexport default [music];\n",
      "music.js": "import { registerMusicReleases } from './music-releases.js';\nexport default function reg(registerLensAction) {\n  registerLensAction('music', 'play', () => ({}));\n  registerMusicReleases(registerLensAction);\n}\n",
      "music-releases.js": `export function registerMusicReleases(registerLensAction) {\n  registerLensAction("music", "release-create", () => ({ ok: true }));\n}\n`,
    });
    const r = run(root);
    assert.deepEqual(r.unloaded, []);
    assert.equal(r.ciStatus, 0);
  });

  it("a domain nobody imports is still unloaded and fails the gate", () => {
    const root = mk({
      "index.js": "import music from './music.js';\nexport default [music];\n",
      "music.js": macro("music", "play"),
      "orphan.js": macro("orphan", "go"),
    });
    const r = run(root);
    assert.deepEqual(r.unloaded, ["orphan"]);
    assert.equal(r.ciStatus, 1);
  });

  it("a sub-module that is imported but never called is still unloaded", () => {
    const root = mk({
      "index.js": "import music from './music.js';\nexport default [music];\n",
      "music.js": "import { registerMusicReleases } from './music-releases.js';\nexport default function reg(registerLensAction) {\n  registerLensAction('music', 'play', () => ({}));\n}\n",
      "music-releases.js": `export function registerMusicReleases(registerLensAction) {\n  registerLensAction("music", "release-create", () => ({ ok: true }));\n}\n`,
    });
    const r = run(root);
    assert.deepEqual(r.unloaded, ["music-releases"]);
    assert.equal(r.ciStatus, 1);
  });

  it("a sub-module whose only importer is unloaded is still unloaded", () => {
    const root = mk({
      "index.js": "export default [];\n",
      "dead-parent.js": "import { registerChild } from './child.js';\nexport default function reg(registerLensAction) {\n  registerLensAction('dead', 'x', () => ({}));\n  registerChild(registerLensAction);\n}\n",
      "child.js": `export function registerChild(registerLensAction) {\n  registerLensAction("dead", "y", () => ({ ok: true }));\n}\n`,
    });
    const r = run(root);
    assert.deepEqual(r.unloaded, ["child", "dead-parent"]);
    assert.equal(r.ciStatus, 1);
  });

  it("the real tree has no unloaded domains", () => {
    const ci = spawnSync(process.execPath, [SCRIPT, "--ci"], { encoding: "utf8" });
    assert.equal(ci.status, 0, ci.stdout + ci.stderr);
  });
});
