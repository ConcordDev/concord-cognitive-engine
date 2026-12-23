'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ask, today, type Account, type Ahead, type Bill, type BillDay, type Envelopes, type Goal, type Holdings, type Ledger, type Look, type Prefs, type Snapshot, type Subs, type Worth } from './data';

export interface Books {
  accounts: Account[]; worth: Worth; env: Envelopes; bills: Bill[]; calendar: BillDay[]; billsMonthly: number; goals: Goal[]; held: Holdings; ledger: Ledger;
  points: Snapshot[]; subs: Subs; ahead: Ahead; looks: Look[]; prefs: Prefs;
  /** Receipts that arrived with the latest look, so they can slide in. */
  fresh: string[];
}
/** Does one thing, reloads, and says how it went. Resolves true only when the server said yes. */
export type Act = (fn: () => Promise<string>) => Promise<boolean>;
export type Desk = ReturnType<typeof useDesk>;
export type Ready = Omit<Desk, 'books'> & { books: Books };

export function useDesk() {
  const [books, setBooks] = useState<Books | null>(null);
  const [failure, setFailure] = useState('');
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [month, setMonthState] = useState(() => today().slice(0, 7));
  const shown = useRef(month), once = useRef(false), known = useRef(new Set<string>()), turn = useRef(0);

  const load = useCallback(async () => {
    const m = shown.current, mine = ++turn.current;
    try {
      const [a, env, b, g, held, ledger, h, subs, ahead, l] = await Promise.all([
        ask<{ accounts: Account[]; worth: Worth }>('accounts-list'), ask<Envelopes>('envelopes-list', { month: m }), ask<{ bills: Bill[]; calendar: BillDay[]; monthlyTotal: number }>('bills-list', { month: m }),
        ask<{ goals: Goal[] }>('goals-list'), ask<Holdings>('holdings-list'), ask<Ledger>('transactions-list', { limit: 500 }), ask<{ snapshots: Snapshot[] }>('net-worth-history', { range: 'ALL' }),
        ask<Subs>('subscriptions-detect'), ask<Ahead>('cashflow-forecast', { horizonDays: 45 }), ask<{ insights: Look[]; preferences: Prefs }>('finance-insights'),
      ]);
      if (mine !== turn.current) return; // a newer look is on its way
      const fresh = once.current ? ledger.transactions.filter((t) => !known.current.has(t.id)).map((t) => t.id) : [];
      known.current = new Set(ledger.transactions.map((t) => t.id));
      setBooks({ fresh, accounts: a.accounts, worth: a.worth, env, bills: b.bills, calendar: b.calendar, billsMonthly: b.monthlyTotal, goals: g.goals, held, ledger, points: h.snapshots, subs, ahead, looks: l.insights, prefs: l.preferences });
      once.current = true; setFailure('');
    } catch (e) {
      if (once.current) throw e; // a refresh that fails leaves what is on screen alone
      setFailure((e as Error).message);
    }
  }, []);
  useEffect(() => { queueMicrotask(() => void load().catch(() => undefined)); }, [load]);
  // Wallet, an agent or another person in the household can add to this: look again when the tab is looked at.
  useEffect(() => {
    const again = () => { if (once.current && document.visibilityState === 'visible') void load().catch(() => undefined); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [load]);

  const act: Act = useCallback(async (fn) => {
    setSaid(null); setBusy(true);
    try {
      let text: string;
      try { text = await fn(); } catch (e) { setSaid({ text: (e as Error).message, bad: true }); return false; }
      try { await load(); if (text) setSaid({ text }); } catch { setSaid({ text: `${text} The page could not refresh; reload to see it.` }); }
      return true;
    } finally { setBusy(false); }
  }, [load]);
  const setMonth = (m: string) => { shown.current = m; setMonthState(m); void load().catch((e: Error) => setSaid({ text: e.message, bad: true })); };
  const retry = () => { setFailure(''); void load(); };
  return { books, failure, retry, said, setSaid, act, busy, load, month, setMonth };
}
