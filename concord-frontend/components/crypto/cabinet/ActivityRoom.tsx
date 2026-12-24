'use client';

/** What left and the gain it settled, year by year, and everything that has happened in the cabinet. */
import { useState } from 'react';
import { saveFile } from '@/lib/keep-file';
import { Remove, Tray, amount, day, many, moment, run, signed, trend, usd, type Out, type RoomProps } from './kit';
import css from './cabinet.module.css';

export const years = (out: Out[]) => [...new Set(out.map((o) => o.date.slice(0, 4)))].sort().reverse();
const heldFor = (since: string | null, date: string) => (!since ? 'Not known' : (Date.parse(date) - Date.parse(since)) / 86400000 > 365 ? 'Over a year' : 'A year or less');
export const gainRows = (out: Out[]) => [['left on', 'how', 'coin', 'amount', 'got it on', 'held', 'dollars received', 'dollars paid', 'gain or loss'], ...out.flatMap((o) => o.parts.map((p) => [o.date, o.whyName, o.ticker, p.qty, p.since || '', heldFor(p.since, o.date), p.got ?? '', p.paid ?? '', p.got !== null && p.paid !== null ? Math.round((p.got - p.paid) * 100) / 100 : '']))];

export default function ActivityRoom({ w, act, busy, go }: RoomProps) {
  const list = years(w.out);
  const [year, setYear] = useState(list[0] || '');
  const [group, setGroup] = useState('');
  const inYear = w.out.filter((o) => o.date.startsWith(year)), settled = inYear.filter((o) => o.gain !== null), unknown = inYear.filter((o) => ['sold', 'swapped', 'spent'].includes(o.why) && o.gain === null).length;
  const sum = settled.reduce((n, o) => n + (o.gain || 0), 0), groups = [...new Set(w.activity.map((a) => a.group))];
  return (
    <div className={css.cols}>
      <Tray title="What left" aside={list.length > 0 && <span className={css.row}>{list.length > 1 && <select aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)}>{list.map((y) => <option key={y}>{y}</option>)}</select>}<button type="button" className={css.btn} onClick={() => saveFile(`crypto-gains-${year}.csv`, gainRows(inYear))}>Save {year} as a spreadsheet</button></span>}>
        {inYear.length ? <>
          <div className={css.pad}><p className={css.big} data-trend={trend(sum)}>{settled.length ? signed(sum) : 'Not known yet'}</p><p>{settled.length ? `${sum < 0 ? 'Loss' : 'Gain'} from ${many(settled.length, 'record')} in ${year}, oldest coins first.` : 'Add what you paid and what you got to see the gain.'}{unknown > 0 && settled.length > 0 && ` ${many(unknown, 'more')} cannot be worked out without what you paid and what you got.`.replace('mores', 'more')}</p><p className={css.note}>Tax rules differ by country. Check these numbers with someone who knows yours.</p></div>
          <div className={css.scroll}><table><thead><tr><th>Day</th><th>What</th><th>Got</th><th>Paid</th><th>Gain</th><th><span className={css.sr}>Undo</span></th></tr></thead><tbody>{inYear.map((o) => <tr key={o.id}><td>{day(o.date)}</td><td>{o.whyName} {amount(o.qty)} {o.ticker}{o.note && <small>{o.note}</small>}</td><td>{o.got === null ? '' : usd(o.got)}</td><td>{o.paid === null ? '' : usd(o.paid)}</td><td data-trend={trend(o.gain)}>{o.gain === null ? '' : signed(o.gain)}</td><td><Remove label="Undo" what={`${o.whyName} ${amount(o.qty)} ${o.ticker}`} busy={busy} onYes={() => act(async () => { await run('cabinet-out-delete', { id: o.id }); return `${amount(o.qty)} ${o.ticker} is back in the cabinet.`; })} /></td></tr>)}</tbody></table></div>
        </> : <div className={css.blank}><p>When coins are sold, spent or given away, record it on the coin’s card. Your gain or loss for each year shows here.</p>{w.coins.length > 0 && <button type="button" className={css.btn} onClick={() => go('holdings')}>Go to your coins</button>}</div>}
      </Tray>
      <Tray title="Everything that happened" aside={groups.length > 1 && <select aria-label="Show" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">All of it</option>{groups.map((g) => <option key={g}>{g}</option>)}</select>}>
        {w.activity.length ? <ul className={css.events}>{w.activity.filter((a) => !group || a.group === group).map((a) => <li key={a.id}><span>{a.text}</span><time dateTime={a.at}>{moment(a.at)}</time></li>)}</ul> : <p className={css.blank}>Nothing yet.</p>}
      </Tray>
    </div>
  );
}
