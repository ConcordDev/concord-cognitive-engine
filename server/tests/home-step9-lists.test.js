// Home step 9 (dossier 10, 24, HI-010): one projects list (DIY is a kind), one shopping list with sections, purchases move Spent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

test("DIY projects join the one list once", async () => {
  const ctx = await depthCtx("home-s9a");
  const a = await lensRun("home-improvement", "project-import", { params: { items: [{ name: "TEST Faucet swap", budget: 120 }] } }, ctx);
  assert.equal(a.result.imported, 1);
  const b = await lensRun("home-improvement", "project-import", { params: { items: [{ name: "test faucet SWAP" }] } }, ctx);
  assert.equal(b.result.imported, 0);
  const l = await lensRun("home-improvement", "project-list", { params: {} }, ctx);
  const p = l.result.projects.find((x) => x.name === "TEST Faucet swap");
  assert.equal(p.kind, "diy");
  const c = await lensRun("home-improvement", "project-add", { params: { name: "TEST Roof", kind: "contractor", budget: 5000 } }, ctx);
  assert.equal(c.result.project.kind, "contractor");
});

test("one shopping list: groceries and project items in two sections; a $40 purchase makes Spent $40", async () => {
  const ctx = await depthCtx("home-s9b");
  const proj = (await lensRun("home-improvement", "project-add", { params: { name: "TEST Shelf", budget: 200 } }, ctx)).result.project;
  await lensRun("home-improvement", "shopping-add", { params: { name: "TEST milk", section: "groceries", price: 3 } }, ctx);
  const item = (await lensRun("home-improvement", "shopping-add", { params: { name: "TEST brackets", projectId: proj.id, price: 40 } }, ctx)).result.item;
  assert.equal(item.section, "project");
  const list = await lensRun("home-improvement", "shopping-list", { params: {} }, ctx);
  const by = Object.fromEntries(list.result.sections.map((x) => [x.key, x.count]));
  assert.equal(by.groceries, 1);
  assert.equal(by.project, 1);
  await lensRun("home-improvement", "shopping-toggle", { params: { id: item.id } }, ctx);
  const after = await lensRun("home-improvement", "project-list", { params: {} }, ctx);
  assert.equal(after.result.projects.find((x) => x.id === proj.id).spent, 40);
});
