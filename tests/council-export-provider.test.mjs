// NT-council-export_nothing-147 pin: the shared Export read answered
// nothing-to-export while a 48-entry Audit Trail stood (B2 live walk,
// 2026-12-08 17:21–17:27 EST) — council records live in
// STATE.councilLens under the "_shared" key, which the generic state
// leg (per-user-keyed bags) never reads. The cure registers a lens
// export provider for 'council'. The provider's live behaviour was also
// exercised end to end in the stub-state harness (harness.mjs): the
// caller's own audit entries, proposal, meeting, action, and decision
// return; another member's records do not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const council = readFileSync(
  path.join(root, "server/domains/council.js"),
  "utf8",
);

function providerBody() {
  const start = council.indexOf('registerLensExportProvider("council"');
  assert.notEqual(start, -1, "no council export provider registered");
  // The provider callback ends at the closing of the register call: the
  // next section marker after it.
  const end = council.indexOf("// ── Meetings:", start);
  assert.notEqual(end, -1);
  return council.slice(start, end);
}

test("a council export provider is registered", () => {
  assert.match(council, /import \{ registerLensExportProvider \} from "\.\.\/lib\/lens-export\.js";/);
  assert.match(council, /registerLensExportProvider\("council", \(ctx\) => \{/);
});

test("the provider reads the shared council state", () => {
  const body = providerBody();
  assert.match(body, /const s = getCouncilState\(\);/);
  assert.match(body, /cShared\(s\.audit\)/);
  assert.match(body, /cShared\(s\.proposals\)/);
  assert.match(body, /cShared\(s\.meetings\)/);
  assert.match(body, /cShared\(s\.actions\)/);
  assert.match(body, /cShared\(s\.decisions\)/);
});

test("the provider returns nothing without a signed-in caller", () => {
  const body = providerBody();
  assert.match(body, /const userId = cUser\(ctx\);/);
  assert.match(body, /if \(!userId\) return \[\];/);
});

test("rows carry the council shapes, caller-scoped by authorId", () => {
  const body = providerBody();
  assert.match(body, /r\.authorId === userId/);
  assert.match(body, /type: "audit-entry"/);
  assert.match(body, /type: "proposal"/);
  assert.match(body, /type: "meeting"/);
  assert.match(body, /type: "action"/);
  assert.match(body, /type: "decision"/);
});

test("other members' records stay out of the export", () => {
  const body = providerBody();
  // The scoping mechanism, not the comment above the registration:
  // every record kind passes through the authorId === caller filter.
  assert.match(body, /const own = \(arr\) => \(Array\.isArray\(arr\) \? arr : \[\]\)\.filter\(\(r\) => r && r\.authorId === userId\);/);
  assert.match(body, /own\(cShared\(s\.audit\)\)/);
  assert.match(body, /own\(cShared\(s\.proposals\)\)/);
  assert.match(body, /own\(cShared\(s\.meetings\)\)/);
  assert.match(body, /own\(cShared\(s\.actions\)\)/);
  assert.match(body, /own\(cShared\(s\.decisions\)\)/);
});
