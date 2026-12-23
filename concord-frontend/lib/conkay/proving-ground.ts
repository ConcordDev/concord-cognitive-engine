/**
 * The Proving Ground — verdict logic for ConKay (dossier 2026-12-20).
 * Pure functions, pinned by tests/lib/conkay-proving-ground.test.ts.
 * Rule of the lens: PASS is earned only when the checker model matches
 * the part and the recompute agrees; disagreement is MISMATCH, a
 * first-class verdict, never dressed as PASS.
 */

export type RunVerdict = 'PASS' | 'FAIL' | 'MISMATCH' | 'NOT_CHECKED';

export interface RunRecord {
  n: number;
  verdict: RunVerdict;
  label: string;
  detail: string;
  at: string;
}

/** Append a numbered run; history is the record, chat is not. */
export function appendRun(runs: RunRecord[], verdict: RunVerdict, label: string, detail: string, at = new Date().toISOString()): RunRecord[] {
  return [...runs.slice(-49), { n: (runs[runs.length - 1]?.n ?? 0) + 1, verdict, label, detail, at }];
}

/**
 * Scale sanity: built geometry vs the stated spec. A dimension off by
 * 10x or more (the audit's 200 mm plate built at 200,000 mm) or an
 * implausible mass for the stated size is a MISMATCH with the
 * discrepancy named — never a PASS.
 */
export function scaleCheck(
  specMm: Array<number | null | undefined>,
  builtMm: Array<number | null | undefined>,
): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  const spec = specMm.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0).sort((a, b) => b - a);
  const built = builtMm.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0).sort((a, b) => b - a);
  const n = Math.min(spec.length, built.length);
  for (let i = 0; i < n; i++) {
    const ratio = built[i] / spec[i];
    if (ratio >= 10 || ratio <= 0.1) {
      notes.push(`built ${built[i]} mm where the spec said ${spec[i]} mm (${ratio >= 1 ? `${Math.round(ratio)}×` : `1/${Math.round(1 / ratio)}×`} scale)`);
    }
  }
  return { ok: notes.length === 0, notes };
}

/** Mass sanity for a stated bounding box: density beyond any real material. */
export function massCheck(massKg: number | null | undefined, bboxMm: Array<number | null | undefined>): { ok: boolean; notes: string[] } {
  if (typeof massKg !== 'number' || !Number.isFinite(massKg) || massKg <= 0) return { ok: true, notes: [] };
  const dims = bboxMm.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  if (dims.length < 3) return { ok: true, notes: [] };
  const volumeM3 = (dims[0] / 1000) * (dims[1] / 1000) * (dims[2] / 1000);
  if (volumeM3 <= 0) return { ok: true, notes: [] };
  const density = massKg / volumeM3;
  // Osmium is ~22,600 kg/m3; a bounding-box density above that is impossible.
  if (density > 23000) {
    return { ok: false, notes: [`mass ${massKg} kg in a ${dims.join('×')} mm box implies ${Math.round(density).toLocaleString()} kg/m³ — denser than any material`] };
  }
  return { ok: true, notes: [] };
}

/** The server gate as reported on a build report (server/lib/conkay/build/gate.js). */
export interface ReportGate {
  verdict?: 'mismatch' | 'ok' | string;
  reasons?: string[];
  scaleNotes?: string[];
  geometry?: { checkerMm: number; partMm: number; label: string } | null;
  recomputeAgrees?: boolean | null;
}

export interface PassGateInput {
  /** Server verdict as reported ('mismatch' when the server gate tripped). */
  verdict: 'fails' | 'passes_checked' | 'unchecked' | 'mismatch' | string;
  checkedCount: number;
  failingCount: number;
  notCheckedCount: number;
  /** Checker-model geometry vs part geometry, when both are known. */
  geometry?: { checkerMm: number; partMm: number; label: string } | null;
  /** Independent recompute agreement, when a hand check ran. */
  recomputeAgrees?: boolean | null;
  scaleNotes?: string[];
}

export interface PassGateResult {
  verdict: RunVerdict;
  stamp: string;
  reasons: string[];
}

/**
 * The stamp gate. PASS only when: checks ran, none failed, checker
 * geometry matches the part (within 2% or 0.5 mm), recompute agrees
 * (when it ran), and no scale discrepancy. Anything else is FAIL,
 * MISMATCH, or NOT_CHECKED with the reason named.
 */
export function passGate(input: PassGateInput): PassGateResult {
  const reasons: string[] = [...(input.scaleNotes ?? [])];
  if (input.geometry) {
    const { checkerMm, partMm, label } = input.geometry;
    const tol = Math.max(0.5, partMm * 0.02);
    if (Math.abs(checkerMm - partMm) > tol) {
      reasons.push(`checker modelled ${label} as ${checkerMm} mm, but the part is ${partMm} mm`);
    }
  }
  if (input.recomputeAgrees === false) reasons.push('independent recompute disagrees with the solver');
  // The server gate tripped (scale/mass/checker-geometry vs the stated spec):
  // MISMATCH even when the discrepancy detail did not ride along.
  if (input.verdict === 'mismatch' && reasons.length === 0) {
    reasons.push('the built geometry or mass does not match the stated spec');
  }
  if (reasons.length > 0) return { verdict: 'MISMATCH', stamp: 'MISMATCH', reasons };
  if (input.verdict === 'fails' || input.failingCount > 0) {
    return { verdict: 'FAIL', stamp: 'FAIL', reasons: [`${input.failingCount} check${input.failingCount === 1 ? '' : 's'} failed`] };
  }
  if (input.checkedCount === 0 || input.verdict === 'unchecked') {
    return { verdict: 'NOT_CHECKED', stamp: 'NOT CHECKED', reasons: ['no check with a limit ran'] };
  }
  return {
    verdict: 'PASS',
    stamp: 'PASS',
    reasons: input.notCheckedCount > 0 ? [`${input.notCheckedCount} item${input.notCheckedCount === 1 ? '' : 's'} not checked — named below`] : [],
  };
}

/**
 * The stamp for a server build report: the report's own gate (scale notes,
 * checker geometry, recompute) goes through passGate, so a build the server
 * flagged as mismatch can never stamp PASS here. Reports from before the
 * gate existed carry no gate and gate on their checks alone.
 */
export function passGateForReport(report: {
  verdict: string;
  checked: Array<{ pass: boolean }>;
  gaps: unknown[];
  gate?: ReportGate | null;
  questions?: Array<{ blocking?: boolean }>;
  layout?: { loose?: unknown[]; stacked?: unknown[] } | null;
}): PassGateResult {
  const base = passGate({
    verdict: report.verdict,
    checkedCount: report.checked.length,
    failingCount: report.checked.filter((c) => !c.pass).length,
    notCheckedCount: report.gaps.length,
    geometry: report.gate?.geometry ?? null,
    recomputeAgrees: report.gate?.recomputeAgrees ?? null,
    scaleNotes: report.gate?.scaleNotes ?? [],
  });
  // Passing numbers on a guessed load, or on parts that are not attached, is not a pass.
  const open = [
    ...(report.questions?.some((q) => q.blocking) ? ['Kay needs an answer from you first'] : []),
    ...(report.layout?.loose?.length || report.layout?.stacked?.length ? ['some parts are not attached'] : []),
  ];
  return base.verdict === 'PASS' && open.length ? { ...base, verdict: 'NOT_CHECKED', stamp: 'NOT SETTLED', reasons: [...open, ...base.reasons] } : base;
}

/** Material spellings a person types -> library id. Mirrors server aliases. */
const MATERIAL_ALIASES: Record<string, string> = {
  'a36': 'steel-a36', 'astm a36': 'steel-a36', 'a36 steel': 'steel-a36',
  'a36 structural steel': 'steel-a36', 'astm a36 structural steel': 'steel-a36',
  'steel-a36': 'steel-a36', 'steel a36': 'steel-a36',
  'a992': 'steel-a992', 'astm a992': 'steel-a992', 'steel-a992': 'steel-a992',
  '4140': 'steel-4140', 'aisi 4140': 'steel-4140',
  '6061': 'aluminum-6061-t6', '6061-t6': 'aluminum-6061-t6', 'aluminum 6061': 'aluminum-6061-t6',
  '7075': 'aluminum-7075-t6', '304': 'stainless-304', 'stainless 304': 'stainless-304',
  'concrete': 'concrete-30mpa', 'concrete 30 mpa': 'concrete-30mpa',
  'polyethylene': 'hdpe',
};

export function normalizeMaterialName(raw: string): string {
  const key = String(raw || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return MATERIAL_ALIASES[key] || MATERIAL_ALIASES[key.replace(/ /g, '-')] || key.replace(/ /g, '-');
}

/**
 * A bare dimensional number in chat ("span to 3") whose mm reading would
 * move the dimension by 10x or more is not applied — it asks the unit.
 * Symbol assignments in the study's own unit (t_w = 8) stay field-like.
 */
export function bareNumberNeedsUnit(value: number, currentMm: number): boolean {
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(currentMm) || currentMm <= 0) return false;
  const ratio = value / currentMm;
  return ratio >= 10 || ratio <= 0.1;
}

export function unitClarification(label: string, value: number, currentMm: number): string {
  return `${label} = ${value} what — mm, m, or in? Read as mm it would move ${currentMm} mm to ${value} mm, so I did not apply it. Say e.g. “${label} to ${value} m”.`;
}
