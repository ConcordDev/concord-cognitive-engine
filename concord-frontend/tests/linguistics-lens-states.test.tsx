/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * /lenses/linguistics — Phrasebook four-state contract.
 * Loading / error+Retry refetch / honest empty / populated, all driven
 * through the real phrase-board channel shape (mocked lensRun).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Phrasebook from '@/components/linguistics/Phrasebook';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

const emptyBoard = {
  settings: { myLanguage: null, myCode: null, targetLanguage: null, targetCode: null, weeklyGoal: 20 },
  phrases: [], segments: [], cards: [],
  lexicon: { vocab: [], decks: [] },
  aggregate: { phrases: 0, inked: 0, suggested: 0, vocab: 0, decks: 0, due: 0, mastered: 0, basis: 'Counts by state.' },
  progress: { weekly: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${18 + i}`, reviews: 0, correct: 0 })), reviewsThisWeek: 0, correctThisWeek: 0, accuracyThisWeek: null, weeklyGoal: 20, goalBasis: 'Graded reviews only.' },
  calendar: {},
  note: 'Pencil means suggested — not confirmed yet.',
};
const populatedBoard = {
  ...emptyBoard,
  settings: { myLanguage: 'English', myCode: 'en', targetLanguage: 'Portuguese', targetCode: 'pt', weeklyGoal: 10 },
  phrases: [{ id: 'p1', sourceText: 'Hello', targetText: 'Olá', ipa: null, example: null, state: 'suggested', inked: false, sourceKind: 'operator', level: 0, mastered: false }],
  aggregate: { phrases: 1, inked: 0, suggested: 1, vocab: 0, decks: 0, due: 0, mastered: 0, basis: 'Counts by state.' },
};

describe('linguistics Phrasebook — four UX states', () => {
  beforeEach(() => vi.clearAllMocks());

  it('LOADING: opening state while phrase-board is in flight', () => {
    lensRunMock.mockReturnValue(new Promise(() => {}));
    render(<Phrasebook />);
    expect(screen.getByRole('status')).toHaveTextContent(/Opening the phrasebook/);
    expect(lensRunMock).toHaveBeenCalledWith({ domain: 'linguistics', action: 'phrase-board', input: {}, inlineError: true });
  });

  it('ERROR: real error + Retry re-fetches and recovers to populated', async () => {
    lensRunMock
      .mockRejectedValueOnce(new Error('phrasebook offline'))
      .mockResolvedValue({ data: { ok: true, result: populatedBoard } });
    render(<Phrasebook />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/phrasebook offline/);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Olá')).toBeInTheDocument();
    expect(lensRunMock.mock.calls.filter((c) => (c[0] as any)?.action === 'phrase-board')).toHaveLength(2);
  });

  it('EMPTY: honest first-run asks languages, invents no phrases', async () => {
    lensRunMock.mockResolvedValue({ data: { ok: true, result: emptyBoard } });
    render(<Phrasebook />);
    expect(await screen.findByText(/Choose your languages/)).toBeInTheDocument();
    expect(screen.getByText(/No phrases yet/)).toBeInTheDocument();
    expect(screen.getByText(/0 phrases · 0 inked · 0 in pencil/)).toBeInTheDocument();
  });

  it('POPULATED: pencil phrase renders suggested with confirm action', async () => {
    lensRunMock.mockResolvedValue({ data: { ok: true, result: populatedBoard } });
    render(<Phrasebook />);
    expect(await screen.findByText('Olá')).toBeInTheDocument();
    expect(screen.getAllByText(/Suggested — not confirmed yet/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('button', { name: 'Confirm and ink it' })).toBeInTheDocument();
  });
});
