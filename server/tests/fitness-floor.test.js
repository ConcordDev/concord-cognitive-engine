// The Platform: what a lifter, a runner, a coach and a club can and can't do.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerFitnessActions from "../domains/fitness.js";
import { buildPlan, mendPlan } from "../lib/fitness/plan.js";
import { bests, cleanTrack, climbOf, measure, passes, predict, readGpx, splits, zonesFor, zoneTime } from "../lib/fitness/track.js";
import { suggest } from "../lib/fitness/records.js";

const actions = new Map(); registerFitnessActions((_d, name, fn) => actions.set(name, fn));
const ANA = { actor: { userId: "ana", displayName: "Ana" } }, BO = { actor: { userId: "bo" } }, CY = { actor: { userId: "cy" } };
const today = new Date().toISOString().slice(0, 10), ago = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const go = (ctx, name, input = {}) => actions.get(name)(ctx, null, { today, ...input });
const ok = async (ctx, name, input) => { const r = await go(ctx, name, input); assert.equal(r.ok, true, `${name}: ${r.error}`); return r.result; };
const no = async (ctx, name, input, says) => { const r = await go(ctx, name, input); assert.equal(r.ok, false, `${name} should have refused`); assert.match(r.error, says); };
let well;
beforeEach(() => {
  globalThis._concordSTATE = { wellnessLens: { metrics: new Map() } }; globalThis._concordSaveStateDebounced = () => {}; well = globalThis._concordSTATE.wellnessLens.metrics; let n = 0;
  globalThis.__concordRunMacro = async (d, name, input, ctx) => { assert.equal(d, "wellness"); const u = ctx.actor.userId, l = well.get(u) || []; well.set(u, l); if (name === "metrics-log") { l.push({ id: `m${++n}`, ...input }); return { ok: true }; } const i = l.findIndex((m) => m.id === input.id); if (i < 0) return { ok: false, error: "metric entry not found" }; l.splice(i, 1); return { ok: true }; };
});
const SQUAT = "Barbell_Squat", BENCH = "Barbell_Bench_Press_-_Medium_Grip";
const past = (ctx, day, sets, name = "Barbell Squat", unit = "kg") => ok(ctx, "floor-sessions-import", { from: "t", sessions: [{ start: `${day}T07:00:00Z`, minutes: 50, name: "Squat day", unit, lifts: [{ name, sets }] }] });
const x3 = (weight, reps) => [1, 2, 3].map(() => ({ weight, reps }));

test("a session: start, log, change, take back, finish", async () => {
  const { session } = await ok(ANA, "floor-start", { id: "sess-0001", name: "Push" }); assert.equal(session.live, true);
  await no(ANA, "floor-start", {}, /still open/); await no(ANA, "floor-finish", {}, /Nothing is logged/);
  const { liftId } = await ok(ANA, "floor-lift-add", { id: "lift-0001", ex: BENCH });
  await no(ANA, "floor-set-save", { liftId, weight: 60 }, /How many reps/); await no(ANA, "floor-set-save", { liftId, weight: -5, reps: 5 }, /weight/); await no(ANA, "floor-set-save", { liftId, weight: 60, reps: 5.5 }, /reps/);
  const one = await ok(ANA, "floor-set-save", { liftId, id: "set-00001", weight: 60, reps: 5, rir: 2, fresh: true }); assert.equal(one.session.kg, 300); assert.equal(one.record, null);
  await ok(ANA, "floor-set-save", { liftId, id: "set-00001", weight: 62.5 }); await ok(ANA, "floor-set-save", { liftId, weight: 40, reps: 8, kind: "warmup" });
  const b = await ok(ANA, "floor-board"); assert.equal(b.live.sets, 1); assert.equal(b.live.kg, 312.5, "a warm-up isn't counted in the work"); assert.equal(b.live.lifts[0].sets[0].rir, 2);
  await ok(ANA, "floor-set-delete", { id: "set-00001" }); await no(ANA, "floor-set-delete", { id: "set-00001" }, /isn't there/);
  await ok(ANA, "floor-set-save", { liftId, weight: 60, reps: 5 }); const f = await ok(ANA, "floor-finish", { effort: "good", note: "ok" }); assert.equal(f.session.live, false);
  const list = await go(ANA, "workout-list"); assert.equal(list.result.workouts[0].exercises[0].sets.length, 2, "the older list still reads it");
});
test("a set sent twice counts once, and a queue replays in order", async () => {
  const queue = [["floor-start", { id: "sess-0002" }], ["floor-lift-add", { sessionId: "sess-0002", id: "lift-0002", ex: SQUAT }], ["floor-set-save", { sessionId: "sess-0002", liftId: "lift-0002", id: "set-00002", weight: 100, reps: 5, fresh: true }], ["floor-set-save", { sessionId: "sess-0002", liftId: "lift-0002", id: "set-00003", weight: 100, reps: 5, fresh: true }], ["floor-set-delete", { sessionId: "sess-0002", id: "set-00003", fresh: true }], ["floor-finish", { sessionId: "sess-0002" }]];
  for (const [n, i] of queue) await ok(ANA, n, i); for (const [n, i] of queue) await ok(ANA, n, i);
  const b = await ok(ANA, "floor-board"); assert.equal(b.sessionCount, 1); assert.equal(b.sessions[0].sets, 1); assert.equal(b.live, null);
});
test("pounds go in and come back as the same pounds", async () => {
  await ok(ANA, "floor-settings-save", { unit: "lb" }); await ok(ANA, "floor-start", {}); const { liftId } = await ok(ANA, "floor-lift-add", { ex: BENCH }); const r = await ok(ANA, "floor-set-save", { liftId, weight: 135, reps: 5 });
  assert.ok(Math.abs(r.set.kg - 61.235) < 0.001); assert.equal(Math.round((r.set.kg / 0.45359237) * 10) / 10, 135);
});
test("what to try next says why, and pain never earns more weight", async () => {
  await ok(ANA, "floor-routine-save", { name: "Fives", lifts: [{ ex: SQUAT, sets: 3, lo: 5, hi: 5 }] }); const id = (await ok(ANA, "floor-board")).routines[0].id;
  await past(ANA, ago(7), x3(100, 5)); await ok(ANA, "floor-start", { routineId: id }); let l = (await ok(ANA, "floor-board")).live.lifts[0]; assert.equal(l.next.kg, 105); assert.match(l.next.why, /add 5 kg/); assert.equal(l.last.sets.length, 3);
  await ok(ANA, "floor-set-save", { liftId: l.id, weight: 105, reps: 3 }); await ok(ANA, "floor-lift-save", { liftId: l.id, pain: true }); await ok(ANA, "floor-finish", {}); await ok(ANA, "floor-start", { routineId: id });
  l = (await ok(ANA, "floor-board")).live.lifts[0]; assert.ok(l.next.kg < 105); assert.equal(l.next.hold, true); assert.match(l.next.why, /pain/);
  const at = (day, kg, reps) => ({ day, mode: "load", pain: false, sets: reps.map((r) => ({ kg, reps: r, kind: "work" })) }), aim = { sets: 3, lo: 5, hi: 8 };
  assert.equal(suggest([at("b", 60, [6, 6, 5])], aim, "kg", BENCH).reps, 6); assert.equal(suggest([at("b", 60, [4, 4, 3]), at("a", 60, [4, 4, 4])], aim, "kg", BENCH).kg, 55); assert.equal(suggest([at("b", 60, [8, 8])], aim, "kg", BENCH).kg, 60, "two good sets of three isn't enough"); assert.equal(suggest([], aim, "kg"), null);
});
test("a record is only a record when it beats something real", async () => {
  await past(ANA, ago(9), x3(100, 5)); await ok(ANA, "floor-start", {}); const { liftId } = await ok(ANA, "floor-lift-add", { ex: SQUAT });
  assert.equal((await ok(ANA, "floor-set-save", { liftId, weight: 140, reps: 1, kind: "warmup" })).record, null); assert.equal((await ok(ANA, "floor-set-save", { liftId, weight: 100, reps: 5 })).record, null);
  const r = await ok(ANA, "floor-set-save", { liftId, weight: 102.5, reps: 5 }); assert.match(r.record.text, /Heaviest Barbell Squat: 102.5 kg for 5/); assert.equal((await ok(ANA, "floor-set-save", { liftId, weight: 102.5, reps: 5 })).record, null);
  const f = await ok(ANA, "floor-finish", {}); assert.equal(f.records.length, 1); const b = await ok(ANA, "floor-board"), best = b.records.lifts[0]; assert.equal(best.heavy.kg, 102.5); assert.equal(best.one.est, 119.58, "Epley: 102.5 × (1 + 5/30)");
});
test("old workouts open, keep one history with new ones, and unticked sets stay undone", async () => {
  await go(ANA, "workout-save", { workout: { id: "w1", name: "Old day", startedAt: `${ago(3)}T08:00:00Z`, endedAt: `${ago(3)}T09:00:00Z`, exercises: [{ id: "e1", name: "Bench press", sets: [{ reps: 5, weight: 80, done: true }, { reps: 5, weight: 90, done: false }] }] } });
  const b = await ok(ANA, "floor-board"); assert.equal(b.sessions[0].sets, 1); assert.equal(b.records.lifts[0].ex, BENCH); const set = b.sessions[0].lifts[0].sets[0];
  await ok(ANA, "floor-set-save", { sessionId: "w1", liftId: b.sessions[0].lifts[0].id, id: set.id, weight: 82.5 }); assert.equal((await ok(ANA, "floor-board")).sessions[0].kg, 412.5);
});
test("muscles: full credit for what a lift is for, half for what helps", async () => { await past(ANA, ago(1), x3(100, 5)); const m = (await ok(ANA, "floor-board")).muscles.sets; assert.equal(m.quadriceps, 3); assert.equal(m.glutes, 1.5); });

const START = Date.parse("2026-05-02T06:30:00Z");
/** A straight run north, one fix a second, at a steady speed. */
const line = (m, mps, more = () => ({})) => Array.from({ length: Math.round(m / mps) + 1 }, (_, i) => ({ lat: 10 + (i * mps) / 111_194.93, lon: 20, t: i, ...more(i) }));
test("a track measures true: distance, splits, best efforts, climb, zones", () => {
  const { points } = cleanTrack(line(5200, 4, (i) => ({ ele: 100 + (i % 2), hr: 150 }))), got = measure(points); assert.ok(Math.abs(got.km - 5.2) < 0.01, `${got.km}`); assert.equal(got.secs, 1300); assert.equal(got.climbM, 0, "a metre of wobble isn't a hill");
  const s = splits(points); assert.equal(s.length, 6); assert.ok(s.slice(0, 5).every((x) => Math.abs(x.secs - 250) <= 1)); assert.ok(Math.abs(s[5].m - 200) < 5); assert.ok(Math.abs(s.reduce((n, x) => n + x.secs, 0) - 1300) <= 3);
  const b = Object.fromEntries(bests(points).map((x) => [x.name, x.secs])); assert.ok(Math.abs(b["5 km"] - 1250) <= 1); assert.equal(b["10 km"], undefined);
  assert.equal(climbOf([0, 5, 10, 8, 20].map((ele) => ({ ele }))), 22); const z = zonesFor({ age: 40, restHr: 60 }); assert.equal(z.max, 180); assert.equal(z.zones[1].from, 132); assert.equal(z.zones[1].to, 143); assert.equal(zonesFor({}), null, "no age is ever assumed");
  const t = zoneTime(points, z.zones); assert.equal(t[2].secs, 1300); assert.equal(zoneTime(points.map((p) => ({ ...p, hr: null })), z.zones), null);
});
test("a jump in the signal and a stop at the lights are left out", () => {
  const p = line(1000, 4); p.splice(100, 0, { lat: 11, lon: 20, t: 99.5 }); const got = cleanTrack(p); assert.equal(got.dropped, 1); assert.ok(Math.abs(measure(got.points).km - 1) < 0.01);
  const a = line(400, 4), b = a.map((q) => ({ ...q, lat: q.lat + 400 / 111_194.93, t: q.t + 100 + 60 })); const m = measure(cleanTrack([...a, ...b.slice(1)]).points); assert.ok(m.elapsed >= 259); assert.ok(m.secs <= 205, `${m.secs}`);
  const wrong = [{ lat: 40, lon: 20, t: 0 }, ...line(500, 4).map((q) => ({ ...q, t: q.t + 1 }))]; assert.ok(Math.abs(measure(cleanTrack(wrong).points).km - 0.5) < 0.01, "a bad first fix doesn't sink the run");
});
test("the same stretch is found and timed on later runs", () => { const { points } = cleanTrack(line(3000, 4)), faster = cleanTrack(line(3000, 5)).points, part = points.filter((p) => p.d >= 1000 && p.d <= 2000), s = { line: part.map(({ lat, lon }) => ({ lat, lon })), m: 1000 }; const [hit, ...rest] = passes(faster, s); assert.equal(rest.length, 0); assert.ok(Math.abs(hit.secs - 200) <= 3, `${hit.secs}`); assert.equal(passes(cleanTrack(line(3000, 4).map((p) => ({ ...p, lon: 21 }))).points, s).length, 0); });
test("a prediction follows the published formula", () => { const t = predict(5000, 1500, 10_000); assert.ok(Math.abs(t - 3110) < 25, `25:00 for 5 km gives about 51:50 for 10, got ${t}`); });
const gpx = (pts, name = "Dawn &amp; back") => `<gpx><trk><name>${name}</name><trkseg>${pts.map((p) => `<trkpt lon="${p.lon}" lat="${p.lat}"><ele>12</ele><time>${new Date(START + p.t * 1000).toISOString()}</time><extensions><gpxtpx:hr>151</gpxtpx:hr></extensions></trkpt>`).join("")}</trkseg></trk></gpx>`;
test("a run comes in from a file once, wears the shoes, and leaves cleanly", async () => {
  assert.equal(readGpx(gpx(line(100, 4))).name, "Dawn & back"); await ok(ANA, "floor-gear-save", { name: "Shoes", used: 10, until: 600 }); const g = (await ok(ANA, "floor-board")).gear[0];
  const { activity } = await ok(ANA, "floor-activity-save", { kind: "run", gpx: gpx(line(5200, 4)), gearId: g.id }); assert.equal(activity.name, "Dawn & back"); assert.equal(activity.day, "2026-05-02"); assert.equal(activity.avgHr, 151);
  await no(ANA, "floor-activity-save", { kind: "run", gpx: gpx(line(5200, 4)) }, /already have this one/); let b = await ok(ANA, "floor-board"); assert.ok(Math.abs(b.gear[0].km - 15.2) < 0.02); assert.ok(b.records.runs.times.some((t) => t.name === "5 km")); assert.equal(b.activities[0].line.length > 10, true);
  const d = await ok(ANA, "floor-activity", { id: activity.id }); assert.equal(d.splits.length, 6); assert.equal(d.zones, null, "no zones until there's an age or a highest rate"); await no(BO, "floor-activity", { id: activity.id }, /not found/);
  await ok(ANA, "floor-stretch-save", { activityId: activity.id, name: "Canal", from: 1, to: 2 }); b = await ok(ANA, "floor-board"); assert.equal(b.stretches[0].times.length, 1);
  await ok(ANA, "floor-activity-delete", { id: activity.id }); assert.ok(Math.abs((await ok(ANA, "floor-board")).gear[0].km - 10) < 0.02);
  await no(ANA, "floor-activity-save", { kind: "run", distance: 10, secs: 60 }, /faster than a person/); await no(ANA, "floor-activity-save", { kind: "run", distance: 5 }, /How long/); await no(ANA, "floor-activity-save", { kind: "run", gpx: "<gpx></gpx>" }, /no route/);
});
test("plans grow sensibly, ease off, and never use every day", async () => {
  const p = buildPlan({ aim: "10k", days: [1, 3, 6], weeks: 10, start: "2026-12-28", longest: 4 }), long = p.days.filter((d) => d.type === "long").map((d) => d.km); for (let i = 1, top = long[0]; i < long.length; i++) { assert.ok(long[i] <= Math.max(top + 1, top * 1.1) + 0.5); top = Math.max(top, long[i]); } assert.equal(p.days.at(-1).km, 10); assert.equal(p.days.at(-1).type, "race");
  assert.deepEqual(buildPlan({ aim: "10k", days: [1, 3, 6], weeks: 10, start: "2026-12-28", longest: 4 }), p); await no(ANA, "floor-plan-build", { aim: "strength", days: [0, 1, 2, 3, 4, 5, 6] }, /one day a week/); await no(ANA, "floor-plan-build", { aim: "half", days: [1, 3], weeks: 2 }, /8 to 18/);
  const look = await ok(ANA, "floor-plan-build", { aim: "strength", days: [0, 2, 4], weeks: 6, look: true }); assert.ok(look.plan.days.length > 12); assert.equal((await ok(ANA, "floor-board")).plan.days.length, 0, "looking doesn't save"); await ok(ANA, "floor-plan-build", { aim: "strength", days: [0, 2, 4], weeks: 6 }); assert.ok((await ok(ANA, "floor-board")).plan.days.length > 12);
});
test("a missed day can move, be let go, and be put back", async () => {
  await ok(ANA, "floor-plan-day-save", { date: ago(2), kind: "run", title: "Easy", distance: 5 }); await ok(ANA, "floor-plan-day-save", { date: today, kind: "run", title: "Long", distance: 10 }); let b = await ok(ANA, "floor-board"); assert.equal(b.plan.missed, 1);
  const m = await ok(ANA, "floor-plan-mend", { how: "shift" }); b = await ok(ANA, "floor-board"); assert.equal(b.plan.missed, 0); assert.equal(b.plan.days[0].date, ago(-5)); assert.equal(new Date(b.plan.days[0].date).getUTCDay(), new Date(ago(2)).getUTCDay()); await ok(ANA, "floor-plan-unmend", m.undo); assert.equal((await ok(ANA, "floor-board")).plan.missed, 1);
  await ok(ANA, "floor-activity-save", { kind: "run", distance: 5, secs: 1800, day: ago(2) }); assert.equal((await ok(ANA, "floor-board")).plan.days[0].state, "done", "a run that day counts"); assert.equal(mendPlan([], today, "skip"), null);
});
test("starting a planned lift marks that day done when it's finished", async () => {
  await ok(ANA, "floor-plan-day-save", { date: today, kind: "lift", routineId: "starter-full" }); let b = await ok(ANA, "floor-board"); assert.equal(b.next.act.do, "floor-start"); const { session } = await ok(ANA, "floor-start", b.next.act.input); assert.equal(session.lifts.length, 5);
  await ok(ANA, "floor-set-save", { liftId: session.lifts[0].id, weight: 60, reps: 5 }); const f = await ok(ANA, "floor-finish", {}); b = await ok(ANA, "floor-board"); assert.equal(b.plan.days[0].state, "done"); await ok(ANA, "floor-session-delete", { sessionId: f.session.id }); assert.equal((await ok(ANA, "floor-board")).plan.days[0].state, "today");
});
test("body weight is the same record Mind reads, with no target attached", async () => {
  for (let i = 0; i < 10; i++) await ok(ANA, "floor-body-save", { weight: 80 + i * 0.1, day: ago(27 - i * 3) }); assert.equal(well.get("ana").length, 10); assert.equal(well.get("ana")[0].type, "weight_kg");
  const b = (await ok(ANA, "floor-board")).body; assert.equal(b.rows.length, 10); assert.ok(Math.abs(b.trend.perWeek - 0.23) < 0.02, `${b.trend.perWeek}`); await no(ANA, "floor-body-save", { weight: 4 }, /doesn't look right/); await no(ANA, "floor-body-save", {}, /at least one/); await ok(ANA, "floor-body-delete", { id: b.rows[0].id }); assert.equal(well.get("ana").length, 9);
  const said = JSON.stringify(await ok(ANA, "floor-board")).toLowerCase(); for (const w of ["calorie", "kcal", "bmi", "streak", "diet", "leaderboard"]) assert.ok(!said.includes(w), w);
});
test("a coach sees only what each person switched on, and nothing after they leave", async () => {
  const { groupId } = await ok(ANA, "floor-group-save", { name: "Tuesday crew", coach: "Ana" }), code = (await ok(ANA, "floor-board")).coaching.mine[0].code; await past(BO, ago(1), x3(90, 5));
  await no(ANA, "floor-group-join", { code, name: "A" }, /your own group/); await no(BO, "floor-group-join", { code: "NOPE22", name: "Bo" }, /No group/); await ok(BO, "floor-group-join", { code: code.toLowerCase(), name: "Bo Lind", shares: { sessions: true } });
  const g = (await ok(ANA, "floor-board")).coaching.mine[0]; assert.equal(g.trained, 1); assert.ok(!JSON.stringify(g).includes("Bo Lind"), "no names until you look for one"); await no(ANA, "floor-group-find", { id: groupId, q: "b" }, /two letters/); const [who] = (await ok(ANA, "floor-group-find", { id: groupId, q: "bo" })).people;
  let person = (await ok(ANA, "floor-group-person", { id: groupId, memberId: who.id })).person; assert.equal(person.sessions, null); assert.equal(person.weight, null); assert.equal(person.weeks.reduce((n, w) => n + w.sessions, 0), 1); await no(CY, "floor-group-person", { id: groupId, memberId: who.id }, /isn't in this group/);
  await ok(ANA, "floor-group-send", { id: groupId, routineId: "starter-full", date: today }); const w = (await ok(BO, "floor-board")).coaching.with[0]; assert.equal(w.sent.length, 1); assert.equal((await ok(BO, "floor-board")).plan.days.length, 0, "nothing lands in a plan unasked"); await ok(BO, "floor-group-answer", { id: groupId, sentId: w.sent[0].id, take: true }); const d = (await ok(BO, "floor-board")).plan.days[0]; assert.equal(d.from, "Ana"); assert.equal((await ok(BO, "floor-start", { planDayId: d.id })).session.lifts.length, 5);
  await ok(BO, "floor-group-shares-save", { id: groupId, shares: {} }); person = (await ok(ANA, "floor-group-person", { id: groupId, memberId: who.id })).person; assert.equal(person.weeks, null); await ok(BO, "floor-group-leave", { id: groupId }); await no(ANA, "floor-group-person", { id: groupId, memberId: who.id }, /isn't in this group/);
});
test("a club shows totals only, from people who agreed, and none under three", async () => {
  const { clubId } = await ok(ANA, "floor-club-save", { name: "Dawn lifters", open: true }); for (const u of [BO, CY]) await ok(u, "floor-club-join", { id: clubId }); for (const u of [ANA, BO, CY]) await past(u, today, x3(100, 5));
  await ok(ANA, "floor-club-count-set", { id: clubId, on: true }); await ok(BO, "floor-club-count-set", { id: clubId, on: true }); let k = (await ok(ANA, "floor-board")).clubs.mine[0]; assert.equal(k.week, null); assert.equal(k.short, 1);
  await ok(ANA, "floor-club-goal-save", { id: clubId, metric: "kg", target: 9000, to: ago(-20) }); await no(BO, "floor-club-goal-save", { id: clubId, metric: "kg", target: 1, to: ago(-20) }, /Only the person/); await ok(CY, "floor-club-count-set", { id: clubId, on: true }); k = (await ok(BO, "floor-board")).clubs.mine[0]; assert.equal(k.week.kg, 4500); assert.equal(k.goals[0].value, 4500); assert.ok(!/ana|"cy"/.test(JSON.stringify(k)), "nobody is named");
  await ok(CY, "floor-club-leave", { id: clubId }); assert.equal((await ok(ANA, "floor-board")).clubs.mine[0].week, null);
});
test("a shared workout opens for anyone, says nothing about its maker, and can be stopped", async () => {
  await ok(ANA, "floor-routine-save", { name: "Leg day!", lifts: [{ ex: SQUAT }] }); const r = (await ok(ANA, "floor-board")).routines[0], { link } = await ok(ANA, "floor-share", { routineId: r.id }), slug = link.slice(3); const page = await go({ actor: null }, "floor-workout-page", { slug }); assert.equal(page.result.workout.lifts.length, 1); assert.ok(!/"ana"|userId|routineId/i.test(JSON.stringify(page)));
  await ok(BO, "floor-routine-take", { slug }); assert.equal((await ok(BO, "floor-board")).routines.length, 1); await ok(BO, "floor-routine-take", { slug }); assert.equal((await ok(BO, "floor-board")).routines.length, 1); await ok(ANA, "floor-share", { routineId: r.id, stop: true }); await no({ actor: null }, "floor-workout-page", { slug }, /isn't shared/);
});
test("signed out: the list and the sample, nothing else", async () => {
  for (const [name] of [...actions].filter(([n]) => n.startsWith("floor-") && !["floor-exercises", "floor-exercise", "floor-workout-page", "floor-sample"].includes(n))) { const r = await go({ actor: null }, name); assert.equal(r.ok, false, name); assert.match(r.error || r.message || r.reason, /sign in|account|auth_required/i, name); }
  assert.equal((await ok({ actor: null }, "floor-exercises")).exercises.length, 897); const s = await ok({ actor: null }, "floor-sample"); assert.equal(s.board.live.lifts[0].sets.length, 3); assert.equal(s.board.plan.days.filter((d) => d.state === "today").length, 1); assert.ok(s.board.records.runs.times.length >= 4);
  const l = s.board.live.lifts[0], t = await ok({ actor: null }, "floor-sample", { steps: [{ action: "floor-set-save", input: { liftId: l.id, weight: 102.5, reps: 5 } }] }); assert.match(t.result.record.text, /Heaviest/); await no({ actor: null }, "floor-sample", { steps: [{ action: "floor-group-save", input: { name: "x" } }] }, /free account/); assert.equal(globalThis._concordSTATE.fitnessLens?.workouts?.has("sample") || false, false);
});

test("older records come when asked for, and one old record by its id", async () => {
  await ok(ANA, "floor-settings-save", { unit: "kg", dist: "km" }); const ids = [];
  for (let i = 0; i < 90; i++) ids.push((await ok(ANA, "floor-activity-save", { kind: "run", day: ago(i), distance: 5, secs: 1500 })).activity.id);
  const b = await ok(ANA, "floor-board"); assert.equal(b.activityCount, 90); assert.ok(b.activities.length < 90);
  assert.equal((await ok(ANA, "floor-board", { show: { activities: 90 } })).activities.length, 90);
  const last = ids.at(-1); assert.ok(!b.activities.some((a) => a.id === last)); assert.ok((await ok(ANA, "floor-board", { show: { id: last } })).activities.some((a) => a.id === last));
});
test("a watch's own distance wins when it is close to the track's, and not when it isn't", async () => {
  const points = Array.from({ length: 200 }, (_, i) => ({ lat: 51 + i * 0.0001, lon: -1, t: 1_770_000_000_000 + i * 4000 })), save = async (deviceKm) => { const r = await ok(ANA, "floor-activity-save", { kind: "run", points, deviceKm }); await ok(ANA, "floor-activity-delete", { id: r.activity.id }); return r; };
  const own = (await save()).activity.km; assert.equal((await save(own * 1.04)).activity.km, Math.round(own * 1.04 * 100) / 100); assert.equal((await save(own * 2)).activity.km, own);
});
test("a photo that can't be read is refused, not kept in pieces", async () => {
  const { activity } = await ok(ANA, "floor-activity-save", { kind: "run", distance: 5, secs: 1500 }); const add = (dataUrl) => actions.get("activity-photo-add")(ANA, null, { id: activity.id, dataUrl });
  assert.match(add("data:image/jpeg;base64,/9j/4AAQ....").error, /could not be read/); assert.match(add("data:image/svg+xml;base64,PHN2Zz4=").error, /could not be read/); assert.match(add(`data:image/jpeg;base64,${"A".repeat(2_500_001)}`).error, /too big/); assert.equal(add("data:image/jpeg;base64,AAAA").ok, true);
});
