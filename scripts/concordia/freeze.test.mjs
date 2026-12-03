// P0-29 pin — the legacy-client freeze (CONCORDIA_PLAN.md row 938).
//
// MODEL STATED ON ITS FACE: content assertions against the checked-out
// tree — the freeze banners exist on the three named surfaces, and the
// frozen trees SURVIVE (the row is retire-don't-delete; a pin that only
// checked banners would pass a tree that deleted the clients and kept
// the notes). The no-code-changed property is a diff property, verified
// at commit time from the commit's file list, not by this pin; the
// /godot-ws gateway's survival is asserted by its files' presence.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const countFiles = (rel) => fs.readdirSync(path.join(ROOT, rel), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;

describe("P0-29 freeze banners (frozen, Unity canonical)", () => {
  it("the R3F src tree carries its README banner", () => {
    const t = read("apps/concordia-living-world/src/README.md");
    assert.match(t, /FROZEN/);
    assert.match(t, /Unity is canonical/);
    assert.match(t, /not deleted/i);
  });
  it("the Godot runtime notes carry the banner at their head", () => {
    for (const rel of ["world-lens-godot/HOW_TO_RUN.md", "world-lens-godot/PHASE2_CLIENT.md"]) {
      assert.match(read(rel).slice(0, 700), /FROZEN — Unity is canonical/, rel);
    }
  });
});

describe("P0-29 retire-don't-delete (the frozen trees survive)", () => {
  it("the legacy trees are still here", () => {
    assert.ok(countFiles("apps/concordia-living-world/src") >= 60, "R3F src tree (65 files at premise)");
    assert.ok(fs.existsSync(path.join(ROOT, "world-lens-godot/project.godot")), "Godot project survives");
    assert.ok(countFiles("world-lens-godot") >= 50, "Godot tree survives");
  });
  it("the /godot-ws gateway is untouched and present", () => {
    assert.ok(fs.existsSync(path.join(ROOT, "server/lib/godot-gateway.js")));
    assert.ok(fs.existsSync(path.join(ROOT, "server/lib/gateway-fanout.js")));
  });
});
