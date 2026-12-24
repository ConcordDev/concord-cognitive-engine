'use client';

/** One coin's price up close, with the days you got yours and the days some left. */
import { useState } from 'react';
import { Coin, CoinPicker, HistoryChart, Tray, amount, day, pct, trend, usd, type Pick, type RoomProps } from './kit';
import css from './cabinet.module.css';

export default function ChartRoom({ w, go, coin }: RoomProps) {
  const first = w.coins.find((c) => c.id === coin) || w.coins[0];
  const [pick, setPick] = useState<Pick | null>(first ? { id: first.id, ticker: first.ticker, name: first.name } : null);
  const [other, setOther] = useState(false);
  const held = w.coins.find((c) => c.id === pick?.id), outs = w.out.filter((o) => o.symbol === pick?.id);
  const marks = [...(held?.lots || []).filter((l) => l.date).map((l) => ({ at: Date.parse(l.date!), text: `Got ${amount(l.qty)} ${held!.ticker}, ${day(l.date!)}` })), ...outs.map((o) => ({ at: Date.parse(o.date), text: `${o.whyName} ${amount(o.qty)} ${o.ticker}, ${day(o.date)}` }))].sort((a, b) => a.at - b.at);
  return (
    <div className={css.cols}>
      <Tray title={pick?.name || 'Choose a coin'} aside={held && <span>{held.price ? <>{usd(held.price.usd)} {held.price.change24h !== null && <span data-trend={trend(held.price.change24h)}>{pct(held.price.change24h)} today</span>}</> : 'No price yet'}</span>}>
        <div className={css.pad}>{pick ? <HistoryChart key={pick.id} symbol={pick.id} label={`${pick.name} price`} marks={marks} tall start={90} empty="There is only one price so far." /> : <p>Pick any coin to see its price over the last day, week, month or year.</p>}
          {marks.length > 0 && <div><h3>When yours came and went</h3><ul className={css.plain}>{marks.map((m, i) => <li key={i}>{m.text}</li>)}</ul></div>}</div>
      </Tray>
      <Tray title="Coins">
        <ul className={css.rail}>{w.coins.map((c) => <li key={c.id}><button type="button" aria-pressed={pick?.id === c.id} onClick={() => { setPick({ id: c.id, ticker: c.ticker, name: c.name }); setOther(false); }}><Coin id={c.id} ticker={c.ticker} size={36} /><b>{c.name}</b><span>{c.price ? usd(c.price.usd) : 'No price'}</span></button></li>)}</ul>
        <div className={css.pad}>{other || !w.coins.length ? <CoinPicker value={null} onPick={(p) => { if (p) { setPick(p); setOther(false); } }} mine={w.coins} /> : <button type="button" className={css.link} onClick={() => setOther(true)}>Look at another coin</button>}
          {pick && !held && <button type="button" className={css.btn} onClick={() => go('alerts', pick.id)}>Set an alert</button>}
          <p className={css.note}>A price going up before says nothing about what it does next. Concord does not predict prices or give advice.</p></div>
      </Tray>
    </div>
  );
}
