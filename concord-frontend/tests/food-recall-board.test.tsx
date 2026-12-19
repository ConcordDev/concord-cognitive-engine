import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';

type Rec = Record<string, unknown>;
let recallResp: Rec = { ok: true, result: { source: 'U.S. FDA (openFDA food enforcement reports)', fetchedAt: '2026-12-19T10:00:00Z', recalls: [
  { id: 'F-1', product: 'Frozen spinach, 12 oz', reason: 'Listeria', firm: 'Green Co', classification: 'Class II', status: 'Ongoing', distribution: 'CA', reportDate: '2026-12-08', pantryHits: [] },
  { id: 'F-2', product: 'Organic Peanut Butter, 16 oz', reason: 'Possible Salmonella', firm: 'Acme', classification: 'Class I', status: 'Ongoing', distribution: 'Nationwide', reportDate: '2026-12-10', pantryHits: ['peanut butter'] },
] } };
const run = vi.fn(async (_d: string, action: string) => {
  if (action === 'food-recalls') return { data: recallResp };
  const empty: Record<string, Rec> = {
    'pantry-list': { items: [{ id: 'p1', itemName: 'peanut butter', qty: 1, unit: 'jar', location: 'pantry', state: 'ok', purchaseDate: '2026-12-01', expirationDate: null }] },
    'pantry-match': { matches: [] }, 'recipe-list': { recipes: [] }, 'household-allergens-get': { allergens: [], known: [] }, 'allergen-check': { flagged: [] },
    'recipe-photo-list': { photos: [] }, 'meal-plan-week': { startDate: '2026-12-14', dates: [], cells: [], totalsByDay: {} },
  };
  if (empty[action]) return { data: { ok: true, result: empty[action] } };
  return { data: { ok: false, error: 'unknown' } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (d: string, a: string, i: Rec) => run(d, a, i), api: {} }));

import { CounterApp } from '@/components/food/counter/CounterApp';

beforeEach(() => run.mockClear());

describe('Pantry recall board (FDA)', () => {
  it('lists recalls, puts the one naming a pantry item first, and says it is only a prompt', async () => {
    render(<CounterApp initialRoom="pantry" />);
    const board = await screen.findByTestId('recall-board');
    expect(await within(board).findByTestId('recall-hits')).toHaveTextContent('1 recall names something in your pantry. Check the label.');
    const items = within(board).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Organic Peanut Butter');
    expect(items[0]).toHaveTextContent('Mentions your peanut butter.');
    expect(items[0]).toHaveTextContent('Class I (serious risk)');
    expect(board).toHaveTextContent('a match is not proof yours is affected');
  });

  it('a dead feed says so', async () => {
    recallResp = { ok: false, error: 'recalls_unavailable', message: "The FDA recall feed didn't answer. Try again later." };
    render(<CounterApp initialRoom="pantry" />);
    const board = await screen.findByTestId('recall-board');
    expect(await within(board).findByRole('alert')).toHaveTextContent("The FDA recall feed didn't answer.");
  });
});
