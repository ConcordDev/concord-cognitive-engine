// server/lib/conkay/phase3/physics.js
//
// ConKay Phase 3 lane B — physics/geometry SCREENING.
//
// Every result here is labelled screening: closed-form estimates with
// cited formulas and stated assumptions, for ranking and flagging —
// not a design check, not FEA, not a fatigue assessment to a code.
// Inputs are quantity strings with units ("200 mm", "210 GPa") parsed
// through units/universal.js; a bare nonzero number for a dimensioned
// input is refused, matching compose/chain.js.
//
//   fatigueScreening   block spectrum + Miner sum; S-N (Basquin) or
//                      per-block allowable cycles, source required.
//                      rainflowLite: turning-point range counting
//                      (half cycles), explicitly not ASTM rainflow.
//   toleranceStack     worst-case and RSS (tolerance = ±3σ assumed,
//                      labelled) against an optional spec window.
//   dfmChecks          min wall, hole edge distance, bend radius vs
//                      thickness — shop-rule thresholds, labelled and
//                      overridable with the process named.
//   modalScreening     beam (Euler-Bernoulli, βL per end condition)
//                      and simply-supported plate closed forms.
//   geometryDescriptor sweep/boolean descriptor for the OCC engine:
//                      validates the request and checks candidate-path
//                      existence (labelled unverified — existence is
//                      not probe-verified presence); the geometry
//                      result is NOT_COMPUTED until a kernel op is
//                      wired — nothing is faked.

import fs from "node:fs";
import { parseAmount, parseUnit } from "../units/universal.js";
import { engineBinPath } from "../engine-python.js";

const invalid = (errors) => ({
  ok: false, error: "invalid",
  message: (Array.isArray(errors) ? errors : [errors]).join("; "),
  errors: Array.isArray(errors) ? errors : [String(errors)],
});
const SCREENING = "screening only — closed-form estimate with stated assumptions, not a design check";

/** Quantity string / {value,unit} → SI, or push an error. Bare = refused. */
function qty(raw, dim, at, errors) {
  if (raw == null) { errors.push(`${at} is required (${dim}, with a unit)`); return null; }
  if (typeof raw === "number" && raw !== 0 && dim !== "ratio") {
    errors.push(`${at}: bare number ${raw} has no unit — state it as a quantity string, e.g. "${raw} <unit>"`);
    return null;
  }
  const r = parseAmount(raw, { expectDim: dim });
  if (!r.ok) { errors.push(`${at}: ${r.error} (expects ${dim})`); return null; }
  // "1e308 MPa" parses to an infinite SI value; that must refuse here,
  // not flow into a formula and come out as a finite-looking PASS.
  if (!Number.isFinite(r.si)) { errors.push(`${at}: quantity is not finite in SI — refused`); return null; }
  return r.si;
}
const positive = (v, at, errors) => {
  if (v != null && !(Number.isFinite(v) && v > 0)) errors.push(`${at} must be positive and finite`);
  return v;
};
/** Cap a stated number to a sane screening range, or push an error. */
const capped = (v, at, max, errors) => {
  if (v != null && Number.isFinite(v) && Math.abs(v) > max) {
    errors.push(`${at} = ${v} is beyond the screening cap ±${max} — refused as absurd, not computed`);
  }
  return v;
};

// ------------------------------------------------------------- fatigue ---

/**
 * Turning-point range counting ("rainflow-lite"): extract reversals
 * from a load/stress history, count each adjacent reversal pair as a
 * half cycle of that range. This is NOT ASTM E1049 rainflow — it does
 * not extract closed hysteresis loops — so it is labelled lite and
 * its cycles feed Miner only as a screening spectrum.
 * rainflowLite(series: number[]) → { cycles: [{range, count}], reversals }
 */
export function rainflowLite(series) {
  if (!Array.isArray(series) || series.length < 2 || series.length > 100000 || !series.every(Number.isFinite)) {
    return invalid("series must be an array of 2–100000 finite numbers (one unit throughout — state it in the caller)");
  }
  // Reversals: drop plateaus, keep direction changes plus endpoints.
  const pts = [];
  for (const x of series) if (!pts.length || x !== pts[pts.length - 1]) pts.push(x);
  const reversals = [];
  for (let i = 0; i < pts.length; i++) {
    if (i === 0 || i === pts.length - 1) { reversals.push(pts[i]); continue; }
    const d1 = pts[i] - pts[i - 1], d2 = pts[i + 1] - pts[i];
    if (d1 * d2 < 0) reversals.push(pts[i]);
  }
  const byRange = new Map();
  for (let i = 1; i < reversals.length; i++) {
    const range = Math.abs(reversals[i] - reversals[i - 1]);
    const mean = (reversals[i] + reversals[i - 1]) / 2;
    if (!Number.isFinite(range) || !Number.isFinite(mean)) {
      return invalid("series range is not finite — refused, not counted");
    }
    const key = range.toPrecision(12);
    const entry = byRange.get(key) || { range, count: 0, means: [] };
    entry.count += 0.5;
    entry.means.push(mean);
    byRange.set(key, entry);
  }
  return {
    ok: true, method: "turning-point range counting (rainflow-lite, not ASTM E1049 rainflow)",
    reversals, cycles: [...byRange.values()].sort((a, b) => b.range - a.range),
    screening: true, note: SCREENING,
  };
}

/**
 * Block-spectrum fatigue screening with Miner's rule: D = Σ nᵢ/Nᵢ.
 * fatigueScreening({ blocks, sn?, requiredRepeats? })
 *   blocks: [{ stressRange: "120 MPa", cycles: n, allowableCycles? }]
 *   sn: { C, m, source } Basquin N = C · S^-m with S in MPa — C, m and
 *       their source are required together; or each block carries its
 *       own allowableCycles (from a curve the caller names in sn.source
 *       or block.source).
 * Damage ≥ 1 is FAIL (screening), with the governing block named.
 */
// Screening caps: beyond these the inputs are absurd for a structural
// fatigue screen (C = 1e308 previously produced allowable = Infinity,
// damage = 0 and a PASS). Caps refuse; they never clamp.
export const FATIGUE_CAPS = Object.freeze({
  snC: 1e30, snM: 30, cycles: 1e12, allowableCycles: 1e15,
  requiredRepeats: 1e6, stressRangeMPa: 10000, blocks: 1000,
});

export function fatigueScreening({ blocks, sn = null, requiredRepeats = 1 } = {}) {
  const errors = [];
  if (!Array.isArray(blocks) || !blocks.length) errors.push("blocks must be a non-empty array [{ stressRange, cycles }]");
  if (Array.isArray(blocks) && blocks.length > FATIGUE_CAPS.blocks) errors.push(`at most ${FATIGUE_CAPS.blocks} blocks per spectrum`);
  if (!(Number.isFinite(requiredRepeats) && requiredRepeats > 0)) errors.push("requiredRepeats must be a positive number");
  capped(requiredRepeats, "requiredRepeats", FATIGUE_CAPS.requiredRepeats, errors);
  const useSn = sn != null;
  if (useSn) {
    if (!(Number.isFinite(sn.C) && sn.C > 0)) errors.push("sn.C must be a positive number (Basquin N = C·S^-m, S in MPa)");
    capped(sn.C, "sn.C", FATIGUE_CAPS.snC, errors);
    if (!(Number.isFinite(sn.m) && sn.m > 0)) errors.push("sn.m must be a positive number (Basquin exponent)");
    capped(sn.m, "sn.m", FATIGUE_CAPS.snM, errors);
    if (typeof sn.source !== "string" || !sn.source.trim()) errors.push("sn.source is required — S-N constants without a source are not evidence");
  }
  const rows = (blocks || []).map((b, i) => {
    const at = `blocks[${i}]`;
    const stressPa = qty(b?.stressRange, "pressure", `${at}.stressRange`, errors);
    positive(stressPa, `${at}.stressRange`, errors);
    if (stressPa != null) capped(stressPa / 1e6, `${at}.stressRange (MPa)`, FATIGUE_CAPS.stressRangeMPa, errors);
    if (!(Number.isFinite(b?.cycles) && b.cycles >= 0)) errors.push(`${at}.cycles must be a non-negative number`);
    capped(b?.cycles, `${at}.cycles`, FATIGUE_CAPS.cycles, errors);
    let allowable = null, allowableFrom = null;
    if (b?.allowableCycles != null) {
      if (!(Number.isFinite(b.allowableCycles) && b.allowableCycles > 0)) errors.push(`${at}.allowableCycles must be positive`);
      else { allowable = b.allowableCycles; allowableFrom = b.source || sn?.source || null; }
      capped(b.allowableCycles, `${at}.allowableCycles`, FATIGUE_CAPS.allowableCycles, errors);
      if (!allowableFrom) errors.push(`${at}: allowableCycles needs a source (block.source or sn.source)`);
    } else if (useSn && stressPa > 0 && Number.isFinite(sn.C) && Number.isFinite(sn.m)) {
      allowable = sn.C * (stressPa / 1e6) ** -sn.m;
      allowableFrom = `Basquin N=C·S^-m (${sn.source})`;
    } else if (!useSn) {
      errors.push(`${at}: no allowableCycles and no sn curve — life cannot be judged`);
    }
    // An infinite/overflowed allowable makes damage 0 and fakes a PASS;
    // a zero/underflowed one makes damage infinite. Both refuse.
    if (allowable != null && !(Number.isFinite(allowable) && allowable > 0)) {
      errors.push(`${at}: allowable cycles computed as ${allowable} — not finite/positive, life not judged (check sn.C/sn.m/stressRange magnitudes)`);
      allowable = null;
    } else if (allowable != null) {
      capped(allowable, `${at}.allowableCycles (computed)`, FATIGUE_CAPS.allowableCycles, errors);
    }
    return {
      stressRangeMPa: stressPa != null ? stressPa / 1e6 : null,
      cycles: b?.cycles ?? null, allowableCycles: allowable, allowableFrom,
      damage: allowable && Number.isFinite(b?.cycles) ? b.cycles / allowable : null,
    };
  });
  if (errors.length) return invalid(errors);
  const damagePerSpectrum = rows.reduce((s, r) => s + r.damage, 0);
  const damage = damagePerSpectrum * requiredRepeats;
  if (!Number.isFinite(damagePerSpectrum) || !Number.isFinite(damage)
    || rows.some((r) => !Number.isFinite(r.damage))) {
    return invalid("Miner damage is not finite — refused, not reported as PASS/FAIL on overflowed arithmetic");
  }
  const governing = rows.reduce((a, r) => (r.damage > (a?.damage ?? -1) ? r : a), null);
  return {
    ok: true, screening: true, status: damage >= 1 ? "FAIL" : "PASS",
    method: "Miner linear damage sum over a block spectrum",
    reference: "D = Σ nᵢ/Nᵢ (Palmgren-Miner); N from Basquin S-N or stated allowables",
    blocks: rows, damagePerSpectrum, requiredRepeats, damage,
    spectraToFailure: damagePerSpectrum > 0 ? 1 / damagePerSpectrum : null,
    governingBlock: governing,
    margins: [{ check: "Miner damage ≤ 1 (screening)", demand: damage, capacity: 1, unit: "damage", utilization: damage }],
    assumptions: [
      "linear damage accumulation, no sequence or mean-stress correction",
      useSn ? `S-N: N = ${sn.C}·S^-${sn.m}, S in MPa, source: ${sn.source}` : "allowable cycles as stated per block",
    ],
    note: SCREENING,
  };
}

// ---------------------------------------------------------- tolerances ---

/**
 * Tolerance stack: worst-case and RSS.
 * toleranceStack({ contributors: [{ name, nominal, tolPlus?, tolMinus?,
 *   tol?, coefficient? }], spec?: { min, max }, unit? })
 * All values in one stated unit (default "mm", lengths). coefficient
 * is +1 (adds) or -1 (subtracts in the stack). RSS assumes each
 * tolerance band is ±3σ of a normal process centred in its band, so
 * asymmetric bands shift the RSS centre off nominal — labelled, and
 * only as good as that assumption. Without a spec the status is INFO
 * (reported, not judged), never PASS.
 */
export function toleranceStack({ contributors, spec = null, unit = "mm" } = {}) {
  const errors = [];
  // The unit label is validated, not echoed blindly: it must be a known
  // length unit with no control characters ("furlongs\n…" previously
  // sailed through as a label on a PASS).
  const cleanUnit = typeof unit === "string" ? unit.trim() : "";
  // Control characters are checked on the RAW string: trimming first
  // would launder a trailing CR/LF into a clean-looking unit.
  // eslint-disable-next-line no-control-regex -- control characters are the thing being matched here
  if (!cleanUnit || (typeof unit === "string" && /[\u0000-\u001f\u007f]/.test(unit))) {
    errors.push("unit must be a stated length unit without control characters (e.g. \"mm\")");
  } else {
    const parsedUnit = parseUnit(cleanUnit);
    if (!parsedUnit.ok) errors.push(`unit: ${parsedUnit.error} — tolerance values need a known length unit`);
    else if (parsedUnit.dim !== "length") errors.push(`unit "${cleanUnit}" is a ${parsedUnit.dim}, not a length — tolerance stack values are lengths`);
  }
  if (!Array.isArray(contributors) || !contributors.length) errors.push("contributors must be a non-empty array");
  if (Array.isArray(contributors) && contributors.length > 1000) errors.push("at most 1000 contributors per stack");
  const rows = (contributors || []).map((c, i) => {
    const at = `contributors[${i}]${c?.name ? ` (${c.name})` : ""}`;
    if (typeof c?.name !== "string" || !c.name.trim()) errors.push(`${at}.name is required`);
    if (!Number.isFinite(c?.nominal)) errors.push(`${at}.nominal must be a finite number in ${cleanUnit}`);
    capped(c?.nominal, `${at}.nominal`, 1e15, errors);
    const tolPlus = c?.tolPlus ?? c?.tol;
    const tolMinus = c?.tolMinus ?? c?.tol;
    if (!(Number.isFinite(tolPlus) && tolPlus >= 0)) errors.push(`${at} needs tol (or tolPlus/tolMinus), non-negative, in ${cleanUnit}`);
    if (!(Number.isFinite(tolMinus) && tolMinus >= 0)) errors.push(`${at} needs tol (or tolPlus/tolMinus), non-negative, in ${cleanUnit}`);
    const coefficient = c?.coefficient ?? 1;
    if (![1, -1].includes(coefficient)) errors.push(`${at}.coefficient must be +1 or -1`);
    capped(tolPlus, `${at}.tolPlus`, 1e15, errors);
    capped(tolMinus, `${at}.tolMinus`, 1e15, errors);
    return { name: c?.name, nominal: c?.nominal, tolPlus, tolMinus, coefficient };
  });
  if (spec != null && !(Number.isFinite(spec.min) && Number.isFinite(spec.max) && spec.min <= spec.max)) {
    errors.push("spec must be { min, max } in the same unit, min ≤ max");
  }
  if (errors.length) return invalid(errors);

  const nominal = rows.reduce((s, r) => s + r.coefficient * r.nominal, 0);
  // Worst case: each contributor at the extreme that pushes the stack out.
  const wcPlus = rows.reduce((s, r) => s + (r.coefficient > 0 ? r.tolPlus : r.tolMinus), 0);
  const wcMinus = rows.reduce((s, r) => s + (r.coefficient > 0 ? r.tolMinus : r.tolPlus), 0);
  const rssHalf = Math.sqrt(rows.reduce((s, r) => s + ((r.tolPlus + r.tolMinus) / 2) ** 2, 0));
  // Asymmetric bands are not centred on nominal: a +0.5/-0.1 band is
  // centred at nominal+0.2 with half-width 0.3. RSS is centred on the
  // shifted centre (signed by coefficient), not on nominal — centring
  // on nominal misplaces the whole RSS window.
  const centreShift = rows.reduce((s, r) => s + r.coefficient * ((r.tolPlus - r.tolMinus) / 2), 0);
  const rssCentre = nominal + centreShift;
  const worstCase = { min: nominal - wcMinus, max: nominal + wcPlus };
  const rss = {
    min: rssCentre - rssHalf, max: rssCentre + rssHalf, halfWidth: rssHalf,
    centre: rssCentre, centreShift,
  };
  if (![nominal, worstCase.min, worstCase.max, rss.min, rss.max, rssHalf].every(Number.isFinite)) {
    return invalid("tolerance stack result is not finite — refused, not reported as PASS on overflowed arithmetic");
  }
  const inSpec = (range) => spec == null ? null : range.min >= spec.min && range.max <= spec.max;
  // No spec stated = nothing judged. That is INFO, never PASS: a stack
  // with no window to fit cannot pass.
  const status = spec == null ? "INFO"
    : inSpec(worstCase) ? "PASS"
    : inSpec(rss) ? "WARN" : "FAIL";
  return {
    ok: true, screening: true, status, unit: cleanUnit,
    method: "worst-case (arithmetic) and RSS (root-sum-square) tolerance stack",
    contributors: rows, nominal, worstCase, rss,
    ...(spec ? {
      spec,
      worstCaseInSpec: inSpec(worstCase), rssInSpec: inSpec(rss),
      margins: [
        { check: "worst-case max ≤ spec max", demand: worstCase.max, capacity: spec.max, unit: cleanUnit, utilization: spec.max !== 0 ? worstCase.max / spec.max : null },
        { check: "spec min ≤ worst-case min", demand: spec.min, capacity: worstCase.min, unit: cleanUnit, utilization: worstCase.min !== 0 ? spec.min / worstCase.min : null },
      ],
    } : {}),
    assumptions: [
      "RSS assumes each tolerance band is ±3σ of an independent normal process centred in its band (asymmetric bands shift the RSS centre off nominal) — verify process capability before trusting it",
      spec == null
        ? "no spec window stated — stack reported for information only (INFO), not judged PASS/FAIL"
        : status === "WARN" ? "worst case busts the spec while RSS fits: this is a process-capability bet, not a guarantee" : "worst case governs the verdict when a spec is stated",
    ],
    note: SCREENING,
  };
}

// ----------------------------------------------------------------- DFM ---

export const DFM_DEFAULT_RULES = Object.freeze({
  minWall: null, // no universal default: process-specific, must be stated
  holeEdgeRatio: 1.5, // centre-to-edge ≥ 1.5 × hole diameter
  bendRadiusRatio: 1.0, // inside bend radius ≥ 1 × thickness
  source: "screening shop rules (hole edge ≥1.5d centre-to-edge; bend radius ≥1t) — confirm against the actual process/material datasheet",
});

/**
 * DFM screening checks.
 * dfmChecks({ process?, wallThickness?, minWall?, holes?: [{ diameter,
 *   edgeDistance }], bend?: { radius, thickness }, rules? })
 * Quantities are length strings. minWall must be stated (it is
 * process-specific); ratio rules default to the labelled shop rules
 * above and may be overridden via rules { holeEdgeRatio,
 * bendRadiusRatio, source } — an override needs its source.
 */
export function dfmChecks({ process = null, wallThickness, minWall, holes = [], bend = null, rules = null } = {}) {
  const errors = [];
  const effectiveRules = { ...DFM_DEFAULT_RULES, ...(rules || {}) };
  if (rules && (rules.holeEdgeRatio != null || rules.bendRadiusRatio != null) && !rules.source) {
    errors.push("rules override needs rules.source — whose process limits are these?");
  }
  if (!(Number.isFinite(effectiveRules.holeEdgeRatio) && effectiveRules.holeEdgeRatio > 0)) errors.push("rules.holeEdgeRatio must be positive and finite");
  if (!(Number.isFinite(effectiveRules.bendRadiusRatio) && effectiveRules.bendRadiusRatio > 0)) errors.push("rules.bendRadiusRatio must be positive and finite");
  capped(effectiveRules.holeEdgeRatio, "rules.holeEdgeRatio", 100, errors);
  capped(effectiveRules.bendRadiusRatio, "rules.bendRadiusRatio", 100, errors);

  const checks = [];
  if (wallThickness != null || minWall != null) {
    const wall = qty(wallThickness, "length", "wallThickness", errors);
    if (minWall == null) errors.push("minWall is required with wallThickness — minimum wall is process-specific, no universal default is claimed");
    const min = minWall != null ? qty(minWall, "length", "minWall", errors) : null;
    positive(wall, "wallThickness", errors); positive(min, "minWall", errors);
    if (wall != null && min != null && (!Number.isFinite(wall * 1000) || !Number.isFinite(min * 1000))) {
      errors.push("wallThickness/minWall magnitude overflows mm reporting — refused as absurd");
    }
    if (wall != null && min != null && !errors.length) {
      checks.push({
        check: "minimum wall", status: wall >= min ? "PASS" : "FAIL",
        demand: min * 1000, capacity: wall * 1000, unit: "mm",
        detail: `wall ${wall * 1000} mm vs stated minimum ${min * 1000} mm${process ? ` for ${process}` : ""}`,
      });
    }
  }
  if (!Array.isArray(holes)) errors.push("holes must be an array [{ diameter, edgeDistance }]");
  (holes || []).forEach((h, i) => {
    const d = qty(h?.diameter, "length", `holes[${i}].diameter`, errors);
    const edge = qty(h?.edgeDistance, "length", `holes[${i}].edgeDistance`, errors);
    positive(d, `holes[${i}].diameter`, errors); positive(edge, `holes[${i}].edgeDistance`, errors);
    if (d != null && edge != null && d > 0) {
      const ratio = edge / d;
      if (!Number.isFinite(ratio)) errors.push(`holes[${i}]: edge/diameter ratio is not finite — refused`);
      checks.push({
        check: `hole ${i} edge distance`, status: ratio >= effectiveRules.holeEdgeRatio ? "PASS" : "FAIL",
        demand: effectiveRules.holeEdgeRatio, capacity: ratio, unit: "×d (centre-to-edge)",
        detail: `centre-to-edge ${edge * 1000} mm = ${ratio.toFixed(2)}d for a ${d * 1000} mm hole; rule ≥ ${effectiveRules.holeEdgeRatio}d`,
      });
    }
  });
  if (bend != null) {
    const radius = qty(bend.radius, "length", "bend.radius", errors);
    const thickness = qty(bend.thickness, "length", "bend.thickness", errors);
    positive(radius, "bend.radius", errors); positive(thickness, "bend.thickness", errors);
    if (radius != null && thickness != null && thickness > 0) {
      const ratio = radius / thickness;
      if (!Number.isFinite(ratio)) errors.push("bend: radius/thickness ratio is not finite — refused");
      checks.push({
        check: "bend radius vs thickness", status: ratio >= effectiveRules.bendRadiusRatio ? "PASS" : "FAIL",
        demand: effectiveRules.bendRadiusRatio, capacity: ratio, unit: "×t (inside radius)",
        detail: `inside radius ${radius * 1000} mm = ${ratio.toFixed(2)}t at ${thickness * 1000} mm thick; rule ≥ ${effectiveRules.bendRadiusRatio}t (material/temper dependent)`,
      });
    }
  }
  if (errors.length) return invalid(errors);
  if (!checks.length) return invalid("nothing to check: state wallThickness+minWall, holes, and/or bend");
  return {
    ok: true, screening: true,
    status: checks.some((c) => c.status === "FAIL") ? "FAIL" : "PASS",
    process, checks,
    rules: effectiveRules,
    note: `${SCREENING}; DFM rules: ${effectiveRules.source}`,
  };
}

// --------------------------------------------------------------- modal ---

export const BEAM_END_CONDITIONS = Object.freeze({
  cantilever: { betaL: 1.875104, label: "cantilever (clamped-free)" },
  "simply-supported": { betaL: Math.PI, label: "simply supported (pinned-pinned)" },
  "clamped-clamped": { betaL: 4.730041, label: "clamped-clamped" },
  "free-free": { betaL: 4.730041, label: "free-free (first elastic mode)" },
});

/**
 * Modal screening, closed form.
 * Beam: modalScreening({ kind: "beam", endCondition, length, width,
 *   thickness, youngsModulus, density }) — rectangular section, bending
 *   about the width axis (I = b·t³/12). Or state secondMoment ("m^4"
 *   quantity) + area instead of width/thickness.
 * Plate: modalScreening({ kind: "plate", length, width, thickness,
 *   youngsModulus, density, poisson?, modeM?, modeN? }) — simply
 *   supported on all edges.
 * f₁(beam) = (βL)²/(2πL²)·√(EI/ρA);  f_mn(plate) = (π/2)√(D/ρh)[(m/a)²+(n/b)²],
 * D = Eh³/(12(1−ν²)). Euler-Bernoulli / Kirchhoff: no shear, no rotary
 * inertia, no attached mass, ideal boundaries — screening.
 */
// Screening caps: a 1e-200 m beam previously returned frequency
// Infinity with ok:true, and modeM 1e9 was accepted. Beyond these the
// closed form is not a structural screen any more — refuse, not clamp.
export const MODAL_CAPS = Object.freeze({
  mode: 100, frequencyHz: 1e9, minDimensionM: 1e-9, maxDimensionM: 1e5,
  youngsModulusPa: 2e12, densityKgM3: 30000,
});

export function modalScreening({ kind, endCondition = "cantilever", length, width, thickness, youngsModulus, density, poisson = 0.3, modeM = 1, modeN = 1, secondMoment, area } = {}) {
  const errors = [];
  if (!["beam", "plate"].includes(kind)) errors.push('kind must be "beam" or "plate"');
  const L = positive(qty(length, "length", "length", errors), "length", errors);
  const E = positive(qty(youngsModulus, "pressure", "youngsModulus", errors), "youngsModulus", errors);
  const rho = positive(qty(density, "density", "density", errors), "density", errors);
  const t = thickness != null ? positive(qty(thickness, "length", "thickness", errors), "thickness", errors) : null;
  const w = width != null ? positive(qty(width, "length", "width", errors), "width", errors) : null;
  for (const [v, at] of [[L, "length"], [w, "width"], [t, "thickness"]]) {
    if (v != null && Number.isFinite(v) && (v < MODAL_CAPS.minDimensionM || v > MODAL_CAPS.maxDimensionM)) {
      errors.push(`${at} = ${v} m is outside the screening range [${MODAL_CAPS.minDimensionM}, ${MODAL_CAPS.maxDimensionM}] m — refused as absurd`);
    }
  }
  capped(E, "youngsModulus (Pa)", MODAL_CAPS.youngsModulusPa, errors);
  capped(rho, "density (kg/m3)", MODAL_CAPS.densityKgM3, errors);
  const checkFrequency = (f) => {
    if (!(Number.isFinite(f) && f > 0)) {
      errors.push(`computed frequency is ${f} Hz — not finite/positive, modal result not judged`);
      return false;
    }
    if (f > MODAL_CAPS.frequencyHz) {
      errors.push(`computed frequency ${f} Hz exceeds the screening cap ${MODAL_CAPS.frequencyHz} Hz — refused as absurd, not reported`);
      return false;
    }
    if (!Number.isFinite(1 / f) || 1 / f <= 0) {
      errors.push("computed period is not finite/positive — modal result not judged");
      return false;
    }
    return true;
  };

  if (kind === "beam") {
    const cond = BEAM_END_CONDITIONS[endCondition];
    if (!cond) errors.push(`endCondition must be one of ${Object.keys(BEAM_END_CONDITIONS).join(", ")}`);
    let I = null, A = null, section = null;
    if (secondMoment != null || area != null) {
      // units/universal names the L^4 dimension by its exponent vector.
      I = positive(qty(secondMoment, "[4,0,0,0,0,0,0]", "secondMoment", errors), "secondMoment", errors);
      A = positive(qty(area, "area", "area", errors), "area", errors);
      capped(I, "secondMoment (m^4)", 1e6, errors);
      capped(A, "area (m^2)", 1e6, errors);
      section = "stated I and A";
    } else {
      if (w == null) errors.push("width is required for a rectangular beam section (or state secondMoment + area)");
      if (t == null) errors.push("thickness is required for a rectangular beam section (or state secondMoment + area)");
      if (w != null && t != null) { I = (w * t ** 3) / 12; A = w * t; section = `rectangular ${w * 1000}×${t * 1000} mm, I=b·t³/12`; }
    }
    if (I != null && !(Number.isFinite(I) && I > 0)) errors.push("section second moment I is not finite/positive — refused");
    if (A != null && !(Number.isFinite(A) && A > 0)) errors.push("section area A is not finite/positive — refused");
    if (errors.length) return invalid(errors);
    const f1 = (cond.betaL ** 2 / (2 * Math.PI * L ** 2)) * Math.sqrt((E * I) / (rho * A));
    if (!checkFrequency(f1)) return invalid(errors);
    return {
      ok: true, screening: true, kind, endCondition, label: cond.label,
      frequencyHz: f1, periodS: 1 / f1, section,
      reference: "f₁ = (βL)²/(2πL²)·√(EI/ρA), Euler-Bernoulli beam (Blevins, Formulas for Natural Frequency)",
      assumptions: ["ideal end conditions", "no shear deformation or rotary inertia (slender beam)", "no attached mass or damping"],
      note: SCREENING,
    };
  }

  if (kind === "plate") {
    if (w == null) errors.push("width (plate b dimension) is required");
    if (t == null) errors.push("thickness is required");
    if (!(Number.isFinite(poisson) && poisson > -1 && poisson < 0.5)) errors.push("poisson must be in (-1, 0.5)");
    if (!Number.isInteger(modeM) || modeM < 1 || modeM > MODAL_CAPS.mode) errors.push(`modeM must be an integer in [1, ${MODAL_CAPS.mode}] — higher modes are not a screening result`);
    if (!Number.isInteger(modeN) || modeN < 1 || modeN > MODAL_CAPS.mode) errors.push(`modeN must be an integer in [1, ${MODAL_CAPS.mode}] — higher modes are not a screening result`);
    if (errors.length) return invalid(errors);
    const D = (E * t ** 3) / (12 * (1 - poisson ** 2));
    if (!(Number.isFinite(D) && D > 0)) return invalid("plate flexural rigidity D is not finite/positive — refused");
    const f = (Math.PI / 2) * Math.sqrt(D / (rho * t)) * ((modeM / L) ** 2 + (modeN / w) ** 2);
    if (!checkFrequency(f)) return invalid(errors);
    return {
      ok: true, screening: true, kind, label: "simply supported plate, all edges",
      frequencyHz: f, periodS: 1 / f, mode: { m: modeM, n: modeN },
      reference: "f_mn = (π/2)√(D/ρh)[(m/a)²+(n/b)²], D = Eh³/(12(1−ν²)), Kirchhoff plate (Blevins)",
      assumptions: ["simply supported edges", "thin plate (Kirchhoff), no shear", "no attached mass or damping"],
      note: SCREENING,
    };
  }
  return invalid(errors);
}

// ------------------------------------------------- OCC geometry seam ---

// Engine presence, mirroring engines/entries/opencascade.js (manifest
// env CONKAY_ENGINE_OCC_BIN, default /opt/concord-engines/occ/bin/python)
// and occ-bridge.js (CONKAY_OCC_PYTHON, else the project venv).
export const OCC_CANDIDATES = Object.freeze([
  { via: "CONKAY_ENGINE_OCC_BIN", envVar: "CONKAY_ENGINE_OCC_BIN" },
  { via: "manifest default path", path: "/opt/concord-engines/occ/bin/python" },
  { via: "CONKAY_OCC_PYTHON", envVar: "CONKAY_OCC_PYTHON" },
  { via: "project venv", path: engineBinPath("cad-occ") },
]);

/**
 * Existence probe only — deliberately NOT "presence". A path existing
 * (CONKAY_ENGINE_OCC_BIN=/etc/passwd exists too) proves nothing about
 * it being an OCC python; identity/health verification is the engines
 * lane's probe (engines/entries/opencascade.js health op), which this
 * module does not run. So a found path is labelled unverified with
 * present:false / verified:false until that probe passes — aligning
 * with the engines semantics that only probe-verified counts as
 * present. Callers must not read `exists` as a usable engine.
 */
export function occPresence({ env = process.env, exists = (p) => fs.existsSync(p) } = {}) {
  for (const c of OCC_CANDIDATES) {
    const path = c.envVar ? env?.[c.envVar] : c.path;
    if (path && exists(path)) {
      return {
        present: false, exists: true, verified: false, status: "unverified",
        via: c.via, path,
        note: "path exists only — OCC identity/health not probe-verified in this module; existence is not presence",
      };
    }
  }
  return {
    present: false, exists: false, verified: false, status: "absent",
    via: null, path: null,
    note: "no candidate OCC path exists; engine not probe-verified",
  };
}

const BOOLEAN_KINDS = ["union", "cut", "intersect"];

/**
 * Sweep/boolean geometry descriptor for the OCC engine.
 * geometryDescriptor({ op: "sweep", profile, path } |
 *                    { op: "boolean", kind, operands: [a, b] },
 *                    { env?, exists? })
 * The descriptor is validated; this function itself computes no
 * geometry (NOT_COMPUTED here). The wired compute path is
 * phase3/occ-geometry.js computeGeometry() over the manifest kernel's
 * boolean/sweep ops, probe-verified per call; absent/unverified OCC
 * stays NOT_COMPUTED there too. This descriptor remains the
 * reference-shape validator (profile/path/part references).
 */
export function geometryDescriptor(request = {}, { env = process.env, exists } = {}) {
  const errors = [];
  const { op } = request;
  if (!["sweep", "boolean"].includes(op)) errors.push('op must be "sweep" or "boolean"');
  let descriptor = null;
  if (op === "sweep") {
    if (typeof request.profile !== "string" || !request.profile.trim()) errors.push("sweep.profile is required (profile sketch/part reference)");
    if (typeof request.path !== "string" || !request.path.trim()) errors.push("sweep.path is required (path sketch/edge reference)");
    descriptor = { op, profile: request.profile ?? null, path: request.path ?? null, engine: "occ", kernelOp: "sweep" };
  } else if (op === "boolean") {
    if (!BOOLEAN_KINDS.includes(request.kind)) errors.push(`boolean.kind must be one of ${BOOLEAN_KINDS.join(", ")}`);
    if (!Array.isArray(request.operands) || request.operands.length !== 2
      || !request.operands.every((o) => typeof o === "string" && o.trim())) {
      errors.push("boolean.operands must be two part references [a, b]");
    }
    descriptor = { op, kind: request.kind ?? null, operands: request.operands ?? null, engine: "occ", kernelOp: `boolean-${request.kind ?? "?"}` };
  }
  if (errors.length) return invalid(errors);
  const occ = occPresence({ env, ...(exists ? { exists } : {}) });
  return {
    ok: true, status: "NOT_COMPUTED", screening: true,
    descriptor, descriptorValid: true,
    engine: {
      id: "occ", present: occ.present, exists: occ.exists, verified: occ.verified,
      status: occ.status, via: occ.via, path: occ.path,
    },
    reason: occ.exists
      ? `descriptor_only — engine_unverified:occ candidate path via ${occ.via} is existence only, unverified here; compute via geometry.compute (phase3/occ-geometry.js), which probe-verifies and runs the kernel boolean/sweep op`
      : "engine_unavailable:occ — no OCC python via CONKAY_ENGINE_OCC_BIN, /opt/concord-engines/occ, CONKAY_OCC_PYTHON or the project venv (server/.venv/conkay/cad-occ); no geometry computed",
    note: "Descriptor only. A volume/area/solid claim requires the OCC kernel receipt from geometry.compute.",
  };
}
