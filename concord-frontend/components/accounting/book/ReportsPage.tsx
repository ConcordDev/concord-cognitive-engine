'use client';

/** Profit and loss, balance sheet and cash by month, all added up from the entries. */
import { type ReactNode } from 'react';
import { CATEGORY, day, Field, Sheet, Sum, today, type PageProps } from './kit';
import css from './book.module.css';

export interface Report {
  period: { start: string; end: string }; openingCash: number; moneyIn: number; moneyOut: number; closingCash: number;
  revenue: number; cogs: number; expenses: number; grossProfit: number; netIncome: number; netMarginPct: number | null; entryCount: number;
  lines: { id: string; code: string; name: string; category: string; debit: number; credit: number; balance: number }[];
}
interface Held { id: string; code: string; name: string; balance: number }
export interface Balance { asOf: string; assets: Held[]; liabilities: Held[]; equity: Held[]; totals: { assets: number; liabilities: number; equity: number }; balanced: boolean; imbalance: number }
export interface Range { start: string; end: string }

const y = () => Number(today().slice(0, 4));
const SPANS: [string, () => Range][] = [
  ['This month', () => ({ start: `${today().slice(0, 7)}-01`, end: today() })],
  ['This year', () => ({ start: `${y()}-01-01`, end: today() })],
  ['Last year', () => ({ start: `${y() - 1}-01-01`, end: `${y() - 1}-12-31` })],
];
const Row = ({ name, children, sum }: { name: string; children: ReactNode; sum?: boolean }) => <tr className={sum ? css.sum : undefined}><td>{name}</td><td className={css.num}><Sum>{children}</Sum></td></tr>;

export default function ReportsPage({ ov, fmt, report: r, balance: b, range, setRange }: PageProps & { report: Report; balance: Balance; range: Range; setRange: (r: Range) => void }) {
  const months = ov.front?.months || [];
  const top = Math.max(1, ...months.flatMap((m) => [m.in, m.out]));
  const part = (cat: string) => r.lines.filter((l) => l.category === cat && l.balance);
  return (
    <>
      <div className={css.row}>
        <div className={css.seg} role="group" aria-label="Period">{SPANS.map(([t, f]) => <button key={t} type="button" aria-pressed={f().start === range.start && f().end === range.end} onClick={() => setRange(f())}>{t}</button>)}</div>
        <div className={css.two} style={{ width: '19rem', maxWidth: '100%' }}>
          <Field label="From"><input type="date" max={range.end} value={range.start} onChange={(e) => e.target.value && setRange({ ...range, start: e.target.value })} /></Field>
          <Field label="To"><input type="date" min={range.start} value={range.end} onChange={(e) => e.target.value && setRange({ ...range, end: e.target.value })} /></Field>
        </div>
        <span style={{ flex: 1 }} />
        <button type="button" className={css.btn} onClick={() => window.print()}>Print</button>
      </div>
      <div className={css.halves}>
        <Sheet title="Profit and loss" aside={<span className={css.note}>{day(r.period.start)} to {day(r.period.end)}</span>}>
          <table className={css.ledger}>
            <tbody>
              {part('revenue').map((l) => <Row key={l.id} name={l.name}>{fmt(-l.balance)}</Row>)}
              <Row name="Income" sum>{fmt(r.revenue)}</Row>
              {part('cogs').map((l) => <Row key={l.id} name={l.name}>{fmt(l.balance)}</Row>)}
              {r.cogs !== 0 && <Row name="Left after cost of sales" sum>{fmt(r.grossProfit)}</Row>}
              {part('expense').map((l) => <Row key={l.id} name={l.name}>{fmt(l.balance)}</Row>)}
              <Row name="Costs" sum>{fmt(r.expenses + r.cogs)}</Row>
              <Row name={r.netIncome < 0 ? 'Loss' : 'Profit'} sum>{fmt(r.netIncome)}</Row>
            </tbody>
          </table>
          <p className={`${css.pad} ${css.note}`}>{r.netMarginPct === null ? 'No income in this period, so there is no margin to show.' : `You keep ${r.netMarginPct}% of what comes in.`}</p>
        </Sheet>
        <Sheet title="Balance sheet" aside={<span className={css.note}>on {day(b.asOf)}</span>}>
          <table className={css.ledger}>
            <tbody>
              {(['assets', 'liabilities', 'equity'] as const).flatMap((k) => [
                ...b[k].filter((a) => a.balance).map((a) => <Row key={a.id} name={a.name}>{fmt(a.balance)}</Row>),
                <Row key={k} name={{ assets: CATEGORY.asset, liabilities: CATEGORY.liability, equity: CATEGORY.equity }[k]} sum>{fmt(b.totals[k])}</Row>,
              ])}
            </tbody>
          </table>
          <p className={`${css.pad} ${css.note}`} role="status">{b.balanced ? 'Balanced. What you have equals what you owe plus your stake.' : `Out of balance by ${fmt(Math.abs(b.imbalance))}.`}</p>
        </Sheet>
      </div>
      <div className={css.halves}>
        <Sheet title="Cash, last 12 months" aside={<span className={css.note}><i className={css.key} />in<i className={css.key} data-out />out</span>}>
          <div className={css.bars}>
            {months.map((m) => {
              const name = new Date(`${m.month}-15T12:00:00`).toLocaleDateString(undefined, { month: 'short' });
              return <div key={m.month} title={`${name}: ${fmt(m.in)} in, ${fmt(m.out)} out`}><span role="img" aria-label={`${name}: ${fmt(m.in)} in, ${fmt(m.out)} out`}><i style={{ height: `${(m.in / top) * 100}%` }} /><i style={{ height: `${(m.out / top) * 100}%` }} /></span>{name}</div>;
            })}
          </div>
          <table className={css.ledger}><tbody>
            <Row name="Cash at the start">{fmt(r.openingCash)}</Row><Row name="Money in">{fmt(r.moneyIn)}</Row><Row name="Money out">{fmt(-r.moneyOut)}</Row><Row name="Cash at the end" sum>{fmt(r.closingCash)}</Row>
          </tbody></table>
        </Sheet>
        <Sheet title="Trial balance" aside={<span className={css.note}>{r.entryCount} {r.entryCount === 1 ? 'entry' : 'entries'}</span>}>
          {!r.lines.length ? <p className={css.empty}>Nothing is dated in this period.</p> : (
            <table className={css.ledger}>
              <thead><tr><th>Account</th><th className={css.num}>Debit</th><th className={css.num}>Credit</th></tr></thead>
              <tbody>
                {r.lines.map((l) => <tr key={l.id}><td>{l.name} <span className={css.note}>{l.code}</span></td><td className={css.num}><Sum>{l.debit ? fmt(l.debit) : ''}</Sum></td><td className={css.num}><Sum>{l.credit ? fmt(l.credit) : ''}</Sum></td></tr>)}
                <tr className={css.sum}><td>Total</td><td className={css.num}><Sum>{fmt(r.lines.reduce((n, l) => n + l.debit, 0))}</Sum></td><td className={css.num}><Sum>{fmt(r.lines.reduce((n, l) => n + l.credit, 0))}</Sum></td></tr>
              </tbody>
            </table>
          )}
        </Sheet>
      </div>
    </>
  );
}
