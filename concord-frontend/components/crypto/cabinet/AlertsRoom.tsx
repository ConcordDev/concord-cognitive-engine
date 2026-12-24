'use client';

/** Alerts: Concord checks prices about every ten minutes and rings the bell once when one is reached. */
import { useState, type FormEvent } from 'react';
import { CoinPicker, Dollars, Field, Remove, Tray, moment, run, usd, type AlertRow, type Pick, type RoomProps } from './kit';
import css from './cabinet.module.css';

const gap = (a: AlertRow) => (a.now === null ? null : Math.abs(((a.threshold - a.now) / a.now) * 100));

export default function AlertsRoom({ w, act, busy, coin }: RoomProps) {
  const start = w.coins.find((c) => c.id === coin) || (w.coins.length === 1 ? w.coins[0] : null);
  const [pick, setPick] = useState<Pick | null>(start ? { id: start.id, ticker: start.ticker, name: start.name } : null);
  const [f, setF] = useState({ direction: 'above', threshold: '' });
  const now = w.coins.find((c) => c.id === pick?.id)?.price?.usd ?? pick?.priceUsd;
  const waiting = w.alerts.filter((a) => !a.rang), rang = w.alerts.filter((a) => a.rang);
  const add = async (e: FormEvent) => { e.preventDefault(); if (!pick) return; if (await act(async () => { const { alert: a } = await run<{ alert: AlertRow }>('cabinet-alert-create', { symbol: pick.id, ticker: pick.ticker, ...f }); return `Watching for ${a.ticker} ${a.direction} ${usd(a.threshold)}.`; })) setF({ ...f, threshold: '' }); };
  const drop = (a: AlertRow) => act(async () => { await run('cabinet-alert-delete', { id: a.id }); return 'Alert removed.'; });
  return (
    <div className={css.cols}>
      <div className={css.stack}>
        <Tray title="Waiting">{waiting.length ? <ul className={css.list}>{waiting.map((a) => <li key={a.id}><p><b>{a.ticker} {a.direction} {usd(a.threshold)}</b><small>{a.now === null ? 'No price yet' : `${usd(a.now)} now, ${gap(a)!.toLocaleString(undefined, { maximumFractionDigits: 1 })}% to go`}</small></p><i className={css.meter} style={{ '--w': `${Math.max(2, 100 - Math.min(100, gap(a) ?? 100))}%` } as React.CSSProperties} aria-hidden="true" /><Remove what={`the ${a.ticker} alert`} busy={busy} onYes={() => drop(a)} /></li>)}</ul> : <p className={css.blank}>No alerts waiting.</p>}</Tray>
        {rang.length > 0 && <Tray title="Rang"><ul className={css.list}>{rang.map((a) => <li key={a.id}><p><b>{a.ticker} went {a.direction} {usd(a.threshold)}</b><small>{moment(a.rang!.at)}{a.rang!.price !== null && `, at ${usd(a.rang!.price!)}`}</small></p><Remove what={`the ${a.ticker} alert`} busy={busy} onYes={() => drop(a)} /></li>)}</ul></Tray>}
      </div>
      <Tray title="Set an alert">
        <form className={css.form} aria-label="Set an alert" onSubmit={add}>
          <CoinPicker value={pick} onPick={setPick} mine={w.coins} />
          {now ? <p className={css.note}>{usd(now)} now.</p> : null}
          <div className={css.two}><Field label="Tell me when it goes"><select value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="above">Above</option><option value="below">Below</option></select></Field><Field label="This price, in dollars"><Dollars required value={f.threshold} onChange={(threshold) => setF({ ...f, threshold })} /></Field></div>
          <button type="submit" className={css.main} disabled={busy || !pick || !f.threshold}>Set alert</button>
          <p className={css.note}>Prices are checked about every ten minutes, even when this page is closed. You get one Concord notification, and nothing is bought or sold.</p>
        </form>
      </Tray>
    </div>
  );
}
