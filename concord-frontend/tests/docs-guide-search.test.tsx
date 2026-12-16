/**
 * Docs Guide search discrimination (R4 re-walk, Leg 2).
 *
 * The section filter matched name/id OR full body substring. "DTU"
 * appears in every section's body, so searching DTU left all eight
 * sections standing — the search discriminated nothing — while
 * "sovereignty" filtered to exactly one. A query that names a
 * section's topic must discriminate to that section; body mentions
 * are the fallback for queries no section is topical for.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

vi.mock('framer-motion', () => ({
  motion: {
    button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
      <button {...props}>{children}</button>
    ),
  },
}));
vi.mock('@/components/artifact/ArtifactUploader', () => ({
  ArtifactUploader: () => <div />,
}));
vi.mock('@/hooks/useLensCommand', () => ({
  useLensCommand: () => {},
}));
vi.mock('@/components/icons/Icon', () => ({
  Icon: () => null,
}));

import { GuidePanel } from '@/components/docs/GuidePanel';

function visibleSectionNames(query: string): string[] {
  render(<GuidePanel />);
  const input = screen.getByPlaceholderText('Search docs...');
  fireEvent.change(input, { target: { value: query } });
  const panel = input.closest('div.panel');
  if (!panel) throw new Error('search panel not found');
  return within(panel as HTMLElement)
    .getAllByRole('button')
    .map((b) => (b.textContent || '').replace(/[^A-Za-z &]/g, '').trim());
}

describe('GuidePanel search — topical queries discriminate', () => {
  it('DTU filters to the DTU System section only', () => {
    expect(visibleSectionNames('DTU')).toEqual(['DTU System']);
  });

  it('sovereignty filters to the Sovereignty section only', () => {
    expect(visibleSectionNames('sovereignty')).toEqual(['Sovereignty']);
  });

  it('a body-only topic still finds its section (spaced repetition)', () => {
    expect(visibleSectionNames('spaced repetition')).toEqual(['Growth OS']);
  });

  it('an unmatched query shows no sections', () => {
    render(<GuidePanel />);
    const input = screen.getByPlaceholderText('Search docs...');
    fireEvent.change(input, { target: { value: 'zzzznope' } });
    expect(screen.getByText('No matching sections.')).toBeTruthy();
  });
});
