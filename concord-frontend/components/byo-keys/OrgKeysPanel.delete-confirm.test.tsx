/// <reference types="@testing-library/jest-dom/vitest" />
// FIX-byo-keys-004 (confirm leg): org group delete/leave fired on a single
// click with no confirmation — the ticket's expected is "Delete/leave with
// confirm". Pins:
//   1. First click on 'delete group' does NOT call org_key_delete; it arms
//      ('confirm delete' + the consequence notice).
//   2. Second click ('confirm delete') calls org_key_delete once.
//   3. Same two-step for a member's 'leave' -> org_key_leave.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { OrgKeysPanel } from './OrgKeysPanel';

function orgsResult(myRole: string) {
  return {
    data: {
      ok: true,
      result: {
        orgs: [{
          orgId: 'org_test1', label: 'Eng team', provider: 'anthropic', slot: null,
          myRole, isOwner: myRole === 'owner', memberCount: 2, createdAt: 1700000000,
          members: [{ memberId: 'u1', role: myRole, label: 'Alice' }],
        }],
      },
      error: null,
    },
  };
}

describe('OrgKeysPanel delete/leave confirmation (FIX-byo-keys-004)', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('delete requires a second, confirming click', async () => {
    lensRunMock.mockResolvedValue(orgsResult('owner'));
    render(<OrgKeysPanel />);
    const btn = await screen.findByRole('button', { name: 'delete group' });
    fireEvent.click(btn);
    expect(lensRunMock.mock.calls.filter((c) => c[1] === 'org_key_delete')).toHaveLength(0);
    expect(await screen.findByRole('button', { name: 'confirm delete' })).toBeInTheDocument();
    expect(screen.getByText(/Deleting removes this group for every member/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'confirm delete' }));
    await waitFor(() => expect(lensRunMock.mock.calls.filter((c) => c[1] === 'org_key_delete')).toHaveLength(1));
  });

  it('leave requires a second, confirming click', async () => {
    lensRunMock.mockResolvedValue(orgsResult('user'));
    render(<OrgKeysPanel />);
    const btn = await screen.findByRole('button', { name: 'leave' });
    fireEvent.click(btn);
    expect(lensRunMock.mock.calls.filter((c) => c[1] === 'org_key_leave')).toHaveLength(0);
    expect(await screen.findByRole('button', { name: 'confirm leave' })).toBeInTheDocument();
    expect(screen.getByText(/Leaving removes your access to this shared key/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'confirm leave' }));
    await waitFor(() => expect(lensRunMock.mock.calls.filter((c) => c[1] === 'org_key_leave')).toHaveLength(1));
  });
});
