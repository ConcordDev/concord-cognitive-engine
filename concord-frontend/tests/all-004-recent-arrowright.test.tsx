/**
 * FIX-all-004 pin: ArrowRight from the Recent tab lands focus AND
 * aria-selected on Most used — with AppShell's capture-phase overlay
 * keyboard installed (the double-toggle that sent it back to Recent).
 *
 * The capture listener (installOverlayKeyboard, document capture) moves
 * focus to the next tab, clicks it, and preventDefaults. In a real
 * browser the click commits the mode change synchronously (discrete
 * event), so the component's own bubble-phase onTabKeyDown must NOT act
 * on the same keypress — it would read the fresh state and toggle back.
 * The fix is the `e.defaultPrevented` early return in onTabKeyDown.
 *
 * Why the pin is split in two:
 * - The MECHANISM test (first) is the discriminating pin. It dispatches
 *   an ArrowRight that is already defaultPrevented — the state the
 *   capture handler leaves behind — and asserts the component does NOT
 *   change the mode. Fixed passes; pristine fails (it toggles).
 * - The INTEGRATED tests (second, third) install the capture listener
 *   and assert the end-to-end behaviour. They PASS ON PRISTINE TOO in
 *   jsdom: @testing-library/react's act() batches the click's setMode
 *   with the keydown's setMode, so both compute the same next value and
 *   the double-toggle never fires here. A real browser does not batch
 *   across the synchronous click dispatch, which is why the defect
 *   reproduced live and not in jsdom. The integrated tests document the
 *   behaviour; the mechanism test is the pin that guards the fix.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { installOverlayKeyboard } from '@/lib/a11y/overlay-keyboard';
import { RecentLensesStrip } from '@/components/all/RecentLensesStrip';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({
    ok: true,
    data: {
      ok: true,
      result: {
        mode: 'recent',
        recent: [
          { lensId: 'music', count: 3, lastAt: '2026-12-08T10:00:00.000Z', firstAt: '2026-12-01T10:00:00.000Z' },
        ],
        frequent: [
          { lensId: 'art', count: 9, lastAt: '2026-12-07T10:00:00.000Z', firstAt: '2026-12-01T10:00:00.000Z' },
        ],
        totalTracked: 2,
      },
    },
  })),
}));

vi.mock('@/lib/lens-registry', () => ({
  getLensById: (id: string) => ({ id, name: id, path: `/lenses/${id}` }),
}));

let uninstall: (() => void) | null = null;

afterEach(() => {
  document.body.innerHTML = '';
  if (uninstall) {
    uninstall();
    uninstall = null;
  }
  vi.clearAllMocks();
});

async function renderStrip() {
  render(<RecentLensesStrip refreshKey={0} />);
  await waitFor(() => expect(screen.getByText('Recently used')).toBeTruthy());
  return {
    recent: screen.getByRole('tab', { name: /Recent/ }),
    frequent: screen.getByRole('tab', { name: /Most used/ }),
  };
}

describe('FIX-all-004 Recent / Most used arrow navigation', () => {
  it('does NOT act on an ArrowRight the capture handler already consumed (defaultPrevented)', async () => {
    const { recent, frequent } = await renderStrip();
    expect(recent.getAttribute('aria-selected')).toBe('true');

    // The capture handler already handled this keypress: it moved focus,
    // clicked the next tab, and called preventDefault. The component's
    // bubble handler must leave the mode alone.
    recent.focus();
    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    event.preventDefault();
    recent.dispatchEvent(event);

    // Fixed: mode untouched. Pristine: toggles to 'frequent' — fails here.
    expect(recent.getAttribute('aria-selected')).toBe('true');
    expect(frequent.getAttribute('aria-selected')).toBe('false');
    expect(document.activeElement).toBe(recent);
  });

  it('ArrowRight from Recent lands focus AND aria-selected on Most used (capture listener installed)', async () => {
    uninstall = installOverlayKeyboard();
    const { recent, frequent } = await renderStrip();
    expect(recent.getAttribute('aria-selected')).toBe('true');
    expect(frequent.getAttribute('aria-selected')).toBe('false');

    recent.focus();
    recent.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));

    await waitFor(() => expect(frequent.getAttribute('aria-selected')).toBe('true'));
    expect(recent.getAttribute('aria-selected')).toBe('false');
    expect(document.activeElement).toBe(frequent);
    // The heading also flips to the frequent view ('Most used' appears in
    // both the tab and the heading, so scope the query to the heading).
    expect(screen.getByRole('heading', { name: /Most used/ })).toBeTruthy();
  });

  it('ArrowLeft from Most used returns focus AND aria-selected to Recent (capture listener installed)', async () => {
    uninstall = installOverlayKeyboard();
    const { recent, frequent } = await renderStrip();

    // First move to Most used (ArrowRight), then back (ArrowLeft).
    recent.focus();
    recent.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    await waitFor(() => expect(frequent.getAttribute('aria-selected')).toBe('true'));

    frequent.focus();
    frequent.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));

    await waitFor(() => expect(recent.getAttribute('aria-selected')).toBe('true'));
    expect(frequent.getAttribute('aria-selected')).toBe('false');
    expect(document.activeElement).toBe(recent);
  });
});
