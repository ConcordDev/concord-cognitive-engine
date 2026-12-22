/**
 * ConKay workspace commands — the deterministic half of the workspace
 * conversation.
 *
 * "Reduce web thickness to 8 mm and re-run the FEA" is an edit to a real
 * parametric study, not a question for a language model: it is parsed here,
 * applied to the study, and the study is re-solved by engineering.beamStudy.
 * Anything this parser does not recognise goes to the ConKay agent instead,
 * so nothing is guessed. Pure functions, no I/O.
 */

import { namesNonBeamObject } from './new-design-intent';
import { bareNumberNeedsUnit, unitClarification } from './proving-ground';

export type BeamSupport = 'simply-supported' | 'cantilever' | 'fixed';

export interface BeamDims {
  length: number;
  height: number;
  flangeWidth: number;
  flangeThickness: number;
  webThickness: number;
}

export interface MaterialOption {
  id: string;
  label: string;
}

export interface WorkspaceCommand {
  dims: Partial<BeamDims>;
  loadN?: number;
  support?: BeamSupport;
  materialId?: string;
  /** Required safety factor stated in the prompt ("safety factor of 1.5"). */
  requiredSafetyFactor?: number;
  run: boolean;
  save: boolean;
  keep: boolean;
  /** One plain-language line per recognised edit, in the order given. */
  changes: string[];
  /** Number+unit tokens in the prompt that did not change the study. */
  unapplied?: string[];
  /** Sentence the conversation shows when `unapplied` is non-empty. */
  unappliedNote?: string;
  /** Bare dimensional number refused pending a unit (Proving Ground step 2). */
  unitClarification?: string;
}

export const DIM_LABELS: Record<keyof BeamDims, { symbol: string; name: string }> = {
  length: { symbol: 'L', name: 'length' },
  height: { symbol: 'D', name: 'depth' },
  flangeWidth: { symbol: 'W', name: 'flange width' },
  flangeThickness: { symbol: 't_f', name: 'flange thickness' },
  webThickness: { symbol: 't_w', name: 'web thickness' },
};

export const SUPPORT_LABELS: Record<BeamSupport, string> = {
  'simply-supported': 'Simply supported',
  cantilever: 'Cantilever',
  fixed: 'Fixed both ends',
};

// Longest phrases first so "flange thickness" wins over "flange".
const DIM_PATTERNS: Array<{ key: keyof BeamDims; re: string }> = [
  { key: 'webThickness', re: 'web\\s+thickness|web\\s+thk|t_?w' },
  { key: 'flangeThickness', re: 'flange\\s+thickness|flange\\s+thk|t_?f|flanges' },
  { key: 'flangeWidth', re: 'flange\\s+width|width|w|b_?f' },
  { key: 'height', re: 'height|depth|d' },
  { key: 'length', re: 'length|span|l' },
];

const NUM = '(-?\\d+(?:\\.\\d+)?)';
// Longest spellings first. "3 m", "3 meter", "3 metres", "3000 mm", "10 ft".
const LEN_UNITS = 'millimeters|millimetres|millimeter|millimetre|centimeters|centimetres|centimeter|centimetre|meters|metres|meter|metre|mm|cm|m|feet|foot|ft|inches|inch|in|"';
const LEN_UNIT = `(${LEN_UNITS})?`;
const G_N_PER_KG = 9.80665;

function toMm(value: number, unit: string | undefined): number {
  switch ((unit || 'mm').toLowerCase()) {
    case 'cm': case 'centimeter': case 'centimeters': case 'centimetre': case 'centimetres': return value * 10;
    case 'm': case 'meter': case 'meters': case 'metre': case 'metres': return value * 1000;
    case 'millimeter': case 'millimeters': case 'millimetre': case 'millimetres': return value;
    case 'ft': case 'feet': case 'foot': return value * 304.8;
    case 'in': case 'inch': case 'inches': case '"': return value * 25.4;
    default: return value;
  }
}

function toN(value: number, unit: string): number {
  switch (unit.toLowerCase()) {
    case 'kn': return value * 1e3;
    case 'mn': return value * 1e6;
    case 'lbf': case 'lb': case 'lbs': return value * 4.4482216;
    case 'kip': case 'kips': return value * 4448.2216;
    case 'kg': return value * G_N_PER_KG;
    case 't': case 'ton': case 'tons': case 'tonne': case 'tonnes': return value * 1000 * G_N_PER_KG;
    default: return value;
  }
}

const round = (v: number) => Math.round(v * 1000) / 1000;

export function formatMm(v: number): string {
  return `${round(v)} mm`;
}

export function formatForce(n: number): string {
  return Math.abs(n) >= 1000 ? `${round(n / 1000)} kN` : `${round(n)} N`;
}

/**
 * Parse one message against the current dims. Returns null when the message
 * holds no workspace command at all — the caller then asks the agent.
 */
export function parseWorkspaceCommand(
  text: string,
  current: BeamDims,
  materials: MaterialOption[] = [],
  currentMaterialId?: string,
): WorkspaceCommand | null {
  const src = ` ${String(text || '').replace(/\s+/g, ' ').trim()} `;
  if (!src.trim()) return null;
  // "show me the car", "a 30 m footbridge": another object, not an edit of this beam.
  if (namesNonBeamObject(src) && !/\b(?:i-?beam|beam|girder|joist|lintel)s?\b/i.test(src)) return null;
  const lower = src.toLowerCase();
  const cmd: WorkspaceCommand = { dims: {}, run: false, save: false, keep: false, changes: [] };
  const consumed: Array<[number, number]> = [];
  const mark = (m: RegExpExecArray | null) => {
    if (m) consumed.push([m.index, m.index + m[0].length]);
  };

  for (const { key, re } of DIM_PATTERNS) {
    if (cmd.dims[key] !== undefined) continue;
    // "<dim> to 8 mm" / "<dim> = 8" / "<dim> at 15 mm" / "<dim> 8mm"
    const abs = new RegExp(`(?:^|[^a-z_])(?:${re})\\s*(?:to|=|:|at|of|is)?\\s*${NUM}\\s*${LEN_UNIT}(?![a-z])`, 'i');
    // "increase/reduce <dim> by 2 mm"
    const rel = new RegExp(`(increase|raise|grow|thicken|widen|lengthen|reduce|decrease|lower|shrink|thin|cut|shorten)\\s+(?:the\\s+)?(?:${re})\\s+by\\s+${NUM}\\s*${LEN_UNIT}(?![a-z])`, 'i');
    const r = rel.exec(src);
    if (r && !r[3] && bareNumberNeedsUnit(Number(r[2]), current[key])) {
      mark(r);
      cmd.unitClarification = unitClarification(DIM_LABELS[key].name, Number(r[2]), current[key]);
      continue;
    }
    if (r) {
      mark(r);
      const sign = /increase|raise|grow|thicken|widen|lengthen/i.test(r[1]) ? 1 : -1;
      const next = current[key] + sign * toMm(Number(r[2]), r[3]);
      cmd.dims[key] = round(next);
      if (round(next) !== current[key]) cmd.changes.push(`${DIM_LABELS[key].symbol} = ${formatMm(next)}`);
      continue;
    }
    const a = abs.exec(src);
    if (a && !a[2] && !/[a-z]_[a-z]\s*=/.test(a[0].toLowerCase()) && bareNumberNeedsUnit(Number(a[1]), current[key])) {
      mark(a);
      cmd.unitClarification = unitClarification(DIM_LABELS[key].name, Number(a[1]), current[key]);
      continue;
    }
    if (a) {
      mark(a);
      const v = toMm(Number(a[1]), a[2]);
      cmd.dims[key] = round(v);
      // "Keep flanges at 15 mm" restates a value: recorded, not reported as an edit.
      if (round(v) !== current[key]) cmd.changes.push(`${DIM_LABELS[key].symbol} = ${formatMm(v)}`);
    }
  }

  // "4 m span" / "4 m long" / "12 ft span" — the number comes before the word.
  // Also "a 3 m simply supported aluminum beam": a length followed, within a
  // few words, by beam/girder/joist, unless one of those words names another
  // dimension ("a 300 mm deep beam" is a depth, not a span).
  if (cmd.dims.length === undefined) {
    const trail = new RegExp(`${NUM}\\s*(${LEN_UNITS})\\s*(?:span|long|length)\\b`, 'i');
    const beam = new RegExp(`${NUM}\\s*(${LEN_UNITS})(?![a-z])((?:\\s+[a-z][a-z-]*){0,4}?)\\s+(?:i-?beam|beam|girder|joist|lintel)s?\\b`, 'i');
    let t = trail.exec(src);
    if (!t) {
      const b = beam.exec(src);
      if (b && !/\b(?:deep|depth|tall|high|height|wide|width|thick|thickness|flange|web|diameter|dia)\b/i.test(b[3] || '')) t = b;
    }
    if (t) {
      mark(t);
      const v = toMm(Number(t[1]), t[2]);
      cmd.dims.length = round(v);
      if (round(v) !== current.length) cmd.changes.push(`${DIM_LABELS.length.symbol} = ${formatMm(v)}`);
    }
  }

  const load = /(?:load|force|p|carrying|carries|holds|holding)\s*(?:to|=|:|of|at|is|a)?\s*(\d+(?:\.\d+)?)\s*(tonnes|tonne|tons|ton|kn|mn|lbf|lbs|kips|kip|kg|lb|n|t)(?![a-z])/i.exec(src)
    || /(?:^|\s)(\d+(?:\.\d+)?)\s*(tonnes|tonne|kn|mn|lbf|kips|kip|kg)(?![a-z])/i.exec(src);
  if (!load && !cmd.unitClarification) {
    const bareLoad = /(?:load|force)\s*(?:to|=|:|of|at|is)?\s*(\d+(?:\.\d+)?)(?![\d.a-z])/i.exec(src);
    if (bareLoad) cmd.unitClarification = `load = ${bareLoad[1]} what — N, kN, or kg? I did not apply it. Say e.g. “load to ${bareLoad[1]} kN”.`;
  }
  if (load) {
    mark(load);
    cmd.loadN = round(toN(Number(load[1]), load[2]));
    cmd.changes.push(`load = ${formatForce(cmd.loadN)}`);
  }

  if (/cantilever/.test(lower)) cmd.support = 'cantilever';
  else if (/fixed[\s-]+(?:fixed|both|at both|each)|both ends fixed|clamped/.test(lower)) cmd.support = 'fixed';
  else if (/simply[\s-]*supported|pinned|pin[\s-]+roller/.test(lower)) cmd.support = 'simply-supported';
  if (cmd.support) cmd.changes.push(`support = ${SUPPORT_LABELS[cmd.support].toLowerCase()}`);

  const mat = matchMaterial(lower, materials) || matchMaterialFamily(lower, materials, currentMaterialId);
  if (mat && mat.id !== currentMaterialId) {
    cmd.materialId = mat.id;
    cmd.changes.push(`material = ${mat.label}`);
  } else if (mat) {
    cmd.materialId = mat.id;
  }

  const sf = parseSafetyFactor(src);
  if (sf.value !== null) {
    mark(sf.match);
    cmd.requiredSafetyFactor = sf.value;
    cmd.changes.push(`required SF = ${sf.value}`);
  }

  cmd.run = /\b(?:re-?run|run|solve|re-?solve|analy[sz]e|re-?analy[sz]e|recompute)\b/i.test(src) || /^\s*fea\s*$/i.test(src);
  cmd.save = /\bsave\b[^.]*\b(?:model|part)\b/i.test(src);
  cmd.keep = /\b(?:keep|save|cite|record)\b[^.]*\bdtu\b/i.test(src);

  const anything = cmd.changes.length > 0 || Object.keys(cmd.dims).length > 0 || cmd.run || cmd.save || cmd.keep || Boolean(cmd.unitClarification);
  if (!anything) return null;

  const unapplied: string[] = [];
  const tokenRe = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${LEN_UNITS}|tonnes|tonne|tons|ton|kn|mn|lbf|lbs|kips|kip|kg|lb|n|t)(?![a-z])`, 'gi');
  let token: RegExpExecArray | null;
  while ((token = tokenRe.exec(src)) !== null) {
    const a = token.index;
    const b = a + token[0].length;
    const used = consumed.some(([s, e]) => a < e && b > s);
    if (!used) unapplied.push(token[0].trim());
  }
  if (unapplied.length) {
    cmd.unapplied = unapplied;
    const list = unapplied.join(', ');
    cmd.unappliedNote = unapplied.length === 1
      ? `Not applied: ${list}. That number was in the prompt and did not change the study.`
      : `Not applied: ${list}. Those numbers were in the prompt and did not change the study.`;
  }
  return cmd;
}

/** Conversation lead: applied edits, then any number the parser left unused. */
export function formatWorkspaceLead(cmd: WorkspaceCommand): string {
  const parts: string[] = [];
  if (cmd.changes.length) parts.push(`Update applied: ${cmd.changes.join(', ')}.`);
  if (cmd.unappliedNote) parts.push(cmd.unappliedNote);
  return parts.length ? `${parts.join(' ')} ` : '';
}

function materialTokens(m: MaterialOption): string[] {
  return `${m.id} ${m.label}`.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
}

/**
 * Name a material only when the message holds a token that identifies exactly
 * one library entry ("a36", "6061", "titanium", "concrete"). Words shared by
 * several entries ("steel", "aluminum") never pick one, and quantities with a
 * unit ("300 mm", "50 kN") are removed first so a dimension is never read as
 * a grade.
 */
function matchMaterial(lower: string, materials: MaterialOption[]): MaterialOption | null {
  const text = lower.replace(/\d+(?:\.\d+)?\s*(?:mm|cm|m|ft|feet|foot|in|tonnes|tonne|tons|ton|kn|mn|n|lbf|lbs|lb|kips|kip|kg|t|mpa|gpa|ksi)(?![a-z])/g, ' ');
  const owners = new Map<string, Set<string>>();
  for (const m of materials) {
    for (const t of new Set(materialTokens(m))) {
      if (!owners.has(t)) owners.set(t, new Set());
      owners.get(t)!.add(m.id);
    }
  }
  let best: { m: MaterialOption; score: number } | null = null;
  for (const m of materials) {
    for (const t of new Set(materialTokens(m))) {
      if (owners.get(t)!.size !== 1) continue;
      if (t.length < 3) continue; // "3d", "ti", "4v" are too short to name a material
      if (!new RegExp(`(?:^|[^a-z0-9])${t}(?![a-z0-9])`).test(text)) continue;
      const score = (/\d/.test(t) ? 100 : 0) + t.length;
      if (!best || score > best.score) best = { m, score };
    }
  }
  return best ? best.m : null;
}

/**
 * A material family word with no grade ("aluminum", "steel", "stainless",
 * "timber") picks the library's default entry for that family. The current
 * material is kept when it is already in the family ("steel" on A36 stays A36).
 */
const FAMILY_DEFAULTS: Array<{ re: RegExp; family: RegExp; prefer: string[] }> = [
  { re: /\balumin(?:i)?um\b|\balu\b/, family: /alumin/, prefer: ['aluminum-6061-t6', '6061'] },
  { re: /\bstainless\b/, family: /stainless/, prefer: ['stainless-304', '304'] },
  { re: /\bsteel\b/, family: /^steel|structural steel|alloy steel/, prefer: ['steel-a992', 'a992', 'steel-a36'] },
  { re: /\btitanium\b/, family: /titanium/, prefer: ['titanium-ti6al4v'] },
  { re: /\b(?:timber|lumber|wood(?:en)?)\b/, family: /fir|wood|lumber|timber/, prefer: ['douglas-fir'] },
  { re: /\bcarbon[\s-]+fib(?:er|re)\b|\bcfrp\b/, family: /cfrp|carbon fib/, prefer: ['cfrp'] },
  { re: /\bconcrete\b/, family: /concrete/, prefer: ['concrete-30mpa'] },
];

function matchMaterialFamily(lower: string, materials: MaterialOption[], currentId?: string): MaterialOption | null {
  const stainless = /\bstainless\b/.test(lower);
  for (const f of FAMILY_DEFAULTS) {
    if (!f.re.test(lower)) continue;
    if (f.family.source.startsWith('^steel') && stainless) continue; // "stainless steel" is not carbon steel
    const inFamily = materials.filter((m) => f.family.test(`${m.id} ${m.label}`.toLowerCase()) && !(f.family.source.startsWith('^steel') && /stainless/.test(`${m.id} ${m.label}`.toLowerCase())));
    if (!inFamily.length) continue;
    const cur = inFamily.find((m) => m.id === currentId);
    if (cur) return cur;
    for (const p of f.prefer) {
      const hit = inFamily.find((m) => m.id === p) || inFamily.find((m) => m.id.includes(p) || m.label.toLowerCase().includes(p));
      if (hit) return hit;
    }
    return inFamily[0];
  }
  return null;
}

// Same phrasings as the server's conkay_design parser
// (server/lib/conkay/nlp-design-intent.js parseSafetyFactor, PR #1286).
// The workspace sends the number; the server computes PASS/FAIL with it.
const SF_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const SF_NUM = '(\\d+(?:\\.\\d+)?|one|two|three|four|five|six)';
const SF_PATTERNS = [
  new RegExp(`\\b(?:safety\\s+factor|factor\\s+of\\s+safety|fo?s|sf)\\s*(?:of|=|:|is|at|>=|≥)?\\s*(?:at\\s+least\\s+)?${SF_NUM}\\b`, 'i'),
  new RegExp(`\\b${SF_NUM}\\s*(?:x|×)?\\s*(?:safety\\s+factor|factor\\s+of\\s+safety)\\b`, 'i'),
];

export function parseSafetyFactor(text: string): { value: number | null; match: RegExpExecArray | null } {
  for (const re of SF_PATTERNS) {
    const m = re.exec(String(text || ''));
    if (!m) continue;
    const w = m[1].toLowerCase();
    const value = SF_WORDS[w] ?? Number(w);
    if (!Number.isFinite(value) || value < 1 || value > 20) return { value: null, match: m };
    return { value, match: m };
  }
  return { value: null, match: null };
}

/** Apply a parsed command to the current inputs. Validation is the server's job. */
export function applyWorkspaceCommand(
  cmd: WorkspaceCommand,
  current: { dims: BeamDims; loadN: number; support: BeamSupport; materialId: string; requiredSafetyFactor?: number | null },
) {
  return {
    dims: { ...current.dims, ...cmd.dims },
    loadN: cmd.loadN ?? current.loadN,
    support: cmd.support ?? current.support,
    materialId: cmd.materialId ?? current.materialId,
    ...((cmd.requiredSafetyFactor ?? current.requiredSafetyFactor) != null
      ? { requiredSafetyFactor: cmd.requiredSafetyFactor ?? current.requiredSafetyFactor }
      : {}),
  };
}

export interface BeamSafetyCheck {
  requiredSafetyFactor: number;
  stated: boolean;
  achievedSafetyFactor: number | null;
  governing: string | null;
  margin: number | null;
  marginPct: number | null;
  pass: boolean | null;
  verdict: string;
}

export interface BeamStudyResult {
  jobId: string | null;
  elapsedMs?: number;
  name: string;
  updatedAt: string;
  workspaceId?: string | null;
  dims: BeamDims;
  support: BeamSupport;
  loadN: number;
  loadNode?: string;
  material: { id: string; label: string; E: number; yield: number };
  section: { areaMm2: number; IxMm4: number; IyMm4: number };
  maxStressMPa: number;
  maxDeflectionMm: number;
  utilization: number;
  safetyFactor: number;
  pass: boolean;
  /** PASS/FAIL against the required safety factor (server: engineering.beamStudy). */
  safetyCheck?: BeamSafetyCheck;
  handCheck: {
    maxStressMPa: number;
    maxDeflectionMm: number;
    stressError: number;
    deflectionError: number;
    agrees: boolean;
    tolerance: number;
  };
  warnings: string[];
  utilizationByMember: Array<{ id: string; utilization: number; band?: string }>;
  dtuId?: string | null;
  analysisReceipt?: {
    solver: string;
    inputHash: string;
    units: string;
    assumptions: string[];
    outOfScope: string[];
  };
}

/**
 * Normalise a saved study (beamStudy-get) into the same shape a fresh run
 * returns. Null when the record is missing anything the workspace shows —
 * an incomplete record is not rendered as a result.
 */
export function studyFromSaved(saved: Record<string, unknown> | null | undefined): BeamStudyResult | null {
  if (!saved || typeof saved !== 'object') return null;
  const s = saved as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const sum = s.summary;
  const mat = s.materialInfo;
  if (!sum || !mat || !s.dims || !Array.isArray(s.utilizationByMember)) return null;
  if (![sum.maxStressMPa, sum.maxDeflectionMm, sum.utilization].every((v) => Number.isFinite(v))) return null;
  return {
    jobId: s.jobId ?? null,
    elapsedMs: s.elapsedMs,
    name: String(s.name || 'I-beam study'),
    updatedAt: String(s.updatedAt || ''),
    workspaceId: s.workspaceId ?? null,
    dims: s.dims,
    support: s.support,
    loadN: s.loadN,
    loadNode: s.loadNode,
    material: { id: mat.id, label: mat.label, E: mat.E, yield: mat.yield },
    section: s.section,
    ...sum,
    utilizationByMember: s.utilizationByMember,
    dtuId: s.dtuId ?? null,
    analysisReceipt: s.analysisReceipt ?? s.summary?.analysisReceipt ?? undefined,
  };
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/**
 * ConKay's reply after a solve, composed only from the solver's numbers.
 * `previous` (the last result) adds a signed change in stress when the
 * comparison is meaningful.
 */
export function describeStudy(r: BeamStudyResult, previous?: BeamStudyResult | null): string {
  const lines: string[] = [];
  let stress = `Max bending stress ${r.maxStressMPa.toFixed(1)} MPa`;
  if (previous && previous.maxStressMPa > 0 && previous.jobId !== r.jobId) {
    const d = (r.maxStressMPa - previous.maxStressMPa) / previous.maxStressMPa;
    if (Math.abs(d) >= 0.0005) stress += ` (${d > 0 ? '+' : ''}${(d * 100).toFixed(1)}%)`;
  }
  lines.push(`FEA complete. ${stress}, deflection ${r.maxDeflectionMm.toFixed(3)} mm.`);
  if (r.safetyCheck?.stated) lines.push(`${r.safetyCheck.verdict}`);
  lines.push(
    r.pass
      ? `Bending stress within yield for ${r.material.label}: utilization ${pct(r.utilization)}, safety factor ${r.safetyFactor.toFixed(2)}.`
      : `Exceeds yield for ${r.material.label}: utilization ${pct(r.utilization)}, safety factor ${r.safetyFactor.toFixed(2)}. This section does not carry the load.`,
  );
  lines.push(
    r.handCheck.agrees
      ? `The textbook formula gives ${r.handCheck.maxStressMPa.toFixed(1)} MPa, ${r.handCheck.maxDeflectionMm.toFixed(3)} mm — the solver agrees within ${pct(r.handCheck.tolerance)}.`
      : `The textbook formula gives ${r.handCheck.maxStressMPa.toFixed(1)} MPa, ${r.handCheck.maxDeflectionMm.toFixed(3)} mm, which differs from the solver by ${pct(Math.max(r.handCheck.stressError, r.handCheck.deflectionError))}. Treat this run with caution.`,
  );
  for (const w of r.warnings || []) lines.push(`Solver warning: ${w}`);
  return lines.join(' ');
}

/** Context block the agent receives with free-form questions. */
export function studyContext(inputs: {
  dims: BeamDims; loadN: number; support: BeamSupport; materialLabel: string;
}, result: BeamStudyResult | null): string {
  const d = inputs.dims;
  const parts = [
    'You are working inside the ConKay engineering workspace on a parametric I-beam study.',
    `Current inputs: L=${d.length} mm, D=${d.height} mm, W=${d.flangeWidth} mm, t_f=${d.flangeThickness} mm, t_w=${d.webThickness} mm, ${SUPPORT_LABELS[inputs.support].toLowerCase()}, point load ${formatForce(inputs.loadN)}, material ${inputs.materialLabel}.`,
  ];
  if (result) {
    parts.push(
      `Last solve (job ${result.jobId ?? 'unsaved'}): max bending stress ${result.maxStressMPa.toFixed(2)} MPa, deflection ${result.maxDeflectionMm.toFixed(4)} mm, utilization ${pct(result.utilization)}, safety factor ${result.safetyFactor.toFixed(2)}, ${result.pass ? 'passes' : 'fails'} yield; hand check ${result.handCheck.agrees ? 'agrees' : 'disagrees'}.`,
      'Stress is axial plus bending (P/A + Mc/I) at the extreme fibre, not von Mises. Do not invent results: to change the study, call run_lens_action with domain "engineering", action "beamStudy" and the full dims/material/support/loadN.',
    );
  } else {
    parts.push('No solve has run yet in this workspace.');
  }
  return parts.join('\n');
}

/**
 * Analyses the beam solver states as out of scope (server lib/conkay/
 * beam-study.js BEAM_OUT_OF_SCOPE, carried on every result's
 * analysisReceipt.outOfScope). A request naming one must decline BY NAME
 * (ConKay F6) — never be answered with a substituted bending solve.
 * `label` is how the surface names it; `receipt` is the receipt's code.
 */
export const OUT_OF_SCOPE_ANALYSES: Array<{ receipt: string; label: string; terms: RegExp }> = [
  { receipt: 'buckling_eigen', label: 'buckling / eigenvalue analysis', terms: /\b(?:buckling|eigen(?:value|frequency)?|critical\s+(?:buckling\s+)?load)\b/i },
  { receipt: 'modal', label: 'modal / vibration analysis', terms: /\b(?:modal|vibration|natural\s+frequency|resonance)\b/i },
  { receipt: 'thermal_stress', label: 'thermal stress analysis', terms: /\bthermal\s+(?:stress|expansion|load)/i },
  { receipt: 'contact', label: 'contact analysis', terms: /\bcontact\s+(?:stress|analysis|pressure)\b/i },
  { receipt: 'plasticity', label: 'plasticity analysis', terms: /\b(?:plasticity|plastic\s+(?:analysis|deformation|hinge))\b/i },
  { receipt: 'large_deflection', label: 'large-deflection analysis', terms: /\blarge[-\s]deflection\b/i },
  { receipt: 'dynamics', label: 'dynamic analysis', terms: /\b(?:dynamic|transient|impact|seismic)\s+(?:analysis|response|load)/i },
  { receipt: 'shell', label: 'shell-element analysis', terms: /\bshell\s+(?:element|model|analysis)\b/i },
  { receipt: 'solid', label: '3-D solid analysis', terms: /\b(?:solid|3-?d)\s+(?:element|mesh|analysis)\b/i },
];

/**
 * The out-of-scope analysis a message asks for, or null. Fires only when
 * the message also asks for an analysis to be performed (a check, a run, a
 * calculation, a "what is" question) — a question ABOUT the scope ("why is
 * buckling not checked?") is conversation, not a solve request, and goes
 * to the agent as before.
 */
export function detectOutOfScopeRequest(text: string): { receipt: string; label: string } | null {
  const t = String(text || '');
  const hit = OUT_OF_SCOPE_ANALYSES.find((a) => a.terms.test(t));
  if (!hit) return null;
  // "what is resonance in music", "the vibration in my car": the word, not an
  // analysis of this study. Those are Kay's to answer.
  if (/\b(?:music|musical|song|songs|sound|audio|guitar|piano|voice|vocal|singing|acoustic|instrument|room|speaker|radio|relationship|emotional|feel|feeling|vibe|vibes|car|engine|phone|washing machine)\b/i.test(t)) return null;
  if (/^\s*(?:what(?:'s| is| are)|explain|define|tell me about|how does)\b/i.test(t)
    && !/\b(?:beam|study|this|it|the part|my part|my beam)\b/i.test(t)
    && !/\b(?:run|do|perform|calculate|compute|check)\b/i.test(t)) return null;
  const asks = /\b(?:run|do|perform|check|calculate|compute|find|give|show|what(?:'s| is)|critical)\b/i.test(t)
    || /\b(?:check|analysis|load)\b/i.test(t);
  return asks ? { receipt: hit.receipt, label: hit.label } : null;
}

/** The decline text for an out-of-scope ask, citing the solver's stated scope. */
export function outOfScopeDecline(hit: { receipt: string; label: string }, outOfScope: string[] | undefined): string {
  const scope = (outOfScope && outOfScope.length > 0 ? outOfScope : OUT_OF_SCOPE_ANALYSES.map((a) => a.receipt))
    .map((code) => OUT_OF_SCOPE_ANALYSES.find((a) => a.receipt === code)?.label ?? code.replace(/_/g, ' '))
    .join(', ');
  return `The beam solver does not run ${hit.label} — its stated out-of-scope list is: ${scope}. `
    + 'I have not substituted a bending solve for it. The study is unchanged; ask for a bending edit or "run FEA" and I will solve what the solver covers.';
}
