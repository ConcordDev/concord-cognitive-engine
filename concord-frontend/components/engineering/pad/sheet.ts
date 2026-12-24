import { convertText, toServer, type Kind, type System } from './units';

/** What is typed on a sheet, as text, in the sheet's own units. Blank means not stated. */
export interface Fields {
  name: string; project: string; by: string;
  shape: string; height: string; flangeWidth: string; flangeThickness: string; webThickness: string;
  span: string; support: string; brace: string; material: string;
  point: string; spread: string; axial: string; K: string;
  deflectionRatio: string; requiredSf: string;
  boltDiaIn: string; boltCount: string; boltGrade: string; boltPlanes: string; boltLoad: string;
}
export interface Sheet { id: string; f: Fields }

export const BLANK: Fields = {
  name: '', project: '', by: '', shape: '', height: '', flangeWidth: '', flangeThickness: '', webThickness: '', span: '', support: '', brace: '', material: '',
  point: '', spread: '', axial: '', K: '', deflectionRatio: '', requiredSf: '', boltDiaIn: '', boltCount: '', boltGrade: '', boltPlanes: '', boltLoad: '',
};
/** A worked example to open the pad with. It is named as one, and is only loaded when asked for. */
export const EXAMPLE_SI: Fields = { ...BLANK, name: 'Example: floor beam', shape: 'W21x44', span: '8', support: 'simply-supported', brace: '2', material: 'steel-a992', point: '40', spread: '12', deflectionRatio: '360' };

const KINDS: Partial<Record<keyof Fields, Kind>> = {
  height: 'length', flangeWidth: 'length', flangeThickness: 'length', webThickness: 'length', span: 'span', brace: 'span', point: 'force', spread: 'line', axial: 'force', boltLoad: 'force',
};
export const kindOf = (key: keyof Fields) => KINDS[key];

export function convertFields(f: Fields, from: System, to: System): Fields {
  const next = { ...f };
  for (const [key, kind] of Object.entries(KINDS) as [keyof Fields, Kind][]) next[key] = convertText(f[key], kind, from, to);
  return next;
}

/** The server's name for each field, so its refusals land beside the box they are about. */
const SERVER: Partial<Record<keyof Fields, [string, number]>> = {
  height: ['height', 1], flangeWidth: ['flangeWidth', 1], flangeThickness: ['flangeThickness', 1], webThickness: ['webThickness', 1],
  span: ['spanMm', 1], brace: ['braceMm', 1], point: ['pointKn', 1000], spread: ['spreadKnM', 1], axial: ['axialKn', 1000], boltLoad: ['boltKn', 1000],
};
export function fieldFor(serverKey: string | null | undefined): keyof Fields | null {
  if (!serverKey) return null;
  const hit = Object.entries(SERVER).find(([, v]) => v?.[0] === serverKey)?.[0] ?? serverKey;
  return hit in BLANK ? (hit as keyof Fields) : null;
}

/** Only what was typed is sent. Text that is not a number goes as it is, so the server can refuse it by name. */
export function toRequest(f: Fields, system: System): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ['name', 'shape', 'support', 'material', 'boltGrade', 'boltPlanes', 'K', 'deflectionRatio', 'requiredSf', 'boltDiaIn', 'boltCount'] as const) if (f[key].trim()) out[key] = f[key].trim();
  for (const [key, spec] of Object.entries(SERVER) as [keyof Fields, [string, number]][]) {
    const text = f[key].trim();
    if (!text) continue;
    const n = Number(text), kind = KINDS[key];
    out[spec[0]] = Number.isFinite(n) && kind ? toServer(n, kind, system) / spec[1] : text;
  }
  // a grade or shear choice on its own is not a bolt group
  if (!f.boltDiaIn.trim() && !f.boltCount.trim() && !f.boltLoad.trim()) { delete out.boltGrade; delete out.boltPlanes; }
  return out;
}

export type Verdict = 'PASS' | 'FAIL' | 'YIELD_ONLY' | 'RECHECK';
export interface Check { id: string; label: string; clause: string; demand: number; capacity: number; unit: Kind; eta: number; pass: boolean; note: string; values: Record<string, any> }
export interface Result {
  verdict: Verdict; governing: string; basis: string; checks: Check[]; notChecked: string[];
  inputs: { shape: string; dims: { height: number; flangeWidth: number; flangeThickness: number; webThickness: number }; spanMm: number; support: string; material: string; pointKn: number; spreadKnM: number; braceMm: number | null; axialKn: number; K: number | null };
  section: Record<'A' | 'Ix' | 'Iy' | 'Sx' | 'Zx' | 'rx' | 'ry' | 'J' | 'kgPerM', number>;
  material: { id: string; label: string; E: number; Fy: number };
  loads: { selfKnM: number; M: number; V: number; deflection: number; stress: number };
  diagram: { x: number; M: number; V: number; d: number }[];
  solver: { stress: number; deflection: number; differencePct: number; agrees: boolean };
}
export const VERDICTS: Record<Verdict, { word: string; line: string }> = {
  PASS: { word: 'Pass', line: 'Every check on this sheet is within its limit.' },
  FAIL: { word: 'Fail', line: 'Try a bigger section, a shorter span or less load.' },
  YIELD_ONLY: { word: 'Yield only', line: 'It does not yield, but no design code was applied. This is not a pass.' },
  RECHECK: { word: 'Recheck', line: 'The solver and the textbook answer disagree, so this is not a pass.' },
};

/** One line of working per check, in the sheet's units. */
export function workingFor(c: Check, r: Result, system: System, s: (v: number | null | undefined, k: Kind) => string, n: (v: number | null | undefined) => string): string[] {
  const v = c.values;
  if (c.id === 'bending' && v.Mn) {
    return [
      `Side braces every ${s(v.Lb, 'span')}${v.braced ? '' : ' (none stated, so the whole span)'}. Full strength holds up to Lp = ${s(v.Lp, 'span')}; past Lr = ${s(v.Lr, 'span')} it is elastic.`,
      `Mp = Fy·Zx = ${s(v.Mp, 'moment')}. Mn = ${s(v.Mn, 'moment')}, limited by ${v.limit}. Mn / ${v.omega} = ${s(c.capacity, 'moment')}.`,
    ];
  }
  if (c.id === 'bending') return [`M / Sx = ${s(v.M, 'moment')} / ${s(v.Sx, 'modulus')} = ${s(c.demand, 'stress')}, against Fy = ${s(c.capacity, 'stress')}.`];
  if (c.id === 'shear' && v.Vn) return [`Vn = 0.6·Fy·Aw = ${s(v.Vn, 'force')} on ${s(v.Aw, 'area')} of web. Vn / ${v.omega} = ${s(c.capacity, 'force')}.`];
  if (c.id === 'shear') return [`V / Aw = ${s(v.V, 'force')} / ${s(v.Aw, 'area')} = ${s(c.demand, 'stress')}, against 0.577·Fy.`];
  if (c.id === 'axial') return [`K·L = ${n(v.K)} × ${s(r.inputs.spanMm, 'span')} = ${s(v.KL, 'span')}, KL/r = ${n(v.slenderness)}.`, `Fcr = ${s(v.Fcr, 'stress')}, Pn = ${s(v.Pn, 'force')}. Pn / ${v.omega} = ${s(c.capacity, 'force')}.`];
  if (c.id === 'combined') return [`Axial uses ${n(v.axialShare)} of its limit. Bending uses ${n(v.bendingShare)}${v.B1 ? ` after growing by ${n(v.B1)}` : ''}.`];
  if (c.id === 'sf') return [`Fy / σ = ${s(r.material.Fy, 'stress')} / ${s(v.stress, 'stress')} = ${n(c.capacity)}.`];
  if (c.id === 'deflection') return [`It bends ${s(c.demand, 'length')}, which is L/${n(Math.round(v.ratio))}.`];
  if (c.id === 'bolts') return [`${v.count} bolts at ${s(v.perBolt, 'force')} each.`];
  return [];
}

export function toCsv(f: Fields, r: Result, system: System, s: (v: number, k: Kind) => string): string {
  const cell = (x: unknown) => { const t = String(x); return `"${(/^[=+\-@]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
  const rows: unknown[][] = [
    ['Sheet', f.name || 'Untitled'], ['Project', f.project], ['Checked', 'Not checked or sealed by a licensed engineer'], ['Basis', r.basis], ['Result', VERDICTS[r.verdict].word],
    ['Section', r.inputs.shape], ['Material', r.material.label], ['Span', s(r.inputs.spanMm, 'span')], ['Held', r.inputs.support], [],
    ['Check', 'Clause', 'Demand', 'Limit', 'Used', 'Result'],
    ...r.checks.map((c) => [c.label, c.clause, s(c.demand, c.unit), s(c.capacity, c.unit), c.eta.toFixed(3), c.pass ? 'Pass' : 'Fail']), [],
    ...r.notChecked.map((x) => ['Not checked', x]),
  ];
  return rows.map((row) => row.map(cell).join(',')).join('\n');
}
