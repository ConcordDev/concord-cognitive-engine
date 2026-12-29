/** Undo/redo stack for editor operations. Keeps at least 50 steps. */

export const HISTORY_LIMIT = 100;
/** Same-key pushes inside this window coalesce into one undo step. */
export const COALESCE_WINDOW_MS = 1000;

export class EditHistory<T> {
  private past: T[] = [];
  private future: T[] = [];
  private current: T;
  private lastCoalesceKey: string | null = null;
  private lastCoalesceAt = 0;

  constructor(initial: T) {
    this.current = initial;
  }

  get state(): T {
    return this.current;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoDepth(): number {
    return this.past.length;
  }

  /**
   * Record a completed operation. Clears the redo branch. A drag (colour
   * picker, slider) fires many pushes with the same coalesceKey; those
   * replace the current state instead of flooding the undo stack, so one
   * drag is one undo step.
   */
  push(next: T, opts: { coalesceKey?: string; now?: number } = {}): T {
    const now = opts.now ?? Date.now();
    if (
      opts.coalesceKey
      && opts.coalesceKey === this.lastCoalesceKey
      && now - this.lastCoalesceAt <= COALESCE_WINDOW_MS
    ) {
      this.current = next;
      this.lastCoalesceAt = now;
      return this.current;
    }
    this.past.push(this.current);
    if (this.past.length > HISTORY_LIMIT) this.past.shift();
    this.current = next;
    this.future = [];
    this.lastCoalesceKey = opts.coalesceKey ?? null;
    this.lastCoalesceAt = now;
    return this.current;
  }

  /** Transient state during a stroke; stacks untouched, no undo entry. */
  replaceCurrent(next: T): T {
    this.current = next;
    return this.current;
  }

  undo(): T {
    const prev = this.past.pop();
    if (prev === undefined) return this.current;
    this.future.push(this.current);
    this.current = prev;
    this.lastCoalesceKey = null;
    return this.current;
  }

  redo(): T {
    const next = this.future.pop();
    if (next === undefined) return this.current;
    this.past.push(this.current);
    this.current = next;
    this.lastCoalesceKey = null;
    return this.current;
  }
}
