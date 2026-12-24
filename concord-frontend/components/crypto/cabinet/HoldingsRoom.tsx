'use client';

/** The open cabinet: every coin in its recess, and the card for the one you pick. */
import { useEffect, useRef, useState } from 'react';
import CoinCard from './CoinCard';
import { PutIn } from './PutIn';
import { Coin, HistoryChart, Tray, amount, many, moment, pct, run, signed, trend, usd, type RoomProps } from './kit';
import css from './cabinet.module.css';

const size = (share: number | null) => 68 + Math.round(Math.sqrt((share ?? 0) / 100) * 56);

export default function HoldingsRoom(props: RoomProps) {
  const { w, act, busy, go, coin } = props;
  const [picked, setPicked] = useState<string | null>(coin);
  const [landed, setLanded] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const t = w.totals, desk = useRef<HTMLDivElement>(null);
  // On a phone the card takes the cabinet's place, so start at its top.
  useEffect(() => { if (picked && window.innerWidth <= 900) desk.current?.scrollIntoView?.({ block: 'start' }); }, [picked]);
  // A coin that has just gone in should be seen landing.
  useEffect(() => { if (landed && window.innerWidth > 900) desk.current?.querySelector('[data-landed]')?.closest('li')?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, [landed]);
  if (!w.coins.length) return (
    <div className={css.pair}>
      <Tray title="Put in your first coin"><PutIn w={w} act={act} busy={busy} onDone={(id) => { setLanded(id); setPicked(id); }} /></Tray>
      <Tray title="Or watch a wallet"><div className={css.pad}><p>Give Concord a wallet’s public address and it reads what is inside: Bitcoin, Ethereum, Solana, Base, Arbitrum, Optimism, Polygon and Avalanche. A public address lets anyone look and nobody touch.</p><button type="button" className={css.btn} onClick={() => go('wallets')}>Add a wallet</button><span className={css.recesses} aria-hidden="true">{[96, 76, 84, 68].map((s, i) => <i key={i} style={{ width: s, height: s }} />)}</span></div></Tray>
    </div>
  );
  const held = w.coins.find((c) => c.id === picked), shown = held || w.coins[0], s = q.trim().toLowerCase();
  const list = w.coins.filter((c) => !s || `${c.name} ${c.ticker}`.toLowerCase().includes(s));
  const undated = w.coins.every((c) => c.lots.every((l) => !l.date));
  return (
    <div ref={desk} className={css.desk} data-open={!!held || undefined}>
      <div className={css.stack}>
        <section className={css.worth} aria-label="What the cabinet is worth">
          <div>
            <h2>Worth</h2>
            <p className={css.big}>{t.worth === null ? 'No prices yet' : usd(t.worth)}</p>
            <dl>
              {t.day !== null && <div><dt>Today</dt><dd data-trend={trend(t.day)}>{signed(t.day)}</dd></div>}
              {t.gain !== null && <div><dt>{t.gain < 0 ? 'Loss' : 'Gain'}</dt><dd data-trend={trend(t.gain)}>{signed(t.gain)}{t.gainPct !== null && ` (${pct(t.gainPct)})`}</dd></div>}
              {t.paid !== null && <div><dt>Paid</dt><dd>{usd(t.paid)}</dd></div>}
            </dl>
            {t.unpriced.length > 0 && <p className={css.note}>No price for {t.unpriced.join(', ')}, so {t.unpriced.length === 1 ? 'it is' : 'they are'} not counted.</p>}
            {t.gain !== null && t.noCost.length > 0 && <p className={css.note}>The gain leaves out {t.noCost.join(', ')}, where what you paid is not known.</p>}
            <p className={css.row}>
              <button type="button" className={css.link} disabled={busy} onClick={() => act(async () => { const r = await run<{ priced: number; missing: string[]; walletTrouble: string[] }>('cabinet-refresh', { wallets: true }); return [r.missing.length ? `No price for ${r.missing.join(', ')}.` : 'Prices are up to date.', ...r.walletTrouble].join(' '); })}>Update now</button>
              {t.worth !== null && <button type="button" className={css.link} disabled={busy} onClick={() => act(async () => { const r = await run<{ balance: number; updated: boolean }>('cabinet-finance-handoff'); return `Finance now shows ${usd(r.balance)} for your coins.`; })}>{w.finance ? 'Update it in Finance' : 'Show it in Finance'}</button>}
            </p>
            {t.pricedAt && <p className={css.note} data-warn={t.old || undefined}>Prices from {moment(t.pricedAt)}. {w.attribution}.</p>}
          </div>
          <HistoryChart label="Worth of the cabinet" since={`${t.worth}`} empty={undated ? 'Add the day you got a coin, and this shows what the cabinet was worth over time.' : 'This fills in as days go by.'} />
        </section>
        <Tray title={many(w.coins.length, 'coin')} aside={<span className={css.row}>{w.coins.length > 6 && <input type="search" aria-label="Find a coin" placeholder="Find a coin" value={q} onChange={(e) => setQ(e.target.value)} />}<button type="button" className={css.main} aria-expanded={adding} onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Put in a coin'}</button></span>}>
          {adding && <PutIn w={w} act={act} busy={busy} onDone={(id) => { setAdding(false); setLanded(id); setPicked(id); }} />}
          {list.length ? (
            <ul className={css.velvet}>{list.map((c) => (
              <li key={c.id}><button type="button" aria-pressed={c.id === shown.id} aria-label={`${c.name}, ${amount(c.qty)} ${c.ticker}, ${c.worth === null ? 'no price' : usd(c.worth)}`} onClick={() => setPicked(c.id)}>
                <span className={css.recess}><Coin id={c.id} ticker={c.ticker} share={c.share} turned={c.id === shown.id} landed={c.id === landed} size={size(c.share)} /></span>
                <span className={css.plate}><b>{c.name}</b><span>{c.worth === null ? 'No price' : usd(c.worth)}</span>{c.price?.change24h != null && <small data-trend={Math.abs(c.price.change24h) < 0.05 ? undefined : trend(c.price.change24h)}>{pct(c.price.change24h)} today</small>}</span>
              </button></li>
            ))}</ul>
          ) : <p className={css.blank}>No coin matches.</p>}
        </Tray>
      </div>
      <CoinCard key={shown.id} {...props} held={shown} onBack={() => setPicked(null)} />
    </div>
  );
}
