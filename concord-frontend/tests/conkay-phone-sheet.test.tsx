import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { PhoneSheet, useIsPhone } from '@/components/conkay/workshop/PhoneSheet';

const TABS = [{ id: 'results', label: 'Results', content: <p>SF 2.4</p> }, { id: 'parameters', label: 'Parameters', content: <input aria-label="length" /> }];
function Harness() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('results');
  return <PhoneSheet summary="Passes · SF 2.40" tone="go" tabs={TABS} tab={tab} onTab={setTab} open={open} onOpen={setOpen} />;
}
const handle = () => screen.getByTestId('phone-sheet-handle');
const open = () => handle().getAttribute('aria-expanded') === 'true';

describe('PhoneSheet', () => {
  it('closed, it is one line with the result; a tap opens it and a tap closes it', () => {
    render(<Harness />);
    expect(screen.getByTestId('phone-sheet-summary').textContent).toBe('Passes · SF 2.40');
    expect(screen.queryByText('SF 2.4')).toBeNull();
    fireEvent.click(handle());
    expect(screen.getByText('SF 2.4')).toBeTruthy();
    fireEvent.click(handle());
    expect(open()).toBe(false);
  });

  it('a swipe up opens it once, a swipe down closes it, and a small wobble does neither', () => {
    render(<Harness />);
    const swipe = (from: number, to: number) => {
      fireEvent.pointerDown(handle(), { clientY: from, pointerId: 1 });
      fireEvent.pointerMove(handle(), { clientY: to, pointerId: 1 });
      fireEvent.pointerUp(handle(), { clientY: to, pointerId: 1 });
    };
    swipe(600, 590); expect(open()).toBe(false);
    swipe(600, 500); fireEvent.click(handle()); expect(open()).toBe(true); // the click that ends a swipe is not a second tap
    swipe(400, 480); fireEvent.click(handle()); expect(open()).toBe(false);
  });

  it('switches between results and parameters', () => {
    render(<Harness />);
    fireEvent.click(handle());
    fireEvent.click(screen.getByRole('tab', { name: 'Parameters' }));
    expect(screen.getByLabelText('length')).toBeTruthy();
    expect(screen.queryByText('SF 2.4')).toBeNull();
  });
});

describe('useIsPhone', () => {
  beforeEach(() => vi.restoreAllMocks());
  it.each([[true, false], [false, true]])('roomy screen %s → phone %s', (matches, phone) => {
    window.matchMedia = vi.fn().mockReturnValue({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
    expect(renderHook(() => useIsPhone()).result.current).toBe(phone);
  });
});
