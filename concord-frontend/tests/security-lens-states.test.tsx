/**
 * /lenses/security page contract after the Night Watch Desk redesign.
 * The old SOC / Cases / Advisories / Scanner / Vulns tab shell is gone;
 * the page is a thin LensShell + NorthStarFrame around NightWatchDesk,
 * whose loading/error/empty/populated states are pinned in
 * security-nightwatch.test.tsx against the nightwatch-board macro.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children, lensId }: { children: React.ReactNode; lensId: string }) => (
    <div data-testid="lens-shell" data-lens={lensId}>{children}</div>
  ),
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children, crumb, subtitle }: { children: React.ReactNode; crumb: string; subtitle: string }) => (
    <div>
      <p>{crumb}</p>
      <p>{subtitle}</p>
      {children}
    </div>
  ),
}));
vi.mock('@/components/security/NightWatchDesk', () => ({
  default: () => <div data-testid="night-watch-desk">Night Watch Desk</div>,
}));

import SecurityLensPage from '@/app/lenses/security/page';

describe('security lens page — Night Watch Desk shell', () => {
  it('mounts the desk in the security shell with no old SOC tab surface', () => {
    render(<SecurityLensPage />);
    expect(screen.getByTestId('lens-shell')).toHaveAttribute('data-lens', 'security');
    expect(screen.getByTestId('night-watch-desk')).toBeInTheDocument();
    expect(screen.getByText(/The Night Watch Desk — calm watch log/)).toBeInTheDocument();
    for (const oldTab of ['SOC', 'Cases', 'Advisories', 'Scanner', 'Vulns']) {
      expect(screen.queryByRole('button', { name: oldTab })).not.toBeInTheDocument();
    }
  });
});
