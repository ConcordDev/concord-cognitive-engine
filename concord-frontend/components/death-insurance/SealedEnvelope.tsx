'use client';

/**
 * The Sealed Envelope: what the people you leave behind will need, and letters that
 * stay locked until then. Nothing is sold or priced here. The older pact, premium and
 * payout panels in this folder stay unmounted.
 */
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useCallback, useEffect, useRef, useState } from 'react';
import PlanRoom from './envelope/PlanRoom';
import PeopleRoom from './envelope/PeopleRoom';
import PapersRoom from './envelope/PapersRoom';
import LettersRoom from './envelope/LettersRoom';
import ReviewRoom from './envelope/ReviewRoom';
import OthersRoom from './envelope/OthersRoom';
import { envelopeFonts } from './envelope/fonts';
import { day, run, type Act, type Data, type Room } from './envelope/kit';
import css from './envelope/envelope.module.css';

export type { Room } from './envelope/kit';
export const ROOMS: [Room, string][] = [['plan', 'Plan'], ['people', 'Beneficiaries'], ['documents', 'Documents'], ['wishes', 'Wishes'], ['review', 'Keepers and review'], ['others', 'Kept for others']];
const PAGES = { plan: PlanRoom, people: PeopleRoom, documents: PapersRoom, wishes: LettersRoom, review: ReviewRoom, others: OthersRoom };

export default function SealedEnvelope({ room = 'plan', onRoomChange }: { room?: Room; onRoomChange?: (r: Room) => void }) {
  const [w, setW] = useState<Data | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0), working = useRef(false);

  const load = useCallback(async () => { const mine = ++turn.current, next = await run('get'); if (mine === turn.current) { setW(next); setFailed(null); } }, []);
  const begin = useCallback(() => { setFailed(null); load().catch((e: Error) => setFailed(e.message)); }, [load]);
  useEffect(() => { load().catch((e: Error) => setFailed(e.message)); }, [load]);
  // A keeper may have answered, or spoken, while this page was in the background.
  useEffect(() => { const back = () => { if (document.visibilityState === 'visible' && !working.current) load().catch(() => {}); }; document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back); }, [load]);
  useEffect(() => { if (!said || said.bad) return; const t = setTimeout(() => setSaid(null), 7000); return () => clearTimeout(t); }, [said]);
  const act: Act = useCallback(async (fn, words) => {
    if (working.current) return false;
    working.current = true; setBusy(true); setSaid(null);
    try { const next = await fn(); turn.current++; setW(next); if (words) setSaid({ text: words }); return true; }
    catch (e) { setSaid({ text: e instanceof Error ? e.message : 'That did not work. Try again.', bad: true }); return false; }
    finally { working.current = false; setBusy(false); }
  }, []);
  const go = useCallback((r: Room) => { setSaid(null); onRoomChange?.(r); }, [onRoomChange]);

  if (!w) return <div className={`${css.page} ${envelopeFonts}`}>{failed ? <UnlessVisitor because={failed}><div className={css.blank} role="alert"><p>Your envelope would not open. {failed}</p><button type="button" className={css.main} onClick={begin}>Try again</button></div></UnlessVisitor> : <p className={css.blank} role="status">Opening your envelope</p>}</div>;
  const Page = PAGES[room], e = w.envelope, c = e.claim, asks = w.others.filter((o) => o.keeper?.status === 'asked' || (o.claim && !o.opened && !o.youSaidSo && o.claim.status === 'asking') || o.claim?.status === 'checking' || o.letters.some((l) => !l.read)).length;
  return (
    <div className={`${css.page} ${envelopeFonts}`} aria-busy={busy}>
      <header className={css.head}><nav aria-label="Rooms">{ROOMS.map(([id, word]) => <button key={id} type="button" aria-current={room === id ? 'page' : undefined} onClick={() => go(id)}>{word}{id === 'others' && asks > 0 && <small>{asks}</small>}</button>)}</nav></header>
      <div className={css.floor}>
        {c && <section className={css.alarm} role="alert" aria-label="Your keepers have spoken"><div><h2>{c.status === 'opened' ? 'Your envelope is open' : `${c.by} told Concord that you have died`}</h2><p>{c.status === 'opened' ? 'Your keepers and the people you wrote to can read it. Pressing this closes it again.' : c.status === 'waiting' ? `Your envelope opens on ${day(c.opensAt!)} unless you press this.` : c.status === 'checking' ? 'Your account was used, so it did not open. Pressing this ends it.' : 'Another keeper still has to agree. Pressing this ends it now.'}</p>{c.note && <blockquote>{c.note}</blockquote>}</div><button type="button" className={css.main} disabled={busy} onClick={() => act(() => run('im-here'), 'Good to have you here. Your envelope is sealed.')}>I am here</button></section>}
        {said && <p className={css.said} role={said.bad ? 'alert' : 'status'}>{said.text}</p>}
        {room === 'plan' && asks > 0 && <button type="button" className={css.next} onClick={() => go('others')}>{asks === 1 ? 'Someone’s envelope needs you' : `${asks} people’s envelopes need you`}</button>}
        {room === 'plan' && !c && e.next && <button type="button" className={css.next} onClick={() => go(e.next!.room)}>{e.next.text}</button>}
        <Page w={w} act={act} busy={busy} go={go} />
        <p className={css.base}>This is a record for the people you trust. It is not a will, an insurance policy or legal advice, and nothing here is sold.</p>
      </div>
    </div>
  );
}
