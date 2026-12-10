// Ask on a large local project: every file's content is scored (not only the
// 40 best-named files), IDF is over all files, declared names count, and the
// per-project index is cached and updated when a file changes.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/code-retrieval-full-index.test.js
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { retrieveRelevantFiles, candidatesFromLocalFiles } from "../lib/code-retrieval.js";

// 300 files whose names share the question's words, and one file with a
// neutral name that actually holds the answer.
function bigRepo() {
  const files = new Map();
  for (let i = 0; i < 300; i++) {
    files.set(`src/session/sessionExpiryWidget${i}.tsx`, { content: `export const Widget${i} = () => <div>layout ${i}</div>;\n` });
  }
  files.set("src/lib/tokens.js", {
    content: "export function refreshExpiredSession(token) {\n  // session expiry: renew the token when it has expired\n  return renew(token);\n}\n",
  });
  return files;
}

describe("local projects: full content index", () => {
  it("finds the file that holds the answer even when 300 other files have better-matching names", async () => {
    const files = bigRepo();
    const r = await retrieveRelevantFiles({ query: "where is session expiry handled when a token expired?", candidates: candidatesFromLocalFiles(files), limit: 5 });
    assert.equal(r.selected[0].path, "src/lib/tokens.js", JSON.stringify(r.selected.map((s) => s.path)));
    assert.equal(r.idfScope, "all-files");
    assert.equal(r.candidatesShortlisted, 301, "every file was scored");
    assert.match(r.selected[0].reason, /content matches: .*expiry/);
  });

  it("a question naming a declared function ranks the file that declares it first", async () => {
    const files = new Map([
      ["src/a.js", { content: "import { computeDamageCap } from './b.js';\ncomputeDamageCap(1); computeDamageCap(2); computeDamageCap(3);\n" }],
      ["src/b.js", { content: "export function computeDamageCap(x) {\n  return Math.min(500, x);\n}\n" }],
      ["src/c.js", { content: "export const unrelated = 1;\n" }],
    ]);
    const r = await retrieveRelevantFiles({ query: "how does computeDamageCap work", candidates: candidatesFromLocalFiles(files), limit: 3 });
    assert.equal(r.selected[0].path, "src/b.js");
    assert.match(r.selected[0].reason, /declares: compute, damage, cap/);
  });

  it("the index follows edits, additions and deletions of the same project", async () => {
    const files = new Map([
      ["src/x.js", { content: "export const alpha = 1;\n" }],
      ["src/y.js", { content: "export const beta = 2;\n" }],
    ]);
    let r = await retrieveRelevantFiles({ query: "gamma ray", candidates: candidatesFromLocalFiles(files), limit: 1 });
    assert.doesNotMatch(r.selected[0].reason, /gamma/);
    files.set("src/y.js", { content: "export const gammaRay = 2; // gamma ray burst\n" });
    r = await retrieveRelevantFiles({ query: "gamma ray", candidates: candidatesFromLocalFiles(files), limit: 1 });
    assert.equal(r.selected[0].path, "src/y.js");
    files.delete("src/y.js");
    files.set("src/z.js", { content: "function gammaRay() { return 'gamma ray'; }\n" });
    r = await retrieveRelevantFiles({ query: "gamma ray", candidates: candidatesFromLocalFiles(files), limit: 2 });
    assert.deepEqual(r.selected.map((s) => s.path).sort(), ["src/x.js", "src/z.js"]);
    assert.equal(r.selected[0].path, "src/z.js");
    assert.equal(r.candidatesShortlisted, 2, "the deleted file is gone from the index");
  });

  it("a repeat Ask on a big project reuses the index (much faster than the first)", async () => {
    const files = new Map();
    const body = "export function handler(req, res) { const value = compute(req.body); return res.json({ value }); }\n".repeat(40);
    for (let i = 0; i < 3000; i++) files.set(`pkg${i % 30}/mod${i}.js`, { content: `// module ${i}\n${body}` });
    const q = { query: "where is the handler for compute value", limit: 8 };
    const t0 = performance.now();
    await retrieveRelevantFiles({ ...q, candidates: candidatesFromLocalFiles(files) });
    const first = performance.now() - t0;
    const t1 = performance.now();
    await retrieveRelevantFiles({ ...q, candidates: candidatesFromLocalFiles(files) });
    const second = performance.now() - t1;
    assert.ok(second < first / 2, `first ${first.toFixed(0)}ms, repeat ${second.toFixed(0)}ms`);
  });
});
