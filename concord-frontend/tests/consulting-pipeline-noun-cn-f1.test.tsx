/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for CN-F1 (Pair 3, Review 5 minor finding): the Pipeline tab's
// empty state rendered "No PipelineItem items yet" — the stored DTU
// type name interpolated straight into user text (and the editor
// title read "New PipelineItem"). Display strings now use the human
// noun ("Pipeline"); the type name still keys the data calls.
//
// Run: ./node_modules/.bin/vitest run tests/consulting-pipeline-noun-cn-f1.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [], total: 0, isLoading: false, isError: false, error: null,
    isSeeding: false, refetch: vi.fn(),
    create: vi.fn(() => Promise.resolve({})),
    update: vi.fn(() => Promise.resolve({})),
    remove: vi.fn(() => Promise.resolve({})),
    createMut: { isPending: false }, updateMut: { isPending: false }, deleteMut: { isPending: false },
  }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({
    data: { ok: true, result: { engagements: [], proposals: [], loggedHours: 0, active: 0, collected: 0, outstanding: 0 }, error: null },
  })),
}));

import { ConsultingDeskPanel } from '@/components/consulting/ConsultingDeskPanel';

describe('CN-F1 — Pipeline empty state uses the human noun', () => {
  it('renders "No Pipeline items yet", never the PipelineItem type name', async () => {
    render(<ConsultingDeskPanel mode="pipeline" />);
    expect(await screen.findByText('No Pipeline items yet')).toBeInTheDocument();
    expect(screen.queryByText(/PipelineItem/)).not.toBeInTheDocument();
  });
});
