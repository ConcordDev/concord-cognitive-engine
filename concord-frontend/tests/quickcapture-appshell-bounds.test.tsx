/**
 * FIX-ux-suite-008 (shared-layer completion) — the AppShell Quick
 * Capture bounds its content field like its lens-mounted twin.
 *
 * Two QuickCapture modals exist: the lens-mounted
 * components/common/QuickCapture.tsx carries the FIX-ux-suite-008 cure
 * (maxLength={BOUNDS.NOTE}, a live "n / 5000" counter, and a role=note
 * "Write something to capture." beside the disabled submit). The
 * AppShell-mounted components/capture/QuickCapture.tsx — the global
 * Mod+Shift+N surface — had none of the three, so a capture typed
 * there could run past the NOTE class into a server refusal with no
 * warning. The completion mirrors the cured twin exactly: same limit,
 * same counter, same words. Pristine control: both legs fail on the
 * uncured component (no note, no counter, the value holds all 6,000
 * characters).
 */

import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/api/client', () => ({
  apiHelpers: {
    lens: { runDomain: vi.fn(async () => ({ data: {} })) },
    forge: { manual: vi.fn(async () => ({ data: {} })) },
  },
}));

import { QuickCapture } from '../components/capture/QuickCapture';

describe('AppShell QuickCapture bounds (FIX-ux-suite-008 shared-layer completion)', () => {
  it('empty state: the note stands beside the disabled Capture and the counter reads 0 / 5000', () => {
    const view = render(<QuickCapture isOpen onClose={() => {}} />);
    expect(view.getByRole('note')).toHaveTextContent('Write something to capture.');
    expect(view.getByRole('button', { name: /Capture/ })).toBeDisabled();
    expect(view.getByText('0 / 5000')).toBeInTheDocument();
  });

  it('the field carries the NOTE cap with a live counter, and the note clears once writing starts', () => {
    const view = render(<QuickCapture isOpen onClose={() => {}} />);
    const field = view.getByPlaceholderText('Capture your thought...') as HTMLTextAreaElement;
    // The cap itself is the maxLength attribute (the browser enforces it
    // on typed input; jsdom does not truncate programmatic values, so
    // the pin asserts the attribute and the counter, not a truncation).
    expect(field.maxLength).toBe(5000);
    fireEvent.change(field, { target: { value: 'hello' } });
    expect(view.queryByRole('note')).toBeNull();
    expect(view.getByText('5 / 5000')).toBeInTheDocument();
    expect(view.getByRole('button', { name: /Capture/ })).toBeEnabled();
  });
});
