'use client';

import { useEffect, useMemo, useState } from 'react';
import NextStep from './NextStep';
import Night from './Night';
import { minute } from './night';
import { TableArt } from './TableArt';
import { TicketSlip } from './Tickets';
import { Card, clock, day, many, today, type RoomProps } from './kit';
import css from './pass.module.css';

export default function PassRoom(p: RoomProps) {
  const { b, act, busy, go, money, trySample } = p;
  const [clockNow, setClockNow] = useState(minute);
  useEffect(() => { const t = setInterval(() => setClockNow(minute()), 20000); return () => clearInterval(t); }, []);
  const now = b.date === today() ? clockNow : null;
  const [ticking, setTicking] = useState<string | null>(null);
  const tick = async (prepId: string, taskIndex: number, done: boolean) => { setTicking(`${prepId}:${taskIndex}`); await act('pass-prep-toggle', { prepId, taskIndex, done }, ' '); setTicking(null); };
  const [find, setFind] = useState('');
  const shown = useMemo(() => { const q = find.trim().toLowerCase(); return q ? b.tickets.filter((t) => `${t.title} ${t.detail} ${t.kind}`.toLowerCase().includes(q)) : b.tickets; }, [b.tickets, find]);
  const on = b.shifts.filter((x) => x.date === b.date).sort((x, y) => x.start.localeCompare(y.start));
  const soon = b.stock.filter((x) => x.daysToExpiry != null && x.daysToExpiry <= 3).sort((x, y) => (x.daysToExpiry as number) - (y.daysToExpiry as number));
  const low = b.stock.filter((x) => x.flags.includes('below-par'));
  const count = (s: string) => b.tables.filter((t) => t.status === s).length;
  const costed = b.dishes.filter((d) => d.foodCostPct != null).sort((x, y) => (y.foodCostPct as number) - (x.foodCostPct as number)); const top = Math.max(50, ...costed.map((d) => d.foodCostPct as number));
  const list = b.prepLists.filter((p) => p.date === b.date);
  const empty = !b.dishes.length && !b.tables.length && !b.allBookings.length;
  return (
    <>
      <section className={css.pass} aria-label="The rail">
        <div className={css.rail} aria-hidden />
        <ul className={css.tickets}>
          {shown.map((t, i) => <TicketSlip key={t.id} {...p} t={t} i={i} />)}
          {!shown.length && <li className={css.clear}>{find ? 'No ticket matches that.' : empty ? 'Nothing on the rail yet.' : 'The rail is clear.'}</li>}
        </ul>
        <Spike done={b.spiked} />
      </section>
      {b.tickets.length > 6 && <label className={css.find}><span>Find a ticket</span><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Guest, supplier or dish" /></label>}
      {empty && (
        <Card title="Start here" className={css.start}>
          <p>Bookings, orders and prep lists clip to the rail as they come in. Begin with any one of these.</p>
          <div className={css.row}>
            <button type="button" className={css.go} onClick={() => go('floor')}>Set up the floor</button>
            <button type="button" className={css.quiet} onClick={() => go('menu')}>Cost a dish</button>
            <button type="button" className={css.quiet} onClick={() => go('ordering')}>Count your stock</button>
            {trySample && <button type="button" className={css.link} onClick={trySample}>Look around a sample first</button>}
          </div>
        </Card>
      )}
      {!empty && <NextStep {...p} now={now} />}
      {!empty && <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-6">
        <Night {...p} now={now} />
        <Card title="The floor" className="xl:col-span-2" aside={<button type="button" className={css.link} onClick={() => go('floor')}>Open the floor</button>}>
          {b.tables.length ? <><ul className={`${css.miniFloor} ${css.boards}`}>{b.tables.map((t) => <li key={t.id}><TableArt table={t} small /></li>)}</ul><p className={css.note}>{[[count('free'), 'free'], [count('occupied'), 'seated'], [count('needs-clearing'), 'to clear'], [count('out-of-service'), 'out of use']].filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(', ')}</p></> : <p className={css.none}>No tables yet.</p>}
        </Card>
        <Card title="Prep" className="xl:col-span-2" aside={<button type="button" className={css.link} onClick={() => go('prep')}>Open prep</button>}>
          {!list.length && <p className={css.none}>No prep list for this day.</p>}
          {list.map((l) => (
            <div key={l.id} className={css.meter}><span>{l.doneCount} of {l.tasks.length} jobs done for {many(l.covers, 'cover')}</span><progress max={l.tasks.length} value={l.doneCount} aria-label="Prep done" />
              {[...new Set(l.tasks.map((t) => t.station))].map((s) => <div key={s} className={css.station}><h3>{s}</h3><ul>{l.tasks.map((t, i) => t.station === s && <li key={i}><label data-done={t.done || undefined}><input type="checkbox" checked={ticking === `${l.id}:${i}` ? !t.done : t.done} disabled={busy} onChange={(e) => void tick(l.id, i, e.target.checked)} /><span>{t.name}</span>{t.scaledQty != null && <b>{t.scaledQty.toLocaleString()} {t.unit}</b>}</label></li>)}</ul></div>)}
            </div>
          ))}
        </Card>
        <Card title="What the plates cost" className="xl:col-span-2" aside={<button type="button" className={css.link} onClick={() => go('menu')}>Open the menu</button>}>
          {!b.dishes.length && <p className={css.none}>Cost a dish and it shows here against your target.</p>}
          <ul className={css.costs}>{costed.slice(0, 6).map((d) => <li key={d.id}><button type="button" onClick={() => go('menu', d.id)}><b>{d.name}</b><span data-over={d.costStatus === 'over-target' || undefined}>{Math.round(d.foodCostPct as number)}%</span><small>{money(d.plateCost)} of {money(d.price)}</small><i data-over={d.costStatus === 'over-target' || undefined}><i style={{ width: `${((d.foodCostPct as number) / top) * 100}%` }} /><em style={{ left: `${(d.targetFoodCostPct / top) * 100}%` }} /></i></button></li>)}</ul>
          {costed.length > 0 && <p className={css.note}>The line is your {b.settings.targetFoodCostPct}% target.{b.dishes.length > costed.length && ` ${many(b.dishes.length - costed.length, 'dish', 'dishes')} not costed yet.`}</p>}
        </Card>
        <Card title="Hands and shelves" className="md:col-span-2 xl:col-span-2" aside={<button type="button" className={css.link} onClick={() => go('schedule')}>Open the schedule</button>}>
          <div className={css.shelfCols}>
            <div><h3>On today</h3>{on.length ? <ul className={css.plain}>{on.map((x) => <li key={x.id}><span><b>{x.staffName}</b> {x.station}</span><span>{clock(x.start)} to {clock(x.end)}</span></li>)}</ul> : <p className={css.none}>No shifts for {b.date === today() ? 'today' : day(b.date)}.</p>}</div>
            <div><h3>Use first</h3>{soon.length ? <ul className={css.plain}>{soon.slice(0, 4).map((x) => <li key={x.id}><span><b>{x.name}</b> {x.qty.toLocaleString()} {x.unit}</span><span data-over={(x.daysToExpiry as number) < 1 || undefined}>{(x.daysToExpiry as number) < 0 ? 'past its date' : x.daysToExpiry === 0 ? 'today' : x.daysToExpiry === 1 ? 'tomorrow' : `${x.daysToExpiry} days`}</span></li>)}</ul> : <p className={css.none}>Nothing is close to its date.</p>}
              {low.length > 0 && <button type="button" className={css.link} onClick={() => go('ordering')}>{many(low.length, 'item')} running low</button>}</div>
          </div>
        </Card>
      </div>}
    </>
  );
}

/** Tickets land here only after the server has recorded the work as done. The newest one drops on. */
function Spike({ done }: { done: { id: string; detail: string }[] }) {
  const [start] = useState(() => new Set(done.map((d) => d.id)));
  const [open, setOpen] = useState(false);
  const stack = done.slice(-9);
  return (
    <div className={css.spike}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={`The spike: ${many(done.length, 'job')} finished today`}>
        <span className={css.needle} aria-hidden />
        <span className={css.stack} aria-hidden>{stack.map((d, i) => <i key={d.id} data-new={!start.has(d.id) || undefined} data-turn={i % 4} />)}</span>
        <span className={css.foot} aria-hidden />
        <b>{done.length}</b><small>done today</small>
      </button>
      {open && <ol className={css.readBack}>{done.length ? [...done].reverse().map((d) => <li key={d.id}>{d.detail}</li>) : <li>Seat a party, take in a delivery, finish prep or answer a review and its ticket lands here.</li>}</ol>}
    </div>
  );
}
