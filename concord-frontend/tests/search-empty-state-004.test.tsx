/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-search-004 — the cross-domain DTU search panel had NO empty
 * state: after a completed search with zero hits it rendered the same
 * 'Enter a query…' placeholder as before any search, so a nonsense
 * query was indistinguishable from a hit query. The cure tracks the
 * completed search (query + total) and renders an honest
 * 'No DTUs match "<q>"' state for it, distinct from the pre-search
 * placeholder. On pristine main there is no searched state and the
 * gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(process.cwd(), 'components/all/CrossDomainSearch.tsx'),
  'utf8',
);

describe('FIX-search-004 — a completed search with no hits gets an honest empty state', () => {
  it('the panel tracks the completed search', () => {
    expect(src).toContain('const [searched, setSearched] = useState<{ q: string; total: number } | null>(null);');
    expect(src).toContain('setSearched({ q, total:');
  });

  it('a zero-hit completed search renders its own empty state naming the query', () => {
    expect(src).toContain('No DTUs match &ldquo;{searched.q}&rdquo;');
    expect(src).toContain('hits.length === 0 && !search.isPending && searched &&');
  });

  it('the pre-search placeholder renders only before any search', () => {
    expect(src).toContain('hits.length === 0 && !search.isPending && !searched &&');
    expect(src).toContain('Enter a query to search every DTU in your substrate.');
  });

  it('an error clears the searched state (the error box speaks instead)', () => {
    expect(src).toContain("setHits([]); setSearched(null); }");
  });
});
