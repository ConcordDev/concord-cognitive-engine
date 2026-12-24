'use client';
import { useEffect, useState } from 'react';
import { ask, CLASSES, className, csv, day, download, maybe, money, num, plural, type Holding } from './data';
import { Pane, send, Sure } from './parts';
import { Shares } from './OverviewRoom';
import type { Ready } from './useDesk';
import s from './desk.module.css';

interface Checkup { allocation: { assetClass: string; current: number; target: number | null }[]; recommendations: string[]; targetBasis: string; concentrationRisk: { topHoldingPct: number }; totalAnnualFeeUsd: number; fees: unknown[] }
interface Dividends { perHolding: { symbol: string; annualDividend: number }[]; totalAnnual: number }
interface Losses { candidates: { id: string; symbol: string; unrealisedLoss: number; heldDays: number }[]; totalHarvestableLoss: number; estimatedTaxBenefit: number | null }
interface Plan { id: string; symbol: string; amount: number; cadence: string; status: string }

function HoldingForm({ desk, h, done }: { desk: Ready; h?: Holding; done: () => void }) {
  const pct = (v?: string, what?: string) => { const n = maybe(v, what); return n === undefined ? undefined : n / 100; };
  return (
    <form className={s.form} onSubmit={send(desk.act, async (v) => {
      const same = { shares: num(v.shares, 'number of shares'), price: num(v.price, 'price'), name: v.name || undefined, assetClass: v.assetClass, sector: v.sector || undefined, dividendYield: pct(v.yield, 'yield'), expenseRatio: pct(v.fee, 'fee'), dividendPayDates: v.paid ? v.paid.split(/[\s,]+/).filter(Boolean) : undefined };
      if (h) await ask('holdings-update', { id: h.id, ...same, costBasis: num(v.cost, 'price paid') }); else await ask('holdings-add', { ...same, symbol: v.symbol, costBasis: maybe(v.cost, 'price paid') });
      return `${h?.symbol ?? v.symbol.toUpperCase()} is recorded. Nothing was bought or sold.`;
    }, done)}>
      <div className={s.pair}>{!h && <label className={s.short}>Symbol<input name="symbol" required maxLength={24} placeholder="VTI" /></label>}<label>Name (optional)<input name="name" maxLength={80} defaultValue={h && h.name !== h.symbol ? h.name : ''} /></label></div>
      <div className={s.pair}><label>Shares<input name="shares" required inputMode="decimal" defaultValue={h?.shares} /></label><label>Price now<input name="price" required inputMode="decimal" defaultValue={h?.price} /></label><label>Paid each<input name="cost" required={!!h} inputMode="decimal" placeholder={h ? undefined : 'Same'} defaultValue={h && Math.round(h.costBasis * 10000) / 10000} /></label></div>
      <label>Kind<select name="assetClass" defaultValue={h?.assetClass ?? 'equity_us'}>{Object.entries(CLASSES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <details className={s.drawer}><summary>Fees, dividends and sector</summary><div className={s.form}>
        <div className={s.pair}><label>Yearly fee %<input name="fee" inputMode="decimal" defaultValue={h?.expenseRatio != null ? +(h.expenseRatio * 100).toFixed(4) : ''} /></label><label>Dividend %<input name="yield" inputMode="decimal" defaultValue={h?.dividendYield ? +(h.dividendYield * 100).toFixed(4) : ''} /></label></div>
        <label>Dividend days<input name="paid" placeholder="2027-03-15, 2027-06-15" defaultValue={h?.dividendPayDates?.join(', ')} /></label>
        <label>Sector<input name="sector" maxLength={40} defaultValue={h?.sector === 'Other' ? '' : h?.sector} /></label></div></details>
      <button type="submit" className={h ? s.quiet : s.go} disabled={desk.busy}>{h ? 'Save holding' : 'Record holding'}</button>
    </form>
  );
}

function Checks({ desk }: { desk: Ready }) {
  const [c, setC] = useState<{ check: Checkup; div: Dividends; dates: { date: string; symbol: string; amount: number }[]; loss: Losses } | null>(null);
  const [rate, setRate] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true; const r = Number(rate);
    Promise.all([ask<Checkup>('investment-checkup'), ask<Dividends>('dividends-summary'), ask<{ events: { date: string; symbol: string; amount: number }[] }>('dividends-calendar', { days: 120 }), ask<Losses>('tax-loss-candidates', r > 0 && r < 100 ? { taxRate: r / 100 } : {})])
      .then(([check, div, d, loss]) => { if (live) { setC({ check, div, dates: d.events, loss }); setError(''); } }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [desk.books.held, rate]);
  if (error) return <p className={s.bad} role="alert">{error}</p>;
  if (!c) return null;
  return (
    <div className={s.checks}>
      <section><h2>Spread</h2><Shares held={desk.books.held.allocation} />
        <ul>{c.check.recommendations.map((r) => <li key={r}>{r}</li>)}</ul>
        <details className={s.basis}><summary>Beside an example mix</summary><ul>{c.check.allocation.map((a) => <li key={a.assetClass}>{className(a.assetClass)}: {a.current}%{a.target != null && `, example ${a.target}%`}</li>)}</ul><p className={s.hint}>The example is US 50, abroad 20, bonds 20, property funds 5, cash 5. It is there to compare with, not a suggestion.</p></details></section>
      <section><h2>Dividends</h2>{c.div.perHolding.length ? <><p><b>{money(c.div.totalAnnual)}</b> a year at the yields you typed</p><ul className={s.lines}>{c.dates.slice(0, 5).map((e) => <li key={e.symbol + e.date}><span>{e.symbol}<small>{day(e.date)}</small></span>{money(e.amount)}</li>)}</ul></> : <p className={s.hint}>Add a dividend % to a holding to see what it pays.</p>}
        {c.check.fees.length > 0 && <p>Fund fees come to {money(c.check.totalAnnualFeeUsd)} a year.</p>}</section>
      <section><h2>Below what you paid</h2>{c.loss.candidates.length ? <><ul className={s.lines}>{c.loss.candidates.map((l) => <li key={l.id}><span>{l.symbol}<small>held {plural(l.heldDays, 'day')}</small></span><span className={s.amount}>{money(l.unrealisedLoss)}</span></li>)}</ul><label>Your tax rate %<input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></label>{c.loss.estimatedTaxBenefit != null && <p>At that rate the loss could offset about {money(c.loss.estimatedTaxBenefit)} of tax. An estimate, not tax advice.</p>}</> : <p className={s.hint}>Nothing you hold is $100 or more below what you paid.</p>}</section>
    </div>
  );
}

function Plans({ desk }: { desk: Ready }) {
  const [plans, setPlans] = useState<Plan[]>([]);
  useEffect(() => { ask<{ plans: Plan[] }>('recurring-list').then((r) => setPlans(r.plans), () => undefined); }, [desk.books]);
  const often: Record<string, string> = { weekly: 'a week', biweekly: 'every two weeks', monthly: 'a month' };
  return (
    <section><h2>Regular investing</h2>
      {plans.length > 0 && <ul className={s.lines}>{plans.map((p) => <li key={p.id}><span>{p.symbol}<small>{money(p.amount)} {often[p.cadence]}{p.status === 'active' ? '' : ', paused'}</small></span><span className={s.row}><button type="button" className={s.link} disabled={desk.busy} onClick={() => void desk.act(async () => { await ask('recurring-pause', { id: p.id }); return `${p.symbol} is ${p.status === 'active' ? 'paused' : 'going again'} in your notes.`; })}>{p.status === 'active' ? 'Pause' : 'Resume'}</button><Sure ask="Delete plan" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('recurring-cancel', { id: p.id }); return `The ${p.symbol} plan is gone.`; })}>Delete</Sure></span></li>)}</ul>}
      <details className={s.drawer}><summary>Note a regular plan</summary><form className={s.form} onSubmit={send(desk.act, async (v) => { await ask('recurring-create', { symbol: v.symbol, amount: num(v.amount), cadence: v.cadence }); return 'Noted. Concord places no orders.'; })}><div className={s.pair}><label className={s.short}>Symbol<input name="symbol" required maxLength={24} /></label><label>Amount<input name="amount" required inputMode="decimal" /></label></div><label>How often<select name="cadence" defaultValue="monthly"><option value="weekly">Every week</option><option value="biweekly">Every two weeks</option><option value="monthly">Every month</option></select></label><button type="submit" className={s.quiet} disabled={desk.busy}>Note it</button></form></details>
    </section>
  );
}

export function InvestmentsRoom({ desk }: { desk: Ready }) {
  const { held } = desk.books;
  const [open, setOpen] = useState<string>();
  const [words, setWords] = useState('');
  const chosen = held.holdings.find((h) => h.id === open), rows = held.holdings.filter((h) => `${h.symbol} ${h.name} ${className(h.assetClass)} ${h.sector}`.toLowerCase().includes(words.toLowerCase()));
  return (
    <div className={s.invest}>
      <section className={s.sheet} aria-label="Holdings">
        <dl className={s.tally}><div><dt>Worth</dt><dd>{money(held.totalValue)}</dd></div><div><dt>You paid</dt><dd>{money(held.totalCost)}</dd></div><div data-over={held.totalGain < 0 || undefined}><dt>{held.totalGain < 0 ? 'Down' : 'Up'}</dt><dd>{money(Math.abs(held.totalGain))}</dd></div></dl>
        {held.holdings.length ? <>
          <div className={s.tools}><input type="search" aria-label="Search holdings" placeholder="Search holdings" value={words} onChange={(e) => setWords(e.target.value)} /><button type="button" className={s.link} onClick={() => download('holdings.csv', csv([['Symbol', 'Name', 'Kind', 'Shares', 'Paid each', 'Price', 'Priced on', 'Value', 'Gain'], ...held.holdings.map((h) => [h.symbol, h.name, className(h.assetClass), h.shares, h.costBasis, h.price, h.priceAsOf, h.value, h.gain])]), 'text/csv')}>Save as spreadsheet</button></div>
          <div className={s.tableWrap}><table><thead><tr><th scope="col">Holding</th><th scope="col">Shares</th><th scope="col">Price</th><th scope="col">Value</th><th scope="col">Since you bought</th></tr></thead>
            <tbody>{rows.map((h) => <tr key={h.id} data-open={open === h.id || undefined}><th scope="row"><button type="button" className={s.pick} onClick={() => setOpen(h.id)}><span>{h.symbol}<small>{h.name !== h.symbol ? h.name : className(h.assetClass)}</small><small className={s.phoneOnly}>{+h.shares.toFixed(4)} shares</small></span></button></th><td>{+h.shares.toFixed(4)}</td>
              <td><form className={s.price} key={h.price} onSubmit={send(desk.act, async (v) => { await ask('holdings-update-price', { id: h.id, price: num(v.price, 'price') }); return `${h.symbol} is now priced at ${money(num(v.price))}.`; }, () => undefined)}><input name="price" inputMode="decimal" aria-label={`Price of ${h.symbol}`} defaultValue={h.price} onBlur={(e) => { if (e.target.value !== String(h.price)) e.target.form?.requestSubmit(); }} /><small>{h.priceAsOf ? `typed ${day(h.priceAsOf)}` : ''}</small></form></td>
              <td>{money(h.value)}</td><td data-down={h.gain < 0 || undefined}>{h.gain > 0 ? '+' : ''}{money(h.gain)}<small>{h.gainPct == null ? '' : `${h.gainPct > 0 ? '+' : h.gainPct < 0 ? '−' : ''}${Math.abs(h.gainPct)}%`}</small></td></tr>)}</tbody></table></div>
          {!rows.length && <p className={s.wait}>No holding matches “{words}”.</p>}
          <p className={s.hint}>Prices are the ones you type, not a live feed.{held.insideAccounts ? ' These holdings are counted inside your investment accounts, not on top of them.' : ''}</p>
          <Checks desk={desk} />
        </> : <div className={s.wait}><b>No holdings yet</b><p>Record what you hold and what it is worth. Concord shows the spread, dividends and fees, and never trades.</p></div>}
      </section>
      <aside className={s.side}>
        {chosen ? <Pane title={chosen.symbol} close={() => setOpen(undefined)}><HoldingForm key={chosen.id} desk={desk} h={chosen} done={() => setOpen(undefined)} /><Sure ask="Remove this holding" busy={desk.busy} onYes={() => void desk.act(async () => { await ask('holdings-remove', { id: chosen.id }); return `${chosen.symbol} is off your records. Nothing was sold.`; })}>Remove holding</Sure></Pane>
          : <><section><h2>Record a holding</h2><HoldingForm desk={desk} done={() => undefined} key={held.holdings.length} /></section><Plans desk={desk} /></>}
      </aside>
    </div>
  );
}
