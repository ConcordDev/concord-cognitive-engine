// server/lib/conkay/nlp-design-intent.js
// Deterministic free-text → design intent (mirror of frontend nlp-design-intent.ts).
// Fail closed. No LLM.
//
// A bracket is a cantilever rectangular plate (the horizontal arm) plus a
// vertical leg that is mesh geometry only. Stress, deflection and utilization
// come from the beam-frame solver, checked against Mc/I and PL^3/(3EI).
// Masses (kg, lb, t) become newtons at g = 9.80665. Anything not in the text
// is flagged on `assumed` so a UI can say "assumed" instead of presenting a
// default as the user's number.

import { sectionProperties } from "../compute/engineering-compute.js";
import { runFEA } from "../simulation/fea-solver.js";
import { researchPlan, STATUS, FIELDS } from "./chat/question-policy.js";

/**
 * @typedef {{ location: 'midspan'|'end'|number, forceN: number, direction?: string }} DesignLoad
 * @typedef {{ load: boolean, span: boolean, section: boolean, material: boolean, support: boolean }} AssumedFlags
 * @typedef {{
 *   part: string, spans: number[], loads: DesignLoad[], material: string,
 *   units: string, meshKind: string, support: string, rawText: string,
 *   section: object, assumed: AssumedFlags, assumptions: string[]
 * }} DesignIntent
 */

export const G_N_PER_KG = 9.80665;
export const DEFAULT_LOAD_N = 5000;
export const SUPPORTED_PARTS = Object.freeze([
  "i-beam", "beam", "box", "cylinder", "tube", "sphere", "bracket",
]);

const BRACKET_DEFAULTS = Object.freeze({ length: 0.12, width: 0.08, thickness: 0.008, legHeight: 0.08 });
const I_BEAM_DEFAULTS = Object.freeze({
  flangeWidth: 0.1, height: 0.2, flangeThickness: 0.012, webThickness: 0.008,
});
const SEGMENTS = 8;

const PART_ALIASES = [
  { re: /\bl[\s-]?bracket\b|\bangle\s+bracket\b|\bbracket\b|\bcantilever\s+plate\b/i, part: "bracket", meshKind: "bracket" },
  { re: /\bi[\s-]?beam\b|\bi[\s-]?section\b/i, part: "i-beam", meshKind: "i-beam" },
  { re: /\bw[\s-]?beam\b|\bwide[\s-]?flange\b/i, part: "i-beam", meshKind: "i-beam" },
  { re: /\bcylinder\b|\bpipe\b/i, part: "cylinder", meshKind: "cylinder" },
  { re: /\btube\b|\bhollow\s+section\b/i, part: "tube", meshKind: "tube" },
  { re: /\bsphere\b|\bball\b/i, part: "sphere", meshKind: "sphere" },
  { re: /\bbox\b|\brectangular\b|\bprism\b/i, part: "box", meshKind: "box" },
  { re: /\bbeam\b/i, part: "beam", meshKind: "i-beam" },
];

const MATERIAL_RE = [
  { re: /\bsteel\b|\ba36\b|\ba992\b/i, material: "steel" },
  { re: /\balumin?i?um\b/i, material: "aluminum" },
  { re: /\bconcrete\b|\brc\b/i, material: "concrete" },
  { re: /\bwood\b|\btimber\b/i, material: "wood" },
];

const MATERIAL_PROPS = {
  steel: { E: 200e9, allowable: 250e6, id: "steel-a36" },
  aluminum: { E: 68.9e9, allowable: 276e6, id: "aluminum-6061-t6" },
  wood: { E: 1.2e10, allowable: 40e6, id: null },
  concrete: { E: 30e9, allowable: 30e6, id: "concrete-30mpa" },
  unknown: { E: 200e9, allowable: 250e6, id: "steel-a36" },
};

const LENGTH_RE = /(\d+(?:\.\d+)?)\s*(mm|millimet(?:er|re)s?|cm|centimet(?:er|re)s?|m|metres?|meters?|ft|feet|foot)\b/gi;
const FORCE_RE = /(-?\d+(?:\.\d+)?)\s*(kN|MN|kips|kip|lbf|lbs|lb|pounds?|tonnes?|tons?|kg|N|t)\b/gi;

const PINNED = ["x", "y", "z", "rx", "ry"];
const ROLLER = ["y", "z", "rx", "ry"];
const FIXED = ["x", "y", "z", "rx", "ry", "rz"];

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function toMeters(value, unit) {
  const u = String(unit || "m").toLowerCase();
  if (u === "mm" || u.startsWith("millimet")) return { meters: value / 1000, units: "mm" };
  if (u === "cm" || u.startsWith("centimet")) return { meters: value / 100, units: "mm" };
  if (u === "ft" || u.startsWith("foot") || u.startsWith("feet")) return { meters: value * 0.3048, units: "ft" };
  return { meters: value, units: "m" };
}

/** Masses become weight. kip/kN/N stay forces. lb is weight (lbf). */
export function forceToNewtons(value, unit) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const u = String(unit || "n").toLowerCase();
  if (u === "kn") return n * 1000;
  if (u === "mn") return n * 1e6;
  if (u.startsWith("kip")) return n * 4448.2216;
  if (u === "lbf" || u === "lb" || u === "lbs" || u.startsWith("pound")) return n * 0.45359237 * G_N_PER_KG;
  if (u === "kg") return n * G_N_PER_KG;
  if (u === "t" || u.startsWith("ton")) return n * 1000 * G_N_PER_KG;
  return n;
}

function lengthLabel(raw, index, matchLen, meters = null) {
  // The label belongs to the words touching this number. A 32-character
  // lookbehind let an earlier "diameter" or "thick" steal the next size.
  const before = raw.slice(Math.max(0, index - 40), index).toLowerCase();
  const after = raw.slice(index + matchLen, index + matchLen + 24).toLowerCase();
  const pre = (re) => re.test(before);
  const post = (re) => re.test(after);
  const sep = String.raw`\s*[:=]?\s*$`;
  // "100 mm flange width 10 mm flange thickness": the first label is the
  // previous dimension's post-label, not this number's pre-label.
  const prevDimLabel = /\d\s*(?:mm|cm|m|ft)\s+(?:flange\s+width|flange\s+thickness|web\s+thickness)\s*[:=]?\s*$/.test(before);
  if (!prevDimLabel) {
    if (pre(new RegExp(`flange\\s+thickness${sep}|t_?f${sep}`))) return "flangeThickness";
    if (pre(new RegExp(`web\\s+thickness${sep}|t_?w${sep}`))) return "webThickness";
    if (pre(new RegExp(`flange\\s+width${sep}|b_?f${sep}`))) return "flangeWidth";
  }
  if (post(/^\s*flange\s+width\b/)) return "flangeWidth";
  if (post(/^\s*flange\s+thickness\b/)) return "flangeThickness";
  if (post(/^\s*web\s+thickness\b/)) return "webThickness";
  // I-section words that follow the size: "9 mm web", "150 mm wide
  // flanges", and "flanges 15 mm thick" (the thickness of the flanges
  // just named, not a plate thickness).
  if (post(/^\s*web\b/)) return "webThickness";
  if (post(/^\s*(?:wide\s+)?flanges?\b/)) return "flangeWidth";
  if (/\bflanges?\s*$/.test(before) && post(/^\s*(?:thick|thickness)\b/)) return "flangeThickness";
  // Hollow-tube labels before generic diameter/radius/thickness: "wall
  // thickness" would otherwise be read as plate thickness, and "inner
  // radius" as radius. Labels sit before or after the number ("OD 90 mm",
  // "90 mm OD").
  const prevTubeLabel = /\d\s*(?:mm|cm|m|ft)\s+(?:outer\s+diameter|inner\s+diameter|inner\s+radius|wall(?:\s+thickness)?|walls|o\.d\.?|i\.d\.?|od|id|diameter|dia)\s*[:=]?\s*$/.test(before);
  if (!prevTubeLabel) {
    if (pre(new RegExp(`\\b(?:outer\\s+diameter|o\\.d\\.?|od)${sep}`))) return "outerDiameter";
    if (pre(new RegExp(`\\b(?:inner\\s+diameter|i\\.d\\.?|id)${sep}`))) return "innerDiameter";
    if (pre(new RegExp(`\\binner\\s+radius${sep}`))) return "innerRadius";
    if (pre(new RegExp(`\\b(?:wall(?:\\s+thickness)?|walls)${sep}`))) return "wall";
  }
  if (post(/^\s*(?:outer\s+diameter|o\.d\.?|od)\b/)) return "outerDiameter";
  if (post(/^\s*(?:inner\s+diameter|i\.d\.?|id)\b/)) return "innerDiameter";
  if (post(/^\s*inner\s+radius\b/)) return "innerRadius";
  if (post(/^\s*(?:wall(?:\s+thickness)?|walls)\b/)) return "wall";
  if (pre(new RegExp(`\\b(?:diameter|dia)${sep}`)) || post(/^\s*(?:diameter|dia)\b/)) return "diameter";
  if (pre(new RegExp(`\\b(?:radius|rad)${sep}`)) || post(/^\s*(?:radius|rad)\b/)) return "radius";
  if (pre(new RegExp(`\\bleg(?:\\s+height)?${sep}`))) return "legHeight";
  // "60 mm wide 120 mm long": "wide" is the previous dimension's post-label,
  // not this number's pre-label. When a dimension+unit directly precedes
  // the label word, the label belongs to that dimension.
  const prevPostLabel = /\d\s*(?:mm|cm|m|ft)\s+(?:wide|width|thick|thickness|deep|tall|long|span|length|arm)\s*[:=]?\s*$/.test(before);
  if (!prevPostLabel) {
    if (pre(new RegExp(`\\b(?:plate\\s+)?(?:thickness|thick)${sep}`))) return "thickness";
    if (pre(new RegExp(`\\b(?:width|wide)${sep}`))) return "width";
    if (pre(new RegExp(`\\b(?:depth|height|deep|tall)${sep}`))) return "height";
    if (pre(new RegExp(`\\b(?:arm|span|length|long)${sep}`))) return "span";
  }
  if (post(/^\s*(?:thick|thickness)\b/)) return "thickness";
  if (post(/^\s*(?:wide|width)\b/)) return "width";
  if (post(/^\s*(?:deep|tall|depth|height)\b/)) return "height";
  if (post(/^\s*(?:span|long|length|arm)\b/)) return "span";
  // "6 mm plate" / "6 mm steel bracket": a small size naming the plate itself
  // is its thickness, never the span.
  if (meters != null && meters <= 0.05 && post(/^\s*(?:plate|steel|alumin?i?um)\b/)) return "thickness";
  return null;
}

function materialProps(material) {
  return MATERIAL_PROPS[material] || MATERIAL_PROPS.unknown;
}

function resolveSupport(part, parsed) {
  if (parsed) return { support: parsed, assumed: false, source: "text" };
  if (part === "bracket") return { support: "cantilever", assumed: false, source: "part" };
  return { support: "simply-supported", assumed: true, source: "default" };
}

function deriveSection(part, meshKind, dims, span) {
  const notes = [];
  const take = (key, fallback, label) => {
    if (dims[key] != null) return dims[key];
    notes.push(label);
    return fallback;
  };
  if (part === "bracket") {
    const width = take("width", BRACKET_DEFAULTS.width, "width 80 mm");
    const thickness = take("thickness", BRACKET_DEFAULTS.thickness, "thickness 8 mm");
    const legHeight = take("legHeight", BRACKET_DEFAULTS.legHeight, "leg height 80 mm");
    const sec = sectionProperties("box", { width, height: thickness });
    return {
      assumed: notes.length > 0,
      note: notes.length ? `Section assumed: ${notes.join(", ")}.` : null,
      section: {
        kind: "plate", width, thickness, legHeight, length: span,
        area: sec.area, momentI: sec.Ix, Iy: sec.Iy, depthIn: thickness,
      },
    };
  }
  if (meshKind === "i-beam") {
    const flangeWidth = take("flangeWidth", I_BEAM_DEFAULTS.flangeWidth, "flange width 100 mm");
    const height = take("height", I_BEAM_DEFAULTS.height, "depth 200 mm");
    const flangeThickness = take("flangeThickness", I_BEAM_DEFAULTS.flangeThickness, "flange thickness 12 mm");
    const webThickness = take("webThickness", I_BEAM_DEFAULTS.webThickness, "web thickness 8 mm");
    const sec = sectionProperties("i-beam", { flangeWidth, height, flangeThickness, webThickness });
    return {
      assumed: notes.length > 0,
      note: notes.length ? `Section assumed: ${notes.join(", ")}.` : null,
      section: {
        kind: "i-beam", flangeWidth, height, flangeThickness, webThickness, length: span,
        area: sec.area, momentI: sec.Ix, Iy: sec.Iy, depthIn: height,
      },
    };
  }
  if (meshKind === "cylinder" || meshKind === "sphere") {
    const radius = take("radius", meshKind === "sphere" ? Math.min(Math.max(span / 2, 0.05), 5) : 0.08, meshKind === "sphere" ? `radius ${round6(span / 2)} m screened as a solid bar` : "radius 80 mm");
    const sec = sectionProperties("cylinder", { radius });
    const noteExtra = meshKind === "sphere" ? " Sphere is screened as a solid round bar, not a shell." : "";
    const assumedSection = meshKind === "sphere" || notes.length > 0;
    return {
      assumed: assumedSection,
      note: assumedSection ? `Section assumed: ${notes.join(", ") || "solid bar"}.${noteExtra}` : null,
      section: {
        kind: "cylinder", radius, length: meshKind === "sphere" ? radius * 2 : span,
        area: sec.area, momentI: sec.Ix, Iy: sec.Iy, depthIn: radius * 2,
      },
    };
  }
  if (meshKind === "tube") {
    const radius = take("radius", 0.08, "outer radius 80 mm");
    let innerRadius;
    if (dims.innerRadius != null) innerRadius = dims.innerRadius;
    else if (dims.wall != null) innerRadius = round6(radius - dims.wall);
    else innerRadius = take("innerRadius", Math.min(0.06, radius * 0.75), "inner radius 60 mm");
    const sec = sectionProperties("tube", { radius, innerRadius });
    return {
      assumed: notes.length > 0,
      note: notes.length ? `Section assumed: ${notes.join(", ")}.` : null,
      section: {
        kind: "tube", radius, innerRadius, length: span,
        area: sec.area, momentI: sec.Ix, Iy: sec.Iy, depthIn: radius * 2,
      },
    };
  }
  const width = take("width", 0.2, "width 200 mm");
  const height = take("height", 0.2, "height 200 mm");
  const sec = sectionProperties("box", { width, height });
  return {
    assumed: notes.length > 0,
    note: notes.length ? `Section assumed: ${notes.join(", ")}.` : null,
    section: {
      kind: "box", width, height, length: span,
      area: sec.area, momentI: sec.Ix, Iy: sec.Iy, depthIn: height,
    },
  };
}


const DIM_LABEL = { span: "span/length", width: "width", thickness: "thickness", height: "depth/height", legHeight: "leg height", flangeWidth: "flange width", flangeThickness: "flange thickness", webThickness: "web thickness", radius: "radius", diameter: "diameter", outerDiameter: "outer diameter", innerDiameter: "inner diameter", innerRadius: "inner radius", wall: "wall" };
const fmtMm = (m) => `${Math.round(m * 1000 * 1000) / 1000} mm`;
function contradiction(conflicts) {
  return {
    ok: false, code: "contradictory_spec", conflicts,
    error: `contradictory specification — ${conflicts.join("; ")}. Nothing was solved and no load or material was invented to fill the gap; restate it with one value per field.`,
  };
}

/**
 * Hole phrases are masked out of the dimension scan (a hole diameter is not
 * the span, and not the part radius) and returned as stated hole data.
 */
function extractHoles(raw) {
  let masked = raw;
  const holes = { count: null, diameterM: null, edgeDistanceM: null, toleranceM: null };
  const conflicts = [];
  const blank = (m) => { masked = masked.slice(0, m.index) + " ".repeat(m[0].length) + masked.slice(m.index + m[0].length); };
  const setDia = (meters, text) => {
    if (holes.diameterM != null && Math.abs(holes.diameterM - meters) > 1e-9) {
      conflicts.push(`hole diameter stated as both ${fmtMm(holes.diameterM)} and ${fmtMm(meters)} ("${text.trim()}")`);
    } else holes.diameterM = meters;
  };
  const diaRe = /(?:(\d+)\s*(?:x\s*)?)?(?:holes?|bolt\s+holes?)\b[^,;]{0,24}?(?:dia(?:meter)?|ø|⌀)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m)\b|(?:dia(?:meter)?|ø|⌀)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m)\b[^,;]{0,16}?\bholes?\b|(\d+(?:\.\d+)?)\s*(mm|cm|m)\s+(?:dia(?:meter)?\s+)?holes?\b|holes?\b[^,;]{0,12}?(\d+(?:\.\d+)?)\s*(mm|cm|m)\s+dia(?:meter)?\b/gi;
  for (const m of [...masked.matchAll(diaRe)]) {
    if (m[1]) holes.count = Number(m[1]);
    const v = Number(m[2] ?? m[4] ?? m[6] ?? m[8]);
    const u = m[3] ?? m[5] ?? m[7] ?? m[9];
    if (Number.isFinite(v)) setDia(toMeters(v, u).meters, m[0]);
    blank(m);
  }
  const countM = masked.match(/\b(\d+)\s+(?:bolt\s+)?holes?\b/i);
  if (countM && holes.count == null) holes.count = Number(countM[1]);
  const edgeM = masked.match(/\bedge\s+distance\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m)\b/i);
  if (edgeM) { holes.edgeDistanceM = toMeters(Number(edgeM[1]), edgeM[2]).meters; blank(edgeM); }
  const tolM = masked.match(/\b(?:hole\s+)?tolerance\s*[:=]?\s*(?:±|\+-|\+\/-)?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m)\b/i);
  if (tolM) { holes.toleranceM = toMeters(Number(tolM[1]), tolM[2]).meters; blank(tolM); }
  const stated = holes.diameterM != null || holes.count != null;
  return { masked, holes: stated ? holes : null, conflicts };
}

/**
 * "120x60x6 mm" / "60 mm x 6 mm plate" dimension groups. Three numbers are
 * length × width × thickness; two are width × thickness when the smaller is
 * plate-thin (<= 25 mm and at most a third of the larger), else length × width.
 * Groups are masked so the plain length scan cannot re-read them as spans.
 */
function extractDimGroups(raw, part) {
  let masked = raw;
  const found = []; // {label, meters, text}
  const unit = String.raw`(mm|millimet(?:er|re)s?|cm|centimet(?:er|re)s?|m|metres?|meters?)`;
  const num = String.raw`(\d+(?:\.\d+)?)`;
  const re = new RegExp(`${num}\\s*${unit}?\\s*[x×]\\s*${num}\\s*${unit}?(?:\\s*[x×]\\s*${num}\\s*${unit}?)?`, "gi");
  for (const m of [...masked.matchAll(re)]) {
    const vals = [m[1], m[3], m[5]].filter((v) => v != null).map(Number);
    const units = [m[2], m[4], m[6]];
    const trailing = units.filter(Boolean).at(-1);
    if (!trailing) continue; // unitless NxN is ambiguous; leave it unparsed rather than guess mm
    const meters = vals.map((v, i) => toMeters(v, units[i] || trailing).meters);
    if (meters.some((v) => !(v > 0 && v < 500))) continue;
    let labels;
    // "100 × 12 mm flanges": an I-section's flange width × thickness, not
    // a span × width.
    const groupTail = raw.slice(m.index + m[0].length, m.index + m[0].length + 16).toLowerCase();
    if (meters.length === 2 && /^\s*flanges?\b/.test(groupTail)) labels = ["flangeWidth", "flangeThickness"];
    else if (meters.length === 3) labels = ["span", "width", "thickness"];
    else if (part === "bracket" && Math.min(...meters) <= 0.025 && Math.min(...meters) * 3 <= Math.max(...meters)) {
      labels = meters[0] >= meters[1] ? ["width", "thickness"] : ["thickness", "width"];
    } else labels = ["span", "width"];
    meters.forEach((v, i) => found.push({ label: labels[i], meters: round6(v), text: m[0].trim() }));
    masked = masked.slice(0, m.index) + " ".repeat(m[0].length) + masked.slice(m.index + m[0].length);
  }
  return { masked, found };
}

export function parseDesignIntent(text) {
  if (typeof text !== "string" || !text.trim()) {
    return { ok: false, error: "empty design text", code: "empty" };
  }
  const raw = text.trim();
  const lower = raw.toLowerCase();

  let part = null;
  let meshKind = null;
  for (const a of PART_ALIASES) {
    if (a.re.test(lower)) {
      part = a.part;
      meshKind = a.meshKind;
      break;
    }
  }
  if (!part || !meshKind) {
    // "90 mm OD, 3 mm wall, 250 mm length" names a hollow tube by its
    // sizes even when the word "tube" is missing.
    if (/\b(?:od|id|o\.d\.?|i\.d\.?|outer\s+diameter|inner\s+diameter)\b/i.test(raw)
        || (/\bwalls?(?:\s+thickness)?\b/i.test(raw) && /\b(?:tube|pipe|hollow)\b/i.test(raw))) {
      part = "tube";
      meshKind = "tube";
    } else {
      return {
        ok: false,
        error: `unsupported part — recognised parts: ${SUPPORTED_PARTS.join(", ")}`,
        code: "unsupported_part",
        supportedParts: [...SUPPORTED_PARTS],
      };
    }
  }

  // Stated dimensions are tracked per field: the same field stated twice
  // with different values is a contradiction, refused by name — never
  // silently overwritten by the later number, and never papered over with
  // an invented load/material.
  const dims = {};
  const spans = [];
  const statedDims = {}; // label -> meters (first stated value)
  const conflicts = [];
  let units = "m";
  const holeInfo = extractHoles(raw);
  conflicts.push(...holeInfo.conflicts);
  const groupInfo = extractDimGroups(holeInfo.masked, part);
  const scanText = groupInfo.masked;
  const recordDim = (label, v, text) => {
    if (statedDims[label] != null && Math.abs(statedDims[label] - v) > Math.max(1e-9, statedDims[label] * 0.001)) {
      conflicts.push(`${DIM_LABEL[label] || label} stated as both ${fmtMm(statedDims[label])} and ${fmtMm(v)} ("${text.trim()}")`);
      return;
    }
    statedDims[label] = v;
    if (label === "span") { if (!spans.includes(v)) spans.push(v); }
    else if (label === "diameter" || label === "outerDiameter") {
      const radius = round6(v / 2);
      if (dims.radius != null && Math.abs(dims.radius - radius) > Math.max(1e-9, dims.radius * 0.001)) {
        conflicts.push(`outer radius stated as both ${fmtMm(dims.radius)} and ${fmtMm(radius)} ("${text.trim()}")`);
        return;
      }
      dims.radius = radius;
    } else if (label === "innerDiameter") {
      const innerRadius = round6(v / 2);
      if (dims.innerRadius != null && Math.abs(dims.innerRadius - innerRadius) > Math.max(1e-9, dims.innerRadius * 0.001)) {
        conflicts.push(`inner radius stated as both ${fmtMm(dims.innerRadius)} and ${fmtMm(innerRadius)} ("${text.trim()}")`);
        return;
      }
      dims.innerRadius = innerRadius;
    } else if (label === "innerRadius") {
      if (dims.innerRadius != null && Math.abs(dims.innerRadius - v) > Math.max(1e-9, dims.innerRadius * 0.001)) {
        conflicts.push(`inner radius stated as both ${fmtMm(dims.innerRadius)} and ${fmtMm(v)} ("${text.trim()}")`);
        return;
      }
      dims.innerRadius = v;
    } else dims[label] = v;
  };
  for (const g of groupInfo.found) recordDim(g.label, g.meters, g.text);
  for (const sm of scanText.matchAll(LENGTH_RE)) {
    const { meters, units: u } = toMeters(Number(sm[1]), sm[2]);
    if (!(meters > 0 && meters < 500)) continue;
    const label = lengthLabel(scanText, sm.index, sm[0].length, meters);
    const v = round6(meters);
    if (label === "span" || !label) units = u;
    // An unlabelled length is the span only when no span is stated yet;
    // a second unlabelled length that disagrees is a contradiction, and
    // one that agrees is a repeat.
    recordDim(label || "span", v, sm[0]);
  }
  if (conflicts.length) return contradiction(conflicts);
  if (meshKind === "tube") {
    if (dims.wall != null && dims.radius != null && !(dims.wall < dims.radius)) {
      return {
        ok: false, code: "impossible_geometry",
        error: `wall ${fmtMm(dims.wall)} is not thinner than the outer radius ${fmtMm(dims.radius)}; a hollow tube needs innerRadius = radius − wall > 0.`,
      };
    }
    if (dims.wall != null && dims.radius != null && dims.innerRadius != null) {
      const fromWall = round6(dims.radius - dims.wall);
      if (Math.abs(fromWall - dims.innerRadius) > Math.max(1e-9, dims.innerRadius * 0.001)) {
        return contradiction([`inner radius ${fmtMm(dims.innerRadius)} disagrees with outer radius ${fmtMm(dims.radius)} minus wall ${fmtMm(dims.wall)}`]);
      }
    }
    if (dims.innerRadius != null && dims.radius != null && !(dims.innerRadius < dims.radius)) {
      return {
        ok: false, code: "impossible_geometry",
        error: `inner radius ${fmtMm(dims.innerRadius)} is not smaller than the outer radius ${fmtMm(dims.radius)}.`,
      };
    }
    if (dims.wall != null && dims.radius == null) {
      const assumedRadius = 0.08;
      if (!(dims.wall < assumedRadius)) {
        return {
          ok: false, code: "impossible_geometry",
          error: `wall ${fmtMm(dims.wall)} is not thinner than the assumed outer radius ${fmtMm(assumedRadius)}; state the OD or outer diameter.`,
        };
      }
    }
  }
  // A bare number ("span 3") carries no unit: 3 mm and 3 m differ by 1000x,
  // so it is refused as ambiguous rather than silently read as metres.
  if (!spans.length) {
    const bare = lower.match(/\b(?:span|length|arm)\s*[:=]?\s*(\d+(?:\.\d+)?)\b(?!\s*(?:mm|cm|m|ft|feet|foot|metres?|meters?)\b)/);
    if (bare) {
      return {
        ok: false, code: "ambiguous_unit",
        error: `"${bare[0].trim()}" has no unit — ${bare[1]} mm and ${bare[1]} m are different designs. State the unit (e.g. "span ${bare[1]} m" or "span ${bare[1]} mm").`,
      };
    }
  }
  // Extreme stated dimensions are refused, not solved into a PASS.
  for (const [label, v] of Object.entries(statedDims)) {
    if (v < 0.0001 || v > 50) {
      return { ok: false, code: "absurd_dimension", error: `${DIM_LABEL[label] || label} ${fmtMm(v)} is outside the sane range for this solver (0.1 mm to 50 m); check the unit and restate it.` };
    }
  }

  const assumptions = [];
  const assumed = { load: false, span: false, section: false, material: false, support: false };

  if (!spans.length) {
    if (part !== "bracket") {
      return { ok: false, error: 'no span/length found (e.g. "6m")', code: "no_span" };
    }
    spans.push(BRACKET_DEFAULTS.length);
    assumed.span = true;
    assumptions.push("Span assumed 0.12 m (no length was given).");
  }

  // Material: two different stated materials contradict; an explicitly
  // named material we do not know refuses with near matches; none stated
  // defaults only as a labelled assumption (materialAssumed in the summary).
  const statedMaterials = [...new Set(MATERIAL_RE.filter((m) => m.re.test(lower)).map((m) => m.material))];
  const reinforcedConcrete = /\bsteel[\s-]?reinforced\s+concrete\b|\breinforced\s+concrete\b/i.test(lower);
  if (statedMaterials.length > 1 && !reinforcedConcrete) {
    return contradiction([`material stated as both ${statedMaterials.join(" and ")}`]);
  }
  let material = reinforcedConcrete ? "concrete" : (statedMaterials[0] || "unknown");
  if (material === "unknown") {
    const named = lower.match(/\b(?:made\s+(?:of|from)|material\s*[:=])\s+([a-z][a-z0-9-]{2,30})\b/);
    if (named && !/^(a|the|an)$/.test(named[1])) {
      return {
        ok: false, code: "unknown_material",
        error: `unknown material: ${named[1]}. Near matches: steel (ASTM A36), aluminum (6061-T6), concrete (30 MPa), wood. Name one of those; nothing was substituted.`,
      };
    }
    assumed.material = true;
    assumptions.push("Material assumed ASTM A36 steel (none was stated).");
  } else if (material === "wood") {
    assumptions.push("Wood allowable stress assumed 40 MPa (no grade was given).");
  } else if (material === "concrete") {
    assumptions.push("Concrete allowable stress assumed 30 MPa (screening, no mix was given).");
  }

  const supportHits = [
    /\bsimply[\s-]?supported\b|\bsimple\s+support|\bpinned[\s-]?(?:pinned|roller)?\b/i.test(lower) && "simply-supported",
    /\bcantilever\b/i.test(lower) && "cantilever",
    /\bfixed[\s-]?fixed\b|\bfixed\s+ends?\b|\bfixed\s+at\s+both\b/i.test(lower) && "fixed",
  ].filter(Boolean);
  if (new Set(supportHits).size > 1) {
    return contradiction([`support stated as both ${[...new Set(supportHits)].join(" and ")}`]);
  }
  const parsedSupport = supportHits[0];
  const supportInfo = resolveSupport(part, parsedSupport);
  assumed.support = supportInfo.assumed;
  if (supportInfo.assumed) {
    assumptions.push("Support assumed simply supported (pinned + roller). The text did not say how it is held.");
  }

  // A load per unit length ("10 kN/m", "UDL", "distributed", "per metre") is NOT a point load: FORCE_RE would read the
  // "10 kN" of "10 kN/m" as a 10 kN point load and silently drop the span. The beam solver here takes point loads only,
  // so a distributed or mixed description stops with a question instead of a wrong number.
  const udlRate = /\d\s*(?:kN|MN|N|kips?|lbf|lbs?|pounds?)\s*(?:\/|per)\s*(?:m|meters?|metres?|ft|feet|foot)\b/i.test(raw);
  const udlWord = /\b(?:uniform(?:ly)?(?:\s+distributed)?|distributed|udl|spread\s+(?:evenly|uniformly))\b/i.test(raw);
  if (udlRate || udlWord) {
    const pointWord = /\b(?:point\s+load|concentrated|at\s+(?:the\s+)?(?:mid-?span|mid-?point|center|centre|tip|free\s+end)|tip\s+load)\b/i.test(raw);
    return {
      ok: false, code: pointWord ? "ambiguous_load" : "distributed_load_unsupported",
      error: pointWord
        ? "the text describes both a point load and a distributed load; say which one (or both, as separate loads with their positions)"
        : "a distributed load (kN/m, UDL) is not a point load; this solver takes point loads only, so it stops rather than treat 10 kN/m as 10 kN. Give a point load with its position, or use the closed-form beam calculator for a UDL with E and I",
    };
  }
  const loads = [];
  for (const fm of raw.matchAll(FORCE_RE)) {
    const forceN = forceToNewtons(fm[1], fm[2]);
    if (forceN == null || forceN === 0) continue;
    const window = raw.slice(Math.max(0, fm.index - 24), fm.index + fm[0].length + 24).toLowerCase();
    let location = null;
    if (/\bmid[\s-]?span\b|\bcenter\b|\bcentre\b|\bmiddle\b/.test(window)) location = "midspan";
    else if (/\bend\b|\btip\b/.test(window)) location = "end";
    loads.push({
      location: location || (supportInfo.support === "cantilever" ? "end" : "midspan"),
      forceN: -Math.abs(forceN),
      direction: "Fy",
    });
  }
  // This solver carries one point load. Two different stated loads are not
  // silently reduced to the first.
  const distinctLoads = [...new Set(loads.map((l) => Math.round(Math.abs(l.forceN))))];
  if (distinctLoads.length > 1) {
    return contradiction([`load stated as both ${distinctLoads.map((n) => `${n} N`).join(" and ")}; this solver takes one point load`]);
  }
  if (!loads.length) {
    assumed.load = true;
    assumptions.push("Load assumed 5 kN downward (no force was given).");
  }

  const sectionInfo = deriveSection(part, meshKind, dims, spans[0]);
  assumed.section = sectionInfo.assumed;
  if (sectionInfo.note) assumptions.push(sectionInfo.note);

  // Impossible geometry against the dimensions actually used (stated, or
  // the labelled default where unstated) is refused, not solved.
  const sec = sectionInfo.section;
  const geoConflicts = [];
  if (holeInfo.holes?.diameterM != null) {
    const widthM = sec.width ?? sec.flangeWidth ?? null;
    if (widthM != null && holeInfo.holes.diameterM >= widthM) {
      geoConflicts.push(`hole diameter ${fmtMm(holeInfo.holes.diameterM)} does not fit the ${fmtMm(widthM)} width${statedDims.width == null && statedDims.flangeWidth == null ? " (width itself was assumed — state a width the hole fits)" : ""}`);
    }
    if (holeInfo.holes.edgeDistanceM != null && holeInfo.holes.edgeDistanceM < holeInfo.holes.diameterM / 2) {
      geoConflicts.push(`edge distance ${fmtMm(holeInfo.holes.edgeDistanceM)} is less than the hole radius ${fmtMm(holeInfo.holes.diameterM / 2)} — the hole breaks out of the edge`);
    }
  }
  if (sec.kind === "i-beam") {
    if (2 * sec.flangeThickness >= sec.height) geoConflicts.push(`flange thickness ${fmtMm(sec.flangeThickness)} x2 meets or exceeds the ${fmtMm(sec.height)} depth`);
    if (sec.webThickness >= sec.flangeWidth) geoConflicts.push(`web thickness ${fmtMm(sec.webThickness)} meets or exceeds the flange width ${fmtMm(sec.flangeWidth)}`);
    if (spans[0] < sec.height) geoConflicts.push(`span ${fmtMm(spans[0])} is shorter than the section depth ${fmtMm(sec.height)} — that is not a beam span (check for a mm/m unit slip)`);
  }
  if (sec.kind === "plate" && spans[0] < sec.thickness) {
    geoConflicts.push(`arm/span ${fmtMm(spans[0])} is shorter than the plate thickness ${fmtMm(sec.thickness)} (check for a mm/m unit slip)`);
  }
  if (geoConflicts.length) return contradiction(geoConflicts);

  // A stated safety factor ("safety factor of 2", "FoS 1.5", "SF=3") is a
  // requirement, not a default: it is checked as pass/fail with margin in
  // safetyCheck(). Without one, the check runs against yield (SF 1) and says so.
  const sfInfo = parseSafetyFactor(raw);
  if (sfInfo.note) assumptions.push(sfInfo.note);
  if (sfInfo.value == null) {
    assumptions.push("No safety factor stated: stresses are checked against yield only (SF 1). Say e.g. \"safety factor of 2\" to require one.");
  }

  // The fallbacks above have no cited source. Each one used is listed here as an uncited default, with the
  // question the chat parser asks instead (lib/conkay/chat/brief-parser.js never applies them).
  const uncitedDefaults = [
    assumed.load && { field: "load", value: -DEFAULT_LOAD_N, unit: "N", status: "uncited default", ask: "What load does it carry, and where?" },
    assumed.span && { field: "span", value: spans[0], unit: "m", status: "uncited default", ask: "How long is it?" },
    assumed.material && { field: "material", value: "steel-a36", status: "uncited default", ask: "What material?" },
    assumed.support && { field: "support", value: supportInfo.support, status: "uncited default", ask: "How is it supported?" },
    assumed.section && { field: "section", value: sectionInfo.note, status: "uncited default", ask: null },
  ].filter(Boolean);

  return {
    ok: true,
    intent: {
      part, spans, loads, material, units, meshKind,
      support: supportInfo.support,
      rawText: raw,
      section: sectionInfo.section,
      assumed,
      assumptions,
      uncitedDefaults,
      safetyFactor: sfInfo.value,
      safetyFactorSource: sfInfo.source,
      holes: holeInfo.holes,
      stated: {
        spanM: statedDims.span ?? null,
        widthM: statedDims.width ?? null,
        thicknessM: statedDims.thickness ?? null,
        heightM: statedDims.height ?? null,
        legHeightM: statedDims.legHeight ?? null,
        flangeWidthM: statedDims.flangeWidth ?? null,
        flangeThicknessM: statedDims.flangeThickness ?? null,
        webThicknessM: statedDims.webThickness ?? null,
        material: material === "unknown" ? null : material,
        support: parsedSupport ?? null,
        loadN: loads.length ? Math.abs(loads[0].forceN) : null,
      },
    },
  };
}

export function intentToPartMeshParams(intent) {
  const s = intent.section || {};
  const length = s.length || intent.spans?.[0] || 1;
  if (intent.part === "bracket" || intent.meshKind === "bracket") {
    return {
      kind: "bracket",
      params: {
        length,
        width: s.width ?? BRACKET_DEFAULTS.width,
        thickness: s.thickness ?? BRACKET_DEFAULTS.thickness,
        legHeight: s.legHeight ?? BRACKET_DEFAULTS.legHeight,
      },
    };
  }
  const clamped = Math.min(Math.max(length, 0.2), 20);
  if (intent.meshKind === "i-beam") {
    return {
      kind: "i-beam",
      params: {
        flangeWidth: s.flangeWidth ?? I_BEAM_DEFAULTS.flangeWidth,
        height: s.height ?? I_BEAM_DEFAULTS.height,
        flangeThickness: s.flangeThickness ?? I_BEAM_DEFAULTS.flangeThickness,
        webThickness: s.webThickness ?? I_BEAM_DEFAULTS.webThickness,
        length: clamped,
      },
    };
  }
  if (intent.meshKind === "cylinder" || intent.meshKind === "tube") {
    return { kind: intent.meshKind, params: { radius: s.radius ?? 0.08, length: clamped } };
  }
  if (intent.meshKind === "sphere") {
    return { kind: "sphere", params: { radius: s.radius ?? Math.min(Math.max(length / 2, 0.05), 5) } };
  }
  return {
    kind: "box",
    params: { width: s.width ?? 0.2, height: s.height ?? 0.2, length: clamped },
  };
}

function loadPlacement(support, loads) {
  const atMid = (loads || []).some((l) => l.location === "midspan");
  const atEnd = (loads || []).some((l) => l.location === "end");
  if (support === "cantilever") {
    if (atMid && !atEnd) return { at: "mid", formula: "cantilever-mid" };
    return { at: "tip", formula: "cantilever-tip" };
  }
  if (atEnd && !atMid) return { at: "tip", formula: "end" };
  return { at: "mid", formula: support === "fixed" ? "fixed-mid" : "simple-mid" };
}

/**
 * Beam-frame model. Section A/I come from the parsed (or flagged-default)
 * geometry. Supports follow the parsed condition: pinned+roller, cantilever
 * root, or fixed-fixed. Eight segments so a node sits on the load.
 */
export function intentToFeaModel(intent) {
  const L = intent.spans?.[0] ?? intent.section?.length ?? 1;
  const support = intent.support || (intent.part === "bracket" ? "cantilever" : "simply-supported");
  const placement = loadPlacement(support, intent.loads);
  const signed = intent.loads?.find((l) => (placement.at === "tip" ? l.location === "end" : l.location === "midspan"))?.forceN
    ?? intent.loads?.[0]?.forceN
    ?? -DEFAULT_LOAD_N;
  const props = materialProps(intent.material);
  const sec = intent.section || {};
  const area = sec.area;
  const momentI = sec.momentI;
  const Iy = sec.Iy ?? momentI;
  const depthIn = sec.depthIn;
  const n = SEGMENTS;
  const nodes = Array.from({ length: n + 1 }, (_, i) => ({
    id: `N${i}`, x: round6((L * i) / n), y: 0, z: 0,
  }));
  const member = {
    area, momentI, Iy, elasticModulus: props.E, allowableStress: props.allowable, depthIn,
  };
  const members = Array.from({ length: n }, (_, i) => ({
    id: `M${i + 1}`, nodeI: `N${i}`, nodeJ: `N${i + 1}`, ...member,
  }));
  const loadIndex = placement.at === "tip" ? n : n / 2;
  let supports;
  if (support === "cantilever") supports = [{ nodeId: "N0", fixedDOF: FIXED }];
  else if (support === "fixed") supports = [{ nodeId: "N0", fixedDOF: FIXED }, { nodeId: `N${n}`, fixedDOF: FIXED }];
  else supports = [{ nodeId: "N0", fixedDOF: PINNED }, { nodeId: `N${n}`, fixedDOF: ROLLER }];
  return {
    nodes,
    members,
    loads: [{ nodeId: `N${loadIndex}`, Fy: signed }],
    supports,
    placement: placement.formula,
  };
}

/** Closed-form check for the three textbook cases. Other placements are FEA-only. */
const SF_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const SF_NUM = "(\\d+(?:\\.\\d+)?|one|two|three|four|five|six)";
const SF_PATTERNS = [
  new RegExp(`\\b(?:safety\\s+factor|factor\\s+of\\s+safety|fo?s|sf)\\s*(?:of|=|:|is|at|>=|≥)?\\s*(?:at\\s+least\\s+)?${SF_NUM}\\b`, "i"),
  new RegExp(`\\b${SF_NUM}\\s*(?:x|×)?\\s*(?:safety\\s+factor|factor\\s+of\\s+safety)\\b`, "i"),
];

/**
 * Read a stated safety factor from design text. Same phrasings as
 * lib/conkay/chat/brief-parser.js readSafetyFactor, plus "SF ≥ 2",
 * "a 2x safety factor" and small number words ("safety factor of two").
 * Returns { value: number|null, source: string|null, note: string|null }.
 */
export function parseSafetyFactor(text) {
  const t = String(text || "");
  for (const re of SF_PATTERNS) {
    const m = t.match(re);
    if (!m) continue;
    const word = String(m[1]).toLowerCase();
    const value = SF_WORDS[word] ?? Number(word);
    if (!Number.isFinite(value) || value < 1 || value > 20) {
      return { value: null, source: null, note: `Ignored safety factor "${m[0].trim()}": it must be between 1 and 20.` };
    }
    return { value, source: `"${m[0].trim()}"`, note: null };
  }
  return { value: null, source: null, note: null };
}

/**
 * Pass/fail against the required safety factor, with margin.
 * achieved SF = yield / max stress (the hand check and the FEA each give
 * one; the lower governs). margin = achieved / required − 1.
 */
export function safetyCheck(intent, hand, fea) {
  const stated = Number.isFinite(intent?.safetyFactor) ? intent.safetyFactor : null;
  const required = stated ?? 1;
  const yieldPa = hand?.allowablePa ?? materialProps(intent?.material).allowable;
  const sfOf = (stress) => (Number.isFinite(stress) && stress > 0 ? yieldPa / stress : null);
  const handSF = hand?.applicable ? sfOf(hand.maxStressPa) : null;
  const feaSF = fea?.ok ? sfOf(fea.maxStressPa) : null;
  const candidates = [
    handSF != null && { by: "hand", sf: handSF },
    feaSF != null && { by: "fea", sf: feaSF },
  ].filter(Boolean);
  const round = (x, d = 3) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);
  if (!candidates.length) {
    return {
      requiredSafetyFactor: required, stated: stated != null, source: intent?.safetyFactorSource ?? null,
      yieldPa, allowablePa: yieldPa / required, achievedSafetyFactor: null, governing: null,
      margin: null, marginPct: null, pass: null, verdict: "No stress result to check the safety factor against.",
    };
  }
  const gov = candidates.reduce((a, b) => (b.sf < a.sf ? b : a));
  const margin = gov.sf / required - 1;
  const pass = gov.sf >= required;
  const label = stated != null ? `required SF ${required}` : "yield (no safety factor stated, SF 1)";
  return {
    requiredSafetyFactor: required,
    stated: stated != null,
    source: intent?.safetyFactorSource ?? null,
    yieldPa,
    allowablePa: yieldPa / required,
    achievedSafetyFactor: round(gov.sf),
    handSafetyFactor: round(handSF),
    feaSafetyFactor: round(feaSF),
    governing: gov.by,
    utilizationAtRequiredSF: round(required / gov.sf, 4),
    margin: round(margin, 4),
    marginPct: round(margin * 100, 1),
    pass,
    verdict: `${pass ? "PASS" : "FAIL"}: achieved SF ${round(gov.sf, 2)} vs ${label}, margin ${margin >= 0 ? "+" : ""}${round(margin * 100, 1)}% (${gov.by} governs).`,
  };
}

export function screeningHand(intent) {
  const L = intent.spans?.[0] ?? 1;
  const P = Math.abs(intent.loads?.[0]?.forceN ?? DEFAULT_LOAD_N);
  const support = intent.support || "simply-supported";
  const placement = loadPlacement(support, intent.loads);
  const I = intent.section?.momentI;
  const c = (intent.section?.depthIn || 0) / 2;
  const props = materialProps(intent.material);
  const applicable = placement.formula === "cantilever-tip" || placement.formula === "fixed-mid" || placement.formula === "simple-mid";
  let M = null;
  let deflection = null;
  if (placement.formula === "cantilever-tip") {
    M = P * L;
    deflection = (P * L ** 3) / (3 * props.E * I);
  } else if (placement.formula === "fixed-mid") {
    M = (P * L) / 8;
    deflection = (P * L ** 3) / (192 * props.E * I);
  } else if (placement.formula === "simple-mid") {
    M = (P * L) / 4;
    deflection = (P * L ** 3) / (48 * props.E * I);
  }
  const stress = applicable ? (M * c) / I : null;
  const utilization = applicable ? stress / props.allowable : null;
  const sf = Number.isFinite(intent.safetyFactor) ? intent.safetyFactor : 1;
  return {
    applicable,
    formula: placement.formula,
    loadN: P,
    maxStressPa: stress,
    maxDeflectionM: deflection,
    utilization,
    allowablePa: props.allowable,
    elasticModulusPa: props.E,
    // utilization is against yield; utilizationAtSF against yield / SF.
    utilizationAtSF: applicable ? utilization * sf : null,
    requiredSafetyFactor: sf,
    allPass: applicable ? utilization * sf <= 1 : null,
    area: intent.section?.area ?? null,
    momentI: I ?? null,
  };
}


/**
 * Bracket-plate verification against the geometry actually built: the
 * checker dimensions are the part dimensions (stated, or the labelled
 * default), deflection is reported from the hand/FEA pair, and holes get an
 * edge-distance/tolerance check or an explicit not-checked.
 */
export function plateVerify(intent, hand, fea) {
  if (intent.part !== "bracket") return null;
  const sec = intent.section || {};
  const mm = (m) => (m == null ? null : Math.round(m * 1000 * 1000) / 1000);
  const partDimsMm = {
    length: mm(sec.length ?? intent.spans?.[0]), width: mm(sec.width),
    thickness: mm(sec.thickness), legHeight: mm(sec.legHeight),
  };
  const checkerDimsMm = { ...partDimsMm };
  const holes = intent.holes;
  let holeCheck;
  if (!holes?.diameterM) {
    holeCheck = { status: "not-checked", reason: "no holes stated in the brief, so no hole tolerance or edge-distance check was performed" };
  } else {
    const dMm = mm(holes.diameterM);
    const edgeMm = mm(holes.edgeDistanceM);
    const minEdgeMm = Math.round(1.5 * dMm * 1000) / 1000;
    holeCheck = {
      status: "checked",
      count: holes.count ?? null,
      diameterMm: dMm,
      widthMm: partDimsMm.width,
      fitsWidth: holes.diameterM < sec.width,
      edgeDistanceMm: edgeMm,
      minEdgeDistanceMm: minEdgeMm,
      edgeDistanceRule: "screening minimum 1.5 x hole diameter (not a code check)",
      edgeDistanceStatus: edgeMm == null ? "not-checked — no edge distance stated" : edgeMm >= minEdgeMm ? "pass" : "below screening minimum",
      toleranceMm: mm(holes.toleranceM),
      toleranceStatus: holes.toleranceM == null
        ? "not-checked — no hole tolerance stated"
        : "stated; recorded, not verified against manufacturing",
      pass: holes.diameterM < sec.width && (edgeMm == null || edgeMm >= holes.diameterM * 1000 / 2),
    };
  }
  return {
    kind: "bracket-plate",
    partDimsMm,
    checkerDimsMm,
    dimsMatch: JSON.stringify(partDimsMm) === JSON.stringify(checkerDimsMm),
    statedDimsMm: {
      length: mm(intent.stated?.spanM), width: mm(intent.stated?.widthM),
      thickness: mm(intent.stated?.thicknessM), legHeight: mm(intent.stated?.legHeightM),
    },
    deflectionMm: hand?.maxDeflectionM != null ? Math.round(hand.maxDeflectionM * 1000 * 1000) / 1000 : null,
    feaDeflectionMm: fea?.ok && fea.maxDeflectionM != null ? Math.round(fea.maxDeflectionM * 1000 * 1000) / 1000 : null,
    deflectionLimitStatus: "not-checked — no deflection limit stated; deflection above is reported, not passed against a limit",
    holeCheck,
  };
}

/** Parse, mesh, FEA and hand check in one pass. */
export function solveDesignText(text) {
  const parsed = parseDesignIntent(text);
  if (!parsed.ok) return parsed;
  const intent = parsed.intent;
  const meshSpec = intentToPartMeshParams(intent);
  const mesh = buildPartMesh(meshSpec.kind, meshSpec.params);
  const model = intentToFeaModel(intent);
  const hand = screeningHand(intent);
  let feaReport;
  try {
    const result = runFEA(model);
    if (!result || result.ok === false) {
      feaReport = { ok: false, error: result?.error || "runFEA failed" };
    } else {
      const maxStressPa = Math.max(...result.stresses.map((s) => s.combinedStress));
      const maxDeflectionM = Math.max(...result.displacements.map((d) => d.magnitude));
      const maxUtilization = Number(result.summary?.maxUtilization);
      feaReport = {
        ok: true,
        maxUtilization: Number.isFinite(maxUtilization) ? maxUtilization : null,
        maxStressPa,
        maxDeflectionM,
        allPass: result.summary?.allPass === true,
        summary: result.summary ?? null,
        jobId: result.jobId ?? null,
      };
    }
  } catch (e) {
    feaReport = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (feaReport.ok && Number.isFinite(intent.safetyFactor)) {
    // runFEA checks against yield; a stated SF tightens the pass line.
    feaReport.utilizationAtSF = feaReport.maxUtilization == null ? null : feaReport.maxUtilization * intent.safetyFactor;
    feaReport.allPass = feaReport.allPass && feaReport.utilizationAtSF != null && feaReport.utilizationAtSF <= 1;
  }
  const safety = safetyCheck(intent, hand, feaReport);
  // An achieved SF in the thousands means the load/section pairing is
  // almost certainly a unit slip (5 N on a structural beam), not a design
  // margin. Numbers are shown, but the verdict is NOT PASS: pass is null
  // and the flag names the likely cause.
  const sanityFlags = [];
  if (safety.achievedSafetyFactor != null && safety.achievedSafetyFactor > 1000) {
    sanityFlags.push(`achieved safety factor ${safety.achievedSafetyFactor} is absurd for a structural check — the stated load is likely a unit slip (N vs kN) or the section/span is misstated; verdict withheld, not PASS`);
    safety.pass = null;
    safety.verdict = `NOT CHECKED: ${sanityFlags[0]}.`;
  }
  const sanity = { ok: sanityFlags.length === 0, flags: sanityFlags };
  const verify = plateVerify(intent, hand, feaReport);
  return { ok: true, intent, mesh, model, hand, fea: feaReport, safety, sanity, verify };
}

/**
 * The parts of a solveDesignText result a model or a chat reply needs: no
 * mesh arrays, no FEA model. Used by the agent's conkay_design tool and the
 * conkay_design.solve lens action.
 */
export function summarizeDesignSolve(solved) {
  if (!solved?.ok) {
    return { ok: false, error: solved?.error || "design_not_understood", code: solved?.code, supportedParts: solved?.supportedParts, ...(solved?.conflicts ? { conflicts: solved.conflicts } : {}) };
  }
  const { intent, hand, fea, safety } = solved;
  // CK-RS-10 wired into the live solve: a field this solver filled from an
  // uncited default is an UNKNOWN the research disposition governs. The
  // disposition is computed by chat/question-policy.js's researchPlan (no
  // parallel machinery): the field queues for research, the checks stand
  // on the bounded value actually used, and the summary says so — the
  // default is never the only place the substitution is visible.
  const POLICY_DOMAIN = { bracket: "bracket", beam: "beam", "i-beam": "beam" };
  const POLICY_FIELD = { bracket: { span: "length" }, beam: {}, "i-beam": {} };
  let research = null;
  let materialUsed = null;
  const policyDomain = POLICY_DOMAIN[intent.part] || null;
  if (policyDomain && Array.isArray(intent.uncitedDefaults) && intent.uncitedDefaults.length) {
    const rename = POLICY_FIELD[intent.part] || {};
    const claims = {};
    for (const f of FIELDS[policyDomain] || []) claims[f.field] = { field: f.field, status: STATUS.INPUT };
    const usedByField = {};
    for (const d of intent.uncitedDefaults) {
      const f = rename[d.field] || d.field;
      if (!(f in claims)) continue;
      claims[f] = { field: f, status: STATUS.UNKNOWN };
      usedByField[f] = d;
    }
    const plan = researchPlan(policyDomain, claims, {});
    const blocksOf = Object.fromEntries(plan.dispositions.map((x) => [x.field, x.blocks]));
    research = plan.researchQueue.map((f) => {
      const used = usedByField[f];
      return {
        field: f,
        disposition: STATUS.RESEARCH,
        blocks: blocksOf[f] || [],
        usedValue: used?.value ?? null,
        usedUnit: used?.unit ?? null,
        usedStatus: used ? "uncited default" : null,
        note: f === "material"
          ? "the material was not named; the checks ran on the value shown, an uncited default; a research step is queued for this field (CK-RS-10) — say so, and name a material to make it a design input"
          : "not stated in the brief; the checks ran on the value shown, an uncited default; a research step is queued for this field (CK-RS-10) — say so",
      };
    });
    const mat = research.find((r) => r.field === "material");
    if (mat) materialUsed = { id: String(mat.usedValue), status: "uncited default", disposition: STATUS.RESEARCH };
  }
  return {
    ok: true,
    part: intent.part,
    support: intent.support,
    material: intent.material,
    materialAssumed: intent.assumed?.material === true,
    materialCarried: false,
    materialNote: intent.assumed?.material
      ? "material not stated; ASTM A36 steel assumed for this check — name a material to make it a design input"
      : `material stated: ${intent.material}`,
    stated: intent.stated ?? null,
    holes: intent.holes ?? null,
    ...(solved.verify ? { verify: solved.verify } : {}),
    sanity: solved.sanity ?? { ok: true, flags: [] },
    ...(materialUsed ? { materialUsed } : {}),
    ...(research && research.length ? { research } : {}),
    spansM: intent.spans,
    loads: intent.loads,
    section: intent.section,
    safetyFactor: intent.safetyFactor,
    assumptions: intent.assumptions,
    uncitedDefaults: intent.uncitedDefaults,
    hand: hand && {
      applicable: hand.applicable, formula: hand.formula, maxStressPa: hand.maxStressPa,
      maxDeflectionM: hand.maxDeflectionM, utilization: hand.utilization,
      utilizationAtSF: hand.utilizationAtSF, allPass: hand.allPass,
    },
    fea: fea?.ok
      ? { ok: true, maxStressPa: fea.maxStressPa, maxDeflectionM: fea.maxDeflectionM, maxUtilization: fea.maxUtilization, utilizationAtSF: fea.utilizationAtSF ?? null, allPass: fea.allPass }
      : { ok: false, error: fea?.error || "runFEA failed" },
    safety,
    pass: safety?.pass ?? null,
  };
}

/** Mirror engineering.partMesh i-beam / box / cylinder builders (deterministic). */
export function buildPartMesh(kind, params = {}) {
  const positions = [];
  const indices = [];
  const pushQuad = (a, b, c, d) => {
    const base = positions.length / 3;
    for (const v of [a, b, c, d]) positions.push(v[0], v[1], v[2]);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const pushBox = (x0, x1, y0, y1, z0, z1) => {
    const v = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ];
    pushQuad(v[0], v[1], v[2], v[3]);
    pushQuad(v[5], v[4], v[7], v[6]);
    pushQuad(v[4], v[0], v[3], v[7]);
    pushQuad(v[1], v[5], v[6], v[2]);
    pushQuad(v[3], v[2], v[6], v[7]);
    pushQuad(v[4], v[5], v[1], v[0]);
  };
  const k = kind || "box";
  if (k === "cylinder" || k === "tube") {
    const ro = params.radius || 0.05;
    const len = params.length || 0.2;
    const seg = 28;
    const h = len / 2;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      pushQuad(
        [Math.cos(a0) * ro, -h, Math.sin(a0) * ro],
        [Math.cos(a1) * ro, -h, Math.sin(a1) * ro],
        [Math.cos(a1) * ro, h, Math.sin(a1) * ro],
        [Math.cos(a0) * ro, h, Math.sin(a0) * ro],
      );
    }
  } else if (k === "bracket") {
    const L = params.length || BRACKET_DEFAULTS.length;
    const w = params.width || BRACKET_DEFAULTS.width;
    const t = params.thickness || BRACKET_DEFAULTS.thickness;
    const leg = params.legHeight || BRACKET_DEFAULTS.legHeight;
    pushBox(0, L, 0, t, -w / 2, w / 2);
    pushBox(0, t, 0, leg, -w / 2, w / 2);
  } else if (k === "i-beam") {
    const bf = params.flangeWidth || 0.1;
    const dh = params.height || 0.2;
    const tf = params.flangeThickness || 0.012;
    const tw = params.webThickness || 0.008;
    const len = params.length || 1.0;
    const L = len / 2;
    const flange = (yc) => {
      const verts = [
        [-bf / 2, yc - tf / 2, -L], [bf / 2, yc - tf / 2, -L],
        [bf / 2, yc + tf / 2, -L], [-bf / 2, yc + tf / 2, -L],
        [-bf / 2, yc - tf / 2, L], [bf / 2, yc - tf / 2, L],
        [bf / 2, yc + tf / 2, L], [-bf / 2, yc + tf / 2, L],
      ];
      pushQuad(verts[0], verts[1], verts[2], verts[3]);
      pushQuad(verts[5], verts[4], verts[7], verts[6]);
      pushQuad(verts[4], verts[0], verts[3], verts[7]);
      pushQuad(verts[1], verts[5], verts[6], verts[2]);
      pushQuad(verts[3], verts[2], verts[6], verts[7]);
      pushQuad(verts[4], verts[5], verts[1], verts[0]);
    };
    flange(dh / 2 - tf / 2);
    flange(-dh / 2 + tf / 2);
    const wy = (dh - 2 * tf) / 2;
    const webV = [
      [-tw / 2, -wy, -L], [tw / 2, -wy, -L], [tw / 2, wy, -L], [-tw / 2, wy, -L],
      [-tw / 2, -wy, L], [tw / 2, -wy, L], [tw / 2, wy, L], [-tw / 2, wy, L],
    ];
    pushQuad(webV[0], webV[1], webV[2], webV[3]);
    pushQuad(webV[5], webV[4], webV[7], webV[6]);
    pushQuad(webV[4], webV[0], webV[3], webV[7]);
    pushQuad(webV[1], webV[5], webV[6], webV[2]);
  } else {
    const w = (params.width || 0.2) / 2;
    const h = (params.height || 0.2) / 2;
    const L = (params.length || 1.0) / 2;
    const v = [
      [-w, -h, -L], [w, -h, -L], [w, h, -L], [-w, h, -L],
      [-w, -h, L], [w, -h, L], [w, h, L], [-w, h, L],
    ];
    pushQuad(v[0], v[1], v[2], v[3]);
    pushQuad(v[5], v[4], v[7], v[6]);
    pushQuad(v[4], v[0], v[3], v[7]);
    pushQuad(v[1], v[5], v[6], v[2]);
    pushQuad(v[3], v[2], v[6], v[7]);
    pushQuad(v[4], v[5], v[1], v[0]);
  }
  const round = (x) => Math.round(x * 1e6) / 1e6;
  return {
    kind: k,
    positions: positions.map(round),
    indices,
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

function utilizationBand(u) {
  if (!Number.isFinite(u)) return "low";
  if (u > 1) return "overstressed";
  if (u > 0.75) return "high";
  if (u > 0.4) return "moderate";
  return "low";
}

const BAND_COLORS = {
  low: { hex: "#22c55e", rgba: { r: 0.133, g: 0.773, b: 0.369, a: 1 } },
  moderate: { hex: "#eab308", rgba: { r: 0.918, g: 0.702, b: 0.031, a: 1 } },
  high: { hex: "#f97316", rgba: { r: 0.976, g: 0.451, b: 0.086, a: 1 } },
  overstressed: { hex: "#ef4444", rgba: { r: 0.937, g: 0.267, b: 0.267, a: 1 } },
};

export function feaUtilToColor(utilization) {
  const band = utilizationBand(utilization);
  const c = BAND_COLORS[band];
  return { band, hex: c.hex, rgba: { ...c.rgba } };
}

// ── Distributed load, numbers only ───────────────────────────────────────────
// The FEA path above takes point loads. A uniformly distributed load on a
// simply supported or cantilever beam has a closed form, so a plain beam check
// ("4 m span, 200 mm deep, 100 x 12 mm flanges, 9 mm web, 10 kN/m UDL")
// returns checked numbers instead of a refusal or a trip to the 3D tool.
// Gere & Goodno, Mechanics of Materials, beam-deflection tables:
//   simply supported: M = w L^2 / 8,  delta = 5 w L^4 / (384 E I)
//   cantilever:       M = w L^2 / 2,  delta = w L^4 / (8 E I)
//   sigma = M c / I,  c = depth / 2.
const UDL_PHRASE_RE = /(\d+(?:\.\d+)?)\s*(kN|MN|N|kips?|lbf|lbs?|pounds?)\s*(?:\/|per)\s*(m|meters?|metres?|ft|feet|foot)\b/i;
const PER_FOOT = 3.28084;

export function solveDistributedBeam(text) {
  const raw = String(text || "");
  const m = raw.match(UDL_PHRASE_RE);
  if (!m) return null;
  // A point load as well is a different question; leave it to the parser's
  // ambiguous-load answer.
  if (/\b(?:point\s+load|concentrated|tip\s+load|at\s+(?:the\s+)?(?:mid-?span|mid-?point|cent(?:er|re)|tip|free\s+end))\b/i.test(raw)) return null;
  const force = forceToNewtons(Number(m[1]), m[2]);
  const perFoot = /^(?:ft|feet|foot)$/i.test(m[3]);
  const w = Math.abs(force?.newtons ?? force) * (perFoot ? PER_FOOT : 1);
  if (!(w > 0)) return null;
  const rest = raw.replace(m[0], " ").replace(/\b(?:uniform(?:ly)?(?:\s+distributed)?(?:\s+load)?|distributed\s+load|udl)\b/gi, " ");
  const parsed = parseDesignIntent(rest);
  if (!parsed.ok) return { ok: false, code: parsed.code, error: parsed.error };
  const it = parsed.intent;
  const s = it.section || {};
  const L = it.spans?.[0];
  const I = s.momentI;
  const depth = s.depthIn ?? s.height;
  if (!(L > 0) || !(I > 0) || !(depth > 0)) {
    return { ok: false, code: "section_needed", error: "a distributed-load check needs the span and the full section (depth, and flange and web sizes for an I-beam)" };
  }
  if (it.support !== "simply-supported" && it.support !== "cantilever") {
    return { ok: false, code: "support_unsupported", error: `the closed form here covers simply supported and cantilever beams; ${it.support} is not covered` };
  }
  const mat = materialProps(it.material);
  const cant = it.support === "cantilever";
  const Mmax = cant ? (w * L * L) / 2 : (w * L * L) / 8;
  const delta = cant ? (w * L ** 4) / (8 * mat.E * I) : (5 * w * L ** 4) / (384 * mat.E * I);
  const sigma = (Mmax * (depth / 2)) / I;
  const sf = parseSafetyFactor(raw);
  const allowable = sf.value ? mat.allowable / sf.value : mat.allowable;
  const utilization = sigma / allowable;
  const r = (v, n = 4) => +v.toPrecision(n);
  const assumptions = (it.assumptions || []).filter((a) => !/^Load assumed/i.test(a));
  return {
    ok: true, kind: "beam-udl", part: it.part, support: it.support, material: it.material,
    spanM: L, wNPerM: r(w), section: { kind: s.kind, depthMm: r(depth * 1000), momentIMm4: r(I * 1e12) },
    maxMomentKNm: r(Mmax / 1000), sigmaMPa: r(sigma / 1e6), allowableMPa: r(allowable / 1e6),
    safetyFactor: sf.value ?? null, utilization: r(utilization, 3), pass: utilization <= 1,
    deflectionMm: r(delta * 1000), deflectionRatio: `L/${Math.round(L / delta)}`,
    steps: [
      `M = ${cant ? "w L² / 2" : "w L² / 8"} = ${r(w)} N/m × (${r(L)} m)² / ${cant ? 2 : 8} = ${r(Mmax)} N·m`,
      `σ = M c / I = ${r(Mmax)} N·m × ${r(depth / 2)} m / ${r(I)} m⁴ = ${r(sigma / 1e6)} MPa`,
      `δ = ${cant ? "w L⁴ / (8 E I)" : "5 w L⁴ / (384 E I)"} = ${r(delta * 1000)} mm`,
    ],
    computed: ["bending moment", "bending stress", "deflection"],
    assumed: assumptions,
    notChecked: ["shear", "lateral-torsional buckling", "web crippling and bearing at the supports", "self-weight (not added)"],
    source: "Gere & Goodno, Mechanics of Materials, beam-deflection tables",
  };
}
