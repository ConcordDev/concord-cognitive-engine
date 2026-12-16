/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-retail-012 (post-queue) — FIXER-AUTHORED, flagged
// per BUILDER-RULES-V1 §6 (tests/fixtures are read-only to the fixer;
// this file is offered as the ticket's gate evidence).
//
// Ticket (as narrowed by the hand-walk): exactly two unnamed SELECTs
// in the exercised views — the Marketing create form's channel and
// segment selects, every sibling input carrying an aria-label — plus
// the Store view's theme select on the same pattern, and the
// conversion row's order select, which renders on sent campaigns.
// All four now carry aria-labels in their files' own convention. On
// the pristine panels getByLabelText finds none of them.
//
// Run: ./node_modules/.bin/vitest run tests/retail-select-names-012.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const lensRun = vi.fn(async () => ({
  data: { ok: true, result: { campaigns: [], orders: [], products: [], storefront: null }, error: null },
}));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { CampaignsManager } from '@/components/retail/CampaignsManager';
import { StorefrontManager } from '@/components/retail/StorefrontManager';

describe('FIX-retail-012 — the retail selects have accessible names', () => {
  it('Marketing: channel + segment selects are named', async () => {
    render(<CampaignsManager />);
    expect(await screen.findByLabelText('Channel')).toBeInTheDocument();
    expect(screen.getByLabelText('Segment')).toBeInTheDocument();
    expect(screen.getByLabelText('Channel').tagName).toBe('SELECT');
    expect(screen.getByLabelText('Segment').tagName).toBe('SELECT');
  });

  it('Store: the theme select is named', async () => {
    render(<StorefrontManager />);
    const theme = await screen.findByLabelText('Theme');
    expect(theme.tagName).toBe('SELECT');
  });
});
