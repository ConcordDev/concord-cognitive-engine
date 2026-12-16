// materials-name-upfront.test.mjs — FIX-materials-004 up-front remainder
// (Pair 1 Batch 1, Review 3 PARTIAL grade): the refusal half of the cure
// was live (an over-limit save renders the server's refusal in words)
// but the up-front half was not — no cap note named the bound, and the
// empty-name disabled Save carried no hint. The server's enforced bound
// is 160 trimmed characters (server/domains/materials.js: "must be 160
// characters or fewer"); the note names 160, never the 200 that a
// summary claimed — a note naming the wrong bound would be its own
// silent wrong answer. MATERIALS_PANEL_PATH overrides the panel path.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const P = process.env.MATERIALS_PANEL_PATH
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "concord-frontend", "components", "materials", "MaterialsLibraryPanel.tsx");
const src = fs.readFileSync(P, "utf8");

describe("FIX-materials-004 — the name field speaks its limits up front", () => {
  it("a standing cap note names the enforced 160 bound, with a live counter", () => {
    assert.ok(src.includes("Up to 160 characters."));
    assert.ok(src.includes("/160"));
    assert.ok(src.includes('aria-describedby="material-name-hint"'));
  });
  it("over-limit is an inline alert, not a silent state", () => {
    assert.ok(src.includes('role="alert"'));
    assert.ok(src.includes("Name must be 160 characters or fewer"));
  });
  it("the disabled Save says why when the name is empty", () => {
    assert.ok(src.includes("Give it a name to save."));
    assert.ok(src.includes("disabled={!formName.trim() || formName.trim().length > 160}"));
  });
});
