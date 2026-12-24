'use client';
/**
 * The Envelope Desk. Money is off: this keeps records and works out sums.
 * It never pays, transfers, buys or sells, and must not be wired to until the
 * owner opens money. Bank links are read only.
 */
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useLensCommand } from '@/hooks/useLensCommand';
import { today } from './desk/data';
import { deskFonts } from './desk/deskFonts';
import { useDesk, type Ready } from './desk/useDesk';
import { OverviewRoom } from './desk/OverviewRoom';
import { BudgetsRoom } from './desk/BudgetsRoom';
import { BillsRoom } from './desk/BillsRoom';
import { GoalsRoom } from './desk/GoalsRoom';
import { InvestmentsRoom } from './desk/InvestmentsRoom';
import { SubscriptionsRoom } from './desk/SubscriptionsRoom';
import { EstimatesRoom } from './desk/EstimatesRoom';
import { MonthReview } from './desk/MonthReview';
import s from './desk/desk.module.css';

const ROOMS = [['overview', 'Overview'], ['budgets', 'Budgets'], ['bills', 'Bills'], ['goals', 'Goals'], ['investments', 'Investments'], ['subscriptions', 'Subscriptions'], ['estimates', 'Estimates']] as const;
type Room = (typeof ROOMS)[number][0] | 'review';

export default function EnvelopeDesk() {
  const desk = useDesk();
  const [room, setRoom] = useState<Room>('overview');
  const [aim, setAim] = useState<{ id?: string; n: number }>({ n: 0 });
  // A link can open one room, and Back returns to the room before.
  useEffect(() => {
    const read = () => { const q = new URLSearchParams(window.location.search), r = q.get('room') as Room | null; setRoom(r && (r === 'review' || ROOMS.some(([x]) => x === r)) ? r : 'overview'); setAim((a) => ({ id: q.get('id') ?? undefined, n: a.n + 1 })); };
    read(); window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  const go = (to: string, id?: string) => {
    const url = new URL(window.location.href); url.searchParams.set('room', to); if (id) url.searchParams.set('id', id); else url.searchParams.delete('id');
    if (url.href !== window.location.href) window.history.pushState(window.history.state, '', url);
    setRoom(to as Room); setAim((a) => ({ id, n: a.n + 1 })); desk.setSaid(null); if (desk.month !== today().slice(0, 7) && room !== 'review') desk.setMonth(today().slice(0, 7));
  };
  useLensCommand([
    { id: 'desk-review', keys: 'r', description: 'Review this month', category: 'actions', action: () => go('review') },
    ...ROOMS.map(([r, label], i) => ({ id: `desk-${r}`, keys: `${i + 1}`, description: `Go to ${label}`, category: 'navigation' as const, action: () => go(r) })),
  ], { lensId: 'finance' });
  const late = desk.books?.bills.filter((b) => (b.status === 'overdue' || b.status === 'due_today') && !b.autopay && !(b.snoozedUntil && b.snoozedUntil > today())).length ?? 0;
  const ready = desk.books ? (desk as Ready) : null, key = `${room}-${aim.n}`;

  return (
    <div className={`${s.desk} ${deskFonts}`}>
      <nav className={s.rooms} aria-label="Envelope Desk">
        <div>{ROOMS.map(([r, label]) => <button key={r} type="button" aria-current={room === r ? 'page' : undefined} onClick={() => go(r)}>{label}{r === 'bills' && late > 0 && <span className={s.badge} aria-label={`${late} to pay now`}>{late}</span>}</button>)}</div>
        <button type="button" className={s.reviewButton} aria-current={room === 'review' ? 'page' : undefined} onClick={() => go(room === 'review' ? 'overview' : 'review')}>Review this month</button>
      </nav>
      {desk.said && <p className={s.said} data-bad={desk.said.bad || undefined} role={desk.said.bad ? 'alert' : 'status'}><span>{desk.said.text}</span><button type="button" className={s.close} aria-label="Dismiss" onClick={() => desk.setSaid(null)}>×</button></p>}
      <div className={s.room}>
        {!ready ? desk.failure ? <UnlessVisitor because={desk.failure}><div className={s.wait}><p>{desk.failure}</p><button type="button" className={s.quiet} onClick={desk.retry}>Try again</button></div></UnlessVisitor> : <p className={s.wait} role="status">Laying out your desk…</p>
          : room === 'overview' ? <OverviewRoom desk={ready} goTo={go} />
            : room === 'budgets' ? <BudgetsRoom key={key} desk={ready} first={aim.id} />
              : room === 'bills' ? <BillsRoom key={key} desk={ready} first={aim.id} />
                : room === 'goals' ? <GoalsRoom key={key} desk={ready} first={aim.id} />
                  : room === 'investments' ? <InvestmentsRoom desk={ready} />
                    : room === 'subscriptions' ? <SubscriptionsRoom desk={ready} goTo={go} />
                      : room === 'estimates' ? <EstimatesRoom desk={ready} />
                        : <MonthReview desk={ready} goTo={go} close={() => go('overview')} />}
      </div>
      <footer className={s.footer}><p>Estimates only — tax and retirement figures are estimates from your inputs, not financial advice. No money moves here.</p>
        <nav aria-label="Goes with"><Link href="/lenses/calendar">Calendar</Link><Link href="/lenses/wallet">Wallet</Link><Link href="/lenses/accounting">Accounting</Link></nav></footer>
    </div>
  );
}
