// A first-time person sees a short, calm hub; the full explorer is one click
// (or any search) away; no lens counts anywhere.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/hub' }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useArtifacts: () => ({ data: { artifacts: [] } }),
  useCreateArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/components/lens/SessionRail', () => ({ SessionRail: () => null }));

import LensHubPage from '@/app/hub/page';
import { TRY_LENSES } from '@/lib/try-lenses';
import { SPLASH_TRY_LENSES } from '@/components/splash/SplashHome';

afterEach(cleanup);

describe('calm hub', () => {
  it('shows Chat and the try-these lenses, no lens wall, no counts', () => {
    const { container } = render(<LensHubPage />);
    expect(screen.getByTestId('calm-hub')).toBeTruthy();
    expect(screen.getByRole('link', { name: /start with chat/i }).getAttribute('href')).toBe('/lenses/chat');
    for (const l of TRY_LENSES.filter((x) => x.name !== 'Chat')) {
      expect(container.querySelector(`a[href="${l.href}"]`), l.href).toBeTruthy();
    }
    expect(container.textContent).not.toMatch(/\d+\s+lenses/i);
    expect(container.querySelectorAll('a[href^="/lenses/"]').length).toBeLessThan(12);
    expect(screen.queryByLabelText('Grid view')).toBeNull();
  });

  it('Explore everything opens the full explorer', () => {
    const { container } = render(<LensHubPage />);
    fireEvent.click(screen.getByTestId('calm-hub-explore'));
    expect(screen.queryByTestId('calm-hub')).toBeNull();
    expect(container.querySelectorAll('a[href^="/lenses/"]').length).toBeGreaterThan(40);
    expect(screen.getByLabelText('Grid view')).toBeTruthy();
  });

  it('searching goes straight to the explorer', () => {
    render(<LensHubPage />);
    fireEvent.change(screen.getByLabelText('Search lenses'), { target: { value: 'music' } });
    expect(screen.queryByTestId('calm-hub')).toBeNull();
  });

  it('landing and hub share one try-these list', () => {
    expect(SPLASH_TRY_LENSES).toBe(TRY_LENSES);
  });
});
