/**
 * FIX-staking-012 (return leg) — the Finance workspace tab pill measured
 * 28px high on desktop because WorkspaceTabs links carried `md:h-7`
 * over the base `h-10`. The tab target must stay at least 40px at every
 * width: the links keep `h-10` and carry no smaller desktop height.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WorkspaceTabs } from '@/components/common/WorkspaceTabs';

describe('FIX-staking-012 return — workspace tab height', () => {
  it('tab links carry the 40px height with no desktop shrink', () => {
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
    const link = screen.getByRole('link', { name: 'Staking' });
    expect(link.className).toContain('h-10');
    expect(link.className).not.toContain('md:h-7');
    expect(link.className).not.toMatch(/\bh-7\b/);
  });
});
