/** The server works in mm, N and MPa. A sheet shows one system, metric or US, and never mixes them. */
export type System = 'si' | 'us';
export type Kind = 'length' | 'span' | 'force' | 'line' | 'moment' | 'stress' | 'area' | 'modulus' | 'inertia' | 'mass' | 'ratio';

/** unit name, and how many server units one of it is */
const TABLE: Record<Kind, Record<System, [string, number]>> = {
  length: { si: ['mm', 1], us: ['in', 25.4] },
  span: { si: ['m', 1000], us: ['ft', 304.8] },
  force: { si: ['kN', 1000], us: ['kip', 4448.2216152605] },
  line: { si: ['kN/m', 1], us: ['kip/ft', 14.5939029372] },
  moment: { si: ['kN·m', 1e6], us: ['kip·ft', 1355817.9483314] },
  stress: { si: ['MPa', 1], us: ['ksi', 6.8947572932] },
  area: { si: ['cm²', 100], us: ['in²', 645.16] },
  modulus: { si: ['cm³', 1000], us: ['in³', 16387.064] },
  inertia: { si: ['cm⁴', 10000], us: ['in⁴', 416231.4256] },
  mass: { si: ['kg/m', 1], us: ['lb/ft', 1.4881639436] },
  ratio: { si: ['', 1], us: ['', 1] },
};

export const unitOf = (kind: Kind, system: System) => TABLE[kind][system][0];
export const fromServer = (value: number, kind: Kind, system: System) => value / TABLE[kind][system][1];
export const toServer = (value: number, kind: Kind, system: System) => value * TABLE[kind][system][1];

/** Three or four figures: enough to check by hand, no false precision. */
export function figures(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '–';
  const size = Math.abs(value);
  return value.toLocaleString('en-US', { maximumFractionDigits: size >= 1000 ? 0 : size >= 100 ? 1 : size >= 1 ? 2 : 3 });
}
export function show(value: number | null | undefined, kind: Kind, system: System): string {
  if (value == null || !Number.isFinite(value)) return '–';
  const unit = unitOf(kind, system);
  return `${figures(fromServer(value, kind, system))}${unit ? ` ${unit}` : ''}`;
}
/** Re-write a typed number when the sheet changes system. Blank and unfinished text stay as they are. */
export function convertText(text: string, kind: Kind, from: System, to: System): string {
  const n = Number(text);
  if (from === to || !text.trim() || !Number.isFinite(n)) return text;
  const exact = fromServer(toServer(n, kind, from), kind, to), round = Number(exact.toPrecision(3));
  return String(Math.abs(exact - round) <= Math.abs(exact) * 5e-5 ? round : Number(exact.toPrecision(5))); // so 8 m to feet and back is 8 again
}
