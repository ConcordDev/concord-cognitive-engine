'use client';

/**
 * One app, one board: how a redesigned app reads its records, saves a change and lets a
 * visitor try it. Events, Travel and Restaurant each grew their own copy of this, and the
 * copies did not agree on what happens to a second press or a late answer.
 *
 * The server owns the board. A save sends one action, then the board is read again, so
 * nothing is on screen that the server did not say. In the sample the server replays the
 * visitor's own steps on a made-up board (server/lib/app-sample.js) and keeps nothing.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { useGuest } from '@/lib/guest';

export type Saved = Record<string, unknown> & { note?: string };
/** Saves something, reads the board again, then says what happened. Null means it did not save. */
export type Act = (action: string, input?: Record<string, unknown> & { onRefuse?: (m: string) => void }, said?: string) => Promise<Saved | null>;
export type Run = <T = Saved>(action: string, input?: Record<string, unknown>) => Promise<T>;

/** The person's own date, not the server's. */
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };

/** Calls the app's own actions. A refusal is thrown in the server's words. */
export const appRun = (domain: string): Run => async <T,>(action: string, input: Record<string, unknown> = {}) => {
  const r = await lensRun({ domain, action, input: { today: today(), tz: zone(), ...input }, inlineError: true });
  const d = r.data as { ok?: boolean; error?: string; message?: string; result?: T } | undefined;
  if (!d?.ok) throw new Error(d?.message || d?.error || 'That did not save. Try again.');
  return d.result as T;
};

export function download(name: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export interface BoardPlan<B> {
  run: Run;
  /** What the app calls itself in "Saved, but … would not refresh." */
  name: string;
  /** The action that reads the board, and the one that replays a visitor's steps. */
  read: string; sample: string;
  /** The input that names the record in hand, e.g. "tripId", and where the board keeps its id. */
  idKey: string; idOf: (b: B) => string | null | undefined;
  /** The id of the record a save has just made, if it made one. */
  made?: (saved: Saved, action: string) => string | undefined;
  /** Whether an action takes the record in hand away. */
  gone?: (action: string) => boolean;
  /** Steps that can share a place in the sample, such as trying one colour after another. */
  together?: (action: string) => boolean;
  /** Read again when the person comes back to the page, for boards other people change. */
  watch?: boolean;
}

/** `plan` is a constant kept outside the component. `start` is the record to open first. */
export function useAppBoard<B>(plan: BoardPlan<B>, start: string | null = null) {
  const guest = useGuest();
  const [look, setLook] = useState(false);
  const sample = guest || look;
  const [id, setHand] = useState(start);
  const [b, setB] = useState<B | null>(null);
  const [failed, setFailed] = useState('');
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [stamp, setStamp] = useState(0);
  // Read when an answer lands, not when it was asked for.
  const hand = useRef(start), mode = useRef(sample), turn = useRef(0), shown = useRef<{ sample: boolean; at: string | null } | null>(null);
  const steps = useRef<{ action: string; input: Record<string, unknown> }[]>([]);
  const line = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef(new Map<string, Promise<Saved | null>>());
  useEffect(() => { mode.current = sample; }, [sample]);

  const show = useCallback((next: B, at: string | null) => { setB(next); setFailed(''); shown.current = { sample, at }; }, [sample]);
  const choose = useCallback((to: string | null) => { hand.current = to; setHand(to); }, []);
  const load = useCallback(async (at: string | null = hand.current) => {
    const mine = ++turn.current;
    const next = sample ? (await plan.run<{ board: B }>(plan.sample, { steps: steps.current, [plan.idKey]: at })).board : await plan.run<B>(plan.read, { [plan.idKey]: at });
    if (mine === turn.current) show(next, at);
    return next;
  }, [plan, sample, show]);
  const retry = useCallback(() => { setFailed(''); load().catch((e: Error) => setFailed(e.message)); }, [load]);
  // A save has already put the record it made on screen, so that one isn't read twice.
  useEffect(() => { if (shown.current?.sample !== sample || shown.current.at !== id) retry(); }, [retry, sample, id]);
  useEffect(() => {
    if (!plan.watch || sample) return;
    const again = () => { if (document.visibilityState === 'visible') void load().catch(() => {}); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [plan, load, sample]);

  const act: Act = useCallback((action, given = {}, text) => {
    const { onRefuse, ...input } = given;
    // The same press twice is one press. A different one waits its turn and is never dropped.
    const key = JSON.stringify([action, input]), same = waiting.current.get(key);
    if (same) return same;
    const work = async () => {
      if (mode.current !== sample) { waiting.current.delete(key); return null; }
      setBusy(true); setSaid(null);
      let got: Saved | null = null;
      try {
        // Undefined: the same record stays in hand. Null: it is gone.
        const after = (r: Saved) => (plan.gone?.(action) ? null : plan.made?.(r, action));
        if (sample) {
          const last = steps.current.at(-1), joins = plan.together?.(action) && last?.action === action && last.input[plan.idKey] === input[plan.idKey];
          const next = joins && last ? [...steps.current.slice(0, -1), { action, input: { ...last.input, ...input } }] : [...steps.current, { action, input }];
          const s = await plan.run<{ board: B; result: Saved }>(plan.sample, { steps: next, [plan.idKey]: hand.current });
          if (mode.current !== sample) return null;
          steps.current = next; turn.current++; got = s.result;
          const now = after(got);
          if (now === undefined) show(s.board, hand.current);
          else { if (now === plan.idOf(s.board)) show(s.board, now); else await load(now); choose(now); }
        } else {
          got = await plan.run<Saved>(action, input);
          const now = after(got);
          await load(now === undefined ? hand.current : now);
          if (now !== undefined) choose(now);
        }
        const note = (text ?? got?.note ?? '').trim();
        if (note) setSaid({ text: note });
        setStamp((n) => n + 1);
        return got;
      } catch (e) {
        const m = (e as Error).message;
        if (!got && onRefuse) onRefuse(m);
        else setSaid({ text: got ? `Saved, but ${plan.name} would not refresh. Reload to see it.` : m, bad: true });
        return got;
      } finally { waiting.current.delete(key); setBusy(false); }
    };
    const mine = waiting.current.size ? line.current.then(work, work) : work();
    line.current = mine; waiting.current.set(key, mine);
    return mine;
  }, [plan, sample, load, show, choose]);

  /** Into the sample and back out again. Nothing carries over either way. */
  const swap = useCallback((on: boolean) => {
    steps.current = []; mode.current = guest || on; shown.current = null; turn.current++;
    setSaid(null); setB(null); choose(null); setLook(on);
  }, [choose, guest]);
  const say = useCallback((text: string, bad?: boolean) => setSaid({ text, bad }), []);
  const hush = useCallback(() => setSaid(null), []);
  return { b, id, choose, guest, sample, swap, act, busy, stamp, said, say, hush, failed, retry, load };
}
