'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import css from './pad.module.css';
import { BeamFigure, SectionFigure, dimsOf } from './BeamFigure';
import { VERDICTS, toCsv, workingFor, type Check, type Result } from './sheet';
import { figures, show, type Kind } from './units';
import { ask, type Pad } from './usePad';

const pct = (eta: number) => (eta >= 9.995 ? `${figures(eta)} times` : `${eta >= 1 ? Math.ceil(eta * 100 - 1e-6) : Math.round(eta * 100)}%`);
const WILL = [['Bending', 'with side buckling'], ['Shear', 'in the web'], ['Axial load', 'about the weak axis'], ['Axial with bending', 'both at once'], ['Deflection', 'against your limit'], ['Bolts', 'in shear']];

function Row({ c, r, pad, worst }: { c: Check; r: Result; pad: Pad; worst: boolean }) {
  const s = (v: number | null | undefined, k: Kind) => show(v, k, pad.system);
  const flip = c.id === 'sf'; // a safety factor is met from above
  return (
    <li className={css.check} data-fail={!c.pass || undefined}>
      <details open={worst || undefined}>
        <summary>
          <span className={css.checkName}>{c.label}<small>{c.clause}</small></span>
          <span className={css.numbers}>{flip ? `${figures(c.capacity)} ${c.pass ? '≥' : '<'} ${figures(c.demand)}` : `${s(c.demand, c.unit)} ${c.pass ? '≤' : '>'} ${s(c.capacity, c.unit)}`}</span>
          <span className={css.used}>{c.pass ? '' : 'Fail '}{pct(c.eta)}</span>
          <span className={css.bar} aria-hidden="true"><i style={{ width: `${Math.min(100, c.eta * 100)}%` }} /></span>
        </summary>
        <div className={css.working}>{workingFor(c, r, pad.system, s, figures).map((l) => <p key={l}>{l}</p>)}<p className={css.muted}>{c.note}.</p></div>
      </details>
    </li>
  );
}

function Actions({ pad, r }: { pad: Pad; r: Result | null }) {
  const router = useRouter();
  const [note, setNote] = useState<{ text: string; href?: string; bad?: boolean } | null>(null);
  const [when, setWhen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { f, system } = pad;
  const name = f.name.trim() || 'Beam check';
  const doIt = async (fn: () => Promise<void>) => { setBusy(true); setNote(null); try { await fn(); } catch (e) { setNote({ text: (e as Error).message, bad: true }); } finally { setBusy(false); } };
  const csv = () => {
    if (!r) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([toCsv(f, r, system, (v, k) => show(v, k, system))], { type: 'text/csv' }));
    a.download = `${name.replace(/[^\w-]+/g, '-').toLowerCase()}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  const part = () => doIt(async () => {
    const d = r!.inputs.dims;
    await ask('engineering', 'savePart', { name: `${r!.inputs.shape === 'custom' ? 'Beam' : r!.inputs.shape}, ${show(r!.inputs.spanMm, 'span', system)}`, kind: 'i-beam', designType: 'I-beam', material: r!.inputs.material, params: { height: d.height / 1000, flangeWidth: d.flangeWidth / 1000, flangeThickness: d.flangeThickness / 1000, webThickness: d.webThickness / 1000, length: r!.inputs.spanMm / 1000 }, study: { verdict: r!.verdict, governing: r!.governing, basis: r!.basis } });
    setNote({ text: 'Added to your parts list.', href: '?room=bom' });
  });
  const conkay = () => doIt(async () => {
    await ask('engineering', 'beamStudy', { name, dims: { length: r!.inputs.spanMm, ...r!.inputs.dims }, loadN: r!.inputs.pointKn * 1000, support: r!.inputs.support, material: r!.inputs.material });
    router.push('/lenses/conkay');
  });
  const review = () => doIt(async () => {
    const start = new Date(when!);
    if (Number.isNaN(start.getTime())) throw new Error('Pick a day and time.');
    const line = r ? `${VERDICTS[r.verdict].word}. ${r.checks.map((c) => `${c.label} ${pct(c.eta)}`).join(', ')}.` : 'Not run yet.';
    await ask('calendar', 'events-create', { title: `Review: ${name}`, start: start.toISOString(), end: new Date(start.getTime() + 1_800_000).toISOString(), description: `${line} Not checked or sealed by a licensed engineer. Open it in Engineering.` });
    setWhen(null); setNote({ text: `Review booked for ${start.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.`, href: '/lenses/calendar' });
  });
  const old = pad.stale ? 'Run the check again first' : undefined, off = !r || pad.stale || busy;
  const only = r && r.inputs.spreadKnM > 0 ? 'ConKay beams take a point load only' : undefined;
  return (
    <div className={css.actions}>
      <button type="button" disabled={off} title={old} onClick={() => window.print()}>Print or PDF</button>
      <button type="button" disabled={off} title={old} onClick={csv}>Spreadsheet</button>
      <button type="button" disabled={off} title={old} onClick={() => void part()}>Add to parts</button>
      <button type="button" disabled={off || !!only} title={old ?? only} onClick={() => void conkay()}>Open in ConKay</button>
      <button type="button" disabled={busy} aria-expanded={when !== null} onClick={() => setWhen(when === null ? '' : null)}>Book a review</button>
      {when !== null && <span className={css.when}><input type="datetime-local" aria-label="Review day and time" value={when} onChange={(e) => setWhen(e.target.value)} /><button type="button" disabled={!when || busy} onClick={() => void review()}>Add to calendar</button></span>}
      {note && <span role={note.bad ? 'alert' : 'status'} className={note.bad ? css.fieldBad : css.done}>{note.text} {note.href && <a href={note.href}>See it</a>}</span>}
    </div>
  );
}

export function Paper({ pad }: { pad: Pad }) {
  const { f, sheets, sheet, last, stale, system, saveState } = pad;
  const r = last?.r ?? null, shape = pad.shapes?.find((x) => x.id === f.shape);
  const dims = dimsOf(f, system, shape), worst = r?.checks.find((c) => c.id === r.governing);
  const empty = !f.span && !f.shape && !f.point && !f.spread && !f.material;
  const saved = { loading: 'Opening…', idle: '', saving: 'Saving…', saved: 'Saved', off: 'Not saved' }[saveState];
  return (
    <section className={css.paper} aria-label="Calculation sheet">
      <div className={css.tabs}>
        <div role="group" aria-label="Your sheets">{sheets.map((s, i) => <button key={s.id} type="button" aria-pressed={s.id === sheet.id} onClick={() => pad.setActive(s.id)}>{s.f.name || `Sheet ${i + 1}`}</button>)}</div>
        <button type="button" onClick={() => pad.add()}>New sheet</button>
        {!empty && <button type="button" onClick={() => pad.add(f)}>Copy</button>}
        {!empty && <button type="button" onClick={() => { if (window.confirm(`Remove ${f.name || 'this sheet'}? This cannot be undone.`)) pad.remove(sheet.id); }}>Remove</button>}
        <span className={css.saved} role="status">{saved}{saveState === 'off' && <button type="button" className={css.link} onClick={() => void pad.save()}>Try again</button>}</span>
      </div>
      <div className={css.scroll}>
        <div className={css.heading}><input aria-label="Name of this sheet" className={css.title} placeholder="Name this sheet" maxLength={80} value={f.name} onChange={(e) => pad.edit({ name: e.target.value })} /><Actions key={sheet.id} pad={pad} r={r} /></div>
        <div className={css.cols}>
          <div className={css.drawing}>
            <BeamFigure f={f} r={stale ? null : r} system={system} />
            <div className={css.sectionRow}>
              <SectionFigure d={dims} system={system} />
              {r && !stale && <dl className={css.props}>
                <div className={css.made}><dt>{r.inputs.shape === 'custom' ? 'Own sizes' : r.inputs.shape}</dt><dd>{r.material.label}</dd></div>
                {([['Area', r.section.A, 'area'], ['Ix', r.section.Ix, 'inertia'], ['Iy', r.section.Iy, 'inertia'], ['Sx', r.section.Sx, 'modulus'], ['Zx', r.section.Zx, 'modulus'], ['Weight', r.section.kgPerM, 'mass'], ['Fy', r.material.Fy, 'stress'], ['E', r.material.E, 'stress']] as [string, number, Kind][]).map(([k, v, u]) => <div key={k}><dt>{k}</dt><dd>{show(v, u, system)}</dd></div>)}
              </dl>}
            </div>
          </div>
          <div className={css.answers}>
            {r && worst ? <>
              <div className={css.answer} data-verdict={r.verdict} data-stale={stale || undefined} role="status">
                <p className={css.hand}>Answer</p>
                {stale ? <p className={css.big}>Out of date</p> : <p className={css.big}>{VERDICTS[r.verdict].word} <span>{pct(worst.eta)} used</span></p>}
                <p>{stale ? 'You changed the sheet. Run the check again.' : <><b>{worst.label}</b> decides. {VERDICTS[r.verdict].line}</>}</p>
              </div>
              <ol className={css.checks} data-stale={stale || undefined}>{r.checks.map((c) => <Row key={`${c.id}-${last!.at}`} c={c} r={r} pad={pad} worst={c.id === r.governing} />)}</ol>
              <p className={css.muted}>Solver and textbook {r.solver.agrees ? 'agree' : 'disagree'} to {figures(r.solver.differencePct)}%. {r.basis}. Own weight {show(r.loads.selfKnM, 'line', system)} included.</p>
              <div className={css.not}><p className={css.hand}>Not checked</p><ul>{r.notChecked.map((x) => <li key={x}>{x}</li>)}</ul></div>
            </> : <>
              <div className={css.answer} data-verdict="none"><p className={css.hand}>Answer</p><p className={css.big}>Not run yet</p><p>Fill in the beam and run the check. The worst result lands here.</p>{empty && <button type="button" className={css.link} onClick={pad.example}>Try it with an example</button>}</div>
              <ol className={css.checks}>{WILL.map(([a, b]) => <li key={a} className={css.check} data-blank><span className={css.checkName}>{a}<small>{b}</small></span><span className={css.used}>–</span></li>)}</ol>
            </>}
          </div>
        </div>
      </div>
      <div className={css.titleBlock}>
        <label>Project<input value={f.project} maxLength={80} placeholder="Not given" onChange={(e) => pad.edit({ project: e.target.value })} /></label>
        <label>By<input value={f.by} maxLength={60} placeholder="Not given" onChange={(e) => pad.edit({ by: e.target.value })} /></label>
        <div>Sheet<b>{sheets.findIndex((s) => s.id === sheet.id) + 1} of {sheets.length}</b></div>
        <div>Run<b>{last ? new Date(last.at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'Not run'}</b></div>
        <div className={css.seal}>Checked<b>Not checked or sealed by a licensed engineer</b></div>
      </div>
    </section>
  );
}
