'use client';
/** Powder to solution, buffer, and serial dilution: answers appear as you type, with their working. */
import { useState } from 'react';
import css from './bench.module.css';
import { KeepAsPage } from './KeepAsPage';
import { buffer, powder, serial, sig } from './formulas';
import type { Act } from './useBench';

const num = (v?: string) => (v?.trim() ? Number(v) : NaN);
function Fields({ of, v, set }: { of: [string, string, string][]; v: Record<string, string>; set: (v: Record<string, string>) => void }) {
  return <div className="mt-3 grid grid-cols-2 gap-2">{of.map(([k, label, eg]) => <label key={k} className={css.label}>{label}<input className={`${css.field} ${css.num}`} inputMode="decimal" placeholder={eg} value={v[k] || ''} onChange={(e) => set({ ...v, [k]: e.target.value })} /></label>)}</div>;
}
const full = (v: Record<string, string>, keys: string[]) => keys.every((k) => v[k]?.trim());
const No = () => <p className={`${css.note} ${css.warn} mt-3`}>Those numbers have no answer. Check each one.</p>;

export function FormulaCalcs(p: { act: Act; busy: boolean }) {
  const [s, setS] = useState<Record<string, string>>({}), [b, setB] = useState<Record<string, string>>({}), [d, setD] = useState<Record<string, string>>({});
  const g = powder(num(s.c), num(s.v), num(s.m), s.p?.trim() ? num(s.p) : 100);
  const f = buffer(num(b.ph), num(b.pka), num(b.c));
  const t = serial(num(d.c), num(d.f), num(d.v), num(d.n));
  const powderWork = `${s.c} mol/L x ${s.v} mL x ${s.m} g/mol${s.p?.trim() ? ` / ${s.p}% pure` : ''}`;
  return (
    <>
      <section className={css.card} aria-label="Powder to solution">
        <h2>Powder to solution</h2>
        <Fields of={[['c', 'Strength (mol/L)', '0.1'], ['v', 'Volume (mL)', '250'], ['m', 'Molar mass (g/mol)', '40.00'], ['p', 'Purity (%), optional', '100']]} v={s} set={setS} />
        {full(s, ['c', 'v', 'm']) && (g ? <div className={`${css.well} mt-3`} role="status"><p className={css.big} style={{ fontSize: 26 }}>{sig(g.grams)} g</p><p className={`${css.num} ${css.small} mt-1`}>{powderWork}</p><p className={`${css.small} my-2`}>Dissolve, then make up to {s.v} mL.</p><KeepAsPage {...p} title={`Solution, ${s.c} mol/L`} body={`Weigh ${sig(g.grams)} g and make up to ${s.v} mL\n${powderWork}`} /></div> : <No />)}
      </section>
      <section className={css.card} aria-label="Buffer">
        <h2>Buffer</h2>
        <Fields of={[['ph', 'Target pH', '5.0'], ['pka', 'pKa of the acid', '4.76'], ['c', 'Total buffer (mol/L)', '0.1']]} v={b} set={setB} />
        {full(b, ['ph', 'pka', 'c']) && (f ? <div className={`${css.well} mt-3`} role="status"><p className={css.num}><b>{sig(f.acid)}</b> mol/L acid form</p><p className={css.num}><b>{sig(f.base)}</b> mol/L base form</p><p className={`${css.small} my-2`}>pH = pKa + log([base]/[acid]), ratio {sig(f.ratio)}.{!f.inRange && ' The target is more than 1 pH unit from the pKa, so this buffer will hold poorly.'}</p><KeepAsPage {...p} title={`Buffer, pH ${b.ph}`} body={`Acid form ${sig(f.acid)} mol/L, base form ${sig(f.base)} mol/L\npH ${b.ph}, pKa ${b.pka}, total ${b.c} mol/L, base to acid ratio ${sig(f.ratio)}`} /></div> : <No />)}
      </section>
      <section className={css.card} aria-label="Serial dilution">
        <h2>Serial dilution</h2>
        <Fields of={[['c', 'Starting strength', '100'], ['f', 'Dilute by (times)', '10'], ['v', 'Volume per tube', '1000'], ['n', 'Tubes', '6']]} v={d} set={setD} />
        {full(d, ['c', 'f', 'v', 'n']) && (t ? <div className={`${css.well} mt-3`} role="status"><p>Move <b className={css.num}>{sig(t.transfer)}</b> into <b className={css.num}>{sig(t.diluent)}</b> of diluent each time.</p><ol className="my-2 grid grid-cols-2 gap-x-6">{t.tubes.map((x) => <li key={x.tube} className={`${css.num} flex justify-between text-[14px]`}><span className={css.muted}>Tube {x.tube}</span>{sig(x.conc)}</li>)}</ol><p className={`${css.small} mb-2`}>Same units as you typed.</p><KeepAsPage {...p} title={`Serial dilution, ${d.f}x`} body={[`Move ${sig(t.transfer)} into ${sig(t.diluent)} of diluent each time`, ...t.tubes.map((x) => `Tube ${x.tube}: ${sig(x.conc)}`)].join('\n')} /></div> : <No />)}
      </section>
    </>
  );
}
