import type { BuildCheck, BuildPart } from './build-report';

/**
 * A solver's check in words anyone reads: "Left Rail strength, bump 2g, 113 MPa
 * of 166.7 MPa allowed". It only renames; the verdict and the numbers are the
 * solver's. A check it does not recognise is shown exactly as the solver wrote it.
 */
export interface PlainCheck { title: string; detail: string | null; numbers: string; known: boolean }

const KINDS: Array<[RegExp, string]> = [
  [/^solid-model stress away from joints/, 'strength, as a solid part'],
  [/^von Mises ≤/, 'strength'],
  [/^thin-wall local buckling/, 'wall buckling'],
  [/^shear ≤ elastic shear buckling/, 'panel buckling'],
  [/^shear ≤ Fy/, 'shear strength'],
  [/^buckling factor ≥/, 'buckling'],
  [/^axial load ≤ Euler critical/, 'buckling'],
  [/^(?:max )?bending stress ≤ (?:yield|Fy)/, 'bending strength'],
  [/^shear demand ≤/, 'shear strength'],
  [/^hoop stress .*≤/, 'burst strength'],
  [/^(?:required cycles ≤|Miner damage ≤)/, 'life under repeated load'],
  [/^(?:peak temperature|hot face) ≤/, 'temperature'],
  [/^peak current ≤/, 'current draw'],
  [/^wire voltage drop ≤/, 'voltage lost in the wire'],
  [/^runtime ≥/, 'running time'],
  [/^holding torque ≤/, 'holding torque'],
];

const words = (id: string) => id.replace(/[-_]+/g, ' ').trim();
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function partNames(parts: BuildPart[], into = new Map<string, string>()): Map<string, string> {
  for (const p of parts) { into.set(p.id, p.name); partNames(p.children, into); }
  return into;
}

/** "LEFT_RAIL_1" is a stretch of the part LEFT_RAIL. */
function partOfMember(member: string, names: Map<string, string>): string {
  let id = member;
  for (;;) {
    const name = names.get(id);
    if (name) return name;
    const cut = id.lastIndexOf('_');
    if (cut <= 0) return words(member).toLowerCase();
    id = id.slice(0, cut);
  }
}

export function plainCheck(c: Pick<BuildCheck, 'check' | 'targetName' | 'demand' | 'capacity' | 'utilization' | 'part'>, names: Map<string, string>): PlainCheck {
  let rest = c.check;
  let loadCase: string | null = null;
  let subject = (c.part && names.get(c.part)) || c.targetName;
  // frame checks read "<load case>: <member> <what>"
  const lead = /^([^:≤≥]+):\s+(.+)$/.exec(rest);
  if (lead) {
    loadCase = lead[1];
    rest = lead[2];
    const member = /^(?:panel\s+)?(\S+)\s+((?:von Mises|thin-wall|shear) .+)$/.exec(rest);
    if (member) {
      rest = member[2];
      if (!c.part) subject = partOfMember(member[1], names);
    }
  }
  const use = c.utilization;
  const percent = use == null ? '' : ` · ${Math.round(use * 100)} %`;
  const kind = KINDS.find(([re]) => re.test(rest))?.[1];
  if (!kind) return { title: `${c.targetName}: ${c.check}`, detail: null, numbers: `${c.demand} vs ${c.capacity}${percent}`, known: false };
  loadCase ??= /\(([^()]+)\)\s*$/.exec(rest)?.[1] ?? null;
  const factor = /(?:Fy|yield|σcr)(?:\/√3)?\s*\/\s*([\d.]+)/.exec(rest)?.[1];
  const detail = [loadCase && capital(words(loadCase)), factor && factor !== '1' && `includes a ${factor}× safety factor`].filter(Boolean).join(' · ') || null;
  const numbers = use != null && use < 0.0005 ? 'almost no load'
    : rest.includes('≥') ? `needs ${c.demand}, has ${c.capacity}`
      : `${c.demand} of ${c.capacity} allowed${percent}`;
  return { title: `${capital(subject)} ${kind}`, detail, numbers, known: true };
}

/** Just the name, for a list that carries its own numbers: "Left Rail strength, bump 2g". */
export function checkName(c: { check: string; target: string }, names: Map<string, string>): string {
  const p = plainCheck({ check: c.check, targetName: names.get(c.target) ?? c.target, demand: '', capacity: '', utilization: null }, names);
  return [p.title, p.known && p.detail?.split(' · ').filter((d) => !d.startsWith('includes a ')).join(' · ')].filter(Boolean).join(', ');
}

/** The tightest check of each kind on each part, tightest first: not one rail three times. */
export function tightest(checks: BuildCheck[], names: Map<string, string>, n: number): BuildCheck[] {
  const seen = new Set<string>();
  return byUse(checks).filter((c) => {
    const key = plainCheck(c, names).title;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, n);
}

/** What fails first, then nearest its limit. */
export function byUse(checks: BuildCheck[]): BuildCheck[] {
  return [...checks].sort((a, b) => Number(a.pass) - Number(b.pass) || (b.utilization ?? 0) - (a.utilization ?? 0));
}
