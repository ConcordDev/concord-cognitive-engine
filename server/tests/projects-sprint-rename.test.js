// FIX-projects-001 pin (ESM) — sprints must be renameable: the
// domain gains a sprint-rename verb (owner-scoped, name validated
// like create) and the Sprints panel wires a Rename control to it.
// Pristine behaviour: no sprint-rename verb exists, so the captured
// action map has no such key and the panel offers no rename control.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { default: registerProjectsActions } = await import("../domains/projects.js");

function capture() {
  const actions = new Map();
  registerProjectsActions((domain, name, fn) => actions.set(`${domain}:${name}`, fn));
  return actions;
}

function seed() {
  const sprints = new Map();
  sprints.set("user-a", [{ id: "spr_1", projectId: "p1", name: "Old Name", startDate: "2026-12-01", endDate: "2026-12-14", status: "active", createdAt: "2026-12-01T00:00:00.000Z" }]);
  sprints.set("user-b", [{ id: "spr_2", projectId: "p2", name: "B Sprint", startDate: "2026-12-01", endDate: "2026-12-14", status: "active", createdAt: "2026-12-01T00:00:00.000Z" }]);
  globalThis._concordSTATE = { projectsLens: { sprints } };
}

const ctxA = { userId: "user-a", actor: { userId: "user-a" } };

describe("FIX-projects-001 sprint rename", () => {
  it("the verb renames the caller's sprint and validates the name", () => {
    seed();
    const actions = capture();
    const rename = actions.get("projects:sprint-rename");
    assert.equal(typeof rename, "function", "a sprint-rename verb is registered");
    const ok = rename(ctxA, null, { id: "spr_1", name: "New Name" });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.sprint.name, "New Name");
    const blank = rename(ctxA, null, { id: "spr_1", name: "   " });
    assert.equal(blank.ok, false, "a blank name is refused");
  });

  it("the verb cannot touch another user's sprint", () => {
    seed();
    const actions = capture();
    const rename = actions.get("projects:sprint-rename");
    const cross = rename(ctxA, null, { id: "spr_2", name: "Hijacked" });
    assert.equal(cross.ok, false, "another user's sprint is not found in the caller's list");
  });

  it("the Sprints panel wires a Rename control to the verb", () => {
    const panel = fs.readFileSync(
      path.join(here, "..", "..", "concord-frontend", "components", "projects", "PjSprintsPanel.tsx"),
      "utf8"
    );
    assert.ok(panel.includes("'sprint-rename'"), "the panel calls the sprint-rename verb");
    assert.ok(panel.includes("Rename sprint"), "the row carries a labelled Rename control");
  });
});
