// P5: adherence counts only the days the schedule has existed.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerRx from "../domains/pharmacy.js";

const A = new Map();
before(() => registerRx((d, n, fn) => A.set(`${d}.${n}`, fn)));
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const u = { actor: { userId: "u1" }, userId: "u1" };
const c = (n, p = {}) => A.get(`pharmacy.${n}`)(u, {}, p);

describe("adherence denominator", () => {
  it("a schedule made today with its one dose taken is 100%, not 3%", () => {
    const m = c("med-add", { name: "warfarin", strength: "5 mg", quantity: 30 }).result.medication;
    c("schedule-set", { medId: m.id, times: ["18:00"] });
    c("dose-log", { medId: m.id, status: "taken", scheduledTime: "18:00" });
    const d = c("med-detail", { id: m.id }).result;
    assert.equal(d.adherence30d.scheduled, 1);
    assert.equal(d.adherence30d.pct, 100);
  });
  it("two doses a day for a schedule two days old counts four", () => {
    const m = c("med-add", { name: "x", strength: "1 mg", quantity: 30 }).result.medication;
    const S = globalThis._concordSTATE.pharmacyLens;
    c("schedule-set", { medId: m.id, times: ["08:00", "20:00"] });
    const sch = [...(S.schedules.values())][0];
    sch.createdAt = new Date(Date.now() - 86400000).toISOString();
    c("dose-log", { medId: m.id, status: "taken" });
    const d = c("med-detail", { id: m.id }).result;
    assert.equal(d.adherence30d.scheduled, 4);
    assert.equal(d.adherence30d.pct, 25);
  });
  it("a legacy schedule with no start and no doses has no percentage", () => {
    const m = c("med-add", { name: "y", strength: "1 mg", quantity: 30 }).result.medication;
    c("schedule-set", { medId: m.id, times: ["08:00"] });
    const S = globalThis._concordSTATE.pharmacyLens;
    delete [...S.schedules.values()][0].createdAt;
    assert.equal(c("med-detail", { id: m.id }).result.adherence30d.pct, null);
  });
});
