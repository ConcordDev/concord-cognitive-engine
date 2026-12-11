// FIX-wellness-004 (layer 1) pin — the Publish leg must name the Council
// rejection instead of masking it as 'No DTU id returned.'.
//
// NOTE on the mock: the repo's own panel tests mock '@/lib/api/client'
// wholesale (the real module's graph is the whole API surface — it
// re-exports helpers-extended, which imports back from client — and axios
// is not installed in this verify tree). The councilRejectSentence used
// here is a VERBATIM copy of concord-frontend/lib/api/client.ts lines
// 223-246 on origin/main (diff-verified at build time; see the cure
// record). What this pin tests is the panel wiring: that actPublish calls
// the mapping with the create result's reason/score/minScore and surfaces
// its output. The lensRun carry-through that puts those fields on
// r.data is verified by code-reading at source + transpile check (see
// the cure record) — not by loading the real client.ts here.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { mockLensRun, mockApiPost, mockApiDelete, mockRunDomain } = vi.hoisted(() => ({
  mockLensRun: vi.fn(),
  mockApiPost: vi.fn(),
  mockApiDelete: vi.fn(),
  mockRunDomain: vi.fn(),
}));

vi.mock('@/lib/api/client', () => ({
  lensRun: mockLensRun,
  api: { post: mockApiPost, delete: mockApiDelete },
  apiHelpers: { lens: { runDomain: mockRunDomain } },
  // VERBATIM copy of councilRejectSentence + COUNCIL_REJECT_REASON from
  // concord-frontend/lib/api/client.ts (origin/main, lines 223-246).
  councilRejectSentence: (() => {
    const COUNCIL_REJECT_REASON: Record<string, string> = {
      knowledge_insufficient_structure: 'This public note needs more structure, such as a claim or a definition, before it can be shared.',
      media_missing_asset_or_title: 'This public media item needs a title or the file it points at.',
      formula_missing_composition: 'This public formula needs its composition before it can be shared.',
      dataset_insufficient_structure: 'This public dataset needs more structure before it can be shared.',
      software_insufficient_structure: 'This public software note needs more structure before it can be shared.',
      world_asset_missing_identity: 'This public world asset needs a name or an id before it can be shared.',
      low_value: 'This public save does not have enough content to share yet.',
    };
    return function councilRejectSentence(
      reason: string | undefined,
      score?: number,
      minScore?: number,
    ): string | null {
      if (!reason) return null;
      const known = COUNCIL_REJECT_REASON[reason];
      const bar = typeof score === 'number' && typeof minScore === 'number'
        ? ` It scored ${score} and this save needs ${minScore}.`
        : '';
      if (known) return known + bar;
      if (reason === 'Council rejected DTU') return null;
      return reason.replace(/_/g, ' ') + bar;
    };
  })(),
}));

import { WellnessActionPanel } from '@/components/wellness/WellnessActionPanel';

describe('FIX-wellness-004 — Publish names the Council rejection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRunDomain.mockResolvedValue({ data: { ok: true, result: {} } });
    mockApiPost.mockResolvedValue({ data: { ok: true } });
  });

  it('Council rejection: feedback names the rejection with sentence + score line, not "No DTU id returned."', async () => {
    // Exactly the shape the real lensRun returns after the FIX-wellness-004
    // carry-through in lib/api/client.ts: the create result's ok flag false
    // with the Council reason / score / minScore carried on r.data.
    mockLensRun.mockResolvedValue({
      data: {
        ok: false,
        result: null,
        error: 'Council rejected DTU',
        message: null,
        reason: 'knowledge_insufficient_structure',
        score: 1,
        minScore: 2,
      },
    });
    render(<WellnessActionPanel />);
    fireEvent.click(screen.getByText('Publish trend'));
    await waitFor(() => {
      const feedback = screen.getByText(/Council rejected DTU/);
      expect(feedback.textContent).toContain('This public note needs more structure');
      expect(feedback.textContent).toContain('It scored 1 and this save needs 2.');
      expect(feedback.textContent).not.toContain('No DTU id returned.');
    });
    // The publish-flag call must never fire for a rejected create.
    expect(mockApiPost).not.toHaveBeenCalled();
  });

  it('success path: a successful create still publishes and reports the DTU id', async () => {
    mockLensRun.mockResolvedValue({
      data: { ok: true, result: { dtu: { id: 'dtu-abcdef0123456789' } }, error: null },
    });
    render(<WellnessActionPanel />);
    fireEvent.click(screen.getByText('Publish trend'));
    await waitFor(() => {
      expect(screen.getByText(/Trend published dtu-abcd/)).toBeTruthy();
    });
    expect(mockApiPost).toHaveBeenCalledWith('/api/dtus/dtu-abcdef0123456789/publish');
  });

  it('generic failure (no reason): feedback shows the real error, not "No DTU id returned."', async () => {
    mockLensRun.mockResolvedValue({
      data: {
        ok: false,
        result: null,
        error: 'lens error',
        message: 'something broke',
        reason: undefined,
        score: undefined,
        minScore: undefined,
      },
    });
    render(<WellnessActionPanel />);
    fireEvent.click(screen.getByText('Publish trend'));
    await waitFor(() => {
      const feedback = screen.getByText(/something broke/);
      expect(feedback.textContent).not.toContain('No DTU id returned.');
    });
    expect(mockApiPost).not.toHaveBeenCalled();
  });
});
