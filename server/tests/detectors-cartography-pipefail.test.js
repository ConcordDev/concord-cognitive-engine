// The doc-claims and invariant test-link gates in detectors-cartography.yml
// pipe their checker into `tee`. GitHub's default shell runs `bash -e`
// without pipefail, so such a step takes tee's exit code (0) and passed
// even when the checker exited 1. Both gates sat green that way while
// they were failing on main (Dec 2026). Every step in this workflow that
// pipes into tee must turn pipefail on.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKFLOW = path.resolve(HERE, "../../.github/workflows/detectors-cartography.yml");

// Split the workflow into steps: each `- name:` / `- uses:` / `- run:` item
// under a `steps:` list starts a new chunk.
function stepChunks(yml) {
  const chunks = [];
  let cur = null;
  for (const line of yml.split("\n")) {
    if (/^\s+- (name|uses|run|id):/.test(line)) {
      cur = { name: line.trim(), body: [] };
      chunks.push(cur);
    }
    if (cur) cur.body.push(line);
  }
  return chunks.map((c) => ({ name: c.name, body: c.body.join("\n") }));
}

test("every step that pipes into tee sets pipefail", () => {
  const yml = readFileSync(WORKFLOW, "utf8");
  const teeSteps = stepChunks(yml).filter((s) =>
    s.body.split("\n").some((l) => !/^\s*#/.test(l) && /\|\s*tee\b/.test(l)),
  );
  assert.ok(teeSteps.length >= 2, "expected the doc-claims and test-link gates to pipe into tee");
  for (const s of teeSteps) {
    assert.match(s.body, /set -o pipefail|set -[a-z]*o pipefail|shell:\s*bash\b/, `${s.name} pipes into tee without pipefail`);
  }
});
