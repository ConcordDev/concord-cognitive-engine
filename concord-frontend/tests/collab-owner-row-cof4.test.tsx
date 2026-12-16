/**
 * CO-F4 — member rows rendered no username (Review 5, Pair 3 Draw 5,
 * 2026-12-03): the owner row on every room rendered "· owner" with
 * the name blank. The server's owner card (presentDocOwner — the
 * same shape the documents' getPermissions returns and
 * CollabDocWorkspace reads correctly) names the field
 * ownerDisplayName; RoomSharingPanel typed it as displayName, read
 * undefined, and rendered the blank. The pre-existing room-sharing
 * suite mocked the wished-for shape, which is how the defect
 * survived a green suite — its fixture is corrected to the real
 * shape alongside this pin.
 *
 * This pin drives the panel with the server's REAL room-members
 * payload: the owner row must show the resolved name, and when the
 * server can only offer its neutral label, the row shows that label
 * — never a blank, never the raw id. On the pre-cure panel both
 * cases render the blank.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { RoomSharingPanel } from '@/components/collab/RoomSharingPanel';

let ownerFixture: { ownerDisplayName: string; isOwner: boolean } = { ownerDisplayName: 'Tester', isOwner: true };

beforeEach(() => {
  ownerFixture = { ownerDisplayName: 'Tester', isOwner: true };
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_domain: string, action: string) => {
    if (action === 'room-members') {
      return Promise.resolve({
        data: {
          ok: true,
          result: {
            roomId: 'r1',
            owner: ownerFixture,
            members: [{ userId: 'user_member', displayName: 'Member', tier: 'comment', status: 'accepted', isMine: false }],
            myTier: 'edit',
            isOwner: true,
            memberCount: 1,
          },
        },
      });
    }
    if (action === 'room-presence-state') {
      return Promise.resolve({ data: { ok: true, result: { presence: [], online: 0 } } });
    }
    if (action === 'room-comment-list') {
      return Promise.resolve({ data: { ok: true, result: { comments: [], total: 0 } } });
    }
    return Promise.resolve({ data: { ok: true, result: null } });
  });
});
afterEach(() => { cleanup(); });

describe('CO-F4 — the owner row names the owner', () => {
  it('renders the resolved owner name from the server-shaped payload', async () => {
    const { getByTestId } = render(<RoomSharingPanel roomId="r1" />);
    const list = await waitFor(() => getByTestId('cb-room-members'));
    expect(list.textContent).toContain('Tester');
    expect(list.textContent).toContain('· owner');
    expect(list.textContent).toContain('Member');
  });

  it('an unresolved owner still renders the neutral label, never a blank', async () => {
    ownerFixture = { ownerDisplayName: 'Owner', isOwner: false };
    const { getByTestId } = render(<RoomSharingPanel roomId="r1" />);
    const list = await waitFor(() => getByTestId('cb-room-members'));
    expect(list.textContent).toContain('Owner · owner');
  });
});
