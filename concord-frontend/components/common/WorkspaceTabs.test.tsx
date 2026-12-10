/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { WorkspaceTabs, type WorkspaceTab } from './WorkspaceTabs';

const TABS: WorkspaceTab[] = [
  { id: 'finance', label: 'Finance', path: '/lenses/finance' },
  { id: 'markets', label: 'Markets', path: '/lenses/markets' },
  { id: 'market', label: 'Market', path: '/lenses/market' },
  { id: 'wallet', label: 'Wallet', path: '/lenses/wallet' },
  { id: 'staking', label: 'Staking', path: '/lenses/staking' },
  { id: 'insurance', label: 'Insurance', path: '/lenses/insurance' },
  { id: 'billing', label: 'Billing', path: '/lenses/billing' },
];

function setMetrics(el: HTMLElement, clientWidth: number, scrollWidth: number, scrollLeft: number) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => clientWidth });
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => scrollWidth });
  Object.defineProperty(el, 'scrollLeft', { configurable: true, get: () => scrollLeft });
}

describe('WorkspaceTabs scroll cue (FIX-finance-011)', () => {
  it('fades the right edge while tabs sit off-screen, and clears at the scroll end', () => {
    render(<WorkspaceTabs tabs={TABS} activePath="/lenses/finance" label="Finance workspace navigation" />);
    const nav = screen.getByRole('navigation', { name: 'Finance workspace navigation' });

    // 390px finance strip: 151px visible of a 498px strip.
    setMetrics(nav, 151, 498, 0);
    fireEvent.scroll(nav);
    expect(nav).toHaveAttribute('data-fade-right', 'true');

    // Scrolled to the end: Billing reachable, cue clears.
    setMetrics(nav, 151, 498, 347);
    fireEvent.scroll(nav);
    expect(nav).not.toHaveAttribute('data-fade-right');
  });

  it('shows no cue when the strip fits', () => {
    render(<WorkspaceTabs tabs={TABS.slice(0, 2)} activePath="/lenses/finance" label="Finance workspace navigation" />);
    const nav = screen.getByRole('navigation', { name: 'Finance workspace navigation' });
    setMetrics(nav, 498, 498, 0);
    fireEvent.scroll(nav);
    expect(nav).not.toHaveAttribute('data-fade-right');
  });

  it('FIX-platform-008: every workspace tab carries the 44px touch-target floor', () => {
    render(<WorkspaceTabs tabs={TABS} activePath="/lenses/finance" label="Finance workspace navigation" />);
    // FIX-staking-001: the active tab (Finance) is named by the page heading, not the strip.
    expect(screen.queryByRole('link', { name: 'Finance' })).toBeNull();
    for (const tab of TABS.filter((t) => t.path !== '/lenses/finance')) {
      expect(screen.getByRole('link', { name: tab.label }).className).toContain('h-11');
    }
  });
});
