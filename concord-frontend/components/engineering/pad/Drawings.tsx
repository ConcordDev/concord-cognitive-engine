'use client';
import css from './pad.module.css';
import { figures } from './units';
import { useEngineeringFea } from '../EngineeringFeaProvider';
import type { FEAModel } from '../types';

/** A portal frame to start from: two W12x50 columns, one W16x40 beam. Loaded only when asked for. */
const EXAMPLE: FEAModel = {
  nodes: [{ id: 'N1', x: 0, y: 0, z: 0 }, { id: 'N2', x: 0, y: 144, z: 0 }, { id: 'N3', x: 120, y: 144, z: 0 }, { id: 'N4', x: 240, y: 144, z: 0 }, { id: 'N5', x: 240, y: 0, z: 0 }],
  members: ([['M1', 'N1', 'N2', 14.6, 391, 12.2], ['M2', 'N2', 'N3', 11.8, 518, 16], ['M3', 'N3', 'N4', 11.8, 518, 16], ['M4', 'N4', 'N5', 14.6, 391, 12.2]] as const).map(([id, nodeI, nodeJ, area, momentI, depthIn]) => ({ id, nodeI, nodeJ, area, momentI, depthIn, elasticModulus: 29e6, allowableStress: 30000, material: 'A992 Steel' })),
  loads: [{ nodeId: 'N3', Fy: -20000 }, { nodeId: 'N2', Fx: 3000 }],
  supports: ['N1', 'N5'].map((nodeId) => ({ nodeId, type: 'fixed' as const, fixedDOF: ['x', 'y', 'z', 'rx', 'ry', 'rz'] })),
};

/** The frame as it stands, from the front. After a solve, the bent shape is drawn over it, much enlarged. */
export function FrameDrawing() {
  const { model, setModel, feaDisplacements, feaMembers } = useEngineeringFea();
  const { nodes, members, supports, loads } = model;
  if (!nodes.length) {
    return (
      <section className={`${css.card} ${css.fill} ${css.blank}`} aria-label="Frame drawing">
        <div><h2>Your frame draws itself here</h2><p className={css.muted}>Add nodes, join them with members, then fix a support and add a load.</p><button className={css.quiet} onClick={() => setModel(EXAMPLE)}>Start from an example frame</button></div>
      </section>
    );
  }
  const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const k = Math.min(400 / Math.max(w, 1), 300 / Math.max(h, 1)), ox = 320 - (w * k) / 2, oy = 84 + h * k;
  const at = (id: string, bend = 0): [number, number] | null => {
    const n = nodes.find((v) => v.id === id), d = bend ? feaDisplacements.find((v) => v.nodeId === id) : null;
    return n ? [ox + (n.x - x0) * k + (d?.dx ?? 0) * bend, oy - (n.y - y0) * k - (d?.dy ?? 0) * bend] : null;
  };
  const most = Math.max(0, ...feaDisplacements.map((d) => Math.hypot(d.dx, d.dy))), bend = most > 0 ? 34 / most : 0;
  const line = (a: string, b: string, s = 0) => { const p = at(a, s), q = at(b, s); return p && q ? `M${p.join(' ')}L${q.join(' ')}` : ''; };
  return (
    <section className={css.card} aria-label="Frame drawing">
      <h2>Frame, from the front</h2>
      <svg viewBox={`0 0 640 ${oy + 36}`} className={css.figure} role="img" aria-label={`${nodes.length} nodes, ${members.length} members, ${supports.length} supports, ${loads.length} loads`}>
        {members.map((m) => {
          const used = feaMembers.find((v) => v.id === m.id)?.utilization, p = at(m.nodeI), q = at(m.nodeJ);
          return <g key={m.id}><path className={used != null && used > 1 ? css.memberBad : css.member} d={line(m.nodeI, m.nodeJ)} />{p && q && <text x={(p[0] + q[0]) / 2 + 8} y={(p[1] + q[1]) / 2 - 8}>{m.id}{used != null ? ` ${Math.round(used * 100)}%` : ''}</text>}</g>;
        })}
        {bend > 0 && members.map((m) => <path key={m.id} className={css.bent} d={line(m.nodeI, m.nodeJ, bend)} />)}
        {supports.map((s, i) => { const p = at(s.nodeId); if (!p) return null; const [x, y] = p; return <g key={i} className={css.ink}>{s.type === 'roller' ? <circle cx={x} cy={y + 9} r={7} /> : s.type === 'pinned' ? <path d={`M${x} ${y + 3}l-10 14h20z`} /> : <path d={`M${x - 14} ${y + 3}h28`} strokeWidth={4} />}<path d={`M${x - 16} ${y + 18}h32`} /></g>; })}
        {loads.map((l, i) => {
          const p = at(l.nodeId), fx = l.Fx ?? 0, fy = l.Fy ?? 0, f = Math.hypot(fx, fy);
          if (!p || !f) return null;
          const a = (Math.atan2(-fy, fx) * 180) / Math.PI;
          return <g key={i} className={css.load}><path transform={`translate(${p[0]} ${p[1]}) rotate(${a})`} d="M-46 0H-5m-9-5l9 5-9 5" strokeWidth={2.5} /><text x={p[0] - (fx / f) * 52 + (fy ? 8 : 0)} y={p[1] + (fy / f) * 50 + (fy ? 2 : 4)} textAnchor={fy ? 'start' : fx > 0 ? 'end' : 'start'}>{figures(f)} lb</text></g>;
        })}
        {nodes.map((n) => { const p = at(n.id)!; return <g key={n.id}><circle cx={p[0]} cy={p[1]} r={4} className={css.beam} /><text x={p[0] - 8} y={p[1] - 9} textAnchor="end">{n.id}</text></g>; })}
      </svg>
      <p className={css.muted}>{bend > 0 ? `Blue shows how it bends, enlarged ${figures(Math.round(bend / k))} times. ` : ''}Depth (Z) is not shown.</p>
    </section>
  );
}

/** The chain drawn as it is typed: each length starts where the last one stopped, and what is left over is the gap. */
export function StackDrawing({ links }: { links: { name: string; nominal: number; tolerance: number; direction: number }[] }) {
  const real = links.filter((l) => l.nominal || l.tolerance);
  if (!real.length) return <section className={`${css.card} ${css.fill} ${css.blank}`} aria-label="Stack drawing"><div><h2>The stack draws itself here</h2><p className={css.muted}>Add each length in the loop. Plus opens the gap, minus closes it.</p></div></section>;
  let run = 0;
  const steps = real.map((l) => { const from = run; run += l.nominal * (l.direction >= 0 ? 1 : -1); return { ...l, from, to: run }; });
  const ends = [0, ...steps.map((s) => s.to)], lo = Math.min(...ends), k = 480 / Math.max(Math.max(...ends) - lo, 1e-9), x = (v: number) => 80 + (v - lo) * k;
  const H = 46, tall = steps.length * H + 84, y = steps.length * H + 30, tight = Math.abs(x(run) - x(0)) < 4;
  return (
    <section className={`${css.card} ${css.fill}`} aria-label="Stack drawing">
      <h2>The loop, end to end</h2>
      <svg viewBox={`0 0 640 ${tall}`} className={css.figure} role="img" aria-label={`Left over: ${figures(run)}`}>
        {steps.map((s, i) => { const yy = 28 + i * H, a = x(s.from), b = x(s.to), d = b >= a ? -1 : 1; return <g key={i} className={s.direction >= 0 ? css.ink : css.load}><path d={`M${a} ${yy}H${b}`} strokeWidth={2} />{Math.abs(b - a) > 8 && <path d={`M${b + d * 8} ${yy - 5}L${b} ${yy}l${d * 8} 5`} strokeWidth={2} />}<circle cx={a} cy={yy} r={3} /><path d={`M${b} ${yy}v${i < steps.length - 1 ? H : H + 2}`} strokeDasharray="3 4" /><text x={(a + b) / 2} y={yy - 7} textAnchor="middle">{s.name || `Length ${i + 1}`} {figures(s.nominal)} ±{figures(s.tolerance)}</text></g>; })}
        <path d={`M${x(0)} 28V${y}`} className={css.dim} strokeDasharray="3 4" />
        <path d={`M${x(0)} ${y}H${tight ? x(0) + 4 : x(run)}`} className={run < 0 ? css.memberBad : css.gap} />
        <text x={x(0) + 8} y={y + 26} className={css.plotName}>Left over: {figures(run)}</text>
      </svg>
    </section>
  );
}
