import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

let pathname = '/lenses/trades';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
import { LensTitle } from '@/components/shell/topbar/LensTitle';
import { SHELF } from '@/lib/shell/shelf';

afterEach(cleanup);
const at = (path: string) => { pathname = path; render(<LensTitle />); };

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

  it('is a plain title when there is nothing else inside, on account pages, and on Home', () => {
    for (const [path, name] of [['/lenses/music', 'Music'], ['/lenses/settings', 'Settings'], ['/hub', 'Concord']]) {
      at(path);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(name);
      expect(screen.queryByRole('button')).toBeNull();
      cleanup();
    }
  });

  it('uses the shelf name', () => {
    at('/lenses/cognition');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Mind of Concord');
  });
});
