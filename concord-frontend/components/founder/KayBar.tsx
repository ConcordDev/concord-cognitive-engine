'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { send } from '@/lib/founder/api';
import { hear } from '@/lib/founder/kay';
import type { Screen, Today, Todo } from '@/lib/founder/types';
import { when } from '@/lib/founder/words';

/** Seconds after which the numbers count as old. The page itself loads new ones every 30. */
const OLD = 75;

/** The Mac app puts this on the page. A browser doesn't have it, so there it's typing only. */
interface MacKay { postMessage: (m: { say?: string; listen?: boolean }) => void }
const macKay = () => (typeof window === 'undefined' ? undefined : (window as unknown as { webkit?: { messageHandlers?: { kay?: MacKay } } }).webkit?.messageHandlers?.kay);

export function KayBar({ today, todos, now, open, reload, refresh }: { today: Today | null; todos: Todo[]; now: number; open: (s: Screen, focus?: string | null) => void; reload: () => Promise<unknown>; refresh: () => Promise<Today | null> }) {
  const [text, setText] = useState('');
  const [said, setSaid] = useState('');
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(!!macKay()), []);
  // Her answer sits over the page, so it clears itself once there's been time to read it.
  useEffect(() => { const t = said ? setTimeout(() => setSaid(''), 20_000) : undefined; return () => clearTimeout(t); }, [said]);

  const answer = useCallback(async (words: string) => {
    // The window may have been shut for hours. Old numbers are loaded again before she says them, or she says how old they are.
    const clockNow = Math.floor(Date.now() / 1000), old = !!today && clockNow - today.at > OLD;
    const fresh = old ? await refresh() : today;
    const h = hear(words, fresh ?? today, todos, old ? clockNow : now);
    let say = h.say;
    if (old && !fresh && !h.add && !h.tick) say = `Concord isn't answering. These are from ${when(today.at, clockNow)}. ${say}`;
    if (h.add || h.tick) {
      const r = h.add ? await send('/todos', { text: h.add }) : await send(`/todos/${h.tick!.id}`, { done: true });
      if (!r.ok) say = r.message;
      await reload();
    }
    if (h.screen) open(h.screen, h.focus);
    setSaid(say);
    macKay()?.postMessage({ say });
  }, [today, todos, now, open, reload, refresh]);

  // The Mac app hears "Hey Kay" and hands the words over as this event.
  const latest = useRef(answer);
  useEffect(() => { latest.current = answer; }, [answer]);
  useEffect(() => {
    const heard = (e: Event) => { const words = (e as CustomEvent<{ text?: string }>).detail?.text; if (words) void latest.current(String(words).slice(0, 500)); };
    window.addEventListener('concord:kay-heard', heard);
    return () => window.removeEventListener('concord:kay-heard', heard);
  }, []);

  return (
    <div className="fd-kay">
      <div aria-live="polite">{said && <p className="fd-said">{said}</p>}</div>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) { void answer(text); setText(''); } }}>
        <input aria-label="Ask Kay" placeholder={mac ? 'Say “Hey Kay”, or type here' : 'Ask Kay, like “client status”'} value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
        {mac && !text
          ? <button type="button" aria-label="Talk to Kay" onClick={() => macKay()?.postMessage({ listen: true })}><svg width="18" height="22" viewBox="0 0 18 22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="6" y="1" width="6" height="11" rx="3" fill="currentColor" /><path d="M2 10a7 7 0 0 0 14 0M9 17v4" /></svg></button>
          : <button type="submit" aria-label="Ask"><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 16V2M3 8l6-6 6 6" /></svg></button>}
      </form>
    </div>
  );
}
