// server/lib/engineering/deterministic.js
//
// Deterministic engineering additions: STEP/DXF part export, tolerance
// stack-up with GD&T contributors, unit checking/conversion, an offline
// material/fastener handbook, ISO 286 fits, FMEA scoring and an axial-stress
// calc sheet. Pure functions, zero LLM, zero network (airgap-safe).
//
// Validation is strict and atomic: numbers must arrive as finite numbers
// (numeric strings are refused, never coerced), unknown units/kinds/grades
// refuse, and every refusal names the field in plain words. Handlers return
// { ok:true, result } or { ok:false, error:"invalid_input", field, message }.

const bad = (field, message) => ({ ok: false, error: "invalid_input", field, message });
const good = (result) => ({ ok: true, result });
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round = (v, d = 9) => { const f = 10 ** d; const r = Math.round(v * f) / f; return r === 0 ? 0 : r; };

function reqNum(obj, field, { min = null, exclusiveMin = null, max = null } = {}) {
  const v = obj?.[field];
  if (!isNum(v)) return { err: bad(field, `${field} must be a number (got ${v === null ? "null" : Array.isArray(v) ? "a list" : typeof v}); values are not coerced.`) };
  if (min !== null && v < min) return { err: bad(field, `${field} must be at least ${min} (got ${v}).`) };
  if (exclusiveMin !== null && !(v > exclusiveMin)) return { err: bad(field, `${field} must be greater than ${exclusiveMin} (got ${v}).`) };
  if (max !== null && v > max) return { err: bad(field, `${field} must be at most ${max} (got ${v}).`) };
  return { value: v };
}
function optString(obj, field, max = 120) {
  const v = obj?.[field];
  if (v === undefined || v === null) return { value: null };
  if (typeof v !== "string" || !v.trim()) return { err: bad(field, `${field} must be a non-empty text value.`) };
  return { value: v.trim().slice(0, max) };
}

// ── Units ────────────────────────────────────────────────────────────────────
// Definitions (factors rounded only where noted by the literals below):
// 1 in = 25.4 mm exactly, 1 lbf = 4.4482216152605 N,
// 1 psi = 6894.757293168 Pa. Every unit carries its dimension; converting
// across dimensions refuses instead of producing a meaningless number.
const UNITS = {
  mm: { dim: "length", toBase: 1 }, cm: { dim: "length", toBase: 10 },
  m: { dim: "length", toBase: 1000 }, in: { dim: "length", toBase: 25.4 },
  ft: { dim: "length", toBase: 304.8 },
  pa: { dim: "pressure", toBase: 1e-6 }, mpa: { dim: "pressure", toBase: 1 },
  gpa: { dim: "pressure", toBase: 1000 }, psi: { dim: "pressure", toBase: 0.006894757293168 },
  ksi: { dim: "pressure", toBase: 6.894757293168 },
  n: { dim: "force", toBase: 1 }, kn: { dim: "force", toBase: 1000 },
  lbf: { dim: "force", toBase: 4.4482216153 },
  "n·m": { dim: "torque", toBase: 1 }, "lbf-in": { dim: "torque", toBase: 0.11298482903 },
  "lbf-ft": { dim: "torque", toBase: 1.35581794833 },
  kg: { dim: "mass", toBase: 1 }, g: { dim: "mass", toBase: 0.001 },
  lb: { dim: "mass", toBase: 0.45359237 },
  mm2: { dim: "area", toBase: 1 }, cm2: { dim: "area", toBase: 100 },
  m2: { dim: "area", toBase: 1e6 }, in2: { dim: "area", toBase: 645.16 },
};
const UNIT_ALIASES = {
  inch: "in", inches: "in", '"': "in", foot: "ft", feet: "ft",
  nm: "n·m", "n-m": "n·m", "n*m": "n·m", "lb-in": "lbf-in", "in-lbf": "lbf-in",
  "in-lb": "lbf-in", "lb-ft": "lbf-ft", "ft-lbf": "lbf-ft", "ft-lb": "lbf-ft",
  "mm²": "mm2", "in²": "in2", "cm²": "cm2", "m²": "m2", lbs: "lb",
};
export function resolveUnit(raw) {
  if (typeof raw !== "string") return null;
  const k = raw.trim().toLowerCase();
  if (UNITS[k]) return k;
  return UNIT_ALIASES[k] || null;
}
export function convertUnits(input = {}) {
  const v = reqNum(input, "value");
  if (v.err) return v.err;
  const from = resolveUnit(input.from);
  if (!from) return bad("from", `Unknown unit "${String(input.from)}". Supported: ${Object.keys(UNITS).join(", ")}.`);
  const to = resolveUnit(input.to);
  if (!to) return bad("to", `Unknown unit "${String(input.to)}". Supported: ${Object.keys(UNITS).join(", ")}.`);
  if (UNITS[from].dim !== UNITS[to].dim) {
    return bad("to", `Cannot convert ${from} (${UNITS[from].dim}) to ${to} (${UNITS[to].dim}): different physical dimensions.`);
  }
  const value = (v.value * UNITS[from].toBase) / UNITS[to].toBase;
  return good({
    value: round(value, 10), from, to, dimension: UNITS[from].dim,
    input: `${v.value} ${from}`, output: `${round(value, 6)} ${to}`,
  });
}
const toMm = (value, unit) => (value * UNITS[unit].toBase); // length base is mm

// ── Tolerance stack-up + GD&T ────────────────────────────────────────────────
// 1-D directional chain. Each contributor: nominal with asymmetric
// plus/minus tolerances (or a GD&T zone), a direction (+1 adds to the gap,
// -1 consumes it), an optional sensitivity coefficient and its own unit.
// Worst case is interval arithmetic. RSS treats each tolerance band as a
// normal ±3σ band (labelled in the result); asymmetric bands shift the mean.
const GDT_TYPES = ["position", "profile", "flatness", "parallelism", "perpendicularity", "concentricity", "runout"];
export function toleranceStack(input = {}) {
  const unitRaw = input.unit === undefined ? "mm" : input.unit;
  const unit = resolveUnit(unitRaw);
  if (!unit || UNITS[unit].dim !== "length") return bad("unit", `unit must be a length unit (mm or in); got "${String(unitRaw)}".`);
  const list = input.contributors;
  if (!Array.isArray(list) || list.length === 0) return bad("contributors", "contributors must be a list with at least one link in the chain.");
  if (list.length > 50) return bad("contributors", "contributors is limited to 50 links.");

  const rows = [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const at = `contributors[${i}]`;
    if (!c || typeof c !== "object" || Array.isArray(c)) return bad(at, `${at} must be an object.`);
    const name = optString(c, "name", 80);
    if (name.err) return { ...name.err, field: `${at}.name` };
    const nominal = reqNum(c, "nominal");
    if (nominal.err) return { ...nominal.err, field: `${at}.nominal` };
    if (c.direction !== 1 && c.direction !== -1) return bad(`${at}.direction`, `${at}.direction must be exactly 1 (adds to the gap) or -1 (consumes it).`);
    let sensitivity = 1;
    if (c.sensitivity !== undefined) {
      const s = reqNum(c, "sensitivity", { exclusiveMin: 0, max: 100 });
      if (s.err) return { ...s.err, field: `${at}.sensitivity` };
      sensitivity = s.value;
    }
    const cUnitRaw = c.unit === undefined ? unit : c.unit;
    const cUnit = resolveUnit(cUnitRaw);
    if (!cUnit || UNITS[cUnit].dim !== "length") return bad(`${at}.unit`, `${at}.unit must be a length unit (mm or in).`);
    const scale = UNITS[cUnit].toBase / UNITS[unit].toBase;

    let plus; let minus; let note = null;
    if (c.gdt !== undefined) {
      const g = c.gdt;
      if (!g || typeof g !== "object" || Array.isArray(g)) return bad(`${at}.gdt`, `${at}.gdt must be an object { type, tolerance }.`);
      if (!GDT_TYPES.includes(g.type)) return bad(`${at}.gdt.type`, `${at}.gdt.type must be one of ${GDT_TYPES.join(", ")}.`);
      const t = reqNum(g, "tolerance", { min: 0 });
      if (t.err) return { ...t.err, field: `${at}.gdt.tolerance` };
      // A diametral/bilateral zone of total width t moves this 1-D gap by ±t/2.
      plus = t.value / 2; minus = t.value / 2;
      note = `GD&T ${g.type} zone ${t.value} ${cUnit} contributes ±${t.value / 2} ${cUnit} to this 1-D gap (half the zone width).`;
    } else if (c.tolerance !== undefined && c.plus === undefined && c.minus === undefined) {
      const t = reqNum(c, "tolerance", { min: 0 });
      if (t.err) return { ...t.err, field: `${at}.tolerance` };
      plus = t.value; minus = t.value;
    } else {
      const p = reqNum(c, "plus", { min: 0 });
      if (p.err) return { ...p.err, field: `${at}.plus` };
      const m = reqNum(c, "minus", { min: 0 });
      if (m.err) return { ...m.err, field: `${at}.minus` };
      plus = p.value; minus = m.value;
    }

    const nom = nominal.value * scale * sensitivity * c.direction;
    // Interval in gap coordinates: direction flips which side is "plus".
    const lo = c.direction === 1 ? (nominal.value - minus) : -(nominal.value + plus);
    const hi = c.direction === 1 ? (nominal.value + plus) : -(nominal.value - minus);
    const loS = lo * scale * sensitivity;
    const hiS = hi * scale * sensitivity;
    const mean = (loS + hiS) / 2;
    const halfBand = (hiS - loS) / 2;
    rows.push({
      name: name.value || `Link ${i + 1}`, direction: c.direction, sensitivity,
      nominal: round(nom), plus: round(plus * scale * sensitivity), minus: round(minus * scale * sensitivity),
      intervalMin: round(loS), intervalMax: round(hiS),
      meanShift: round(mean - nom), halfBand: round(halfBand),
      sigma: halfBand / 3, ...(note ? { note } : {}),
    });
  }

  const nominalGap = rows.reduce((s, r) => s + r.nominal, 0);
  const wcMin = rows.reduce((s, r) => s + r.intervalMin, 0);
  const wcMax = rows.reduce((s, r) => s + r.intervalMax, 0);
  const meanGap = rows.reduce((s, r) => s + r.intervalMin + r.halfBand, 0);
  const sigma = Math.sqrt(rows.reduce((s, r) => s + r.sigma ** 2, 0));
  const rssTol = 3 * sigma;
  const totalVar = rows.reduce((s, r) => s + r.sigma ** 2, 0);
  for (const r of rows) {
    r.varianceSharePct = totalVar > 0 ? round((r.sigma ** 2 / totalVar) * 100, 2) : 0;
    delete r.sigma;
  }
  const dominant = rows.reduce((a, r) => (r.varianceSharePct > (a?.varianceSharePct ?? -1) ? r : a), null);

  let requirement = null;
  if (input.requirement !== undefined) {
    const q = input.requirement;
    if (!q || typeof q !== "object" || Array.isArray(q)) return bad("requirement", "requirement must be an object { minGap?, maxGap? }.");
    if (q.minGap === undefined && q.maxGap === undefined) return bad("requirement", "requirement needs minGap, maxGap, or both.");
    let minGap = null; let maxGap = null;
    if (q.minGap !== undefined) { const r = reqNum(q, "minGap"); if (r.err) return { ...r.err, field: "requirement.minGap" }; minGap = r.value; }
    if (q.maxGap !== undefined) { const r = reqNum(q, "maxGap"); if (r.err) return { ...r.err, field: "requirement.maxGap" }; maxGap = r.value; }
    if (minGap !== null && maxGap !== null && minGap > maxGap) return bad("requirement", "requirement.minGap must not exceed requirement.maxGap.");
    const wcPass = (minGap === null || wcMin >= minGap) && (maxGap === null || wcMax <= maxGap);
    const rssPass = (minGap === null || meanGap - rssTol >= minGap) && (maxGap === null || meanGap + rssTol <= maxGap);
    requirement = {
      minGap, maxGap, unit,
      status: wcPass ? "PASS" : "FAIL",
      worstCasePass: wcPass, rssPass,
      marginMin: minGap === null ? null : round(wcMin - minGap),
      marginMax: maxGap === null ? null : round(maxGap - wcMax),
      basis: "PASS means the worst-case (every link at its limit) gap still meets the requirement.",
    };
  }

  return good({
    unit, contributors: rows, contributorCount: rows.length,
    nominalGap: round(nominalGap),
    worstCase: { min: round(wcMin), max: round(wcMax), tolerancePlus: round(wcMax - nominalGap), toleranceMinus: round(nominalGap - wcMin) },
    rss: {
      min: round(meanGap - rssTol), max: round(meanGap + rssTol),
      tolerance: round(rssTol), sigma: round(sigma), meanGap: round(meanGap),
      assumption: "RSS treats each tolerance band as a normal ±3σ band, links independent; asymmetric bands shift the mean to the band centre.",
    },
    dominantContributor: dominant ? { name: dominant.name, varianceSharePct: dominant.varianceSharePct } : null,
    requirement,
    method: "Directional 1-D tolerance stack-up: worst-case interval arithmetic + RSS statistical (see rss.assumption).",
  });
}

// ── Offline material handbook ────────────────────────────────────────────────
// Typical room-temperature values, each row citing its source. Typical is
// not a design allowable: the basis line says so on every row.
export const HANDBOOK_MATERIALS = Object.freeze({
  "aluminum-6061-t6": {
    label: "Aluminum 6061-T6", condition: "T6/T651 temper",
    yieldMPa: 276, utsMPa: 310, modulusGPa: 68.9, cteUmPerMK: 23.6, densityKgM3: 2700,
    source: "MatWeb / ASM Material Data Sheet, Aluminum 6061-T6; 6061-T651 (Aluminum Association typical values)",
  },
  "aluminum-7075-t6": {
    label: "Aluminum 7075-T6", condition: "T6/T651 temper",
    yieldMPa: 503, utsMPa: 572, modulusGPa: 71.7, cteUmPerMK: 23.6, densityKgM3: 2810,
    source: "MatWeb / ASM Material Data Sheet, Aluminum 7075-T6; 7075-T651 (Aluminum Association typical values)",
  },
  "titanium-ti6al4v": {
    label: "Titanium Ti-6Al-4V (Grade 5)", condition: "annealed",
    yieldMPa: 880, utsMPa: 950, modulusGPa: 113.8, cteUmPerMK: 8.6, densityKgM3: 4430,
    source: "MatWeb / ASM Aerospace Specification Metals, Ti-6Al-4V annealed typical values",
  },
  "stainless-316": {
    label: "Stainless steel 316 (UNS S31600)", condition: "annealed sheet",
    yieldMPa: 290, utsMPa: 580, modulusGPa: 193, cteUmPerMK: 16.0, densityKgM3: 8000,
    source: "MatWeb, AISI Type 316 Stainless Steel, annealed sheet (typical values; CTE mean 20-100 °C)",
  },
  "inconel-718": {
    label: "Inconel 718 (UNS N07718)", condition: "solution treated + aged (AMS 5663 minimums for strength)",
    yieldMPa: 1034, utsMPa: 1276, modulusGPa: 200, cteUmPerMK: 13.0, densityKgM3: 8190,
    source: "Special Metals INCONEL alloy 718 bulletin SMC-045; AMS 5663 aged minimums (yield/UTS), typical modulus/CTE/density",
  },
});
const HANDBOOK_BASIS = "Typical room-temperature handbook values for the stated condition — not design allowables. Verify against the mill certificate / current datasheet for release.";
export function handbookMaterials(input = {}) {
  const rows = Object.entries(HANDBOOK_MATERIALS).map(([id, m]) => ({
    id, ...m, basis: HANDBOOK_BASIS,
    yieldKsi: round(m.yieldMPa / 6.894757293168, 2),
    utsKsi: round(m.utsMPa / 6.894757293168, 2),
  }));
  if (input.id !== undefined) {
    if (typeof input.id !== "string") return bad("id", "id must be text.");
    const row = rows.find((r) => r.id === input.id);
    if (!row) return bad("id", `Unknown handbook material "${input.id}". Use one of: ${rows.map((r) => r.id).join(", ")}.`);
    return good({ material: row, materials: [row], count: 1, basis: HANDBOOK_BASIS });
  }
  return good({ materials: rows, count: rows.length, basis: HANDBOOK_BASIS, offline: true });
}

// ── Bolt preload / torque ────────────────────────────────────────────────────
// Short-form torque equation T = K · d · F. K is a friction-dependent
// approximation (labelled), never a substitute for a joint analysis.
export const BOLT_GRADES = Object.freeze({
  "8.8": { label: "ISO 898-1 class 8.8", proofMPa: 580, yieldMPa: 640, utsMPa: 800 },
  "10.9": { label: "ISO 898-1 class 10.9", proofMPa: 830, yieldMPa: 940, utsMPa: 1040 },
  "12.9": { label: "ISO 898-1 class 12.9", proofMPa: 970, yieldMPa: 1100, utsMPa: 1220 },
  "A2-70": { label: "ISO 3506 A2-70 stainless", proofMPa: 450, yieldMPa: 450, utsMPa: 700 },
  "grade-5": { label: "SAE J429 Grade 5", proofMPa: 586, yieldMPa: 634, utsMPa: 827 },
  "grade-8": { label: "SAE J429 Grade 8", proofMPa: 827, yieldMPa: 896, utsMPa: 1034 },
});
const METRIC_COARSE_PITCH = { 3: 0.5, 4: 0.7, 5: 0.8, 6: 1, 8: 1.25, 10: 1.5, 12: 1.75, 14: 2, 16: 2, 18: 2.5, 20: 2.5, 22: 2.5, 24: 3, 27: 3, 30: 3.5, 36: 4 };
const FRICTION_K = { dry: 0.2, lubricated: 0.15, waxed: 0.12, "anti-seize": 0.13 };
export function boltTorque(input = {}) {
  let diameterMm; let pitchMm = null; let sizeLabel;
  if (typeof input.size === "string" && /^M\d+(\.\d+)?$/i.test(input.size.trim())) {
    diameterMm = Number(input.size.trim().slice(1));
    pitchMm = METRIC_COARSE_PITCH[diameterMm] ?? null;
    if (pitchMm === null) return bad("size", `No coarse-pitch table entry for ${input.size}; supported: ${Object.keys(METRIC_COARSE_PITCH).map((d) => `M${d}`).join(", ")}. Or give diameterMm + pitchMm.`);
    sizeLabel = `M${diameterMm} x ${pitchMm}`;
  } else if (input.diameterMm !== undefined || input.pitchMm !== undefined) {
    const d = reqNum(input, "diameterMm", { exclusiveMin: 0, max: 200 });
    if (d.err) return d.err;
    const p = reqNum(input, "pitchMm", { exclusiveMin: 0, max: 20 });
    if (p.err) return p.err;
    diameterMm = d.value; pitchMm = p.value;
    sizeLabel = `${diameterMm} mm dia x ${pitchMm} mm pitch`;
  } else if (input.diameterIn !== undefined || input.threadsPerInch !== undefined) {
    const d = reqNum(input, "diameterIn", { exclusiveMin: 0, max: 8 });
    if (d.err) return d.err;
    const t = reqNum(input, "threadsPerInch", { exclusiveMin: 0, max: 100 });
    if (t.err) return t.err;
    diameterMm = d.value * 25.4; pitchMm = 25.4 / t.value;
    sizeLabel = `${d.value} in dia, ${t.value} TPI`;
  } else {
    return bad("size", "Give size (e.g. \"M10\"), or diameterMm + pitchMm, or diameterIn + threadsPerInch.");
  }
  if (pitchMm >= diameterMm) return bad("pitchMm", "pitch must be smaller than the bolt diameter.");
  const gradeId = input.grade === undefined ? "8.8" : input.grade;
  const grade = BOLT_GRADES[gradeId];
  if (!grade) return bad("grade", `Unknown bolt grade "${String(gradeId)}". Use one of: ${Object.keys(BOLT_GRADES).join(", ")}.`);
  let kFactor;
  if (input.kFactor !== undefined) {
    const k = reqNum(input, "kFactor", { exclusiveMin: 0, max: 1 });
    if (k.err) return k.err;
    kFactor = k.value;
  } else {
    const f = input.friction === undefined ? "dry" : input.friction;
    if (!FRICTION_K[f]) return bad("friction", `friction must be one of ${Object.keys(FRICTION_K).join(", ")}, or give kFactor directly.`);
    kFactor = FRICTION_K[f];
  }
  // Tensile stress area, ISO metric thread form: As = pi/4 (d - 0.9382 p)^2.
  const stressAreaMm2 = (Math.PI / 4) * (diameterMm - 0.9382 * pitchMm) ** 2;
  const proofLoadN = grade.proofMPa * stressAreaMm2;
  const given = ["preloadFractionOfProof", "preloadN", "torqueNm", "torqueLbfIn"].filter((k) => input[k] !== undefined);
  if (given.length > 1) return bad(given[1], `Give only one of preloadFractionOfProof, preloadN, torqueNm, torqueLbfIn (got ${given.join(" + ")}).`);
  let preloadN; let basis;
  if (input.torqueNm !== undefined || input.torqueLbfIn !== undefined) {
    const t = input.torqueNm !== undefined ? reqNum(input, "torqueNm", { exclusiveMin: 0 }) : reqNum(input, "torqueLbfIn", { exclusiveMin: 0 });
    if (t.err) return t.err;
    const torqueNm = input.torqueNm !== undefined ? t.value : t.value * 0.11298482903;
    preloadN = torqueNm / (kFactor * (diameterMm / 1000));
    basis = "preload derived from the stated torque";
  } else if (input.preloadN !== undefined) {
    const p = reqNum(input, "preloadN", { exclusiveMin: 0 });
    if (p.err) return p.err;
    preloadN = p.value; basis = "stated preload";
  } else {
    let frac = 0.75;
    if (input.preloadFractionOfProof !== undefined) {
      const f = reqNum(input, "preloadFractionOfProof", { exclusiveMin: 0, max: 1.5 });
      if (f.err) return f.err;
      frac = f.value;
    }
    preloadN = frac * proofLoadN;
    basis = `${Math.round(frac * 100)}% of proof load${input.preloadFractionOfProof === undefined ? " (default)" : ""}`;
  }
  const torqueNm = kFactor * (diameterMm / 1000) * preloadN;
  const clampStressMPa = preloadN / stressAreaMm2;
  const warnings = [];
  if (preloadN > proofLoadN) warnings.push("Preload exceeds the proof load: the bolt is expected to take a permanent set. Reduce torque or use a stronger/larger bolt.");
  else if (preloadN > 0.9 * proofLoadN) warnings.push("Preload is above 90% of proof load; torque scatter can yield the bolt. Consider torque-angle or direct tension indication.");
  return good({
    size: sizeLabel, diameterMm: round(diameterMm, 4), pitchMm: round(pitchMm, 4),
    grade: gradeId, gradeLabel: grade.label,
    stressAreaMm2: round(stressAreaMm2, 3), proofLoadN: round(proofLoadN, 1),
    kFactor, preloadN: round(preloadN, 1), preloadLbf: round(preloadN / 4.4482216153, 1),
    torqueNm: round(torqueNm, 3), torqueLbfIn: round(torqueNm / 0.11298482903, 2),
    torqueLbfFt: round(torqueNm / 1.35581794833, 3),
    clampStressMPa: round(clampStressMPa, 2),
    pctOfProof: round((preloadN / proofLoadN) * 100, 2),
    pctOfYield: round((clampStressMPa / grade.yieldMPa) * 100, 2),
    basis, warnings,
    method: "T = K·d·F (short-form torque equation); As = π/4·(d − 0.9382p)². K is a friction approximation — verify critical joints by test or direct tension measurement.",
    grades: BOLT_GRADES,
  });
}

// ── ISO 286 shaft/hole fits ──────────────────────────────────────────────────
// Computed from the ISO 286 IT-grade formula i = 0.45·D^(1/3) + 0.001·D (µm,
// D = geometric mean of the size step in mm) and the standard fundamental-
// deviation formulas, rounded to whole µm. Labelled computed: check the
// standard table before release of a critical fit.
const ISO_STEPS = [1, 3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500];
const IT_MULT = { 5: 7, 6: 10, 7: 16, 8: 25, 9: 40, 10: 64, 11: 100 };
function isoToleranceUm(nominalMm, grade) {
  let lo = ISO_STEPS[0]; let hi = ISO_STEPS[ISO_STEPS.length - 1];
  for (let i = 0; i < ISO_STEPS.length - 1; i++) {
    if (nominalMm > ISO_STEPS[i] && nominalMm <= ISO_STEPS[i + 1]) { lo = ISO_STEPS[i]; hi = ISO_STEPS[i + 1]; break; }
  }
  const D = Math.sqrt(lo * hi);
  const i = 0.45 * Math.cbrt(D) + 0.001 * D;
  return { D, itUm: Math.round(IT_MULT[grade] * i), iUm: i };
}
function shaftDeviationUm(letter, grade, nominalMm) {
  const { D, itUm } = isoToleranceUm(nominalMm, grade);
  const it = (g) => isoToleranceUm(nominalMm, g).itUm;
  switch (letter) {
    case "d": { const es = -Math.round(16 * D ** 0.44); return { upper: es, lower: es - itUm }; }
    case "e": { const es = -Math.round(11 * D ** 0.41); return { upper: es, lower: es - itUm }; }
    case "f": { const es = -Math.round(5.5 * D ** 0.41); return { upper: es, lower: es - itUm }; }
    case "g": { const es = -Math.round(2.5 * D ** 0.34); return { upper: es, lower: es - itUm }; }
    case "h": return { upper: 0, lower: -itUm };
    case "k": { const ei = grade <= 7 ? Math.round(0.6 * Math.cbrt(D)) : 0; return { lower: ei, upper: ei + itUm }; }
    case "m": { const ei = it(7) - it(6); return { lower: ei, upper: ei + itUm }; }
    case "n": { const ei = Math.round(5 * D ** 0.34); return { lower: ei, upper: ei + itUm }; }
    case "p": { const ei = it(7) + (D > 18 ? 1 : 0); return { lower: ei, upper: ei + itUm }; }
    case "s": { const ei = it(8) + 2; return { lower: ei, upper: ei + itUm }; }
    default: return null;
  }
}
export function iso286Fit(input = {}) {
  const nom = reqNum(input, "nominalMm", { exclusiveMin: 0, max: 500 });
  if (nom.err) return nom.err;
  const holeM = typeof input.hole === "string" ? /^([A-Z]+)(\d+)$/.exec(input.hole.trim()) : null;
  const shaftM = typeof input.shaft === "string" ? /^([a-z]+)(\d+)$/.exec(input.shaft.trim()) : null;
  if (!holeM) return bad("hole", "hole must look like \"H7\" (capital letter + IT grade).");
  if (!shaftM) return bad("shaft", "shaft must look like \"g6\" (lowercase letter + IT grade).");
  const holeGrade = Number(holeM[2]); const shaftGrade = Number(shaftM[2]);
  if (!IT_MULT[holeGrade]) return bad("hole", `IT grade ${holeGrade} is not computed here; use 5-11.`);
  if (!IT_MULT[shaftGrade]) return bad("shaft", `IT grade ${shaftGrade} is not computed here; use 5-11.`);
  const holeIt = isoToleranceUm(nom.value, holeGrade).itUm;
  let hole;
  if (holeM[1] === "H") hole = { lower: 0, upper: holeIt };
  else if (holeM[1] === "G") { const { D } = isoToleranceUm(nom.value, holeGrade); const ei = Math.round(2.5 * D ** 0.34); hole = { lower: ei, upper: ei + holeIt }; }
  else if (holeM[1] === "JS") hole = { lower: -Math.round(holeIt / 2), upper: Math.round(holeIt / 2) };
  else return bad("hole", `Hole class ${holeM[1]} is not computed here; use G, H or JS (hole-basis fits).`);
  const shaft = shaftDeviationUm(shaftM[1], shaftGrade, nom.value);
  if (!shaft) return bad("shaft", `Shaft class ${shaftM[1]} is not computed here; use d, e, f, g, h, k, m, n, p or s.`);
  const clearanceMin = hole.lower - shaft.upper;
  const clearanceMax = hole.upper - shaft.lower;
  const fitType = clearanceMin >= 0 ? "clearance" : clearanceMax <= 0 ? "interference" : "transition";
  const lim = (dev) => round(nom.value + dev / 1000, 4);
  return good({
    nominalMm: nom.value,
    hole: { class: input.hole.trim(), itGrade: holeGrade, lowerUm: hole.lower, upperUm: hole.upper, minMm: lim(hole.lower), maxMm: lim(hole.upper) },
    shaft: { class: input.shaft.trim(), itGrade: shaftGrade, lowerUm: shaft.lower, upperUm: shaft.upper, minMm: lim(shaft.lower), maxMm: lim(shaft.upper) },
    clearanceMinUm: clearanceMin, clearanceMaxUm: clearanceMax, fitType,
    meaning: fitType === "clearance" ? "Always a gap between shaft and hole."
      : fitType === "interference" ? "Always an overlap: press/shrink fit."
        : "May be a gap or an overlap depending on where each part lands in its band.",
    method: "Computed from ISO 286 IT-grade and fundamental-deviation formulas, rounded to whole µm. Verify against the ISO 286 table before releasing a critical fit.",
  });
}

// ── FMEA scoring ─────────────────────────────────────────────────────────────
export function fmeaScore(input = {}) {
  const rows = input.rows;
  if (!Array.isArray(rows) || rows.length === 0) return bad("rows", "rows must be a list with at least one failure mode.");
  if (rows.length > 200) return bad("rows", "rows is limited to 200 failure modes.");
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]; const at = `rows[${i}]`;
    if (!r || typeof r !== "object" || Array.isArray(r)) return bad(at, `${at} must be an object.`);
    const item = optString(r, "item", 120);
    if (!item.value) return bad(`${at}.item`, `${at}.item is required (the part or function that can fail).`);
    const mode = optString(r, "failureMode", 200);
    if (!mode.value) return bad(`${at}.failureMode`, `${at}.failureMode is required.`);
    const effect = optString(r, "effect", 200);
    if (effect.err) return { ...effect.err, field: `${at}.effect` };
    const controls = optString(r, "controls", 300);
    if (controls.err) return { ...controls.err, field: `${at}.controls` };
    const action = optString(r, "recommendedAction", 300);
    if (action.err) return { ...action.err, field: `${at}.recommendedAction` };
    const scores = {};
    for (const k of ["severity", "occurrence", "detection"]) {
      const v = r[k];
      if (!Number.isInteger(v) || v < 1 || v > 10) return bad(`${at}.${k}`, `${at}.${k} must be a whole number from 1 to 10 (got ${JSON.stringify(v) ?? typeof v}); values are not coerced.`);
      scores[k] = v;
    }
    const rpn = scores.severity * scores.occurrence * scores.detection;
    // Screening priority (labelled as such — not the AIAG-VDA AP table).
    const priority = (rpn >= 200 || (scores.severity >= 9 && scores.occurrence >= 4)) ? "high"
      : (rpn >= 100 || scores.severity >= 9) ? "medium" : "low";
    out.push({
      item: item.value, failureMode: mode.value, effect: effect.value,
      controls: controls.value, recommendedAction: action.value,
      ...scores, rpn, priority,
    });
  }
  out.sort((a, b) => b.rpn - a.rpn);
  return good({
    rows: out,
    summary: {
      count: out.length, maxRpn: out[0].rpn,
      high: out.filter((r) => r.priority === "high").length,
      medium: out.filter((r) => r.priority === "medium").length,
      low: out.filter((r) => r.priority === "low").length,
    },
    method: "RPN = severity x occurrence x detection (each 1-10). Priority is a screening rule (high: RPN>=200 or S>=9 with O>=4; medium: RPN>=100 or S>=9), not the AIAG-VDA Action Priority table.",
  });
}

// ── Axial-stress calc sheet ──────────────────────────────────────────────────
export function calcSheet(input = {}) {
  const title = optString(input, "title", 120);
  if (title.err) return title.err;
  let yieldMPa = null; let materialLabel = null; let materialSource = null;
  if (input.materialId !== undefined) {
    const m = HANDBOOK_MATERIALS[input.materialId];
    if (!m) return bad("materialId", `Unknown handbook material "${String(input.materialId)}". Use one of: ${Object.keys(HANDBOOK_MATERIALS).join(", ")}, or give yieldStrengthMPa.`);
    yieldMPa = m.yieldMPa; materialLabel = `${m.label} (${m.condition})`; materialSource = m.source;
  }
  if (input.yieldStrengthMPa !== undefined) {
    const y = reqNum(input, "yieldStrengthMPa", { exclusiveMin: 0, max: 10000 });
    if (y.err) return y.err;
    yieldMPa = y.value; materialLabel = materialLabel || "stated yield strength";
  }
  if (yieldMPa === null) return bad("materialId", "Give materialId (handbook) or yieldStrengthMPa; no yield strength is assumed.");

  let forceN;
  if (input.force !== undefined) {
    const f = input.force;
    if (!f || typeof f !== "object") return bad("force", "force must be { value, unit }.");
    const conv = convertUnits({ value: f.value, from: f.unit, to: "N" });
    if (!conv.ok) return { ...conv, field: "force" };
    forceN = conv.result.value;
  } else {
    const f = reqNum(input, "forceN", { min: 0 });
    if (f.err) return bad("forceN", "Give force { value, unit } or forceN (newtons).");
    forceN = f.value;
  }
  let areaMm2;
  if (input.area !== undefined) {
    const a = input.area;
    if (!a || typeof a !== "object") return bad("area", "area must be { value, unit } with an area unit (mm2, in2).");
    const conv = convertUnits({ value: a.value, from: a.unit, to: "mm2" });
    if (!conv.ok) return { ...conv, field: "area" };
    areaMm2 = conv.result.value;
  } else {
    const a = reqNum(input, "areaMm2", { exclusiveMin: 0 });
    if (a.err) return bad("areaMm2", "Give area { value, unit } or areaMm2.");
    areaMm2 = a.value;
  }
  if (!(areaMm2 > 0)) return bad("area", "area must be greater than zero.");
  let requiredSafetyFactor = null;
  if (input.requiredSafetyFactor !== undefined) {
    const r = reqNum(input, "requiredSafetyFactor", { exclusiveMin: 0, max: 100 });
    if (r.err) return r.err;
    requiredSafetyFactor = r.value;
  }
  const stressMPa = forceN / areaMm2; // N/mm2 == MPa
  const safetyFactor = stressMPa > 0 ? yieldMPa / stressMPa : null;
  const checks = [];
  checks.push({
    name: "Stress below yield",
    status: stressMPa < yieldMPa ? "PASS" : "FAIL",
    detail: `${round(stressMPa, 3)} MPa vs yield ${yieldMPa} MPa`,
  });
  if (requiredSafetyFactor !== null) {
    checks.push({
      name: `Safety factor at least ${requiredSafetyFactor}`,
      status: safetyFactor !== null && safetyFactor >= requiredSafetyFactor ? "PASS" : "FAIL",
      detail: `achieved ${safetyFactor === null ? "infinite (no load)" : round(safetyFactor, 3)}`,
    });
  }
  const verdict = checks.every((c) => c.status === "PASS") ? "PASS" : "FAIL";
  return good({
    kind: "axial-stress",
    title: title.value || "Axial stress calc sheet",
    inputs: {
      material: materialLabel, materialId: input.materialId ?? null,
      yieldStrengthMPa: yieldMPa, yieldStrengthKsi: round(yieldMPa / 6.894757293168, 3),
      forceN: round(forceN, 3), forceLbf: round(forceN / 4.4482216153, 3),
      areaMm2: round(areaMm2, 4), areaIn2: round(areaMm2 / 645.16, 5),
      requiredSafetyFactor,
      ...(materialSource ? { materialSource } : {}),
    },
    equations: [
      "sigma = F / A",
      "SF = yield strength / sigma",
      "1 N/mm2 = 1 MPa; 1 ksi = 6.894757 MPa; 1 in = 25.4 mm",
    ],
    results: {
      stressMPa: round(stressMPa, 4),
      stressKsi: round(stressMPa / 6.894757293168, 4),
      safetyFactor: safetyFactor === null ? null : round(safetyFactor, 4),
      allowableForceN: requiredSafetyFactor ? round((yieldMPa / requiredSafetyFactor) * areaMm2, 2) : null,
    },
    checks,
    verdict: { status: verdict, basis: "Yield check on the stated/handbook yield strength; buckling, fatigue and stress concentrations are out of scope." },
    assumptions: [
      "Uniform axial stress over the stated cross-section (sigma = F/A).",
      materialSource ? `Yield strength is the handbook typical value: ${materialSource}.` : "Yield strength as stated by the caller.",
    ],
    outOfScope: ["Buckling", "Fatigue", "Stress concentrations", "Design-code compliance"],
  });
}

// ── Parametric part geometry (mm) ────────────────────────────────────────────
// Kinds mirror the lens's parametric parts, in millimetres, plus a polygon
// extrusion. STEP writes an exact B-rep (planar / cylindrical / spherical
// faces), not a faceted mesh; DXF writes the 2-D cut profile.
const PART_KINDS = ["box", "cylinder", "tube", "rect-tube", "sphere", "i-beam", "extrusion"];

// An extrusion profile must be a simple polygon: no duplicate points, no
// zero-length edges, and no edge crossing or touching a non-adjacent edge
// (bow-tie, vertex-on-edge, collinear overlap, collinear backtrack). A
// self-intersecting profile does not enclose one solid, so STEP/DXF refuse
// it instead of emitting invalid geometry. A redundant point on a straight
// edge (collinear, continuing in the same direction) is still simple and
// stays valid. Coordinates are exported rounded to 6 decimals, so points
// closer than 1e-6 mm are duplicates at export resolution.
const PROFILE_EPS_MM = 1e-6;
function profileSimplicityError(profile) {
  const n = profile.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = profile[i][0] - profile[j][0];
      const dy = profile[i][1] - profile[j][1];
      if (Math.hypot(dx, dy) <= PROFILE_EPS_MM) {
        const adjacent = j === i + 1 || (i === 0 && j === n - 1);
        return adjacent
          ? `profileMm[${i}] and profileMm[${j}] are duplicate points (zero-length edge); remove the repeated point.`
          : `profileMm[${i}] and profileMm[${j}] are duplicate points; a profile vertex may appear only once.`;
      }
    }
  }
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const orient = (a, b, c) => {
    const v = cross(a, b, c);
    const tol = PROFILE_EPS_MM * Math.hypot(b[0] - a[0], b[1] - a[1]);
    return v > tol ? 1 : v < -tol ? -1 : 0;
  };
  const onSegment = (a, b, p) => // p collinear with a-b (within eps): between them?
    p[0] >= Math.min(a[0], b[0]) - PROFILE_EPS_MM && p[0] <= Math.max(a[0], b[0]) + PROFILE_EPS_MM
    && p[1] >= Math.min(a[1], b[1]) - PROFILE_EPS_MM && p[1] <= Math.max(a[1], b[1]) + PROFILE_EPS_MM;
  const segmentsMeet = (a, b, c, d) => {
    const o1 = orient(a, b, c); const o2 = orient(a, b, d);
    const o3 = orient(c, d, a); const o4 = orient(c, d, b);
    if (o1 !== o2 && o3 !== o4) return true; // proper crossing
    return (o1 === 0 && onSegment(a, b, c)) || (o2 === 0 && onSegment(a, b, d))
      || (o3 === 0 && onSegment(c, d, a)) || (o4 === 0 && onSegment(c, d, b));
  };
  for (let i = 0; i < n; i++) {
    const a = profile[i]; const b = profile[(i + 1) % n];
    // Adjacent edge must not fold back over this one (collinear overlap /
    // spike); continuing straight through a redundant point is fine.
    const c = profile[(i + 2) % n];
    if (orient(a, b, c) === 0
      && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0) {
      return `profileMm edge ${i} and edge ${(i + 1) % n} overlap (the profile folds back on itself); a simple polygon is required.`;
    }
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // adjacent across the wrap
      const p = profile[j]; const q = profile[(j + 1) % n];
      if (segmentsMeet(a, b, p, q)) {
        return `profileMm is self-intersecting: edge ${i} crosses or touches edge ${j}; a simple polygon (one enclosed region, no touching edges) is required.`;
      }
    }
  }
  return null;
}
function partDims(input) {
  const kind = input.kind;
  if (!PART_KINDS.includes(kind)) return { err: bad("kind", `kind must be one of ${PART_KINDS.join(", ")}.`) };
  const dims = input.dimsMm;
  if (!dims || typeof dims !== "object" || Array.isArray(dims)) return { err: bad("dimsMm", "dimsMm must be an object of millimetre dimensions.") };
  const need = {
    box: ["width", "height", "length"],
    cylinder: ["radius", "length"],
    tube: ["radius", "innerRadius", "length"],
    "rect-tube": ["width", "height", "wallThickness", "length"],
    sphere: ["radius"],
    "i-beam": ["flangeWidth", "height", "flangeThickness", "webThickness", "length"],
    extrusion: ["depth"],
  }[kind];
  const d = {};
  for (const f of need) {
    const r = reqNum(dims, f, { exclusiveMin: 0, max: 1e6 });
    if (r.err) return { err: { ...r.err, field: `dimsMm.${f}` } };
    d[f] = r.value;
  }
  if (kind === "tube" && !(d.innerRadius < d.radius)) return { err: bad("dimsMm.innerRadius", "innerRadius must be smaller than radius.") };
  if (kind === "rect-tube" && !(2 * d.wallThickness < Math.min(d.width, d.height))) return { err: bad("dimsMm.wallThickness", "wallThickness must be less than half the smaller side.") };
  if (kind === "i-beam" && !(2 * d.flangeThickness < d.height && d.webThickness < d.flangeWidth)) {
    return { err: bad("dimsMm", "i-beam needs 2*flangeThickness < height and webThickness < flangeWidth.") };
  }
  let profile = null;
  if (kind === "extrusion") {
    const p = input.profileMm;
    if (!Array.isArray(p) || p.length < 3 || p.length > 200) return { err: bad("profileMm", "profileMm must be a list of at least 3 [x, y] points in mm.") };
    profile = [];
    for (let i = 0; i < p.length; i++) {
      const pt = p[i];
      if (!Array.isArray(pt) || pt.length !== 2 || !isNum(pt[0]) || !isNum(pt[1])) {
        return { err: bad(`profileMm[${i}]`, `profileMm[${i}] must be [x, y] numbers in mm.`) };
      }
      profile.push([pt[0], pt[1]]);
    }
    const simplicity = profileSimplicityError(profile);
    if (simplicity) return { err: bad("profileMm", simplicity) };
    // Signed area: refuse a degenerate (zero-area) profile; normalise to CCW.
    let area2 = 0;
    for (let i = 0; i < profile.length; i++) {
      const [x1, y1] = profile[i]; const [x2, y2] = profile[(i + 1) % profile.length];
      area2 += x1 * y2 - x2 * y1;
    }
    if (Math.abs(area2) < 1e-9) return { err: bad("profileMm", "profileMm has zero area; it does not enclose a solid.") };
    if (area2 < 0) profile.reverse();
  }
  const name = optString(input, "name", 80);
  if (name.err) return { err: name.err };
  return { kind, d, profile, name: name.value || `${kind} part` };
}
const rectProfile = (w, h) => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
function iBeamProfile(d) {
  const bf = d.flangeWidth / 2; const h = d.height / 2; const tf = d.flangeThickness; const tw = d.webThickness / 2;
  return [
    [-bf, -h], [bf, -h], [bf, -h + tf], [tw, -h + tf], [tw, h - tf], [bf, h - tf],
    [bf, h], [-bf, h], [-bf, h - tf], [-tw, h - tf], [-tw, -h + tf], [-bf, -h + tf],
  ];
}
function partProfile(kind, d, profile) {
  switch (kind) {
    case "box": return rectProfile(d.width, d.height);
    case "rect-tube": return rectProfile(d.width, d.height);
    case "i-beam": return iBeamProfile(d);
    case "extrusion": return profile;
    default: return null;
  }
}
function partBoundingBox(kind, d, profile) {
  switch (kind) {
    case "box": return { x: d.width, y: d.height, z: d.length };
    case "cylinder": case "tube": return { x: 2 * d.radius, y: 2 * d.radius, z: d.length };
    case "rect-tube": return { x: d.width, y: d.height, z: d.length };
    case "sphere": return { x: 2 * d.radius, y: 2 * d.radius, z: 2 * d.radius };
    case "i-beam": return { x: d.flangeWidth, y: d.height, z: d.length };
    case "extrusion": {
      const xs = profile.map((p) => p[0]); const ys = profile.map((p) => p[1]);
      return { x: round(Math.max(...xs) - Math.min(...xs)), y: round(Math.max(...ys) - Math.min(...ys)), z: d.depth };
    }
    default: return { x: 0, y: 0, z: 0 };
  }
}

// Face model: { surface, loops: [{ outer, edges }] } where an edge is
// { line: [p1, p2] } or { circle: { center, axis, radius } } (full circle).
function prismFaces(profile, depth, holeProfile = null) {
  const z0 = -depth / 2; const z1 = depth / 2;
  const faces = [];
  const sideFaces = (prof, inward) => {
    for (let i = 0; i < prof.length; i++) {
      const [x1, y1] = prof[i]; const [x2, y2] = prof[(i + 1) % prof.length];
      const ex = x2 - x1; const ey = y2 - y1; const len = Math.hypot(ex, ey) || 1;
      // Outward normal of a CCW profile edge is (ey, -ex)/len.
      const s = inward ? -1 : 1;
      faces.push({
        surface: { type: "plane", origin: [x1, y1, z0], normal: [s * ey / len, -s * ex / len, 0], xdir: [ex / len, ey / len, 0] },
        loops: [{ outer: true, edges: [
          { line: [[x1, y1, z0], [x2, y2, z0]] },
          { line: [[x2, y2, z0], [x2, y2, z1]] },
          { line: [[x2, y2, z1], [x1, y1, z1]] },
          { line: [[x1, y1, z1], [x1, y1, z0]] },
        ] }],
      });
    }
  };
  sideFaces(profile, false);
  if (holeProfile) sideFaces(holeProfile, true);
  const capLoop = (prof, z, flip) => {
    const pts = flip ? [...prof].reverse() : prof;
    return {
      outer: true,
      edges: pts.map(([x, y], i) => {
        const [nx, ny] = pts[(i + 1) % pts.length];
        return { line: [[x, y, z], [nx, ny, z]] };
      }),
    };
  };
  const holeLoop = (z, flip) => ({ ...capLoop(holeProfile, z, flip), outer: false });
  faces.push({
    surface: { type: "plane", origin: [0, 0, z1], normal: [0, 0, 1], xdir: [1, 0, 0] },
    loops: holeProfile ? [capLoop(profile, z1, false), holeLoop(z1, true)] : [capLoop(profile, z1, false)],
  });
  faces.push({
    surface: { type: "plane", origin: [0, 0, z0], normal: [0, 0, -1], xdir: [1, 0, 0] },
    loops: holeProfile ? [capLoop(profile, z0, true), holeLoop(z0, false)] : [capLoop(profile, z0, true)],
  });
  return faces;
}
function partFaces(kind, d, profile) {
  switch (kind) {
    case "box": return prismFaces(rectProfile(d.width, d.height), d.length);
    case "i-beam": return prismFaces(iBeamProfile(d), d.length);
    case "extrusion": return prismFaces(profile, d.depth);
    case "rect-tube": {
      const t = d.wallThickness;
      return prismFaces(rectProfile(d.width, d.height), d.length, rectProfile(d.width - 2 * t, d.height - 2 * t));
    }
    case "cylinder": case "tube": {
      const z0 = -d.length / 2; const z1 = d.length / 2;
      const cyl = (r, flip) => ({
        surface: { type: "cylinder", origin: [0, 0, z0], axis: [0, 0, 1], radius: r },
        sense: !flip,
        loops: [
          { outer: true, edges: [{ circle: { center: [0, 0, z1], axis: [0, 0, 1], radius: r } }] },
          { outer: false, edges: [{ circle: { center: [0, 0, z0], axis: [0, 0, 1], radius: r } }] },
        ],
      });
      const cap = (z, up) => ({
        surface: { type: "plane", origin: [0, 0, z], normal: [0, 0, up ? 1 : -1], xdir: [1, 0, 0] },
        loops: kind === "tube"
          ? [
            { outer: true, edges: [{ circle: { center: [0, 0, z], axis: [0, 0, 1], radius: d.radius } }] },
            { outer: false, edges: [{ circle: { center: [0, 0, z], axis: [0, 0, 1], radius: d.innerRadius } }] },
          ]
          : [{ outer: true, edges: [{ circle: { center: [0, 0, z], axis: [0, 0, 1], radius: d.radius } }] }],
      });
      const faces = [cyl(d.radius, false), cap(z1, true), cap(z0, false)];
      if (kind === "tube") faces.push(cyl(d.innerRadius, true));
      return faces;
    }
    case "sphere": {
      const hemi = (up) => ({
        surface: { type: "sphere", origin: [0, 0, 0], radius: d.radius },
        sense: up,
        loops: [{ outer: true, edges: [{ circle: { center: [0, 0, 0], axis: [0, 0, 1], radius: d.radius } }] }],
      });
      return [hemi(true), hemi(false)];
    }
    default: return [];
  }
}

// ── STEP (ISO 10303-21, AP214 / AP242 entity subset) ─────────────────────────
export function partStep(input = {}) {
  const parsed = partDims(input);
  if (parsed.err) return parsed.err;
  const { kind, d, profile, name } = parsed;
  const schema = input.schema === undefined ? "AP214" : input.schema;
  if (schema !== "AP214" && schema !== "AP242") return bad("schema", "schema must be \"AP214\" or \"AP242\".");
  const faces = partFaces(kind, d, profile);

  const entities = [];
  const add = (text) => { entities.push(text); return entities.length; };
  const fmt = (v) => {
    const s = String(round(v, 6));
    return s.includes(".") || s.includes("e") ? s : `${s}.0`;
  };
  const pointCache = new Map();
  const point = (p) => {
    const k = p.map((v) => round(v, 6)).join(",");
    if (!pointCache.has(k)) pointCache.set(k, add(`CARTESIAN_POINT('',(${p.map(fmt).join(",")}))`));
    return pointCache.get(k);
  };
  const dirCache = new Map();
  const direction = (v) => {
    const len = Math.hypot(...v) || 1;
    const u = v.map((x) => round(x / len, 9));
    const k = u.join(",");
    if (!dirCache.has(k)) dirCache.set(k, add(`DIRECTION('',(${u.map(fmt).join(",")}))`));
    return dirCache.get(k);
  };
  const placement = (origin, axis, xdir) =>
    add(`AXIS2_PLACEMENT_3D('',#${point(origin)},#${direction(axis)},${xdir ? `#${direction(xdir)}` : "$"})`);
  const vertexCache = new Map();
  const vertex = (p) => {
    const k = p.map((v) => round(v, 6)).join(",");
    if (!vertexCache.has(k)) vertexCache.set(k, add(`VERTEX_POINT('',#${point(p)})`));
    return vertexCache.get(k);
  };
  // Shared topology: one EDGE_CURVE per geometric edge, referenced by the
  // two faces that meet there (opposite ORIENTED_EDGE sense when traversed
  // backwards), so the CLOSED_SHELL is a manifold shell, not sewn faces.
  const edgeCache = new Map();

  const faceIds = [];
  let edgeCount = 0;
  for (const face of faces) {
    const boundIds = [];
    for (const loop of face.loops) {
      const oriented = [];
      for (const edge of loop.edges) {
        edgeCount++;
        let key; let sense = ".T.";
        if (edge.line) {
          const [p1, p2] = edge.line;
          const k1 = p1.map((v) => round(v, 6)).join(",");
          const k2 = p2.map((v) => round(v, 6)).join(",");
          key = `L:${k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`}`;
          if (!edgeCache.has(key)) {
            const vec = [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]];
            const vecId = add(`VECTOR('',#${direction(vec)},${fmt(Math.hypot(...vec))})`);
            const curveId = add(`LINE('',#${point(p1)},#${vecId})`);
            edgeCache.set(key, { id: add(`EDGE_CURVE('',#${vertex(p1)},#${vertex(p2)},#${curveId},.T.)`), from: k1 });
          }
          sense = edgeCache.get(key).from === k1 ? ".T." : ".F.";
        } else {
          const c = edge.circle;
          key = `C:${c.center.map((v) => round(v, 6)).join(",")}|${round(c.radius, 6)}`;
          if (!edgeCache.has(key)) {
            const curveId = add(`CIRCLE('',#${placement(c.center, c.axis, [1, 0, 0])},${fmt(c.radius)})`);
            const v = vertex([c.center[0] + c.radius, c.center[1], c.center[2]]);
            edgeCache.set(key, { id: add(`EDGE_CURVE('',#${v},#${v},#${curveId},.T.)`), from: null });
          }
        }
        oriented.push(add(`ORIENTED_EDGE('',*,*,#${edgeCache.get(key).id},${sense})`));
      }
      const loopId = add(`EDGE_LOOP('',(${oriented.map((i) => `#${i}`).join(",")}))`);
      boundIds.push(add(`${loop.outer ? "FACE_OUTER_BOUND" : "FACE_BOUND"}('',#${loopId},.T.)`));
    }
    let surfaceId;
    const s = face.surface;
    if (s.type === "plane") surfaceId = add(`PLANE('',#${placement(s.origin, s.normal, s.xdir)})`);
    else if (s.type === "cylinder") surfaceId = add(`CYLINDRICAL_SURFACE('',#${placement(s.origin, s.axis, [1, 0, 0])},${fmt(s.radius)})`);
    else surfaceId = add(`SPHERICAL_SURFACE('',#${placement(s.origin, [0, 0, 1], [1, 0, 0])},${fmt(s.radius)})`);
    faceIds.push(add(`ADVANCED_FACE('',(${boundIds.map((i) => `#${i}`).join(",")}),#${surfaceId},${face.sense === false ? ".F." : ".T."})`));
  }

  const shell = add(`CLOSED_SHELL('',(${faceIds.map((i) => `#${i}`).join(",")}))`);
  const solid = add(`MANIFOLD_SOLID_BREP('${name.replace(/'/g, "''").replace(/[^\x20-\x7e]/g, "?")}',#${shell})`);
  const lengthUnit = add("LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.)");
  const angleUnit = add("PLANE_ANGLE_UNIT() NAMED_UNIT(*) SI_UNIT($,.RADIAN.)");
  const solidAngleUnit = add("SOLID_ANGLE_UNIT() NAMED_UNIT(*) SI_UNIT($,.STERADIAN.)");
  const uncertainty = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.001),#${lengthUnit},'DISTANCE_ACCURACY_VALUE','Maximum Tolerance')`);
  const context = add(`GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${uncertainty})) GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lengthUnit},#${angleUnit},#${solidAngleUnit})) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY')`);
  const originPlacement = placement([0, 0, 0], [0, 0, 1], [1, 0, 0]);
  const brep = add(`ADVANCED_BREP_SHAPE_REPRESENTATION('${name.replace(/'/g, "''").replace(/[^\x20-\x7e]/g, "?")}',(#${originPlacement},#${solid}),#${context})`);
  const appContext = add("APPLICATION_CONTEXT('mechanical design')");
  const protocol = schema === "AP242"
    ? add(`APPLICATION_PROTOCOL_DEFINITION('international standard','managed model based 3d engineering',2014,#${appContext})`)
    : add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${appContext})`);
  void protocol;
  const product = add(`PRODUCT('${name.replace(/'/g, "''").replace(/[^\x20-\x7e]/g, "?")}','${name.replace(/'/g, "''").replace(/[^\x20-\x7e]/g, "?")}','',(#${appContext}))`);
  const formation = add(`PRODUCT_FORMATION_WITH_SPECIFIED_SOURCE('','',#${product},.MADE.)`);
  const propDef = add(`PROPERTY_DEFINITION('shape','',#${formation})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(#${propDef},#${brep})`);

  const schemaId = schema === "AP242"
    ? "AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }"
    : "AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 }";
  const safeName = name.replace(/'/g, "''").replace(/[^\x20-\x7e]/g, "?");
  const content = [
    "ISO-10303-21;",
    "HEADER;",
    `FILE_DESCRIPTION(('Concord deterministic ${kind} part, exact B-rep, millimetres'),'2;1');`,
    `FILE_NAME('${safeName}.step','',(''),(''),'Concord engineering deterministic export','','');`,
    `FILE_SCHEMA(('${schemaId}'));`,
    "ENDSEC;",
    "DATA;",
    ...entities.map((e, i) => `#${i + 1}=${e};`),
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
  return good({
    kind, schema, filename: `${kind}-part.step`, content,
    contentType: "application/step", units: "mm",
    entityCount: entities.length, faceCount: faces.length, edgeCount: edgeCache.size,
    boundingBoxMm: partBoundingBox(kind, d, profile),
    note: "Exact B-rep solid (planar/cylindrical/spherical faces), not a faceted mesh. Entity subset common to AP214/AP242.",
  });
}

// ── DXF (AutoCAD R12 ASCII cut profile, repo writer pattern AC1009 + $INSUNITS) ──────────────────────────────────────────────
export function partDxf(input = {}) {
  // Schema selects the STEP application protocol; a bogus value is refused
  // here too instead of being silently ignored on the DXF path.
  if (input.schema !== undefined && input.schema !== "AP214" && input.schema !== "AP242") {
    return bad("schema", "schema must be \"AP214\" or \"AP242\" (it selects the STEP protocol; DXF is always AutoCAD R12).");
  }
  const parsed = partDims(input);
  if (parsed.err) return parsed.err;
  const { kind, d, profile, name } = parsed;
  const out = [];
  const pair = (code, value) => { out.push(String(code), String(value)); };
  let entityCount = 0;
  pair(999, `Concord deterministic ${kind} cut profile; units: mm`);
  pair(0, "SECTION"); pair(2, "HEADER");
  pair(9, "$ACADVER"); pair(1, "AC1009");
  pair(9, "$INSUNITS"); pair(70, 4); // 4 = millimetres
  pair(0, "ENDSEC");
  pair(0, "SECTION"); pair(2, "TABLES");
  pair(0, "TABLE"); pair(2, "LAYER"); pair(70, 3);
  for (const [layer, color] of [["CUT", 1], ["CENTER", 3], ["LABEL", 7]]) {
    pair(0, "LAYER"); pair(2, layer); pair(70, 0); pair(62, color); pair(6, "CONTINUOUS");
  }
  pair(0, "ENDTAB"); pair(0, "ENDSEC");
  pair(0, "SECTION"); pair(2, "ENTITIES");
  const polyline = (pts, layer = "CUT") => {
    entityCount += 1 + pts.length; // POLYLINE + its VERTEX entities
    pair(0, "POLYLINE"); pair(8, layer); pair(66, 1); pair(70, 1); // closed
    for (const [x, y] of pts) {
      pair(0, "VERTEX"); pair(8, layer); pair(10, round(x, 6)); pair(20, round(y, 6)); pair(30, 0);
    }
    pair(0, "SEQEND"); pair(8, layer);
  };
  const circle = (r, layer = "CUT") => {
    entityCount++;
    pair(0, "CIRCLE"); pair(8, layer); pair(10, 0); pair(20, 0); pair(30, 0); pair(40, round(r, 6));
  };
  const line = (x1, y1, x2, y2, layer = "CENTER") => {
    entityCount++;
    pair(0, "LINE"); pair(8, layer);
    pair(10, round(x1, 6)); pair(20, round(y1, 6)); pair(30, 0);
    pair(11, round(x2, 6)); pair(21, round(y2, 6)); pair(31, 0);
  };
  const prof = partProfile(kind, d, profile);
  if (prof) polyline(prof);
  if (kind === "rect-tube") {
    const t = d.wallThickness;
    polyline(rectProfile(d.width - 2 * t, d.height - 2 * t));
  }
  if (kind === "cylinder" || kind === "sphere") circle(d.radius);
  if (kind === "tube") { circle(d.radius); circle(d.innerRadius); }
  const bb = partBoundingBox(kind, d, profile);
  const ext = Math.max(bb.x, bb.y) / 2 + 5;
  line(-ext, 0, ext, 0); line(0, -ext, 0, ext);
  entityCount++;
  pair(0, "TEXT"); pair(8, "LABEL");
  pair(10, round(-bb.x / 2, 6)); pair(20, round(-bb.y / 2 - 8, 6)); pair(30, 0);
  pair(40, 4); pair(1, `${name} (${kind}, mm)`.replace(/[^\x20-\x7e]/g, "?"));
  pair(0, "ENDSEC"); pair(0, "EOF"); out.push("");
  return good({
    kind, filename: `${kind}-profile.dxf`, content: out.join("\n"),
    contentType: "application/dxf", units: "mm", entityCount,
    boundingBoxMm: bb,
    note: "AutoCAD R12 ASCII DXF of the 2-D cut profile on layer CUT (mm, $INSUNITS=4), centre lines on CENTER.",
  });
}
