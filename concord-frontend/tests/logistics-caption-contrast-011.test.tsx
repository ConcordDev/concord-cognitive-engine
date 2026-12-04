/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for logistics-011's caption leg (Pair 3 batch 1, Review 5
// filing): the "in use / total" caption under the Fleet Vehicles KPI
// card measured 1.32:1 by rendered-pixel sampling (two programs,
// cross-checked) — at 12px the gray-400 glyphs wash out against the
// lattice surface even though the nominal formula ratio is ~7.2:1.
// The StatCard sub-caption now renders in gray-300 (the design
// system's body tone, ~12.4:1 nominal on #12121a). This pin asserts
// the caption element carries the brighter tone; the settling
// re-measurement is Review 5's pixel read on the deployed build.
//
// Run: ./node_modules/.bin/vitest run tests/logistics-caption-contrast-011.test.tsx

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Warehouse } from 'lucide-react';
import { StatCard } from '@/components/logistics/StatCard';

describe('logistics-011 — KPI sub-caption tone', () => {
  it('renders the sub-caption in gray-300, not the muted gray-400', () => {
    render(<StatCard icon={Warehouse} label="Fleet Vehicles" value="0/0" sub="in use / total" />);
    const caption = screen.getByText('in use / total');
    expect(caption.className).toContain('text-gray-300');
    expect(caption.className).not.toContain('text-gray-400');
  });
});
