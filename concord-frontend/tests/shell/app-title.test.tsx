import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

let pathname = '/lenses/trades';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
import { LensTitle } from '@/components/shell/topbar/LensTitle';
import { SHELF } from '@/lib/shell/shelf';

afterEach(cleanup);
const at = (path: string) => { pathname = path; render(<LensTitle />); };

const TREE = [{ id: 'trades', children: [{ id: 'trades.hvac-service', children: [] }] }, { id: 'math', children: [{ id: 'math.algebra', children: [] }] }];
const answer = (ok: boolean) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => ({ tree: TREE }) })));
beforeEach(() => answer(false));
afterEach(() => vi.unstubAllGlobals());

describe('the title of an app with older pages inside it', () => {
  it('lists every page in the app, the app first, and marks where you are', () => {
    at('/lenses/welding');
    expect(screen.getByRole('link', { name: 'in Trades' })).toHaveAttribute('href', '/lenses/trades');
    fireEvent.click(screen.getByRole('button', { name: 'Welding' }));
    const links = within(screen.getByRole('navigation', { name: 'Everything in Trades' })).getAllByRole('link');
    const trades = SHELF.find((a) => a.id === 'trades')!;
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['trades', ...trades.folds].map((id) => `/lenses/${id}`));
    expect(links.filter((l) => l.getAttribute('aria-current')).map((l) => l.getAttribute('href'))).toEqual(['/lenses/welding']);
  });

  it('closes on Escape and gives focus back', () => {
    at('/lenses/trades');
    const button = screen.getByRole('button', { name: 'Trades' });
    fireEvent.click(button);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('offers the topics filed under this app, and only this app', async () => {
    answer(true);
    at('/lenses/trades');
    fireEvent.click(screen.getByRole('button', { name: 'Trades' }));
    expect(await screen.findByText('Hvac Service')).toHaveAttribute('href', '/lenses/trades/hvac-service');
    expect(screen.queryByText('Algebra')).toBeNull();
  });

  it('includes the screens that keep an address of their own', () => {
    at('/lenses/council');
    fireEvent.click(screen.getByRole('button', { name: 'Council' }));
    expect(screen.getByRole('link', { name: /^Council Console/ })).toHaveAttribute('href', '/council');
  });

  it('is a plain title when there is nothing else inside, on account pages, and on Home', () => {
    for (const [path, name] of [['/lenses/music', 'Music'], ['/lenses/settings', 'Settings'], ['/hub', 'Concord']]) {
      at(path);
      // Home's title is its h1; inside an app the page carries the h1 and the top bar names it in plain text.
      if (path === '/hub') expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(name);
      else { expect(screen.queryByRole('heading', { level: 1 })).toBeNull(); expect(screen.getByText(name)).toBeInTheDocument(); }
      expect(screen.queryByRole('button')).toBeNull();
      cleanup();
    }
  });

  it('uses the shelf name', () => {
    at('/lenses/cognition');
    expect(screen.getByText('Mind of Concord')).toBeInTheDocument();
  });
});
