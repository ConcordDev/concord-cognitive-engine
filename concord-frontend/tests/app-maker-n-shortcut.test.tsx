/// <reference types="@testing-library/jest-dom/vitest" />
// F7 regression, Lively Studio form: bare N focuses the new-app input
// on the Apps room (default room), and never fires while typing.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

const EMPTY = {
  total: 0, draftCount: 0, snapshottedCount: 0, projects: [], selected: null,
  steps: [1, 2, 3, 4, 5].map((n) => ({ n, label: `Step ${n}`, done: false, basis: 'No app yet' })),
  versionsDiff: [], starters: [], palette: [], fieldTypes: ['text'],
  workflowTriggers: [], workflowActions: [], connectorKinds: [],
  note: 'Draft until a snapshot is confirmed.',
};
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn().mockResolvedValue({ data: { ok: true, result: { total: 0, draftCount: 0, snapshottedCount: 0, projects: [], selected: null, steps: [1,2,3,4,5].map((n) => ({ n, label: 'Step ' + n, done: false, basis: 'No app yet' })), versionsDiff: [], starters: [], palette: [], fieldTypes: ['text'], workflowTriggers: [], workflowActions: [], connectorKinds: [], note: 'Draft.' } } }),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));

import AppMakerLens from '@/app/lenses/app-maker/page';

describe('app-maker: bare N shortcut focuses new-app input (F7 regression)', () => {
  it('pressing n on Apps focuses the new-app input', async () => {
    render(<AppMakerLens />);
    const input = await screen.findByPlaceholderText(/New app name/i);
    expect(document.activeElement).not.toBe(input);
    const user = userEvent.setup();
    await user.keyboard('n');
    expect(document.activeElement).toBe(input);
  });
});
