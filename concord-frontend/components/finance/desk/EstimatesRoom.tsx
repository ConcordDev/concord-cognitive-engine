'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { ask, day, maybe, money, num, plural, today } from './data';
import { Line, send, Sure } from './parts';
import type { Act, Ready } from './useDesk';
import s from './desk.module.css';

type Field = [name: string, label: string, need?: 'req', hint?: string];
/** One calculator: its boxes, and what came out. Nothing is filled in for the person. */
function Calc<T>({ desk, title, fields, extra, run, show, button = 'Work it out' }: { desk: Ready; title: string; fields: Field[]; extra?: ReactNode; run: (v: Record<string, string>) => Promise<T>; show: (r: T) => ReactNode; button?: string }) {
  const [out, setOut] = useState<T | null>(null);
  return (
    <section className={s.calc}><div className={s.head}><h2>{title}</h2><span className={s.tag}>Estimate</span></div>
      <form className={s.grid} onSubmit={send(desk.act, async (v) => { setOut(null); setOut(await run(v)); return ''; }, () => undefined)}>
        {fields.map(([n, l, need, hint]) => <label key={n}>{l}<input name={n} required={!!need} inputMode="decimal" placeholder={hint} /></label>)}{extra}
        <button type="submit" className={s.quiet} disabled={desk.busy}>{button}</button>
      </form>
      {out && <div className={s.answer} role="status">{show(out)}</div>}
    </section>
  );
}

interface Tax { taxYear: number; totalTax: number; taxableIncome: number; effectiveRate: number; marginalRate: number; ordinaryTax: number; ltcgTax: number; refund: number | null; owed: number | null; brackets: { rate: number; amount: number; taxOnSlice: number }[]; assumptions: string[] }
interface Later { successProbability: number; medianFinalBalance: number; p10Final: number; p90Final: number; shortfallYear: number | null; paths: number; assumptions: { livesTo: number; retireAge: number; annualContribution: number; expectedReturn: number }; trajectories: number[][] }
interface Grow { finalBalance: number; totalContributed: number; totalInterest: number; years: number; annualRate: string }
interface Debts { debts: { name: string; status?: string; monthsToPayoff: number | null; totalInterest: number | null; interestPerMonth?: number }[]; monthsToDebtFree: number | null; totalInterest: number | null; totalDebt: number | null; firstTarget?: string }
interface Score { latest: { score: number; date: string } | null; band?: string; delta?: number; advice?: string[]; history: { id: string; date: string; score: number; bureau: string }[] }
const pct = (n: number, d = 1) => `${+(n * 100).toFixed(d)}%`;
const time = (m: number) => (m < 12 ? plural(m, 'month') : `${plural(Math.floor(m / 12), 'year')}${m % 12 ? ` and ${plural(m % 12, 'month')}` : ''}`);

function DebtCalc({ desk }: { desk: Ready }) {
  const owed = desk.books.accounts.filter((a) => a.balance < 0);
  const [rows, setRows] = useState(() => (owed.length ? owed.map((a) => ({ key: a.id, name: a.name, balance: String(-a.balance) })) : [{ key: 'first', name: '', balance: '' }]));
  return (
    <Calc<Debts> desk={desk} title="Paying off debt" fields={[]} extra={<div className={s.debts}>{rows.map((r, i) => <fieldset key={r.key}><legend>{r.name || `Debt ${i + 1}`}</legend><div className={s.pair}>{!owed.some((a) => a.id === r.key) && <label>Name<input name={`n${r.key}`} /></label>}<label>Owed<input name={`b${r.key}`} required inputMode="decimal" defaultValue={r.balance} /></label><label>Rate % a year<input name={`r${r.key}`} required inputMode="decimal" /></label><label>You pay a month<input name={`p${r.key}`} required inputMode="decimal" /></label></div></fieldset>)}<button type="button" className={s.link} onClick={() => setRows([...rows, { key: `x${rows.length}`, name: '', balance: '' }])}>Add another debt</button></div>}
      run={(v) => ask('debtPayoff', { debts: rows.map((r, i) => ({ name: r.name || v[`n${r.key}`] || `Debt ${i + 1}`, balance: num(v[`b${r.key}`]), rate: num(v[`r${r.key}`], 'rate') / 100, minimumPayment: num(v[`p${r.key}`], 'payment') })) })}
      show={(r) => <><p className={s.big}>{r.monthsToDebtFree != null ? <>{time(r.monthsToDebtFree)} <span>and {money(r.totalInterest ?? 0)} of interest</span></> : 'This never clears'}</p><ul>{r.debts.map((d) => <li key={d.name}>{d.name}: {d.status === 'NEVER_CLEARS' ? `the payment does not cover the ${money(d.interestPerMonth ?? 0)} of interest each month` : `${time(d.monthsToPayoff ?? 0)}, ${money(d.totalInterest ?? 0)} of interest`}</li>)}</ul>{r.debts.length > 1 && r.firstTarget && <p>Anything extra saves the most on {r.firstTarget}, which has the highest rate.</p>}</>} />
  );
}

function ScoreLog({ desk }: { desk: Ready }) {
  const [r, setR] = useState<Score | null>(null);
  const look = () => ask<Score>('credit-score-report').then(setR, () => undefined);
  useEffect(() => { void look(); }, []);
  const act: Act = async (fn) => { const ok = await desk.act(fn); await look(); return ok; };
  return (
    <section className={s.calc}><h2>Credit score</h2>
      {r?.latest ? <><p className={s.big}>{r.latest.score} <span>{r.band}, {day(r.latest.date)}</span></p>{r.history.length > 1 && <Line points={r.history.map((h) => ({ date: h.date, value: h.score }))} label={`${(r.delta ?? 0) >= 0 ? 'Up' : 'Down'} ${Math.abs(r.delta ?? 0)} since ${day(r.history[0].date)}`} height={90} unit="" />}{r.advice?.map((a) => <p key={a}>{a}</p>)}
        <details className={s.basis}><summary>{plural(r.history.length, 'reading')}</summary><ul className={s.lines}>{[...r.history].reverse().map((h) => <li key={h.id}><span>{h.score}<small>{day(h.date)}, {h.bureau}</small></span><Sure ask="Delete reading" busy={desk.busy} onYes={() => void act(async () => { await ask('credit-score-delete', { id: h.id }); return 'Deleted.'; })}>Delete</Sure></li>)}</ul></details></> : <p className={s.hint}>Write down the score your bank or bureau shows you, and watch it over time. Concord never pulls a credit report.</p>}
      <form className={s.grid} onSubmit={send(act, async (v) => { await ask('credit-score-record', { score: num(v.score, 'score'), bureau: v.bureau, date: v.date, utilisationPct: maybe(v.used, 'percentage') }); return 'Score written down.'; })}>
        <label>Score<input name="score" required inputMode="numeric" /></label><label>From<select name="bureau">{[['fico', 'FICO'], ['equifax', 'Equifax'], ['experian', 'Experian'], ['transunion', 'TransUnion'], ['vantagescore', 'VantageScore']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Day<input name="date" type="date" required defaultValue={today()} max={today()} /></label><label>Credit used %<input name="used" inputMode="decimal" /></label><button type="submit" className={s.quiet} disabled={desk.busy}>Write it down</button></form>
    </section>
  );
}

function Exchange({ desk }: { desk: Ready }) {
  const [r, setR] = useState<{ base: string; date: string; rates: Record<string, number>; amount: number } | null>(null);
  return (
    <section className={s.calc}><h2>Currencies</h2>
      <form className={s.grid} onSubmit={send(desk.act, async (v) => { setR(null); const x = await ask<{ base: string; date: string; rates: Record<string, number> }>('fx-rates', { base: v.base.toUpperCase() }); setR({ ...x, amount: maybe(v.amount) ?? 1 }); return ''; }, () => undefined)}><label>Amount<input name="amount" inputMode="decimal" defaultValue="100" /></label><label>Of<input name="base" required pattern="[A-Za-z]{3}" title="Three letters, like USD" maxLength={3} defaultValue="USD" /></label><button type="submit" className={s.quiet} disabled={desk.busy}>Look up</button></form>
      {r ? <div className={s.answer}><ul className={s.rates}>{Object.entries(r.rates).map(([c, n]) => <li key={c}><b>{(n * r.amount).toLocaleString('en-US', { maximumFractionDigits: 2 })}</b> {c}</li>)}</ul><p className={s.hint}>European Central Bank reference rates for {day(r.date)}. A bank or card will give a little less.</p></div> : <p className={s.hint}>Daily reference rates from the European Central Bank.</p>}
    </section>
  );
}

export function EstimatesRoom({ desk }: { desk: Ready }) {
  const [answer, setAnswer] = useState('');
  const { worth } = desk.books;
  const plan = (v: Record<string, string>) => ({ currentAge: num(v.age, 'age'), retireAge: num(v.stop, 'age'), currentSavings: maybe(v.have) ?? 0, annualContribution: maybe(v.add) ?? 0, expectedReturn: num(v.ret, 'return') / 100, volatility: num(v.vol, 'swing') / 100, annualSpendInRetirement: num(v.spend), paths: 1000 });
  return (
    <div className={s.estimates}>
      <Calc<Tax> desk={desk} title="Federal tax for 2026" fields={[['wages', 'Wages', 'req'], ['other', 'Other income'], ['long', 'Long-term gains'], ['short', 'Short-term gains'], ['deduct', 'Own deductions'], ['held', 'Tax already withheld']]}
        extra={<label>Filing as<select name="filing"><option value="single">Single</option><option value="married_jointly">Married, together</option><option value="married_separately">Married, separately</option><option value="head_of_household">Head of household</option></select></label>}
        run={(v) => ask('tax-estimate', { wages: num(v.wages), otherIncome: maybe(v.other) ?? 0, longTermGains: maybe(v.long) ?? 0, shortTermGains: maybe(v.short) ?? 0, deductions: maybe(v.deduct) ?? 0, withholding: maybe(v.held) ?? 0, filing: v.filing })}
        show={(t) => <><p className={s.big}>{money(t.totalTax)} <span>{t.refund ? `about ${money(t.refund, false)} back` : t.owed ? `about ${money(t.owed, false)} still to pay` : 'covered by what was withheld'}</span></p><p>{pct(t.effectiveRate)} of everything you earn. The next dollar of wages is taxed at {pct(t.marginalRate)}.</p>
          <ul className={s.lines}>{t.brackets.filter((b) => b.amount > 0).map((b) => <li key={b.rate}><span>{pct(b.rate)} of {money(b.amount, false)}</span>{money(b.taxOnSlice)}</li>)}{t.ltcgTax > 0 && <li><span>Long-term gains</span>{money(t.ltcgTax)}</li>}</ul>
          <details className={s.basis} open><summary>Assumptions</summary><ul>{t.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></details></>} />
      <Calc<{ a: Later; b?: Later }> desk={desk} title="Will it last?" fields={[['age', 'Age now', 'req'], ['stop', 'Stop work at', 'req'], ['have', 'Saved so far', undefined, worth.invested ? `${Math.round(worth.invested)} invested` : undefined], ['add', 'Add each year'], ['ret', 'Growth % a year', 'req'], ['vol', 'How much it rises and falls a year, %', 'req', 'About 15 for a stock fund'], ['spend', 'Spend each year after you stop', 'req'], ['stop2', 'Compare: stop work at'], ['add2', 'Compare: add each year']]}
        run={async (v) => { const base = plan(v), a = await ask<Later>('retirement-monte-carlo', base); return { a, b: v.stop2 || v.add2 ? await ask<Later>('retirement-monte-carlo', { ...base, retireAge: maybe(v.stop2) ?? base.retireAge, annualContribution: maybe(v.add2) ?? base.annualContribution }) : undefined }; }}
        show={({ a, b }) => <>{[a, b].map((r, i) => r && <div key={i}><p className={s.big}>{pct(r.successProbability, 0)} <span>of {r.paths.toLocaleString('en-US')} possible futures last to {r.assumptions.livesTo}{b ? `, stopping at ${r.assumptions.retireAge} and adding ${money(r.assumptions.annualContribution, false)}` : ''}</span></p><p>In the middle one {money(r.medianFinalBalance, false)} is left; in a poor one, {money(r.p10Final, false)}; in a good one, {money(r.p90Final, false)}.{r.shortfallYear ? ` When it runs out, that is usually around year ${r.shortfallYear}.` : ''}</p></div>)}<p className={s.hint}>Each future grows by the rate and swing you typed, at random. It leaves out tax, inflation and pensions, so type growth and spending in today’s money. Not a promise or financial advice.</p></>} />
      <DebtCalc desk={desk} />
      <Calc<Grow> desk={desk} title="Savings growth" fields={[['start', 'Start with', 'req'], ['rate', 'Rate % a year', 'req'], ['years', 'Years', 'req'], ['add', 'Add a month']]}
        run={(v) => ask('compoundInterest', { principal: num(v.start), annualRate: num(v.rate, 'rate') / 100, years: num(v.years, 'years'), monthlyContribution: maybe(v.add) ?? 0 })}
        show={(g) => <><p className={s.big}>{money(g.finalBalance)} <span>after {plural(g.years, 'year')}</span></p><p>{money(g.totalContributed)} is yours, {money(g.totalInterest)} is growth at a steady {g.annualRate}, added monthly.</p></>} />
      <ScoreLog desk={desk} />
      <Exchange desk={desk} />
      <section className={s.calc}><h2>Ask about your numbers</h2>
        <form className={s.form} onSubmit={send(desk.act, async (v) => { setAnswer('Thinking…'); try { setAnswer((await ask<{ answer: string }>('assistant-ask', { question: v.question })).answer); } catch (e) { setAnswer(''); throw e; } return ''; }, () => undefined)}><label>Question<input name="question" required maxLength={500} placeholder="What did I spend most on this month?" /></label><button type="submit" className={s.quiet} disabled={desk.busy}>Ask</button></form>
        {answer && <p className={s.prose} role="status">{answer}</p>}<p className={s.hint}>This uses AI and sends your totals, budgets, bills and goals with the question. Nothing else on this page does.</p></section>
    </div>
  );
}
