// FIX-neuro-005 — gate evidence, FIXER-AUTHORED (BUILDER-RULES-V1 §6:
// fixer-authored gate tests are filed flagged as such). The neuro
// Research view's Wikipedia search input carried no accessible name
// (the CB-1451 hand-walk's DOM audit found it the one unlabelled field
// on the Research view). The shared WikipediaSearchPanel now names it.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: { results: [] }, error: null } })),
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) },
  apiHelpers: {},
}));

import { WikipediaSearchPanel } from '@/components/wiki/WikipediaSearchPanel';

describe('WikipediaSearchPanel search input accessible name (FIX-neuro-005)', () => {
  it('the search input is findable by its accessible name', async () => {
    render(<WikipediaSearchPanel domain="neuro" title="Wikipedia · neuroscience" />);
    expect(await screen.findByRole('searchbox', { name: 'Search Wikipedia' })).toBeTruthy();
  });

  it('the input carries a VISIBLE label associated by htmlFor (the split visible-label leg)', async () => {
    const { container } = render(<WikipediaSearchPanel domain="neuro" title="Wikipedia · neuroscience" />);
    const input = await screen.findByRole('searchbox', { name: 'Search Wikipedia' });
    expect(input.id).toBeTruthy();
    const label = container.querySelector(`label[for="${input.id}"]`);
    expect(label).toBeTruthy();
    expect(label!.textContent).toContain('Search Wikipedia');
    // Visible means rendered as ordinary text: not screen-reader-only,
    // not hidden.
    expect(label!.className).not.toContain('sr-only');
    expect(label!.hasAttribute('hidden')).toBe(false);
  });
});
