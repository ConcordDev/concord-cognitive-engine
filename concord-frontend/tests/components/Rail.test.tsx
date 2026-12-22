import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/components/shell/RailAccount', () => ({ RailAccount: () => <div data-testid="rail-account" /> }));

import { Rail } from '@/components/shell/Rail';
import { RAIL_ANCHORS, activeAnchor } from '@/lib/shell/rail-anchors';
import { getLensById } from '@/lib/lens-registry';

beforeEach(() => { pathname = '/'; });

describe('rail anchors data', () => {
  it('has the six anchors in order', () => {
    expect(RAIL_ANCHORS.map((a) => a.label)).toEqual(['Home', 'Chat', 'Create', 'Build', 'Work', 'Library']);
  });

  it('every lens tile points at a real lens, with a hex colour and a blurb', () => {
    for (const a of RAIL_ANCHORS) {
      for (const t of a.tiles ?? []) {
        if (t.href.startsWith('/lenses/')) expect(getLensById(t.id), t.id).toBeTruthy();
        expect(t.color).toMatch(/^#[0-9a-f]{6}$/i);
        expect(t.blurb.length).toBeGreaterThan(0);
      }
    }
  });

  it('no lens appears under two anchors', () => {
    const ids = RAIL_ANCHORS.flatMap((a) => (a.tiles ?? []).map((t) => t.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('maps a path to the anchor that owns it', () => {
    expect(activeAnchor('/')).toBe('home');
    expect(activeAnchor('/lenses/chat')).toBe('chat');
    expect(activeAnchor('/lenses/music/release/1')).toBe('create');
    expect(activeAnchor('/lenses/conkay')).toBe('build');
    expect(activeAnchor('/lenses/finance')).toBe('work');
    expect(activeAnchor('/global')).toBe('library');
    expect(activeAnchor('/lenses/musicx')).toBeNull();
    expect(activeAnchor('/lenses/veterinary')).toBeNull();
  });
});

describe('Rail', () => {
  it('links Home and Chat directly and marks the current one', () => {
    pathname = '/lenses/chat';
    render(<Rail />);
    expect(screen.getByTestId('rail-anchor-home').getAttribute('href')).toBe('/');
    const chat = screen.getByTestId('rail-anchor-chat');
    expect(chat.getAttribute('href')).toBe('/lenses/chat');
    expect(chat.getAttribute('aria-current')).toBe('page');
    expect(screen.getByLabelText('Concord home').getAttribute('href')).toBe('/');
    expect(screen.getByTestId('rail-browse-all').getAttribute('href')).toBe('/hub');
  });

  it('opens one flyout at a time, with each tile linking to its lens', () => {
    render(<Rail />);
    const create = screen.getByTestId('rail-anchor-create');
    expect(create.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(create);
    expect(create.getAttribute('aria-expanded')).toBe('true');
    const fly = screen.getByTestId('rail-flyout-create');
    expect(within(fly).getByTestId('rail-tile-music').getAttribute('href')).toBe('/lenses/music');
    expect(within(fly).getByRole('link', { name: /Browse all lenses/ }).getAttribute('href')).toBe('/hub');

    fireEvent.click(screen.getByTestId('rail-anchor-build'));
    expect(screen.queryByTestId('rail-flyout-create')).toBeNull();
    expect(screen.getByTestId('rail-flyout-build')).toBeTruthy();

    fireEvent.click(screen.getByTestId('rail-anchor-build'));
    expect(screen.queryByTestId('rail-flyout-build')).toBeNull();
  });

  it('Escape and a click outside close the flyout', () => {
    render(<div><Rail /><button type="button">outside</button></div>);
    fireEvent.click(screen.getByTestId('rail-anchor-work'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('rail-flyout-work')).toBeNull();

    fireEvent.click(screen.getByTestId('rail-anchor-work'));
    fireEvent.pointerDown(screen.getByText('outside'));
    expect(screen.queryByTestId('rail-flyout-work')).toBeNull();
  });

  it('marks the open lens tile and its anchor as current', () => {
    pathname = '/lenses/finance';
    render(<Rail />);
    const work = screen.getByTestId('rail-anchor-work');
    fireEvent.click(work);
    expect(within(screen.getByTestId('rail-flyout-work')).getByTestId('rail-tile-finance').getAttribute('aria-current')).toBe('page');
    expect(within(screen.getByTestId('rail-flyout-work')).getByTestId('rail-tile-projects').getAttribute('aria-current')).toBeNull();
  });
});

describe('rail: recent lenses', () => {
  beforeEach(() => window.localStorage.clear());

  it('records the open lens and shows the others as marks, newest first, without the current one', () => {
    pathname = '/lenses/music';
    const { rerender } = render(<Rail />);
    expect(screen.queryByTestId('rail-recent')).toBeNull(); // only the current lens so far
    pathname = '/lenses/code';
    rerender(<Rail />);
    pathname = '/lenses/finance';
    rerender(<Rail />);
    const marks = within(screen.getByTestId('rail-recent')).getAllByRole('link');
    expect(marks.map((m) => m.getAttribute('href'))).toEqual(['/lenses/code', '/lenses/music']);
    expect(screen.queryByTestId('rail-recent-finance')).toBeNull();
  });

  it('shows at most three', () => {
    window.localStorage.setItem('concord:recent-lenses', JSON.stringify(['music', 'code', 'finance', 'art', 'paper']));
    pathname = '/';
    render(<Rail />);
    expect(within(screen.getByTestId('rail-recent')).getAllByRole('link')).toHaveLength(3);
  });

  it('skips ids that are not real lenses', () => {
    window.localStorage.setItem('concord:recent-lenses', JSON.stringify(['not-a-lens', 'music']));
    pathname = '/';
    render(<Rail />);
    expect(within(screen.getByTestId('rail-recent')).getAllByRole('link').map((m) => m.getAttribute('href'))).toEqual(['/lenses/music']);
  });
});
