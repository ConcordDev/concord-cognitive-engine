/** What the studio asks the server when nobody is signed in. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => [] as unknown[]);
vi.mock('@/lib/api/client', () => ({ api: {}, lensRun: async (...a: unknown[]) => { sent.push(a); return { data: { ok: true, result: { grooves: [], racks: [], items: [] } } }; } }));

import { studio } from '@/components/studio/booth/boothApi';
import { browseMusicLibrary, soundQueue } from '@/lib/daw/studio-api';
import { GUEST_BLOCKED_MESSAGE, setGuestMode } from '@/lib/guest-bridge';

afterEach(() => { setGuestMode(false); sent.length = 0; });

describe('studio reads without an account', () => {
  it('answers what only an account could have, without asking', async () => {
    setGuestMode(true);
    expect(await studio('fx-rack-list')).toEqual({ ok: false, error: GUEST_BLOCKED_MESSAGE });
    expect(await browseMusicLibrary()).toEqual([]);
    await expect(soundQueue('local_1')).rejects.toThrow(GUEST_BLOCKED_MESSAGE);
    expect(sent).toHaveLength(0);
  });

  it('still asks for public lists, and for anything the person does on purpose', async () => {
    setGuestMode(true);
    expect((await studio('groove-list')).ok).toBe(true);
    await studio('fx-rack-save', { name: 'x' });
    expect(sent).toHaveLength(2);
  });

  it('asks as usual when signed in', async () => {
    expect((await studio('fx-rack-list')).ok).toBe(true);
    expect(sent).toHaveLength(1);
  });
});
