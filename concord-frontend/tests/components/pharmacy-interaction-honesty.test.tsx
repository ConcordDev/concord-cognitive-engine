/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * Safety (S1): the interaction result must never read as safe when it is not.
 * Matched pair -> amber Review row quoting the real label sentence + label name/date.
 * No match -> neutral grey sentence; never green, never a big 0, never a severity tally.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const runDomain = vi.fn();
const lensRunMock = vi.fn();
const apiPost = vi.fn();
const apiDelete = vi.fn();

vi.mock('@/lib/api/client', () => ({
  api: { post: (...args: unknown[]) => apiPost(...args), delete: (...args: unknown[]) => apiDelete(...args) },
  apiHelpers: { lens: { runDomain: (...args: unknown[]) => runDomain(...args) } },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

vi.mock('framer-motion', () => ({
  useReducedMotion: () => false,
  MotionConfig: ({ children }: { children?: import('react').ReactNode }) => children,
  motion: new Proxy({}, {
    get: (_, tag: string) => (props: Record<string, unknown> & { children?: React.ReactNode }) => {
      const { initial: _i, animate: _a, exit: _e, transition: _t, layout: _l, ...rest } = props as Record<string, unknown>;
      void _i; void _a; void _e; void _t; void _l;
      return React.createElement(tag, rest, props.children);
    },
  }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const make = (name: string) => {
    const Icon = React.forwardRef<SVGSVGElement, Record<string, unknown>>((props, ref) =>
      React.createElement('span', { 'data-testid': `icon-${name}`, ref, ...props })
    );
    Icon.displayName = name;
    return Icon;
  };
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(actual)) {
    if (k[0] >= 'A' && k[0] <= 'Z' && k !== 'createLucideIcon' && k !== 'default') o[k] = make(k);
  }
  return { ...actual, ...o };
});

vi.mock('@/components/panel-polish', () => ({
  usePipe: () => ({ publish: vi.fn() }),
  useRecallableAction: () => ({ run: async (fn: () => Promise<unknown>) => fn() }),
  RecallSlot: () => null,
}));

import { PharmacyActionPanel } from '@/components/pharmacy/PharmacyActionPanel';
import { InteractionReviewResult, NO_MATCH_TEXT } from '@/components/pharmacy/InteractionReviewResult';

const WARFARIN_SENTENCE = '…Antiplatelet Agents aspirin, cilostazol, clopidogrel, dipyridamole…';
const MATCHED = {
  medications: ['warfarin', 'aspirin'], medicationsChecked: 2, interactionsFound: 1, matched: true, noMatch: [],
  labels: [],
  coMentions: [{
    drug1: 'warfarin', drug2: 'aspirin', severity: 'review-label', effect: 'e',
    matches: [
      { field: 'drug_interactions', matchedTerm: 'aspirin', matchKind: 'name', sentence: WARFARIN_SENTENCE, mentionedIn: 'warfarin', mentions: 'aspirin', label: { name: 'Warfarin Sodium', setId: 's1', effectiveDate: '2025-06-17' } },
      { field: 'warnings', matchedTerm: 'anticoagulant', matchKind: 'class', sentence: 'take a blood thinning (anticoagulant) or steroid drug', mentionedIn: 'aspirin', mentions: 'warfarin', label: { name: 'Low Dose Aspirin', setId: 's2', effectiveDate: '2024-04-16' } },
    ],
  }],
};
const NOMATCH = {
  medications: ['aspirin', 'synthium'], medicationsChecked: 2, interactionsFound: 0, matched: false, labels: [],
  coMentions: [], interactions: [], noMatch: [{ drug1: 'aspirin', drug2: 'synthium', reason: 'no_mention' }],
};

function expectNotGreen() {
  // scope: the whole interaction result + any feedback toast (the Dose button keeps its own accent colour)
  const html = [...document.querySelectorAll('[data-testid="interaction-review-result"], [class*="border-emerald"], [class*="text-green"]')]
    .map((e) => e.outerHTML).join('');
  expect(html).not.toMatch(/green|#86efac|#34d399|emerald/i);
  expect(screen.queryByText(/\d+ major|\d+ moderate|\d+ minor|co-mentions/)).toBeNull();
}

describe('InteractionReviewResult', () => {
  it('matched pair: Review chip, quoted sentence, label name + date, field + what matched', () => {
    render(<InteractionReviewResult result={MATCHED} />);
    expect(screen.getByText('Review')).toBeInTheDocument();
    expect(screen.getByText(`“${WARFARIN_SENTENCE}”`)).toBeInTheDocument();
    expect(screen.getByText(/Warfarin Sodium · label dated 2025-06-17 · drug interactions/)).toBeInTheDocument();
    expect(screen.getByText(/names “aspirin”/)).toBeInTheDocument();
    expect(screen.getByText(/Low Dose Aspirin · label dated 2024-04-16/)).toBeInTheDocument();
    expect(screen.getByText(/matched on class word “anticoagulant”/)).toBeInTheDocument();
    expect(screen.queryByTestId('interaction-no-match')).toBeNull();
    expectNotGreen();
  });

  it('no match: neutral grey sentence, no green, no zero tally', () => {
    render(<InteractionReviewResult result={NOMATCH} drug1="aspirin" drug2="synthium" />);
    const note = screen.getByTestId('interaction-no-match');
    expect(note.textContent).toContain(NO_MATCH_TEXT);
    expect(note.textContent).toContain("That is not proof they're safe; ask a pharmacist.");
    expect(note.className).toContain('text-zinc-400');
    expect(screen.queryByTestId('interaction-review-row')).toBeNull();
    expectNotGreen();
  });

  it('no noMatch list at all (older payload) still shows the neutral sentence, not an empty success', () => {
    render(<InteractionReviewResult result={{ interactionsFound: 0, interactions: [] }} />);
    expect(screen.getByTestId('interaction-no-match').textContent).toContain(NO_MATCH_TEXT);
  });

  it('missing label is said plainly and is not reported as "no mention"', () => {
    render(<InteractionReviewResult result={{ interactionsFound: 0, interactions: [], noMatch: [{ drug1: 'warfarin', drug2: 'zzzz', reason: 'label_not_found', missing: ['zzzz'] }] }} />);
    expect(screen.getByTestId('interaction-no-label').textContent).toMatch(/No FDA label was found for zzzz/);
    expect(screen.queryByTestId('interaction-no-match')).toBeNull();
    expectNotGreen();
  });

  it('falls back to the effect string when a pair has no per-label matches', () => {
    render(<InteractionReviewResult result={{ interactions: [{ drug1: 'a', drug2: 'b', effect: 'Label A names B.' }] }} />);
    expect(screen.getByText('Label A names B.')).toBeInTheDocument();
  });
});

describe('PharmacyActionPanel — interaction screen', () => {
  beforeEach(() => { runDomain.mockReset(); });

  async function runCheck(result: unknown) {
    runDomain.mockResolvedValue({ data: { ok: true, result: { ok: true, result } } });
    render(<PharmacyActionPanel />);
    fireEvent.change(screen.getByPlaceholderText(/Drug A/), { target: { value: 'warfarin' } });
    fireEvent.change(screen.getByPlaceholderText(/Drug B/i), { target: { value: 'aspirin' } });
    fireEvent.click(screen.getByText('Interactions'));
    await waitFor(() => expect(runDomain).toHaveBeenCalled());
  }

  it('matched: shows the label sentence + label name/date, no big number', async () => {
    await runCheck(MATCHED);
    expect(await screen.findByText(`“${WARFARIN_SENTENCE}”`)).toBeInTheDocument();
    expect(screen.getByText(/Warfarin Sodium · label dated 2025-06-17/)).toBeInTheDocument();
    expect(screen.getByText('Review')).toBeInTheDocument();
    expectNotGreen();
  });

  it('no match: neutral grey text, not green, no "0"', async () => {
    await runCheck(NOMATCH);
    const note = await screen.findByTestId('interaction-no-match');
    expect(note.textContent).toContain(NO_MATCH_TEXT);
    expectNotGreen();
    expect(screen.queryByText(/^0$/)).toBeNull();
  });

  it('requires two drugs before calling the macro', () => {
    render(<PharmacyActionPanel />);
    fireEvent.click(screen.getByText('Interactions'));
    expect(runDomain).not.toHaveBeenCalled();
    expect(screen.getByText('Two drugs required.')).toBeInTheDocument();
  });
});

describe('PharmacyActionPanel — the rest of the bench still works', () => {
  beforeEach(() => { runDomain.mockReset(); lensRunMock.mockReset(); apiPost.mockReset(); });
  const env = (result: unknown) => ({ data: { ok: true, result: { ok: true, result } } });
  const type = (ph: RegExp, value: string) => fireEvent.change(screen.getByPlaceholderText(ph), { target: { value } });

  it('label, FAERS and dose render their real results; mint + publish + DM use them', async () => {
    runDomain.mockImplementation(async (_d: string, action: string) => {
      if (action === 'drug-label') return env({ brandName: 'Coumadin', genericName: 'warfarin', route: 'ORAL', rxOtc: 'Rx', indications: 'Anticoagulation', warnings: 'Bleeding', contraindications: 'Pregnancy', dosageAndAdministration: 'Per INR' });
      if (action === 'adverse-events') return env({ drug: 'warfarin', reportCount: 12, topReactions: [{ term: 'HAEMORRHAGE', count: 5 }] });
      if (action === 'dosageCalculator') return env({ weightKg: 70, dosePerKg: 1, singleDose: '70 mg', frequency: 'x2', dailyDose: '140 mg', maxDailyDose: '200 mg', capped: false, disclaimer: '' });
      return { data: { ok: false } };
    });
    lensRunMock.mockResolvedValue({ data: { result: { dtu: { id: 'dtu12345678' } } } });
    apiPost.mockResolvedValue({ data: { ok: true, message: { id: 'm1' } } });
    render(<PharmacyActionPanel />);
    type(/Drug A/, 'warfarin');
    type(/Weight kg/, '70'); type(/mg\/kg/, '1'); type(/freq\/day/, '2'); type(/max mg\/day/, '200');
    fireEvent.click(screen.getByText('Label'));
    expect(await screen.findByText(/Coumadin · Rx · ORAL/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('FAERS'));
    expect(await screen.findByText(/HAEMORRHAGE/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Dose'));
    expect(await screen.findByText('70 mg')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Mint'));
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Publish'));
    await waitFor(() => expect(screen.getByText('Published')).toBeInTheDocument());
    type(/DM recipient/, 'bob');
    fireEvent.click(screen.getByText('DM'));
    await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/api/social/dm', expect.objectContaining({ toUserId: 'bob' })));
  });

  it('DM body never claims a safe screen when the interaction result has no match', async () => {
    runDomain.mockResolvedValue(env(NOMATCH));
    apiPost.mockResolvedValue({ data: { ok: true, message: { id: 'm1' } } });
    render(<PharmacyActionPanel />);
    type(/Drug A/, 'aspirin'); type(/Drug B/i, 'synthium');
    fireEvent.click(screen.getByText('Interactions'));
    await screen.findByTestId('interaction-no-match');
    type(/DM recipient/, 'bob');
    fireEvent.click(screen.getByText('DM'));
    await waitFor(() => expect(apiPost).toHaveBeenCalled());
    expect(apiPost.mock.calls[0][1].content).toContain('no label mention found (not proof of safety)');
  });

  it('counsel prompt carries the honest screen wording; validation + failure paths report errors', async () => {
    runDomain.mockResolvedValue(env(MATCHED));
    lensRunMock.mockResolvedValue({ data: { ok: true, result: { reply: 'Counsel text. This is not medical advice.' } } });
    render(<PharmacyActionPanel />);
    fireEvent.click(screen.getByText('Label'));
    expect(screen.getByText('Drug required.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('FAERS'));
    fireEvent.click(screen.getByText('Publish'));
    expect(screen.getByText('Load a drug label first.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('DM'));
    expect(screen.getByText('Recipient required.')).toBeInTheDocument();
    type(/Drug A/, 'warfarin'); type(/Drug B/i, 'aspirin');
    fireEvent.click(screen.getByText('Interactions'));
    await screen.findByText('Review');
    fireEvent.click(screen.getByText('Counsel'));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalled());
    expect(lensRunMock.mock.calls[0][0].input.task).toContain('1 label mention(s) to review');
    runDomain.mockRejectedValue({ message: 'boom' });
    fireEvent.click(screen.getByText('Label'));
    expect(await screen.findByText('boom')).toBeInTheDocument();
  });
});
