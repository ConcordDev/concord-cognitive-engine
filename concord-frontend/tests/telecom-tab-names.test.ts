import { describe, it, expect } from 'vitest';
import { RF_PLANNER_TABS } from '@/components/telecommunications/RFPlanner';

describe('Telecom planner tabs', () => {
  it('uses short sentence-case names', () => {
    expect(RF_PLANNER_TABS.map((t) => t.label)).toEqual(['Sites', 'Coverage', 'Interference', 'Capacity', 'Topology', 'Spectrum', 'Outages', 'Drive tests']);
  });
});
