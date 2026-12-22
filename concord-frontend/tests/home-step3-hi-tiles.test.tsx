/** Home step 3 (dossier 8): the project tiles re-read after a project is created, no reload. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import React from 'react';

let projects: Array<Record<string, unknown>> = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, name: string) => {
    if (name === 'project-list') return { data: { ok: true, result: { projects } } };
    return { data: { ok: true, result: { projects: projects.length, tasks: 0, tasksDone: 0 } } };
  }),
}));
vi.mock('framer-motion', () => {
  const P = new Proxy({}, { get: () => (p: Record<string, unknown>) => <div>{p.children as React.ReactNode}</div> });
  return { motion: P, AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</> };
});

import { HiStatsHeader } from '@/components/home-improvement/ProjectsPanel';
import { HI_CHANGED_EVENT } from '@/components/home-improvement/hi-shared';

describe('home-improvement stat tiles', () => {
  it('update when a project is created elsewhere on the page', async () => {
    render(<HiStatsHeader />);
    await waitFor(() => expect(screen.getByText('Total Budget').previousElementSibling).toHaveTextContent('$0'));
    projects = [{ id: 'p1', name: 'Faucet', room: 'kitchen', budget: 350, status: 'planning' }];
    await act(async () => { window.dispatchEvent(new Event(HI_CHANGED_EVENT)); });
    await waitFor(() => expect(screen.getByText('Total Budget').previousElementSibling).toHaveTextContent('$350'));
    expect(screen.getByText('Projects').previousElementSibling).toHaveTextContent('1');
  });
});
