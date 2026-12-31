/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Phrasebook from '@/components/linguistics/Phrasebook';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

const board = {
  settings: { myLanguage: 'English', myCode: 'en', targetLanguage: 'Portuguese', targetCode: 'pt', weeklyGoal: 10 },
  phrases: [
    { id: 'p1', sourceText: 'Where is the station?', targetText: 'Onde fica a estação?', ipa: 'ˈõdʒi ˈfikɐ ɐ istaˈsɐ̃w', example: null, state: 'inked', inked: true, sourceKind: 'operator', level: 5, mastered: true },
    { id: 'p2', sourceText: 'Good morning', targetText: 'Bom dia', ipa: null, example: null, state: 'suggested', inked: false, sourceKind: 'machine', level: 0, mastered: false },
  ],
  segments: [
    { id: 's1', sourceText: 'Thank you', targetText: 'Obrigado', sourceKind: 'machine', model: 'test-model', chars: 9, state: 'suggested', inked: false },
  ],
  cards: [
    { kind: 'phrase', id: 'p1', front: 'Where is the station?', back: 'Onde fica a estação?', ipa: 'ˈõdʒi', example: null, level: 5, dueNow: true, mastered: true },
    { kind: 'vocab', id: 'v1', front: 'comboio', back: 'train', ipa: null, example: null, level: 1, dueNow: true, mastered: false },
  ],
  lexicon: {
    vocab: [{ id: 'v1', word: 'comboio', definition: 'train', partOfSpeech: 'noun', example: null, etymology: null, ipa: null, level: 1, mastered: false, legacy: true }],
    decks: [{ id: 'd1', name: 'TEST Travel', theme: 'travel', wordCount: 1, mastered: 0 }],
  },
  aggregate: { phrases: 2, inked: 1, suggested: 1, vocab: 1, decks: 1, due: 2, mastered: 1, basis: 'Phrases count phrasebook entries by pencil/ink state; vocab and decks are counted separately.' },
  progress: {
    weekly: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${18 + i}`, reviews: i === 6 ? 6 : 0, correct: i === 6 ? 5 : 0 })),
    reviewsThisWeek: 6, correctThisWeek: 5, accuracyThisWeek: 83, weeklyGoal: 10,
    goalBasis: 'Reviews are graded card events recorded in the last 7 days including today. No streak punishment, points or badges are shown here.',
  },
  calendar: {},
  note: 'Pencil means suggested — not confirmed yet. Ink means you confirmed it and the server stored it. Machine translation stays pencil and never inks itself.',
};

describe('Language Phrasebook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lensRunMock.mockResolvedValue({ data: { ok: true, result: board } });
  });

  it('learn spread: rooms once, pencil vs ink explicit, IPA only where recorded, no invented audio/native claim', async () => {
    render(<Phrasebook />);
    expect(await screen.findByText(/2 phrases · 1 inked · 1 in pencil · 2 cards due · 1 mastered · 1 lexicon words/)).toBeInTheDocument();
    for (const room of ['Learn', 'Cards', 'Translate', 'Lexicon', 'Progress']) {
      expect(screen.getAllByRole('button', { name: room })).toHaveLength(1);
    }
    expect(screen.getByText('My language · left page')).toBeInTheDocument();
    expect(screen.getByText('Other language · right page')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'English' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Portuguese' })).toBeInTheDocument();
    expect(screen.getByText(/showing 2 of 2 phrases/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review now' })).toBeInTheDocument();
    expect(screen.getByText(/Suggested — not confirmed yet · machine/)).toBeInTheDocument();
    expect(screen.getByText(/Inked — confirmed by you/)).toBeInTheDocument();
    expect(screen.getByText('IPA not recorded — never invented here')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Confirm and ink it' })).toHaveLength(1);
    expect(screen.queryByText(/native recording|native speaker audio/i)).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Speak (device voice)' }).length).toBeGreaterThanOrEqual(2);
  });

  it('cards only from inked phrases + lexicon, reveal then Again/Good/Easy, mastered named', async () => {
    render(<Phrasebook />);
    await screen.findByText(/2 phrases · 1 inked · 1 in pencil/);
    fireEvent.click(screen.getByRole('button', { name: 'Cards' }));
    expect(await screen.findByText(/Today's review queue · 2 due/)).toBeInTheDocument();
    expect(screen.getByText(/pencil suggestions are not drilled as fact/)).toBeInTheDocument();
    expect(screen.getByText(/level 5 · mastered/)).toBeInTheDocument();
    expect(screen.queryByText('Bom dia')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Reveal answer' })[0]);
    expect(screen.getByText('Onde fica a estação?')).toBeInTheDocument();
    for (const grade of ['Again', 'Good', 'Easy']) {
      expect(screen.getAllByRole('button', { name: grade })).toHaveLength(2);
    }
  });

  it('translate segment stays pencil with model/chars; lexicon and progress counts derive from records', async () => {
    render(<Phrasebook />);
    await screen.findByText(/2 phrases · 1 inked · 1 in pencil/);
    fireEvent.click(screen.getByRole('button', { name: 'Translate' }));
    expect(await screen.findByText(/Machine output stays pencil grey/)).toBeInTheDocument();
    expect(screen.getByText(/Suggested — not confirmed yet · machine · test-model · 9 chars/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Text to translate'), { target: { value: 'Hello there' } });
    expect(screen.getByText('11 characters (counted from your text)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Lexicon' }));
    expect(await screen.findByText(/Lexicon · showing 1 of 1 words/)).toBeInTheDocument();
    expect(screen.getByText('comboio')).toBeInTheDocument();
    expect(screen.getByText(/No definition is auto-fetched or invented/)).toBeInTheDocument();
    expect(screen.getByLabelText('Deck')).toHaveClass('min-h-11');

    fireEvent.click(screen.getByRole('button', { name: 'Progress' }));
    expect(await screen.findByText(/6 reviews · 5 correct · 83% accuracy · goal 10 reviews\/week/)).toBeInTheDocument();
    expect(screen.getByText(/No streak punishment, points or badges/)).toBeInTheDocument();
    expect(screen.getByText(/Messages partner practice/)).toBeInTheDocument();
    expect(screen.getByText(/link only — nobody is contacted/)).toBeInTheDocument();
  });

  it('standing: every call is inlineError spec; held no-meaning cards named', async () => {
    const held = { ...board, aggregate: { ...board.aggregate, cardsHeldNoMeaning: 2 } };
    lensRunMock.mockResolvedValue({ data: { ok: true, result: held } });
    render(<Phrasebook />);
    expect(await screen.findByText(/2 phrases · 1 inked/)).toBeInTheDocument();
    expect(lensRunMock.mock.calls.every((c: any[]) => c[0] && typeof c[0] === 'object' && c[0].inlineError === true && c[0].domain === 'linguistics')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cards' }));
    expect(await screen.findByText(/2 lexicon word\(s\) held from cards/)).toBeInTheDocument();
  });

  it('audit P2-5: held lexicon word can gain a meaning and be deleted from Lexicon', async () => {
    const heldBoard = {
      ...board,
      lexicon: {
        vocab: [{ id: 'v9', word: 'madrugada', definition: null, partOfSpeech: null, example: null, etymology: null, ipa: null, level: 0, mastered: false, legacy: true }],
        decks: [],
      },
      aggregate: { ...board.aggregate, vocab: 1, decks: 0, cardsHeldNoMeaning: 1 },
    };
    lensRunMock.mockResolvedValue({ data: { ok: true, result: heldBoard } });
    render(<Phrasebook />);
    expect(await screen.findByText(/2 phrases · 1 inked/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lexicon' }));
    expect(await screen.findByText(/Held from cards — no meaning recorded yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit meaning for madrugada' }));
    fireEvent.change(screen.getByLabelText('Meaning for madrugada'), { target: { value: 'the small hours before dawn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save meaning for madrugada' }));
    expect(lensRunMock.mock.calls.some((c: any[]) => c[0]?.action === 'phrase-vocab-update'
      && c[0]?.inlineError === true
      && c[0]?.input?.id === 'v9'
      && c[0]?.input?.definition === 'the small hours before dawn')).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete word madrugada' }));
    // The delete asks on the page first; the second press deletes.
    fireEvent.click(screen.getByRole('button', { name: 'Delete word' }));
    await vi.waitFor(() => expect(lensRunMock.mock.calls.some((c: any[]) => c[0]?.action === 'phrase-vocab-delete'
      && c[0]?.inlineError === true && c[0]?.input?.id === 'v9')).toBe(true));
  });
});

describe('phrasebook deletes ask first', () => {
  it('Delete word asks inline; Keep cancels; the second press deletes', async () => {
    lensRunMock.mockReset();
    lensRunMock.mockResolvedValue({ data: { ok: true, result: board } });
    render(<Phrasebook />);
    fireEvent.click(await screen.findByRole('button', { name: 'Lexicon' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete word comboio' }));
    const deletes = () => lensRunMock.mock.calls.filter((c: any[]) => (c[0]?.action ?? c[1]) === "phrase-vocab-delete").length;
    expect(deletes()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete word comboio' }));
    expect(screen.getByRole('alertdialog', { name: 'Delete “comboio” from your lexicon?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete word' }));
    await vi.waitFor(() => expect(deletes()).toBe(1));
  });
});
