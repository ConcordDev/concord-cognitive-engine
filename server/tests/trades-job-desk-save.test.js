import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerTradesActions from "../domains/trades.js";

const ACTIONS = new Map();
const call = (name, userId, params = {}) => ACTIONS.get(name)({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, params);
let saves = 0;
let job;
before(() => registerTradesActions((_d, name, fn) => ACTIONS.set(name, fn)));
beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => { saves++; };
  const customer = call("customer-upsert", "ana", { name: "Bo" }).result.customer;
  job = call("job-create", "ana", { customerId: customer.id, description: "Fix sink" }).result.job;
  saves = 0;
});

describe("trades.job-desk-save", () => {
  it("keeps the tools' entries on the job, one field at a time", () => {
    assert.equal(call("job-desk-save", "ana", { id: job.id, desk: { phases: [{ id: "a" }], value: 250 } }).ok, true);
    assert.equal(call("job-desk-save", "ana", { id: job.id, desk: { changeOrders: [{ id: "c" }], description: "Fix tap", startDate: "2026-02-01" } }).ok, true);
    const [saved] = call("job-list", "ana").result.jobs;
    assert.deepEqual(saved.desk, { phases: [{ id: "a" }], value: 250, changeOrders: [{ id: "c" }] });
    assert.equal(saved.description, "Fix tap");
    assert.equal(saved.scheduledFor, "2026-02-01");
    assert.equal(saves, 2);
  });

  it("refuses someone else's job and bad fields, and changes nothing", () => {
    const refused = [
      call("job-desk-save", "eve", { id: job.id, desk: { value: 1 } }),
      call("job-desk-save", "ana", { id: job.id }),
      call("job-desk-save", "ana", { id: job.id, desk: { phases: "x" } }),
      call("job-desk-save", "ana", { id: job.id, desk: { value: -1 } }),
      call("job-desk-save", "ana", { id: job.id, desk: { description: " " } }),
      call("job-desk-save", "ana", { id: job.id, desk: { photos: Array(1001).fill({}) } }),
      call("job-desk-save", "ana", { id: job.id, desk: { phases: [{ name: "x".repeat(500_001) }] } }),
    ];
    assert.deepEqual(refused.map((r) => r.ok), Array(7).fill(false));
    assert.equal(call("job-list", "ana").result.jobs[0].desk, undefined);
    assert.equal(saves, 0);
  });

  it("ignores fields it doesn't know", () => {
    call("job-desk-save", "ana", { id: job.id, desk: { status: "paid", evil: 1 } });
    const [saved] = call("job-list", "ana").result.jobs;
    assert.equal(saved.status, "unassigned");
    assert.deepEqual(saved.desk, {});
  });
});

describe("trades job photos", () => {
  it("stores a picture and deletes only the owner's", () => {
    const photo = call("job-photos-add", "ana", { jobId: job.id, url: "data:image/jpeg;base64,AAAA" }).result.photo;
    assert.equal(call("job-photos-delete", "eve", { id: photo.id }).ok, false);
    assert.equal(call("job-photos-delete", "ana", { id: photo.id }).ok, true);
    assert.equal(call("job-photos-list", "ana", { jobId: job.id }).result.photos.length, 0);
  });

  it("refuses scripts and oversize pictures", () => {
    assert.match(call("job-photos-add", "ana", { jobId: job.id, url: "javascript:alert(1)" }).error, /picture/);
    assert.match(call("job-photos-add", "ana", { jobId: job.id, url: `data:image/png;base64,${"A".repeat(2_000_001)}` }).error, /too large/);
  });
});
