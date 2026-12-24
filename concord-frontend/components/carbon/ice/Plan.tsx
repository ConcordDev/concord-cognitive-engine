'use client';
/** Targets: the straight line down from the base year, what was really logged, and what the planned cuts would do. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { SCOPES, ask, counted, num, sum, thisYear, tonnes, words, yearOf, type Target } from './data';
import type { useIce } from './useIce';
import s from './ice.module.css';

interface Progress { onTrack: boolean | null; reductionAchievedPct: number | null; expectedReductionPct: number | null; currentEmissions: number; basePeriodEmissions: number | null; comparison: { likeForLike: boolean; note: string } }
export function Plan({ ice }: { ice: ReturnType<typeof useIce> }) {
  const now = Number(thisYear());
  const [pick, setPick] = useState(''), t = ice.targets.find((x) => x.id === pick) ?? ice.targets[ice.targets.length - 1];
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState<{ id: string; p: Progress } | null>(null), [growth, setGrowth] = useState('0');
  const [f, setF] = useState({ name: '', baseYear: String(now - 1), targetYear: String(now + 5), pct: '42', base: '', scopes: [1, 2, 3] });
  const [p, setP] = useState({ name: '', cut: '' });
  const logged = (y: number, scopes: number[]) => sum(ice.activities.filter((a) => counted(a) && yearOf(a) === String(y) && scopes.includes(a.scope)), (a) => a.co2eTonnes);
  const fromLog = logged(Number(f.baseYear), f.scopes), base = f.base === '' ? fromLog : Number(f.base);
  const live = ice.projects.filter((x) => !['cancelled'].includes(x.status)), cut = sum(live, (x) => x.expectedReductionTonnesPerYear);
  const go = async (fn: () => Promise<string>) => { setBusy(true); const ok = await ice.act(fn); setBusy(false); return ok; };
  const check = async (x: Target) => { setBusy(true); try { setProgress({ id: x.id, p: await ask<Progress>('targets-progress', { id: x.id }) }); } catch (e) { ice.setSaid({ text: (e as Error).message, bad: true }); } setBusy(false); };
  const seen = progress && t && progress.id === t.id ? progress.p : null;
  return (
    <div className={s.split}>
      <div className={s.main}>
        {!t && !(base > 0) && <p className={s.none}>Log a year of bills, or type a base-year figure, and the path to your target is drawn here.</p>}
        {!t && base > 0 && Number(f.targetYear) > Number(f.baseYear) && (
          <>
            <div className={s.bar}><h2>Preview, not set yet</h2><span>{f.pct}% less by {f.targetYear} than {f.baseYear}. Change the figures and the path moves.</span></div>
            <Path t={{ id: 'draft', name: '', status: 'draft', baseYear: Number(f.baseYear), targetYear: Number(f.targetYear), baseCo2eTonnes: base, reductionPct: Number(f.pct) || 0, scopes: f.scopes }} actual={(y) => logged(y, f.scopes)} cut={cut} growth={Number(growth) || 0} />
          </>
        )}
        {t && (
          <>
            <div className={s.bar}>
              {ice.targets.length > 1 ? <select aria-label="Target" value={t.id} onChange={(e) => setPick(e.target.value)}>{ice.targets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : <h2>{t.name}</h2>}
              <span>{t.reductionPct}% less by {t.targetYear} than {t.baseYear}, scope {t.scopes.join(', ')}</span>
              <button type="button" className={`${s.quiet} ${s.push}`} disabled={busy} onClick={() => void check(t)}>Check progress</button>
            </div>
            <Path t={t} actual={(y) => logged(y, t.scopes)} cut={cut} growth={Number(growth) || 0} />
            {seen && <p role="status" className={s.notice}>{seen.comparison.likeForLike ? <span><b>{seen.onTrack ? 'On track.' : 'Behind.'}</b> {tonnes(seen.currentEmissions)} so far this year against {tonnes(seen.basePeriodEmissions ?? 0)} by the same date in {t.baseYear}: {num(Math.abs(seen.reductionAchievedPct ?? 0), 1)}% {(seen.reductionAchievedPct ?? 0) >= 0 ? 'less' : 'more'}. The path asks for {num(seen.expectedReductionPct ?? 0, 1)}% less by now.</span> : <span>Nothing was logged for these dates in {t.baseYear}, so there is no fair comparison yet. Add {t.baseYear}’s bills to get one.</span>}</p>}
          </>
        )}
        <section>
          <div className={s.head}><h2>Planned cuts</h2>{live.length > 0 && <span className={s.mono}>{tonnes(cut)} a year</span>}</div>
          {ice.projects.length === 0 ? <p className={s.hint}>LED lights, a heat pump, one electric van. Add what you plan and your own estimate of what it saves.</p> : (
            <ul className={s.plans}>{ice.projects.map((x) => <li key={x.id} data-off={x.status === 'cancelled' || undefined}><b>{x.name}</b><span className={s.mono}>{tonnes(x.expectedReductionTonnesPerYear)} a year</span><select aria-label={`Status of ${x.name}`} value={x.status} disabled={busy} onChange={(e) => { const v = e.target.value; void go(async () => { await ask('projects-update-status', { id: x.id, status: v }); return `${x.name}: ${words(v)}.`; }); }}>{['proposed', 'approved', 'in_progress', 'completed', 'cancelled'].map((v) => <option key={v} value={v}>{words(v).replace(/^./, (c) => c.toUpperCase())}</option>)}</select></li>)}</ul>
          )}
          <form className={s.inline} onSubmit={async (e) => { e.preventDefault(); if (await go(async () => { await ask('projects-create', { name: p.name, expectedReductionTonnesPerYear: Number(p.cut) }); return `${p.name} added to the plan.`; })) setP({ name: '', cut: '' }); }}>
            <label>What you will change<input required maxLength={120} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></label><label>Tonnes saved a year<input required inputMode="decimal" className={s.mono} value={p.cut} onChange={(e) => setP({ ...p, cut: e.target.value })} /></label><button type="submit" className={s.quiet} disabled={busy || !(Number(p.cut) > 0)}>Add to plan</button>
          </form>
          {t && <label className={s.growth}>If nothing changed, emissions would grow each year by <span className={s.unit}><input inputMode="decimal" className={s.mono} value={growth} onChange={(e) => setGrowth(e.target.value)} /><span>%</span></span></label>}
        </section>
      </div>
      <aside className={s.side}>
        <form onSubmit={async (e) => { e.preventDefault(); if (await go(async () => { const r = await ask<{ target: Target }>('targets-create', { name: f.name.trim() || `${f.pct}% by ${f.targetYear}`, baseYear: Number(f.baseYear), targetYear: Number(f.targetYear), baseCo2eTonnes: base, reductionPct: Number(f.pct), scopes: f.scopes }); setPick(r.target.id); return 'Target set.'; })) setF({ ...f, name: '', base: '' }); }}>
          <h2>Set a target</h2>
          <label>Name<input maxLength={120} placeholder={`${f.pct}% by ${f.targetYear}`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <div className={s.pair}><label>From<input required inputMode="numeric" className={s.mono} value={f.baseYear} onChange={(e) => setF({ ...f, baseYear: e.target.value })} /></label><label>By<input required inputMode="numeric" className={s.mono} value={f.targetYear} onChange={(e) => setF({ ...f, targetYear: e.target.value })} /></label><label>Cut, %<input required inputMode="decimal" className={s.mono} value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value })} /></label></div>
          <fieldset className={s.scopePick}><legend>Counting</legend>{SCOPES.map((x) => <label key={x.n} className={s.check}><input type="checkbox" checked={f.scopes.includes(x.n)} onChange={(e) => setF({ ...f, scopes: e.target.checked ? [...f.scopes, x.n].sort() : f.scopes.filter((v) => v !== x.n) })} />{x.name}</label>)}</fieldset>
          <label>{f.baseYear} emissions, tonnes<input inputMode="decimal" className={s.mono} value={f.base} placeholder={fromLog > 0 ? `${num(fromLog)} from your records` : 'Enter a figure'} onChange={(e) => setF({ ...f, base: e.target.value })} /></label>
          {base > 0 && Number(f.pct) > 0 && <p>That means {tonnes(base * (1 - Number(f.pct) / 100))} or less in {f.targetYear}.</p>}
          <button type="submit" className={s.go} disabled={busy || !(base > 0) || !f.scopes.length || !(Number(f.targetYear) > Number(f.baseYear))}>Set target</button>
        </form>
        <p className={s.hint}>Credits never count toward a target. The Science Based Targets initiative asks companies for about 42% less in Scope 1 and 2 by 2030 than 2020.</p>
      </aside>
    </div>
  );
}

function Path({ t, actual, cut, growth }: { t: Target; actual: (y: number) => number; cut: number; growth: number }) {
  const now = Number(thisYear()), box = useRef<HTMLDivElement>(null), [wide, setWide] = useState(760);
  // Drawn at the width it is shown, so the labels stay readable on a phone.
  useEffect(() => { const el = box.current; if (!el || typeof ResizeObserver === 'undefined') return; const ro = new ResizeObserver(([e]) => { if (e.contentRect.width > 0) setWide(Math.round(e.contentRect.width)); }); ro.observe(el); return () => ro.disconnect(); }, []);
  const W = Math.max(280, wide), H = 320, L = 44, B = 34, T = 18, R = 94, pad = Math.min(30, W / 16);
  const years = useMemo(() => Array.from({ length: Math.max(1, Math.min(60, t.targetYear - t.baseYear)) + 1 }, (_, i) => t.baseYear + i), [t.baseYear, t.targetYear]);
  const goal = t.baseCo2eTonnes * (1 - t.reductionPct / 100), line = (y: number) => t.baseCo2eTonnes + ((goal - t.baseCo2eTonnes) * (y - t.baseYear)) / (t.targetYear - t.baseYear);
  const real = years.filter((y) => y <= now).map((y) => ({ y, v: actual(y) })).filter((d) => d.v > 0);
  // The plan starts from the last full year, or from this year once it has already passed that.
  const full = real.filter((d) => d.y < now).pop() ?? { y: t.baseYear, v: t.baseCo2eTonnes }, soFar = real.find((d) => d.y === now), from = soFar && soFar.v > full.v ? soFar : full;
  const plan = years.filter((y) => y >= from.y).map((y) => ({ y, v: Math.max(0, from.v * (1 + growth / 100) ** (y - from.y) - (y > from.y ? cut : 0)) }));
  const top = Math.max(t.baseCo2eTonnes, ...real.map((d) => d.v), ...plan.map((d) => d.v), 1) * 1.08;
  const x = (y: number) => L + pad + ((y - t.baseYear) / (t.targetYear - t.baseYear)) * (W - L - R - pad), yy = (v: number) => T + (1 - v / top) * (H - T - B);
  const step = Math.max(1, Math.ceil(years.length / Math.max(2, Math.floor((W - L - R) / 54)))), raw = top / 4, mag = 10 ** Math.floor(Math.log10(raw)), tick = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((v) => v >= raw) ?? raw;
  const path = (d: { y: number; v: number }[]) => d.map((q, i) => `${i ? 'L' : 'M'}${x(q.y).toFixed(1)} ${yy(q.v).toFixed(1)}`).join('');
  const w = Math.min(pad * 1.5, ((W - L - R) / years.length) * 0.5), end = plan[plan.length - 1], apart = Math.abs(yy(end.v) - yy(goal)) < 34;
  return (
    <figure className={s.path}>
      <div ref={box}><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Path from ${tonnes(t.baseCo2eTonnes)} in ${t.baseYear} to ${tonnes(goal)} in ${t.targetYear}. Your plan reaches ${tonnes(end.v)}.`}>
        {Array.from({ length: Math.floor(top / tick) + 1 }, (_, i) => i * tick).map((v) => <g key={v}><line x1={L} x2={W - R} y1={yy(v)} y2={yy(v)} stroke="#d5e0e6" /><text x={L - 9} y={yy(v) + 4} textAnchor="end">{num(v, 1)}</text></g>)}
        {years.filter((_, i) => (years.length - 1 - i) % step === 0).map((y) => <text key={y} x={x(y)} y={H - 10} textAnchor="middle">{y}</text>)}
        {real.map((d) => <rect key={d.y} x={x(d.y) - w / 2} width={w} y={yy(d.v)} height={H - B - yy(d.v)} rx="2" fill={d.y === now ? '#a9c7d7' : '#6f9ab5'}><title>{d.y}{d.y === now ? ' so far' : ''}: {tonnes(d.v)} logged</title></rect>)}
        <path d={path([{ y: t.baseYear, v: line(t.baseYear) }, { y: t.targetYear, v: goal }])} fill="none" stroke="#1d3140" strokeWidth="2.5" />
        <path d={path(plan)} fill="none" stroke="#9a5a24" strokeWidth="2.5" strokeDasharray="6 5" />
        <circle cx={x(t.targetYear)} cy={yy(goal)} r="5" fill="#1d3140" /><circle cx={x(end.y)} cy={yy(end.v)} r="5" fill="#9a5a24" />
        <text x={W - R + 12} y={yy(goal) + (apart && goal <= end.v ? 20 : apart ? -8 : 4)} className={s.pathName}>Target {num(goal, 1)}</text>
        <text x={W - R + 12} y={yy(end.v) + (apart && goal <= end.v ? -8 : apart ? 20 : 4)} className={s.pathName} style={{ fill: '#8a4e1d' }}>Plan {num(end.v, 1)}</text>
      </svg></div>
      <figcaption><span><i data-k="bar" />Logged, tonnes</span><span><i data-k="line" />Path to the target</span><span><i data-k="plan" />Your plan, from your own estimates</span></figcaption>
    </figure>
  );
}
