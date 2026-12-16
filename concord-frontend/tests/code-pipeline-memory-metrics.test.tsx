import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryEvidence, type MemoryItem } from '@/components/code/pipeline/MemoryEvidence';
import { MetricsPanel, fmtDuration, fmtCost, type Metrics } from '@/components/code/pipeline/MetricsPanel';

/** CC-UI-07 / CC-UI-09 pins, from fixture server payloads (not a live server). */
afterEach(cleanup);

describe('MemoryEvidence', () => {
  const items: MemoryItem[] = [
    { id: 'seed:CC-FIX-1', title: 'Cart off by one', snippet: 'loop used <=', source: 'memory', origin: 'seed', match: 'signature' },
    { id: 'pm:u1:1', title: 'Guard null cart', snippet: 'added guard', source: 'memory', origin: 'private', match: 'text-overlap' },
    { id: 'x', title: 'not memory', snippet: '', source: 'dtu', origin: 'seed', match: 'signature' },
  ];
  it('badges seed vs private, labels word matches honestly, drops non-memory items', () => {
    render(<MemoryEvidence items={items} />);
    expect(screen.getByTestId('pf-memory-seed:CC-FIX-1').textContent).toContain('Concord pattern');
    expect(screen.getByTestId('pf-memory-seed:CC-FIX-1').textContent).toContain('same failure signature');
    expect(screen.getByTestId('pf-memory-pm:u1:1').textContent).toContain('Your pattern');
    expect(screen.getByTestId('pf-memory-pm:u1:1').textContent).toContain('similar words');
    expect(screen.queryByTestId('pf-memory-x')).toBeNull();
  });
  it('off/unconnected renders nothing; connected-and-empty says so', () => {
    const { container } = render(<MemoryEvidence items={null} />);
    expect(container.innerHTML).toBe('');
    render(<MemoryEvidence items={[]} />);
    expect(screen.getByTestId('pf-memory').textContent).toContain('No earlier fix matched');
  });
});

describe('MetricsPanel', () => {
  // The exact output of computeMetrics() on the CC-MET-01 fixture ledger (#2734).
  const FIXTURE: Metrics = {
    verified: 2, fpv: 3, reopenRate: 0.3333, throughputPer5h: { verified: 1, fpv: 1.5 },
    lagMs: { median: 30 * 60000, p90: 2 * 3600000, n: 2 },
    costPerVerified: { usd: 0.3669, unpricedTiers: [], reason: null }, deviceMinutes: 2,
  };
  it('renders the fixture numbers', () => {
    render(<MetricsPanel metrics={FIXTURE} />);
    const t = screen.getByTestId('pf-metrics').textContent!;
    for (const s of ['33.3%', '1 / 1.5', '30 min / 2 h 0 min', '$0.3669', '2 min', 'Not billed by Concord']) expect(t).toContain(s);
  });
  it('nulls render as a dash with the reason, never as zero', () => {
    expect(fmtDuration(null)).toBe('—');
    expect(fmtCost({ usd: null, unpricedTiers: ['MID', 'STRONG'], reason: 'unpriced_tiers' })).toEqual({ text: '—', note: 'No price set for MID, STRONG.' });
    render(<MetricsPanel metrics={{ ...FIXTURE, verified: 0, reopenRate: null, throughputPer5h: { verified: null, fpv: null }, lagMs: { median: null, p90: null, n: 0 }, costPerVerified: { usd: null, unpricedTiers: [], reason: 'no_verified_fixes' } }} />);
    const t = screen.getByTestId('pf-metrics').textContent!;
    expect(t).toContain('No verified fixes yet.');
    expect(t).not.toContain('$0');
    expect(screen.getByTestId('pf-metric-Reopen rate').textContent).toBe('—');
  });
  it('not connected says so', () => {
    render(<MetricsPanel metrics={null} />);
    expect(screen.getByTestId('pf-metrics-none')).toBeTruthy();
  });
});
