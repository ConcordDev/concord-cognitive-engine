'use client';
import { useGuest } from '@/lib/guest';
import { useId, type ReactNode } from 'react';
import css from './pad.module.css';
import { dimsOf, typed } from './BeamFigure';
import { figures, unitOf } from './units';
import { kindOf, type Fields } from './sheet';
import type { Pad } from './usePad';

const HELD = [['simply-supported', 'Both ends resting'], ['fixed', 'Both ends fixed'], ['cantilever', 'One end fixed']] as const;

function Num({ pad, k, label, unit, hint }: { pad: Pad; k: keyof Fields; label: string; unit?: string; hint?: string }) {
  const id = useId(), kind = kindOf(k), u = unit ?? (kind ? unitOf(kind, pad.system) : ''), bad = pad.problem?.field === k;
  return (
    <div className={css.fieldWrap}>
      <label htmlFor={id}>{label}</label>
      <div className={css.field} data-bad={bad || undefined}>
        <input id={id} name={k} inputMode="decimal" autoComplete="off" value={pad.f[k]} onChange={(e) => pad.edit({ [k]: e.target.value.replace(',', '.') })} aria-invalid={bad || undefined} aria-describedby={bad ? `${id}-e` : hint ? `${id}-h` : undefined} />
        {u && <span>{u}</span>}
      </div>
      {bad ? <p id={`${id}-e`} className={css.fieldBad} role="alert">{pad.problem?.text}</p> : hint ? <p id={`${id}-h`} className={css.hint}>{hint}</p> : null}
    </div>
  );
}
function Pick({ pad, k, label, children }: { pad: Pad; k: keyof Fields; label: string; children: ReactNode }) {
  const id = useId(), bad = pad.problem?.field === k;
  return (
    <div className={css.fieldWrap}>
      <label htmlFor={id}>{label}</label>
      <select id={id} name={k} className={css.select} data-bad={bad || undefined} value={pad.f[k]} onChange={(e) => pad.edit({ [k]: e.target.value })} aria-invalid={bad || undefined}>{children}</select>
      {bad && <p className={css.fieldBad} role="alert">{pad.problem?.text}</p>}
    </div>
  );
}

export function Inputs({ pad, onCheck }: { pad: Pad; onCheck: () => void }) {
  const { f, shapes, materials, system, busy, found } = pad;
  const guest = useGuest();
  const metals = (materials ?? []).filter((m) => m.category === 'metal');
  const custom = f.shape === 'custom';
  const pickShape = (id: string) => {
    if (id !== 'custom') { pad.edit({ shape: id }); return; }
    const d = dimsOf(f, system, shapes?.find((s) => s.id === f.shape)); // start a custom section from the one on the sheet
    pad.edit({ shape: id, ...(d.height > 0 ? { height: typed(d.height, 'length', system), flangeWidth: typed(d.flangeWidth, 'length', system), flangeThickness: typed(d.flangeThickness, 'length', system), webThickness: typed(d.webThickness, 'length', system) } : {}) });
  };
  const bolts = !!(f.boltDiaIn || f.boltCount || f.boltLoad);
  const steel = (id: string) => id === 'steel-a36' || id === 'steel-a992';
  return (
    <form className={css.rail} aria-label="Sheet inputs" onSubmit={(e) => { e.preventDefault(); onCheck(); }}>
      <div className={css.railBody}>
        {pad.loading && <p className={css.hint} role="status">Opening your saved sheets…</p>}
        {pad.opened && !pad.loading && (
          <p className={css.hint} role="status">
            Opened your saved sheet “{pad.opened.name}”{pad.opened.count > 1 ? ` and ${pad.opened.count - 1} more` : ''}. Its values are in every box below.{' '}
            <button type="button" className={css.quiet} onClick={() => { pad.add(); pad.dismissOpened(); }}>Start a clean sheet</button>
          </p>
        )}
        <fieldset disabled={pad.loading} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }} aria-busy={pad.loading || undefined}>
        <div className={css.units} role="group" aria-label="Units for this pad">
          {(['si', 'us'] as const).map((s) => <button key={s} type="button" aria-pressed={system === s} onClick={() => pad.changeSystem(s)}>{s === 'si' ? 'Metric' : 'US'}</button>)}
        </div>
        <fieldset><legend>Beam</legend>
          <Num pad={pad} k="span" label="Span" />
          <div className={css.held} role="radiogroup" aria-label="How it is held" data-bad={pad.problem?.field === 'support' || undefined}>
            {HELD.map(([id, label]) => (
              <label key={id} data-on={f.support === id || undefined}>
                <input type="radio" name="support" value={id} checked={f.support === id} onChange={() => pad.edit({ support: id })} />
                <svg viewBox="0 0 48 22" aria-hidden="true"><path d="M7 9h34" strokeWidth="3" />{id === 'simply-supported' ? <path d="M7 11l-4 7h8zM41 11l-4 7h8z" /> : <path d={id === 'fixed' ? 'M6 2v15M42 2v15' : 'M6 2v15'} strokeWidth="3" />}</svg>
                {label}
              </label>
            ))}
          </div>
          {pad.problem?.field === 'support' && <p className={css.fieldBad} role="alert">{pad.problem.text}</p>}
          <Num pad={pad} k="brace" label="Side braces every (optional)" hint="Left blank, the whole span counts as unbraced." />
        </fieldset>
        <fieldset><legend>Steel</legend>
          <Pick pad={pad} k="material" label="Material">
            <option value="">{materials === null ? 'Loading…' : metals.length ? 'Choose a material' : guest ? 'Sign up to choose one' : 'Could not load'}</option>
            {[['Checked to AISC 360', metals.filter((m) => steel(m.id))], ['Yield check only', metals.filter((m) => !steel(m.id))]].map(([g, list]) => (list as typeof metals).length > 0 && <optgroup key={g as string} label={g as string}>{(list as typeof metals).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</optgroup>)}
          </Pick>
          <Pick2 value={f.shape} onChange={pickShape} pad={pad} />
          {!guest && (materials?.length === 0 || shapes?.length === 0) && <button type="button" className={css.link} onClick={() => void pad.loadTables()}>Load the tables again</button>}
          {custom && <div className={css.pair}><Num pad={pad} k="height" label="Depth" /><Num pad={pad} k="flangeWidth" label="Flange width" /><Num pad={pad} k="flangeThickness" label="Flange thickness" /><Num pad={pad} k="webThickness" label="Web thickness" /></div>}
          <button type="button" className={css.quiet} disabled={!!busy} onClick={() => void pad.find()}>{busy === 'find' ? 'Trying every section…' : 'Find the lightest that passes'}</button>
          {found && (found.pick
            ? <div className={css.found} role="status"><p><b>{found.pick.id}</b> is the lightest, at {Math.round(found.pick.eta * 100)}% used.{found.lighter?.[0] ? ` ${found.lighter[0].id} fails on ${found.lighter[0].governing.toLowerCase()} at ${Math.round(found.lighter[0].eta * 100)}%.` : ''}</p>{f.shape !== found.pick.id && <button type="button" className={css.link} onClick={() => pad.edit({ shape: found.pick!.id })}>Use {found.pick.id}</button>}</div>
            : <p className={css.found} role="status">{found.reason}</p>)}
        </fieldset>
        <fieldset><legend>Loads</legend>
          <div className={css.pair}><Num pad={pad} k="point" label={f.support === 'cantilever' ? 'Point load at the tip' : 'Point load at the middle'} /><Num pad={pad} k="spread" label="Spread along it" /></div>
          <p className={css.hint}>The beam&apos;s own weight is added for you.</p>
          <div className={css.pair}><Num pad={pad} k="axial" label="Squeezing end to end" /><Num pad={pad} k="K" label="K factor" /></div>
        </fieldset>
        <fieldset><legend>Your limits (optional)</legend>
          <div className={css.pair}><Num pad={pad} k="deflectionRatio" label="Bend no more than L /" /><Num pad={pad} k="requiredSf" label="Safety factor" /></div>
        </fieldset>
        <details open={bolts || undefined}><summary>End bolts (optional)</summary>
          <div className={css.pair}><Num pad={pad} k="boltDiaIn" label="Diameter" unit="in" /><Num pad={pad} k="boltCount" label="How many" /><Num pad={pad} k="boltLoad" label="Shear on them" />
            <Pick pad={pad} k="boltGrade" label="Grade"><option value="">Choose</option><option value="a307">A307</option><option value="a325">A325</option><option value="a490">A490</option></Pick>
            <Pick pad={pad} k="boltPlanes" label="Shear planes"><option value="">Choose</option><option value="single">Single</option><option value="double">Double</option></Pick></div>
        </details>
        </fieldset>
      </div>
      <div className={css.railFoot}>
        {pad.problem && !pad.problem.field && <p className={css.fieldBad} role="alert">{pad.problem.text}</p>}
        <button type="submit" className={css.run} disabled={!!busy || pad.loading}>{busy === 'check' ? 'Checking…' : 'Run check'} <kbd>Enter</kbd></button>
        <p className={css.hint}>Uses only what you typed. No hidden defaults.</p>
      </div>
    </form>
  );
}

function Pick2({ value, onChange, pad }: { value: string; onChange: (id: string) => void; pad: Pad }) {
  const id = useId(), { shapes, system, problem } = pad, bad = problem?.field === 'shape' || (!value && problem?.field === 'height');
  const groups = [...new Set((shapes ?? []).map((s) => s.id.split('x')[0]))];
  return (
    <div className={css.fieldWrap}>
      <label htmlFor={id}>Section</label>
      <select id={id} name="shape" className={css.select} data-bad={bad || undefined} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={bad || undefined}>
        <option value="">{shapes === null ? 'Loading…' : 'Choose a section'}</option>
        <option value="custom">Type my own sizes</option>
        {groups.map((g) => <optgroup key={g} label={`${g} shapes`}>{(shapes ?? []).filter((s) => s.id.startsWith(`${g}x`)).map((s) => <option key={s.id} value={s.id}>{s.id}, {system === 'us' ? `${s.lbPerFt} lb/ft` : `${figures(s.lbPerFt * 1.48816)} kg/m`}</option>)}</optgroup>)}
      </select>
      {bad && <p className={css.fieldBad} role="alert">Choose a section, or type your own sizes.</p>}
    </div>
  );
}
