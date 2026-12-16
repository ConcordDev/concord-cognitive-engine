/**
 * FIX-byo-keys-016 (catalog leg) — gate, FIXER-AUTHORED (BUILDER-RULES-V1 §6
 * flag: tests are read-only to the fixer; this file is filed flagged as
 * such and wants a reviewer's own gate before VERIFIED stamping).
 *
 * The OpenRouter catalog card clamped the model id to one line
 * (line-clamp-1), so at phone width long ids were cut mid-string —
 * measured live (builder06, 390px, build a3b901f739):
 * "inclusionai/lingsante-3.1-air-vl" scrollWidth 185 vs clientWidth 156.
 * The lens's own precedent (FIX-byo-keys-001, descriptions) is render in
 * full: everything the page carries is exactly what a human can read.
 * The cure drops the clamp and lets the id wrap (break-all).
 * jsdom cannot measure clipping, so the pin is the class contract plus
 * the full id text rendering inside the card button.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import * as fs from 'node:fs';
import * as path from 'node:path';

const LONG_ID = 'inclusionai/lingsante-3.1-air-vl';

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: [{ id: LONG_ID, name: 'LingSante 3.1 Air VL', context_length: 32768, pricing: { prompt: '0', completion: '0' } }],
    isLoading: false,
    isError: false,
  }),
}));

vi.mock('@/lib/public-lookup', () => ({
  publicLookup: vi.fn(async () => ({ data: [] })),
  carryLookupMeta: vi.fn(),
  lookupMeta: () => null,
}));

vi.mock('@/components/dtu/SaveAsDtuButton', () => ({
  SaveAsDtuButton: () => null,
}));

import { OpenRouterCatalog } from '@/components/byo-keys/OpenRouterCatalog';

describe('FIX-byo-keys-016 — catalog model id is fully readable', () => {
  it('renders the full long id in the card without a one-line clamp', () => {
    render(<OpenRouterCatalog />);
    const btn = screen.getByRole('button', { name: `Details for ${LONG_ID}` });
    const idSpan = Array.from(btn.querySelectorAll('span')).find((s) => s.textContent === LONG_ID);
    expect(idSpan).toBeTruthy();
    expect(idSpan!.className).not.toContain('line-clamp-1');
    expect(idSpan!.className).toContain('break-all');
  });

  it('source pin: the catalog id span carries no line-clamp and wraps', () => {
    const s = fs.readFileSync(path.join(process.cwd(), 'components/byo-keys/OpenRouterCatalog.tsx'), 'utf8');
    expect(s).toContain('font-mono text-sm text-cyan-300 break-all');
    expect(s).not.toContain('text-cyan-300 line-clamp-1');
  });
});
