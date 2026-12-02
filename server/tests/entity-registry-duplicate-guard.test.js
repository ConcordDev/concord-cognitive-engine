// Pin: FIX-entity-001 — the registry spawn path (worldmodel.create_entity
// -> createWorldEntity in server.js) must refuse a duplicate name from
// the same creator, mirroring the entity workbench's node-create guard.
// Before the fix the registry path had no duplicate check at all, so two
// identical concepts spawned silently (Pair 7 walk: the registry count
// rose 134->135->136 with no warning).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const srv = readFileSync(join(here, "..", "server.js"), "utf8");
const domain = readFileSync(join(here, "..", "domains", "entity.js"), "utf8");

function functionBody(src, signature) {
  const start = src.indexOf(signature);
  assert.ok(start > -1, `signature found: ${signature}`);
  const next = src.indexOf("\nfunction ", start + signature.length);
  return src.slice(start, next > -1 ? next : undefined);
}

test("createWorldEntity refuses a same-creator duplicate name", () => {
  const body = functionBody(srv, "function createWorldEntity(input = {}) {");
  assert.match(body, /error: "duplicate_name"/);
  assert.match(body, /e\?\.source\?\.createdBy === creator/);
  assert.match(body, /providedName\.trim\(\)\.toLowerCase\(\)/);
  assert.match(body, /An entity with that name already exists\./);
});

test("the guard is creator-scoped and skips generated names and system spawns", () => {
  const body = functionBody(srv, "function createWorldEntity(input = {}) {");
  assert.match(body, /if \(providedName && !needsGenerated\)/);
  assert.match(body, /creator !== "system"/);
});

test("the workbench guard the registry now mirrors is unchanged", () => {
  assert.match(domain, /error: "duplicate_name", message: "An entity with that name already exists\."/);
});
