'use client';

/** What a home costs a month, on one set of loan numbers used for every home. */
import { useEffect, useRef, useState } from 'react';
import { Field, run, type Home, type Loan, type Monthly } from './kit';
import css from './window.module.css';

export const PARTS: [keyof Monthly, string][] = [['loan', 'Loan'], ['tax', 'Property tax'], ['insurance', 'Home insurance'], ['mortgageInsurance', 'Mortgage insurance'], ['fees', 'Building fees']];

export function CostBar({ m, scale }: { m: Monthly; scale?: number }) {
  const all = scale || m.total;
  return <div className={css.bar} aria-hidden>{PARTS.map(([k]) => { const v = m[k] as number; return v > 0 ? <i key={k} data-part={k} style={{ width: `${(v / all) * 100}%` }} /> : null; })}</div>;
}

const FIELDS: [keyof Loan, string, string, number][] = [['downPercent', 'Deposit, % of the price', '20', 100], ['rate', 'Interest rate, %', '6.5', 30], ['termYears', 'Years to repay', '30', 50], ['insurance', 'Home insurance a year', 'From a quote', 1e7], ['pmiRatePct', 'Mortgage insurance, % a year', 'If your lender asks', 10]];
const words = (l: Loan) => Object.fromEntries(FIELDS.map(([k]) => [k, l[k] == null ? '' : String(l[k])])) as Record<keyof Loan, string>;

/** Saves shortly after typing stops, so every figure on the page follows. */
export function LoanForm({ loan, reload }: { loan: Loan; reload: () => Promise<void> }) {
  const [typed, setTyped] = useState(() => words(loan));
  const [bad, setBad] = useState('');
  const wait = useRef<ReturnType<typeof setTimeout> | null>(null);
  const turn = useRef(0);
  useEffect(() => () => { if (wait.current) clearTimeout(wait.current); }, []);
  const change = (k: keyof Loan, v: string) => {
    const next = { ...typed, [k]: v };
    setTyped(next);
    if (wait.current) clearTimeout(wait.current);
    const mine = ++turn.current;
    wait.current = setTimeout(() => {
      run('loan-save', next).then(reload).then(() => { if (mine === turn.current) setBad(''); }).catch((e: Error) => { if (mine === turn.current) setBad(e.message); });
    }, 350);
  };
  return (
    <div className={css.loan}>
      {FIELDS.map(([k, label, hint, max]) => <Field key={k} label={label}><input type="number" inputMode="decimal" min={0} max={max} step="any" placeholder={hint} value={typed[k]} onChange={(e) => change(k, e.target.value)} /></Field>)}
      {bad && <p className={css.bad} role="alert">{bad}</p>}
    </div>
  );
}

export default function Costs({ home, loan, money, reload, edit }: { home: Home; loan: Loan; money: (n: number | null) => string; reload: () => Promise<void>; edit: () => void }) {
  const m = home.monthly;
  return (
    <div className={css.costs}>
      <div>
        {m ? (
          <>
            <p className={css.total}><b>{money(m.total)}</b> a month{m.notCounted.length > 0 && `, before ${m.notCounted.join(' and ')}`}</p>
            <CostBar m={m} />
            <dl className={css.parts}>{PARTS.filter(([k]) => (m[k] as number) > 0).map(([k, word]) => <div key={k}><dt><i data-part={k} aria-hidden />{word}</dt><dd>{money(m[k] as number)}</dd></div>)}</dl>
            <p className={css.note}>Deposit {money(m.deposit)}, borrowing {money(m.borrowed)}. Interest over the whole loan comes to {money(m.interestOverTerm)}.</p>
            {m.notCounted.length > 0 && <p className={css.warn}>Not counted yet: {m.notCounted.join(', ')}. {m.notCounted.some((x) => x === 'property tax' || x === 'building fees') && <button type="button" className={css.link} onClick={edit}>Add to this home</button>}</p>}
          </>
        ) : home.price ? <p className={css.hint}>Type an interest rate to see what this home costs a month.</p>
          : <p className={css.hint}>This home has no asking price yet. <button type="button" className={css.link} onClick={edit}>Add the price</button></p>}
      </div>
      <div>
        <LoanForm loan={loan} reload={reload} />
        <p className={css.note}>These numbers are used for every home. They are yours, not an offer from a lender.</p>
      </div>
    </div>
  );
}
