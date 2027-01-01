// Mind Patterns — The Weather Inside (Affect, approved look
// 2026-12-22 12:22 ET). Marker moves only on a recorded check-in;
// word + energy agree with the marker from one recorded state;
// missed days are a labelled gap, nothing broken; triggers are
// "often before" association with counts, never causal; coping
// helped-count only from the person's own tap, deduped per day;
// share summary aggregate-only, toggles off by default, notes never
// included; no streak/score/diagnosis fields anywhere.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerMentalhealthActions from "../domains/mentalhealth.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`mental-health.${name}`);
  assert.ok(fn, `mental-health.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
const me = "weather-me-1a2b";
const other = "weather-other-3c4d";
const ctxMe = { actor: { userId: me }, userId: me };
const ctxOther = { actor: { userId: other }, userId: other };

before(() => { registerMentalhealthActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map(), mentalHealthLens: {} };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});

describe("weather inside honesty", () => {
  it("empty board honest: no marker, no invented weather, share off by default", () => {
    const board = call("weather-board", ctxMe, { today: "2026-12-24" });
    assert.equal(board.ok, true, board.error);
    assert.equal(board.result.markers.length, 0);
    assert.equal(board.result.latest, null);
    assert.equal(board.result.checkins, 0);
    assert.deepEqual(board.result.share, { weeklyPattern: false, copingList: false });
    assert.match(board.result.note, /not therapy|never judges/i);
    assert.equal(/streak|score|diagnos/i.test(JSON.stringify(board.result)), false);
  });

  it("check-in word+energy is the marker; gaps labelled; future/invalid refused; isolation", () => {
    assert.equal(call("weather-checkin", ctxMe, { word: "Ecstatic", energy: 5, date: "2026-12-24" }).ok, false);
    assert.equal(call("weather-checkin", ctxMe, { word: "Steady", energy: 11, date: "2026-12-24" }).ok, false);
    assert.equal(call("weather-checkin", ctxMe, { word: "Steady", energy: 5, date: "2026-12-25", today: "2026-12-24" }).ok, false);
    const a = call("weather-checkin", ctxMe, { word: "Heavy", energy: 2, factors: ["Sleep"], note: "rough night TEST", date: "2026-12-20", today: "2026-12-24" });
    assert.equal(a.ok, true, a.error);
    const b = call("weather-checkin", ctxMe, { word: "Bright", energy: 8, factors: ["Outdoors"], date: "2026-12-24", today: "2026-12-24" });
    assert.equal(b.ok, true, b.error);
    const board = call("weather-board", ctxMe, { today: "2026-12-24" });
    assert.equal(board.result.checkins, 2);
    assert.equal(board.result.markers.length, 2);
    assert.equal(board.result.latest.word, "Bright");
    assert.equal(board.result.latest.energy, 8);
    assert.equal(board.result.latest.isNow, true);
    assert.equal(board.result.markers[0].word, "Heavy");
    // Dec 21-23 missed inside the trail window: labelled gap, nothing broken.
    assert.ok(board.result.gaps.missedDays >= 3);
    assert.match(board.result.gaps.wording, /nothing broken/i);
    const otherBoard = call("weather-board", ctxOther, { today: "2026-12-24" });
    assert.equal(otherBoard.result.checkins, 0);
    assert.equal(JSON.stringify(otherBoard.result).includes("rough night"), false);
  });

  it("triggers carry counts + association wording, never causal; small n named", () => {
    for (const [date, word, energy, factors] of [
      ["2026-12-18", "Heavy", 2, ["Sleep"]],
      ["2026-12-19", "Heavy", 3, ["Sleep"]],
      ["2026-12-20", "Flat", 4, ["Sleep"]],
      ["2026-12-22", "Bright", 8, ["Outdoors"]],
      ["2026-12-24", "Steady", 6, ["Outdoors"]],
    ]) {
      assert.equal(call("weather-checkin", ctxMe, { word, energy, factors, date, today: "2026-12-24" }).ok, true);
    }
    const board = call("weather-board", ctxMe, { today: "2026-12-24" });
    const sleep = board.result.triggers.find((t) => t.name === "Sleep");
    assert.ok(sleep);
    assert.equal(sleep.count, 3);
    assert.equal(sleep.ofCheckins, 5);
    assert.match(sleep.wording, /often before|in 3 of 5 check-ins/i);
    assert.match(sleep.wording, /never proof|not proof|association/i);
    assert.equal(/causes|caused|because of/i.test(sleep.wording), false);
    const outdoors = board.result.triggers.find((t) => t.name === "Outdoors");
    assert.equal(outdoors.smallN, true);
    assert.match(outdoors.wording, /too few/i);
  });

  it("coping helped only by own tap deduped per day; share summary aggregate-only, notes excluded", () => {
    call("weather-checkin", ctxMe, { word: "Steady", energy: 6, factors: ["Outdoors"], note: "private note TEST", date: "2026-12-24", today: "2026-12-24" });
    const card = call("weather-coping-add", ctxMe, { title: "Step outside for ten minutes", note: "round the block" });
    assert.equal(card.ok, true, card.error);
    const id = card.result.card.id;
    assert.equal(card.result.card.helpedCount, 0);
    const h1 = call("weather-coping-helped", ctxMe, { id, date: "2026-12-24" });
    assert.equal(h1.result.card.helpedCount, 1);
    const h2 = call("weather-coping-helped", ctxMe, { id, date: "2026-12-24" });
    assert.equal(h2.result.card.helpedCount, 1);
    assert.equal(h2.result.deduped, true);
    assert.equal(call("weather-coping-helped", ctxOther, { id, date: "2026-12-24" }).ok, false);
    // Share off by default: summary contains nothing until toggled on.
    const off = call("weather-share-summary", ctxMe, { today: "2026-12-24" });
    assert.equal(off.ok, true);
    assert.match(off.result.text, /nothing.*shared|turned on/i);
    assert.equal(off.result.text.includes("Step outside"), false);
    const saved = call("weather-share-save", ctxMe, { weeklyPattern: true, copingList: true });
    assert.equal(saved.ok, true);
    const on = call("weather-share-summary", ctxMe, { today: "2026-12-24" });
    assert.match(on.result.text, /1 check-in/);
    assert.match(on.result.text, /Step outside for ten minutes/);
    assert.equal(on.result.text.includes("private note"), false);
    assert.match(on.result.note, /nothing is sent|download|copy/i);
  });

  it("calendar check-in reminder confirmed once, deduped, impossible date refused", async () => {
    let created = 0;
    const calEvents = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { created++; const e = { id: "e1", ...params }; calEvents.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { const hits = calEvents.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    assert.equal((await call("weather-calendar", ctxMe, { title: "Weather check-in", date: "2026-02-30" })).ok, false);
    const first = await call("weather-calendar", ctxMe, { title: "Weather check-in", date: "2026-12-25" });
    assert.equal(first.result.confirmed, true);
    const second = await call("weather-calendar", ctxMe, { title: "Weather check-in", date: "2026-12-25" });
    assert.equal(second.result.deduped, true);
    assert.equal(created, 1);
  });
});

describe("affect figma-refine standing guards (14/50)", () => {
  it("strict/atomic: non-string word/note/factors/coping/share refuse", () => {
    assert.equal(call("weather-checkin", ctxMe, { word: { x: 1 }, energy: 5, date: "2026-12-24", today: "2026-12-24" }).ok, false);
    assert.equal(call("weather-checkin", ctxMe, { word: "Steady", energy: 5, note: ["x"], date: "2026-12-24", today: "2026-12-24" }).ok, false);
    assert.equal(call("weather-checkin", ctxMe, { word: "Steady", energy: 5, factors: "Sleep", date: "2026-12-24", today: "2026-12-24" }).ok, false);
    assert.equal(call("weather-checkin", ctxMe, { word: "Steady", energy: 5, factors: [{ x: 1 }], date: "2026-12-24", today: "2026-12-24" }).ok, false);
    assert.equal(call("weather-coping-add", ctxMe, { title: { x: 1 } }).ok, false);
    assert.equal(call("weather-coping-add", ctxMe, { title: "x".repeat(121) }).ok, false);
    assert.equal(call("weather-share-save", ctxMe, { weeklyPattern: "yes" }).ok, false);
    assert.equal(call("weather-board", ctxMe, { today: "2026-12-24" }).result.checkins, 0);
    assert.equal(call("checkin-save", ctxMe, { mood: 3, note: "legacy ok" }).ok, true);
  });
  it("identical check-in and coping card dedupe, counts unchanged", () => {
    const a = call("weather-checkin", ctxMe, { word: "Steady", energy: 5, date: "2026-12-24", today: "2026-12-24" });
    const b = call("weather-checkin", ctxMe, { word: "Steady", energy: 5, date: "2026-12-24", today: "2026-12-24" });
    assert.equal(b.result.deduped, true);
    assert.equal(call("weather-board", ctxMe, { today: "2026-12-24" }).result.checkins, 1);
    call("weather-coping-add", ctxMe, { title: "Walk outside" });
    const c2 = call("weather-coping-add", ctxMe, { title: "Walk outside" });
    assert.equal(c2.result.deduped, true);
    assert.equal(call("weather-board", ctxMe, { today: "2026-12-24" }).result.coping.length, 1);
  });
  it("calendar heal + unverifiable; generic export own check-ins/coping once", async () => {
    call("weather-checkin", ctxMe, { word: "Bright", energy: 8, date: "2026-12-24", today: "2026-12-24" });
    call("weather-coping-add", ctxMe, { title: "Tea" });
    let events = []; let seq = 0; let searchFails = false;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { const e = { id: `ev${++seq}`, ...params }; events.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { if (searchFails) throw new Error("down"); const hits = events.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const c1 = await call("weather-calendar", ctxMe, { title: "Check in", date: "2027-01-15" });
    assert.equal(c1.result.confirmed, true); assert.equal(events.length, 1);
    searchFails = true;
    const c2 = await call("weather-calendar", ctxMe, { title: "Check in", date: "2027-01-15" });
    assert.equal(c2.result.confirmed, false); assert.equal(events.length, 1);
    searchFails = false; events = [];
    const c3 = await call("weather-calendar", ctxMe, { title: "Check in", date: "2027-01-15" });
    assert.equal(c3.result.confirmed, true); assert.equal(c3.result.deduped, false); assert.equal(events.length, 1);
    const { collectLensExport, hasLensExportProvider } = await import("../lib/lens-export.js");
    assert.equal(hasLensExportProvider("mental-health"), true);
    const exp = await collectLensExport({ domain: "mental-health", ctx: ctxMe, runMacro: async (d, a) => a === "list" && d === "lens" ? { ok: true, artifacts: [] } : { ok: true, dtus: [] } });
    const rows = exp.artifacts || [];
    assert.equal(rows.filter((r) => r.type === "weather-checkin").length, 1);
    assert.equal(rows.filter((r) => r.type === "weather-coping").length, 1);
    assert.equal(/streak|diagnos/i.test(JSON.stringify(rows)), false);
  });
});

describe("affect audit 11-14 pass2 legacy guards", () => {
  it("weather energy whole real number; bogus today refused", () => {
    for (const energy of [true, "0x8", "8", 5.5, { x: 1 }]) {
      assert.equal(call("weather-checkin", ctxMe, { word: "Steady", energy, date: "2026-12-24", today: "2026-12-24" }).ok, false, String(energy));
    }
    assert.equal(call("weather-checkin", ctxMe, { word: "Steady", energy: 5, date: "2026-12-24", today: "2026-02-30" }).ok, false);
    assert.equal(call("weather-board", ctxMe, { today: "bogus" }).ok, false);
    assert.equal(call("weather-share-summary", ctxMe, { today: { x: 1 } }).ok, false);
    const good = call("weather-checkin", ctxMe, { word: "Steady", energy: 5, date: "2026-12-24", today: "2026-12-24" });
    assert.equal(good.ok, true, good.error);
  });
  it("coping helped date civil/non-future; share counts only valid taps", () => {
    const card = call("weather-coping-add", ctxMe, { title: "Walk TEST" }).result.card;
    for (const date of ["2026-02-30", { x: 1 }, "2999-01-01", true]) {
      assert.equal(call("weather-coping-helped", ctxMe, { id: card.id, date }).ok, false, String(date));
    }
    const board = call("weather-board", ctxMe, { today: "2026-12-24" }).result;
    assert.equal(board.coping[0].helpedCount, 0);
    assert.equal(call("weather-share-save", ctxMe, { copingList: true }).ok, true);
    const summary = call("weather-share-summary", ctxMe, { today: "2026-12-24" }).result;
    assert.match(summary.text, /helped 0×/);
    const good = call("weather-coping-helped", ctxMe, { id: card.id, date: "2026-12-24" });
    assert.equal(good.ok, true, good.error);
    assert.equal(good.result.card.helpedCount, 1);
  });
  it("legacy mood/journal/factor strict; therapist CSV carries no coerced note", () => {
    assert.equal(call("mood-log", ctxMe, { mood: true }).ok, false);
    assert.equal(call("mood-log", ctxMe, { mood: "0x3" }).ok, false);
    assert.equal(call("mood-log", ctxMe, { mood: 3.5 }).ok, false);
    assert.equal(call("mood-log", ctxMe, { mood: 3, note: { x: 1 } }).ok, false);
    assert.equal(call("mood-log", ctxMe, { mood: 3, date: "2026-02-30" }).ok, false);
    assert.equal(call("mood-log", ctxMe, { mood: 3, date: "2999-01-01" }).ok, false);
    assert.equal(call("journal-save", ctxMe, { body: { x: 1 } }).ok, false);
    assert.equal(call("journal-save", ctxMe, { body: "words", title: { x: 1 } }).ok, false);
    assert.equal(call("journal-save", ctxMe, { body: "words", status: "bogus" }).ok, false);
    assert.equal(call("factor-create", ctxMe, { name: { x: 1 } }).ok, false);
    assert.equal(call("factor-create", ctxMe, { name: "Sleep", group: { x: 1 } }).ok, false);
    const good = call("mood-log", ctxMe, { mood: 3, note: "plain note TEST" });
    assert.equal(good.ok, true, good.error);
    const report = call("therapist-report", ctxMe, { days: 30, sections: ["mood"] });
    assert.equal(report.ok, true, report.error);
    assert.equal(report.result.csv.includes("[object Object]"), false);
    assert.equal(call("therapist-report", ctxMe, { days: true }).ok, false);
    assert.equal(call("therapist-report", ctxMe, { sections: ["bogus"] }).ok, false);
  });
  it("reminder strict kind/time/enabled; checkin-save strict", () => {
    assert.equal(call("reminder-set", ctxMe, { kind: "mood", time: "99:99" }).ok, false);
    assert.equal(call("reminder-set", ctxMe, { kind: "bogus", time: "20:00" }).ok, false);
    assert.equal(call("reminder-set", ctxMe, { kind: "mood", time: "20:00", enabled: "false" }).ok, false);
    const good = call("reminder-set", ctxMe, { kind: "mood", time: "20:00" });
    assert.equal(good.ok, true, good.error);
    assert.equal(call("reminder-set", ctxMe, { id: good.result.reminder.id, kind: "mood", time: "99:99" }).ok, false);
    assert.equal(call("checkin-save", ctxMe, { mood: true }).ok, false);
    assert.equal(call("checkin-save", ctxMe, { mood: 3, note: { x: 1 } }).ok, false);
    assert.equal(call("checkin-save", ctxMe, { mood: 3, feelings: [{ x: 1 }] }).ok, false);
    assert.equal(call("checkin-save", ctxMe, { mood: 3, feelings: ["bogus-feeling"] }).ok, false);
    assert.equal(call("checkin-save", ctxMe, { mood: 3, date: "2999-01-01" }).ok, false);
  });
  it("calendar 99:99 refused, valid time used", async () => {
    let created = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { created.push(params); return { ok: true, result: { event: { id: "e9", ...params } } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [], total: 0 } })],
    ]);
    assert.equal((await call("weather-calendar", ctxMe, { title: "Check-in", date: "2027-01-15", time: "99:99" })).ok, false);
    assert.equal(created.length, 0);
    const good = await call("weather-calendar", ctxMe, { title: "Check-in", date: "2027-01-15", time: "18:30" });
    assert.equal(good.result.confirmed, true);
    assert.match(created[0].start, /T18:30/);
  });
});
