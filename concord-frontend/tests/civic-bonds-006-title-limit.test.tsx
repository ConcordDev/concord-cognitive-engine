/**
 * FIX-civic-bonds-006 — the create title field mirrors the macro's 200-char
 * cap: an over-long title is truncated visibly with a counter instead of
 * posting 251 chars and surfacing the raw "Input too long" server error.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, act, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { username: 'tester' } }) }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

const addToastMock = vi.fn();
vi.mock('@/store/ui', () => ({
  useUIStore: (selector: (s: { addToast: typeof addToastMock }) => unknown) =>
    selector({ addToast: addToastMock }),
}));

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import CivicBondsLens from '@/app/lenses/civic-bonds/page';

beforeEach(() => {
  lensRunMock.mockReset();
  addToastMock.mockClear();
});

describe('civic-bonds create title limit (FIX-civic-bonds-006)', () => {
  it('truncates a 251-char title to 200 with a visible counter and posts no over-long title', async () => {
    lensRunMock.mockImplementation((_d: string, action: string) => {
      if (action === 'list') return Promise.resolve({ data: { result: { ok: true, bonds: [] } } });
      if (action === 'create') return Promise.resolve({ data: { result: { ok: true, bondId: 'b_new' } } });
      if (action === 'scopes') return Promise.resolve({ data: { result: { ok: true, scopes: [] } } });
      return Promise.resolve({ data: { result: { ok: true } } });
    });
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CivicBondsLens />); });
    await waitFor(() => expect(view!.getByTestId('civic-bonds-create')).toBeInTheDocument());

    const input = view!.getByLabelText('Bond title') as HTMLInputElement;
    expect(input.maxLength).toBe(200);
    await act(async () => {
      fireEvent.change(input, { target: { value: 'x'.repeat(251) } });
    });

    expect(input.value).toHaveLength(200);
    expect(view!.getByTestId('civic-bonds-title-counter').textContent).toBe('200/200');

    await act(async () => { fireEvent.click(view!.getByTestId('civic-bonds-create-submit')); });
    await waitFor(() =>
      expect(
        lensRunMock.mock.calls.some(
          (c) => c[1] === 'create' && typeof c[2]?.title === 'string' && (c[2].title as string).length === 200,
        ),
      ).toBe(true),
    );
    expect(
      addToastMock.mock.calls.some((c) => String(c[0]?.message || '').includes('Input too long')),
    ).toBe(false);
  });
});
