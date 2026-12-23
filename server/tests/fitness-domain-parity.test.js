import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerFitnessActions from "../domains/fitness.js";
import { packDtuData } from "../lib/dtu-at-rest.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`fitness.${name}`);
  assert.ok(fn, `fitness.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerFitnessActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

describe("fitness.workout-list/save", () => {
  it("save + list scoped per user", () => {
    // Fixture carries one exercise: since the F5 fix, workout-save
    // refuses a session with no exercises (see the pin below), so the
    // scoping fixture can no longer ride an empty session.
    const w = { id: "wo1", title: "Push day", startedAt: new Date().toISOString(), exercises: [{ id: "ex1", name: "Bench Press", sets: [{ reps: 5, weight: 60, done: true }] }] };
    assert.equal(call("workout-save", ctxA, { workout: w }).ok, true);
    const list = call("workout-list", ctxA, {});
    assert.equal(list.result.workouts.length, 1);
    assert.equal(call("workout-list", ctxB, {}).result.workouts.length, 0);
  });

  it("rejects empty workout payload", () => {
    assert.equal(call("workout-save", ctxA, {}).ok, false);
  });

  it("F5: rejects a session with no exercises (empty-session Finish)", () => {
    const empty = { id: "wo_empty", title: "Empty", startedAt: new Date().toISOString(), exercises: [] };
    const r = call("workout-save", ctxA, { workout: empty });
    assert.equal(r.ok, false);
    assert.match(r.error, /no exercises/);
    const noEx = { id: "wo_noex", title: "NoEx", startedAt: new Date().toISOString() };
    assert.equal(call("workout-save", ctxA, { workout: noEx }).ok, false);
    assert.equal(call("workout-list", ctxA, {}).result.workouts.length, 0);
  });
});

describe("fitness.hr-zones", () => {
  it("Tanaka formula returns 5 zones with ascending bpm and correct max", () => {
    const r = call("hr-zones", ctxA, { age: 30, restingHr: 60, method: "tanaka" });
    assert.equal(r.ok, true);
    assert.equal(r.result.maxHr, Math.round(208 - 0.7 * 30));
    assert.equal(r.result.zones.length, 5);
    for (let i = 1; i < r.result.zones.length; i++) {
      assert.ok(r.result.zones[i].lowBpm >= r.result.zones[i - 1].lowBpm);
    }
  });

  it("Fox formula uses 220 − age", () => {
    const r = call("hr-zones", ctxA, { age: 30, method: "fox" });
    assert.equal(r.result.maxHr, 190);
  });

  it("Karvonen uses HR reserve (resting matters)", () => {
    const r1 = call("hr-zones", ctxA, { age: 30, restingHr: 50, method: "karvonen" });
    const r2 = call("hr-zones", ctxA, { age: 30, restingHr: 80, method: "karvonen" });
    assert.notEqual(r1.result.zones[2].lowBpm, r2.result.zones[2].lowBpm);
  });
});

describe("fitness.recovery-history (real device data only)", () => {
  it("returns empty + setup hint when no wearable connected", () => {
    const r = call("recovery-history", ctxA, { days: 14 });
    assert.equal(r.ok, true);
    assert.deepEqual(r.result.days, []);
    assert.equal(r.result.source, "empty");
    assert.match(r.result.notes, /wearable|Whoop|Apple Watch|Garmin|Fitbit/);
  });

  it("returns logged entries within the requested window when populated", () => {
    const state = globalThis._concordSTATE;
    state.fitnessLens = state.fitnessLens || {};
    state.fitnessLens.recoveryEntries = new Map();
    state.fitnessLens.recoveryEntries.set("user_a", [
      { date: new Date(Date.now() - 1 * 86400000).toISOString().slice(0, 10), recoveryScore: 72, hrv: 50, restingHr: 55 },
      { date: new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10), recoveryScore: 60, hrv: 42, restingHr: 60 }, // outside 14-day window
    ]);
    const r = call("recovery-history", ctxA, { days: 14 });
    assert.equal(r.result.days.length, 1);
    assert.equal(r.result.source, "device");
  });
});

describe("fitness.activity-summary (real device data only)", () => {
  it("returns empty + setup hint when no wearable connected", () => {
    const r = call("activity-summary", ctxA, { days: 7 });
    assert.equal(r.ok, true);
    assert.deepEqual(r.result.days, []);
    assert.equal(r.result.source, "empty");
    assert.match(r.result.notes, /wearable|Apple Watch|Fitbit|Garmin/);
  });
});

describe("fitness.workout-plan-generate", () => {
  it("falls back to a deterministic plan when LLM unavailable", async () => {
    // The macro now ALWAYS returns a guaranteed deterministic plan (LLM is opt-in
    // enhancement via CONCORD_FITNESS_PLAN_LLM). The old "reject when LLM unavailable"
    // assertion was stale — an LLM-off box must still produce a usable program.
    const r = await call("workout-plan-generate", ctxA, { goal: "strength" });
    assert.equal(r.ok, true);
    assert.equal(r.result.plan.goal, "strength");
    assert.notEqual(r.result.plan.composedBy, "llm");
    assert.ok(Array.isArray(r.result.plan.template) && r.result.plan.template.length > 0);
  });

  it("parses JSON plan from conscious brain (LLM enhancement enabled)", async () => {
    // LLM is opt-in (CONCORD_FITNESS_PLAN_LLM); enable it to exercise the conscious-brain path.
    const prev = process.env.CONCORD_FITNESS_PLAN_LLM;
    process.env.CONCORD_FITNESS_PLAN_LLM = "true";
    try {
      const ctx = {
        actor: { userId: "user_a" }, userId: "user_a",
        llm: { chat: async () => ({
          text: '{"plan":{"goal":"strength","weeks":8,"daysPerWeek":4,"template":[{"day":"Monday","focus":"Upper","duration":60,"exercises":[{"name":"Bench","sets":4,"reps":"5","restSec":180}]}],"progression":"+5lb each week","nutrition":"surplus 200 kcal"}}',
        }) },
      };
      const r = await call("workout-plan-generate", ctx, { goal: "strength" });
      assert.equal(r.ok, true);
      assert.equal(r.result.plan.goal, "strength");
      assert.equal(r.result.plan.template[0].exercises[0].name, "Bench");
    } finally {
      if (prev === undefined) delete process.env.CONCORD_FITNESS_PLAN_LLM; else process.env.CONCORD_FITNESS_PLAN_LLM = prev;
    }
  });

  it("garbage LLM output degrades gracefully to the deterministic plan", async () => {
    // Current design: a bad/garbled LLM response falls through to the guaranteed
    // deterministic plan (ok:true), NOT a hard reject — an LLM-off/garbled box still works.
    const prev = process.env.CONCORD_FITNESS_PLAN_LLM;
    process.env.CONCORD_FITNESS_PLAN_LLM = "true";
    try {
      const ctx = { actor: { userId: "user_a" }, userId: "user_a", llm: { chat: async () => ({ text: "can't help" }) } };
      const r = await call("workout-plan-generate", ctx, { goal: "strength" });
      assert.equal(r.ok, true);
      assert.notEqual(r.result.plan.composedBy, "llm");
    } finally {
      if (prev === undefined) delete process.env.CONCORD_FITNESS_PLAN_LLM; else process.env.CONCORD_FITNESS_PLAN_LLM = prev;
    }
  });
});

describe("regression: pre-existing analytical macros still work", () => {
  it("progressionCalc returns recommendations array", () => {
    const r = ACTIONS.get("fitness.progressionCalc")(ctxA, { data: { exercises: [{ name: "Squat", weight: 225, reps: 5, rpe: 7 }] } }, {});
    assert.equal(r.ok, true);
    assert.equal(r.result.recommendations.length, 1);
  });

  it("bodyCompReport returns BMI + category", () => {
    const r = ACTIONS.get("fitness.bodyCompReport")(ctxA, { data: { weight: 180, height: 70, unit: "imperial", sex: "male", age: 30 } }, {});
    assert.equal(r.ok, true);
    assert.ok(r.result.bmi > 0);
    assert.ok(typeof r.result.bmiCategory === "string");
  });

  it("periodization returns phases for strength goal", () => {
    const r = ACTIONS.get("fitness.periodization")(ctxA, { data: {} }, { weeks: 12, goal: "strength" });
    assert.equal(r.ok, true);
    assert.equal(r.result.phases.length, 4);
  });
});

// ─── Strava + Garmin Connect 2026 parity ──────────────────────────────

const todayISO = () => new Date().toISOString().slice(0, 10);
const daysAgoISO = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

describe("fitness.activity-* CRUD", () => {
  it("create computes pace, speed, relative effort", () => {
    const r = call("activity-create", ctxA, { type: "run", distanceKm: 10, durationSec: 3000, avgHr: 150, maxHr: 180 });
    assert.equal(r.ok, true);
    assert.equal(r.result.activity.paceSecPerKm, 300);
    assert.ok(r.result.activity.speedKmh > 11 && r.result.activity.speedKmh < 13);
    assert.ok(r.result.activity.relativeEffort > 0);
  });

  it("rejects unknown type and zero duration", () => {
    assert.equal(call("activity-create", ctxA, { type: "teleport", durationSec: 100 }).ok, false);
    assert.equal(call("activity-create", ctxA, { type: "run", durationSec: 0 }).ok, false);
  });

  it("list is per-user scoped and aggregates distance", () => {
    call("activity-create", ctxA, { type: "run", distanceKm: 5, durationSec: 1500 });
    call("activity-create", ctxA, { type: "ride", distanceKm: 20, durationSec: 3600 });
    call("activity-create", ctxB, { type: "run", distanceKm: 8, durationSec: 2400 });
    const a = call("activity-list", ctxA, {});
    assert.equal(a.result.count, 2);
    assert.equal(a.result.totalDistanceKm, 25);
    assert.equal(call("activity-list", ctxB, {}).result.count, 1);
    assert.equal(call("activity-list", ctxA, { type: "ride" }).result.count, 1);
  });

  it("detail returns formatted fields, delete removes", () => {
    const id = call("activity-create", ctxA, { type: "run", distanceKm: 5, durationSec: 1500 }).result.activity.id;
    const d = call("activity-detail", ctxA, { id });
    assert.equal(d.ok, true);
    assert.equal(d.result.activity.pace, "5:00");
    assert.equal(call("activity-delete", ctxA, { id }).ok, true);
    assert.equal(call("activity-detail", ctxA, { id }).ok, false);
  });

  it("kudos toggle is idempotent per user", () => {
    const id = call("activity-create", ctxA, { type: "run", distanceKm: 5, durationSec: 1500 }).result.activity.id;
    const k1 = call("activity-kudos", ctxB, { id, ownerUserId: "user_a" });
    assert.equal(k1.result.kudosCount, 1);
    const k2 = call("activity-kudos", ctxB, { id, ownerUserId: "user_a" });
    assert.equal(k2.result.kudosCount, 0);
  });
});

describe("fitness.segment-* + leaderboard", () => {
  it("create + efforts rank ascending, CR detected", () => {
    const seg = call("segment-create", ctxA, { name: "Hill Climb", distanceKm: 2, elevationGainM: 120 }).result.segment;
    const e1 = call("segment-effort", ctxA, { segmentId: seg.id, timeSeconds: 600 });
    assert.equal(e1.result.isPR, true);
    assert.equal(e1.result.isCourseRecord, true);
    call("segment-effort", ctxB, { segmentId: seg.id, timeSeconds: 540 });
    const e3 = call("segment-effort", ctxA, { segmentId: seg.id, timeSeconds: 580 });
    assert.equal(e3.result.isPR, true);          // beat own 600
    assert.equal(e3.result.isCourseRecord, false); // B holds 540
    const board = call("segment-leaderboard", ctxA, { segmentId: seg.id });
    assert.equal(board.result.leaderboard[0].timeSeconds, 540);
    assert.equal(board.result.leaderboard[0].title, "CR");
    assert.equal(board.result.athletes, 2);
  });

  it("rejects missing segment and bad time", () => {
    assert.equal(call("segment-effort", ctxA, { segmentId: "nope", timeSeconds: 100 }).ok, false);
    const seg = call("segment-create", ctxA, { name: "S", distanceKm: 1 }).result.segment;
    assert.equal(call("segment-effort", ctxA, { segmentId: seg.id, timeSeconds: 0 }).ok, false);
  });
});

describe("fitness.route-*", () => {
  it("create rates difficulty from climb-per-km, list + delete", () => {
    const easy = call("route-create", ctxA, { name: "Flat", distanceKm: 10, elevationGainM: 50 });
    assert.equal(easy.result.route.difficulty, "easy");
    const hard = call("route-create", ctxA, { name: "Climby", distanceKm: 10, elevationGainM: 600 });
    assert.equal(hard.result.route.difficulty, "extreme");
    assert.equal(call("route-list", ctxA, {}).result.count, 2);
    assert.equal(call("route-delete", ctxA, { id: easy.result.route.id }).ok, true);
    assert.equal(call("route-list", ctxA, {}).result.count, 1);
  });
});

describe("fitness.training-load (CTL/ATL/TSB)", () => {
  it("computes fitness/fatigue/form from activity history", () => {
    for (let i = 20; i >= 0; i--) {
      call("activity-create", ctxA, { type: "run", distanceKm: 8, durationSec: 2400, avgHr: 150, maxHr: 185, date: daysAgoISO(i) });
    }
    const r = call("training-load", ctxA, {});
    assert.equal(r.ok, true);
    assert.ok(r.result.fitness > 0);
    assert.ok(r.result.fatigue > 0);
    // form ≈ fitness − fatigue (each rounded independently, allow 0.15 drift)
    assert.ok(Math.abs(r.result.form - (r.result.fitness - r.result.fatigue)) <= 0.15);
    assert.ok(typeof r.result.status === "string");
  });

  it("empty history yields zeros", () => {
    const r = call("training-load", ctxB, {});
    assert.equal(r.result.fitness, 0);
    assert.equal(r.result.status, "no_data");
  });
});

describe("fitness.vo2max-estimate + race-predictor", () => {
  it("VO2max from a 20:00 5K is in a realistic band", () => {
    const r = call("vo2max-estimate", ctxA, { distanceKm: 5, durationSec: 1200 });
    assert.equal(r.ok, true);
    assert.ok(r.result.vo2max > 40 && r.result.vo2max < 60, `vo2max ${r.result.vo2max}`);
  });

  it("race predictions increase with distance", () => {
    const r = call("race-predictor", ctxA, { vo2max: 50 });
    assert.equal(r.ok, true);
    const t = r.result.predictions.map((p) => p.timeSeconds);
    for (let i = 1; i < t.length; i++) assert.ok(t[i] > t[i - 1], "longer race takes longer");
    // marathon pace slower than 5K pace
    assert.ok(r.result.predictions[3].paceSecPerKm > r.result.predictions[0].paceSecPerKm);
  });

  it("predictor falls back to logged runs", () => {
    call("activity-create", ctxB, { type: "run", distanceKm: 5, durationSec: 1300 });
    const r = call("race-predictor", ctxB, {});
    assert.equal(r.ok, true);
    assert.equal(r.result.source, "best logged run");
  });
});

describe("fitness.hrv + readiness + body-battery", () => {
  it("hrv-status needs 3 samples then reports balanced", () => {
    assert.equal(call("hrv-status", ctxA, {}).result.status, "insufficient_data");
    for (let i = 0; i < 5; i++) call("hrv-log", ctxA, { rmssd: 60, date: daysAgoISO(i) });
    const r = call("hrv-status", ctxA, {});
    assert.equal(r.result.status, "balanced");
    assert.equal(r.result.samples, 5);
  });

  it("hrv-log rejects non-positive rmssd", () => {
    assert.equal(call("hrv-log", ctxA, { rmssd: 0 }).ok, false);
  });

  it("training-readiness scores higher with good sleep", () => {
    const low = call("training-readiness", ctxA, { sleepHours: 4 }).result.score;
    const high = call("training-readiness", ctxA, { sleepHours: 8 }).result.score;
    assert.ok(high > low);
    assert.ok(high >= 1 && high <= 100);
  });

  it("body-battery responds to sleep and clamps", () => {
    const r = call("body-battery", ctxA, { sleepHours: 8 });
    assert.ok(r.result.battery >= 5 && r.result.battery <= 100);
    assert.ok(typeof r.result.state === "string");
  });
});

describe("fitness.goal-*", () => {
  it("tracks weekly distance progress", () => {
    call("activity-create", ctxA, { type: "run", distanceKm: 12, durationSec: 3600, date: todayISO() });
    const g = call("goal-create", ctxA, { metric: "distance", target: 30, period: "week" });
    assert.equal(g.ok, true);
    const list = call("goal-list", ctxA, {});
    assert.equal(list.result.goals[0].progress.value, 12);
    assert.equal(list.result.goals[0].progress.pct, 40);
    assert.equal(list.result.goals[0].progress.complete, false);
  });

  it("rejects bad metric / target and deletes", () => {
    assert.equal(call("goal-create", ctxA, { metric: "vibes", target: 5 }).ok, false);
    assert.equal(call("goal-create", ctxA, { metric: "distance", target: 0 }).ok, false);
    const id = call("goal-create", ctxA, { metric: "activity_count", target: 3 }).result.goal.id;
    assert.equal(call("goal-delete", ctxA, { id }).ok, true);
    assert.equal(call("goal-list", ctxA, {}).result.count, 0);
  });
});

describe("fitness.personal-records", () => {
  it("surfaces longest distance and fastest pace", () => {
    call("activity-create", ctxA, { type: "run", distanceKm: 5, durationSec: 1200 });   // 4:00/km
    call("activity-create", ctxA, { type: "run", distanceKm: 21, durationSec: 6300 });  // longer, slower
    const r = call("personal-records", ctxA, {});
    assert.equal(r.ok, true);
    const longest = r.result.records.find((x) => x.label === "Longest distance");
    assert.equal(longest.value, 21);
    const fastest = r.result.records.find((x) => x.label === "Fastest run pace");
    assert.equal(fastest.value, 240);
  });

  it("empty log returns no records", () => {
    assert.equal(call("personal-records", ctxB, {}).result.records.length, 0);
  });
});

describe("fitness.gear-*", () => {
  it("activity mileage accrues onto gear and flags wear", () => {
    const gear = call("gear-add", ctxA, { name: "Pegasus", kind: "shoes", retireAtKm: 100 }).result.gear;
    call("activity-create", ctxA, { type: "run", distanceKm: 90, durationSec: 18000, gearId: gear.id });
    const list = call("gear-list", ctxA, {});
    assert.equal(list.result.gear[0].distanceKm, 90);
    assert.equal(list.result.gear[0].status, "wearing_out");
    assert.equal(call("gear-retire", ctxA, { id: gear.id }).result.gear.retired, true);
  });

  it("deleting an activity rolls gear mileage back", () => {
    const gear = call("gear-add", ctxA, { name: "Bike", kind: "bike" }).result.gear;
    const act = call("activity-create", ctxA, { type: "ride", distanceKm: 40, durationSec: 5400, gearId: gear.id }).result.activity;
    call("activity-delete", ctxA, { id: act.id });
    assert.equal(call("gear-list", ctxA, {}).result.gear[0].distanceKm, 0);
  });
});

describe("fitness.club-* + challenge-*", () => {
  it("club create + join + leave", () => {
    const club = call("club-create", ctxA, { name: "Dawn Patrol", sport: "run" }).result.club;
    assert.equal(call("club-join", ctxB, { id: club.id }).result.memberCount, 2);
    assert.equal(call("club-join", ctxB, { id: club.id, leave: true }).result.memberCount, 1);
    assert.equal(call("club-list", ctxB, { mine: true }).result.count, 0);
  });

  it("challenge leaderboard ranks participants by progress", () => {
    const ch = call("challenge-create", ctxA, {
      name: "100km May", metric: "distance", target: 100,
      startDate: daysAgoISO(5), endDate: daysAgoISO(-25),
    }).result.challenge;
    call("challenge-join", ctxB, { id: ch.id });
    call("activity-create", ctxA, { type: "run", distanceKm: 30, durationSec: 9000, date: daysAgoISO(1) });
    call("activity-create", ctxB, { type: "run", distanceKm: 55, durationSec: 16000, date: daysAgoISO(1) });
    const list = call("challenge-list", ctxB, { mine: true });
    const c = list.result.challenges[0];
    assert.equal(c.leaderboard[0].userId, "user_b");
    assert.equal(c.leaderboard[0].value, 55);
    assert.equal(c.myProgress.value, 55);
  });

  it("a stranger listing challenges does not receive other people's activity totals", () => {
    const ch = call("challenge-create", ctxA, {
      name: "Private miles", metric: "distance", target: 100,
      startDate: daysAgoISO(5), endDate: daysAgoISO(-25),
    }).result.challenge;
    call("activity-create", ctxA, { type: "run", distanceKm: 731.25, durationSec: 9000, date: daysAgoISO(1) });
    const list = call("challenge-list", ctxB, {});
    const row = list.result.challenges.find((c) => c.id === ch.id);
    assert.ok(row);
    assert.equal(row.joined, false);
    assert.equal(row.leaderboard.length, 0);
    assert.equal(row.myProgress.value, 0);
    // A total no id or date can contain by chance; "30" turned up in random ids.
    assert.equal(JSON.stringify(row).includes("731.25"), false);
    // The person who logged it does see it, so the check above can fail.
    const own = call("challenge-list", ctxA, {}).result.challenges.find((c) => c.id === ch.id);
    assert.ok(JSON.stringify(own).includes("731.25"));
  });

  it("challenge rejects bad metric", () => {
    assert.equal(call("challenge-create", ctxA, { name: "X", metric: "kudos", target: 5 }).ok, false);
  });
});

describe("fitness.fitness-dashboard", () => {
  it("aggregates week totals, training load, goals, gear", () => {
    call("activity-create", ctxA, { type: "run", distanceKm: 10, durationSec: 3000, date: todayISO() });
    call("goal-create", ctxA, { metric: "distance", target: 50, period: "week" });
    call("gear-add", ctxA, { name: "Shoes", kind: "shoes" });
    const r = call("fitness-dashboard", ctxA, {});
    assert.equal(r.ok, true);
    assert.equal(r.result.week.activities, 1);
    assert.equal(r.result.week.distanceKm, 10);
    assert.equal(r.result.goals.total, 1);
    assert.equal(r.result.gear.tracked, 1);
    assert.equal(r.result.totals.activities, 1);
  });
});

// ─── Strava / Garmin 2026 parity backlog ──────────────────────────────

describe("fitness.gps-record + gps-track (GPS recording + GPX import)", () => {
  const pt = (lat, lon, ele, tOffsetSec) => ({
    lat, lon, ele,
    t: new Date(Date.now() - 3600000 + tOffsetSec * 1000).toISOString(),
  });

  it("records a point stream into a backed activity with computed summary", () => {
    const points = [
      pt(37.0000, -122.0000, 10, 0),
      pt(37.0030, -122.0000, 14, 120),
      pt(37.0060, -122.0000, 20, 240),
    ];
    const r = call("gps-record", ctxA, { type: "run", points });
    assert.equal(r.ok, true);
    assert.ok(r.result.activity.hasGps);
    assert.equal(r.result.activity.source, "gps_recording");
    assert.ok(r.result.summary.distanceKm > 0);
    assert.ok(r.result.summary.elevationGainM >= 10);
  });

  it("rejects a stream with fewer than 2 points", () => {
    assert.equal(call("gps-record", ctxA, { type: "run", points: [pt(37, -122, 0, 0)] }).ok, false);
  });

  it("imports a GPX string and round-trips the raw track", () => {
    const gpx = `<?xml version="1.0"?><gpx><trk><trkseg>
      <trkpt lat="40.0000" lon="-105.0000"><ele>1600</ele><time>2026-05-01T08:00:00Z</time></trkpt>
      <trkpt lat="40.0050" lon="-105.0000"><ele>1620</ele><time>2026-05-01T08:05:00Z</time></trkpt>
      <trkpt lat="40.0100" lon="-105.0000"><ele>1650</ele><time>2026-05-01T08:10:00Z</time></trkpt>
    </trkseg></trk></gpx>`;
    const r = call("gps-record", ctxA, { type: "hike", gpx });
    assert.equal(r.ok, true);
    assert.equal(r.result.imported, true);
    assert.equal(r.result.activity.source, "gpx_import");
    const track = call("gps-track", ctxA, { id: r.result.activity.id });
    assert.equal(track.ok, true);
    assert.equal(track.result.track.points.length, 3);
  });
});

describe("fitness.wearable-* (link / status / sync)", () => {
  it("links a provider, lists it, and unlinks", () => {
    const r = call("wearable-link", ctxA, { provider: "garmin", deviceName: "Forerunner 965" });
    assert.equal(r.ok, true);
    assert.equal(r.result.link.provider, "garmin");
    assert.equal(call("wearable-status", ctxA, {}).result.count, 1);
    assert.equal(call("wearable-link", ctxA, { provider: "garmin", unlink: true }).ok, true);
    assert.equal(call("wearable-status", ctxA, {}).result.count, 0);
  });

  it("rejects an unknown provider", () => {
    assert.equal(call("wearable-link", ctxA, { provider: "casio" }).ok, false);
  });

  it("syncs HR/sleep/steps into recovery + activity logs", () => {
    call("wearable-link", ctxA, { provider: "whoop" });
    const r = call("wearable-sync", ctxA, {
      provider: "whoop",
      samples: [
        { date: daysAgoISO(1), restingHr: 52, hrv: 65, sleepHours: 7.8, recoveryScore: 80, steps: 9000, activeCalories: 420 },
      ],
    });
    assert.equal(r.ok, true);
    assert.ok(r.result.synced >= 2);
    assert.equal(call("recovery-history", ctxA, { days: 7 }).result.days.length, 1);
    assert.equal(call("activity-summary", ctxA, { days: 7 }).result.days.length, 1);
  });

  it("requires the provider to be linked before sync", () => {
    assert.equal(call("wearable-sync", ctxB, { provider: "fitbit", samples: [{ date: todayISO(), steps: 100 }] }).ok, false);
  });
});

describe("fitness.activity-heatmap + segment-explore (map surfaces)", () => {
  it("aggregates GPS track points into a density grid", () => {
    const points = [
      { lat: 51.5000, lon: -0.1000, t: new Date(Date.now() - 600000).toISOString() },
      { lat: 51.5005, lon: -0.1000, t: new Date(Date.now() - 300000).toISOString() },
      { lat: 51.5010, lon: -0.1000, t: new Date().toISOString() },
    ];
    call("gps-record", ctxA, { type: "run", points });
    const r = call("activity-heatmap", ctxA, {});
    assert.equal(r.ok, true);
    assert.ok(r.result.cells.length > 0);
    assert.equal(r.result.tracks, 1);
    assert.ok(r.result.bounds);
  });

  it("surfaces only geo-located segments on segment-explore", () => {
    call("segment-create", ctxA, { name: "No geo", distanceKm: 1 });
    call("segment-create", ctxA, { name: "Geo climb", distanceKm: 2, lat: 46.5, lon: 7.9 });
    const r = call("segment-explore", ctxA, {});
    assert.equal(r.ok, true);
    assert.equal(r.result.count, 1);
    assert.equal(r.result.segments[0].name, "Geo climb");
  });
});

describe("fitness.activity-photo-* + comments thread", () => {
  it("attaches and removes photos", () => {
    const id = call("activity-create", ctxA, { type: "ride", distanceKm: 20, durationSec: 3600 }).result.activity.id;
    const add = call("activity-photo-add", ctxA, { id, dataUrl: "data:image/png;base64,AAAA", caption: "summit" });
    assert.equal(add.ok, true);
    assert.equal(add.result.photoCount, 1);
    const photoId = add.result.photo.id;
    assert.equal(call("activity-photo-remove", ctxA, { id, photoId }).result.photoCount, 0);
  });

  it("rejects a photo with no url or dataUrl", () => {
    const id = call("activity-create", ctxA, { type: "run", distanceKm: 5, durationSec: 1500 }).result.activity.id;
    assert.equal(call("activity-photo-add", ctxA, { id }).ok, false);
  });

  it("reads a comment thread and deletes a comment", () => {
    const id = call("activity-create", ctxA, { type: "run", distanceKm: 5, durationSec: 1500 }).result.activity.id;
    call("activity-kudos", ctxB, { id, ownerUserId: "user_a", comment: "great pace!" });
    const thread = call("activity-comments", ctxA, { id });
    assert.equal(thread.ok, true);
    assert.equal(thread.result.comments.length, 1);
    assert.equal(call("activity-comment-delete", ctxA, { id, index: 0 }).result.commentCount, 0);
  });
});

describe("fitness.beacon-* (live activity sharing)", () => {
  it("starts a beacon, pings position, exposes a share token", () => {
    const start = call("beacon-start", ctxA, { type: "run" });
    assert.equal(start.ok, true);
    assert.ok(start.result.beacon.shareToken.startsWith("bcn_"));
    const id = start.result.beacon.id;
    const ping = call("beacon-ping", ctxA, { id, lat: 48.85, lon: 2.35, distanceKm: 1.2, durationSec: 400 });
    assert.equal(ping.ok, true);
    assert.equal(ping.result.pingCount, 1);
  });

  it("a follower reads live status via the share token", () => {
    const start = call("beacon-start", ctxA, { type: "ride" });
    call("beacon-ping", ctxA, { id: start.result.beacon.id, lat: 1, lon: 1 });
    const status = call("beacon-status", ctxB, { shareToken: start.result.beacon.shareToken });
    assert.equal(status.ok, true);
    assert.equal(status.result.isOwner, false);
    assert.equal(status.result.beacon.status, "live");
  });

  it("stops a beacon and blocks non-owner control", () => {
    const start = call("beacon-start", ctxA, { type: "run" });
    assert.equal(call("beacon-ping", ctxB, { id: start.result.beacon.id, lat: 1, lon: 1 }).ok, false);
    assert.equal(call("beacon-stop", ctxA, { id: start.result.beacon.id }).result.beacon.status, "ended");
  });
});

describe("fitness.plan-* (training-plan calendar + adaptive reschedule)", () => {
  it("creates a plan and computes adherence against logged activities", () => {
    call("activity-create", ctxA, { type: "run", distanceKm: 8, durationSec: 2400, date: daysAgoISO(1) });
    const r = call("plan-create", ctxA, {
      name: "Marathon block",
      sessions: [
        { date: daysAgoISO(1), type: "easy", title: "Easy 8k", targetDistanceKm: 8 },
        { date: daysAgoISO(3), type: "long", title: "Long run", targetDistanceKm: 20 },
        { date: daysAgoISO(-2), type: "tempo", title: "Tempo", targetDistanceKm: 10 },
      ],
    });
    assert.equal(r.ok, true);
    const list = call("plan-list", ctxA, {});
    const plan = list.result.plans[0];
    assert.equal(plan.adherence.completed, 1); // the day-1 run matches
    assert.equal(plan.adherence.missed, 1);    // day-3 long run missed
    assert.equal(plan.adherence.upcoming, 1);  // future tempo
  });

  it("rejects a plan with no sessions", () => {
    assert.equal(call("plan-create", ctxA, { name: "Empty" }).ok, false);
  });

  it("plan-reschedule slides missed sessions forward and deletes plans", () => {
    const r = call("plan-create", ctxB, {
      name: "Base",
      sessions: [{ date: daysAgoISO(5), type: "long", targetDistanceKm: 15 }],
    });
    const planId = r.result.plan.id;
    const resched = call("plan-reschedule", ctxB, { planId, shiftDays: 3 });
    assert.equal(resched.ok, true);
    assert.equal(resched.result.moved, 1);
    assert.equal(call("plan-delete", ctxB, { id: planId }).ok, true);
    assert.equal(call("plan-list", ctxB, {}).result.count, 0);
  });
});

describe("fitness.fitness-freshness (relative effort + fitness/freshness trend)", () => {
  it("returns daily CTL/ATL/TSB, weekly RE rollup, and a form trend", () => {
    for (let i = 30; i >= 0; i--) {
      call("activity-create", ctxA, { type: "run", distanceKm: 8, durationSec: 2400, avgHr: 150, maxHr: 185, date: daysAgoISO(i) });
    }
    const r = call("fitness-freshness", ctxA, { days: 90 });
    assert.equal(r.ok, true);
    assert.ok(r.result.daily.length > 0);
    assert.ok(r.result.weeklyEffort.length > 0);
    assert.ok(r.result.fitness > 0);
    assert.ok(["freshening", "fatiguing", "stable"].includes(r.result.formTrend));
    assert.equal(typeof r.result.rampRate, "number");
  });

  it("empty history yields a zeroed trend", () => {
    const r = call("fitness-freshness", ctxB, {});
    assert.equal(r.ok, true);
    assert.equal(r.result.fitness, 0);
    assert.deepEqual(r.result.weeklyEffort, []);
  });
});

describe("fitness.activity-log / recovery-log (manual write paths, F12)", () => {
  it("activity-log refuses an all-empty log and stores a real one as source manual", () => {
    assert.equal(call("activity-log", ctxA, { date: daysAgoISO(0) }).ok, false);
    const r = call("activity-log", ctxA, { date: daysAgoISO(0), exerciseMinutes: 45, steps: 8000 });
    assert.equal(r.ok, true);
    assert.equal(r.result.entry.source, "manual");
    const s = call("activity-summary", ctxA, { days: 7 });
    assert.equal(s.ok, true);
    const today = s.result.days.find((d) => d.date === daysAgoISO(0));
    assert.ok(today, "logged day appears in activity-summary");
    assert.equal(today.exerciseMinutes, 45);
    assert.equal(today.steps, 8000);
    assert.equal(today.source, "manual");
  });

  it("activity-log upserts by date instead of duplicating the day", () => {
    call("activity-log", ctxA, { date: daysAgoISO(1), exerciseMinutes: 20 });
    const r2 = call("activity-log", ctxA, { date: daysAgoISO(1), exerciseMinutes: 35 });
    assert.equal(r2.result.created, false);
    const s = call("activity-summary", ctxA, { days: 7 });
    const rows = s.result.days.filter((d) => d.date === daysAgoISO(1));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].exerciseMinutes, 35);
  });

  it("recovery-log requires sleepHours and feeds recovery-history as source manual", () => {
    assert.equal(call("recovery-log", ctxA, { date: daysAgoISO(0) }).ok, false);
    const r = call("recovery-log", ctxA, { date: daysAgoISO(0), sleepHours: 7.5, restingHr: 58, hrv: 62 });
    assert.equal(r.ok, true);
    assert.equal(r.result.entry.source, "manual");
    const h = call("recovery-history", ctxA, { days: 14 });
    assert.equal(h.ok, true);
    const day = h.result.days.find((d) => d.date === daysAgoISO(0));
    assert.ok(day, "logged night appears in recovery-history");
    assert.equal(day.sleepDurationHours, 7.5);
    assert.equal(day.restingHr, 58);
  });

  it("manual logs are scoped per user", () => {
    call("activity-log", ctxA, { date: daysAgoISO(0), exerciseMinutes: 10 });
    const s = call("activity-summary", ctxB, { days: 7 });
    assert.equal(s.result.days.length, 0);
  });
});

describe("fitness.activity-summary derived minutes from real logs (F4)", () => {
  it("a Hub activity and a finished Log workout surface as a logged day", () => {
    call("activity-create", ctxA, { type: "run", distanceKm: 5, durationSec: 1800, date: daysAgoISO(2) });
    const start = new Date(Date.now() - 2 * 86400000 - 3600000).toISOString();
    const end = new Date(Date.now() - 2 * 86400000).toISOString();
    call("workout-save", ctxA, {
      workout: {
        id: "wo_f4", title: "Logged session", startedAt: start, finishedAt: end,
        exercises: [{ id: "ex1", name: "Squat", sets: [{ reps: 5, weight: 100, done: true }] }],
      },
    });
    const s = call("activity-summary", ctxA, { days: 7 });
    assert.equal(s.ok, true);
    const day = s.result.days.find((d) => d.date === daysAgoISO(2));
    assert.ok(day, "derived day present — the Activity view is no longer dead after logging");
    assert.equal(day.source, "logged");
    // 30 min Hub run + 60 min Log session = 90 derived exercise minutes.
    assert.equal(day.exerciseMinutes, 90);
    // Only exercise minutes are derived — nothing is invented.
    assert.equal(day.moveCalories, 0);
    assert.equal(day.steps, 0);
    assert.equal(s.result.source, "logged");
  });

  it("a stored device/manual row wins over derivation (no double-count)", () => {
    call("activity-create", ctxA, { type: "run", distanceKm: 5, durationSec: 1800, date: daysAgoISO(3) });
    call("activity-log", ctxA, { date: daysAgoISO(3), exerciseMinutes: 25 });
    const s = call("activity-summary", ctxA, { days: 7 });
    const day = s.result.days.find((d) => d.date === daysAgoISO(3));
    assert.equal(day.source, "manual");
    assert.equal(day.exerciseMinutes, 25);
  });
});

describe("fitness.feed / feed-library — the stored listing (F14 completion)", () => {
  // The wger v2 list payload carries name: null (verified live) — real
  // names live in exerciseinfo translations. The seen set is corpus
  // level, so the seen form is the reachable state and must carry
  // names + full DTU ids; the listing is read back from stored state.
  const LIST = { results: [
    { id: 184, uuid: "uuid-184", name: null, description: null },
    { id: 185, uuid: "uuid-185", name: null, description: null },
  ] };
  const NAMES = { 184: "Deadlifts", 185: "Squats" };
  let created, realFetch;
  function feedCtx(searchDtus = []) {
    return {
      actor: { userId: "user_a" }, userId: "user_a",
      macro: { run: async (domain, action, input) => {
        if (domain === "dtu" && action === "create") {
          const dtu = { id: `dtu_test_${input.meta.exerciseId}`, title: input.title, meta: input.meta };
          created.set(dtu.id, dtu);
          return { ok: true, dtu };
        }
        if (domain === "dtu" && action === "search") return { ok: true, dtus: searchDtus };
        throw new Error(`unexpected macro ${domain}.${action}`);
      } },
    };
  }
  function stubFetch() {
    globalThis.fetch = async (url) => {
      const u = String(url);
      const info = u.match(/exerciseinfo\/(\d+)\//);
      if (info) return { ok: true, json: async () => ({ translations: [{ language: 2, name: NAMES[info[1]], description: "<p>d</p>" }] }) };
      if (u.includes("/exercise/")) return { ok: true, json: async () => LIST };
      throw new Error("unexpected fetch " + u);
    };
  }

  it("fresh pull records real names (exerciseinfo) + DTU ids in the stored library", async () => {
    created = new Map(); realFetch = globalThis.fetch; stubFetch();
    try {
      const ctx = feedCtx();
      const r = await call("feed", ctx, {});
      assert.equal(r.ok, true);
      assert.equal(r.result.ingested, 2);
      assert.deepEqual(r.result.exercises.map((e) => e.name), ["Deadlifts", "Squats"]);
      assert.deepEqual(r.result.exercises.map((e) => e.dtuId), ["dtu_test_184", "dtu_test_185"]);
      assert.equal(created.get("dtu_test_184").title, "Exercise: Deadlifts");
      const lib = await call("feed-library", ctx, {});
      assert.deepEqual(lib.result.items, [
        { name: "Deadlifts", dtuId: "dtu_test_184", exerciseId: 184 },
        { name: "Squats", dtuId: "dtu_test_185", exerciseId: 185 },
      ]);
    } finally { globalThis.fetch = realFetch; }
  });

  it("the SEEN pull (the reachable state) still lists real names + full DTU ids", async () => {
    created = new Map(); realFetch = globalThis.fetch; stubFetch();
    try {
      const ctx = feedCtx();
      await call("feed", ctx, {});
      const r2 = await call("feed", ctx, {});
      assert.equal(r2.result.ingested, 0);
      assert.equal(r2.result.skipped, 2);
      assert.deepEqual(r2.result.exercises.map((e) => [e.name, e.dtuId, e.fresh]), [
        ["Deadlifts", "dtu_test_184", false],
        ["Squats", "dtu_test_185", false],
      ]);
    } finally { globalThis.fetch = realFetch; }
  });

  it("feed-library answers from stored state with the network down (reload persistence)", async () => {
    created = new Map(); realFetch = globalThis.fetch; stubFetch();
    try {
      const ctx = feedCtx();
      await call("feed", ctx, {});
      globalThis.fetch = async () => { throw new Error("network down"); };
      const lib = await call("feed-library", ctx, {});
      assert.equal(lib.ok, true);
      assert.equal(lib.result.items.length, 2);
      assert.equal(lib.result.items[0].dtuId, "dtu_test_184");
    } finally { globalThis.fetch = realFetch; }
  });

  it("a legacy batch (seen before the library existed) heals: name from exerciseinfo, id recovered by meta.exerciseId", async () => {
    created = new Map(); realFetch = globalThis.fetch; stubFetch();
    try {
      const legacy = [
        { id: "dtu_legacy_184", title: "Exercise: Exercise 184", meta: { exerciseId: 184, uuid: "uuid-184", name: "Exercise 184" } },
        { id: "dtu_legacy_185", title: "Exercise: Exercise 185", meta: { exerciseId: 185, uuid: "uuid-185", name: "Exercise 185" } },
      ];
      const ctx = feedCtx(legacy);
      const s = globalThis._concordSTATE.fitnessLens ?? (globalThis._concordSTATE.fitnessLens = {});
      // Reach the domain state the way the handler does: one no-op call
      // materialises the bucket, then seed the legacy seen set.
      await call("feed-library", ctx, {});
      s.feedSeen = new Set(["wger_uuid-184", "wger_uuid-185"]);
      const r = await call("feed", ctx, {});
      assert.equal(r.result.ingested, 0);
      assert.equal(r.result.skipped, 2);
      assert.deepEqual(r.result.exercises.map((e) => [e.name, e.dtuId]), [
        ["Deadlifts", "dtu_legacy_184"],
        ["Squats", "dtu_legacy_185"],
      ]);
      assert.equal(created.size, 0); // healed, not re-ingested — no duplicates
    } finally { globalThis.fetch = realFetch; }
  });
});

describe("fitness.feed seen-set ids — corpus-scan recovery (re-check #2 remainder)", () => {
  // Re-check #2 (2026-11-05): names healed live, but the 10 legacy
  // rows carried no DTU id — the search-based recovery adopted
  // nothing on prod (search is ranking/scale-bound, 25-result cap,
  // and degrades with the embedding service). The deterministic
  // channel is the corpus itself: STATE.dtus indexed by the
  // meta.exerciseId the ingest stamped. These pins run with search
  // returning NOTHING — the prod shape.
  const LIST1 = { results: [{ id: 184, uuid: "uuid-184", name: null, description: null }] };
  let realFetch;
  function stubFetch1() {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("/exerciseinfo/")) return { ok: true, json: async () => ({ translations: [{ language: 2, name: "Deadlifts", description: "<p>d</p>" }] }) };
      if (u.includes("/exercise/")) return { ok: true, json: async () => LIST1 };
      throw new Error("unexpected fetch " + u);
    };
  }
  function deadSearchCtx() {
    return {
      actor: { userId: "user_a" }, userId: "user_a",
      macro: { run: async (domain, action) => {
        if (domain === "dtu" && action === "search") return { ok: true, dtus: [] }; // prod shape
        if (domain === "dtu" && action === "create") throw new Error("must not re-ingest a legacy row");
        throw new Error(`unexpected macro ${domain}.${action}`);
      } },
    };
  }
  function seedLegacyCorpus() {
    globalThis._concordSTATE.dtus.set("dtu_legacy_184", {
      id: "dtu_legacy_184", title: "Exercise: Exercise 184",
      meta: { exerciseId: 184, uuid: "uuid-184", name: "Exercise 184" },
      tags: ["fitness", "feed", "exercise", "wger"], source: "wger-feed",
    });
  }

  it("a legacy row adopts its corpus DTU id on pull even when search returns nothing", async () => {
    realFetch = globalThis.fetch; stubFetch1();
    try {
      const ctx = deadSearchCtx();
      seedLegacyCorpus();
      await call("feed-library", ctx, {}); // materialise the state bucket
      const s = globalThis._concordSTATE.fitnessLens;
      s.feedSeen = new Set(["wger_uuid-184"]);
      const r = await call("feed", ctx, {});
      assert.equal(r.result.ingested, 0);
      assert.deepEqual(r.result.exercises, [{ name: "Deadlifts", dtuId: "dtu_legacy_184", fresh: false }]);
    } finally { globalThis.fetch = realFetch; }
  });

  it("feed-library reconciles a null-id entry from the corpus on read (no pull needed)", async () => {
    realFetch = globalThis.fetch; stubFetch1();
    try {
      const ctx = deadSearchCtx();
      seedLegacyCorpus();
      await call("feed-library", ctx, {});
      const s = globalThis._concordSTATE.fitnessLens;
      s.feedLibrary.set("wger_uuid-184", { exerciseId: 184, uuid: "uuid-184", name: "Deadlifts", dtuId: null });
      const lib = await call("feed-library", ctx, {});
      assert.deepEqual(lib.result.items, [{ name: "Deadlifts", dtuId: "dtu_legacy_184", exerciseId: 184 }]);
      // Adopted into the stored entry, not just the response.
      assert.equal(s.feedLibrary.get("wger_uuid-184").dtuId, "dtu_legacy_184");
    } finally { globalThis.fetch = realFetch; }
  });
});

describe("fitness.feed seen-set ids — store-level recovery (re-check #3 remainder)", () => {
  // Re-check #3 (2026-11-09): the corpus scan healed nothing on prod
  // either — because the legacy rows are no longer IN the corpus.
  // The platform's cold-DTU archive (lib/dtu-archive.js) moves rows
  // whose updated_at is older than 7 days out of dtu_store into
  // dtu_store_archive (gzip-packed data), and neither STATE.dtus nor
  // dtu.search reads the archive; feedSeen/feedLibrary persist in
  // lens state, so pulls keep counting the rows as seen while every
  // corpus-keyed channel is blind to them. These pins run in that
  // exact shape: STATE.dtus EMPTY of wger rows, search returning
  // nothing, the rows present only in the store tables (reached via
  // ctx.db, the handle lens actions receive).
  const LIST1 = { results: [{ id: 184, uuid: "uuid-184", name: null, description: null }] };
  let realFetch;
  function stubFetch1() {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("/exerciseinfo/")) return { ok: true, json: async () => ({ translations: [{ language: 2, name: "Deadlifts", description: "<p>d</p>" }] }) };
      if (u.includes("/exercise/")) return { ok: true, json: async () => LIST1 };
      throw new Error("unexpected fetch " + u);
    };
  }
  function storeDb() {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE dtu_store (id TEXT, title TEXT, source TEXT, data TEXT)");
    db.exec("CREATE TABLE dtu_store_archive (id TEXT, title TEXT, source TEXT, data BLOB)");
    return db;
  }
  function storeCtx(db) {
    return {
      actor: { userId: "user_a" }, userId: "user_a", db,
      macro: { run: async (domain, action) => {
        if (domain === "dtu" && action === "search") return { ok: true, dtus: [] }; // archive-blind, as on prod
        if (domain === "dtu" && action === "create") throw new Error("must not re-ingest a legacy row");
        throw new Error(`unexpected macro ${domain}.${action}`);
      } },
    };
  }
  function seedEntry() {
    const s = globalThis._concordSTATE.fitnessLens;
    s.feedLibrary.set("wger_uuid-184", { exerciseId: 184, uuid: "uuid-184", name: "Deadlifts", dtuId: null });
    return s;
  }

  it("feed-library adopts from a PACKED ARCHIVE row by its stamped meta.exerciseId (corpus empty)", async () => {
    const db = storeDb();
    try {
      const record = {
        id: "dtu_arch_184", title: "Exercise: Exercise 184",
        meta: { exerciseId: 184, uuid: "uuid-184", name: "Exercise 184" },
        tags: ["fitness", "feed", "exercise", "wger"], source: "wger-feed",
      };
      db.prepare("INSERT INTO dtu_store_archive (id, title, source, data) VALUES (?, ?, 'wger-feed', ?)")
        .run(record.id, record.title, packDtuData(JSON.stringify(record)));
      const ctx = storeCtx(db);
      await call("feed-library", ctx, {}); // materialise the state bucket
      const s = seedEntry();
      const lib = await call("feed-library", ctx, {});
      assert.deepEqual(lib.result.items, [{ name: "Deadlifts", dtuId: "dtu_arch_184", exerciseId: 184 }]);
      assert.equal(s.feedLibrary.get("wger_uuid-184").dtuId, "dtu_arch_184"); // persisted, not just rendered
    } finally { db.close(); }
  });

  it("feed-library adopts from an archive row whose meta is gone, by the title-encoded exercise id", async () => {
    const db = storeDb();
    try {
      const record = { id: "dtu_arch_184", title: "Exercise: Exercise 184", source: "wger-feed", tags: ["fitness", "feed", "exercise", "wger"] };
      db.prepare("INSERT INTO dtu_store_archive (id, title, source, data) VALUES (?, ?, 'wger-feed', ?)")
        .run(record.id, record.title, packDtuData(JSON.stringify(record)));
      const ctx = storeCtx(db);
      await call("feed-library", ctx, {});
      seedEntry();
      const lib = await call("feed-library", ctx, {});
      assert.deepEqual(lib.result.items, [{ name: "Deadlifts", dtuId: "dtu_arch_184", exerciseId: 184 }]);
    } finally { db.close(); }
  });

  it("feed-library adopts from the LIVE store table by meta.uuid when exerciseId is absent", async () => {
    const db = storeDb();
    try {
      const record = {
        id: "dtu_live_184", title: "Exercise: Deadlifts",
        meta: { uuid: "uuid-184", name: "Deadlifts" },
        tags: ["fitness", "feed", "exercise", "wger"], source: "wger-feed",
      };
      db.prepare("INSERT INTO dtu_store (id, title, source, data) VALUES (?, ?, 'wger-feed', ?)")
        .run(record.id, record.title, JSON.stringify(record));
      const ctx = storeCtx(db);
      await call("feed-library", ctx, {});
      seedEntry();
      const lib = await call("feed-library", ctx, {});
      assert.deepEqual(lib.result.items, [{ name: "Deadlifts", dtuId: "dtu_live_184", exerciseId: 184 }]);
    } finally { db.close(); }
  });

  it("the SEEN pull heals a legacy entry from the archive (no re-ingest, search dead)", async () => {
    realFetch = globalThis.fetch; stubFetch1();
    const db = storeDb();
    try {
      const record = {
        id: "dtu_arch_184", title: "Exercise: Exercise 184",
        meta: { exerciseId: 184, uuid: "uuid-184", name: "Exercise 184" },
        tags: ["fitness", "feed", "exercise", "wger"], source: "wger-feed",
      };
      db.prepare("INSERT INTO dtu_store_archive (id, title, source, data) VALUES (?, ?, 'wger-feed', ?)")
        .run(record.id, record.title, packDtuData(JSON.stringify(record)));
      const ctx = storeCtx(db);
      await call("feed-library", ctx, {}); // materialise the state bucket
      const s = globalThis._concordSTATE.fitnessLens;
      s.feedSeen = new Set(["wger_uuid-184"]);
      const r = await call("feed", ctx, {});
      assert.equal(r.result.ingested, 0);
      assert.deepEqual(r.result.exercises, [{ name: "Deadlifts", dtuId: "dtu_arch_184", fresh: false }]);
    } finally { globalThis.fetch = realFetch; db.close(); }
  });
});
