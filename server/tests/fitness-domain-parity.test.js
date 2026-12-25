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

describe("fitness.race-predictor", () => {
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

describe("fitness.hrv", () => {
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

describe("fitness.activity-heatmap", () => {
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

});

describe("fitness.activity-photo-*", () => {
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

describe("fitness.feed", () => {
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

});

