/**
 * Offline Queue — Typed Action Queue with Sync Indicator
 *
 * Actions taken offline get queued in IndexedDB and flush in order
 * when connection restores. Conflicts resolved by timestamp.
 *
 * Only non-money content actions are queueable. Payments always require an
 * online, server-authoritative checkout path.
 */

import { getDB, getNormalizedTimestamp, isOnline, onOnlineStatusChange } from './db';
import { checkAndEvict } from './storage-manager';

// ── Types ─────────────────────────────────────────────────

export type QueuedActionType =
  | `dtu:${string}`
  | 'chat:send'
  | `social:${string}`
  | 'profile:update'
  | `feed:${string}`;

export interface QueuedAction {
  id: string;
  actionType: QueuedActionType;
  endpoint: string;    // API endpoint to call when online
  method: 'POST' | 'PUT' | 'DELETE';
  payload: unknown;
  createdAt: string;
  status: 'pending' | 'syncing' | 'failed' | 'quarantined';
  attempts: number;
  lastError?: string;
}

export interface QueueStatus {
  pending: number;
  syncing: number;
  failed: number;
  quarantined: number;
  conflicted: number;
  total: number;
  oldestPending?: string;
}

// ── Queue Operations ──────────────────────────────────────

export function isQueueableActionType(actionType: string): actionType is QueuedActionType {
  return actionType.startsWith('dtu:')
    || actionType === 'chat:send'
    || actionType.startsWith('social:')
    || actionType === 'profile:update'
    || actionType.startsWith('feed:');
}

/** Add an action to the offline queue */
export async function queueAction(
  actionType: QueuedActionType,
  endpoint: string,
  method: 'POST' | 'PUT' | 'DELETE',
  payload: unknown
): Promise<string> {
  if (actionType === ('market:purchase' as string)) {
    throw new Error('Purchases need a connection');
  }
  if (!isQueueableActionType(actionType)) {
    throw new Error(`${actionType} is not available offline`);
  }

  const db = getDB();
  const id = `oq_${globalThis.crypto.randomUUID()}`;

  await db.pendingActions.add({
    id,
    type: method === 'DELETE' ? 'delete' : method === 'PUT' ? 'update' : 'create',
    entity: actionType.split(':')[0] as 'dtu' | 'chat' | 'social' | 'profile' | 'feed',
    payload: { actionType, endpoint, method, payload },
    timestamp: getNormalizedTimestamp(),
    attempts: 0,
  });

  // Check storage after write
  await checkAndEvict();

  return id;
}

/** Get queue status summary */
export async function getQueueStatus(): Promise<QueueStatus> {
  const db = getDB();
  const all = await db.pendingActions.toArray();

  const pending = all.filter(a => !a.quarantined && !a.conflict && a.attempts === 0).length;
  const syncing = 0; // tracked in-memory during flush
  const failed = all.filter(a => !a.quarantined && !a.conflict && a.attempts > 0).length;
  const quarantined = all.filter(a => a.quarantined).length;
  const conflicted = all.filter(a => a.conflict).length;
  const oldest = all
    .filter(a => !a.quarantined && !a.conflict)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))[0];

  return {
    pending,
    syncing,
    failed,
    quarantined,
    conflicted,
    total: all.length,
    oldestPending: oldest?.timestamp,
  };
}

// ── Queue Flush ───────────────────────────────────────────

let _flushing = false;
const _flushListeners: Array<(status: QueueStatus) => void> = [];

export function onQueueChange(listener: (status: QueueStatus) => void): () => void {
  _flushListeners.push(listener);
  return () => {
    const idx = _flushListeners.indexOf(listener);
    if (idx >= 0) _flushListeners.splice(idx, 1);
  };
}

async function notifyListeners() {
  const status = await getQueueStatus();
  _flushListeners.forEach(l => l(status));
}

/**
 * Flush all pending actions to the server.
 * Processes in order (oldest first). Stops on auth errors.
 */
export async function flushQueue(): Promise<{ synced: number; failed: number; conflicted: number }> {
  if (_flushing || !isOnline()) return { synced: 0, failed: 0, conflicted: 0 };
  _flushing = true;

  const db = getDB();
  let synced = 0;
  let failed = 0;
  let conflicted = 0;

  try {
    const actions = await db.pendingActions
      .orderBy('timestamp')
      .filter(a => !a.quarantined && !a.conflict)
      .toArray();

    for (const action of actions) {
      const detail = action.payload as {
        actionType: string;
        endpoint: string;
        method: string;
        payload: unknown;
      };

      try {
        if (detail.actionType === 'market:purchase') {
          await db.pendingActions.update(action.id, {
            quarantined: true,
            lastError: 'Purchases need a connection',
          });
          failed++;
          await notifyListeners();
          continue;
        }
        if (!isQueueableActionType(detail.actionType)) {
          await db.pendingActions.update(action.id, {
            quarantined: true,
            lastError: `${detail.actionType} is not available offline`,
          });
          failed++;
          await notifyListeners();
          continue;
        }

        const res = await fetch(detail.endpoint, {
          method: detail.method,
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': action.id,
          },
          credentials: 'include',
          body: detail.method !== 'DELETE' ? JSON.stringify(detail.payload) : undefined,
        });

        if (res.ok || res.status === 201 || res.status === 204) {
          await db.pendingActions.delete(action.id);
          synced++;
        } else if (res.status === 401 || res.status === 403) {
          // Auth error — stop flushing, user needs to re-login
          console.warn('[OfflineQueue] Auth error, stopping flush');
          break;
        } else if (res.status === 409) {
          let serverVersion: unknown = null;
          try { serverVersion = await res.json(); } catch { /* response may be empty */ }
          await db.conflicts.add({
            id: `conflict_${globalThis.crypto.randomUUID()}`,
            entityType: action.entity,
            entityId: action.id,
            localVersion: detail.payload,
            serverVersion,
            resolution: 'pending',
            createdAt: getNormalizedTimestamp(),
          });
          await db.pendingActions.update(action.id, {
            conflict: true,
            lastError: 'conflict',
          });
          conflicted++;
          failed++;
        } else {
          // Other error — increment attempts
          const newAttempts = action.attempts + 1;
          await db.pendingActions.update(action.id, {
            attempts: newAttempts,
            quarantined: newAttempts >= 5,
            lastError: `HTTP ${res.status}`,
          });
          failed++;
        }
      } catch {
        // Network error — stop flushing
        failed++;
        break;
      }

      await notifyListeners();
    }
  } finally {
    _flushing = false;
    await notifyListeners();
  }

  return { synced, failed, conflicted };
}

// ── Auto-Flush on Reconnect ──────────────────────────────

let _autoFlushCleanup: (() => void) | null = null;

/** Start auto-flushing when connection is restored */
export function startAutoFlush(): void {
  if (_autoFlushCleanup) return;

  _autoFlushCleanup = onOnlineStatusChange(async (online) => {
    if (online) {
      console.debug('[OfflineQueue] Online — flushing queue...');
      const result = await flushQueue();
      console.debug(`[OfflineQueue] Flushed: ${result.synced} synced, ${result.failed} failed, ${result.conflicted} conflicts`);
    }
  });
}

/** Stop auto-flush */
export function stopAutoFlush(): void {
  _autoFlushCleanup?.();
  _autoFlushCleanup = null;
}
