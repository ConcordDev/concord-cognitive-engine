// Crafting/blueprints — full DTU spec, not title alone (generation audit item 4)
//
// POST /api/blueprints/from-dtu used to generate a recipe from the source
// DTU's title alone: the route read row.title and never opened the DTU's
// content. The fix reads the full spec/materials/constraints — from an
// explicit `spec` in the request body, or by decrypting the source DTU —
// and hands it to the AI prompt, so the recipe is generated FROM the
// design instead of guessed from its name.
//
// These tests cover the two pure pieces: extractDtuSpec (the spec
// reader, server/lib/blueprint-spec.js) and TASK_PROMPTS.blueprintCraftingRecipe
// (the prompt, server/lib/prompt-registry.js). The Express route itself
// needs better-sqlite3 + a stubbed brain, so its integration test runs at
// desk/CI; these pure tests are the fail-without / pass-with gate here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { extractDtuSpec } from "../lib/blueprint-spec.js";
import { TASK_PROMPTS } from "../lib/prompt-registry.js";

const MATERIAL_IDS = ["stone", "clay", "wood", "iron_ore", "steel"];

// ── extractDtuSpec ─────────────────────────────────────────────────────

test("extractDtuSpec returns null when the payload carries no usable spec", () => {
  assert.equal(extractDtuSpec(null), null);
  assert.equal(extractDtuSpec(undefined), null);
  assert.equal(extractDtuSpec("a string"), null);
  assert.equal(extractDtuSpec({}), null);
  assert.equal(extractDtuSpec({ title: "Oak Table" }), null);
});

test("extractDtuSpec pulls a spec object from payload.spec", () => {
  const spec = extractDtuSpec({
    title: "Iron Sword",
    spec: {
      name: "Iron Sword",
      output_type: "sword",
      output_subtype: "sword",
      enchantments: ["fire"],
      materials: [{ id: "iron_ore", quantity: 5 }],
      constraints: ["must be one-handed"],
    },
  });
  assert.ok(spec);
  assert.equal(spec.name, "Iron Sword");
  assert.equal(spec.output_subtype, "sword");
  assert.deepEqual(spec.enchantments, ["fire"]);
  assert.deepEqual(spec.materials, [{ id: "iron_ore", quantity: 5 }]);
  assert.deepEqual(spec.constraints, ["must be one-handed"]);
});

test("extractDtuSpec pulls top-level materials and constraints", () => {
  const spec = extractDtuSpec({
    title: "Oak Table",
    materials: [{ id: "wood", quantity: 6 }],
    constraints: ["seats four"],
  });
  assert.ok(spec);
  assert.deepEqual(spec.materials, [{ id: "wood", quantity: 6 }]);
  assert.deepEqual(spec.constraints, ["seats four"]);
});

test("extractDtuSpec reads a nested data.spec", () => {
  const spec = extractDtuSpec({
    title: "Gadget",
    data: { spec: { name: "Gadget", output_type: "gadget", output_subtype: "gadget" } },
  });
  assert.ok(spec);
  assert.equal(spec.output_type, "gadget");
});

test("extractDtuSpec carries a description and properties", () => {
  const spec = extractDtuSpec({
    title: "Staff",
    description: "A staff carved from enchanted wood",
    properties: { weight: "light", glow: "blue" },
  });
  assert.ok(spec);
  assert.equal(spec.description, "A staff carved from enchanted wood");
  assert.deepEqual(spec.properties, { weight: "light", glow: "blue" });
});

test("extractDtuSpec ignores empty or non-object spec fields", () => {
  const spec = extractDtuSpec({ spec: {}, materials: "not an array" });
  assert.equal(spec, null);
});

// ── blueprintCraftingRecipe ────────────────────────────────────────────

test("blueprintCraftingRecipe without a spec is the title-only prompt", () => {
  const prompt = TASK_PROMPTS.blueprintCraftingRecipe({
    designTitle: "Oak Table",
    materialIds: MATERIAL_IDS,
  });
  assert.ok(prompt.includes('"Oak Table"'));
  assert.ok(!prompt.includes("Design spec"));
});

test("blueprintCraftingRecipe with a spec carries the spec, not just the title", () => {
  const prompt = TASK_PROMPTS.blueprintCraftingRecipe({
    designTitle: "Iron Sword",
    materialIds: MATERIAL_IDS,
    spec: {
      name: "Iron Sword",
      output_subtype: "sword",
      materials: [{ id: "iron_ore", quantity: 5 }],
      constraints: ["must be one-handed"],
    },
  });
  assert.ok(prompt.includes('"Iron Sword"'));
  assert.ok(prompt.includes("Design spec"));
  assert.ok(prompt.includes("iron_ore"));
  assert.ok(prompt.includes("must be one-handed"));
  // The allowed-materials constraint still stands — the AI must not
  // invent materials outside the spec or the allowed list.
  assert.ok(prompt.includes("iron_ore"));
  assert.ok(prompt.includes("Only use material IDs from the allowed list"));
});
