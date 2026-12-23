// The kitchen's shared state: pantry, recipe photos and the week.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ food: vi.fn(), shrink: vi.fn(async () => 'data:image/jpeg;base64,AA') }));
vi.mock('@/components/food/counter/kitchenApi', async (o) => ({ ...(await o<Record<string, unknown>>()), food: h.food }));
vi.mock('@/lib/media/shrink-photo', () => ({ shrinkPhoto: h.shrink }));

import { usePantry, usePhotos, useWeek } from '@/components/food/counter/useKitchen';

const READ: Record<string, unknown> = {
  'pantry-list': { items: [{ id: 'p1', itemName: 'Rice' }] }, 'pantry-match': { matches: [{ recipeId: 'r1' }] },
  'recipe-photo-list': { photos: [{ id: 'x', recipeId: 'r1', stepNumber: 2, dataUrl: 'step' }, { id: 'y', recipeId: 'r1', stepNumber: null, dataUrl: 'cover' }] },
  'meal-plan-week': { startDate: '2026-01-05', dates: [], cells: [], totalsByDay: {} },
};
let refuse = '';
beforeEach(() => { refuse = ''; h.food.mockReset(); h.food.mockImplementation(async (a: string) => { if (a === refuse) throw new Error('Refused.'); return READ[a] ?? {}; }); });

describe('the pantry', () => {
  it('puts an item back when it could not be deleted', async () => {
    const { result } = renderHook(() => usePantry());
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.matches).toHaveLength(1);
    refuse = 'pantry-delete';
    await act(async () => { await expect(result.current.remove('p1')).rejects.toThrow('Refused.'); });
    expect(result.current.items).toHaveLength(1);
    await act(async () => { await result.current.add({ itemName: 'Beans' }); });
    expect(h.food).toHaveBeenCalledWith('pantry-add', { itemName: 'Beans' });
  });

  it('says when it could not load', async () => {
    refuse = 'pantry-list';
    const { result } = renderHook(() => usePantry());
    await waitFor(() => expect(result.current.error).toBe('Refused.'));
    expect(result.current.loaded).toBe(true);
  });
});

it('shrinks a recipe photo before sending it, and picks the cover over a step photo', async () => {
  const { result } = renderHook(() => usePhotos());
  await waitFor(() => expect(result.current.cover('r1')).toBe('cover'));
  expect(result.current.cover('nope')).toBeNull();
  const file = new File(['x'], 'a.jpg');
  await act(async () => { await result.current.add('r1', file, 'Done'); });
  expect(h.shrink).toHaveBeenCalledWith(file);
  expect(h.food).toHaveBeenCalledWith('recipe-photo-add', { recipeId: 'r1', dataUrl: 'data:image/jpeg;base64,AA', caption: 'Done' });
  await act(async () => { await result.current.remove('y'); });
  expect(h.food).toHaveBeenCalledWith('recipe-photo-delete', { id: 'y' });
});

it('loads the week, and says when it could not', async () => {
  const { result } = renderHook(() => useWeek(new Date(2026, 0, 5)));
  await waitFor(() => expect(result.current.week?.startDate).toBe('2026-01-05'));
  refuse = 'meal-plan-week';
  await act(async () => { await result.current.refresh(); });
  expect(result.current.error).toBe('Refused.');
});
