/// <reference types="@testing-library/jest-dom/vitest" />
// BrainModePanel — Private Mode / High Power Mode Settings surface.
//
// Task #29 of the Private Mode / High Power Mode plan. Pins:
//   1. Loads byo_keys.get_brain_mode on mount and reflects Private by
//      default (aria-pressed).
//   2. Both disclosure blocks render the approved copy verbatim -- same
//      bar as the onboarding screen's test: named providers + the
//      training-tradeoff sentence must actually be on screen, not just
//      "the toggle works".
//   3. Clicking a mode calls byo_keys.set_brain_mode with the right
//      payload and updates the "current mode" badge.
//   4. onModeChange fires with the loaded/saved mode so a parent (the
//      byo-keys lens page) can gray out the BYO slot cards.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { BrainModePanel } from './BrainModePanel';

describe('BrainModePanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads get_brain_mode on mount and shows Private as active by default', async () => {
    lensRunMock.mockResolvedValue({
      data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null }, error: null },
    });

    render(<BrainModePanel />);

    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('byo_keys', 'get_brain_mode', {}));
    expect(await screen.findByTestId('brain-mode-current')).toHaveTextContent('STANDARD');
    expect(screen.getByTestId('brain-mode-select-private')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('brain-mode-select-high-power')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('brain-mode-private-note')).toBeInTheDocument();
  });

  it('reflects a High Power state loaded from the backend', async () => {
    lensRunMock.mockResolvedValue({
      data: { ok: true, result: { brainMode: 'high_power', brainModeSetAt: 123 }, error: null },
    });

    render(<BrainModePanel />);

    expect(await screen.findByTestId('brain-mode-current')).toHaveTextContent('HIGH POWER');
    expect(screen.getByTestId('brain-mode-select-high-power')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('brain-mode-private-note')).toBeNull();
  });

  it('renders the Private disclosure with the outside-hosting disclosure, and no promise that nothing leaves', async () => {
    lensRunMock.mockResolvedValue({
      data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null }, error: null },
    });
    render(<BrainModePanel />);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalled());
    expect(screen.getByText(/runs on a cloud model from an outside provider/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/No exceptions|our hardware|local only|nothing leaves/i);
  });

  it('renders the High Power disclosure naming the actual providers and the training tradeoff', async () => {
    lensRunMock.mockResolvedValue({
      data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null }, error: null },
    });
    render(<BrainModePanel />);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalled());
    expect(screen.getByText(/Google Gemini, Mistral, and Groq/)).toBeInTheDocument();
    expect(screen.getByText(/Groq does.*not, Gemini and Mistral.s free tiers do\./)).toBeInTheDocument();
    expect(screen.getByText(/Some of these providers may use your messages to improve their own AI models/)).toBeInTheDocument();
  });

  it('clicking High Power calls set_brain_mode with the right payload and updates the badge', async () => {
    lensRunMock.mockResolvedValueOnce({
      data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null }, error: null },
    });
    lensRunMock.mockResolvedValueOnce({
      data: { ok: true, result: { brainMode: 'high_power', brainModeSetAt: 456 }, error: null },
    });

    render(<BrainModePanel />);
    await waitFor(() => expect(screen.getByTestId('brain-mode-current')).toHaveTextContent('STANDARD'));

    fireEvent.click(screen.getByTestId('brain-mode-select-high-power'));
    expect(screen.getByTestId('brain-mode-confirm')).toBeInTheDocument();
    expect(screen.getByTestId('brain-mode-confirm-copy')).toHaveTextContent(/Google Gemini, Mistral, and Groq/);
    expect(lensRunMock).not.toHaveBeenCalledWith('byo_keys', 'set_brain_mode', expect.anything());

    fireEvent.click(screen.getByTestId('brain-mode-confirm-high-power'));

    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('byo_keys', 'set_brain_mode', { brainMode: 'high_power' }));
    await waitFor(() => expect(screen.getByTestId('brain-mode-current')).toHaveTextContent('HIGH POWER'));
  });

  it('staying private from the confirm dialog does not call set_brain_mode', async () => {
    lensRunMock.mockResolvedValue({
      data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null }, error: null },
    });
    render(<BrainModePanel />);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('brain-mode-select-high-power'));
    fireEvent.click(screen.getByTestId('brain-mode-cancel-high-power'));

    expect(screen.queryByTestId('brain-mode-confirm')).toBeNull();
    expect(lensRunMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('brain-mode-current')).toHaveTextContent('STANDARD');
  });

  it('switching from High Power back to Private writes immediately, with no confirm', async () => {
    lensRunMock.mockResolvedValueOnce({
      data: { ok: true, result: { brainMode: 'high_power', brainModeSetAt: 1 }, error: null },
    });
    lensRunMock.mockResolvedValueOnce({
      data: { ok: true, result: { brainMode: 'private', brainModeSetAt: 2 }, error: null },
    });
    render(<BrainModePanel />);
    await waitFor(() => expect(screen.getByTestId('brain-mode-current')).toHaveTextContent('HIGH POWER'));

    fireEvent.click(screen.getByTestId('brain-mode-select-private'));

    expect(screen.queryByTestId('brain-mode-confirm')).toBeNull();
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('byo_keys', 'set_brain_mode', { brainMode: 'private' }));
  });

  it('compact High Power also waits for the named-provider confirm', async () => {
    lensRunMock.mockResolvedValueOnce({
      data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null }, error: null },
    });
    lensRunMock.mockResolvedValueOnce({
      data: { ok: true, result: { brainMode: 'high_power', brainModeSetAt: 9 }, error: null },
    });
    render(<BrainModePanel compact />);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('brain-mode-panel'));
    expect(screen.getByTestId('brain-mode-confirm')).toHaveTextContent(/Google Gemini, Mistral, and Groq/);
    expect(lensRunMock).not.toHaveBeenCalledWith('byo_keys', 'set_brain_mode', expect.anything());

    fireEvent.click(screen.getByTestId('brain-mode-confirm-high-power'));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('byo_keys', 'set_brain_mode', { brainMode: 'high_power' }));
  });

  it('calls onModeChange with the loaded mode and again after a save', async () => {
    lensRunMock.mockResolvedValueOnce({
      data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null }, error: null },
    });
    lensRunMock.mockResolvedValueOnce({
      data: { ok: true, result: { brainMode: 'high_power', brainModeSetAt: 456 }, error: null },
    });
    const onModeChange = vi.fn();

    render(<BrainModePanel onModeChange={onModeChange} />);
    await waitFor(() => expect(onModeChange).toHaveBeenCalledWith('private'));

    fireEvent.click(screen.getByTestId('brain-mode-select-high-power'));
    expect(onModeChange).not.toHaveBeenCalledWith('high_power');
    fireEvent.click(screen.getByTestId('brain-mode-confirm-high-power'));
    await waitFor(() => expect(onModeChange).toHaveBeenCalledWith('high_power'));
  });

  it('clicking the already-active mode does not re-issue a write', async () => {
    lensRunMock.mockResolvedValue({
      data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null }, error: null },
    });
    render(<BrainModePanel />);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId('brain-mode-select-private'));
    // Give any accidental async write a tick to fire, then assert it didn't.
    await new Promise((r) => setTimeout(r, 10));
    expect(lensRunMock).toHaveBeenCalledTimes(1);
  });

  it('shows an error message when set_brain_mode fails', async () => {
    lensRunMock.mockResolvedValueOnce({
      data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null }, error: null },
    });
    lensRunMock.mockResolvedValueOnce({
      data: { ok: false, result: null, error: 'invalid_brain_mode' },
    });

    render(<BrainModePanel />);
    await waitFor(() => expect(screen.getByTestId('brain-mode-current')).toHaveTextContent('STANDARD'));

    fireEvent.click(screen.getByTestId('brain-mode-select-high-power'));
    fireEvent.click(screen.getByTestId('brain-mode-confirm-high-power'));

    expect(await screen.findByTestId('brain-mode-error')).toHaveTextContent('invalid_brain_mode');
    // The badge must NOT have flipped on a failed write.
    expect(screen.getByTestId('brain-mode-current')).toHaveTextContent('STANDARD');
  });

  describe('rollout gate (CONCORD_HIGH_POWER_ALLOWLIST, highPowerAllowed from get_brain_mode)', () => {
    it('disables the High Power button and shows a gated note when highPowerAllowed is false', async () => {
      lensRunMock.mockResolvedValue({
        data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null, highPowerAllowed: false }, error: null },
      });
      render(<BrainModePanel />);
      await waitFor(() => expect(screen.getByTestId('brain-mode-select-high-power')).toBeDisabled());
      expect(screen.getByTestId('brain-mode-high-power-gated')).toBeInTheDocument();
    });

    it('clicking a gated High Power button never calls set_brain_mode', async () => {
      lensRunMock.mockResolvedValue({
        data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null, highPowerAllowed: false }, error: null },
      });
      render(<BrainModePanel />);
      await waitFor(() => expect(lensRunMock).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByTestId('brain-mode-select-high-power'));
      await new Promise((r) => setTimeout(r, 10));
      expect(lensRunMock).toHaveBeenCalledTimes(1); // only the initial get_brain_mode load
    });

    it('is enabled and shows no gated note when highPowerAllowed is true', async () => {
      lensRunMock.mockResolvedValue({
        data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null, highPowerAllowed: true }, error: null },
      });
      render(<BrainModePanel />);
      await waitFor(() => expect(screen.getByTestId('brain-mode-current')).toBeInTheDocument());
      expect(screen.getByTestId('brain-mode-select-high-power')).not.toBeDisabled();
      expect(screen.queryByTestId('brain-mode-high-power-gated')).toBeNull();
    });

    it('defaults permissive (not disabled) when the backend omits highPowerAllowed', async () => {
      lensRunMock.mockResolvedValue({
        data: { ok: true, result: { brainMode: 'private', brainModeSetAt: null }, error: null },
      });
      render(<BrainModePanel />);
      await waitFor(() => expect(screen.getByTestId('brain-mode-current')).toBeInTheDocument());
      expect(screen.getByTestId('brain-mode-select-high-power')).not.toBeDisabled();
    });
  });

  describe('unknown / stale mode (chat said Private while the account was High Power)', () => {
    it('a failed read shows UNKNOWN, not PRIVATE, and choosing Private still writes', async () => {
      lensRunMock.mockResolvedValueOnce({ data: { ok: false, result: null, error: 'network error' } });
      lensRunMock.mockResolvedValueOnce({
        data: { ok: true, result: { brainMode: 'private', brainModeSetAt: 5 }, error: null },
      });
      render(<BrainModePanel />);
      expect(await screen.findByTestId('brain-mode-current')).toHaveTextContent('UNKNOWN');
      expect(screen.getByTestId('brain-mode-select-private')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByTestId('brain-mode-private-note')).toBeNull();

      fireEvent.click(screen.getByTestId('brain-mode-select-private'));
      await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('byo_keys', 'set_brain_mode', { brainMode: 'private' }));
      await waitFor(() => expect(screen.getByTestId('brain-mode-current')).toHaveTextContent('STANDARD'));
    });

    it('compact pill always shows a text label, including High Power', async () => {
      lensRunMock.mockResolvedValue({
        data: { ok: true, result: { brainMode: 'high_power', brainModeSetAt: 1 }, error: null },
      });
      render(<BrainModePanel compact />);
      await waitFor(() => expect(screen.getByTestId('brain-mode-pill-label')).toHaveTextContent('High Power'));
      expect(screen.getByTestId('brain-mode-pill-label').className).not.toMatch(/\bhidden\b/);
    });

    it('compact pill with an unreadable mode says so and a tap sets Private without a confirm', async () => {
      lensRunMock.mockResolvedValueOnce({ data: { ok: false, result: null, error: 'network error' } });
      lensRunMock.mockResolvedValueOnce({
        data: { ok: true, result: { brainMode: 'private', brainModeSetAt: 7 }, error: null },
      });
      render(<BrainModePanel compact />);
      await waitFor(() => expect(screen.getByTestId('brain-mode-pill-label')).toHaveTextContent('Mode?'));

      fireEvent.click(screen.getByTestId('brain-mode-panel'));
      expect(screen.queryByTestId('brain-mode-confirm')).toBeNull();
      await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('byo_keys', 'set_brain_mode', { brainMode: 'private' }));
      await waitFor(() => expect(screen.getByTestId('brain-mode-pill-label')).toHaveTextContent('Standard'));
    });

    it('re-reads the mode when the tab regains focus (changed on another device)', async () => {
      lensRunMock.mockResolvedValueOnce({
        data: { ok: true, result: { brainMode: 'private', brainModeSetAt: 1 }, error: null },
      });
      lensRunMock.mockResolvedValueOnce({
        data: { ok: true, result: { brainMode: 'high_power', brainModeSetAt: 2 }, error: null },
      });
      render(<BrainModePanel compact />);
      await waitFor(() => expect(screen.getByTestId('brain-mode-pill-label')).toHaveTextContent('Standard'));

      fireEvent.focus(window);
      await waitFor(() => expect(screen.getByTestId('brain-mode-pill-label')).toHaveTextContent('High Power'));
      expect(lensRunMock).toHaveBeenCalledTimes(2);
    });
  });
});
