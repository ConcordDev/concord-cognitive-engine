'use client';

/** The catalogue card for one coin: what it is worth, what was paid, and every record behind it. */
import { useState, type FormEvent } from 'react';
import { WorkThread } from '@/components/threads/WorkThread';
import { OwnPrice, PutIn, TakeOut } from './PutIn';
import { Coin, Dollars, Field, HistoryChart, Remove, amount, day, moment, pct, run, signed, today, trend, usd, type Held, type Lot, type RoomProps } from './kit';
import css from './cabinet.module.css';

function Record({ l, coin, act, busy }: { l: Lot; coin: Held; act: RoomProps['act']; busy: boolean }) {
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ qty: String(l.qty), paid: l.paid === null ? '' : String(l.paid), date: l.date || '', note: l.note || '' });
  const save = async (e: FormEvent) => { e.preventDefault(); if (await act(async () => { await run('cabinet-holding-update', { id: l.id, paid: f.paid, date: f.date, ...(l.read ? {} : { qty: f.qty, note: f.note }) }); return 'Saved.'; })) setEdit(false); };
  if (edit) return (
    <li><form className={css.form} aria-label={`Change ${amount(l.qty)} ${coin.ticker}`} onSubmit={save}>
      <div className={css.two}>
        {!l.read && <Field label="Amount"><input type="number" min="0" step="any" required value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>}
        <Field label="Paid in total, in dollars"><Dollars value={f.paid} onChange={(paid) => setF({ ...f, paid })} /></Field>
        <Field label="Day you got it"><input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        {!l.read && <Field label="Note"><input maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>}
      </div>
      <span className={css.row}><button type="submit" className={css.btn} disabled={busy}>Save</button><button type="button" className={css.link} onClick={() => setEdit(false)}>Cancel</button></span>
    </form></li>
  );
  return (
    <li>
      <p className={css.split}><b>{amount(l.qty)} {coin.ticker}</b><span>{l.paid === null ? 'Cost not known' : `Paid ${usd(l.paid)}`}</span></p>
      <p className={css.note}>{[l.date ? day(l.date) : 'No date', l.networkName, l.from && (l.read ? `read from “${l.from}”` : l.from), l.note].filter(Boolean).join(', ')}</p>
      {l.costMoved && <p className={css.note} data-warn="true">The balance has changed since you wrote what you paid. Check it is still right.</p>}
      <span className={css.row}><button type="button" className={css.link} aria-label={`Change ${amount(l.qty)} ${coin.ticker}`} onClick={() => setEdit(true)}>{l.read ? 'Set what you paid' : 'Change'}</button>{!l.read && <Remove what={`the record of ${amount(l.qty)} ${coin.ticker}`} busy={busy} onYes={() => act(async () => { await run('cabinet-holding-delete', { id: l.id }); return 'Record removed.'; })} />}</span>
    </li>
  );
}

export default function CoinCard({ w, act, busy, go, held, onBack }: RoomProps & { held: Held; onBack: () => void }) {
  const [doing, setDoing] = useState<'more' | 'out' | null>(null);
  const own = held.lots.some((l) => !l.read), p = held.price;
  return (
    <article className={css.card} aria-label={held.name}>
      <WorkThread on={`crypto.coin:${held.id}`} within="crypto" stamp={`${held.qty}`} />
      <button type="button" className={css.back} onClick={onBack}>Back to the cabinet</button>
      <header>
        <Coin id={held.id} ticker={held.ticker} share={held.share} size={108} hero />
        <div><h2>{held.name}</h2><p>{p ? <>{usd(p.usd)} each{p.change24h !== null && <> <span data-trend={trend(p.change24h)}>{pct(p.change24h)} today</span></>}</> : 'No price yet'}</p></div>
      </header>
      <dl className={css.figures}>
        <div><dt>You have</dt><dd>{amount(held.qty)} {held.ticker}</dd></div>
        <div><dt>Worth</dt><dd>{held.worth === null ? 'Not known' : usd(held.worth)}</dd></div>
        <div><dt>You paid</dt><dd>{held.paid === null ? 'Not known' : usd(held.paid)}</dd></div>
        <div><dt>{(held.gain ?? 0) < 0 ? 'Down' : 'Up'} since</dt><dd data-trend={trend(held.gain)}>{held.gain === null ? 'Not known' : <>{signed(held.gain)}{held.gainPct !== null && ` (${pct(held.gainPct)})`}</>}</dd></div>
      </dl>
      {held.gain !== null && held.paidQty < held.qty - 1e-9 && <p className={css.note}>You wrote what you paid for {amount(held.paidQty)} of {amount(held.qty)}. The gain counts only those.</p>}
      {p?.old && <p className={css.note} data-warn="true">This price is from {moment(p.at)}{p.source !== 'CoinGecko' && `, ${p.source}`}.</p>}
      {p ? <HistoryChart symbol={held.id} label={`${held.name} price`} empty="There is only one price so far." marks={held.lots.filter((l) => l.date).map((l) => ({ at: Date.parse(l.date!), text: `${amount(l.qty)} ${held.ticker}, ${day(l.date!)}` }))} /> : <OwnPrice act={act} busy={busy} coin={held} />}
      {doing === 'more' ? <><PutIn w={w} act={act} busy={busy} coin={held} onDone={() => setDoing(null)} /><button type="button" className={css.link} onClick={() => setDoing(null)}>Cancel</button></>
        : doing === 'out' ? <TakeOut w={w} act={act} busy={busy} coin={held} onDone={() => setDoing(null)} />
          : <p className={css.row}><button type="button" className={css.main} onClick={() => setDoing('more')}>Add more</button>{own && <button type="button" className={css.btn} onClick={() => setDoing('out')}>Some left</button>}<button type="button" className={css.btn} onClick={() => go('alerts', held.id)}>Set an alert</button></p>}
      <h3>{held.lots.length === 1 ? 'The record' : `${held.lots.length} records`}</h3>
      <ul className={css.records}>{held.lots.map((l) => <Record key={`${l.id}${l.qty}${l.paid}${l.date}${l.note}`} l={l} coin={held} act={act} busy={busy} />)}</ul>
    </article>
  );
}
