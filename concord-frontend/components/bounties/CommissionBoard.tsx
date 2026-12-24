'use client';

/**
 * The Commission Board: pin up work you need, pick up work you can do.
 * Rewards are not open, so nothing here shows, holds or moves money. The older
 * reward, payout, leaderboard and staking panels in this folder stay unmounted.
 */
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useCallback, useEffect, useRef, useState } from 'react';
import BoardRoom from './board/BoardRoom';
import Notice from './board/Notice';
import PostRoom from './board/PostRoom';
import { DisputesRoom, FinishedRoom, MilestonesRoom, MineRoom } from './board/Lists';
import { boardFonts } from './board/fonts';
import { live, run, type Act, type BoardData, type Draft, type Room } from './board/kit';
import css from './board/board.module.css';

export type { Room } from './board/kit';
export const ROOMS: [Room, string][] = [['board', 'Board'], ['mine', 'My commissions'], ['milestones', 'Milestones'], ['disputes', 'Disputes'], ['finished', 'Finished'], ['post', 'Post a commission']];
const PAGES = { board: BoardRoom, mine: MineRoom, milestones: MilestonesRoom, disputes: DisputesRoom, finished: FinishedRoom, post: PostRoom };

export default function CommissionBoard({ room = 'board', onRoomChange, start }: { room?: Room; onRoomChange?: (r: Room) => void; start?: string | null }) {
  const [w, setW] = useState<BoardData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<string | null>(start || null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const turn = useRef(0), working = useRef(false), page = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const next = await run<BoardData>('board-state');
    if (mine === turn.current) { setW(next); setFailed(null); }
  }, []);
  const begin = useCallback(() => { setFailed(null); load().catch((e: Error) => setFailed(e.message)); }, [load]);
  useEffect(() => { begin(); }, [begin]);
  // A notification pressed while the board is already open points it at another commission.
  const [from, setFrom] = useState(start);
  if (start !== from) { setFrom(start); if (start) setAt(start); }
  // Other people move these cards too: read again when the person comes back to the page.
  useEffect(() => { const back = () => { if (document.visibilityState === 'visible' && !working.current) load().catch(() => {}); }; document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back); }, [load]);
  useEffect(() => { if (!said || said.bad) return; const t = setTimeout(() => setSaid(null), 7000); return () => clearTimeout(t); }, [said]);
  const act: Act = useCallback(async (fn) => {
    if (working.current) return false;
    working.current = true; setBusy(true); setSaid(null);
    try { const text = await fn(); await load(); if (text) setSaid({ text }); return true; }
    catch (e) { setSaid({ text: e instanceof Error ? e.message : 'That did not work. Try again.', bad: true }); load().catch(() => {}); return false; }
    finally { working.current = false; setBusy(false); }
  }, [load]);
  const open = useCallback((id: string | null) => { setAt(id); if (id && window.matchMedia?.('(max-width: 900px)').matches) page.current?.scrollIntoView?.({ block: 'start' }); }, []);
  const go = useCallback((r: Room) => { setSaid(null); setAt(null); setDraft(null); onRoomChange?.(r); }, [onRoomChange]);
  const post = useCallback((d: Draft) => { go('post'); setDraft(d); }, [go]);

  if (!w) return <div className={`${css.board} ${boardFonts}`}>{failed ? <UnlessVisitor because={failed}><div className={css.blank} role="alert"><p>The board would not open. {failed}</p><button type="button" className={css.main} onClick={begin}>Try again</button></div></UnlessVisitor> : <p className={css.blank} role="status">Opening the board</p>}</div>;
  const Page = PAGES[room], chosen = at ? w.commissions.find((c) => c.id === at) : undefined;
  const fights = w.commissions.filter((c) => c.disputed).length, mine = w.commissions.filter((c) => c.role && live(c)).length;
  const count: Partial<Record<Room, number>> = { mine, disputes: fights };
  // A new notice is shown once it is up: posting opens it, and the form steps aside.
  const showing = room === 'post' && chosen ? 'mine' : room, View = room === 'post' && chosen ? MineRoom : Page;
  return (
    <div ref={page} className={`${css.board} ${boardFonts}`} aria-busy={busy}>
      <header className={css.head}>
        <nav aria-label="Rooms">{ROOMS.map(([id, word]) => <button key={id} type="button" data-post={id === 'post' || undefined} aria-current={showing === id ? 'page' : undefined} onClick={() => go(id)}>{word}{count[id] ? <small>{count[id]}</small> : null}</button>)}</nav>
      </header>
      <div className={css.floor}>
        {said && <p className={css.said} role={said.bad ? 'alert' : 'status'}>{said.text}</p>}
        {w.next && w.next.id !== at && <button type="button" className={css.todo} onClick={() => open(w.next!.id)}>{w.next.label}</button>}
        {at && !chosen && <p className={css.said} role="status">That commission is not on the board any more.</p>}
        <div className={css.split} data-open={chosen ? true : undefined}>
          <div className={css.stack}><View key={`${showing}${draft?.title || ''}`} w={w} act={act} busy={busy} open={open} at={at} go={go} post={post} draft={draft} /></div>
          {chosen && <Notice key={chosen.id} c={chosen} w={w} act={act} busy={busy} close={() => setAt(null)} post={post} />}
        </div>
        <p className={css.base}>Rewards are not open yet, so nothing is paid or held through Concord.</p>
      </div>
    </div>
  );
}
