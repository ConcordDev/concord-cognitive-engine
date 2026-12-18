import { describe, it, expect } from 'vitest';
import { LENS_STATUS_MAP } from '@/lib/lenses/lens-status';
import { LENS_MERGE_GROUPS, SUPER_LENS_MERGE_GROUPS } from '@/lib/lenses/lens-merge-map';

const ALL_GROUPS = [...LENS_MERGE_GROUPS, ...SUPER_LENS_MERGE_GROUPS];

describe('lens-status mergeTarget agrees with the merge map', () => {
  it('every lens that is a merge-map source points at the group it sits in', () => {
    const mismatches: string[] = [];
    for (const e of LENS_STATUS_MAP) {
      if (!e.mergeTarget) continue;
      const groups = ALL_GROUPS.filter((g) => g.sources.some((s) => s.id === e.id));
      for (const g of groups) if (g.targetId !== e.mergeTarget) mismatches.push(`${e.id}: status says ${e.mergeTarget}, merge map says ${g.targetId}`);
    }
    expect(mismatches).toEqual([]);
  });
  it('organ (org design) goes to HR, and the notice says so', () => {
    const organ = LENS_STATUS_MAP.find((e) => e.id === 'organ')!;
    expect(organ.mergeTarget).toBe('hr');
    expect(ALL_GROUPS.find((g) => g.targetId === 'hr')?.sources.some((s) => s.id === 'organ')).toBe(true);
  });
});
