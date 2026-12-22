// FirstWinWizard — the World-lens onboarding pill/panel. Pins: it renders
// only inside the World lens, starts as the compact Resume pill, merges the
// incomplete First Cycle phases ahead of the First Win steps, routes the
// current step's Go, persists dismissal, falls back to static steps when
// the guidance API errors, and hides once everything is done.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const getMock = vi.fn();
const pushMock = vi.fn();
let pathname = '/lenses/world';
let onboardingDone = false;

vi.mock('@/lib/api/client', () => ({ api: { get: (...a: unknown[]) => getMock(...a) } }));
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: pushMock }),
}));
vi.mock('@/lib/onboarding-state', () => ({ isOnboardingComplete: () => onboardingDone }));
vi.mock('@/lib/shell-poll', () => ({ shellPoll: () => false, shellRetry: false }));

import { FirstWinWizard } from '@/components/guidance/FirstWinWizard';

const WIN = {
  ok: true,
  steps: [
    { id: 'create_dtu', label: 'Create your first DTU', completed: true },
    { id: 'create_artifact', label: 'Generate or upload an artifact', completed: false },
    { id: 'view_global', label: 'View it in Global', completed: false },
  ],
  allDone: false,
  completedCount: 1,
};
const CYCLE = {
  ok: true,
  tutorial: 'first_cycle',
  currentPhase: 'eat',
  complete: false,
  phases: [
    { questId: 'first_cycle_cook', phase: 'cook', status: 'done', complete: true },
    { questId: 'first_cycle_eat', phase: 'eat', status: 'active', complete: false },
    { questId: 'first_cycle_fight', phase: 'fight', status: 'locked', complete: false },
    { questId: 'first_cycle_commune', phase: 'commune', status: 'locked', complete: false },
  ],
};

function respond(win: unknown, cycle: unknown, winFails = false) {
  getMock.mockImplementation(async (url: string) => {
    if (url === '/api/guidance/first-win') {
      if (winFails) throw new Error('guidance down');
      return { data: win };
    }
    return { data: cycle };
  });
}

function renderWizard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <FirstWinWizard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  getMock.mockReset();
  pushMock.mockReset();
  pathname = '/lenses/world';
  onboardingDone = false;
  localStorage.clear();
});
afterEach(() => cleanup());

describe('FirstWinWizard', () => {
  it('renders nothing outside the World lens', async () => {
    pathname = '/lenses/finance';
    respond(WIN, CYCLE);
    const { container } = renderWizard();
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('starts as the Resume pill; resuming shows the merged cycle + win steps and routes Go', async () => {
    respond(WIN, CYCLE);
    renderWizard();
    const pill = await screen.findByRole('button', { name: 'Resume First Cycle' });
    fireEvent.click(pill);
    expect(screen.getByText('First Win')).toBeTruthy();
    // 4 cycle phases + 3 win steps; cook + create_dtu completed
    expect(screen.getByText('2/7')).toBeTruthy();
    expect(screen.getByText('First Cycle — Cook')).toBeTruthy();
    expect(screen.getByText('First Cycle — Commune with Concordia')).toBeTruthy();
    expect(screen.getByText('View it in Global')).toBeTruthy();
    // current step = first incomplete = Eat; its description and Go show
    expect(screen.getByText(/consume the meal you cooked/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Go/ }));
    expect(pushMock).toHaveBeenCalledWith('/lenses/world');
  });

  it('dismissing hides it and persists; a later mount stays hidden', async () => {
    respond(WIN, CYCLE);
    const first = renderWizard();
    fireEvent.click(await screen.findByRole('button', { name: 'Resume First Cycle' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss wizard' }));
    expect(screen.queryByText('First Win')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resume First Cycle' })).toBeNull();
    expect(localStorage.getItem('concord_first_win_dismissed')).toBe('true');
    first.unmount();

    const second = renderWizard();
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(second.container.textContent).toBe('');
  });

  it('falls back to the static First Win steps when the guidance API errors', async () => {
    respond(null, { ok: true, complete: true, phases: [] }, true);
    renderWizard();
    fireEvent.click(await screen.findByRole('button', { name: 'Resume First Cycle' }));
    expect(screen.getByText('0/3')).toBeTruthy();
    expect(screen.getByText('Create your first DTU')).toBeTruthy();
    // current step is create_dtu → routes to chat
    fireEvent.click(screen.getByRole('button', { name: /Go/ }));
    expect(pushMock).toHaveBeenCalledWith('/lenses/chat');
  });

  it('a tutorial payload without a phases array is not merged (no crash)', async () => {
    respond(WIN, { ok: false, error: 'nope' });
    renderWizard();
    fireEvent.click(await screen.findByRole('button', { name: 'Resume First Cycle' }));
    expect(screen.getByText('1/3')).toBeTruthy();
    expect(screen.queryByText(/First Cycle —/)).toBeNull();
  });

  it('hides once every step is done', async () => {
    respond({ ...WIN, allDone: true, completedCount: 3 }, { ...CYCLE, complete: true });
    const { container } = renderWizard();
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
    expect(container.textContent).toBe('');
  });

  it('arrival fanfare: once onboarding is complete, Concordia speaks once and it is remembered', async () => {
    onboardingDone = true;
    const heard: string[] = [];
    const onSpeak = (e: Event) => heard.push((e as CustomEvent).detail.line);
    window.addEventListener('concordia:goddess-speaks', onSpeak);
    try {
      respond(WIN, CYCLE);
      renderWizard();
      await screen.findByRole('button', { name: 'Resume First Cycle' });
      await waitFor(() => expect(heard.length).toBe(1), { timeout: 3000 });
      expect(localStorage.getItem('concord_arrival_seen')).toBe('true');
    } finally {
      window.removeEventListener('concordia:goddess-speaks', onSpeak);
    }
  });
});
