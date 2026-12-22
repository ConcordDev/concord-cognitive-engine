/**
 * FIX-staking-012 (return leg) — the Finance workspace tab pill measured
 * 28px high on desktop because WorkspaceTabs links carried `md:h-7`
 * over the base `h-10`. The tab target must stay at least 40px at every
 * width. FIX-platform-008 (PR #3109, merged) raised the floor to the 44px
 * standard: the links now keep `h-11` and carry no smaller desktop height.
 * This pin follows the component (desk ask, GB-1849).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { WorkspaceTabs } from '@/components/common/WorkspaceTabs';

describe('FIX-staking-012 return — workspace tab height', () => {
  it('tab links carry the 44px height with no desktop shrink', () => {
    render(
      <WorkspaceTabs
        label="Finance views"
        activePath="/lenses/staking"
        tabs={[
          { id: 'staking', label: 'Staking', path: '/lenses/staking' },
          { id: 'markets', label: 'Markets', path: '/lenses/markets' },
        ]}
      />,
    );
    const button = screen.getByRole('button', { name: 'More in Staking' });
    expect(button.className).toContain('h-11');
    fireEvent.click(button);
    // FIX-staking-001: the current lens (Staking) is omitted from the list; the
    // visible sibling tab is the one whose target height is pinned.
    expect(screen.queryByRole('link', { name: 'Staking' })).toBeNull();
    const link = screen.getByRole('link', { name: 'Markets' });
    expect(link.className).toContain('h-11');
    expect(link.className).not.toContain('md:h-7');
    expect(link.className).not.toMatch(/\bh-7\b/);
  });
});
