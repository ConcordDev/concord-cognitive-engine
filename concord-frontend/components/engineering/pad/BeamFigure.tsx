import css from './pad.module.css';
import type { Fields, Result } from './sheet';
import { fromServer, show, toServer, unitOf, type System } from './units';

const X0 = 64, X1 = 596, W = X1 - X0;
const num = (t: string) => { const n = Number(t); return t.trim() && Number.isFinite(n) && n > 0 ? n : 0; };

function Support({ x, y, kind, end }: { x: number; y: number; kind: string; end: 'left' | 'right' }) {
  if (kind === 'fixed' || kind === 'cantilever') {
    if (kind === 'cantilever' && end === 'right') return null;
    const s = end === 'left' ? -1 : 1;
    return <g className={css.ink}><path d={`M${x} ${y - 30}V${y + 30}`} strokeWidth={3} />{[-26, -14, -2, 10, 22].map((d) => <path key={d} d={`M${x} ${y + d}l${s * 9} 8`} />)}</g>;
  }
  if (kind !== 'simply-supported') return null;
  return end === 'left'
    ? <g className={css.ink}><path d={`M${x} ${y + 5}l-11 17h22z`} /><path d={`M${x - 17} ${y + 22}h34`} /></g>
    : <g className={css.ink}><circle cx={x} cy={y + 12} r={6.5} /><path d={`M${x - 17} ${y + 22}h34`} /></g>;
}

/** The beam as typed. Nothing is drawn that was not stated. */
function Beam({ f, system, eta }: { f: Fields; system: System; eta: number | null }) {
  const y = 86, span = num(f.span), brace = num(f.brace), P = num(f.point), w = num(f.spread), px = f.support === 'cantilever' ? X1 : (X0 + X1) / 2;
  const braces = span && brace && brace < span ? Array.from({ length: Math.min(60, Math.ceil(span / brace) - 1) }, (_, i) => X0 + (W * brace * (i + 1)) / span) : [];
  return (
    <g>
      {w > 0 && <g className={css.load}><path d={`M${X0} 54H${X1}`} />{Array.from({ length: 15 }, (_, i) => X0 + (W * i) / 14).map((x) => <path key={x} d={`M${x} 54V${y - 6}m-3-6l3 6 3-6`} />)}<text x={X0} y={46}>w = {f.spread} {unitOf('line', system)}</text></g>}
      {P > 0 && <g className={css.load}><path d={`M${px} 22V${y - 6}m-5-9l5 9 5-9`} strokeWidth={2.5} /><text x={px - (f.support === 'cantilever' ? 8 : -9)} y={26} textAnchor={f.support === 'cantilever' ? 'end' : 'start'}>P = {f.point} {unitOf('force', system)}</text></g>}
      <rect x={X0} y={y - 5} width={W} height={10} className={eta != null && eta > 1 ? css.beamBad : css.beam} />
      {braces.map((x) => <path key={x} className={css.brace} d={`M${x - 4} ${y - 4}l8 8m0-8l-8 8`} />)}
      {f.support && <><Support x={X0} y={y} kind={f.support} end="left" /><Support x={X1} y={y} kind={f.support} end="right" /></>}
      <g className={css.dim}><path d={`M${X0} 128H${X1}M${X0} 123v10M${X1} 123v10`} /><text x={(X0 + X1) / 2} y={122} textAnchor="middle">{span ? `L = ${f.span} ${unitOf('span', system)}` : 'Span not given'}{braces.length ? `, braced at ${f.brace} ${unitOf('span', system)}` : ''}</text></g>
    </g>
  );
}

function Plot({ r, k, top, title, system }: { r: Result | null; k: 'V' | 'M' | 'd'; top: number; title: string; system: System }) {
  const H = 62, mid = top + H / 2 + 8;
  const kind = k === 'V' ? 'force' : k === 'M' ? 'moment' : 'length';
  if (!r) return <g><text x={X0} y={top} className={css.plotName}>{title}</text><path className={css.axisOff} d={`M${X0} ${mid}H${X1}`} /></g>;
  const values = r.diagram.map((p) => (k === 'd' ? -p.d : p[k])), hi = Math.max(0, ...values), lo = Math.min(0, ...values), size = Math.max(hi - lo, 1e-9);
  const y = (v: number) => top + 10 + ((hi - v) / size) * H;
  const x = (i: number) => X0 + (W * r.diagram[i].x) / r.inputs.spanMm;
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const peak = values.reduce((a, v, i) => (Math.abs(v) > Math.abs(values[a]) + size * 1e-6 ? i : a), 0);
  const px = Math.min(X1 - 6, Math.max(X0 + 6, x(peak)));
  return (
    <g>
      <text x={X0} y={top} className={css.plotName}>{title}</text>
      <text x={X1} y={top} textAnchor="end" className={css.plotPeak}>{show(Math.abs(values[peak]), kind, system)}</text>
      {k !== 'd' && <path className={css.plotFill} d={`${line}L${X1} ${y(0)}L${X0} ${y(0)}Z`} />}
      <path className={css.axis} d={`M${X0} ${y(0)}H${X1}`} />
      <path className={css.plotLine} d={line} />
      <circle cx={px} cy={y(values[peak])} r={3.5} className={css.peak} />
    </g>
  );
}

/** The beam with its shear, moment and bend under it, all on one length scale. */
export function BeamFigure({ f, r, system }: { f: Fields; r: Result | null; system: System }) {
  const worst = r ? Math.max(...r.checks.map((c) => c.eta)) : null;
  const said = r ? `Shear peaks at ${show(r.loads.V, 'force', system)}, moment at ${show(r.loads.M, 'moment', system)}, and it bends ${show(r.loads.deflection, 'length', system)}.` : 'Shear, moment and bend are drawn after the check runs.';
  return (
    <svg viewBox="0 0 640 432" className={css.figure} role="img" aria-label={`Beam drawing. ${said}`}>
      <Beam f={f} system={system} eta={worst} />
      <Plot r={r} k="V" top={160} title="Shear" system={system} />
      <Plot r={r} k="M" top={254} title="Moment" system={system} />
      <Plot r={r} k="d" top={348} title="How it bends (not to scale)" system={system} />
    </svg>
  );
}

/** The section, drawn to scale from its four sizes. */
export function SectionFigure({ d, system }: { d: { height: number; flangeWidth: number; flangeThickness: number; webThickness: number } | null; system: System }) {
  if (!d || !(d.height > 0 && d.flangeWidth > 0 && d.flangeThickness > 0 && d.webThickness > 0)) return <div className={css.sectionBlank}>No section yet</div>;
  const k = 118 / Math.max(d.height, d.flangeWidth), h = d.height * k, b = d.flangeWidth * k, tf = Math.max(2, d.flangeThickness * k), tw = Math.max(2, d.webThickness * k), cx = 92, y = 14;
  const t = (v: number) => show(v, 'length', system);
  return (
    <svg viewBox="0 0 210 162" className={css.section} role="img" aria-label={`Section ${t(d.height)} deep, flanges ${t(d.flangeWidth)} by ${t(d.flangeThickness)}, web ${t(d.webThickness)}`}>
      <path className={css.steel} d={`M${cx - b / 2} ${y}h${b}v${tf}h${-(b - tw) / 2}v${h - 2 * tf}h${(b - tw) / 2}v${tf}h${-b}v${-tf}h${(b - tw) / 2}v${-(h - 2 * tf)}h${-(b - tw) / 2}z`} />
      <g className={css.dim}><path d={`M${cx + b / 2 + 10} ${y}v${h}m-4 0h8m-8 ${-h}h8M${cx - b / 2} ${y + h + 10}h${b}`} /><text x={cx + b / 2 + 16} y={y + h / 2 + 4}>{t(d.height)}</text><text x={cx} y={y + h + 24} textAnchor="middle">{t(d.flangeWidth)}</text></g>
    </svg>
  );
}

export function dimsOf(f: Fields, system: System, shape: { height: number; flangeWidth: number; flangeThickness: number; webThickness: number } | undefined) {
  if (shape) return shape;
  const v = (t: string) => toServer(num(t), 'length', system);
  return { height: v(f.height), flangeWidth: v(f.flangeWidth), flangeThickness: v(f.flangeThickness), webThickness: v(f.webThickness) };
}
export const typed = (value: number, kind: 'length', system: System) => String(Number(fromServer(value, kind, system).toPrecision(4)));
