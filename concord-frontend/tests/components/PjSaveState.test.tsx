import { describe, it, expect } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { PjSaveState } from '@/components/projects/PjSaveState';

describe('PjSaveState', () => {
  it('says saved while online and offline when the browser drops', () => {
    render(<PjSaveState />);
    expect(screen.getByTestId('pj-save-state').textContent).toMatch(/Saved to your workspace/);
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(screen.getByTestId('pj-save-state').textContent).toMatch(/Offline/);
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(screen.getByTestId('pj-save-state').textContent).toMatch(/Saved/);
  });
  it('never says Connected or Disconnected', () => {
    const { container } = render(<PjSaveState />);
    expect(container.textContent).not.toMatch(/Connected|Disconnected/);
  });
});
