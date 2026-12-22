// server/lib/conkay/build/deterministic.js
//
// The deterministic build route: known families read straight from the brief,
// no model involved. A plate/bracket with holes, a box, and an I-beam with a
// span and a load are fully specified by a handful of dimensions; routing
// those through the LLM planner made them hang or fail whenever the brains
// were off (180 s planner call), and let the planner invent the geometry
// (the 942 t bracket). Here the brief's own numbers, with their units, become
// the IR directly, and checkBuild runs the same solvers on it.
//
// Scope discipline: this route claims a brief only when the family is named
// and every dimension the family needs is stated. Anything else — a novel
// thing, a missing dimension, extra features (legs, hinges, bends, a second
// material) — returns null and the planner handles it exactly as before.
// A brief that states the same dimension two different ways, or dimensions
// that cannot coexist (a hole wider than the plate), is refused with the
// conflict named: no value is picked or invented to paper over it.

import { parseAmount } from "../units/universal.js";

const G = 9.80665;
const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?|\.\d+)`;
const UNIT = String.raw`(?:mm|cm|metres?|meters?|m|inches|inch|in|"|feet|foot|ft|')`;
const DIM = String.raw`(${NUM})\s*(${UNIT})\b`;
const WORD_NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const COUNT = String.raw`(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;

const MATERIALS = [
  [/\b(?:astm\s*)?a992\b/i, "steel-a992", "ASTM A992 steel"],
  [/\b(?:astm\s*)?a36\b/i, "steel-a36", "ASTM A36 steel"],
  [/\b4140\b/, "steel-4140", "4140 steel"],
  [/\bstainless(?:\s*steel)?(?:\s*304)?\b|\b304\s*stainless\b/i, "stainless-304", "304 stainless steel"],
  [/\b6061(?:-t6)?\b/i, "aluminum-6061-t6", "6061-T6 aluminum"],
  [/\b5052(?:-h32)?\b/i, "aluminum-5052-h32", "5052-H32 aluminum"],
  [/\b7075(?:-t6)?\b/i, "aluminum-7075-t6", "7075-T6 aluminum"],
  [/\b(?:aluminum|aluminium)\b/i, "aluminum-6061-t6", "aluminum", true],
  [/\btitanium\b/i, "titanium-ti6al4v", "Ti-6Al-4V titanium"],
  [/\bcopper\b/i, "copper-c11000", "C11000 copper"],
  [/\bcast\s*iron\b/i, "cast-iron-gray-30", "gray cast iron"],
  [/\babs\b/i, "abs-plastic", "ABS plastic"],
  [/\bpla\b/i, "pla-plastic", "PLA plastic"],
  [/\bpolycarbonate\b/i, "polycarbonate", "polycarbonate"],
  [/\bhdpe\b/i, "hdpe", "HDPE"],
  [/\bdouglas\s*fir\b/i, "douglas-fir", "Douglas fir"],
  [/\bsteel\b/i, "steel-a36", "steel", true],
];

/** A stated dimension: SI metres plus the person's own text ("200 mm"). */
function dim(value, unit) {
  const text = `${String(value).trim()} ${unit === '"' ? "in" : unit === "'" ? "ft" : unit}`;
  const r = parseAmount(text, { expectDim: "length" });
  return r.ok && r.si > 0 ? { si: r.si, text } : null;
}
const mmText = (si) => `${Number((si * 1000).toPrecision(9))} mm`;
const showDim = (d) => d.text;
const sameDim = (a, b) => Math.abs(a.si - b.si) <= 0.005 * Math.max(a.si, b.si);

/**
 * Collect every stated value for each named field. A field stated twice with
 * different values is a conflict; stated twice the same (200 mm / 0.2 m) is
 * one value. Returns { get(field), conflicts[] }.
 */
function fieldBook() {
  const seen = new Map();
  return {
    add(field, d) { if (d) { if (!seen.has(field)) seen.set(field, []); seen.get(field).push(d); } },
    get(field) { return seen.get(field)?.[0] || null; },
    has(field) { return seen.has(field); },
    entries() { return [...seen.entries()]; },
    conflicts() {
      const out = [];
      for (const [field, values] of seen) {
        const distinct = values.filter((v, i) => !values.slice(0, i).some((u) => sameDim(u, v)));
        if (distinct.length > 1) out.push(`${field} is stated as both ${distinct.map(showDim).join(" and ")}`);
      }
      return out;
    },
  };
}

/** Run a regex over the text, hand each match to fn, and blank the matched spans so later passes don't re-read them. */
function extract(text, re, fn) {
  let out = text;
  for (const m of [...text.matchAll(re)]) {
    fn(m);
    out = out.slice(0, m.index) + " ".repeat(m[0].length) + out.slice(m.index + m[0].length);
  }
  return out;
}

function parseMaterial(text, assumptions) {
  const found = [];
  for (const [re, id, label, generic] of MATERIALS) if (re.test(text) && !found.some((f) => f.id === id)) found.push({ id, label, generic: !!generic });
  // "A36 steel" matches both the grade and generic steel; the grade wins.
  const specific = found.filter((f) => !f.generic);
  const picks = specific.length ? specific : found;
  if (picks.length > 1) return { multiple: picks };
  if (!picks.length) {
    assumptions.push("Material not stated: assumed ASTM A36 steel (steel-a36).");
    return { id: "steel-a36", label: "ASTM A36 steel" };
  }
  if (picks[0].generic) assumptions.push(`"${picks[0].label}" read as ${picks[0].id === "steel-a36" ? "ASTM A36 steel" : "6061-T6 aluminum"}, the common structural grade.`);
  return picks[0];
}

function parseHoles(text, book) {
  const holes = { counts: [], dias: [], inset: null };
  const count = (s) => WORD_NUM[String(s).toLowerCase()] ?? Number(s);
  // "4 holes of 10 mm (diameter)", "four 10 mm holes", "4x 10 mm holes", "4 holes, 10 mm diameter"
  text = extract(text, new RegExp(String.raw`\b${COUNT}\s*(?:x\s*)?(?:${DIM}\s*(?:diameter\s*)?)?holes?\b(?:\s*(?:of|,|with)?\s*${DIM}(?:\s*diameter)?)?`, "gi"), (m) => {
    holes.counts.push(count(m[1]));
    const d = (m[2] && dim(m[2], m[3])) || (m[4] && dim(m[4], m[5]));
    if (d) holes.dias.push(d);
  });
  // "10 mm diameter holes x4", "holes: 10 mm diameter, 4 of them"
  text = extract(text, new RegExp(String.raw`\b${DIM}\s*(?:diameter\s*)?holes?\b(?:\s*(?:x|,)?\s*(\d+)\b)?`, "gi"), (m) => {
    const d = dim(m[1], m[2]); if (d) holes.dias.push(d);
    if (m[3]) holes.counts.push(Number(m[3]));
  });
  // "M10 holes" / "4x M10": metric thread nominal diameter, in mm
  text = extract(text, /\b(?:(\d+)\s*x\s*)?[mM](\d+(?:\.\d+)?)\s*(?:thread(?:ed)?\s*)?holes?\b/g, (m) => {
    if (m[1]) holes.counts.push(Number(m[1]));
    holes.dias.push(dim(m[2], "mm"));
  });
  text = extract(text, new RegExp(String.raw`\bholes?\b[^.\n]{0,24}?\bdiameter\s*(?:of\s*)?${DIM}|\bdiameter\s*(?:of\s*)?${DIM}[^.\n]{0,16}?\bholes?\b|\bholes?\s*(?:of\s*)?${DIM}\s*diameter\b`, "gi"), (m) => {
    let d = null;
    for (let i = 1; i + 1 < m.length && !d; i += 2) if (m[i] && m[i + 1]) d = dim(m[i], m[i + 1]);
    if (d) holes.dias.push(d);
  });
  text = extract(text, /\bholes?\s*:\s*(\d+)\b/gi, (m) => holes.counts.push(Number(m[1])));
  text = extract(text, new RegExp(String.raw`\b(?:hole\s*)?inset\s*(?:of\s*)?${DIM}|\b${DIM}\s*from\s*(?:each|the)\s*(?:edge|corner)s?\b`, "gi"), (m) => {
    holes.inset = (m[1] && dim(m[1], m[2])) || (m[3] && dim(m[3], m[4])) || holes.inset;
  });
  if (new Set(holes.counts).size > 1) holes.countConflict = `hole count is stated as both ${[...new Set(holes.counts)].join(" and ")}`;
  const distinctDias = holes.dias.filter((d, i) => !holes.dias.slice(0, i).some((u) => sameDim(u, d)));
  if (distinctDias.length > 1) holes.diaConflict = `hole diameter is stated as both ${distinctDias.map(showDim).join(" and ")}`;
  return { text, holes: { count: holes.counts[0] ?? null, dia: holes.dias[0] ?? null, inset: holes.inset, mentioned: holes.counts.length > 0 || holes.dias.length > 0, conflicts: [holes.countConflict, holes.diaConflict].filter(Boolean) } };
}

function parseLoad(text) {
  const loads = [];
  // distributed: "2 kN/m", "uniform load of 500 N/m", "100 lb/ft"
  text = extract(text, new RegExp(String.raw`(${NUM})\s*(kN|N|lbf|lb)\s*(?:/|\bper\b)\s*(m|metres?|meters?|ft|feet|foot)\b`, "gi"), (m) => {
    const v = parseAmount(`${m[1]} ${m[2] === "lb" ? "lbf" : m[2]}`, { expectDim: "force" });
    const per = /^(?:ft|feet|foot)$/i.test(m[3]) ? 0.3048 : 1;
    if (v.ok) loads.push({ kind: "udl", si: v.si / per, text: `${m[1]} ${m[2]}/${m[3]}` });
  });
  // point: "10 kN at midspan", "carrying 500 kg", "load of 200 lb"
  text = extract(text, new RegExp(String.raw`(${NUM})\s*(kN|N|lbf|kips?|kg|lb|lbs)\b`, "gi"), (m) => {
    const unit = m[2].toLowerCase();
    const mass = unit === "kg" || unit === "lb" || unit === "lbs";
    const r = parseAmount(`${m[1]} ${mass ? (unit === "kg" ? "kg" : "lb") : m[2]}`, { expectDim: mass ? "mass" : "force" });
    if (r.ok) loads.push({ kind: "point", si: mass ? r.si * G : r.si, text: `${m[1]} ${m[2]}`, ...(mass ? { massText: `${m[1]} ${m[2]}` } : {}) });
  });
  return { text, loads };
}

/** Labeled dimensions and x-separated groups into the field book. */
function parseDims(text, book, positional) {
  const labeled = [
    ["flangeThickness", new RegExp(String.raw`\bflanges?\s*thickness\s*(?:of|:|=)?\s*${DIM}|\b${DIM}\s*(?:flange\s*thickness|thick\s*flanges?)\b|\bflanges?\s*${DIM}\s*thick\b`, "gi")],
    ["flangeWidth", new RegExp(String.raw`\bflange\s*width\s*(?:of|:|=)?\s*${DIM}|\b${DIM}\s*(?:flange\s*width|wide\s*flange)\b|\bflange\s*${DIM}\s*wide\b`, "gi")],
    ["webThickness", new RegExp(String.raw`\bweb\s*(?:thickness|thick)?\s*(?:of|:|=)?\s*${DIM}|\b${DIM}\s*(?:thick\s*)?web\b`, "gi")],
    ["wall", new RegExp(String.raw`\bwall\s*(?:thickness|thick)?\s*(?:of|:|=)?\s*${DIM}|\b${DIM}\s*(?:thick\s*)?walls?\b`, "gi")],
    ["span", new RegExp(String.raw`\bspan(?:ning)?\s*(?:of|:|=)?\s*${DIM}|\b${DIM}\s*span\b`, "gi")],
    ["thickness", new RegExp(String.raw`\bthickness\s*(?:of|:|=)?\s*${DIM}|\b${DIM}\s*thick\b`, "gi")],
    ["length", new RegExp(String.raw`\blength\s*(?:of|:|=)?\s*${DIM}|\b${DIM}\s*(?:long|length)\b`, "gi")],
    ["width", new RegExp(String.raw`\bwidth\s*(?:of|:|=)?\s*${DIM}|\b${DIM}\s*(?:wide|width)\b`, "gi")],
    ["height", new RegExp(String.raw`\bheight\s*(?:of|:|=)?\s*${DIM}|\b${DIM}\s*(?:tall|high|height)\b`, "gi")],
    ["depth", new RegExp(String.raw`\bdepth\s*(?:of|:|=)?\s*${DIM}|\b${DIM}\s*(?:deep|depth)\b`, "gi")],
  ];
  for (const [field, re] of labeled) {
    text = extract(text, re, (m) => {
      let d = null;
      for (let i = 1; i + 1 < m.length && !d; i += 2) if (m[i] && m[i + 1]) d = dim(m[i], m[i + 1]);
      if (d) book.add(field, d);
    });
  }
  // x-separated groups: "200x100x6 mm", "200 mm x 100 mm x 6 mm", "20x10 cm".
  // A trailing unit applies to every bare number in the group; a group with
  // no unit at all is not a dimension (it could be anything).
  const groupRe = new RegExp(String.raw`\b${NUM}(?:\s*${UNIT})?(?:\s*(?:x|by)\s*${NUM}(?:\s*${UNIT})?){1,3}\b`, "gi");
  text = extract(text, groupRe, (m) => {
    const parts = m[0].split(/\s*(?:x|by)\s*/i).map((p) => {
      const pm = new RegExp(String.raw`^(${NUM})\s*(${UNIT})?$`, "i").exec(p.trim());
      return pm ? { value: pm[1], unit: pm[2] || null } : null;
    });
    if (parts.some((p) => !p)) return;
    const units = [...new Set(parts.map((p) => p.unit).filter(Boolean))];
    if (!units.length) return;
    const fallback = parts.at(-1).unit || units[0];
    const dims = parts.map((p) => dim(p.value, p.unit || fallback));
    if (dims.some((d) => !d)) return;
    const fields = positional[dims.length];
    if (!fields) { book.add("__unmappedGroup", dims[0]); return; }
    fields.forEach((f, i) => book.add(f, dims[i]));
  });
  return text;
}

const refusal = (family, conflicts) => ({
  ok: false,
  error: "contradictory_spec",
  family,
  conflicts,
  errors: conflicts,
  message: `The brief contradicts itself, so nothing was built: ${conflicts.join("; ")}. Say which value is right and I will build that.`,
});
const plan = (family, summary, ir, assumptions) => ({
  ok: true, family, deterministic: true, summary: summary.charAt(0).toUpperCase() + summary.slice(1), ir,
  questions: [], assumptions, sources: [], warnings: [], attempts: 0,
});

// ── families ─────────────────────────────────────────────────────────────────

function buildPlate(text, book, holes, material, assumptions) {
  const L = book.get("length"), W = book.get("width"), T = book.get("thickness");
  if (!L || !W) return null;
  const conflicts = [...book.conflicts(), ...holes.conflicts];
  if (holes.dia && holes.dia.si >= Math.min(L.si, W.si)) {
    conflicts.push(`hole diameter ${showDim(holes.dia)} is not smaller than the plate's ${L.si <= W.si ? "length" : "width"} ${showDim(L.si <= W.si ? L : W)}`);
  }
  if (conflicts.length) return refusal("plate", conflicts);
  if (!T) return null; // thickness unstated: the planner asks, we do not invent it
  if (T.si >= Math.min(L.si, W.si)) return null; // not plate-like in this order; planner's call
  if (holes.mentioned && (!holes.count || !holes.dia)) return null; // holes without count/diameter: planner asks
  const n = holes.count || 0;
  const gridShape = (count) => {
    let best = null;
    for (let cols = 1; cols <= count; cols++) {
      const rows = Math.ceil(count / cols);
      const waste = cols * rows - count;
      const aspect = Math.abs(Math.log((cols / rows) / (L.si / W.si)));
      const score = waste * 2 + aspect;
      if (!best || score < best.score) best = { cols, rows, score };
    }
    return best;
  };
  const circleHoles = [];
  if (n > 0) {
    const d = holes.dia.si;
    let xs, ys;
    if (holes.inset) {
      const inset = holes.inset.si;
      if (2 * inset + d > Math.min(L.si, W.si) + 1e-12) {
        return refusal("plate", [`holes inset ${showDim(holes.inset)} from each edge with diameter ${showDim(holes.dia)} do not fit the ${showDim(L)} x ${showDim(W)} plate`]);
      }
      const { cols, rows } = gridShape(n);
      const span = (size, k) => Array.from({ length: k }, (_, i) => (k === 1 ? 0 : -size / 2 + inset + (i * (size - 2 * inset)) / (k - 1)));
      xs = span(L.si, cols); ys = span(W.si, rows);
      assumptions.push(`Holes inset ${showDim(holes.inset)} from the edges, in a ${cols} x ${rows} grid.`);
    } else {
      const { cols, rows } = gridShape(n);
      const grid = (size, k) => Array.from({ length: k }, (_, i) => -size / 2 + ((i + 1) * size) / (k + 1));
      xs = grid(L.si, cols); ys = grid(W.si, rows);
      assumptions.push(`Hole positions not stated: ${n} hole${n === 1 ? "" : "s"} in an evenly spaced ${cols} x ${rows} grid.`);
    }
    const positions = [];
    for (const y of ys) for (const x of xs) if (positions.length < n) positions.push([x, y]);
    // A hole must lie wholly in the plate and clear its neighbours.
    for (const [x, y] of positions) {
      if (Math.abs(x) + d / 2 > L.si / 2 + 1e-12 || Math.abs(y) + d / 2 > W.si / 2 + 1e-12) {
        return refusal("plate", [`${n} holes of diameter ${showDim(holes.dia)} do not fit the ${showDim(L)} x ${showDim(W)} plate`]);
      }
    }
    for (let i = 0; i < positions.length; i++) {for (let j = i + 1; j < positions.length; j++) {
      if (Math.hypot(positions[i][0] - positions[j][0], positions[i][1] - positions[j][1]) < d - 1e-12) {
        return refusal("plate", [`${n} holes of diameter ${showDim(holes.dia)} overlap on the ${showDim(L)} x ${showDim(W)} plate`]);
      }
    }}
    for (const [x, y] of positions) circleHoles.push({ circle: { at: [mmText(x), mmText(y)], diameter: holes.dia.text } });
  }
  const name = /\bbracket\b/i.test(text) ? "bracket" : "plate";
  const ir = {
    design: { id: name, name: `${material.label} ${name}` },
    nodes: [
      { id: "ASM", kind: "Assembly", name: `${material.label} ${name}` },
      { id: "PLATE", kind: "Part", name: `${name} plate`, material: material.id, props: { axis: "z" },
        position: { x: 0, y: 0, z: mmText(T.si / 2) },
        geometry: { shape: "extrude", length: T.text,
          profile: [[mmText(-L.si / 2), mmText(-W.si / 2)], [mmText(L.si / 2), mmText(-W.si / 2)], [mmText(L.si / 2), mmText(W.si / 2)], [mmText(-L.si / 2), mmText(W.si / 2)]],
          ...(circleHoles.length ? { holes: circleHoles } : {}) } },
    ],
    edges: [{ from: "ASM", to: "PLATE", type: "CONTAINS" }],
  };
  const summary = `${material.label} ${name} ${L.text} x ${W.text} x ${T.text}${n ? ` with ${n} x ${holes.dia.text} hole${n === 1 ? "" : "s"}` : ""}, built deterministically from the brief (no model used).`;
  return plan("plate", summary, ir, assumptions);
}

function buildBox(text, book, material, assumptions) {
  const L = book.get("length");
  const H = book.get("height") || book.get("depth");
  const W = book.get("width") || (book.get("height") && book.get("depth") ? book.get("depth") : null);
  if (!L || !W || !H) return null;
  const conflicts = book.conflicts();
  const wall = book.get("wall") || book.get("thickness");
  const openTop = /\bopen[-\s]?top\b|\bno\s+lid\b|\bwithout\s+(?:a\s+)?lid\b|\blidless\b/i.test(text);
  if (wall && (2 * wall.si >= Math.min(L.si, W.si) || (openTop ? wall.si >= H.si : 2 * wall.si >= H.si))) {
    conflicts.push(`wall thickness ${showDim(wall)} leaves no inside in a ${showDim(L)} x ${showDim(W)} x ${showDim(H)} box`);
  }
  if (conflicts.length) return refusal("box", conflicts);
  if (!wall) return null; // wall unstated: the planner asks
  if (!openTop && !/\b(?:closed|with\s+(?:a\s+)?lid|lidded)\b/i.test(text)) {
    assumptions.push("Open or closed not stated: built closed, with a lid. Say \"open top\" for no lid.");
  }
  const t = wall.si, wallH = H.si - t - (openTop ? 0 : t);
  const part = (id, name, position, geometry) => ({ id, kind: "Part", name, material: material.id, position, geometry });
  const nodes = [
    { id: "ASM", kind: "Assembly", name: `${material.label} box` },
    part("BOTTOM", "bottom", { x: 0, y: 0, z: mmText(t / 2) }, { shape: "box", length: L.text, width: W.text, height: wall.text }),
    part("FRONT", "front wall", { x: 0, y: mmText(-(W.si / 2 - t / 2)), z: mmText(t + wallH / 2) }, { shape: "box", length: L.text, width: wall.text, height: mmText(wallH) }),
    part("BACK", "back wall", { x: 0, y: mmText(W.si / 2 - t / 2), z: mmText(t + wallH / 2) }, { shape: "box", length: L.text, width: wall.text, height: mmText(wallH) }),
    part("LEFT", "left end", { x: mmText(-(L.si / 2 - t / 2)), y: 0, z: mmText(t + wallH / 2) }, { shape: "box", length: wall.text, width: mmText(W.si - 2 * t), height: mmText(wallH) }),
    part("RIGHT", "right end", { x: mmText(L.si / 2 - t / 2), y: 0, z: mmText(t + wallH / 2) }, { shape: "box", length: wall.text, width: mmText(W.si - 2 * t), height: mmText(wallH) }),
  ];
  if (!openTop) nodes.push(part("LID", "lid", { x: 0, y: 0, z: mmText(H.si - t / 2) }, { shape: "box", length: L.text, width: W.text, height: wall.text }));
  assumptions.push("Box dimensions are outside dimensions; walls sit on the bottom panel and the ends fit between the front and back walls.");
  const ir = { design: { id: "box", name: `${material.label} box` }, nodes,
    edges: nodes.slice(1).map((n) => ({ from: "ASM", to: n.id, type: "CONTAINS" })) };
  const summary = `${openTop ? "Open-top " : ""}${material.label} box ${L.text} x ${W.text} x ${H.text}, ${wall.text} walls, built deterministically from the brief (no model used).`;
  return plan("box", summary, ir, assumptions);
}

function buildBeam(text, book, loads, material, assumptions) {
  const span = book.get("span") || book.get("length");
  const height = book.get("height") || book.get("depth");
  const flangeWidth = book.get("flangeWidth") || book.get("width");
  const tf = book.get("flangeThickness"), tw = book.get("webThickness");
  if (!span || !height || !flangeWidth || !tf || !tw) return null;
  const conflicts = book.conflicts();
  if (2 * tf.si >= height.si) conflicts.push(`flange thickness ${showDim(tf)} twice over meets the beam height ${showDim(height)}: no web is left`);
  if (tw.si >= flangeWidth.si) conflicts.push(`web thickness ${showDim(tw)} is not narrower than the flange width ${showDim(flangeWidth)}`);
  if (conflicts.length) return refusal("beam", conflicts);
  const point = loads.filter((l) => l.kind === "point");
  const udl = loads.filter((l) => l.kind === "udl");
  if (point.length + udl.length !== 1) return null; // no load, or several: the planner's call
  const load = loads[0];
  const cantilever = /\bcantilever\b/i.test(text);
  const fixedBoth = /\bfixed[-\s]?fixed\b|\bfixed\s+at\s+both\s+ends\b|\bboth\s+ends\s+fixed\b/i.test(text);
  const fsMatch = /\b(?:safety\s*factor|factor\s*of\s*safety|fs)\s*(?:of|:|=)?\s*(\d+(?:\.\d+)?)/i.exec(text);
  const factorOfSafety = fsMatch
    ? { value: Number(fsMatch[1]), basis: "the person" }
    : { value: 1, basis: "no safety factor stated" };
  if (!fsMatch) assumptions.push("No safety factor stated: stress is checked against yield with a factor of 1.");
  if (!cantilever && !fixedBoth) assumptions.push("Supports not stated: simply supported at both ends.");
  if (load.massText) assumptions.push(`Load ${load.massText} read as a mass: its weight is ${Number(load.si.toPrecision(6))} N.`);
  const loadText = load.kind === "udl"
    ? `-${Number(load.si.toPrecision(9))} N/m`
    : `-${Number(load.si.toPrecision(9))} N`;
  let nodes, members, supports, loadCases;
  if (load.kind === "udl") {
    nodes = [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: span.text, y: 0, z: 0 }];
    members = [{ id: "M1", i: "A", j: "B", part: "BEAM" }];
    loadCases = [{ id: "load", udl: [{ member: "M1", w: [0, 0, loadText] }] }];
  } else if (cantilever) {
    assumptions.push("Cantilever: fixed at one end, point load at the free tip.");
    nodes = [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: span.text, y: 0, z: 0 }];
    members = [{ id: "M1", i: "A", j: "B", part: "BEAM" }];
    loadCases = [{ id: "load", nodal: [{ node: "B", F: [0, 0, loadText] }] }];
  } else {
    if (!/\bmid[-\s]?span\b|\bcent(?:er|re)\b/i.test(text)) assumptions.push("Load position not stated: point load at midspan.");
    nodes = [{ id: "A", x: 0, y: 0, z: 0 }, { id: "C", x: mmText(span.si / 2), y: 0, z: 0 }, { id: "B", x: span.text, y: 0, z: 0 }];
    members = [{ id: "M1", i: "A", j: "C", part: "BEAM" }, { id: "M2", i: "C", j: "B", part: "BEAM" }];
    loadCases = [{ id: "load", nodal: [{ node: "C", F: [0, 0, loadText] }] }];
  }
  supports = cantilever
    ? [{ node: "A", fix: "fixed" }]
    : fixedBoth
      ? [{ node: "A", fix: "fixed" }, { node: "B", fix: "fixed" }]
      : [{ node: "A", fix: ["x", "y", "z", "rx"] }, { node: "B", fix: ["y", "z"] }];
  const ir = {
    design: { id: "beam", name: `${material.label} I-beam` },
    nodes: [
      { id: "ASM", kind: "Assembly", name: `${material.label} I-beam`,
        props: { frameModel: { nodes, members, supports, loadCases, factorOfSafety } } },
      { id: "BEAM", kind: "Part", name: "I-beam", material: material.id,
        position: { x: mmText(span.si / 2), y: 0, z: 0 },
        geometry: { shape: "i-beam", length: span.text, height: height.text, flangeWidth: flangeWidth.text, flangeThickness: tf.text, webThickness: tw.text } },
    ],
    edges: [{ from: "ASM", to: "BEAM", type: "CONTAINS" }],
  };
  const summary = `${material.label} I-beam ${height.text} deep, ${flangeWidth.text} flanges (${tf.text} flange, ${tw.text} web), span ${span.text}, ${load.kind === "udl" ? `distributed load ${load.text}` : `point load ${load.text}`}, built deterministically from the brief (no model used).`;
  return plan("beam", summary, ir, assumptions);
}

// Features that make a brief more than the bare family: the planner composes
// those. (Wall/lid/holes/loads are family features, handled above.)
const EXTRA_FEATURES = /\b(?:hinge|wheel|motor|legs?|gusset|ribbed|ribs?|bent|bend|fold(?:ed)?|handle|drawer|door|shelf|shelves|casters?|threaded\s+insert|countersink|chamfer|fillet|rounded\s+corners?|taper(?:ed)?|angled|sloped|curved|welded\s+to|bolted\s+to|attached\s+to|mounted\s+on|hanging|standing\s+on)\b/i;

/**
 * Read a brief deterministically. Returns a plan (same shape as planBuild's
 * success), a contradictory_spec refusal, or null when the brief is not a
 * fully-stated known family — the caller then runs the planner unchanged.
 */
export function deterministicPlan({ brief, answers = [] } = {}) {
  const raw = [brief, ...answers.map((a) => a?.answer ?? a)].filter(Boolean).join("\n");
  if (!String(raw).trim()) return null;
  const text = String(raw).replace(/×/g, "x").replace(/[⌀øØ]/g, " diameter ");
  const isBeam = /\bi[-\s]?beam\b|\bw[-\s]?beam\b|\bwide[-\s]?flange\b/i.test(text)
    || (/\bbeam\b/i.test(text) && /\b(?:flange|web|span)\b/i.test(text));
  const isBox = /\b(?:box|crate|enclosure|bin)\b/i.test(text) && !/\bbox\s*(?:beam|section|girder)\b/i.test(text);
  const isPlate = /\b(?:plate|bracket|flat\s*bar)\b/i.test(text) && !/\b(?:l[-\s]?bracket|angle\s*bracket|angle\s*iron|plate\s*girder)\b/i.test(text);
  const families = [isBeam && "beam", isBox && "box", isPlate && "plate"].filter(Boolean);
  if (families.length !== 1) return null;
  if (EXTRA_FEATURES.test(text)) return null;
  if (/\b(?:compare|comparison|alternative|versus|vs\.?)\b/i.test(text)) return null;
  const family = families[0];
  const assumptions = [];
  const material = parseMaterial(text, assumptions);
  if (material.multiple) return null;
  const book = fieldBook();
  let rest = text;
  const holeParse = parseHoles(rest, book); rest = holeParse.text;
  const loadParse = parseLoad(rest); rest = loadParse.text;
  const positional = family === "plate"
    ? { 2: ["length", "width"], 3: ["length", "width", "thickness"] }
    : family === "box"
      ? { 3: ["length", "width", "height"] }
      : { 2: ["height", "flangeWidth"] };
  parseDims(rest, book, positional);
  if (book.has("__unmappedGroup")) return null;
  // Absurd stated dimensions refuse here too: a 200 m plate is a unit slip
  // wearing a build, not a design (same 50 m bound as the text solver).
  for (const [field, values] of book.entries()) {
    for (const d of values) {
      if (d.si > 50 || d.si < 0.0001) {
        const conflicts = [`${field} ${d.text} is outside the sane range for a part (0.1 mm to 50 m) — check the unit`];
        return { ok: false, error: "absurd_dimension", conflicts, message: `Refused: ${conflicts[0]}. Nothing was built.` };
      }
    }
  }
  if (family === "plate") {
    if (loadParse.loads.length) return null; // a loaded plate needs support conditions: planner
    return buildPlate(text, book, holeParse.holes, material, assumptions);
  }
  if (family === "box") {
    if (loadParse.loads.length || holeParse.holes.mentioned) return null;
    return buildBox(text, book, material, assumptions);
  }
  if (holeParse.holes.mentioned) return null;
  return buildBeam(text, book, loadParse.loads, material, assumptions);
}
