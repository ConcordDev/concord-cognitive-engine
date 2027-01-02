import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/components/shell/RailAccount', () => ({ RailAccount: () => <div data-testid="rail-account" /> }));

import { Rail } from '@/components/shell/Rail';
import { AppDrawer } from '@/components/shell/AppDrawer';
import { AppShelves } from '@/components/shell/AppShelves';
import { MobileNav } from '@/components/shell/MobileNav';
import { SHELF_CATEGORIES } from '@/lib/shell/shelf';
import { useUIStore } from '@/store/ui';
import { RAIL_ANCHORS, activeAnchor } from '@/lib/shell/rail-anchors';
import { getLensById } from '@/lib/lens-registry';

// jsdom doesn't implement modal dialogs yet.
HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
HTMLDialogElement.prototype.close ??= function () { this.open = false; };
beforeEach(() => {
  pathname = '/';
  window.localStorage.clear();
  useUIStore.setState({ sidebarOpen: false, sidebarCollapsed: true, commandPaletteOpen: false, pinnedApps: [] });
});

function Navigation() {
  return <><Rail /><AppDrawer>More places</AppDrawer></>;
}

function openDrawer(name = 'Apps') {
  fireEvent.click(screen.getByRole('button', { name }));
  return within(screen.getByRole('dialog'));
}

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
  it('opens the same shelf from Home and the expanded rail, with a working pin and world artwork', () => {
    render(<><AppShelves /><Navigation /></>);
    const home = within(screen.getByRole('group', { name: 'App shelves' }));
    expect(home.getAllByRole('button').map((btn) => btn.textContent)).toEqual(Object.values(SHELF_CATEGORIES));
    fireEvent.click(home.getByRole('button', { name: 'Play' }));
    const play = within(screen.getByRole('dialog', { name: 'Play' }));
    const world = play.getByRole('link', { name: /^Concordia/ });
    expect(world).toHaveAttribute('href', '/lenses/world');
    expect(world.querySelector('img')).toHaveAttribute('src', '/lens-identity/game.webp');
    expect(play.queryByRole('link', { name: /^Calendar/ })).toBeNull();
    fireEvent.click(play.getByRole('button', { name: 'Pin Concordia' }));
    fireEvent.click(play.getByLabelText('Close app drawer'));
    const rail = within(screen.getByTestId('rail'));
    fireEvent.click(rail.getByLabelText('Expand sidebar'));
    expect(rail.getByRole('link', { name: 'Concordia' })).toHaveAttribute('href', '/lenses/world');
    fireEvent.click(rail.getByRole('button', { name: 'Everyday' }));
    expect(within(screen.getByRole('dialog')).getByRole('link', { name: /^Calendar/ })).toHaveAttribute('href', '/lenses/calendar');
    fireEvent.click(screen.getByLabelText('Close app drawer'));
    fireEvent.click(rail.getByLabelText('Collapse sidebar'));
    expect(rail.queryByRole('group', { name: 'App shelves' })).toBeNull();
  });

  it('gives members search, ConKay, the activity inbox and an account sheet on mobile', () => {
    render(<><MobileNav member /><AppDrawer>My profile</AppDrawer></>);
    expect(screen.getByRole('link', { name: 'ConKay' })).toHaveAttribute('href', '/lenses/conkay');
    expect(screen.getByRole('link', { name: 'Activity' })).toHaveAttribute('href', '/lenses/social?view=inbox');
    fireEvent.click(screen.getByRole('button', { name: 'Me' }));
    expect(screen.getByRole('dialog', { name: 'Account and data' })).toHaveTextContent('My profile');
    fireEvent.click(screen.getByLabelText('Close app drawer'));
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(useUIStore.getState().commandPaletteOpen).toBe(true);
  });

  it('links Home and Chat directly and marks the current one', () => {
    pathname = '/lenses/chat';
    render(<Rail />);
    expect(screen.getByTestId('rail-anchor-home').getAttribute('href')).toBe('/hub');
    const chat = screen.getByTestId('rail-anchor-chat');
    expect(chat.getAttribute('href')).toBe('/lenses/chat');
    expect(chat.getAttribute('aria-current')).toBe('page');
    expect(screen.getByLabelText('Concord home').getAttribute('href')).toBe('/hub');
    expect(screen.getByRole('button', { name: 'Apps' })).toHaveAttribute('aria-haspopup', 'dialog');
  });

  it('opens one group at a time, with each tile linking to its lens', () => {
    render(<Navigation />);
    const drawer = openDrawer();
    const create = drawer.getByRole('button', { name: /^Create/ });
    fireEvent.click(create);
    expect(create).toHaveAttribute('aria-expanded', 'true');
    expect(drawer.getByRole('link', { name: /^Music/ })).toHaveAttribute('href', '/lenses/music');
    const build = drawer.getByRole('button', { name: /^Build/ });
    fireEvent.click(build);
    expect(create).toHaveAttribute('aria-expanded', 'false');
    expect(drawer.getByRole('link', { name: /^ConKay/ })).toHaveAttribute('href', '/lenses/conkay');
    fireEvent.click(build);
    expect(build).toHaveAttribute('aria-expanded', 'false');
  });

  it('clears the search before Escape cancels the dialog, and closes on backdrop click', () => {
    render(<Navigation />);
    const input = openDrawer().getByRole('textbox');
    fireEvent.change(input, { target: { value: 'music' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveValue('');
    fireEvent(screen.getByRole('dialog'), new Event('cancel'));
    expect(screen.queryByRole('dialog')).toBeNull();
    openDrawer();
    fireEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('marks the open tile, and pins and unpins the same app on the rail and in the drawer', () => {
    pathname = '/lenses/finance';
    render(<Navigation />);
    const drawer = openDrawer();
    fireEvent.click(drawer.getByRole('button', { name: /^Money/ }));
    expect(drawer.getByRole('link', { name: /^Finance/ })).toHaveAttribute('aria-current', 'page');
    expect(drawer.getByRole('link', { name: /^Accounting/ })).not.toHaveAttribute('aria-current');
    fireEvent.change(drawer.getByRole('textbox'), { target: { value: 'finance' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Pin Finance' }));
    fireEvent.click(drawer.getByLabelText('Close app drawer'));
    expect(screen.getByRole('link', { name: 'Finance' })).toHaveAttribute('aria-current', 'page');
    expect(JSON.parse(localStorage.getItem('concord-ui-store')!).state.pinnedApps).toEqual(['finance']);
    const editor = openDrawer('Edit pinned apps');
    fireEvent.click(editor.getAllByRole('button', { name: 'Unpin Finance' })[0]);
    expect(within(screen.getByTestId('rail')).queryByRole('link', { name: 'Finance' })).toBeNull();
  });
});

describe('rail: recent lenses', () => {
  it('records the open lens and shows the others as marks, newest first, without the current one', () => {
    pathname = '/lenses/music';
    const { rerender } = render(<Navigation />);
    pathname = '/lenses/code';
    rerender(<Navigation />);
    pathname = '/lenses/finance';
    rerender(<Navigation />);
    const marks = openDrawer('Recent').getAllByRole('link');
    expect(marks.map((m) => m.getAttribute('href'))).toEqual(['/lenses/code', '/lenses/music']);
  });

  it('previews two and opens the full history without shifting the pins', () => {
    window.localStorage.setItem('concord:recent-lenses', JSON.stringify(['music', 'code', 'finance', 'art', 'paper']));
    pathname = '/';
    render(<Navigation />);
    const drawer = openDrawer();
    expect(drawer.getAllByRole('link')).toHaveLength(2);
    fireEvent.click(drawer.getByRole('button', { name: 'View all' }));
    expect(drawer.getAllByRole('link')).toHaveLength(5);
  });

  it('skips ids that are not real lenses', () => {
    window.localStorage.setItem('concord:recent-lenses', JSON.stringify(['not-a-lens', 'admin', 'music']));
    render(<Navigation />);
    expect(openDrawer('Recent').getAllByRole('link').map((m) => m.getAttribute('href'))).toEqual(['/lenses/music']);
  });
});

describe('Help in the Apps drawer', () => {
  it('closes the drawer and opens the help panel', () => {
    const opened = vi.fn();
    window.addEventListener('concord:open-help', opened);
    render(<Navigation />);
    fireEvent.click(openDrawer().getByRole('button', { name: 'Help & feedback' }));
    expect(opened).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    window.removeEventListener('concord:open-help', opened);
  });
});
