/**
 * Solver chain editor — draft model + client for the composition layer
 * (server/lib/conkay/compose/chain.js, actions conkay_design.solvers /
 * conkay_design.compose). The catalogue (chainable checks, typed ports)
 * comes from the server; nothing here invents a check, a port or a
 * result. Local validation mirrors the server's rules so a refusal is
 * named before the round trip: bare nonzero numbers need a unit, plugs
 * only connect matching dimensions, missing required inputs are
 * questions, cycles are refused. The server remains the authority —
 * its message is shown verbatim when it refuses.
 */

import { lensRun } from '@/lib/api/client';

export interface ChainPort {
  name: string;
  dim: string;
  unit: string;
  required: boolean;
  defaultFrom?: string;
  /** Direct-solver checks carry non-quantity literal ports (array/string/…). */
  type?: string;
  note?: string;
}

export interface ChainableCheck {
  id: string;
  title: string;
  solver: string;
  reference: string;
  inputs: ChainPort[];
  outputs: ChainPort[];
}

export type InputDraft =
  | { kind: 'value'; text: string }
  | { kind: 'plug'; from: string }; // "stepId.outputName"

export interface StepDraft {
  uid: number;
  id: string;
  check: string;
  material: string;
  inputs: Record<string, InputDraft>;
}

export interface ChainQuestion { step: string; port: string; ask: string }

export interface ChainStepResult {
  id: string;
  check: string;
  solver: string;
  reference?: string;
  status: 'PASS' | 'FAIL' | 'NOT_COMPUTED' | string;
  reason?: string;
  inputs: Array<{ port: string; display: string; from: string }>;
  outputs: Record<string, { display: string; unit: string; dim: string }>;
  margins?: Array<{ check: string; demand: number; capacity: number; unit: string; utilization: number }>;
  notes?: string[];
}

export interface ChainRunResult {
  verdict: string;
  order: string[];
  steps: ChainStepResult[];
  trace: string[];
}

export function checkOf(catalogue: ChainableCheck[], id: string): ChainableCheck | null {
  return catalogue.find((c) => c.id === id) ?? null;
}

const isBareNumber = (text: string) => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/.test(text.trim());

/** Outputs of other steps whose dimension matches this port — the only legal plugs. */
export function plugOptions(
  steps: StepDraft[], catalogue: ChainableCheck[], forUid: number, port: ChainPort,
): Array<{ from: string; label: string }> {
  const out: Array<{ from: string; label: string }> = [];
  for (const s of steps) {
    if (s.uid === forUid) continue;
    const check = checkOf(catalogue, s.check);
    if (!check) continue;
    for (const o of check.outputs) {
      if (o.dim === port.dim) out.push({ from: `${s.id}.${o.name}`, label: `${s.id}.${o.name} (${o.dim}, ${o.unit})` });
    }
  }
  return out;
}

/** Missing required inputs, as questions — never defaults (material ports excepted when a material is named). */
export function missingQuestions(steps: StepDraft[], catalogue: ChainableCheck[]): ChainQuestion[] {
  const qs: ChainQuestion[] = [];
  for (const s of steps) {
    const check = checkOf(catalogue, s.check);
    if (!check) continue;
    for (const p of check.inputs) {
      const d = s.inputs[p.name];
      const filled = d && (d.kind === 'plug' ? d.from.trim() !== '' : d.text.trim() !== '');
      if (filled) continue;
      if (p.defaultFrom === 'material' && s.material.trim()) continue;
      if (p.required) {
        qs.push({
          step: s.id, port: p.name,
          ask: p.type && p.type !== 'quantity'
          ? `What is ${p.name} for step ${s.id} (${check.title})? Give a ${p.type} literal${p.note ? ` (${p.note})` : ''}.`
          : `What is ${p.name} for step ${s.id} (${check.title})? Give it with a unit, e.g. "${p.unit}", or plug a ${p.dim} output.`,
        });
      }
    }
  }
  return qs;
}

/** Local mirror of the server's refusals, each naming the step and port. */
export function draftErrors(steps: StepDraft[], catalogue: ChainableCheck[]): string[] {
  const errors: string[] = [];
  if (!steps.length) errors.push('The chain has no steps — add a check to begin.');
  const seen = new Set<string>();
  for (const s of steps) {
    if (!s.id.trim()) errors.push('A step has no id — name it so plugs can point at it.');
    else if (seen.has(s.id)) errors.push(`Duplicate step id "${s.id}" — ids must be unique for plugs to mean anything.`);
    seen.add(s.id);
    if (s.id.includes('.')) errors.push(`Step id "${s.id}" contains a dot — plugs read "step.output", so ids cannot.`);
    if (!checkOf(catalogue, s.check)) errors.push(`Step ${s.id}: unknown check "${s.check}".`);
  }
  const byId = new Map(steps.map((s) => [s.id, s]));
  const deps = new Map<string, string[]>();
  for (const s of steps) {
    const check = checkOf(catalogue, s.check);
    if (!check) continue;
    deps.set(s.id, []);
    for (const p of check.inputs) {
      const d = s.inputs[p.name];
      if (!d) continue;
      const where = `step ${s.id}.${p.name}`;
      if (d.kind === 'value') {
        const text = d.text.trim();
        if (text && isBareNumber(text) && Number(text) !== 0 && p.dim !== 'ratio' && (!p.type || p.type === 'quantity')) {
          errors.push(`${where}: bare number ${text} has no unit — write "${text} ${p.unit}" or plug an output.`);
        }
      } else if (d.from.trim()) {
        const dot = d.from.lastIndexOf('.');
        const srcId = d.from.slice(0, dot);
        const outName = d.from.slice(dot + 1);
        const src = byId.get(srcId);
        if (!src) { errors.push(`${where}: plug from unknown step "${srcId}".`); continue; }
        if (src.uid === s.uid) { errors.push(`${where}: a step cannot plug from itself.`); continue; }
        const out = checkOf(catalogue, src.check)?.outputs.find((o) => o.name === outName);
        if (!out) { errors.push(`${where}: step ${srcId} (${src.check}) has no output "${outName}".`); continue; }
        if (out.dim !== p.dim) {
          errors.push(`${where}: incompatible plug — ${d.from} is ${out.dim} (${out.unit}) but ${p.name} expects ${p.dim} (${p.unit}); refused, not converted.`);
          continue;
        }
        deps.get(s.id)?.push(srcId);
      }
    }
  }
  // Cycle check (the server refuses anything but a DAG).
  const state = new Map<string, 'open' | 'done'>();
  const visit = (id: string, stack: string[]) => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'open') { errors.push(`Cycle in chain: ${[...stack, id].join(' → ')} — steps must form a DAG.`); return; }
    state.set(id, 'open');
    for (const d of deps.get(id) ?? []) visit(d, [...stack, id]);
    state.set(id, 'done');
  };
  for (const id of byId.keys()) visit(id, []);
  return errors;
}

/** The wire shape for conkay_design.compose: blanks omitted, quantities as typed (with units); non-quantity literal ports (array/object/number/boolean from direct-solver checks) are JSON-parsed when the catalogue says so, else sent as typed for the server to refuse by name. */
export function serializeSteps(steps: StepDraft[], catalogue: ChainableCheck[] = []): Array<Record<string, unknown>> {
  return steps.map((s) => {
    const inputs: Record<string, unknown> = {};
    const check = checkOf(catalogue, s.check);
    for (const [name, d] of Object.entries(s.inputs)) {
      if (d.kind === 'plug') { if (d.from.trim()) inputs[name] = { from: d.from.trim() }; }
      else if (d.text.trim()) {
        const port = check?.inputs.find((p) => p.name === name);
        if (port?.type && port.type !== 'quantity' && port.type !== 'string') {
          try { inputs[name] = JSON.parse(d.text.trim()); } catch { inputs[name] = d.text.trim(); }
        } else inputs[name] = d.text.trim();
      }
    }
    return {
      id: s.id.trim(), check: s.check,
      ...(s.material.trim() ? { material: s.material.trim() } : {}),
      inputs,
    };
  });
}

/** Removing a step clears plugs that pointed at it — named, never left dangling. */
export function removeStep(steps: StepDraft[], uid: number): { steps: StepDraft[]; clearedPlugs: string[] } {
  const gone = steps.find((s) => s.uid === uid);
  const clearedPlugs: string[] = [];
  const next = steps.filter((s) => s.uid !== uid).map((s) => {
    const inputs: Record<string, InputDraft> = {};
    for (const [name, d] of Object.entries(s.inputs)) {
      if (gone && d.kind === 'plug' && d.from.startsWith(`${gone.id}.`)) {
        clearedPlugs.push(`${s.id}.${name} ← ${d.from}`);
        inputs[name] = { kind: 'value', text: '' };
      } else inputs[name] = d;
    }
    return { ...s, inputs };
  });
  return { steps: next, clearedPlugs };
}

/** Renaming a step rewires plugs that pointed at the old id. */
export function renameStep(steps: StepDraft[], uid: number, newId: string): StepDraft[] {
  const old = steps.find((s) => s.uid === uid)?.id;
  return steps.map((s) => {
    const inputs: Record<string, InputDraft> = {};
    for (const [name, d] of Object.entries(s.inputs)) {
      inputs[name] = old && d.kind === 'plug' && d.from.startsWith(`${old}.`)
        ? { kind: 'plug', from: `${newId}.${d.from.slice(old.length + 1)}` }
        : d;
    }
    return { ...s, id: s.uid === uid ? newId : s.id, inputs };
  });
}

/**
 * A labelled example to edit, not a result: a bracket plate whose mass
 * plugs into cost, whose bending stress plugs into fatigue, and whose
 * area plugs into conduction. Every number is a stated input the person
 * can change; the verdict only ever comes from the server run.
 */
export function exampleChain(startUid: number): StepDraft[] {
  const v = (text: string): InputDraft => ({ kind: 'value', text });
  const plug = (from: string): InputDraft => ({ kind: 'plug', from });
  return [
    { uid: startUid, id: 'plate', check: 'geometry.plate-mass', material: 'steel-a36',
      inputs: { length: v('200 mm'), width: v('100 mm'), thickness: v('10 mm'), holes: v('4'), holeDiameter: v('10 mm') } },
    { uid: startUid + 1, id: 'cost', check: 'cost.material', material: 'steel-a36',
      inputs: { mass: plug('plate.mass') } },
    { uid: startUid + 2, id: 'bend', check: 'structural.plate-bending', material: 'steel-a36',
      inputs: { load: v('2000 N'), span: v('150 mm'), width: v('100 mm'), thickness: v('10 mm') } },
    { uid: startUid + 3, id: 'bolts', check: 'joint.bolt-shear', material: 'steel-a36',
      inputs: { load: v('2000 N'), boltDiameter: v('10 mm'), bolts: v('4') } },
    { uid: startUid + 4, id: 'fatigue', check: 'fatigue.paris', material: '',
      inputs: { stressRange: plug('bend.maxStress'), parisC: v('6.9e-12'), parisM: v('3'), initialCrack: v('1 mm'), finalCrack: v('5 mm') } },
    { uid: startUid + 5, id: 'heat', check: 'thermal.conduction', material: '',
      inputs: { thickness: v('10 mm'), area: plug('plate.area'), conductivity: v('50 W/(m·K)'), hotTemperature: v('400 K'), coldTemperature: v('300 K') } },
  ];
}

type Envelope<T> = { data: { ok: boolean; result: T | null; error: string | null; message?: string | null } };

export async function fetchChainCatalogue(): Promise<
  | { ok: true; chainable: ChainableCheck[]; total: number | null }
  | { ok: false; error: string }
> {
  const r = (await lensRun('conkay_design', 'solvers', {})) as Envelope<{
    catalogue?: { chainable?: ChainableCheck[]; total?: number };
  }>;
  const chainable = r.data.result?.catalogue?.chainable;
  if (!r.data.ok || !Array.isArray(chainable) || !chainable.length) {
    return { ok: false, error: r.data.message || r.data.error || 'The solver catalogue did not come back — no checks to compose with.' };
  }
  return { ok: true, chainable, total: r.data.result?.catalogue?.total ?? null };
}

export async function runCompose(steps: StepDraft[], catalogue: ChainableCheck[] = []): Promise<
  | { ok: true; result: ChainRunResult }
  | { ok: false; error: string; errors: string[]; questions: ChainQuestion[] }
> {
  const r = (await lensRun('conkay_design', 'compose', { steps: serializeSteps(steps, catalogue) })) as Envelope<ChainRunResult & { errors?: string[]; questions?: ChainQuestion[] }>;
  if (!r.data.ok || !r.data.result || !('verdict' in r.data.result)) {
    // Server refusals arrive as result:{errors,questions} + message
    // (the shape that survives the lensRun unwrap) — surface both.
    const errors = r.data.result?.errors ?? [];
    const questions = r.data.result?.questions ?? [];
    const parts = [...errors, ...questions.map((q) => q.ask)];
    return { ok: false, errors, questions,
      error: parts.length ? parts.join(' ') : (r.data.message || r.data.error || 'The chain did not run.') };
  }
  return { ok: true, result: r.data.result };
}

/** Persisted chains (migration 541): save/load/list/share via conkay_design.chain.* */
export interface SavedChain { chainId: string; name: string; version: number; role: string; designId?: string | null; updatedAt?: string }
export function deserializeSteps(wire: Array<Record<string, unknown>>, startUid: number): StepDraft[] {
  return wire.map((s, i) => {
    const inputs: Record<string, InputDraft> = {};
    for (const [name, v] of Object.entries((s.inputs as Record<string, unknown>) || {})) {
      if (v && typeof v === 'object' && 'from' in (v as Record<string, unknown>)) inputs[name] = { kind: 'plug', from: String((v as Record<string, unknown>).from) };
      else inputs[name] = { kind: 'value', text: typeof v === 'string' ? v : JSON.stringify(v) };
    }
    return { uid: startUid + i, id: String(s.id), check: String(s.check), material: String(s.material || ''), inputs };
  });
}
async function chainCall<T>(name: string, params: Record<string, unknown>): Promise<{ ok: true; result: T } | { ok: false; error: string }> {
  let r: Envelope<T>;
  try { r = (await lensRun('conkay_design', name, params)) as Envelope<T>; }
  catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  if (!r.data.ok || !r.data.result) return { ok: false, error: r.data.message || r.data.error || 'Chain action refused.' };
  return { ok: true, result: r.data.result };
}
export const saveChainRemote = (name: string, steps: StepDraft[], catalogue: ChainableCheck[], chainId?: string) =>
  chainId
    ? chainCall<{ chain: SavedChain }>('chain.update', { chainId, name, steps: serializeSteps(steps, catalogue) })
    : chainCall<{ chain: SavedChain }>('chain.save', { name, steps: serializeSteps(steps, catalogue) });
export const listChainsRemote = () => chainCall<{ chains: SavedChain[] }>('chain.list', {});
export const loadChainRemote = (chainId: string) =>
  chainCall<{ chain: SavedChain & { steps: Array<Record<string, unknown>> } }>('chain.load', { chainId });
export const shareChainRemote = (chainId: string, userId: string, role: 'viewer' | 'editor') =>
  chainCall<Record<string, unknown>>('chain.share', { chainId, userId, role });
