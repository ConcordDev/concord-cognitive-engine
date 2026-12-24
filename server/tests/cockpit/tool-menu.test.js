process.env.EMBEDDINGS_ENABLED = "false";
import test from "node:test";
import assert from "node:assert/strict";
import { buildToolMenu, menuSchemaBlock } from "../../lib/cockpit/tool-menu.js";
import { MODEL_PROFILES } from "../../lib/cockpit/model-caps.js";
import { TOOL_SCHEMA_BLOCK } from "../../lib/chat-agent.js";
import { recipeForGoal } from "../../lib/chat/tool-recipes/index.js";

const f = () => {};
const lensActions = new Map([["physics.power", f], ["tasks.task-add", f], ["tasks.list", f]]);
const ids = (r) => r.menu.map((m) => m.id);
test("semantic candidates stay inside the allowed set and outages preserve lexical results", async () => {
  const args = { goal: "locate my diary", profile: "local-2b", allowTools: ["dtu_search", "web_search"] };
  const r = await buildToolMenu({ ...args, embed: async (text, type) => type === "query" || text.startsWith("dtu_search:") ? [1, 0] : [0, 1] });
  assert.equal(r.reasons.dtu_search, "semantic");
  const failed = await buildToolMenu({ ...args, embed: async () => { throw Error("offline"); } });
  assert.deepEqual(ids(failed), ids(await buildToolMenu(args)));
});

for (const [goal, first, recipe] of [
  ["convert 2 kN to N", "list_recipes", "unit_conversion"],
  ["check column buckling", "list_recipes", "column_buckling"],
  ["Size a column for 100 kN", "list_recipes", "column_buckling"],
  ["size a steel column 3 m tall", "list_recipes", "column_buckling"],
  ["size a footbridge beam", "list_recipes", "beam_sizing"],
  ["compare steel and aluminum", "list_recipes", "material_compare"],
  ["calculate heat conduction through a wall", "list_recipes", "wall_conduction"],
  ["calculate pressure drop in a pipe", "list_recipes", "pipe_flow"],
  ["check pressure vessel stress", "list_recipes", "pressure_vessel"],
  ["balance the reaction H2 + O2 -> H2O", "list_recipes", "reaction_balance"],
  ["calculate the average of these numbers", "run_compute"],
  ["search the web for heat pump prices", "web_search"],
  ["find my notes on thermodynamics", "dtu_search"],
  ["look up the weather in Portland", "get_live_data"],
  ["write a new DTU note about cats", "create_dtu"],
]) {
  test(`routing: ${goal}`, async () => {
    const menu = ids(await buildToolMenu({ goal, profile: "local-2b", lensActions }));
    assert.equal(menu[0], first);
    assert.equal(recipeForGoal(goal), recipe ?? null);
    if (recipe) assert.ok(menu.includes("run_recipe"));
  });
}
test("ambiguous everyday subjects do not select an engineering calculation", () => {
  for (const goal of ["Evaluate my column for the newspaper", "Check my steel order status",
    "calculate units sold", "calculate the average of a spreadsheet column", "size a beam and a column"]) {
    assert.equal(recipeForGoal(goal), null, goal);
  }
});
test("sharing a word with a recipe is not enough to take over the request", () => {
  for (const goal of [
    "compare steel suppliers near me",
    "compare steel and aluminum suppliers near me",
    "compare steel prices",
    "calculate reaction time",
    "calculate the reaction forces on a bridge",
    "check the community reaction to the update",
    "check my wall posts",
    "check the wall for new messages",
    "calculate the paint needed for a wall",
    "compare aluminum siding contractors",
    "check the pipe dream project",
    "estimate cost to replace a pipe",
    "check the vessel schedule",
    "calculate equation of a line",
    "balance my budget",
    "balance my checking account",
    "convert this document to pdf",
    "convert leads into customers",
    "check the spreadsheet column",
    "calculate the column total",
    "compare beam apps",
    "check laser beam alignment",
    "estimate conduction of the meeting",
    "size a t-shirt",
    "compare material costs for my kitchen",
    "check the thickness of the ice",
    "check my blood pressure",
    "compare study material",
    "evaluate steel stocks",
  ]) assert.equal(recipeForGoal(goal), null, goal);
  for (const [goal, id] of [
    ["check a column 2.5 m long with 80 kN", "column_buckling"],
    ["compare steel versus aluminum for stiffness", "material_compare"],
    ["balance the chemical equation Fe + O2 -> Fe2O3", "reaction_balance"],
    ["calculate heat loss through a brick wall 0.2 m thick", "wall_conduction"],
  ]) assert.equal(recipeForGoal(goal), id, goal);
});
test("a narrow agent sees allowed tools before menu truncation", async () => {
  const r = await buildToolMenu({ goal: "search the web for cats", profile: "local-2b", allowTools: ["export_dtu"] });
  assert.deepEqual(ids(r), ["export_dtu"]);
});

test("web search goal", async () => {
  const r = await buildToolMenu({ goal: "search the web for heat pump prices", profile: "local-2b", lensActions });
  assert.ok(ids(r).includes("web_search"));
  assert.ok(r.menu.length <= 6);
});
test("declared tool leads, its first fallback follows", async () => {
  const r = await buildToolMenu({ goal: "x", declaredTool: "run_recipe", profile: "local-2b", lensActions });
  assert.deepEqual(ids(r).slice(0, 2), ["run_recipe", "run_compute"]);
});
test("lens context pulls that lens's actions", async () => {
  const r = await buildToolMenu({ goal: "add a task to buy milk", lensContext: "tasks", profile: "local-2b", lensActions });
  assert.ok(ids(r).includes("lens:tasks.task-add"));
});
test("every profile respects maxMenu", async () => {
  for (const [name, p] of Object.entries(MODEL_PROFILES)) {
    const r = await buildToolMenu({ goal: "add a task and search the web and compute and record a log", profile: name, lensActions });
    assert.ok(r.menu.length <= p.maxMenu, name);
  }
});
test("exclude removes a tool", async () => {
  const r = await buildToolMenu({ goal: "search the web", profile: "local-2b", lensActions, exclude: ["web_search"] });
  assert.ok(!ids(r).includes("web_search"));
});
test("negative control: an unknown declared tool does not throw or appear", async () => {
  const r = await buildToolMenu({ goal: "x", declaredTool: "nope", profile: "local-2b", lensActions });
  assert.ok(!ids(r).includes("nope"));
});
test("menuSchemaBlock narrows the real block", () => {
  const block = menuSchemaBlock([
    { id: "web_search" }, { id: "run_compute" }, { id: "dtu_search" },
  ], TOOL_SCHEMA_BLOCK);
  assert.ok(block);
  assert.ok(block.includes("- web_search:"));
  assert.ok(!block.includes("- generate_image:"));
});
test("menuSchemaBlock returns null when too little survives", () => {
  assert.equal(menuSchemaBlock([{ id: "nope" }], "- a: x\n- b: y"), null);
});
