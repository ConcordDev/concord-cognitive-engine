'use client';

/** Writing down coins that came in, coins that left, and prices nobody publishes. */
import { useState, type FormEvent } from 'react';
import { CoinPicker, Dollars, Field, amount, run, signed, today, type Act, type CabinetData, type Held, type Pick } from './kit';
import css from './cabinet.module.css';

export function PutIn({ w, act, busy, coin, onDone }: { w: CabinetData; act: Act; busy: boolean; coin?: Held; onDone?: (id: string) => void }) {
  const [pick, setPick] = useState<Pick | null>(coin ? { id: coin.id, ticker: coin.ticker, name: coin.name } : null);
  const [f, setF] = useState({ qty: '', paid: '', date: '', network: '', note: '' });
  const set = (k: keyof typeof f) => (v: string) => setF((o) => ({ ...o, [k]: v }));
  const save = async (e: FormEvent) => {
    e.preventDefault(); if (!pick) return;
    let id = '';
    const ok = await act(async () => { const r = await run<{ holding: { symbol: string; ticker: string; qty: number } }>('cabinet-holding-record', { symbol: pick.id, ticker: pick.ticker, name: pick.name, ...f }); id = r.holding.symbol; return `${amount(r.holding.qty)} ${r.holding.ticker} is in the cabinet.`; });
    if (ok) { setF({ qty: '', paid: '', date: '', network: '', note: '' }); if (!coin) setPick(null); onDone?.(id); }
  };
  return (
    <form className={css.form} aria-label={coin ? `Add more ${coin.name}` : 'Put in a coin'} onSubmit={save}>
      {!coin && <CoinPicker value={pick} onPick={setPick} mine={w.coins} />}
      <div className={css.two}>
        <Field label="How much you have"><input type="number" min="0" step="any" inputMode="decimal" required value={f.qty} onChange={(e) => set('qty')(e.target.value)} /></Field>
        <Field label="What you paid in total, in dollars (optional)"><Dollars value={f.paid} onChange={set('paid')} /></Field>
        <Field label="Day you got it (optional)"><input type="date" max={today()} value={f.date} onChange={(e) => set('date')(e.target.value)} /></Field>
        <Field label="Network (optional)"><select value={f.network} onChange={(e) => set('network')(e.target.value)}><option value="">Not sure, or on an exchange</option>{w.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></Field>
        <Field label="Note (optional)" wide><input maxLength={300} value={f.note} onChange={(e) => set('note')(e.target.value)} placeholder="Where it is kept" /></Field>
      </div>
      <button type="submit" className={css.main} disabled={busy || !pick || !f.qty}>Put it in the cabinet</button>
    </form>
  );
}

export function TakeOut({ w, act, busy, coin, onDone }: { w: CabinetData; act: Act; busy: boolean; coin: Held; onDone: () => void }) {
  const have = coin.lots.filter((l) => !l.read).reduce((n, l) => n + l.qty, 0);
  const [f, setF] = useState({ qty: '', why: 'sold', got: '', date: today(), note: '' });
  const settles = w.waysOut.find((x) => x.id === f.why)?.settles;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (await act(async () => { const { out } = await run<{ out: { ticker: string; qty: number; whyName: string; gain: number | null } }>('cabinet-out-record', { symbol: coin.id, ...f }); return `${out.whyName}: ${amount(out.qty)} ${out.ticker}.${out.gain === null ? '' : ` ${out.gain < 0 ? 'Loss' : 'Gain'} of ${signed(Math.abs(out.gain)).replace(/^\+/, '')}.`}`; })) onDone();
  };
  return (
    <form className={css.form} aria-label={`Record ${coin.name} that left`} onSubmit={save}>
      <p className={css.note}>For coins that have already left. Concord cannot sell or send anything.</p>
      <div className={css.two}>
        <Field label="How it left"><select value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })}>{w.waysOut.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label={`How much, up to ${amount(have)}`}><input type="number" min="0" max={have} step="any" inputMode="decimal" required value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
        {settles && <Field label="What you got for it, in dollars (optional)"><Dollars value={f.got} onChange={(got) => setF({ ...f, got })} /></Field>}
        <Field label="Day it left"><input type="date" max={today()} required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Note (optional)" wide><input maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
      <span className={css.row}><button type="submit" className={css.main} disabled={busy || !f.qty}>Record it</button><button type="button" className={css.link} onClick={onDone}>Cancel</button></span>
    </form>
  );
}

export function OwnPrice({ act, busy, coin }: { act: Act; busy: boolean; coin: Held }) {
  const [f, setF] = useState({ priceUsd: '', source: '' });
  return (
    <form className={css.form} aria-label={`Write down a price for ${coin.name}`} onSubmit={async (e) => { e.preventDefault(); if (await act(async () => { await run('cabinet-price-record', { symbol: coin.id, ticker: coin.ticker, ...f }); return 'Price written down.'; })) setF({ priceUsd: '', source: '' }); }}>
      <p>CoinGecko has no price for this coin. If you know one, write it down with where you saw it.</p>
      <div className={css.two}><Field label="Price of one, in dollars"><Dollars required value={f.priceUsd} onChange={(priceUsd) => setF({ ...f, priceUsd })} /></Field><Field label="Where you saw it"><input required maxLength={120} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field></div>
      <button type="submit" className={css.btn} disabled={busy}>Write it down</button>
    </form>
  );
}
