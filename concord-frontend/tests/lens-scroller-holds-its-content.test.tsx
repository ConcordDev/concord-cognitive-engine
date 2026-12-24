/** Anything a lens positions stays inside the lens's own scroller, so the page never outgrows the screen. */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { LensStateProvider, useLensContext } from '@/components/lens/LensStateProvider';

describe('the lens scroller', () => {
  it.each([undefined, 'flex-1 min-h-0'])('is what positioned content hangs off (className %s)', (className) => {
    render(<LensStateProvider domain="crypto" className={className}><input aria-label="Pick a file" style={{ position: 'absolute' }} /></LensStateProvider>);
    const scroller = screen.getByLabelText('Pick a file').closest('.overflow-y-auto');
    expect(scroller).not.toBeNull();
    expect(scroller).toHaveClass('relative');
  });

  it('leaves the scrolling to a lens that does its own, and still tells it which lens it is', () => {
    const Says = () => <p>{useLensContext()?.domain ?? 'no lens'}</p>;
    const { container } = render(<LensStateProvider domain="crypto" unstyledContainer><Says /></LensStateProvider>);
    expect(screen.getByText('crypto')).toBeInTheDocument();
    expect(container.querySelector('.overflow-y-auto')).toBeNull();
    render(<Says />);
    expect(screen.getByText('no lens')).toBeInTheDocument();
  });
});
