// Home reads the person's day from the apps that own it, and keeps their desk.
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import registerHub from "../domains/hub.js";
import registerProductivity from "../domains/productivity.js";
import registerProjects from "../domains/projects.js";
import registerCalendar from "../domains/calendar.js";
import registerAll from "../domains/all.js";
import { hydrateLensState, serializeLensState } from "../lib/lens-state-persistence.js";

const actions = new Map();
for (const domain of [registerHub, registerProductivity, registerProjects, registerCalendar, registerAll]) {
  domain((d, name, handler) => actions.set(`${d}.${name}`, handler));
}
const me = { actor: { userId: "u_me" } };
const other = { actor: { userId: "u_other" } };
const run = async (key, params = {}, ctx = me) => actions.get(key)(ctx, null, params);
const must = async (...args) => { const r = await run(...args); assert.equal(r.ok, true, JSON.stringify(r)); return r.result; };
let saves = 0;

beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => { saves++; };
  globalThis.__concordLensActions = actions;
  saves = 0;
});

const DAY = { today: "2026-05-10", dayStart: "2026-05-10T04:00:00.000Z" };

describe("hub.today", () => {
  it("gathers what is due from Productivity, Projects and Calendar, late first", async () => {
    await must("productivity.task-add", { content: "Pay rent", dueDate: "2026-05-08" });
    await must("productivity.task-add", { content: "Next week", dueDate: "2026-05-17" });
    const { project } = await must("projects.project-create", { name: "Deck build", key: "DECK" });
    const mine = await must("projects.task-create", { projectId: project.id, title: "Order lumber", dueDate: "2026-05-10", assigneeId: "u_me" });
    const done = await must("projects.task-create", { projectId: project.id, title: "Draw plan", assigneeId: "u_me" });
    await must("projects.task-update", { id: done.task.id, status: "done" });
    // 02:00Z on the 11th is still the evening of the 10th for this person.
    await must("calendar.tasks-create", { title: "Call mum", dueAt: "2026-05-11T02:00:00.000Z" });
    await must("calendar.tasks-create", { title: "Tomorrow", dueAt: "2026-05-11" });
    await must("calendar.events-create", { title: "Dentist", start: "2026-05-10T15:00:00.000Z", end: "2026-05-10T15:30:00.000Z" });
    await must("calendar.events-create", { title: "Yesterday's lunch", start: "2026-05-09T15:00:00.000Z", end: "2026-05-09T16:00:00.000Z" });

    await must("projects.task-create", { projectId: project.id, title: "Pour footings" });
    const started = await must("projects.task-create", { projectId: project.id, title: "Dig holes" });
    const only = async () => (await must("hub.today", DAY)).projects[0].next;
    assert.equal(await only(), "Order lumber", "the dated task comes first");
    await must("projects.task-update", { id: started.task.id, status: "in_progress" });
    assert.equal(await only(), "Dig holes", "then whatever is already under way");

    const r = await must("hub.today", DAY);
    assert.deepEqual(r.tasks.map((t) => [t.title, t.app, t.overdue]), [
      ["Pay rent", "productivity", true], ["Order lumber", "projects", false], ["Call mum", "calendar", false],
    ]);
    assert.equal(r.tasks[1].id, mine.task.id);
    assert.deepEqual([r.tasks[1].project, r.tasks[1].projectId], ["Deck build", project.id]);
    assert.equal(r.overdue, 1);
    assert.deepEqual(r.events.map((e) => e.title), ["Dentist"]);
    assert.deepEqual(r.projects.map((p) => [p.name, p.doneCount, p.taskCount, p.progressPct]), [["Deck build", 1, 4, 25]]);
    assert.deepEqual(r.failed, []);
  });

  it("never shows one person's day to another, and refuses a visitor", async () => {
    await must("productivity.task-add", { content: "Private", dueDate: "2026-05-10" });
    assert.deepEqual((await must("hub.today", DAY, other)).tasks, []);
    assert.equal((await run("hub.today", DAY, {})).ok, false);
  });

  it("says which app could not be read instead of showing it as empty", async () => {
    globalThis.__concordLensActions = new Map(actions).set("calendar.events-list", () => { throw new Error("down"); });
    await must("productivity.task-add", { content: "Pay rent", dueDate: "2026-05-10" });
    const r = await must("hub.today", DAY);
    assert.deepEqual(r.failed, ["calendar"]);
    assert.equal(r.tasks.length, 1);
  });

  it("counts everything even when it lists only the first few", async () => {
    for (let i = 0; i < 15; i++) await must("productivity.task-add", { content: `T${i}`, dueDate: "2026-05-10" });
    const r = await must("hub.today", DAY);
    assert.equal(r.tasks.length, 12);
    assert.equal(r.taskCount, 15);
  });
});

describe("the saved desk", () => {
  it("keeps each part apart, per account, and survives a restart", async () => {
    assert.equal((await must("hub.desk-get")).desk, null);
    assert.equal(saves, 0, "reading saves nothing");
    await must("hub.desk-save", { pins: ["trades", "music", "trades"] });
    await must("hub.desk-save", { order: ["projects", "today"], hidden: ["recent"] });
    assert.equal(saves, 2);
    const kept = JSON.parse(JSON.stringify(serializeLensState(globalThis._concordSTATE)));
    globalThis._concordSTATE = {};
    hydrateLensState(globalThis._concordSTATE, kept);
    const { desk } = await must("hub.desk-get");
    assert.deepEqual([desk.pins, desk.order, desk.hidden], [["trades", "music"], ["projects", "today"], ["recent"]]);
    assert.equal((await must("hub.desk-get", {}, other)).desk, null);
  });

  it("carries over pins from the old launcher until the person pins here", async () => {
    await must("all.pin-toggle", { lensId: "welding" });
    assert.deepEqual((await must("hub.desk-get")).desk, { pins: ["welding"] });
    await must("hub.desk-save", { order: ["today"] });
    assert.deepEqual((await must("hub.desk-get")).desk.pins, ["welding"]);
    await must("hub.desk-save", { pins: [] });
    assert.deepEqual((await must("hub.desk-get")).desk.pins, []);
  });

  it("refuses visitors and anything that is not a short list of names", async () => {
    assert.equal((await run("hub.desk-save", { pins: ["music"] }, {})).ok, false);
    assert.equal((await run("hub.desk-get", {}, {})).ok, false);
    for (const bad of [{}, { pins: "music" }, { pins: ["<b>"] }, { pins: [1] }, { order: Array(13).fill("a") }, { theme: ["x"] }]) {
      assert.equal((await run("hub.desk-save", bad)).ok, false, JSON.stringify(bad));
    }
    assert.equal(globalThis._concordSTATE.hubDesks, undefined);
  });
});
