import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lensRun } from '@/lib/api/client';
import { localDay } from '@/lib/recent-lenses';

/** One record on a thread, as the app that owns it describes it. */
export interface ThreadNode {
  ref: string; kind: string; app: string; name: string; from: string | null; title: string; status: string; href: string;
  state: 'live' | 'done' | 'off'; who?: string; amount?: number; warning?: string | null;
}
export interface StepField {
  name: string; label: string; type: 'select' | 'text' | 'date' | 'hour' | 'money'; required?: boolean; max?: number;
  value?: string | number | null; options?: { value: string | number; label: string }[];
  /** The field to fill in when none of the options fits. */
  other?: string;
  otherLabel?: string;
  /** Not asked while another field has this value: no length for an all-day booking. */
  unless?: Record<string, string>;
}
export interface ThreadStep {
  id: string; on: string; app: string; label: string; makes: string | null; ready: boolean; why: string | null; fields: StepField[];
  /** Only a person may take it. */
  ask: boolean;
  undo: boolean;
  /** It changes more than the app it starts in. */
  across: boolean;
  /** One of the ways out of the record on screen, listed under "Send to…". */
  send?: boolean;
}
/** One step of a saved button. `asks`: it stops there for the person, and `always` when that isn't theirs to turn off. */
export interface RoutineStep { step: string; app: string; label: string; asks: boolean; always: boolean; state?: 'done' | 'next' | 'later' | 'off' }
export interface Routine { id: string; name: string; why: string | null; begun: boolean; steps: RoutineStep[] }
export interface RoutineDraft { name: string; from: string; steps: RoutineStep[] }
/** An app the record on screen can go to: the step that takes it there, or what is there already. */
export interface Destination { app: string; name: string; as: string; step?: string; open?: { ref: string; href: string; title: string } }
export interface Thread {
  /** The record on screen, which is where "Send to…" starts. */
  here: string;
  ref: string; title: string; who: string; nodes: ThreadNode[]; steps: ThreadStep[]; send: Destination[];
  /** Records left off because one of these led to more than twenty. */
  hidden: number;
  others: { ref: string; title: string; who?: string; status: string; href: string }[];
  /** Where two records no longer agree, and the steps that would settle it. */
  disagree: { id: string; between: string[]; says: string; fixes: string[] }[];
  next: string | null;
  undo: { id: string; label: string; at: string; by: 'person' | 'agent' } | null;
  /** Steps saved as one button: those that work here, the steps taken here that could become one, and the last one's way back. */
  routines?: { ready: Routine[]; keep: RoutineDraft | null; undo: { id: string; name: string; count: number } | null };
}
export interface Moving { ref: string; title: string; who: string; says: string; next: string | null; disagrees: boolean; apps: { ref: string; app: string; name: string }[] }
export interface Taken { said: string; made: string | null; thread: Thread; stopped?: { label: string; message: string } }
/** How far a saved button got. `waiting` is the step the person has to press before it carries on. */
export interface Ran { said: string; did: number; finished: boolean; thread: Thread; stopped?: { label: string; message: string }; waiting?: ThreadStep & { because: string }; missed?: string[] }

/** Run one thread action, or throw with the plain reason it was refused. Times are in this browser's zone. */
export async function threadAct<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { data } = await lensRun({ domain: 'handoff', action, input: { ...input, tz, today: localDay() }, inlineError: true });
  if (!data?.ok || !data.result) throw new Error((data as { message?: string })?.message || 'That did not work. Try again.');
  return data.result as T;
}

/** The thread a record is on. `stamp` changes when the app on screen has changed the record itself. */
export function useThread(ref: string | null, stamp = '') {
  const client = useQueryClient();
  const key = ['thread', ref, stamp];
  const read = useQuery({
    queryKey: key, enabled: !!ref, retry: 1, staleTime: 10_000, refetchOnWindowFocus: true,
    // Another record's thread must not stand in for this one while it loads.
    placeholderData: (before, was) => (was?.queryKey[1] === ref ? before : undefined),
    queryFn: async () => (await threadAct<{ thread: Thread }>('thread', { ref })).thread,
  });
  /** Show what an action left, everywhere this thread is on screen. */
  const settle = (thread: Thread | null) => {
    if (thread) client.setQueryData(key, thread);
    void client.invalidateQueries({ queryKey: ['threads-moving'] });
    void client.invalidateQueries({ queryKey: ['home-today'] });
    void client.invalidateQueries({ queryKey: ['thread'], predicate: (q) => q.queryKey[1] !== ref });
  };
  return { ...read, settle };
}

export interface FoundWork { ref: string; app: string; name: string; title: string; who: string; status: string; href: string }
const NOTHING = { found: [] as FoundWork[], looking: false, failed: false };

/** This person's own records with these words in them, once they stop typing. */
export function useFoundWork(text: string, on: boolean) {
  const [state, setState] = useState(NOTHING);
  const words = on ? text.trim() : '';
  useEffect(() => {
    let current = true;
    setState(words.length < 2 ? NOTHING : { ...NOTHING, looking: true });
    if (words.length < 2) return;
    const wait = setTimeout(() => {
      threadAct<{ found: FoundWork[] }>('find', { text: words })
        .then(({ found }) => current && setState({ ...NOTHING, found }), () => current && setState({ ...NOTHING, failed: true }));
    }, 180);
    return () => { current = false; clearTimeout(wait); };
  }, [words]);
  return state;
}
