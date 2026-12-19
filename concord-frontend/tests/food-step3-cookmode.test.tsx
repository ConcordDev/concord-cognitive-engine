import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { CookMode } from '@/components/food/counter/CookMode';
import type { Recipe } from '@/components/food/counter/lib';

const recipe = {
  id: 'a', title: 'Roast chicken', servings: 4, slot: '', prepMin: 0, cookMin: 0, notes: '', tags: [],
  ingredients: [{ item: 'flour', qty: 2, unit: 'cup' }, { item: 'a pinch of salt', qty: null, unit: '', raw: 'a pinch of salt' }],
  steps: ['Chop the onions.', 'Roast the chicken for 1 hour.', 'Rest it for 10 minutes or 2 min more.'],
  sourceUrl: '', sourceDomain: '', calories: 0, protein: 0, carbs: 0, fat: 0, avgRating: 0, ratingCount: 0, cookCount: 0, lastCookedAt: null, photoCount: 0,
} as Recipe;

afterEach(() => { vi.useRealTimers(); });

describe('Food step 3 — Cook Mode', () => {
  it('shows one step at a time with Next and Back', () => {
    render(<CookMode recipe={recipe} servings={4} onClose={() => {}} onDone={async () => {}} />);
    expect(screen.getByText('Chop the onions.')).toHaveClass('ct-cook-step');
    // The next step is shown only as a small "Coming up" preview, not as the step to do.
    expect(screen.getByText(/Roast the chicken/).closest('.ct-up-next')).not.toBeNull();
    expect(screen.getAllByText(/Roast the chicken/)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/Roast the chicken/)).toBeInTheDocument();
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument();
  });

  it('shows the USDA poultry temperature on a chicken step only', () => {
    render(<CookMode recipe={recipe} servings={4} onClose={() => {}} onDone={async () => {}} />);
    expect(screen.queryByTestId('safe-temp')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('safe-temp')).toHaveTextContent('165°F / 74°C');
  });

  it('timer chips come from the step text and run from an end time', () => {
    vi.useFakeTimers();
    render(<CookMode recipe={recipe} servings={4} onClose={() => {}} onDone={async () => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: /Start 1:00:00/ }));
    expect(screen.getByRole('timer')).toHaveTextContent('1:00:00');
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByRole('timer')).toHaveTextContent('59:55');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('timer')).toBeNull();
  });

  it('a finished timer says Time\'s up', () => {
    vi.useFakeTimers();
    render(<CookMode recipe={recipe} servings={4} onClose={() => {}} onDone={async () => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: /Start 2:00/ }));
    act(() => { vi.advanceTimersByTime(121000); });
    expect(screen.getByRole('timer')).toHaveTextContent("Time's up");
  });

  it('ingredients are scaled to the chosen servings', () => {
    render(<CookMode recipe={recipe} servings={8} onClose={() => {}} onDone={async () => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ingredients' }));
    expect(screen.getByText('4 cup flour')).toBeInTheDocument();
    expect(screen.getByText('a pinch of salt')).toBeInTheDocument();
  });

  it('finishing records the cook; a failure is shown, not hidden', async () => {
    const onDone = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    render(<CookMode recipe={recipe} servings={4} onClose={() => {}} onDone={onDone} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish, I cooked it' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('offline');
    fireEvent.click(screen.getByRole('button', { name: 'Finish, I cooked it' }));
    await waitFor(() => expect(screen.getByText('Done. Enjoy it.')).toBeInTheDocument());
  });

  it('says so when the browser cannot keep the screen on', () => {
    render(<CookMode recipe={recipe} servings={4} onClose={() => {}} onDone={async () => {}} />);
    expect(screen.getByText(/cannot keep the screen on/)).toBeInTheDocument();
  });

  it('keeps the screen on when the browser allows it, and lets go on close', async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    const request = vi.fn().mockResolvedValue({ release, addEventListener: () => {} });
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    const { unmount } = render(<CookMode recipe={recipe} servings={4} onClose={() => {}} onDone={async () => {}} />);
    await waitFor(() => expect(request).toHaveBeenCalledWith('screen'));
    expect(screen.queryByText(/cannot keep the screen on/)).toBeNull();
    unmount();
    await waitFor(() => expect(release).toHaveBeenCalled());
    // @ts-expect-error cleanup
    delete navigator.wakeLock;
  });
});
