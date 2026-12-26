/** Managing a house you own: open it, rename, share, lock, furnish and release it, and turn a building on your land into one. */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ runs: [] as [string, unknown][], refuse: '' }));
vi.mock('@/lib/api/client', () => ({
  lensRun: async (domain: string, name: string, input?: unknown) => {
    h.runs.push([`${domain}.${name}`, input]);
    if (h.refuse === `${domain}.${name}`) return { data: { ok: false, error: 'Not yours to change.' } };
    if (name === 'list_for_user') {
      return { data: { ok: true, result: { claims: [{ id: 'lc1', world_id: 'tunya', anchor_x: 0, anchor_z: 0, radius_m: 25, status: 'active', owner_user_id: 'u1' }] } } };
    }
    return { data: { ok: true, result: { ok: true } } };
  },
}));
import { MineHousesPanel } from '@/components/housing/MineHousesPanel';

const house = { id: 'h1', name: 'Mill House', building_id: 'wb9', visibility: 'private', allow_live_visits: 0, last_decorated_at: 0 };
const room = { id: 'r1', room_type: 'bedroom', name: 'Loft', width: 4, depth: 5, height: 3, floor: 1, lock_tier: 0, lock_state: 'open', furniture: [], furniture_layout: [{ itemId: 'lamp', x: 1, y: 0, z: 2, rot: 90 }] };
let posts: [string, Record<string, unknown>][];
let answers: Record<string, unknown>;

beforeEach(() => {
  h.runs.length = 0; h.refuse = ''; posts = []; answers = {};
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'POST') posts.push([url, JSON.parse(init.body || '{}')]);
    const body = answers[url] ?? (
      url === '/api/housing/mine' ? { ok: true, houses: [house] }
        : url === '/api/housing/h1' ? { ok: true, house: { ...house, rooms: [room] } }
          : url.endsWith('/buildings') ? { ok: true, buildings: [{ id: 'wb1', world_id: 'tunya', name: 'Cottage', x: 3, z: 4 }, { id: 'wb2', world_id: 'tunya', name: 'Far Barn', x: 300, z: 4 }] }
            : { ok: true });
    return { ok: true, status: 200, json: async () => body };
  });
});
afterEach(() => vi.unstubAllGlobals());

async function open() {
  const onFlash = vi.fn();
  render(<MineHousesPanel flash={null} onFlash={onFlash} />);
  fireEvent.click(await screen.findByText('Mill House'));
  await screen.findByRole('heading', { name: 'Mill House' });
  return onFlash;
}

describe('MineHousesPanel: managing a house', () => {
  it('sharing, live visits, locks and furniture each send their change', async () => {
    const onFlash = await open();
    fireEvent.click(screen.getByRole('button', { name: 'friends' }));
    await waitFor(() => expect(onFlash).toHaveBeenCalledWith('ok', 'Visibility set to friends.'));
    fireEvent.click(screen.getByRole('button', { name: 'live off' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    await waitFor(() => expect(onFlash).toHaveBeenCalledWith('ok', 'Lock tier 3.'));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(posts).toHaveLength(4));
    expect(posts).toEqual([
      ['/api/housing/h1/visibility', { visibility: 'friends' }],
      ['/api/housing/h1/visibility', { allowLiveVisits: true }],
      ['/api/housing/h1/lock', { roomId: 'r1', lockTier: 3 }],
      ['/api/housing/h1/furniture/remove', { roomId: 'r1', itemId: 'lamp' }],
    ]);
  });

  it('a refused lock says why', async () => {
    answers['/api/housing/h1/lock'] = { ok: false, error: 'That lock needs a smith.' };
    const onFlash = await open();
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    await waitFor(() => expect(onFlash).toHaveBeenCalledWith('err', 'That lock needs a smith.'));
  });

  it('renames, and releases only after a second press', async () => {
    const onFlash = await open();
    fireEvent.change(screen.getByLabelText('Name for Mill House'), { target: { value: 'Old Mill' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(h.runs).toContainEqual(['housing.rename', { houseId: 'h1', name: 'Old Mill' }]));
    fireEvent.click(screen.getByRole('button', { name: 'Release house Mill House' }));
    expect(h.runs.some(([n]) => n === 'housing.unclaim')).toBe(false);
    h.refuse = 'housing.unclaim';
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm release house Mill House' }));
    await waitFor(() => expect(onFlash).toHaveBeenCalledWith('err', 'Not yours to change.'));
    expect(screen.getByRole('heading', { name: 'Mill House' })).toBeTruthy();
  });

  it('turns a building inside your plot into a house, and leaves out the ones outside it', async () => {
    const onFlash = vi.fn();
    render(<MineHousesPanel flash={null} onFlash={onFlash} />);
    await screen.findByText('Mill House');
    fireEvent.click(screen.getByTestId('housing-claim-toggle'));
    const list = await screen.findByTestId('housing-claim-buildings');
    await waitFor(() => expect(list.textContent).toContain('Cottage'));
    expect(list.textContent).not.toContain('Far Barn');
    fireEvent.change(screen.getByPlaceholderText('House name (optional)'), { target: { value: 'Brook' } });
    fireEvent.click(list.querySelector('button')!);
    await waitFor(() => expect(posts).toEqual([['/api/housing/claim', { landClaimId: 'lc1', buildingId: 'wb1', name: 'Brook' }]]));
    expect(onFlash).toHaveBeenCalledWith('ok', 'Claimed "Brook".');
  });

  it('a plot needs both numbers before it is claimed', async () => {
    render(<MineHousesPanel flash={null} onFlash={() => {}} />);
    await screen.findByText('Mill House');
    fireEvent.click(screen.getByTestId('housing-claim-toggle'));
    fireEvent.click(await screen.findByRole('button', { name: 'Claim plot' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the plot x and z');
    fireEvent.change(screen.getByLabelText('Anchor x'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Anchor z'), { target: { value: '-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Claim plot' }));
    await waitFor(() => expect(h.runs).toContainEqual(['land_claims.claim', { worldId: 'tunya', x: 10, z: -20, radiusM: 25 }]));
  });

  it('a list that fails to load says why and can be retried', async () => {
    answers['/api/housing/mine'] = { ok: false, error: 'Housing is resting.' };
    render(<MineHousesPanel flash={null} onFlash={() => {}} />);
    expect(await screen.findByText(/Housing is resting/)).toBeTruthy();
    delete answers['/api/housing/mine'];
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(await screen.findByText('Mill House')).toBeTruthy();
  });
});
