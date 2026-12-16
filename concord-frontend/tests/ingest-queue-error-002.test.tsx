/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-ingest-002 — "URL queue gives no inline validation for
 * 'not-a-url' or an invalid host". The ticket's two legs separated
 * before this build: the parse leg was already cured in-tree (the
 * queue field judges what parses as an http(s) address inline and
 * disables Queue page otherwise — B6's live walk held it CURED).
 * The host leg is this build: 'https://example.invalid/qa' parses,
 * queues, and fails only at fetch time; the server records the
 * reason on the row (lattice-seed executeNext writes error_message
 * — the HTTP status or the fetch error's own words) and listPages
 * returns it as errorMessage, but the panel's page list rendered
 * only status + url, so the failure read as a bare 'error' with
 * no why. The fix renders the recorded reason under an errored
 * row's address. On the pristine panel the reason text is absent.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const PAGES = [
  { id: 1, sourceId: 1, url: 'https://example.invalid/qa', status: 'error', contentExcerpt: null, lastProcessedAt: '2026-11-29T17:20:00.000Z', errorMessage: 'fetch failed: getaddrinfo ENOTFOUND example.invalid' },
  { id: 2, sourceId: 1, url: 'https://example.com/queued', status: 'queued', contentExcerpt: null, lastProcessedAt: null, errorMessage: null },
  { id: 3, sourceId: 1, url: 'https://example.com/done', status: 'processed', contentExcerpt: 'text', lastProcessedAt: '2026-11-29T17:21:00.000Z', errorMessage: null },
];

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, macro: string) => {
    const result =
      macro === 'status' ? { memoryCount: 0, autoDtuCount: 0, queuedPages: 1, quotaUsed: 1, quotaLimit: 10 }
      : macro === 'listSources' ? { sources: [{ id: 1, label: 'probe', rootUrl: null, notes: null, createdAt: '2026-11-29T17:00:00.000Z' }] }
      : macro === 'listPages' ? { pages: PAGES }
      : macro === 'listHypotheses' ? { hypotheses: [] }
      : macro === 'listAutoDtus' ? { dtus: [] }
      : macro === 'listResearchJobs' ? { jobs: [] }
      : {};
    return { data: { ok: true, result } };
  }),
}));

import { LatticeSeedPanel } from '@/components/ingest/LatticeSeedPanel';

describe('FIX-ingest-002 — an errored queue row shows why it failed', () => {
  it('renders the server-recorded error message under the failed page address', async () => {
    render(<LatticeSeedPanel />);
    expect(await screen.findByText('https://example.invalid/qa')).toBeTruthy();
    expect(screen.getByText(/ENOTFOUND example\.invalid/)).toBeTruthy();
  });

  it('attaches the reason to the errored row only — queued and processed rows carry none', async () => {
    render(<LatticeSeedPanel />);
    expect(await screen.findByText('https://example.com/queued')).toBeTruthy();
    expect(screen.getByText('https://example.com/done')).toBeTruthy();
    // the reason renders exactly once, inside the errored row's item
    const hits = screen.getAllByText(/ENOTFOUND example\.invalid/);
    expect(hits).toHaveLength(1);
    const erroredRow = screen.getByText('https://example.invalid/qa').closest('li');
    expect(erroredRow?.contains(hits[0])).toBe(true);
    const queuedRow = screen.getByText('https://example.com/queued').closest('li');
    expect(queuedRow?.textContent).not.toMatch(/ENOTFOUND/);
  });
});
