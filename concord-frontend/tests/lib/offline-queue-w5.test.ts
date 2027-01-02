import { beforeEach, describe, expect, it, vi } from 'vitest';

const added: Array<Record<string, unknown>> = [];
const pendingRows: Array<Record<string, unknown>> = [];
const updates = vi.fn();
const deletes = vi.fn();
const conflictRecords = vi.fn();
let online = true;

vi.mock('@/lib/offline/db', () => ({
  getDB: () => ({
    pendingActions: {
      add: vi.fn(async (row) => { added.push(row); pendingRows.push(row); }),
      toArray: vi.fn(async () => pendingRows),
      orderBy: vi.fn(() => ({
        filter: vi.fn((predicate) => ({
          toArray: vi.fn(async () => pendingRows.filter(predicate)),
        })),
      })),
      update: updates,
      delete: deletes,
    },
    conflicts: { add: vi.fn(async (row) => { conflictRecords(row); }) },
  }),
  getNormalizedTimestamp: () => '2027-01-02T12:00:00.000Z',
  isOnline: () => online,
  onOnlineStatusChange: vi.fn(),
}));

vi.mock('@/lib/offline/storage-manager', () => ({ checkAndEvict: vi.fn() }));

import { flushQueue, getQueueStatus, queueAction } from '@/lib/offline/offline-queue';

beforeEach(() => {
  added.length = 0;
  pendingRows.length = 0;
  updates.mockReset();
  updates.mockImplementation(async (id, patch) => {
    const row = pendingRows.find((candidate) => candidate.id === id);
    if (row) Object.assign(row, patch);
  });
  deletes.mockReset();
  conflictRecords.mockReset();
  online = true;
  vi.stubGlobal('fetch', vi.fn());
});

describe('W5 offline queue safety', () => {
  it('allows only non-money action families and refuses purchases exactly', async () => {
    await expect(queueAction('market:purchase' as never, '/api/market/purchase', 'POST', { item: 1 }))
      .rejects.toThrow('Purchases need a connection');
    await expect(queueAction('market:list' as never, '/api/market/list', 'POST', { title: 'x' }))
      .rejects.toThrow(/not available offline/);

    for (const action of ['dtu:sync', 'chat:send', 'social:anything', 'profile:update', 'feed:refresh']) {
      await queueAction(action as never, '/api/lens/run', 'POST', { action });
    }
    expect(added).toHaveLength(5);
  });

  it('replays each queue ID as the Idempotency-Key header', async () => {
    const id = await queueAction('dtu:create', '/api/lens/run', 'POST', { title: 'offline' });
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));

    const result = await flushQueue();

    expect(result).toMatchObject({ synced: 1, failed: 0 });
    expect(fetch).toHaveBeenCalledWith('/api/lens/run', expect.objectContaining({
      headers: expect.objectContaining({
        'Content-Type': 'application/json',
        'Idempotency-Key': id,
      }),
    }));
    expect(deletes).toHaveBeenCalledWith(id);
  });

  it('surfaces HTTP 409 as a conflict and keeps the queued action', async () => {
    const id = await queueAction('dtu:update', '/api/lens/run', 'POST', { id: 'dtu-1' });
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({
      serverVersion: { id: 'dtu-1', title: 'newer' },
    }), { status: 409, headers: { 'Content-Type': 'application/json' } }));

    const result = await flushQueue();
    const status = await getQueueStatus();

    expect(result).toMatchObject({ synced: 0, failed: 1, conflicted: 1 });
    expect(deletes).not.toHaveBeenCalledWith(id);
    expect(updates).toHaveBeenCalledWith(id, expect.objectContaining({ conflict: true }));
    expect(conflictRecords).toHaveBeenCalledWith(expect.objectContaining({ resolution: 'pending' }));
    expect(status.conflicted).toBe(1);
  });
});
