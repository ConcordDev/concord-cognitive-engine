// FIX-trades-002 pin: deleting a Workbench (domain-store) job must call the
// job-delete macro — not the artifact-store remove(), which answered
// 'not found' for a job the Jobs list just showed. Deleting an artifact-store
// job (created in this panel's editor) must still go through remove().
// Pristine control: handleDelete passed only the id to remove(), so the
// domain-row test fails (job-delete never called; remove called with the
// domain id) and the artifact-row test still passes.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// vi.mock factories are hoisted above these declarations, so the mocks live
// in vi.hoisted() and the test reads them from there.
const { removeMock, lensRunMock } = vi.hoisted(() => ({
  removeMock: vi.fn(async () => {}),
  lensRunMock: vi.fn(async () => ({
    data: {
      ok: true,
      result: {
        jobs: [
          {
            id: 'job-1',
            number: 'JOB-00001',
            customerName: 'Acme',
            description: 'Fix sink',
            status: 'on-site',
            scheduledFor: null,
          },
        ],
      },
    },
  })),
}));

const artifactJob = {
  id: 'art-1',
  title: 'JOB-00000 Artifact job',
  createdAt: '',
  updatedAt: '',
  version: 1,
  meta: { tags: [], status: 'quoted', visibility: 'private' },
  data: {
    name: 'JOB-00000 Artifact job',
    type: 'Job',
    status: 'quoted',
    description: 'Artifact job',
    client: 'Acme',
    address: '',
    phone: '',
    value: 0,
    startDate: '',
    endDate: '',
    notes: '',
  },
};

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [artifactJob],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: removeMock,
  }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: vi.fn() }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => vi.fn() }));
vi.mock('@/lib/api/client', () => ({
  apiHelpers: {},
  lensRun: lensRunMock,
}));

import ProjectDeskPanel from '@/components/trades/ProjectDeskPanel';

beforeEach(() => {
  removeMock.mockClear();
  lensRunMock.mockClear();
});

// displayItems renders artifact items first, then merged domain jobs, so the
// Delete buttons come back in that order: [artifact row, domain row].
async function confirmDeleteAt(index: number) {
  render(<ProjectDeskPanel />);
  expect(await screen.findByText(/JOB-00001/)).toBeTruthy();
  expect(await screen.findByText(/JOB-00000/)).toBeTruthy();
  const deleteButtons = screen.getAllByLabelText('Delete job');
  expect(deleteButtons).toHaveLength(2);
  fireEvent.click(deleteButtons[index]);
  fireEvent.click(screen.getByLabelText('Confirm delete'));
}

describe('FIX-trades-002 job delete routing', () => {
  it('deletes a domain-store job through the job-delete macro', async () => {
    await confirmDeleteAt(1);
    await waitFor(() =>
      expect(lensRunMock).toHaveBeenCalledWith('trades', 'job-delete', { id: 'job-1' }),
    );
    expect(removeMock).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText(/JOB-00001/)).toBeNull());
    expect(screen.queryByText(/JOB-00000/)).not.toBeNull();
  });

  it('deletes an artifact-store job through remove()', async () => {
    await confirmDeleteAt(0);
    await waitFor(() => expect(removeMock).toHaveBeenCalledWith('art-1'));
    expect(lensRunMock).not.toHaveBeenCalledWith('trades', 'job-delete', expect.anything());
  });
});
