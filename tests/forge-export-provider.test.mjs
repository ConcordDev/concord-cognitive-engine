// NT-forge-export_nothing-124 pin: the shared Export read answered
// nothing-to-export while one project stood (B2 live walk,
// 2026-12-08 17:21–17:27 EST) — forge projects live in
// STATE.forgeLens.projects, a per-user Map of projectId -> project,
// and the records carry projectId/appName, not id/title/name, so the
// generic state leg never reads them. The cure registers a lens export
// provider for 'forge'. The provider's live behaviour was also
// exercised end to end in the stub-state harness (harness.mjs): the
// caller's project returns; another user's project does not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const forge = readFileSync(
  path.join(root, "server/domains/forge.js"),
  "utf8",
);

function providerBody() {
  const start = forge.indexOf('registerLensExportProvider("forge"');
  assert.notEqual(start, -1, "no forge export provider registered");
  // The provider callback ends at the closing of the register call: the
  // next section marker after it.
  const end = forge.indexOf("// ── createProject", start);
  assert.notEqual(end, -1);
  return forge.slice(start, end);
}

test("a forge export provider is registered", () => {
  assert.match(forge, /import \{ registerLensExportProvider \} from "\.\.\/lib\/lens-export\.js";/);
  assert.match(forge, /registerLensExportProvider\("forge", \(ctx\) => \{/);
});

test("the provider reads the caller's projects via userProjects", () => {
  const body = providerBody();
  assert.match(body, /const projects = userProjects\(ctx\);/);
  assert.match(body, /for \(const p of projects\.values\(\)\) \{/);
  assert.match(body, /if \(!p \|\| !p\.projectId\) continue;/);
});

test("the provider returns nothing without a signed-in caller", () => {
  const body = providerBody();
  assert.match(body, /const uid = userId\(ctx\);/);
  assert.match(body, /if \(!uid \|\| uid === "anon"\) return \[\];/);
});

test("rows carry projectId/appName with millisecond timestamps as ISO", () => {
  const body = providerBody();
  assert.match(body, /id: p\.projectId,/);
  assert.match(body, /type: "project",/);
  assert.match(body, /title: p\.appName \|\| "Untitled forge project",/);
  assert.match(body, /new Date\(p\.createdAt\)\.toISOString\(\)/);
  assert.match(body, /new Date\(latest\.createdAt\)\.toISOString\(\)/);
});

test("the provider scopes to the caller's own projects", () => {
  const body = providerBody();
  assert.match(body, /userProjects\(ctx\)/);
  assert.match(body, /uid === "anon"/);
});
