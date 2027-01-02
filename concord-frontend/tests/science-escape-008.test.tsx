// §6-flagged fixer-authored gate for FIX-science-008 (B6).
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({
    data: {
      ok: true,
      result: {
        entries: [
          {
            id: 'n1',
            experimentId: null,
            title: 'Entry one',
            body: 'Observed.',
            attachments: [],
            tags: [],
            createdAt: '2026-12-06T00:00:00Z',
            updatedAt: '2026-12-06T00:00:00Z',
          },
        ],
      },
    },
  })),
}));
vi.mock('@/components/science/ScienceWorkbench', () => ({
  RunButton: ({ children, onClick }: { children: React.ReactNode; onClick: () => void }) => (
    <button type="button" onClick={onClick}>{children}</button>
  ),
}));

import { ArtifactsPanel } from '@/components/science/ArtifactsPanel';
import { ScienceNotebook } from '@/components/science/ScienceNotebook';

describe('FIX-science-008 Escape closes science editors', () => {
  it('New Experiment modal is a dialog and Escape closes it, returning focus', () => {
    render(<ArtifactsPanel artifactType="Experiment" />);
    const opener = screen.getByRole('button', { name: /New Experiment/i });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole('dialog', { name: /New Experiment/i })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('the empty list and the status filter read in sentence case', () => {
    render(<ArtifactsPanel artifactType="Experiment" />);
    expect(screen.getByText('No experiments yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Add experiment/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Any status' })).toBeTruthy();
  });

  it('Notebook entry editor closes on Escape', async () => {
    render(<ScienceNotebook />);
    fireEvent.click(await screen.findByRole('button', { name: /Entry one/i }));
    expect(screen.getByText('Edit Entry')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('Edit Entry')).toBeNull();
    expect(screen.getByText('Lab Notebook')).toBeTruthy();
  });
});
