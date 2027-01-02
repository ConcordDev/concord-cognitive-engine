// A first-time person sees a short, calm hub; the full explorer is one click
// (or any search) away; no lens counts anywhere.
import { getLensById } from '@/lib/lens-registry';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';

const push = vi.fn((path: string) => window.history.pushState(null, '', path));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/hub',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('next/image', () => ({ default: (p: Record<string, unknown>) => <span data-img={String(p.src)} /> }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useArtifacts: () => ({ data: { artifacts: [] } }),
  useCreateArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/components/lens/SessionRail', () => ({ SessionRail: () => <div data-testid="session-rail" /> }));

// Home's own panels are covered in home-desk.test.tsx.
vi.mock('@/components/hub/HomeDesk', () => ({ HomeDesk: ({ start }: { start: React.ReactNode }) => <div data-testid="home-desk">{start}</div> }));

import LensHubPage from '@/app/(public)/hub/page';
import { GuestProvider } from '@/lib/guest';
import { TRY_LENSES } from '@/lib/try-lenses';
import { SPLASH_TRY_LENSES } from '@/components/splash/SplashHome';
import { useUIStore } from '@/store/ui';

HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
HTMLDialogElement.prototype.close ??= function () { this.open = false; };

afterEach(() => {
  cleanup();
  useUIStore.getState().setStartHereOpen(false);
  window.history.replaceState(null, '', '/hub');
  push.mockClear();
});

describe('calm hub', () => {
  it('consumes a replay request from a different root without reopening on refresh', () => {
    window.history.replaceState(null, '', '/hub?view=start&ref=help');
    const first = render(<GuestProvider value><LensHubPage /></GuestProvider>);
    fireEvent.click(screen.getByLabelText('Close getting started'));
    expect(window.location.search).toBe('?ref=help');
    first.unmount();
    render(<GuestProvider value><LensHubPage /></GuestProvider>);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lets a new visitor pin a real app, undo the change or register for that destination', () => {
    const initialPins = useUIStore.getState().pinnedApps;
    render(<GuestProvider value><LensHubPage /></GuestProvider>);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Get started' }));
    const start = within(screen.getByRole('dialog'));
    expect(start.getByText('Step 1 of 3')).toBeVisible();
    fireEvent.click(start.getByRole('button', { name: 'Plan my day' }));
    expect(start.getByText('Step 2 of 3')).toBeVisible();
    expect(start.getByText('Create an account')).toHaveAttribute('href', '/register?from=%2Flenses%2Fcalendar');
    fireEvent.click(start.getByText('Pin Calendar to Home'));
    expect(start.getByText('Step 3 of 3')).toBeVisible();
    expect(start.getByRole('link', { name: 'Open Calendar' })).toHaveAttribute('href', '/lenses/calendar');
    expect(useUIStore.getState().pinnedApps).toContain('calendar');
    fireEvent.click(start.getByText('Undo pin'));
    expect(useUIStore.getState().pinnedApps).toEqual(initialPins);
    fireEvent.click(start.getByLabelText('Choose another app'));
    fireEvent.click(start.getByText('Ask ConKay'));
    expect(start.getByText('Already pinned')).toBeVisible();
    expect(start.queryByText('Undo pin')).toBeNull();
    expect(start.getByText('Open ConKay')).toHaveAttribute('href', '/lenses/conkay');
  });

  it('routes operators to Bookings and distinguishes disabled payments from record keeping', () => {
    render(<GuestProvider value><LensHubPage /></GuestProvider>);
    fireEvent.click(screen.getByText('Get started'));
    const start = within(screen.getByRole('dialog'));
    fireEvent.click(start.getByText('Book a service'));
    expect(start.getByText('Open without pinning')).toHaveAttribute('href', '/lenses/projects?room=bookings');
    fireEvent.click(start.getByLabelText('Choose another app'));
    fireEvent.click(start.getByText('Manage money'));
    expect(start.getByText(/Deposits and cash outs are not available/)).toBeVisible();
    fireEvent.click(start.getByLabelText('Close getting started'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lets a guest rotate the artwork and open the focused app without a private session', () => {
    render(<GuestProvider value><LensHubPage /></GuestProvider>);
    const orbit = within(screen.getByRole('region', { name: 'Workspaces' }));
    expect(orbit.getByRole('heading')).toHaveTextContent('ConKay');
    const next = orbit.getByLabelText('Next workspace');
    fireEvent.click(next);
    expect(orbit.getByRole('heading')).toHaveTextContent('Sports');
    fireEvent.click(next);
    expect(orbit.getByRole('heading')).toHaveTextContent('Studio');
    fireEvent.keyDown(next, { key: 'ArrowRight' });
    expect(orbit.getByRole('heading')).toHaveTextContent('Research');
    fireEvent.click(orbit.getByText('Open Research'));
    expect(push).toHaveBeenCalledWith('/lenses/research');
    fireEvent.click(orbit.getByLabelText('Focus Studio'));
    expect(orbit.getByRole('heading')).toHaveTextContent('Studio');
  });

  it('a message box drops into Chat with the text, and the lens cards say what you can do', () => {
    const { container } = render(<LensHubPage />);
    expect(screen.getByTestId('cosmic-hub')).toBeTruthy();
    expect(screen.getByTestId('calm-hub')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Message Concord'), { target: { value: 'write me a song' } });
    fireEvent.click(screen.getByTestId('hub-ask-submit'));
    expect(push).toHaveBeenCalledWith('/lenses/chat?q=write%20me%20a%20song');
    for (const l of TRY_LENSES) {
      const a = container.querySelector(`a[href="${l.href}"]`);
      expect(a, l.href).toBeTruthy();
      expect(a!.textContent).toContain(getLensById(l.lensId)!.identity!.mood);
      expect(a!.getAttribute('data-lens-id')).toBe(l.lensId);
    }
    expect(container.textContent).not.toMatch(/\d+\s+lenses/i);
    expect(container.textContent).not.toMatch(/receipts|concordia/i);
    expect(container.querySelectorAll('a[href^="/lenses/"]').length).toBe(TRY_LENSES.length);
    expect(screen.queryByLabelText('Grid view')).toBeNull();
  });

  it('an empty box still goes to Chat', () => {
    push.mockClear();
    render(<LensHubPage />);
    fireEvent.click(screen.getByTestId('hub-ask-submit'));
    expect(push).toHaveBeenCalledWith('/lenses/chat');
  });

  it('Explore everything opens the full explorer', () => {
    const { container, rerender } = render(<LensHubPage />);
    fireEvent.click(screen.getByTestId('calm-hub-explore'));
    expect(push).toHaveBeenCalledWith('/hub?view=explore');
    rerender(<LensHubPage />);
    expect(screen.queryByTestId('calm-hub')).toBeNull();
    // Twenty main apps first; the whole list is one more click.
    expect(container.querySelectorAll('a[href^="/lenses/"]').length).toBe(20);
    fireEvent.click(screen.getByRole('button', { name: 'Show every app' }));
    expect(container.querySelectorAll('a[href^="/lenses/"]').length).toBe(83);
    expect(screen.getByLabelText('Grid view')).toBeTruthy();
    // and back
    fireEvent.click(screen.getByRole('button', { name: /where to start/i }));
    expect(push).toHaveBeenCalledWith('/hub');
    rerender(<LensHubPage />);
    expect(screen.getByTestId('calm-hub')).toBeTruthy();
  });

  it('calm hub: members get the continue row (it hides itself when empty); guests never', () => {
    render(<GuestProvider value={false}><LensHubPage /></GuestProvider>);
    expect(screen.getByTestId('session-rail')).toBeTruthy();
    expect(screen.getByTestId('home-desk')).toBeTruthy();
    cleanup();
    render(<GuestProvider value><LensHubPage /></GuestProvider>);
    expect(screen.queryByTestId('session-rail')).toBeNull();
    expect(screen.queryByTestId('home-desk')).toBeNull();
  });

  it('a guest opening the explorer never mounts SessionRail (its write-shaped call bounces guests to signup)', () => {
    window.history.replaceState(null, '', '/hub?view=explore');
    render(<GuestProvider value><LensHubPage /></GuestProvider>);
    expect(screen.queryByTestId('session-rail')).toBeNull();
  });

  it('a member opening the explorer still gets SessionRail', () => {
    window.history.replaceState(null, '', '/hub?view=explore');
    render(<GuestProvider value={false}><LensHubPage /></GuestProvider>);
    expect(screen.getByTestId('session-rail')).toBeTruthy();
  });

  it('Home leaves an active search and clears it for the next visit', () => {
    window.history.replaceState(null, '', '/hub?view=explore');
    const { rerender } = render(<LensHubPage />);
    fireEvent.change(screen.getByLabelText('Search apps'), { target: { value: 'music' } });
    expect(screen.queryByTestId('calm-hub')).toBeNull();
    window.history.pushState(null, '', '/hub');
    // The static shell reads ?view= from the URL on popstate (real
    // back navigation), not useSearchParams.
    window.dispatchEvent(new PopStateEvent('popstate'));
    rerender(<LensHubPage />);
    expect(screen.getByTestId('calm-hub')).toBeTruthy();
    fireEvent.click(screen.getByTestId('calm-hub-explore'));
    rerender(<LensHubPage />);
    expect(screen.getByLabelText('Search apps')).toHaveValue('');
  });

  it('landing and hub share one try-these list', () => {
    expect(SPLASH_TRY_LENSES).toBe(TRY_LENSES);
  });
});
