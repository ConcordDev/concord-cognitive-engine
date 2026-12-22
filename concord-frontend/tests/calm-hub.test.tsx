// A first-time person sees a short, calm hub; the full explorer is one click
// (or any search) away; no lens counts anywhere.
import { getLensById } from '@/lib/lens-registry';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: (...a: unknown[]) => push(...a) }), usePathname: () => '/hub' }));
vi.mock('next/image', () => ({ default: (p: Record<string, unknown>) => <span data-img={String(p.src)} /> }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useArtifacts: () => ({ data: { artifacts: [] } }),
  useCreateArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/components/lens/SessionRail', () => ({ SessionRail: () => <div data-testid="session-rail" /> }));

import LensHubPage from '@/app/hub/page';
import { GuestProvider } from '@/lib/guest';
import { TRY_LENSES } from '@/lib/try-lenses';
import { SPLASH_TRY_LENSES } from '@/components/splash/SplashHome';

afterEach(cleanup);

describe('calm hub', () => {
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
    const { container } = render(<LensHubPage />);
    fireEvent.click(screen.getByTestId('calm-hub-explore'));
    expect(screen.queryByTestId('calm-hub')).toBeNull();
    // Twenty main apps first; the whole list is one more click.
    expect(container.querySelectorAll('a[href^="/lenses/"]').length).toBe(20);
    fireEvent.click(screen.getByRole('button', { name: 'Show every app' }));
    expect(container.querySelectorAll('a[href^="/lenses/"]').length).toBeGreaterThan(200);
    expect(screen.getByLabelText('Grid view')).toBeTruthy();
    // and back
    fireEvent.click(screen.getByRole('button', { name: /where to start/i }));
    expect(screen.getByTestId('calm-hub')).toBeTruthy();
  });

  it('calm hub: members get the continue row (it hides itself when empty); guests never', () => {
    render(<GuestProvider value={false}><LensHubPage /></GuestProvider>);
    expect(screen.getByTestId('session-rail')).toBeTruthy();
    cleanup();
    render(<GuestProvider value><LensHubPage /></GuestProvider>);
    expect(screen.queryByTestId('session-rail')).toBeNull();
  });

  it('a guest opening the explorer never mounts SessionRail (its write-shaped call bounces guests to signup)', () => {
    render(<GuestProvider value><LensHubPage /></GuestProvider>);
    fireEvent.click(screen.getByTestId('calm-hub-explore'));
    expect(screen.queryByTestId('session-rail')).toBeNull();
  });

  it('a member opening the explorer still gets SessionRail', () => {
    render(<GuestProvider value={false}><LensHubPage /></GuestProvider>);
    fireEvent.click(screen.getByTestId('calm-hub-explore'));
    expect(screen.getByTestId('session-rail')).toBeTruthy();
  });

  it('searching goes straight to the explorer', () => {
    render(<LensHubPage />);
    fireEvent.click(screen.getByTestId('calm-hub-explore'));
    fireEvent.change(screen.getByLabelText('Search lenses'), { target: { value: 'music' } });
    expect(screen.queryByTestId('calm-hub')).toBeNull();
  });

  it('landing and hub share one try-these list', () => {
    expect(SPLASH_TRY_LENSES).toBe(TRY_LENSES);
  });
});
