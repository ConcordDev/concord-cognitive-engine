// Home step 10 (dossier 6, 22, 23, HI-002, HI-008, HI-009): quotes on a project, pick sets budget, honest estimates, recalls that matter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

test("two quotes compare; picking one sets the project budget", async () => {
  const ctx = await depthCtx("home-s10a");
  const proj = (await lensRun("home-improvement", "project-add", { params: { name: "TEST Faucet", budget: 100 } }, ctx)).result.project;
  const a = (await lensRun("home-improvement", "pro-add", { params: { name: "TEST Plumber A", trade: "plumbing" } }, ctx)).result.pro;
  const b = (await lensRun("home-improvement", "pro-add", { params: { name: "TEST Plumber B", trade: "plumbing" } }, ctx)).result.pro;
  await lensRun("home-improvement", "pro-quote-add", { params: { proId: a.id, projectId: proj.id, project: "TEST Faucet", amount: 240 } }, ctx);
  const qb = (await lensRun("home-improvement", "pro-quote-add", { params: { proId: b.id, projectId: proj.id, project: "TEST Faucet", amount: 180 } }, ctx)).result.quote;
  const cmp = await lensRun("home-improvement", "project-quotes", { params: { projectId: proj.id } }, ctx);
  assert.deepEqual(cmp.result.quotes.map((q) => q.amount), [180, 240]);
  const pick = await lensRun("home-improvement", "quote-pick", { params: { projectId: proj.id, quoteId: qb.id } }, ctx);
  assert.equal(pick.result.budget, 180);
  const after = await lensRun("home-improvement", "project-quotes", { params: { projectId: proj.id } }, ctx);
  assert.deepEqual(after.result.quotes.map((q) => q.status), ["accepted", "declined"]);
});

test("estimate and permit results say they are rough", async () => {
  const ctx = await depthCtx("home-s10b");
  const e = await lensRun("home-improvement", "projectEstimate", { data: { squareFootage: 100, projectType: "kitchen" } }, ctx);
  assert.equal(e.result.rough, true);
  const p = await lensRun("home-improvement", "permitCheck", { data: { projectType: "roofing" } }, ctx);
  assert.equal(p.result.estimatedCost, "$100\u2013$500");
  assert.match(p.result.note, /vary by city/);
});

test("recall for a dishwasher flags the owned dishwasher first", async () => {
  const ctx = await depthCtx("home-s10c");
  await lensRun("home-improvement", "inventory-add", { params: { name: "TEST dishwasher", purchasePrice: 899 } }, ctx);
  globalThis._concordSTATE.homeImprovementLens.recalls = [
    { id: "r1", product: "Space heater", hazard: "fire", remedy: "refund", recallDate: "2026-11-01" },
    { id: "r2", product: "Bosch dishwasher", hazard: "shock", remedy: "repair", recallDate: "2026-10-01" },
  ];
  const r = await lensRun("home-improvement", "recalls-match", { params: {} }, ctx);
  assert.equal(r.result.recalls[0].id, "r2");
  assert.equal(r.result.recalls[0].ownedItem.name, "TEST dishwasher");
  assert.equal(r.result.matchedCount, 1);
});
