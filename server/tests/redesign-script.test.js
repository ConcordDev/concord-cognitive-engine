// The redesign helper must notice what is missing, and must not be talked round by a name
// that appears somewhere unrelated.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { actionsOf, borrowed, gist, isTreeTest, looksOf, wiring } from "../../scripts/redesign.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/redesign.mjs");
const FE = "concord-frontend";
const DONE = {
  [`${FE}/lib/shell/shelf.ts`]: "  { n: 1, id: 'shed', name: 'Shed', nickname: 'The Shed', category: 'work', folds: [] },\n",
  [`${FE}/lib/shell/app-frame.ts`]: "export const FRAMES = {\n  shed: ['#111', '#eee', 'wood'],\n};\n",
  [`${FE}/lib/shell/app-lines.ts`]: "export const LINES = {\n  shed: 'Keep your tools in order.',\n};\n",
  [`${FE}/scripts/app-screen-samples.mjs`]: "export default {\n  shed: { async fill() {} },\n};\n",
  [`${FE}/public/app-screens/shed.webp`]: "x",
  [`${FE}/lib/guest-constants.ts`]: "export const G = [\n  'garden.shed-sample',\n];\n",
  [`${FE}/components/shed/TheShed.tsx`]: "run('shed-sample'); run('tool-add');\n",
  [`${FE}/app/lenses/shed/page.tsx`]: "export default 1;\n",
  "server/lib/handoff/passports.js": "x = { 'shed.tool': { app: \"shed\" } };\n",
  "server/domains/shed.js": "registerLensAction(\"shed\", \"tool-add\", f);\nregisterLensAction(\"shed\", \"tool-lend\", f);\n",
  "docs/IDENTITY_REGISTRY.md": "| Lens | Identity |\n|---|---|\n| `shed` | **The Shed** (approved 2026-12-01): a tidy shed | A pegboard | pine and iron | Rubik (all) | a tool hangs | `x` |\n",
  "docs/lens-dossiers/shed.md": "done", "docs/lens-handoffs/shed-handoff.md": "done",
};
const missing = (files) => wiring("shed", (f) => files[f] ?? "", Object.keys(files)).filter(([, ok]) => !ok).map(([what]) => what);

test("a finished app has nothing left to wire", () => assert.deepEqual(missing(DONE), []));

test("each missing piece is named, and only that piece", () => {
  for (const f of Object.keys(DONE)) {
    if (/TheShed|page\.tsx|domains/.test(f)) continue;
    const { [f]: _gone, ...rest } = DONE;
    assert.equal(missing(rest).length, 1, f);
  }
});

test("an app whose name only appears elsewhere does not pass", () => {
  assert.ok(missing({ ...DONE, [`${FE}/lib/shell/app-lines.ts`]: "  watershed: 'The shed: a line.',\n" }).includes("one true sentence for shared links"));
  assert.ok(missing({ ...DONE, [`${FE}/lib/shell/shelf.ts`]: "  { id: 'shed', name: 'Shed', category: 'work' },\n" }).includes("on the shelf, with its nickname"));
  assert.ok(missing({ ...DONE, [`${FE}/lib/guest-constants.ts`]: "  'garden.other-sample',\n" }).includes("works signed out"));
});

test("a page still holding its TODOs is not written yet", () => {
  assert.deepEqual(missing({ ...DONE, "docs/lens-dossiers/shed.md": "# The Shed\nTODO(rooms)" }), ["dossier, with every old action accounted for"]);
});

test("actions, tree-wide tests, looks and failures are read correctly", () => {
  assert.deepEqual(actionsOf("shed", ["registerLensAction(\"shed\", \"b\", f); register('shed','a')", "registerLensAction(\"garden\", \"c\")"]), ["a", "b"]);
  assert.equal(isTreeTest("for (const f of readdirSync(dir))"), true);
  assert.equal(isTreeTest("render(<A />)"), false);
  assert.deepEqual(looksOf(DONE["docs/IDENTITY_REGISTRY.md"]), ["shed: The Shed: a tidy shed | pine and iron | Rubik (all)"]);
  assert.match(gist("a.ts(1,2): error TS2322: no\nchatter"), /^a\.ts\(1,2\): error TS2322: no$/);
  assert.match(gist("something broke in its own way"), /its own way/);
});

test("a frontend test that leans on a server-only package is caught, however deep", () => {
  const files = {
    "concord-frontend/tests/a.test.tsx": "import x from '../../server/domains/shed.js';\nimport { it } from 'vitest';",
    "server/domains/shed.js": "import fs from \"node:fs\";\nimport { a } from \"../lib/a.js\";",
    "server/lib/a.js": "import path from \"path\";\nexport {\n  b,\n} from \"./b.js\";", "server/lib/b.js": "import tz from \"tz-lookup\";",
  };
  const T = "concord-frontend/tests/a.test.tsx", get = (extra = {}) => (f) => ({ ...files, ...extra })[f] ?? "";
  assert.deepEqual(borrowed(T, get()), ["tz-lookup (from server/lib/b.js)"]);
  assert.deepEqual(borrowed(T, get({ "server/lib/b.js": "" })), []);
  assert.deepEqual(borrowed(T, get({ [T]: "vi.mock('../../server/lib/b.js', () => ({}));\nconst r = createRequire(import.meta.url)('../../server/domains/shed.js');" })), []);
});

test("brief and start work on a real tree, and start never overwrites", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "redesign-"));
  try {
    const put = (f, text) => { mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); writeFileSync(path.join(root, f), text); };
    for (const [f, text] of Object.entries(DONE)) if (!f.includes("dossiers")) put(f, text);
    put("scripts/redesign.mjs", readFileSync(SCRIPT, "utf8"));
    execFileSync("git", ["init", "-q"], { cwd: root });
    const go = (...args) => spawnSync(process.execPath, ["scripts/redesign.mjs", ...args], { cwd: root, encoding: "utf8" });
    execFileSync("git", ["add", "."], { cwd: root });

    const brief = go("brief", "shed");
    assert.equal(brief.status, 0, brief.stderr);
    assert.match(brief.stdout, /No screen names these \(1\)[^\n]*\n {2}tool-lend/);

    assert.equal(go("start", "shed").status, 2);
    assert.match(go("start", "shed", "--identity", "The Shed").stdout, /kept {3}docs\/lens-handoffs/);
    assert.equal(readFileSync(path.join(root, "docs/lens-handoffs/shed-handoff.md"), "utf8"), "done");
    assert.match(readFileSync(path.join(root, "docs/lens-dossiers/shed.md"), "utf8"), /no screen named 1 of them: tool-lend/);

    const unfinished = go("check", "shed", "--quick");
    assert.equal(unfinished.status, 1);
    assert.match(unfinished.stdout, /Not wired yet \(1\)/);
    assert.equal(go("brief", "../etc").status, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
