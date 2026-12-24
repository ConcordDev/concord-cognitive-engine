'use client';

/** Up to four homes side by side, priced on the same loan. */
import { useState } from 'react';
import { CostBar, LoanForm, PARTS } from './Costs';
import { Card, Front, kindName, nameOf, Verdicts, type Home, type RoomProps } from './kit';
import css from './window.module.css';

type Row = [string, (h: Home) => number | null, ((n: number) => string) | null, 'low' | 'high' | null];

export default function CompareRoom({ w, money, act, busy, go, reload }: RoomProps & { reload: () => Promise<void> }) {
  const order = { yes: 0, maybe: 1, no: 3 } as const;
  const [picked, setPicked] = useState<string[]>(() => [...w.places].sort((a, b) => (a.verdict ? order[a.verdict] : 2) - (b.verdict ? order[b.verdict] : 2)).slice(0, 3).map((h) => h.id));
  const homes = picked.map((id) => w.places.find((h) => h.id === id)).filter((h): h is Home => Boolean(h));
  const whole = (n: number) => n.toLocaleString();
  const rows: Row[] = [
    ['Asking price', (h) => h.price, money, 'low'], ['Cost a month', (h) => h.monthly?.total ?? null, money, 'low'], ['Deposit', (h) => h.monthly?.deposit ?? null, money, 'low'], ['Price per sq ft', (h) => h.pricePerSqft, money, 'low'],
    ['Size, sq ft', (h) => h.sqft, whole, 'high'], ['Beds', (h) => h.beds, whole, 'high'], ['Baths', (h) => h.baths, whole, 'high'], ['Lot, sq ft', (h) => h.lotSqft, whole, 'high'], ['Built', (h) => h.yearBuilt, String, null],
    ['Property tax a year', (h) => h.yearlyTax, money, 'low'], ['Building fees a month', (h) => h.monthlyFees, money, 'low'],
  ];
  const most = Math.max(...homes.map((h) => h.monthly?.total || 0));
  const gaps = [...new Set(homes.flatMap((h) => h.monthly?.notCounted || []))];
  if (w.places.length < 2) return <Card title="Compare homes"><p className={css.hint}>Put two homes in the window to see them side by side. <button type="button" className={css.link} onClick={() => go('listings')}>Go to your homes</button></p></Card>;
  return (
    <div className={css.stack}>
      <Card title="Your loan, the same for every home"><div className={css.pad}><LoanForm loan={w.loan} reload={reload} /></div></Card>
      <Card title="Side by side" aside={<div className={css.chips} role="group" aria-label="Homes to compare">{w.places.map((h) => <button key={h.id} type="button" aria-pressed={picked.includes(h.id)} disabled={!picked.includes(h.id) && homes.length >= 4} onClick={() => setPicked(picked.includes(h.id) ? picked.filter((x) => x !== h.id) : [...picked, h.id])}>{nameOf(h)}</button>)}</div>}>
        {homes.length < 2 ? <p className={css.hint}>Pick at least two homes above.</p> : (
          <div className={css.scroll}>
            <table className={css.compare} style={{ minWidth: `${8 + homes.length * 11}rem` }}>
              <thead><tr><td />{homes.map((h) => <th key={h.id} scope="col"><Front home={h} /><button type="button" className={css.name} onClick={() => go('listings', h.id)}>{nameOf(h)}</button></th>)}</tr></thead>
              <tbody>
                {rows.map(([word, get, show, best]) => {
                  const all = homes.map(get);
                  const have = all.filter((n): n is number => n != null);
                  if (!have.length) return null;
                  // A lowest cost only means something when the same things were counted for every home.
                  const fair = word !== 'Cost a month' || new Set(homes.map((h) => h.monthly?.notCounted.join())).size === 1;
                  const win = best && fair && have.length > 1 ? (best === 'low' ? Math.min(...have) : Math.max(...have)) : null;
                  const only = win != null && have.filter((n) => n === win).length === 1;
                  return <tr key={word}><th scope="row">{word}</th>{all.map((n, i) => <td key={homes[i].id} data-best={(only && n === win) || undefined}>{n == null ? <span className={css.note}>Not written down</span> : show!(n)}{only && n === win && <small>{best === 'low' ? 'Lowest' : 'Most'}</small>}{word === 'Cost a month' && homes[i].monthly && <CostBar m={homes[i].monthly!} scale={most} />}</td>)}</tr>;
                })}
                <tr><th scope="row">Type</th>{homes.map((h) => <td key={h.id}>{kindName(h.kind) || <span className={css.note}>Not written down</span>}</td>)}</tr>
                <tr><th scope="row">What you thought</th>{homes.map((h) => { const said = [...w.viewings].reverse().find((v) => v.listingId === h.id && v.thoughts)?.thoughts || h.notes.at(-1)?.text; return <td key={h.id}>{said || <span className={css.note}>No notes yet</span>}</td>; })}</tr>
                <tr><th scope="row">Your call</th>{homes.map((h) => <td key={h.id}><Verdicts home={h} act={act} busy={busy} /></td>)}</tr>
              </tbody>
            </table>
          </div>
        )}
        {homes.some((h) => h.monthly) && <p className={css.foot}><span className={css.key}>{PARTS.filter(([k]) => homes.some((h) => ((h.monthly?.[k] as number) || 0) > 0)).map(([k, word]) => <span key={k}><i data-part={k} aria-hidden />{word}</span>)}</span>{gaps.length > 0 && <span>Some homes are missing: {gaps.join(', ')}.</span>}</p>}
      </Card>
    </div>
  );
}
