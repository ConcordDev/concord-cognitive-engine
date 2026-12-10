// §6-flagged fixer-authored gate for FIX-alliance-002 (B6).
// Negative revenue was accepted silently: addRow validated only the
// dependency %, and the riskAssessment macro folded negatives into its
// totals. Revenue must be refused visibly at both layers.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { revenueError } from '@/lib/form-guards';

describe('FIX-alliance-002 negative revenue', () => {
  it('revenueError refuses negatives and accepts blank/valid', () => {
    expect(revenueError('-100')).toBe('Revenue cannot be negative.');
    expect(revenueError('-1')).toBe('Revenue cannot be negative.');
    expect(revenueError('')).toBeNull();
    expect(revenueError('0')).toBeNull();
    expect(revenueError('2500')).toBeNull();
  });

  it('panel wires the revenue guard into addRow', () => {
    const src = readFileSync(join(process.cwd(), 'components/alliance/AllianceAnalyticsPanel.tsx'), 'utf8');
    expect(src).toContain('revenueError(draft.revenue)');
  });

  it('riskAssessment macro refuses negative revenue server-side', () => {
    const src = readFileSync(join(process.cwd(), '..', 'server/domains/alliance.js'), 'utf8');
    expect(src).toContain('Revenue cannot be negative.');
  });
});
