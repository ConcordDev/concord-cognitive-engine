// A made-up lifter, eight weeks in: a session open on the platform, a sore shoulder on
// record, a missed Tuesday, a run to look at. The numbers follow from the rules, not from
// a script, so a visitor's own sets change what happens next.
import { plusDays, registerAppSample } from "../app-sample.js";
import { registerFloor } from "./floor.js";
import { registerPeople } from "./people.js";

const SQUAT = "Barbell_Squat", BENCH = "Barbell_Bench_Press_-_Medium_Grip", ROW = "Bent_Over_Barbell_Row", DEAD = "Barbell_Deadlift", PRESS = "Standing_Military_Press", CHIN = "Chin-Up", PLANK = "Plank", RDL = "Romanian_Deadlift";
const A = [[SQUAT, 3, 5, 5, 180], [BENCH, 3, 5, 5, 150], [ROW, 3, 8, 10, 120], [PLANK, 3, 30, 60, 60]], B = [[DEAD, 3, 5, 5, 180], [PRESS, 3, 5, 8, 150], [CHIN, 3, 5, 10, 120], [RDL, 2, 8, 10, 120]];
const lifts = (l) => l.map(([ex, sets, lo, hi, rest]) => ({ ex, sets, lo, hi, rest }));

/** A loop beside a river that doesn't exist: open water in the South Pacific, on purpose. */
function loop(km, pace, seed) {
  const out = [], n = Math.round((km * pace) / 5), r = (km * 1000) / 5.2; let t = 0;
  for (let i = 0; i <= n; i++) { const a = (i / n) * 2 * Math.PI, w = 1 + 0.18 * Math.sin(3 * a + seed) + 0.08 * Math.sin(5 * a), x = Math.cos(a) * r * w * 0.8, y = Math.sin(a) * r * w * 0.55; out.push({ lat: -45 + y / 111_195, lon: -140 + x / (111_195 * Math.cos(Math.PI / 4)), ele: 40 + 18 * Math.sin(2 * a + seed), t, hr: Math.round(138 + 14 * Math.sin(a * 1.5) + (i / n) * 14) }); t += 5; }
  return out;
}
async function fill(must, today) {
  await must("floor-settings-save", { unit: "kg", dist: "km", age: 34, restHr: 56, name: "Sam", plates: [[25, 2], [20, 1], [15, 1], [10, 2], [5, 2], [2.5, 2], [1.25, 1]].map(([w, pairs]) => ({ w, pairs })) });
  const a = (await must("floor-routine-save", { name: "Squat day", lifts: lifts(A) })).routine, b = (await must("floor-routine-save", { name: "Deadlift day", lifts: lifts(B) })).routine;
  const run = async (day, name, r, sets, note) => { const { session } = await must("floor-sessions-import", { from: "sample", unit: "kg", sessions: [{ start: `${day}T07:05:00Z`, minutes: 58, name, note, lifts: r.map(([ex], i) => ({ name: ex.replace(/_/g, " "), sets: sets[i] })) }] }); return session; };
  const three = (weight, reps) => reps.map((n) => ({ weight, reps: n }));
  for (let w = 7; w >= 1; w--) {
    const up = 7 - w, first = plusDays(today, -7 * w), second = plusDays(today, -7 * w + 3);
    await run(first, "Squat day", A, [[{ weight: 60, reps: 5, kind: "warmup" }, ...three(82.5 + up * 2.5, [5, 5, 5])], three(60 + Math.floor(up / 2) * 2.5, up % 2 ? [5, 5, 5] : [5, 5, 4]), three(50 + up, [10, 9, 8]), [{ secs: 40 + up * 2 }, { secs: 35 + up * 2 }]], up === 4 ? "Slept badly. Bar moved anyway." : "");
    if (w !== 3) await run(second, "Deadlift day", B, [three(100 + up * 5, [5, 5, 5]), three(37.5 + Math.floor(up / 3) * 2.5, [7, 6, 6]), [{ reps: 6 + Math.floor(up / 2) }, { reps: 6 }, { reps: 5 }], three(70, [10, 10])]);
  }
  await must("floor-gear-save", { name: "Grey road shoes", kind: "shoes", used: 412, until: 650 });
  for (const [ago, km, pace, name, seed] of [[23, 5.1, 352, "River loop", 1], [16, 5.1, 345, "River loop", 1], [9, 7.4, 368, "Long way round", 2], [2, 5.1, 338, "River loop", 1]]) await must("floor-activity-save", { kind: "run", name, day: plusDays(today, -ago), start: `${plusDays(today, -ago)}T18:10:00Z`, points: loop(km, pace, seed) });
  for (let d = 56; d >= 0; d -= 3) await must("floor-body-save", { day: plusDays(today, -d), weight: Math.round((78.4 + (56 - d) * 0.012 + Math.sin(d * 1.7) * 0.5) * 10) / 10 });
  for (let d = 27; d >= 0; d -= 1) if (d % 9 !== 4) await must("floor-body-save", { day: plusDays(today, -d), sleep: Math.round((7.2 + Math.sin(d * 2.3) * 0.8) * 10) / 10, restHr: Math.round(57 - (27 - d) * 0.05 + Math.sin(d * 1.3) * 1.6) });
  await must("floor-goal-save", { metric: "sessions", target: 3, period: "week" });
  await must("floor-plan-day-save", { date: plusDays(today, 0), kind: "lift", routineId: a.id }); await must("floor-plan-day-save", { date: plusDays(today, 2), kind: "run", title: "Easy run", distance: 5, note: "Slow enough to talk." }); await must("floor-plan-day-save", { date: plusDays(today, 3), kind: "lift", routineId: b.id }); await must("floor-plan-day-save", { date: plusDays(today, 5), kind: "run", title: "Long run", distance: 8 }); await must("floor-plan-day-save", { date: plusDays(today, 7), kind: "lift", routineId: a.id });
  // Squat day is under way: warmed up, first working set in.
  const { session } = await must("floor-start", { routineId: a.id }), squat = session.lifts[0].id;
  for (const [weight, reps, kind] of [[60, 5, "warmup"], [80, 3, "warmup"], [100, 5, "work"]]) await must("floor-set-save", { liftId: squat, weight, reps, kind });
}
export function registerFitnessSample(registerLensAction) {
  registerAppSample(registerLensAction, {
    domain: "fitness", name: "floor-sample", board: "floor-board", what: "training", fill,
    register: (put, uid) => {
      const state = {}, weigh = []; let n = 0;
      const body = { list: async () => [...weigh].sort((x, y) => x.day.localeCompare(y.day)), add: async (_c, _u, r) => { weigh.push({ id: `w_${++n}`, ...r }); return { ok: true }; }, remove: async (_c, _u, id) => { const i = weigh.findIndex((r) => r.id === id); if (i < 0) return { ok: false }; weigh.splice(i, 1); return { ok: true }; } };
      const floor = registerFloor(put, { getState: () => state, save: () => {}, uid, body, call: async () => undefined }); registerPeople(floor, { body });
    },
    allowed: new Set(["floor-settings-save", "floor-start", "floor-lift-add", "floor-lift-save", "floor-lift-delete", "floor-set-save", "floor-set-delete", "floor-finish", "floor-session-save", "floor-session-delete", "floor-routine-save", "floor-routine-delete", "floor-activity-save", "floor-activity", "floor-activity-delete", "floor-exercise", "floor-gear-save", "floor-gear-delete", "floor-stretch-save", "floor-stretch-delete", "floor-plan-day-save", "floor-plan-day-delete", "floor-plan-build", "floor-plan-mend", "floor-plan-unmend", "floor-plan-delete", "floor-goal-save", "floor-goal-delete", "floor-body-save", "floor-body-delete"]),
    // A visitor's own files stay with them: the sample takes typed activities only.
    refuse: (action, input) => action === "floor-activity-save" && !!(input.points || input.gpx),
  });
}
