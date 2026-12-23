'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import css from './pad/pad.module.css';
import { ask } from './pad/usePad';
import { figures } from './pad/units';
import { useEngineeringFea } from './EngineeringFeaProvider';

const said = (e: unknown) => (e as Error).message;
const list = (s: string) => s.split(/[,\s]+/).filter(Boolean).map(Number);

function Box({ label, value, onChange, unit, hint }: { label: string; value: string; onChange: (v: string) => void; unit?: string; hint?: string }) {
  return <div className={css.fieldWrap}><label>{label}<div className={css.field}><input value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" />{unit && <span>{unit}</span>}</div></label>{hint && <p className={css.hint}>{hint}</p>}</div>;
}

const UNITS: [string, [string, string][]][] = [
  ['Length', [['mm', 'mm'], ['m', 'm'], ['in', 'in'], ['ft', 'ft']]], ['Mass', [['kg', 'kg'], ['lb', 'lb']]], ['Force', [['n', 'N'], ['lbf', 'lbf']]], ['Pressure', [['mpa', 'MPa'], ['psi', 'psi']]],
  ['Temperature', [['c', '°C'], ['f', '°F']]], ['Torque', [['nm', 'N·m'], ['ftlb', 'ft·lb']]], ['Volume', [['l', 'L'], ['gal', 'gal']]],
];
export function UnitStrip() {
  const [kind, setKind] = useState(0), [value, setValue] = useState(''), [from, setFrom] = useState('mm'), [to, setTo] = useState('in');
  const [out, setOut] = useState<{ text: string; bad?: boolean } | null>(null);
  const units = UNITS[kind][1], options = units.map(([id, label]) => <option key={id} value={id}>{label}</option>);
  const go = async () => {
    if (!value.trim() || !Number.isFinite(Number(value))) { setOut({ text: 'Type a number first.', bad: true }); return; }
    try { const r = await ask<{ input: string; output: string }>('engineering', 'unitConvert', { value: Number(value), from, to }); setOut({ text: `${r.input} = ${r.output}` }); } catch (e) { setOut({ text: said(e), bad: true }); }
  };
  return (
    <form className={css.card} aria-label="Unit converter" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <div className={css.line}>
        <div className={css.fieldWrap}><label>Convert<select className={css.select} value={kind} onChange={(e) => { const k = Number(e.target.value); setKind(k); setFrom(UNITS[k][1][0][0]); setTo(UNITS[k][1].at(-1)![0]); setOut(null); }}>{UNITS.map(([n], i) => <option key={n} value={i}>{n}</option>)}</select></label></div>
        <Box label="Value" value={value} onChange={setValue} />
        <div className={css.fieldWrap}><label>From<select className={css.select} value={from} onChange={(e) => setFrom(e.target.value)}>{options}</select></label></div>
        <div className={css.fieldWrap}><label>To<select className={css.select} value={to} onChange={(e) => setTo(e.target.value)}>{options}</select></label></div>
        <button type="submit" className={css.quiet}>Convert</button>
        {out && <p role={out.bad ? 'alert' : 'status'} className={out.bad ? css.fieldBad : css.done}>{out.text}</p>}
      </div>
    </form>
  );
}

type Point = { x: number; y: number };
interface Pose { points: Point[]; endEffector?: Point; orientation?: number; maxReach?: number; reachable?: boolean; converged?: boolean; angles?: number[]; error?: number }
function Arm({ points }: { points?: Point[] }) {
  if (!points?.length) return null;
  const k = 130 / Math.max(1, ...points.flatMap((p) => [Math.abs(p.x), Math.abs(p.y)])), at = (p: Point) => [150 + p.x * k, 150 - p.y * k];
  return <svg viewBox="0 0 300 300" className={css.arm} role="img" aria-label="Arm position from the solver"><path d="M150 0V300M0 150H300" stroke="#a9bd9a" /><polyline fill="none" stroke="#1d2723" strokeWidth={5} strokeLinejoin="round" points={points.map((p) => at(p).join()).join(' ')} />{points.map((p, i) => <circle key={i} cx={at(p)[0]} cy={at(p)[1]} r={5} fill={i === points.length - 1 ? '#1748b5' : '#1d2723'} />)}</svg>;
}
export function RobotsRoom() {
  const [links, setLinks] = useState(''), [angles, setAngles] = useState(''), [x, setX] = useState(''), [y, setY] = useState('');
  const [pose, setPose] = useState<{ kind: 'forward' | 'inverse'; r: Pose } | null>(null), [error, setError] = useState('');
  const [fleet, setFleet] = useState<{ id?: string; name?: string; status?: string }[] | null>(null), [name, setName] = useState(''), [fleetError, setFleetError] = useState('');
  const load = useCallback(async () => { setFleetError(''); try { const r = await ask<{ robots?: []; fleet?: [] }>('robotics', 'fleetList'); setFleet(r?.robots ?? r?.fleet ?? []); } catch (e) { setFleetError(said(e)); } }, []);
  useEffect(() => { void load(); }, [load]);
  const solve = async (kind: 'forward' | 'inverse') => {
    const l = list(links), a = list(angles);
    setError('');
    if (!l.length || l.some((v) => !(v > 0))) { setError('Give each link length in mm, for example 300, 250.'); return; }
    if (kind === 'forward' && (a.length !== l.length || a.some((v) => !Number.isFinite(v)))) { setError(`Give ${l.length} joint angles, one for each link.`); return; }
    if (kind === 'inverse' && (!x.trim() || !y.trim() || !Number.isFinite(Number(x)) || !Number.isFinite(Number(y)))) { setError('Give the X and Y you want to reach.'); return; }
    try { setPose({ kind, r: await ask<Pose>('robotics', kind === 'forward' ? 'forwardKinematics' : 'inverseKinematics', kind === 'forward' ? { links: l, angles: a } : { links: l, targetX: Number(x), targetY: Number(y) }) }); } catch (e) { setPose(null); setError(said(e)); }
  };
  const register = async () => { if (!name.trim()) return; try { await ask('robotics', 'fleetRegister', { name: name.trim() }); setName(''); await load(); } catch (e) { setFleetError(said(e)); } };
  const r = pose?.r;
  return (
    <div className={css.two}>
      <section className={css.card} aria-label="Arm position"><h2>Where does the arm reach?</h2>
        <div className={css.pair} style={{ margin: '12px 0' }}><Box label="Link lengths, mm" value={links} onChange={setLinks} hint="Such as 300, 250" /><Box label="Joint angles, degrees" value={angles} onChange={setAngles} hint="Such as 45, -30" /><Box label="Reach X" unit="mm" value={x} onChange={setX} /><Box label="Reach Y" unit="mm" value={y} onChange={setY} /></div>
        <div className={css.line}><button className={css.go} onClick={() => void solve('forward')}>Find the tip</button><button className={css.quiet} onClick={() => void solve('inverse')}>Find the angles</button></div>
        {error && <p className={css.fieldBad} role="alert">{error}</p>}
        {r && <div className={css.sectionRow} role="status"><Arm points={r.points} /><dl className={css.props} style={{ gridTemplateColumns: '1fr' }}>
          {pose.kind === 'inverse' && <div><dt>Result</dt><dd>{r.reachable === false ? 'Too far to reach' : r.converged ? 'Reached' : 'Not reached'}</dd></div>}
          {pose.kind === 'inverse' && <div><dt>Angles</dt><dd>{(r.angles ?? []).map((v) => `${figures(v)}°`).join(', ')}</dd></div>}
          <div><dt>Tip</dt><dd>{figures(r.endEffector?.x)}, {figures(r.endEffector?.y)} mm</dd></div>
          {pose.kind === 'forward' ? <><div><dt>Points at</dt><dd>{figures(r.orientation)}°</dd></div><div><dt>Longest reach</dt><dd>{figures(r.maxReach)} mm</dd></div></> : <div><dt>Off by</dt><dd>{figures(r.error)} mm</dd></div>}
        </dl></div>}
      </section>
      <section className={css.card} aria-label="Your robots"><h2>Your robots</h2>
        {fleetError ? <p className={css.fieldBad} role="alert">{fleetError} <button className={css.link} onClick={() => void load()}>Try again</button></p> : fleet === null ? <p className={css.muted} role="status">Loading…</p> : fleet.length === 0 ? <p className={css.muted}>None yet. Adding one keeps a record. It does not connect to the machine.</p> : <ul>{fleet.map((b, i) => <li key={b.id ?? i} className={css.check} style={{ padding: '9px 0' }}><b>{b.name ?? b.id}</b></li>)}</ul>}
        <form className={css.line} style={{ margin: '12px 0' }} onSubmit={(e) => { e.preventDefault(); void register(); }}><Box label="Robot name" value={name} onChange={setName} /><button className={css.quiet} disabled={!name.trim()}>Add robot</button></form>
        <p className={css.muted}>Missions, logs, safety limits and path planning are in <Link href="/lenses/robotics" className={css.link}>Robotics</Link>, on the same records.</p>
      </section>
    </div>
  );
}

/** FEA receipts (FIX-engineering-011): Factor of Safety, moment and reactions from the frame solve, with the model's units. */
export function FeaReceipts() {
  const { summary, feaResult, status } = useEngineeringFea();
  if (!summary) return status ? <p className={css.card}>{status}</p> : null;
  const fr = feaResult as unknown as { reactions?: Array<{ nodeId: string; dof: string; force: number }>; memberForces?: Array<{ momentI?: number; momentJ?: number }> } | null;
  const reactionsByNode = new Map<string, Array<{ dof: string; force: number }>>();
  for (const r of fr?.reactions ?? []) if (Math.abs(r.force) >= 1e-9) reactionsByNode.set(r.nodeId, [...(reactionsByNode.get(r.nodeId) ?? []), r]);
  const maxMoment = Math.max(0, ...(fr?.memberForces ?? []).flatMap((m) => [Math.abs(m.momentI ?? 0), Math.abs(m.momentJ ?? 0)]));
  const fos = summary.maxUtilization > 0 ? 1 / summary.maxUtilization : null;
  return (
    <div className={css.tiles} aria-label="FEA receipts">
      <div className={css.tile}>Moves at most<b>{figures(summary.maxDisplacement)} in</b></div>
      <div className={css.tile}>Stress used<b data-bad={summary.maxUtilization > 1 || undefined}>{(summary.maxUtilization * 100).toFixed(1)}%</b></div>
      <div className={css.tile}>Stress check<b data-bad={!summary.allPass || undefined}>{summary.allPass ? 'Pass' : 'Fail'}</b>Stress only, not buckling</div>
      <div className={css.tile}>Factor of Safety<b>{fos !== null ? fos.toFixed(2) : '–'}</b></div>
      <div className={css.tile}>Max Bending Moment<b>{figures(maxMoment)} lb·in</b></div>
      <div className={css.tile} style={{ gridColumn: 'span 2' }}>Support Reactions{reactionsByNode.size === 0 ? <b>none</b> : [...reactionsByNode].map(([id, rs]) => <div key={id} style={{ fontFamily: 'var(--mono)' }}>{id}: {rs.map((r) => `${r.dof} ${figures(r.force)} ${r.dof.startsWith('r') ? 'lb·in' : 'lb'}`).join(', ')}</div>)}</div>
    </div>
  );
}
