// FIX-forecast-004 — the 200-char weather-kinds cap was silent
// (dossier 8527, Review 5 re-verification 2026-12-08).
//
// A 600-char weather kind was silently truncated to 200 chars with no
// cap message (stored value 200, not 600). Root cause: the weather-kinds
// input carries maxLength={BOUNDS.TITLE} (200), which the browser
// enforces silently — a 600-char paste lands as 200 chars and the
// subscription saves with no indication that 400 chars were dropped.
// Defect class: silent wrong answers (silent truncation).
//
// The cap itself stands (BOUNDS.TITLE policy); the fix discloses it:
// the component enforces the cap in state as well as the DOM attribute,
// and a visible cap message appears the moment the field reaches the
// cap. These pins FAIL on the pre-fix component (no message, and the
// state holds whatever the DOM hands it) and PASS with the fix.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';

vi.mock('@/hooks/useSocket', () => ({
  useSocket: () => ({
    socket: null, isConnected: true, status: 'connected',
    connect: vi.fn(), disconnect: vi.fn(), emit: vi.fn(), on: vi.fn(), off: vi.fn(),
  }),
}));

const addToastMock = vi.fn();
vi.mock('@/store/ui', () => ({
  useUIStore: (selector?: (s: Record<string, unknown>) => unknown) => {
    const state = { addToast: addToastMock, removeToast: vi.fn(), toasts: [] };
    return typeof selector === 'function' ? selector(state) : state;
  },
}));

type LensRunResult = { data: { ok: boolean; result: unknown; error?: string | null } };
const lensRunMock = vi.fn<(...args: unknown[]) => Promise<LensRunResult>>();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { AlertSubscriptions } from '@/components/forecast/AlertSubscriptions';

const WORLD = 'concordia-hub';

async function openWeatherKindsInput() {
  render(<AlertSubscriptions worldId={WORLD} />);
  const trigger = await screen.findByLabelText(/Trigger/);
  await act(async () => {
    fireEvent.change(trigger, { target: { value: 'weather' } });
  });
  return screen.getByPlaceholderText('storm, snow, fog') as HTMLInputElement;
}

describe('AlertSubscriptions — weather-kinds cap message (FIX-forecast-004)', () => {
  beforeEach(() => {
    lensRunMock.mockClear();
    addToastMock.mockClear();
    lensRunMock.mockImplementation(async (...args: unknown[]) => {
      const [domain, action] = args as [string, string];
      if (domain === 'forecast' && action === 'listAlerts') {
        return { data: { ok: true, result: { ok: true, subscriptions: [], count: 0 } } };
      }
      return { data: { ok: true, result: null } };
    });
  });

  it('a 600-char paste lands as 200 chars AND a visible cap message appears', async () => {
    const input = await openWeatherKindsInput();
    await act(async () => {
      fireEvent.change(input, { target: { value: 'k'.repeat(600) } });
    });
    expect(input.value.length).toBe(200);
    expect(input.value).toBe('k'.repeat(200));
    const message = screen.getByText(/capped at 200 characters/i);
    expect(message).toBeInTheDocument();
    expect(message).toHaveTextContent(/not saved/i);
  });

  it('a short value shows no cap message', async () => {
    const input = await openWeatherKindsInput();
    await act(async () => {
      fireEvent.change(input, { target: { value: 'storm, snow' } });
    });
    expect(input.value).toBe('storm, snow');
    expect(screen.queryByText(/capped at 200 characters/i)).not.toBeInTheDocument();
  });

  it('exactly 200 chars shows the cap message (the field is full)', async () => {
    const input = await openWeatherKindsInput();
    await act(async () => {
      fireEvent.change(input, { target: { value: 'k'.repeat(200) } });
    });
    expect(input.value.length).toBe(200);
    expect(screen.getByText(/capped at 200 characters/i)).toBeInTheDocument();
  });
});
