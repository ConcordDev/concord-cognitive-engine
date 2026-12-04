/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-search-001 — the Hub cross-domain DTU search panel calls
 * GET /api/dtus/search, a route that never existed in server.js: its
 * requests fell through to an empty envelope ({ok:true, results:[],
 * total:0}) for every query, while /api/search found the same DTUs
 * (checker: pre-existing 'P10 Probe Delta' and a fresh probe DTU,
 * both directions proven). The cure factors /api/search's substrate
 * search into _substrateSearch (one implementation, the visibility
 * pool unchanged) and registers the missing route on it, answering in
 * the panel's hit shape. On pristine main there is no route and no
 * helper, and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(path.join(process.cwd(), '..', 'server', 'server.js'), 'utf8');

describe('FIX-search-001 — /api/dtus/search exists and runs the real substrate search', () => {
  it('the substrate search is factored into one helper', () => {
    expect(src).toContain('function _substrateSearch(req) {');
  });

  it('/api/search delegates to the helper (behaviour unchanged, one implementation)', () => {
    const route = src.match(/app\.get\("\/api\/search", \(req, res\) => \{[\s\S]{0,300}/)?.[0] ?? '';
    expect(route).toContain('_substrateSearch(req)');
  });

  it('/api/dtus/search is registered and delegates to the same helper', () => {
    const route = src.match(/app\.get\("\/api\/dtus\/search", \(req, res\) => \{[\s\S]{0,900}/)?.[0] ?? '';
    expect(route).toContain('_substrateSearch(req)');
    expect(route).toContain('total: payload.total');
  });

  it('the route answers in the panel hit shape (preview->content, tier->kind, scope->source)', () => {
    const route = src.match(/app\.get\("\/api\/dtus\/search", \(req, res\) => \{[\s\S]{0,900}/)?.[0] ?? '';
    expect(route).toContain('content: r.preview || ""');
    expect(route).toContain('kind: r.tier');
    expect(route).toContain('source: r.scope');
  });

  it('the visibility pool still excludes other users\' private DTUs', () => {
    const helper = src.match(/function _substrateSearch\(req\) \{[\s\S]{0,4500}/)?.[0] ?? '';
    expect(helper).toContain('vis === "published" || vis === "public"');
    expect(helper).toContain('dtuOwner === userId');
  });
});
