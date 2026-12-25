'use client';

import Link from 'next/link';
import { Card, Field, Fold, Remove, Slip, clock, day, many, num, plusDays, today, type RoomProps, type Shift } from './kit';
import css from './pass.module.css';

export default function ScheduleRoom({ b, act, busy, money, setDate }: RoomProps) {
  const w = b.schedule; const days = Array.from({ length: 7 }, (_, i) => plusDays(w.weekStart, i));
  const mine = b.shifts.filter((s) => s.date >= w.weekStart && s.date <= w.weekEnd);
  const stations = [...new Set(mine.map((s) => s.station || 'Anywhere'))];
  const card = (x: Shift, where = false) => <div key={x.id} className={css.shift}><b>{x.staffName}</b><span>{where && x.station ? `${x.station}, ` : ''}{clock(x.start)} to {clock(x.end)}</span><Remove what={`${x.staffName} on ${day(x.date)}`} busy={busy} onYes={() => act('pass-shift-delete', { id: x.id }, 'Shift removed.')} /></div>;
  return (
    <div className={css.col}>
      <Card title={`Week of ${day(w.weekStart)}`} aside={<span className={css.row}><button type="button" className={css.quiet} onClick={() => setDate(plusDays(b.date, -7))}>Week before</button><button type="button" className={css.quiet} onClick={() => setDate(plusDays(b.date, 7))}>Week after</button></span>}>
        <dl className={css.figures}>
          <div><dt>Shifts</dt><dd>{w.shifts}</dd></div><div><dt>Hours</dt><dd>{w.hours}</dd></div>
          <div><dt>Labour</dt><dd>{w.shiftsWithoutRate && !w.labourCostKnown ? 'No rates yet' : money(w.labourCostKnown)}</dd></div>
          <div><dt>Share of sales</dt><dd>{w.labourPct == null ? 'Not known' : `${w.labourPct}%`}</dd></div>
        </dl>
        {w.shiftsWithoutRate > 0 && <p className={css.note}>{many(w.shiftsWithoutRate, 'shift has', 'shifts have')} no hourly rate, so the share of sales is left blank.</p>}
        {mine.length > 0 ? (<>
          <ol className={css.dayList}>{days.map((d) => { const on = mine.filter((x) => x.date === d); return on.length > 0 && <li key={d}><h3 data-today={d === today() || undefined}>{day(d, 'long')}</h3>{on.map((x) => card(x, true))}</li>; })}</ol>
          <div className={css.scroll}><table className={css.week}>
            <thead><tr><th scope="col">Station</th>{days.map((d) => <th key={d} scope="col" data-today={d === today() || undefined}>{day(d)}</th>)}</tr></thead>
            <tbody>{stations.map((s) => <tr key={s}><th scope="row">{s}</th>{days.map((d) => <td key={d}>{mine.filter((x) => x.date === d && (x.station || 'Anywhere') === s).sort((x, y) => x.start.localeCompare(y.start)).map((x) => card(x))}</td>)}</tr>)}</tbody>
          </table></div></>
        ) : <p className={css.none}>Nobody is on this week yet.</p>}
        <div className={css.row}><button type="button" className={css.quiet} disabled={busy} onClick={() => act('pass-shift-copy-week', { date: b.date })}>Copy the week before</button></div>
      </Card>
      <div className={css.two}>
        <Card title="Add a shift">
          <Slip label="Add a shift" onSave={(f) => act('pass-shift-save', { staffName: f.get('who'), station: f.get('station'), date: f.get('date'), start: f.get('start'), end: f.get('end'), ratePerHour: num(f.get('rate')) }, 'Shift added.')}>
            <Field label="Who"><input name="who" required list="ps-staff" /></Field>
            <Field label="Station"><input name="station" defaultValue="Hot line" /></Field>
            <Field label="Date"><input name="date" type="date" defaultValue={b.date} required /></Field>
            <Field label="Hourly rate"><input name="rate" inputMode="decimal" placeholder="Optional" /></Field>
            <Field label="Starts"><input name="start" type="time" defaultValue="15:00" required /></Field>
            <Field label="Ends"><input name="end" type="time" defaultValue="23:00" required /></Field>
            <datalist id="ps-staff">{[...new Set(b.shifts.map((s) => s.staffName))].map((n) => <option key={n} value={n} />)}</datalist>
            <button className={css.go} disabled={busy}>Add shift</button>
          </Slip>
        </Card>
        <Card title="Sales for a week">
          <p>Type what you usually take in a week to see labour as a share of it.</p>
          <Fold title={b.settings.weekSales ? `${money(b.settings.weekSales)}, change it` : 'Enter sales'} start={!b.settings.weekSales}>
            <form key={b.settings.weekSales} className={css.slip} aria-label="Sales for a week" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void act('pass-settings-save', { weekSales: num(f.get('sales')), weekSalesBasis: f.get('from') }, 'Sales saved.'); }}>
              <Field label="Sales"><input name="sales" inputMode="decimal" defaultValue={b.settings.weekSales ?? ''} /></Field>
              <Field label="Where it is from"><input name="from" defaultValue={b.settings.weekSalesBasis} placeholder="Last week’s till report" /></Field>
              <button className={css.go} disabled={busy}>Save sales</button>
            </form>
          </Fold>
          <p className={css.note}>This plans the week. Clocking in and pay are in <Link href="/lenses/hr">HR</Link>.</p>
        </Card>
      </div>
    </div>
  );
}
