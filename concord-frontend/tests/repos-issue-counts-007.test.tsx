/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-repos-007 (counts leg) — "issue filters show no counts". The
 * ticket's two form-validation legs were held CURED at B6's live
 * walk; the residue is the Issues tab's state filter (all / open /
 * closed) rendering bare labels. The issue-list response has always
 * carried the totals (open/closed, computed server-side on every
 * call — server/domains/repos.js), but the panel never read them.
 * The filter buttons now carry the counts off the same response,
 * so the numbers cannot disagree with the list they label. On the
 * pristine panel the buttons read 'all', 'open', 'closed' with no
 * numbers and this test fails.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const ISSUES = [
  { number: 3, title: 'Closed probe', state: 'closed', labels: [], author: 'you', comments: 0, createdAt: '2026-11-29T00:00:00Z' },
  { number: 2, title: 'Open probe two', state: 'open', labels: [], author: 'you', comments: 1, createdAt: '2026-11-29T00:00:00Z' },
  { number: 1, title: 'Open probe one', state: 'open', labels: [], author: 'you', comments: 0, createdAt: '2026-11-29T00:00:00Z' },
];

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, macro: string, params: Record<string, unknown> = {}) => {
    if (macro === 'repo-list') {
      return { data: { ok: true, result: { repos: [{ id: 'repo1', name: 'probe-repo', description: '', language: 'TypeScript', isPrivate: false, fileCount: 3, branchCount: 1, openIssues: 2, openPulls: 0, updatedAt: '2026-11-29T00:00:00Z' }] } } };
    }
    if (macro === 'issue-list') {
      const state = typeof params.state === 'string' ? params.state : 'all';
      const issues = ISSUES.filter((i) => state === 'all' || i.state === state);
      return { data: { ok: true, result: { issues, count: issues.length, open: 2, closed: 1 } } };
    }
    return { data: { ok: true, result: {} } };
  }),
}));

import { ConcordRepoWorkspace } from '@/components/repos/ConcordRepoWorkspace';

describe('FIX-repos-007 — the Issues state filter shows counts', () => {
  it('labels all/open/closed with the totals from the issue-list response', async () => {
    render(<ConcordRepoWorkspace />);
    fireEvent.click(await screen.findByText('probe-repo'));
    fireEvent.click(await screen.findByRole('button', { name: /Issues/ }));
    const all = await screen.findByRole('button', { name: /^all/ });
    expect(all.textContent.replace(/\s+/g, '')).toBe('all3');
    expect(screen.getByRole('button', { name: /^open/ }).textContent.replace(/\s+/g, '')).toBe('open2');
    expect(screen.getByRole('button', { name: /^closed/ }).textContent.replace(/\s+/g, '')).toBe('closed1');
  });
});
