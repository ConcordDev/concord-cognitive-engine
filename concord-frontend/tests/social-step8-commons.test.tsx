// Dossier step 8: the tack drops only on your own freshly saved post; analytics hours are the viewer's.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { Tack } from '@/components/social/commons/Tack';

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

describe('the tack', () => {
  it('shows on my own post that was just saved', () => {
    render(<Tack mine createdAt={ago(5_000)} />);
    expect(screen.getByTestId('commons-tack')).toBeTruthy();
  });
  it('does not show on someone else\'s post, or on an old post', () => {
    const { container, rerender } = render(<Tack mine={false} createdAt={ago(5_000)} />);
    expect(container.firstChild).toBeNull();
    rerender(<Tack mine createdAt={ago(10 * 60_000)} />);
    expect(container.firstChild).toBeNull();
  });
  it('does not show without a server timestamp', () => {
    const { container } = render(<Tack mine createdAt={null} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('the Commons identity', () => {
  it('uses one accent and respects reduced motion', () => {
    const css = readFileSync('components/social/commons/commons.css', 'utf8');
    expect(css).toMatch(/--cm-marigold: #f2a93b/);
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
    expect(css).toMatch(/color-scheme: dark/);
    expect(css).toMatch(/animation: commons-tack-drop 160ms/);
  });
  it('analytics label says the hours are in the viewer\'s time', () => {
    const src = readFileSync('components/social/CreatorAnalytics.tsx', 'utf8');
    expect(src).toContain('Hour of day (your time)');
    expect(src).not.toContain('Hour of day (UTC)');
  });
});
