'use client';

/**
 * Delete safety for the Docs lens (S1, Review 2 finding F1 — the
 * `unconfirmed-destructive` class): every Docs delete used to execute
 * instantly — no confirmation, no undo, no receipt.
 *
 * This registry is the undo window. A confirmed delete does NOT call
 * its macro immediately: it registers here, the caller hides the item
 * at once (the pending key drives the lists' filters), and the real
 * commit runs only when the window (DELETE_UNDO_WINDOW_MS) lapses.
 * Undo inside the window cancels the commit outright — the item was
 * never deleted server-side, so "recoverable" is literal, not a
 * restore-from-backup promise. The receipt state drives the toast
 * (DeleteSafety.tsx): pending (with Undo), done (announced), or
 * error (the macro's refusal, verbatim, with the item restored).
 *
 * The registry is module-level (the docsSession pattern), so its
 * timers survive component unmounts and tab switches inside the
 * lens. Leaving is a commit, not a cancel (FIX-manufacturing-008,
 * ported to this store): the lists already show the item gone the
 * moment the delete is confirmed, so a reload or navigation inside
 * the window must not silently resurrect it. When the page is
 * hidden or unloaded (visibilitychange / pagehide) every pending
 * commit flushes immediately — the undo window is a grace period
 * while you stay, never a delay you have to outwait.
 *
 * A flush alone cannot survive a hard reload: it starts an ordinary
 * async commit, and the reload can tear the page down before that
 * commit lands. So a delete that carries a replay descriptor also
 * persists its intent (key, label, macro action, params) in
 * localStorage at confirm time. The intent is removed only when the
 * commit is known to have landed or been refused, or when the user
 * undoes. If the page dies first, the next Docs mount replays the
 * persisted intent through the executor the owning surface
 * registers, and the item stays gone. Undo still wins: it removes
 * the persisted intent with the pending entry.
 */

export const DELETE_UNDO_WINDOW_MS = 8000;

export type DeleteReceipt =
  | { phase: 'pending'; key: string; label: string }
  | { phase: 'done'; key: string; label: string }
  | { phase: 'error'; key: string; label: string; message: string };

export interface DeleteSafetySnapshot {
  pendingKeys: readonly string[];
  receipt: DeleteReceipt | null;
}

/** A serializable delete intent that can be replayed after a reload. */
export interface DeleteReplayIntent {
  key: string;
  label: string;
  action: string;
  params: Record<string, unknown>;
  createdAt: number;
}

export type DeleteReplayExecutor = (intent: DeleteReplayIntent) => Promise<void>;

/** Thrown by a replay executor when the server refused the delete. */
export class DeleteReplayRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeleteReplayRefused';
  }
}

interface PendingEntry {
  key: string;
  label: string;
  commit: () => Promise<void>;
  timer: ReturnType<typeof setTimeout> | null;
  replay?: DeleteReplayIntent;
  fromPersisted?: boolean;
  committing?: boolean;
}

const STORAGE_KEY = 'concord.docs.pendingDeletes.v1';

const pending = new Map<string, PendingEntry>();
const persisted = new Map<string, DeleteReplayIntent>();
const replayExecutors = new Map<string, DeleteReplayExecutor>();
let receipt: DeleteReceipt | null = null;
let receiptTimer: ReturnType<typeof setTimeout> | null = null;
let snapshot: DeleteSafetySnapshot = { pendingKeys: [], receipt: null };
const listeners = new Set<() => void>();

function emit(): void {
  snapshot = { pendingKeys: [...pending.keys()], receipt };
  for (const l of listeners) l();
}

function setReceipt(next: DeleteReceipt | null, ttlMs: number | null): void {
  receipt = next;
  if (receiptTimer) { clearTimeout(receiptTimer); receiptTimer = null; }
  if (next && ttlMs) {
    receiptTimer = setTimeout(() => { receipt = null; emit(); }, ttlMs);
  }
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function isReplayIntent(value: unknown): value is DeleteReplayIntent {
  if (!value || typeof value !== 'object') return false;
  const o = value as Record<string, unknown>;
  return typeof o.key === 'string'
    && typeof o.label === 'string'
    && typeof o.action === 'string'
    && !!o.params && typeof o.params === 'object' && !Array.isArray(o.params);
}

function readPersistedIntents(): DeleteReplayIntent[] {
  const s = storage();
  if (!s) return [];
  try {
    const raw = s.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isReplayIntent);
  } catch {
    return [];
  }
}

function writePersistedIntents(): void {
  const s = storage();
  if (!s) return;
  try {
    if (persisted.size === 0) s.removeItem(STORAGE_KEY);
    else s.setItem(STORAGE_KEY, JSON.stringify([...persisted.values()]));
  } catch {
    // Storage can be unavailable (private mode, quota); the in-memory
    // flush still applies for this page life.
  }
}

function persistIntent(intent: DeleteReplayIntent): void {
  persisted.set(intent.key, intent);
  writePersistedIntents();
}

function removePersistedIntent(key: string): void {
  if (persisted.delete(key)) writePersistedIntents();
}

function replayCommit(intent: DeleteReplayIntent): () => Promise<void> {
  return async () => {
    const executor = replayExecutors.get(intent.action);
    if (!executor) {
      const err = new Error('Delete replay executor unavailable');
      err.name = 'DeleteReplayUnavailable';
      throw err;
    }
    await executor(intent);
  };
}

function ensurePersistedEntry(intent: DeleteReplayIntent): PendingEntry {
  let entry = pending.get(intent.key);
  if (!entry) {
    entry = {
      key: intent.key,
      label: intent.label,
      commit: replayCommit(intent),
      timer: null,
      replay: intent,
      fromPersisted: true,
    };
    pending.set(intent.key, entry);
  } else {
    entry.replay = intent;
  }
  return entry;
}

function scheduleReplay(intent: DeleteReplayIntent): void {
  const entry = ensurePersistedEntry(intent);
  if (entry.committing || !replayExecutors.has(intent.action)) return;
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => { void commitPending(intent.key); }, 0);
}

/**
 * Load persisted delete intents into the pending registry. Their keys
 * hide the items immediately; each intent replays as soon as the
 * surface that owns its action registers an executor.
 */
export function loadPersistedDeletes(): void {
  installFlushHooks();
  for (const intent of readPersistedIntents()) {
    persisted.set(intent.key, intent);
    ensurePersistedEntry(intent);
  }
  emit();
  for (const intent of persisted.values()) scheduleReplay(intent);
}

/**
 * Register the replay executor for one docs delete action (the
 * owning surface runs the macro and refreshes its list). Returns an
 * unregister function. Registration replays any persisted intents
 * for the action left by a previous page life.
 */
export function registerDeleteReplayExecutor(
  action: string,
  executor: DeleteReplayExecutor,
): () => void {
  replayExecutors.set(action, executor);
  loadPersistedDeletes();
  return () => {
    if (replayExecutors.get(action) === executor) replayExecutors.delete(action);
  };
}

/**
 * Commit every pending delete now. Fired when the page is being hidden
 * or unloaded, so leaving inside the undo window completes the deletes
 * the UI has already presented as happening (FIX-manufacturing-008).
 * A persisted intent whose executor is not mounted yet stays pending
 * for replay instead of being dropped.
 */
export function flushPendingDeletes(): void {
  for (const key of [...pending.keys()]) {
    const entry = pending.get(key);
    if (!entry) continue;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    if (entry.fromPersisted && entry.replay && !replayExecutors.has(entry.replay.action)) continue;
    void commitPending(key);
  }
}

let flushHooksInstalled = false;
function installFlushHooks(): void {
  if (flushHooksInstalled || typeof window === 'undefined' || typeof document === 'undefined') return;
  flushHooksInstalled = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingDeletes();
  });
  window.addEventListener('pagehide', flushPendingDeletes);
}

/** Register a confirmed delete. The commit runs after the undo window. */
export function requestDelete(input: {
  key: string;
  label: string;
  commit: () => Promise<void>;
  replay?: { action: string; params: Record<string, unknown> };
}): void {
  installFlushHooks();
  const existing = pending.get(input.key);
  if (existing?.timer) clearTimeout(existing.timer);
  const replay: DeleteReplayIntent | undefined = input.replay
    ? { key: input.key, label: input.label, action: input.replay.action, params: input.replay.params, createdAt: Date.now() }
    : undefined;
  if (replay) persistIntent(replay);
  const timer = setTimeout(() => { void commitPending(input.key); }, DELETE_UNDO_WINDOW_MS);
  pending.set(input.key, { key: input.key, label: input.label, commit: input.commit, timer, replay });
  setReceipt({ phase: 'pending', key: input.key, label: input.label }, null);
  emit();
}

/** Cancel a pending delete inside its window. The item was never deleted. */
export function undoDelete(key: string): void {
  const entry = pending.get(key);
  if (!entry) return;
  if (entry.timer) clearTimeout(entry.timer);
  pending.delete(key);
  removePersistedIntent(key);
  if (receipt?.key === key) setReceipt(null, null);
  emit();
}

async function commitPending(key: string): Promise<void> {
  const entry = pending.get(key);
  if (!entry || entry.committing) return;
  entry.committing = true;
  if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
  try {
    await entry.commit();
    pending.delete(key);
    removePersistedIntent(key);
    setReceipt({ phase: 'done', key, label: entry.label }, 4000);
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (entry.fromPersisted && name !== 'DeleteReplayRefused') {
      // A replay that failed transiently (or found no executor yet)
      // keeps its persisted intent: the next mount retries it rather
      // than resurrecting an item the user already deleted.
      entry.committing = false;
      entry.timer = null;
      if (name !== 'DeleteReplayUnavailable') {
        setReceipt({
          phase: 'error', key, label: entry.label,
          message: err instanceof Error ? err.message : String(err),
        }, 6000);
      }
      emit();
      return;
    }
    pending.delete(key);
    removePersistedIntent(key);
    setReceipt({
      phase: 'error', key, label: entry.label,
      message: err instanceof Error ? err.message : String(err),
    }, 6000);
  }
  emit();
}

export function isDeletePending(key: string): boolean {
  return pending.has(key);
}

export function subscribeDeleteSafety(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getDeleteSafetySnapshot(): DeleteSafetySnapshot {
  return snapshot;
}

/** Test-only: clear every pending commit and the receipt. */
export function resetDeleteSafetyForTests(options?: { keepPersisted?: boolean }): void {
  for (const e of pending.values()) if (e.timer) clearTimeout(e.timer);
  pending.clear();
  replayExecutors.clear();
  persisted.clear();
  if (!options?.keepPersisted) writePersistedIntents();
  if (receiptTimer) { clearTimeout(receiptTimer); receiptTimer = null; }
  receipt = null;
  emit();
}

if (typeof window !== 'undefined') loadPersistedDeletes();
