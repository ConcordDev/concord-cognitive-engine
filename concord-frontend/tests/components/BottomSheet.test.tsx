import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { BottomSheet } from '@/components/mobile/BottomSheet';

it('returns a cancelled swipe to its snap and starts a new opening at the initial height', () => {
  const onClose = vi.fn();
  const sheet = (open: boolean) => <BottomSheet title="Edit pins" open={open} onClose={onClose}>Pins</BottomSheet>;
  const { rerender } = render(sheet(true));
  const panel = screen.getByText('Pins').parentElement!;
  const handle = panel.firstElementChild!;
  fireEvent.click(screen.getByRole('button', { name: 'Snap to 90%' }));
  fireEvent.touchStart(handle, { touches: [{ clientY: 10 }] });
  fireEvent.touchMove(handle, { touches: [{ clientY: 120 }] });
  expect(panel.style.transform).toBe('translateY(110px)');
  fireEvent.touchCancel(handle);
  expect(panel.style.transform).toBe('translateY(0px)');
  expect(panel.style.height).toBe('90dvh');
  expect(onClose).not.toHaveBeenCalled();
  rerender(sheet(false));
  rerender(sheet(true));
  expect(screen.getByText('Pins').parentElement!.style.height).toBe('60dvh');
});
