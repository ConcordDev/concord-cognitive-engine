// The explorer opens on about twenty main apps; the rest are one search or one
// click away, and no app is listed twice or lost.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/hub',
  useSearchParams: () => new URLSearchParams('view=explore'),
}));
vi.mock('@/components/lens/SessionRail', () => ({ SessionRail: () => null }));

import LensHubPage from '@/app/hub/page';
import { STARTER_GROUPS } from '@/lib/starter-apps';
import { LENS_REGISTRY, getLensById, isLensVisible, meetsExpertiseGate } from '@/lib/lens-registry';

afterEach(cleanup);
const open = () => render(<LensHubPage />);
const ids = (el: Element) => [...el.querySelectorAll('[data-lens-id]')].map((a) => a.getAttribute('data-lens-id'));
const search = (value: string) => fireEvent.change(screen.getByLabelText('Search lenses'), { target: { value } });

describe('explorer', () => {
  it('every main app is a real lens, listed once', () => {
    const all = STARTER_GROUPS.flatMap((g) => g.apps.map((a) => a.id));
    expect(new Set(all).size).toBe(all.length);
    for (const id of all) expect(getLensById(id), id).toBeTruthy();
    const { container } = open();
    expect(ids(container)).toEqual(all);
  });

  it('search looks through every app, best match first', () => {
    open();
    search('budget');
    const found = ids(screen.getByTestId('hub-results'));
    expect(found.slice(0, 3)).toContain('finance');
    search('welding');
    expect(ids(screen.getByTestId('hub-results'))[0]).toBe('welding'); // not a main app
    expect(screen.getByRole('status')).toHaveTextContent('best match first');
  });

  it('a search with no match says so, and clearing it brings the main apps back', () => {
    open();
    search('zzqqxx');
    expect(screen.getByText(/No app matches/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear search' })[0]);
    expect(screen.getByRole('heading', { name: 'Make something' })).toBeTruthy();
  });

  it('"Show every app" lists every permitted lens exactly once', () => {
    const { container } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Show every app' }));
    const listed = ids(container);
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed).not.toContain('admin');
    const visible = LENS_REGISTRY.filter((l) => l.id !== 'hub' && l.id !== 'global'
      && isLensVisible(l.id, 'user') && meetsExpertiseGate(l, 'standard'));
    expect(listed.sort()).toEqual(visible.map((l) => l.id).sort());
    expect(within(container).getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});
