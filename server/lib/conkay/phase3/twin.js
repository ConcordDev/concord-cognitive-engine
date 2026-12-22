// server/lib/conkay/phase3/twin.js
//
// ConKay Phase 3 lane B — digital twin over the migration-541 telemetry
// series (nextgen/store.js: ingestTelemetry / queryTelemetry /
// telemetryDrift). That store already fixes a sensor's unit by its
// first point and refuses mixed units; this module is the decision
// layer on top of points in that same shape:
//
//   1. ingest shape validation (sensor / unit / timestamp / value /
//      quality), all-or-nothing, unit fixed per sensor — usable before
//      handing a batch to the store, and by the in-memory twin below;
//   2. drift detection against a stated baseline with a LABELLED
//      threshold (a threshold without a source label is refused —
//      "drifted" against an unowned number is not a finding);
//   3. on drift: a compose re-run trigger descriptor (chain steps in
//      compose/chain.js shape, with the drifted reading plugged in as
//      a sourced literal) and an NCR (nonconformance) record shape.
//
// Persistence: snapshot()/restoreTwin() round-trip through the
// durable STATE store (lib/conkay/durable/state-store.js), validated
// on hydrate; the migration-541 telemetry series (nextgen/store.js)
// remains the DB ingest/query path. A bare createTwin() with no store
// attached says in-memory in every result. Nothing in this module
// runs a chain by itself — the trigger is a descriptor for the caller
// (runChain) to execute, so a drift finding never silently re-runs or
// re-approves anything.

import { canonicalStringify, sha256Hex } from "./codecad.js";

const invalid = (errors) => ({
  ok: false, error: "invalid",
  message: (Array.isArray(errors) ? errors : [errors]).join("; "),
  errors: Array.isArray(errors) ? errors : [String(errors)],
});

export const TELEMETRY_QUALITIES = ["good", "suspect", "bad"];
export const MAX_TELEMETRY_BATCH = 1000;

const parseTs = (ts) => {
  if (typeof ts === "number" && Number.isFinite(ts)) return Math.trunc(ts);
  if (typeof ts === "string" && ts.trim()) {
    const ms = Date.parse(ts);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
};

/**
 * Validate a telemetry batch in the migration-541 point shape.
 * validateTelemetryPoints(points, { knownUnits? })
 *   points: [{ sensorId, ts, value, unit, quality?, meta? }]
 *   knownUnits: { sensorId: unit } already fixed by earlier points
 *     (e.g. from the stored series) — a conflicting unit refuses.
 * All-or-nothing, mirroring ingestTelemetry: one bad point refuses
 * the batch with every problem named.
 */
export function validateTelemetryPoints(points, { knownUnits = {} } = {}) {
  if (!Array.isArray(points) || !points.length) return invalid("points must be a non-empty array");
  if (points.length > MAX_TELEMETRY_BATCH) return invalid(`at most ${MAX_TELEMETRY_BATCH} points per batch`);
  const errors = [];
  const clean = points.map((p, i) => {
    const at = `points[${i}]`;
    const sensorId = typeof p?.sensorId === "string" && p.sensorId.trim() ? p.sensorId.trim() : null;
    if (!sensorId) errors.push(`${at}.sensorId is required`);
    const unit = typeof p?.unit === "string" ? p.unit.trim() : "";
    if (!unit) errors.push(`${at}.unit is required (a bare number is never read as SI)`);
    if (typeof p?.value !== "number" || !Number.isFinite(p.value)) {
      errors.push(`${at}.value must be a finite number`);
    }
    const ts = parseTs(p?.ts);
    if (ts == null || ts <= 0) errors.push(`${at}.ts must be epoch milliseconds or an ISO timestamp`);
    const quality = p?.quality ?? "good";
    if (!TELEMETRY_QUALITIES.includes(quality)) {
      errors.push(`${at}.quality must be one of ${TELEMETRY_QUALITIES.join(", ")}`);
    }
    return { sensorId, unit, value: p?.value, ts, quality, meta: p?.meta ?? {} };
  });
  const unitBySensor = new Map(Object.entries(knownUnits || {}));
  for (const p of clean) {
    if (!p.sensorId || !p.unit) continue;
    const seen = unitBySensor.get(p.sensorId);
    if (seen && seen !== p.unit) {
      errors.push(`sensor ${p.sensorId}: unit is fixed as ${seen}, refusing point in ${p.unit} (drift across units is meaningless)`);
    } else {
      unitBySensor.set(p.sensorId, p.unit);
    }
  }
  if (errors.length) return invalid(errors);
  return { ok: true, points: clean, unitBySensor: Object.fromEntries(unitBySensor) };
}

/**
 * Twin for one design. Bare instances are in-memory; snapshot() +
 * restoreTwin() (or the durable STATE store) make it survive restart.
 * DB ingest/query is nextgen/store.js (migration 541).
 */
export function createTwin({ designId } = {}) {
  if (typeof designId !== "string" || !designId.trim()) {
    throw new Error("createTwin: designId is required");
  }
  const series = new Map(); // sensorId -> { unit, points: [] sorted by ts }
  const seam = "in-memory instance — persist via snapshot() to the durable STATE store, or ingestTelemetry/queryTelemetry (migration 541)";

  return {
    designId: designId.trim(),
    persistence: "in-memory",
    seam,

    ingest(points) {
      const knownUnits = Object.fromEntries([...series.entries()].map(([id, s]) => [id, s.unit]));
      const v = validateTelemetryPoints(points, { knownUnits });
      if (!v.ok) return v;
      for (const p of v.points) {
        if (!series.has(p.sensorId)) series.set(p.sensorId, { unit: p.unit, points: [] });
        series.get(p.sensorId).points.push(p);
      }
      for (const s of series.values()) s.points.sort((a, b) => a.ts - b.ts);
      return {
        ok: true, designId: this.designId, ingested: v.points.length,
        sensors: [...new Set(v.points.map((p) => p.sensorId))],
        persistence: "in-memory", seam,
      };
    },

    query({ sensorId, from, to } = {}) {
      const fromMs = from == null ? null : parseTs(from);
      const toMs = to == null ? null : parseTs(to);
      if (from != null && fromMs == null) return invalid("from must be epoch milliseconds or an ISO timestamp");
      if (to != null && toMs == null) return invalid("to must be epoch milliseconds or an ISO timestamp");
      const out = [];
      for (const [id, s] of series) {
        if (sensorId != null && id !== sensorId) continue;
        for (const p of s.points) {
          if (fromMs != null && p.ts < fromMs) continue;
          if (toMs != null && p.ts > toMs) continue;
          out.push(p);
        }
      }
      out.sort((a, b) => a.ts - b.ts);
      return { ok: true, designId: this.designId, points: out, persistence: "in-memory" };
    },

    latest({ sensorId } = {}) {
      const out = [];
      for (const [id, s] of series) {
        if (sensorId != null && id !== sensorId) continue;
        if (s.points.length) out.push(s.points[s.points.length - 1]);
      }
      return { ok: true, designId: this.designId, latest: out, persistence: "in-memory" };
    },

    /** Persisted shape for the durable STATE store. */
    snapshot() {
      const points = [];
      for (const s of series.values()) points.push(...s.points);
      points.sort((a, b) => a.ts - b.ts);
      return { designId: this.designId, points: structuredClone(points) };
    },

    sensors() {
      return [...series.entries()].map(([sensorId, s]) => ({
        sensorId, unit: s.unit, count: s.points.length,
        first: s.points[0] ?? null, last: s.points[s.points.length - 1] ?? null,
      }));
    },
  };
}

/**
 * Restore a twin from a persisted snapshot, validated all-or-nothing
 * (unit fixed per sensor across the whole series). Tampered series
 * refuse by name; nothing is partially restored.
 */
export function restoreTwin(snapshot) {
  if (!snapshot || typeof snapshot.designId !== "string" || !snapshot.designId.trim()
    || !Array.isArray(snapshot.points)) {
    return invalid("twin snapshot needs designId + points");
  }
  const twin = createTwin({ designId: snapshot.designId });
  // Ingest in batches so unit-fixing validation covers every point.
  for (let i = 0; i < snapshot.points.length; i += MAX_TELEMETRY_BATCH) {
    const r = twin.ingest(snapshot.points.slice(i, i + MAX_TELEMETRY_BATCH));
    if (!r.ok) return r;
  }
  return { ok: true, twin, persistence: "state-snapshot" };
}

function checkBaselineThreshold(sensorId, baseline, threshold, errors) {
  if (!baseline || typeof baseline !== "object") {
    errors.push(`sensor ${sensorId}: baseline is required ({ value, unit, source })`);
    return;
  }
  if (!Number.isFinite(baseline.value)) errors.push(`sensor ${sensorId}: baseline.value must be a finite number`);
  if (typeof baseline.unit !== "string" || !baseline.unit.trim()) errors.push(`sensor ${sensorId}: baseline.unit is required`);
  if (typeof baseline.source !== "string" || !baseline.source.trim()) {
    errors.push(`sensor ${sensorId}: baseline.source is required — drift against an unowned baseline is not a finding`);
  }
  if (!threshold || typeof threshold !== "object") {
    errors.push(`sensor ${sensorId}: threshold is required ({ abs?, pct?, label })`);
    return;
  }
  if (threshold.abs == null && threshold.pct == null) {
    errors.push(`sensor ${sensorId}: threshold needs abs (in the sensor unit) and/or pct (percent of |baseline|)`);
  }
  if (threshold.abs != null && !(Number.isFinite(threshold.abs) && threshold.abs > 0)) {
    errors.push(`sensor ${sensorId}: threshold.abs must be a positive number in the sensor unit`);
  }
  if (threshold.pct != null && !(Number.isFinite(threshold.pct) && threshold.pct > 0)) {
    errors.push(`sensor ${sensorId}: threshold.pct must be a positive percent`);
  }
  if (typeof threshold.label !== "string" || !threshold.label.trim()) {
    errors.push(`sensor ${sensorId}: threshold.label is required — the threshold must say whose limit it is (e.g. "maintenance manual §4.2 alert limit")`);
  }
}

function ageLabel(ageMs) {
  if (!Number.isFinite(ageMs)) return "age unknown";
  if (ageMs < 0) return `${Math.abs(ageMs)} ms in the future`;
  if (ageMs < 1000) return `${ageMs} ms old`;
  if (ageMs < 60000) return `${(ageMs / 1000).toFixed(1)} s old`;
  if (ageMs < 3600000) return `${(ageMs / 60000).toFixed(1)} min old`;
  if (ageMs < 86400000) return `${(ageMs / 3600000).toFixed(1)} h old`;
  return `${(ageMs / 86400000).toFixed(1)} d old`;
}

/**
 * Drift detection vs a stated baseline, per sensor.
 * detectDrift({ points, baselines, thresholds, now?, maxAgeMs? })
 *   points: telemetry points (any sensors; grouped here). Direct calls
 *     get exactly the validateTelemetryPoints checks ingest gets —
 *     sensor/unit/timestamp/finite value/quality enum and one fixed
 *     unit per sensor; a bad point refuses, it is never silently
 *     judged or silently dropped.
 *   baselines: { sensorId: { value, unit, source } }
 *   thresholds: { sensorId: { abs?, pct?, label } } — labelled, always.
 *     A pct-only threshold against a zero baseline governs nothing
 *     (pct of zero), so that sensor is NOT_COMPUTED with
 *     governingLimit: null — never OK however large the reading.
 *   now: epoch ms / ISO for age labelling (default: wall clock).
 *   maxAgeMs (alias maxAge, also ms): when stated, a judged reading
 *     older than this is stale → NOT_COMPUTED, not OK/DRIFT on old
 *     data. Either way every judged reading carries its age.
 * The judged reading is the latest good/suspect point; bad-quality
 * points are counted and excluded, never judged. A sensor with no
 * usable point, or whose unit differs from its baseline unit, is
 * NOT_COMPUTED with the reason — not "no drift".
 * Status per sensor: "OK" | "DRIFT" | "NOT_COMPUTED".
 */
export function detectDrift({ points, baselines = {}, thresholds = {}, now = null, maxAgeMs = null, maxAge = null } = {}) {
  if (!Array.isArray(points)) return invalid("points must be an array (validated telemetry shape)");
  const errors = [];
  const maxAgeLimit = maxAgeMs ?? maxAge;
  if (maxAgeLimit != null && !(Number.isFinite(maxAgeLimit) && maxAgeLimit >= 0)) {
    errors.push("maxAgeMs must be a non-negative number of milliseconds when stated");
  }
  const nowMs = now == null ? Date.now() : parseTs(now);
  if (now != null && nowMs == null) errors.push("now must be epoch milliseconds or an ISO timestamp");
  // Validation parity with ingest: direct detectDrift points are not a
  // bypass around quality/unit/timestamp checks.
  let cleanPoints = [];
  if (points.length) {
    const v = validateTelemetryPoints(points);
    if (!v.ok) errors.push(...v.errors);
    else cleanPoints = v.points;
  }
  const sensorIds = [...new Set([
    ...cleanPoints.map((p) => p.sensorId),
    ...Object.keys(baselines || {}),
  ])];
  if (!sensorIds.length && !errors.length) return invalid("no sensors: points and baselines are both empty");
  for (const id of sensorIds) {
    if (baselines[id] || thresholds[id]) checkBaselineThreshold(id, baselines[id], thresholds[id], errors);
  }
  if (errors.length) return invalid(errors);

  const results = sensorIds.map((sensorId) => {
    const mine = cleanPoints.filter((p) => p.sensorId === sensorId)
      .slice().sort((a, b) => a.ts - b.ts);
    const baseline = baselines[sensorId];
    const threshold = thresholds[sensorId];
    if (!baseline || !threshold) {
      return { sensorId, status: "NOT_COMPUTED", reason: `no baseline/threshold declared for sensor ${sensorId} — drift not judged` };
    }
    const usable = mine.filter((p) => p.quality !== "bad");
    const excludedBad = mine.length - usable.length;
    if (!usable.length) {
      return { sensorId, status: "NOT_COMPUTED", reason: `no usable (non-bad) points for sensor ${sensorId}`, excludedBad, baseline, threshold };
    }
    const last = usable[usable.length - 1];
    const baselineUnit = baseline.unit.trim();
    const ageMs = nowMs - last.ts;
    const freshness = {
      ageMs, ageLabel: ageLabel(ageMs), maxAgeMs: maxAgeLimit ?? null,
      stale: maxAgeLimit != null ? ageMs > maxAgeLimit : null,
    };
    const observed = {
      value: last.value, unit: last.unit, ts: last.ts, quality: last.quality,
      ageMs, ageLabel: freshness.ageLabel,
    };
    if (last.unit !== baselineUnit) {
      return {
        sensorId, status: "NOT_COMPUTED", excludedBad, baseline, threshold, observed, freshness,
        reason: `sensor unit ${last.unit} differs from baseline unit ${baselineUnit} — refusing to compare across units`,
      };
    }
    const delta = last.value - baseline.value;
    const deltaPct = baseline.value !== 0 ? (delta / Math.abs(baseline.value)) * 100 : null;
    const absLimit = threshold.abs ?? null;
    const pctLimitAbs = threshold.pct != null && baseline.value !== 0
      ? (Math.abs(baseline.value) * threshold.pct) / 100 : null;
    // The tighter declared limit governs; both are reported. A pct-only
    // threshold on a zero baseline produces NO governing limit: that is
    // NOT_COMPUTED below, never a free OK at any reading.
    const limits = [absLimit, pctLimitAbs].filter((x) => x != null && Number.isFinite(x));
    const governingLimit = limits.length ? Math.min(...limits) : null;
    const common = {
      sensorId, unit: last.unit, count: usable.length, excludedBad,
      baseline: { value: baseline.value, unit: baselineUnit, source: baseline.source },
      threshold: { abs: absLimit, pct: threshold.pct ?? null, label: threshold.label, governingLimit },
      observed, freshness,
      delta: Number.isFinite(delta) ? delta : null,
      deltaPct: Number.isFinite(deltaPct) ? deltaPct : null,
      margin: governingLimit != null && Number.isFinite(delta) ? governingLimit - Math.abs(delta) : null,
    };
    if (governingLimit == null) {
      return {
        ...common, status: "NOT_COMPUTED",
        reason: baseline.value === 0 && threshold.pct != null && threshold.abs == null
          ? `pct-only threshold (${threshold.pct}% of a zero baseline, ${threshold.label}) governs nothing — state an abs limit in ${last.unit}; drift not judged`
          : `threshold (${threshold.label}) yields no finite governing limit — drift not judged`,
      };
    }
    if (!Number.isFinite(delta)) {
      return { ...common, status: "NOT_COMPUTED", reason: "delta is not finite — drift not judged on overflowed arithmetic" };
    }
    if (freshness.stale) {
      return {
        ...common, status: "NOT_COMPUTED",
        reason: `latest usable reading is stale: ${freshness.ageLabel} (age ${ageMs} ms > maxAgeMs ${maxAgeLimit}) — drift not judged on old data`,
      };
    }
    const drifted = Math.abs(delta) > governingLimit;
    return {
      ...common, status: drifted ? "DRIFT" : "OK",
      note: (drifted
        ? `|delta| ${Math.abs(delta)} ${last.unit} exceeds the labelled threshold (${threshold.label})`
        : `within the labelled threshold (${threshold.label})`)
        + `; reading ${freshness.ageLabel}`,
    };
  });
  const verdict = results.some((r) => r.status === "DRIFT") ? "DRIFT"
    : results.some((r) => r.status === "NOT_COMPUTED") ? "NOT_COMPUTED" : "OK";
  return { ok: true, verdict, sensors: results };
}

/**
 * Turn drift findings into (a) a compose re-run trigger descriptor and
 * (b) NCR records. Nothing runs here: the trigger names the chain
 * steps (compose/chain.js shape) with each drifted reading substituted
 * as a sourced literal at its bound port, for the caller to validate
 * and runChain. Without bound steps the trigger still records what
 * must be re-run and why, with steps: null — never a fabricated chain.
 *
 * driftResponse(drift, { designId, revision?, chainSteps?,
 *   sensorBindings?: { sensorId: { step, port } }, now? })
 * chainSteps are deep-copied; a binding replaces that step input with
 * { value, unit, source: "twin drift: sensor … at <ts>" }.
 */
export function driftResponse(drift, { designId, revision = null, chainSteps = null, sensorBindings = {}, now = null } = {}) {
  if (!drift?.ok || !Array.isArray(drift.sensors)) return invalid("drift must be a detectDrift result");
  if (typeof designId !== "string" || !designId.trim()) return invalid("designId is required");
  const drifted = drift.sensors.filter((s) => s.status === "DRIFT");
  const createdAt = now ?? new Date().toISOString();
  if (!drifted.length) {
    return { ok: true, designId, trigger: null, ncrs: [], note: "no drift — no re-run triggered, no NCR raised" };
  }

  let steps = null;
  const substitutions = [];
  if (Array.isArray(chainSteps) && chainSteps.length) {
    steps = JSON.parse(JSON.stringify(chainSteps));
    for (const s of drifted) {
      const binding = sensorBindings?.[s.sensorId];
      if (!binding?.step || !binding?.port) continue;
      const step = steps.find((x) => x.id === binding.step);
      if (!step) continue;
      step.inputs = step.inputs || {};
      step.inputs[binding.port] = {
        value: s.observed.value, unit: s.observed.unit,
        source: `twin drift: sensor ${s.sensorId} at ${new Date(s.observed.ts).toISOString()} (baseline ${s.baseline.value} ${s.unit}, ${s.baseline.source})`,
      };
      substitutions.push({ sensorId: s.sensorId, step: binding.step, port: binding.port });
    }
  }

  const trigger = {
    kind: "compose-rerun",
    designId, revision,
    reason: drifted.map((s) => `sensor ${s.sensorId} drifted ${s.delta} ${s.unit} from baseline (${s.threshold.label})`).join("; "),
    sensors: drifted.map((s) => s.sensorId),
    steps,
    substitutions,
    executeVia: "compose/chain.js validateChain + runChain (caller runs it; this descriptor executes nothing)",
    ...(steps ? {} : { note: "no chain steps bound — caller must supply the design's saved chain before re-running" }),
    createdAt,
  };

  const ncrs = drifted.map((s) => {
    const body = {
      type: "nonconformance",
      designId, revision, sensorId: s.sensorId,
      observed: s.observed, baseline: s.baseline, threshold: s.threshold,
      delta: s.delta, deltaPct: s.deltaPct,
    };
    return {
      id: `ncr_${sha256Hex(canonicalStringify(body)).slice(0, 16)}`,
      ...body,
      severity: s.threshold.governingLimit && Math.abs(s.delta) > 2 * s.threshold.governingLimit ? "major" : "minor",
      status: "open",
      disposition: "required — re-run the bound compose chain at the drifted reading, then disposition (use-as-is / repair / rework / scrap) by a named human; drift alone approves nothing",
      triggerKind: trigger.kind,
      createdAt,
    };
  });

  return { ok: true, designId, trigger, ncrs };
}

/** Convenience: twin points → drift → response, in one call. */
export function evaluateTwin(twin, { baselines, thresholds, revision = null, chainSteps = null, sensorBindings = {}, now = null, maxAgeMs = null, maxAge = null } = {}) {
  if (!twin?.query || !twin?.designId) return invalid("twin must come from createTwin");
  const q = twin.query({});
  if (!q.ok) return q;
  const drift = detectDrift({ points: q.points, baselines, thresholds, now, maxAgeMs, maxAge });
  if (!drift.ok) return drift;
  const response = driftResponse(drift, {
    designId: twin.designId, revision, chainSteps, sensorBindings,
    now: typeof now === "number" ? new Date(now).toISOString() : now,
  });
  return { ok: true, designId: twin.designId, persistence: twin.persistence, drift, response };
}

export { parseTs as parseTelemetryTs };
