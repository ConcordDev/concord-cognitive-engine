/**
 * chat-queue — follow-up asks sent while Kay is busy.
 *
 * The old queue was a single ref slot: a second queued ask overwrote the
 * first, and the drain call went through a stale `busy=true` closure, so it
 * re-queued itself and never ran. This module is the queue as data: asks
 * append (never replace), drain FIFO through the caller's latest executor,
 * and can be cancelled by id with the cancelled ask handed back so the UI
 * can say so. Pure and pinned by tests/conkay-queue-health-viewport.test.ts.
 */

export interface QueuedAsk<TChip = unknown> {
  id: string;
  /** What the queue banner / log shows for this ask. */
  label: string;
  kind: 'send' | 'chip' | 'dtu';
  /** kind 'send': the text to run. */
  text?: string;
  /** kind 'send': the user message already in the log, marked queued. */
  msgId?: string;
  /** kind 'chip': the chip to run when its turn comes. */
  chip?: TChip;
  /** kind 'dtu': the DTU to open. */
  dtuId?: string;
  title?: string;
}

/** Append an ask. A queued ask is never overwritten by a later one. */
export function enqueueAsk<T>(queue: Array<QueuedAsk<T>>, ask: QueuedAsk<T>): Array<QueuedAsk<T>> {
  return [...queue, ask];
}

/** Remove one ask by id, returning it so the caller can announce the cancel. */
export function cancelAsk<T>(
  queue: Array<QueuedAsk<T>>,
  id: string,
): { queue: Array<QueuedAsk<T>>; cancelled: QueuedAsk<T> | null } {
  const cancelled = queue.find((q) => q.id === id) ?? null;
  return { queue: cancelled ? queue.filter((q) => q.id !== id) : queue, cancelled };
}

const clip = (s: string, n = 48) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The visible queue line: count first, then what is waiting, in order. */
export function queueLabel<T>(queue: Array<QueuedAsk<T>>): string {
  if (!queue.length) return '';
  const items = queue.map((q, i) => `${i + 1}. “${clip(q.label)}”`).join(' · ');
  return `Queued (${queue.length}) — runs next: ${items}`;
}

/**
 * Drain the queue FIFO. `take` removes and returns the head (or null when
 * empty); asks enqueued while draining are picked up in the same drain, so
 * a rapid edit typed during a queued run is not left behind. An executor
 * failure does not strand the rest of the queue: it is reported via
 * `onError` and draining continues.
 */
export async function drainAsks<T>(
  take: () => QueuedAsk<T> | null,
  execute: (ask: QueuedAsk<T>) => Promise<void>,
  onError?: (ask: QueuedAsk<T>, error: unknown) => void,
): Promise<number> {
  let ran = 0;
  for (;;) {
    const ask = take();
    if (!ask) return ran;
    try {
      await execute(ask);
    } catch (e) {
      onError?.(ask, e);
    }
    ran += 1;
  }
}
