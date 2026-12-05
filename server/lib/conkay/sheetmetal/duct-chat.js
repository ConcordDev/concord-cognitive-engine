// server/lib/conkay/sheetmetal/duct-chat.js
//
// A duct request in ConKay chat ("make me a 24x12 duct with a 90 and a
// transition to 18 round") → the SM3 takeoff and SM4 shop output on the
// user's own chart, or the plain list of what is still needed.
//
// parseDuctRequest reads only what the words say, deterministically (no
// language model): sizes, straight runs and their lengths, elbows (angle,
// style, throat radius, vanes), transitions, and the job values (pressure
// class, seam, connector, stock sheet). Anything not said is a need, never a
// default: a straight with no length, an elbow with no style, a job with no
// pressure class. Sizes are read in inches; a message in millimetres is asked
// to give inches (the shop chart decides the unit, and chat does not convert).
//
// ductChatTurn runs it: with every piece and job value stated it calls the
// shop output (the same code as conkay_sheetmetal.duct-shop-output) and
// returns the job sheet, its evidence and what to confirm; otherwise it
// returns the needs, merged with the takeoff's own (chart, class not in the
// chart, ...) when the pieces are complete enough to ask it.

const NUM = String.raw`(\d+(?:\.\d+)?)`;
const IN = String.raw`(?:"|''|\s*in(?:ch(?:es)?)?\.?(?![a-z]))`;
const FT = String.raw`(?:'|\s*f(?:ee|oo)?t\b)`;
const ELBOW_ANGLES = new Set([90, 60, 45, 30, 22.5]);

export const DUCT_WORD_RE = /\bduct(?:s|work|ing)?\b/i;

/** Text normalised for matching: lower case, × → x, curly quotes straight. */
const norm = (t) => String(t || "").toLowerCase().replace(/[×✕]/g, "x").replace(/[“”″]/g, '"').replace(/[‘’′]/g, "'");

/** A duct request: the word duct (or ductwork) and a duct size. */
export function detectDuctRequest(text) {
  const t = norm(text);
  if (!DUCT_WORD_RE.test(t)) return false;
  return new RegExp(String.raw`${NUM}\s*(?:${IN})?\s*x\s*${NUM}`).test(t) || new RegExp(String.raw`${NUM}\s*(?:${IN})?\s*(?:round|dia\b|diameter)`).test(t);
}

function findAll(re, t) {
  const out = [];
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  let m;
  while ((m = g.exec(t))) { out.push({ m, start: m.index, end: m.index + m[0].length }); if (m[0].length === 0) g.lastIndex++; }
  return out;
}
const overlaps = (a, spans) => spans.some((s) => a.start < s.end && s.start < a.end);
const one = (re, t) => { const m = t.match(re); return m ? { value: Number(m[1]), from: m[0].trim() } : null; };

/**
 * The duct request read from the words. Returns
 * { pieces: [{ kind, ..., words, missing: [..] }], job, understood: [{ what, value, from }], needs: [{ field, why }] }.
 */
export function parseDuctRequest(text) {
  const t = norm(text);
  const understood = [], needs = [];
  const say = (what, value, from) => understood.push({ what, value, from });
  const need = (field, why) => needs.push({ field, why });
  const used = [];

  if (/\bmm\b|millimet/.test(t)) need("units", "chat reads duct sizes in inches; give the sizes in inches (or run the takeoff directly in the chart's units)");

  // stock sheet first, so its size is not read as a duct
  const job = {};
  const stock = findAll(new RegExp(String.raw`${NUM}\s*(${IN}|${FT})?\s*x\s*${NUM}\s*(${IN}|${FT})?\s*(?:stock|sheets?|sheet stock)\b`), t)[0];
  if (stock) {
    const ft = /'|f(ee|oo)?t/.test(`${stock.m[2] || ""}${stock.m[4] || ""}`);
    job.stock = { width: Number(stock.m[1]) * (ft ? 12 : 1), length: Number(stock.m[3]) * (ft ? 12 : 1) };
    say("stock sheet", `${job.stock.width} × ${job.stock.length} in`, stock.m[0].trim());
    used.push(stock);
  }

  // job values
  const pc = one(new RegExp(String.raw`pressure class\s*(?:of\s*)?\+?${NUM}`), t)
    || one(new RegExp(String.raw`\+?${NUM}\s*(?:"|in(?:ch(?:es)?)?\.?)?\s*(?:w\.?\s?g\b|w\.?\s?c\b|water)`), t);
  if (pc) { job.pressureClass = pc.value; say("pressure class", `${pc.value}`, pc.from); }
  const seamType = /pittsburgh/.test(t) ? "pittsburgh" : /snap[\s-]*lock/.test(t) ? "snap_lock" : null;
  const pocket = one(new RegExp(String.raw`pocket\s*(?:of\s*)?${NUM}`), t);
  const flange = one(new RegExp(String.raw`flange\s*(?:of\s*)?${NUM}`), t);
  if (seamType) say("seam type", seamType, seamType === "pittsburgh" ? "pittsburgh" : "snap lock");
  if (pocket) say("seam pocket", pocket.value, pocket.from);
  if (flange) say("seam flange", flange.value, flange.from);
  if (seamType && pocket && flange) job.seam = { type: seamType, pocket: pocket.value, flange: flange.value };
  const slipDrive = /\bs(?:lip)?[\s-]*(?:and|&|n)[\s-]*drive\b/.test(t);
  const endA = one(new RegExp(String.raw`end allowance\s*(?:of\s*)?${NUM}`), t);
  const driveX = one(new RegExp(String.raw`drive (?:extra|turn[\s-]*over|allowance)\s*(?:of\s*)?${NUM}`), t);
  if (slipDrive) say("connector", "slip_drive", "slip and drive");
  if (endA) say("connector end allowance", endA.value, endA.from);
  if (driveX) say("drive extra", driveX.value, driveX.from);
  if (slipDrive && endA) job.connector = { type: "slip_drive", endAllowance: endA.value, ...(driveX ? { driveExtra: driveX.value } : {}) };
  if (/outside (?:dimension|size|dim)/.test(t)) { job.sizeBasis = "outside"; say("size basis", "outside", "outside dimensions"); }
  else if (/\b(?:inside|airway|clear) (?:dimension|size|dim)/.test(t)) { job.sizeBasis = "inside"; say("size basis", "inside", "inside dimensions"); }
  if (/one[\s-]*piece|\bwrap(?:ped)?\b/.test(t)) { job.construction = "one_piece"; say("straight construction", "one_piece", "one piece"); }
  else if (/two[\s-]*(?:l|ell|piece)s?\b|l[\s-]*shaped/.test(t)) { job.construction = "two_L"; say("straight construction", "two_L", "two L"); }
  const vanes = one(new RegExp(String.raw`vanes?\s*(?:at|every|@|spaced(?:\s+at)?)\s*${NUM}`), t);
  if (vanes) { job.vaneSpacing = vanes.value; say("vane spacing", vanes.value, vanes.from); }
  const gore = one(new RegExp(String.raw`gore allowance\s*(?:of\s*)?${NUM}`), t);
  if (gore) { job.goreAllowance = gore.value; say("gore allowance", gore.value, gore.from); }

  // piece anchors, in the order they are said
  const anchors = [];
  const transitions = findAll(/\btransition(?:s)?\b(?:\s+(?:piece|fitting))?\s*(?:to|down to|up to|into|from [^,.;]*? to)\s*/, t);
  const rect = new RegExp(String.raw`${NUM}\s*(?:${IN})?\s*x\s*${NUM}\s*(?:${IN})?`);
  const round = new RegExp(String.raw`${NUM}\s*(?:${IN})?\s*(?:round|dia\b|diameter)`);
  for (const tr of transitions) {
    const after = t.slice(tr.end);
    const r = after.match(new RegExp(`^${rect.source}`)), o = after.match(new RegExp(`^${round.source}`));
    const target = o ? { shape: "round", diameter: Number(o[1]), len: o[0].length } : r ? { shape: "rect", width: Number(r[1]), height: Number(r[2]), len: r[0].length } : null;
    const span = { start: tr.start, end: tr.end + (target?.len || 0) };
    used.push(span);
    anchors.push({ type: "transition", at: tr.start, target, from: t.slice(span.start, span.end).trim() });
  }
  for (const s of findAll(rect, t)) if (!overlaps(s, used)) { anchors.push({ type: "size", at: s.start, size: { shape: "rect", width: Number(s.m[1]), height: Number(s.m[2]) }, from: s.m[0].trim() }); used.push(s); }
  for (const s of findAll(round, t)) if (!overlaps(s, used)) { anchors.push({ type: "size", at: s.start, size: { shape: "round", diameter: Number(s.m[1]) }, from: s.m[0].trim() }); used.push(s); }
  for (const e of findAll(new RegExp(String.raw`(?:\b(?:a|an|one)\s+${NUM}\s*(?:°|deg(?:ree)?s?\b)?(?:\s*(?:elbows?|ells?|bends?|turns?)\b)?|${NUM}\s*(?:°|deg(?:ree)?s?\b)?\s*(?:elbows?|ells?|bends?|turns?)\b)`), t)) {
    if (overlaps(e, used)) continue;
    const angle = Number(e.m[1] ?? e.m[2]);
    if (!ELBOW_ANGLES.has(angle)) continue;
    anchors.push({ type: "elbow", at: e.start, angle, from: e.m[0].trim() });
    used.push(e);
  }
  if (/\boffsets?\b/.test(t)) need("offset", "chat does not read offsets yet: give each offset as a takeoff piece (rect_offset or round_offset, with its direction and length)");
  anchors.sort((a, b) => a.at - b.at);

  // lengths: each goes to the nearest piece it was said next to
  const lengths = findAll(new RegExp(String.raw`${NUM}\s*(${FT}|${IN})\s*(?:long|run|length|of (?:straight|duct))?(?!\s*x)`), t)
    .filter((l) => !overlaps(l, used) && (/'|f(ee|oo)?t/.test(l.m[2]) || /long|run|length|of /.test(l.m[0])))
    .map((l) => ({ at: l.start, value: Number(l.m[1]) * (/'|f(ee|oo)?t/.test(l.m[2]) ? 12 : 1), from: l.m[0].trim() }));

  // build the pieces, carrying the current size forward
  const noStraight = /\bno straight\b|\bfittings only\b|\bjust (?:the )?fittings\b/.test(t);
  const pieces = [];
  let current = null;
  for (const a of anchors) {
    if (a.type === "size") {
      current = a.size;
      if (noStraight) continue;
      pieces.push(current.shape === "rect"
        ? { kind: "rect_straight", width: current.width, height: current.height, length: null, at: a.at, words: a.from }
        : { kind: "round_straight", diameter: current.diameter, length: null, at: a.at, words: a.from });
    } else if (a.type === "elbow") {
      if (!current) { need("elbow size", `"${a.from}": say the duct size the elbow is on`); continue; }
      pieces.push(current.shape === "rect"
        ? { kind: "rect_elbow", style: null, width: current.width, height: current.height, angleDeg: a.angle, at: a.at, words: a.from }
        : { kind: "round_elbow", diameter: current.diameter, angleDeg: a.angle, centerlineRadius: null, gores: null, at: a.at, words: a.from });
    } else if (a.type === "transition") {
      if (!current || !a.target) { need("transition sizes", `"${a.from}": say both ends of the transition (for example "a transition from 24x12 to 18 round")`); continue; }
      if (current.shape === "round") { need("transition", `"${a.from}": the takeoff develops transitions from a rectangular end; a round-to-${a.target.shape} transition is not built yet`); current = a.target; continue; }
      pieces.push(a.target.shape === "round"
        ? { kind: "rect_round_transition", from: { width: current.width, height: current.height }, toDiameter: a.target.diameter, length: null, at: a.at, words: a.from }
        : { kind: "rect_transition", from: { width: current.width, height: current.height }, to: { width: a.target.width, height: a.target.height }, length: null, at: a.at, words: a.from });
      current = a.target;
    }
  }
  for (const l of lengths) {
    const open = pieces.filter((p) => "length" in p && p.length === null);
    if (!open.length) break;
    const nearest = open.reduce((b, p) => (Math.abs(p.at - l.at) < Math.abs(b.at - l.at) ? p : b));
    nearest.length = l.value;
    say(`length of ${describe(nearest)}`, `${l.value} in`, l.from);
  }

  // elbow details
  const style = /square[\s-]*throat|\bvaned?\b|\bvanes\b/.test(t) ? "square_throat" : /\bradius\b|\bsmooth\b|\bcurved\b/.test(t) ? "radius" : null;
  const throat = one(new RegExp(String.raw`throat radius\s*(?:of\s*)?${NUM}`), t) || one(new RegExp(String.raw`${NUM}\s*(?:${IN})?\s*throat\b`), t);
  const clr = one(new RegExp(String.raw`(?:centerline|centreline|clr)\s*(?:radius)?\s*(?:of\s*)?${NUM}`), t);
  const clrD = one(new RegExp(String.raw`${NUM}\s*d\s*(?:radius|clr|centerline|centreline)\b`), t);
  const gores = one(/(\d+)[\s-]*(?:gores?|piece|sections?)\b/, t);
  for (const p of pieces) {
    if (p.kind === "rect_elbow") {
      if (style) { p.style = style; say(`style of ${describe(p)}`, style, style === "radius" ? "radius" : "square throat / vanes"); }
      if (p.style === "radius" && throat) { p.throatRadius = throat.value; say(`throat radius of ${describe(p)}`, throat.value, throat.from); }
      if (p.style === "square_throat") { p.legIn = 0; p.legOut = 0; }
    }
    if (p.kind === "round_elbow") {
      if (clr) p.centerlineRadius = clr.value; else if (clrD) p.centerlineRadius = clrD.value * p.diameter;
      if (gores) p.gores = gores.value;
    }
  }

  // what each piece still needs
  for (const [i, p] of pieces.entries()) {
    const at = `piece ${i + 1} (${describe(p)})`;
    p.missing = [];
    if ("length" in p && p.length === null) { p.missing.push("length"); need(`${at}: length`, `how long the ${describe(p)} is (or say there is no straight run)`); }
    if (p.kind === "rect_elbow" && !p.style) { p.missing.push("style"); need(`${at}: elbow style`, "radius elbow (with its throat radius) or square-throat elbow with turning vanes"); }
    if (p.kind === "rect_elbow" && p.style === "radius" && !p.throatRadius) { p.missing.push("throatRadius"); need(`${at}: throat radius`, "the inside (throat) radius of the radius elbow"); }
    if (p.kind === "round_elbow") {
      if (!p.centerlineRadius) { p.missing.push("centerlineRadius"); need(`${at}: centerline radius`, "the elbow's centerline radius (for example 1.5D)"); }
      if (!p.gores) { p.missing.push("gores"); need(`${at}: gores`, "how many gores the elbow has"); }
    }
  }
  if (!pieces.length && !needs.some((n) => n.field === "units")) need("pieces", "say the duct size and the fittings (for example: a 24x12 duct 10 ft long with a 90 radius elbow)");

  // job values not said (the takeoff asks for the same; asking now gets them all in one reply)
  if (job.pressureClass === undefined) need("job.pressureClass", "the pressure class the duct is built for (for example 2 in. w.g.): it picks the gauge and reinforcement from the shop chart");
  if (!job.seam) need("job.seam", `the longitudinal seam: Pittsburgh or snap lock, with the shop's pocket and flange allowances${seamType ? ` (heard ${seamType}${pocket ? `, pocket ${pocket.value}` : ""}${flange ? `, flange ${flange.value}` : ""})` : ""}`);
  if (!job.connector) need("job.connector", `the transverse connector: slip and drive, with its end allowance${slipDrive ? " (heard slip and drive)" : ""}`);
  if (!job.stock) need("job.stock", "the stock sheet size, for example 48x120 sheets");
  if (pieces.some((p) => p.kind === "rect_elbow" && p.style === "square_throat") && job.vaneSpacing === undefined) need("job.vaneSpacing", "the turning-vane spacing (for example vanes at 3.25)");
  if (pieces.some((p) => p.kind === "round_elbow") && job.goreAllowance === undefined) need("job.goreAllowance", "the allowance at each gore joint");

  const clean = pieces.map(({ at: _a, words, missing, ...p }) => ({ ...p, words, missing }));
  return { pieces: clean, job, understood, needs, units: "in" };
}

function describe(p) {
  const r = (w, h) => `${w}x${h}`;
  switch (p.kind) {
    case "rect_straight": return `${r(p.width, p.height)} straight`;
    case "round_straight": return `${p.diameter} round straight`;
    case "rect_elbow": return `${r(p.width, p.height)} ${p.angleDeg}° elbow`;
    case "round_elbow": return `${p.diameter} round ${p.angleDeg}° elbow`;
    case "rect_round_transition": return `${r(p.from.width, p.from.height)} to ${p.toDiameter} round transition`;
    case "rect_transition": return `${r(p.from.width, p.from.height)} to ${r(p.to.width, p.to.height)} transition`;
    default: return p.kind;
  }
}

const mergeNeeds = (mine, theirs) => {
  const fields = new Set(theirs.map((n) => n.field));
  return [...theirs, ...mine.filter((n) => !fields.has(n.field))];
};

/**
 * One chat turn: parse, then the shop output when everything is stated.
 * runOutput(params) → duct-shop-output's result; listCharts() → the user's galvanized charts (for the
 * no-chart message when the pieces are not complete enough to run anything).
 */
export async function ductChatTurn({ text, runOutput, listCharts, noChartMessage }) {
  const p = parseDuctRequest(text);
  const pieces = p.pieces.map(({ missing: _m, words: _w, ...x }) => x);
  const allStated = p.pieces.length > 0 && p.pieces.every((x) => x.missing.length === 0) && !p.needs.some((n) => ["units", "offset", "transition", "transition sizes", "elbow size"].includes(n.field));
  const base = { kind: "duct-takeoff", understood: p.understood, request: { job: p.job, pieces: p.pieces } };
  if (allStated) {
    const out = await runOutput({ job: { ...p.job, units: "in" }, pieces, title: "Duct from chat" });
    if (out.status === "complete") {
      const tk = out.takeoff;
      return {
        ...base, status: "complete", request: { job: { ...p.job, units: "in" }, pieces }, toConfirm: out.toConfirm, jobSheet: { html: out.jobSheet.html },
        evidence: {
          chart: tk.chart, units: tk.units, totals: tk.totals, cleats: tk.cleats,
          pieces: tk.pieces.map((x) => ({ piece: x.piece, kind: x.kind, style: x.style, gauge: x.gauge, reinforcement: x.reinforcement, parts: x.parts.map((q) => ({ name: q.name, qty: q.qtyTotal, blank: q.blank, area: q.area })), formulas: x.formulas, ...(x.vanes ? { vanes: x.vanes } : {}) })),
          formulas: tk.formulas, assumptions: tk.assumptions, validation: tk.validation,
        },
        cutListCsv: out.cutList.csv,
      };
    }
    const needs = mergeNeeds(p.needs, out.needs || []);
    return { ...base, status: "needs_input", needs, toConfirm: needs.map((n) => ({ item: n.field, kind: "missing", why: n.why })), message: out.message };
  }
  const charts = await listCharts();
  const needs = charts.length ? p.needs : [{ field: "chart", why: noChartMessage }, ...p.needs];
  return { ...base, status: "needs_input", needs, toConfirm: needs.map((n) => ({ item: n.field, kind: "missing", why: n.why })), ...(charts.length ? {} : { message: noChartMessage }) };
}
