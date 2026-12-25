// server/tests/studio-sound-library.test.js
//
// An agent can find any sound in the studio's library and put it in a real
// song: it waits on the project, only for people who can edit that project,
// until the studio says it is placed and saved.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerStudioActions from "../domains/studio.js";
import { MAX_WAITING } from "../lib/studio-sounds.js";

const ACTIONS = new Map();
const call = (name, ctx, params = {}) => ACTIONS.get(name)(ctx, { id: null, data: {}, meta: {} }, params);
const naz = { actor: { userId: "u_naz" }, userId: "u_naz" };
const other = { actor: { userId: "u_other" }, userId: "u_other" };
let projectId;

before(() => registerStudioActions((_domain, name, fn) => ACTIONS.set(name, fn)));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  projectId = call("project-create", naz, { name: "Night drive", daw: { id: "x", title: "Night drive", tracks: [] } }).result.project.id;
});

describe("browsing", () => {
  const find = (params) => call("sounds-browse", naz, params).result;

  it("finds sounds by name, mood and kind, closest first", () => {
    assert.equal(find({ query: "grand piano" }).sounds[0].id, "rec:grand-piano");
    const rain = find({ query: "rain", kind: "effect" });
    assert.ok(rain.sounds.length > 1 && rain.sounds.every((s) => s.id.startsWith("fx:")));
    assert.ok(find({ query: "jazz drums" }).sounds.some((s) => s.id === "drums:kit-jazz"));
    assert.equal(find({ query: "zzzqqq" }).total, 0);
  });

  it("says how much there is of each kind, and keeps answers short", () => {
    const all = find({});
    assert.equal(all.sounds.length, 40);
    assert.ok(all.total > 500);
    assert.deepEqual(Object.values(all.kinds).reduce((a, b) => a + b), all.total);
    assert.equal(find({ limit: 9999 }).sounds.length, 100);
  });
});

describe("adding", () => {
  const add = (params, ctx = naz) => call("sound-add", ctx, { projectId, ...params });
  const waiting = (params = {}, ctx = naz) => call("sound-queue", ctx, { projectId, ...params });

  it("waits on the song until the studio has placed and saved it", () => {
    const one = add({ sound: "rec:grand-piano", bar: 3, notes: [{ pitch: 60, start: 0 }] });
    assert.equal(one.ok, true);
    assert.match(one.result.message, /waiting for "Night drive".*bar 3/);
    assert.equal(one.result.openAt, `/lenses/studio?project=${projectId}`);
    const two = add({ sound: "groove:house", bars: 8 });
    assert.deepEqual(waiting().result.waiting.map((x) => x.sound), ["rec:grand-piano", "groove:house"]);
    assert.deepEqual(waiting().result.waiting[0].notes, [{ pitch: 60, start: 0, length: 1, velocity: 100 }]);
    assert.deepEqual(waiting({ placed: [one.result.added.id] }).result.waiting.map((x) => x.id), [two.result.added.id]);
    assert.equal(waiting().result.waiting.length, 1);
  });

  it("survives the studio saving its own copy of the song", () => {
    add({ sound: "fx:rain-steady" });
    const saved = call("project-save", naz, { id: projectId, daw: { id: projectId, title: "Night drive", tracks: [] }, baseRev: 1 });
    assert.equal(saved.result.project.adding, undefined);
    assert.equal(waiting().result.waiting.length, 1);
  });

  it("is only for people who can edit the song", () => {
    assert.equal(add({ sound: "rec:harp" }, other).error, "project not found");
    assert.equal(waiting({}, other).error, "project not found");
    assert.equal(add({ sound: "rec:harp" }, {}).ok, false);
  });

  it("says what is wrong with a request it cannot use", () => {
    assert.match(add({ sound: "rec:kazoo" }).error, /sounds-browse/);
    assert.match(add({ sound: "rec:harp", bar: 0 }).error, /bar/);
    assert.match(add({ sound: "rec:harp", bars: 1000 }).error, /bars/);
    assert.match(add({ sound: "fx:rain-steady", notes: [{ pitch: 60, start: 0 }] }).error, /Only an instrument/);
    assert.match(add({ sound: "rec:harp", notes: [{ pitch: 200, start: 0 }] }).error, /pitch/);
    assert.match(add({ sound: "rec:harp", notes: [] }).error, /1 to/);
    assert.equal(waiting().result.waiting.length, 0);
    for (let i = 0; i < MAX_WAITING; i++) {add({ sound: "rec:harp" });}
    assert.match(add({ sound: "rec:harp" }).error, /already waiting/);
  });
});
