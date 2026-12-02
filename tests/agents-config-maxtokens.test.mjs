// agents-config-maxtokens.test.mjs — Review 3's sibling finding to
// FIX-agents-011 (Pair 1 Batch 1): the Edit configuration Max Tokens
// field silently clamped a typed -1 to 1 (and an empty field to 4096,
// and 999999 to 200000) with no message. The save now refuses out-of-
// range values in words, and the field keeps the member's raw text so
// what was typed is what gets judged. FLEET_PANEL_PATH overrides the
// component path so the same pin runs against a pristine copy.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PATH = process.env.FLEET_PANEL_PATH
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "concord-frontend", "components", "agents", "FleetPanel.tsx");
const src = fs.readFileSync(PATH, "utf8");

describe("agents Edit configuration — Max Tokens speaks its limits", () => {
  it("the silent clamp is gone from the save patch", () => {
    assert.ok(!src.includes("Math.max(1, Math.min(cfgMaxTokens"), "clamp still present");
    assert.ok(!src.includes("Math.max(0, Math.min(cfgTemp"), "temperature clamp still present");
  });
  it("save refuses out-of-range values in words before patching", () => {
    assert.ok(src.includes("setCfgError('Max tokens must be a whole number.')"));
    assert.ok(src.includes("setCfgError('Max tokens must be 1 or more.')"));
    assert.ok(src.includes("setCfgError('Max tokens must be 200,000 or less.')"));
    assert.ok(src.includes("setCfgError('Temperature must be between 0 and 2.')"));
  });
  it("the field keeps raw text and states its bound up front", () => {
    assert.ok(src.includes('useState(\'4096\')'), "raw-text state missing");
    assert.ok(src.includes('inputMode="numeric"'), "numeric input mode missing");
    assert.ok(src.includes("Whole number, 1 to 200,000."), "standing hint missing");
  });
});
