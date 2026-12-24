'use client';
import { useMemo, useState } from 'react';
import { Core } from './Core';
import { AddEntry } from './AddEntry';
import { EntryCard } from './Entry';
import { GROSS_LINE, SCOPES, ask, counted, day, num, retiredIn, sum, thisYear, tonnes, yearOf, type Activity } from './data';
import type { useIce } from './useIce';
import s from './ice.module.css';

type Go = (room: 'activities' | 'factors' | 'credits' | 'report') => void;
type Store = ReturnType<typeof useIce>;

export function Inventory({ ice, year, onYear, chosen, onChoose, fresh, onFresh, adding, onAdding, go }: {
  ice: Store; year: string; onYear: (y: string) => void; chosen: string | null; onChoose: (id: string | null) => void;
  fresh: string | null; onFresh: (a: Activity) => void; adding: boolean; onAdding: (on: boolean) => void; go: Go;
}) {
  const picked = ice.activities.find((a) => a.id === chosen);
  return (
    <div className={s.inventory}>
      <Core activities={ice.activities} year={year} onYear={onYear} chosen={chosen} onChoose={onChoose} fresh={fresh} />
      <div className={s.year}>
        {picked && <EntryCard a={picked} act={ice.act} onClose={() => onChoose(null)} onNew={onChoose} />}
        <Summary ice={ice} year={year} onChoose={onChoose} chosen={chosen} go={go} />
      </div>
      <div className={s.addPane} data-open={adding || undefined}>
        <AddEntry factors={ice.factors} suppliers={ice.suppliers} act={ice.act} onSaved={(a) => { onFresh(a); onAdding(false); }} onClose={() => onAdding(false)} onOwn={() => go('factors')} />
      </div>
      <div className={`${s.addBar} lg:hidden`}><button type="button" className={s.go} onClick={() => onAdding(true)}>Add a record</button></div>
    </div>
  );
}

function Summary({ ice, year, onChoose, chosen, go }: { ice: Store; year: string; chosen: string | null; onChoose: (id: string) => void; go: Go }) {
  const live = useMemo(() => ice.activities.filter((a) => yearOf(a) === year && counted(a)), [ice.activities, year]);
  const gross = sum(live, (a) => a.co2eTonnes), scopes = SCOPES.map((sc) => ({ ...sc, t: sum(live.filter((a) => a.scope === sc.n), (a) => a.co2eTonnes) }));
  const sources = useMemo(() => {
    const by = new Map<string, { name: string; t: number; n: number; scope: number }>();
    for (const a of live) { const at = by.get(a.factorKey) ?? { name: ice.factors.find((f) => f.key === a.factorKey)?.label ?? a.label ?? a.factorKey, t: 0, n: 0, scope: a.scope }; at.t += a.co2eTonnes; at.n++; by.set(a.factorKey, at); }
    return [...by.values()].sort((a, b) => b.t - a.t);
  }, [live, ice.factors]);
  const recent = [...live].sort((a, b) => String(b.loggedAt ?? b.date).localeCompare(String(a.loggedAt ?? a.date))).slice(0, 6);
  const credits = sum(retiredIn(ice.credits, year), (c) => c.tonnes), mwh = sum(retiredIn(ice.recs, year), (r) => r.mwh);
  const kwh = sum(live.filter((a) => a.scope === 2 && a.unit === 'kWh'), (a) => a.amount), power = sum(live.filter((a) => a.scope === 2 && a.unit === 'kWh'), (a) => a.co2eTonnes);
  const market = scopes[1].t - (kwh > 0 ? power * Math.min(1, (mwh * 1000) / kwh) : 0);
  const yoy = year === thisYear() && ice.dashboard?.yoyPct != null ? ice.dashboard.yoyPct : null;
  const stale = ice.updates.filter((r) => r.date.startsWith(year));
  const top = sources[0]?.t || 1;

  return (
    <>
      <section aria-label={`${year} total`} className={s.total}>
        <h2>{year}{year === thisYear() ? ' so far' : ''}</h2>
        <p className={s.big}>{num(gross)} <span>t CO₂e</span></p>
        <p className={s.hint}>{GROSS_LINE}</p>
        {yoy != null && <p className={s.yoy}>{yoy === 0 ? 'Level with' : <><b>{Math.abs(yoy)}% {yoy > 0 ? 'more' : 'less'}</b> than</>} the same dates last year</p>}
      </section>

      {live.length === 0 ? <Start ice={ice} year={year} go={go} /> : (
        <>
          <section aria-label="By scope">
            <div className={s.scopeBar} aria-hidden>{scopes.filter((x) => x.t > 0).map((x) => <span key={x.n} data-scope={x.n} style={{ flexGrow: x.t * 1000 }} />)}</div>
            <ul className={s.scopes}>{scopes.map((x) => <li key={x.n}><i data-scope={x.n} aria-hidden /><span><b>{x.name}</b> <span className={s.hint}>{x.what}</span></span><span className={s.mono}>{tonnes(x.t)}</span></li>)}</ul>
            {mwh > 0 && <p className={s.hint}>Scope 2 with your certificates counted: <span className={s.mono}>{tonnes(market)}</span> market-based, beside {tonnes(scopes[1].t)} location-based.</p>}
          </section>
          {stale.length > 0 && <NewFactors ice={ice} rows={stale} year={year} />}
          <section aria-label="Where it comes from">
            <h3>Where it comes from</h3>
            <ul className={s.sources}>{sources.slice(0, 7).map((x) => <li key={x.name}><span>{x.name}</span><span className={s.mono}>{tonnes(x.t)}</span><span className={s.share}>{Math.round((x.t / (gross || 1)) * 100)}%</span><i data-scope={x.scope} style={{ width: `${(x.t / top) * 100}%` }} aria-hidden /></li>)}</ul>
          </section>
          <section aria-label="Latest records">
            <div className={s.head}><h3>Latest records</h3><button type="button" className={s.link} onClick={() => go('activities')}>All {live.length}</button></div>
            <ul className={s.recent}>{recent.map((a) => <li key={a.id}><button type="button" aria-pressed={chosen === a.id} onClick={() => onChoose(a.id)}><i data-scope={a.scope} aria-hidden /><span><b>{a.label || a.factorKey}</b><span className={s.hint}>{day(a.date)}{a.evidenceSource ? `, ${a.evidenceSource.toLowerCase()}` : ''}{a.supersedesId ? ', correction' : ''}</span></span><span className={s.mono}>{tonnes(a.co2eTonnes)}</span></button></li>)}</ul>
          </section>
        </>
      )}
      <section aria-label="Kept apart from the total" className={s.apart}>
        <h3>Kept apart from the total</h3>
        <dl><div><dt>Credits retired in {year}</dt><dd className={s.mono}>{tonnes(credits)}</dd></div><div><dt>Clean-power certificates retired</dt><dd className={s.mono}>{num(mwh)} MWh</dd></div></dl>
        <div className={s.row}><button type="button" className={s.quiet} onClick={() => go('credits')}>Credits</button><button type="button" className={s.quiet} onClick={() => go('report')}>Make the {year} report</button></div>
      </section>
      <Reminder ice={ice} />
    </>
  );
}

function Start({ ice, year, go }: { ice: Store; year: string; go: Go }) {
  return (
    <section className={s.start}>
      <h3>{ice.activities.length ? `Nothing logged in ${year}` : 'Start with one electricity bill'}</h3>
      <ol>
        <li>Type the building’s ZIP so the right power grid is used.</li>
        <li>Enter the kWh and the billing period from the bill.</li>
        <li>Freeze it. The bubble that appears is that record, sized by its tonnes.</li>
      </ol>
      <p>Got a spreadsheet already? <button type="button" className={s.link} onClick={() => go('activities')}>Import it</button></p>
    </section>
  );
}

function NewFactors({ ice, rows, year }: { ice: Store; rows: Store['updates']; year: string }) {
  const [busy, setBusy] = useState(false);
  const was = sum(rows, (r) => r.wasTonnes), now = sum(rows, (r) => r.nowTonnes);
  return (
    <section className={s.notice}>
      <p><b>{rows.length === 1 ? 'One record uses' : `${rows.length} records use`} an older factor.</b> With the current ones they come to {tonnes(now)} instead of {tonnes(was)}. Updating keeps each original.</p>
      <button type="button" className={s.quiet} disabled={busy} onClick={async () => { setBusy(true); await ice.act(async () => { const r = await ask<{ updated: number; failed: unknown[] }>('factor-updates-apply', { year }); return `${r.updated} updated to the current factors.${r.failed.length ? ` ${r.failed.length} could not be.` : ''}`; }); setBusy(false); }}>{busy ? 'Updating…' : 'Update them'}</button>
    </section>
  );
}

function Reminder({ ice }: { ice: Store }) {
  const [open, setOpen] = useState(false), [dom, setDom] = useState('5');
  return (
    <section>
      {!open ? <button type="button" className={s.link} onClick={() => setOpen(true)}>Remind me every month</button> : (
        <form className={s.inset} onSubmit={async (e) => { e.preventDefault(); if (await ice.act(async () => { await ask('carbon-bill-reminder', { dayOfMonth: Number(dom), what: 'energy bills' }); return `Added to your Calendar on day ${dom} of every month.`; })) setOpen(false); }}>
          <label>Day of the month<input type="number" min={1} max={28} required value={dom} onChange={(e) => setDom(e.target.value)} /></label>
          <button type="submit" className={s.go}>Add to Calendar</button>
        </form>
      )}
    </section>
  );
}
