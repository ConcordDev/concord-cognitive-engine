// Step 13 (HR dossier): org design and HR read and write the SAME people.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

describe("org design on HR's one employee store", () => {
  let ctx;
  before(async () => { ctx = await depthCtx("organ-one-store"); });

  it("a person added in HR (the Rack) appears in the org chart", async () => {
    const add = await lensRun("hr", "employee-add", { params: { name: "Rosa Diaz", title: "Cook", department: "Kitchen", payType: "hourly", hourlyRate: 20 } }, ctx);
    assert.equal(add.ok, true);
    const list = await lensRun("organ", "roster-list", {}, ctx);
    const rosa = list.result.employees.find((e) => e.name === "Rosa Diaz");
    assert.ok(rosa, "Rosa is in the org roster");
    assert.equal(rosa.id, add.result.employee.id);
    assert.equal(rosa.compensation, 41600, "hourly pay is annualised at 2080 hours");
    assert.equal(rosa.compensationBasis, "annualised_hourly");
    assert.equal(JSON.stringify(list.result.tree).includes("Rosa Diaz"), true);
  });

  it("a person added in org design appears in HR's list", async () => {
    const up = await lensRun("organ", "employee-upsert", { params: { name: "Omar Lee", title: "Lead", department: "Floor", compensation: 70000, location: "Austin", level: "L3" } }, ctx);
    assert.equal(up.ok, true);
    const hr = await lensRun("hr", "employee-list", {}, ctx);
    const omar = hr.result.employees.find((e) => e.name === "Omar Lee");
    assert.ok(omar);
    assert.equal(omar.salary, 70000);
    const back = await lensRun("organ", "roster-list", {}, ctx);
    assert.equal(back.result.employees.find((e) => e.name === "Omar Lee").location, "Austin");
  });

  it("average comp is not $0 when pay exists", async () => {
    const r = await lensRun("organ", "comp-rollup", {}, ctx);
    assert.equal(r.ok, true);
    assert.ok(r.result.avgComp > 0);
  });

  it("removing a person offboards them in HR instead of erasing their history", async () => {
    const hr = await lensRun("hr", "employee-list", {}, ctx);
    const omar = hr.result.employees.find((e) => e.name === "Omar Lee");
    const rm = await lensRun("organ", "employee-remove", { params: { id: omar.id } }, ctx);
    assert.equal(rm.ok, true);
    assert.equal(rm.result.offboarded, true);
    const all = await lensRun("hr", "employee-list", { params: { includeInactive: true } }, ctx);
    assert.equal(all.result.employees.find((e) => e.id === omar.id).status, "terminated");
  });

  it("a CSV import with mode replace never wipes the team", async () => {
    const before = (await lensRun("hr", "employee-list", {}, ctx)).result.count;
    const r = await lensRun("organ", "hris-import", { params: { mode: "replace", csv: "name,department,email\nNew Hire,Floor,new@x.test" } }, ctx);
    assert.equal(r.ok, true);
    assert.equal(r.result.mode, "merge");
    const after = (await lensRun("hr", "employee-list", {}, ctx)).result.count;
    assert.equal(after, before + 1);
  });

  it("open requisitions stay on the org side and never become HR people", async () => {
    await lensRun("organ", "employee-upsert", { params: { name: "Open: Sous chef", status: "open_req", department: "Kitchen" } }, ctx);
    const hr = await lensRun("hr", "employee-list", { params: { includeInactive: true } }, ctx);
    assert.equal(hr.result.employees.some((e) => /Sous chef/.test(e.name)), false);
    const org = await lensRun("organ", "roster-list", {}, ctx);
    assert.equal(org.result.openReqCount, 1);
  });

  it("migrates an old organ-only roster into HR once, matching people by email and keeping reporting lines", async () => {
    const mctx = await depthCtx("organ-one-store-migrate");
    const uid = mctx?.actor?.userId || mctx?.userId;
    const exist = await lensRun("hr", "employee-add", { params: { name: "Ana Ruiz", email: "ana@x.test", department: "Floor" } }, mctx);
    const STATE = globalThis._concordSTATE;
    if (!STATE.organLens) STATE.organLens = {};
    if (!(STATE.organLens.roster instanceof Map)) STATE.organLens.roster = new Map();
    STATE.organLens.roster.set(uid, [
      { id: "old_boss", name: "Boss Man", title: "Owner", department: "Mgmt", managerId: null, email: "", location: "NYC", compensation: 90000, startDate: "2020-01-01", level: "L5", status: "active", skills: [], role: "" },
      { id: "old_ana", name: "Ana R.", title: "", department: "Floor", managerId: "old_boss", email: "ANA@x.test", location: "Dallas", compensation: 0, startDate: "", level: "L2", status: "active", skills: ["grill"], role: "" },
      { id: "old_req", name: "Open: host", title: "", department: "Floor", managerId: "old_boss", email: "", location: "", compensation: 0, startDate: "", level: "", status: "open_req", skills: [], role: "" },
    ]);
    const first = await lensRun("organ", "roster-list", {}, mctx);
    assert.equal(first.result.employees.length, 3, "boss + Ana (matched, not duplicated) + open req");
    const ana = first.result.employees.find((e) => e.email.toLowerCase() === "ana@x.test");
    assert.equal(ana.id, exist.result.employee.id, "matched to the HR person by email");
    assert.equal(ana.location, "Dallas");
    const boss = first.result.employees.find((e) => e.name === "Boss Man");
    assert.equal(ana.managerId, boss.id, "reporting line survived the id remap");
    const second = await lensRun("organ", "roster-list", {}, mctx);
    assert.equal(second.result.employees.length, 3, "running again changes nothing");
    assert.equal((await lensRun("hr", "employee-list", {}, mctx)).result.count, 2);
    assert.equal(STATE.organLens.roster.has(uid), false, "the old roster is retired");
  });
});

