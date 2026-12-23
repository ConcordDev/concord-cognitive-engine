// CB-1593/CB-1594 + landing Option A: Enter goes to signup, the page says
// why to be here, lists lenses to try, and never prints a lens count or
// the retired "receipts" tagline.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SplashHome, SPLASH_ENTER_HREF, SPLASH_TRY_LENSES, SPLASH_SHOWCASE_HREF } from '@/components/splash/SplashHome';
import { isPublicPagePath } from '@/lib/public-pages';

const quote = { text: 'Test quote', author: 'Someone' };

describe('landing purpose', () => {
  it('Enter goes straight to signup, not /hub', () => {
    expect(SPLASH_ENTER_HREF).toBe('/register');
    render(<SplashHome quote={quote as never} />);
    const links = screen.getAllByRole('link', { name: /enter/i });
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/register');
  });

  it('says why to be on Concord and lists lenses to try as full-load links', () => {
    const { container } = render(<SplashHome quote={quote as never} />);
    const h = screen.getByRole('heading', { name: /create, sell, and trade/i });
    expect(h).toBeTruthy();
    // the statement sits in the first-screen block, directly after the wordmark and before the quote
    const order = Array.from(container.querySelectorAll('h1, h2, blockquote')).map((e) => e.tagName);
    expect(order.slice(0, 3)).toEqual(['H1', 'H2', 'BLOCKQUOTE']);
    expect(container.textContent).toMatch(/Make music, art, podcasts, writing, and software/);
    expect(container.querySelector('a[href="#try-these"]')).toBeTruthy();
    for (const l of SPLASH_TRY_LENSES) {
      const a = container.querySelector(`a[href="${l.href}"]`);
      expect(a, l.href).toBeTruthy();
    }
    expect(SPLASH_TRY_LENSES.map((l) => l.name)).toEqual(
      ['Chat', 'Music', 'Art', 'Podcast', 'Research', 'ConKay', 'Code', 'Marketplace'],
    );
  });

  it('links logged-out visitors to the public ConKay showcase', () => {
    const { getByTestId } = render(<SplashHome quote={quote as never} />);
    expect(getByTestId('splash-showcase').getAttribute('href')).toBe(SPLASH_SHOWCASE_HREF);
    expect(isPublicPagePath(SPLASH_SHOWCASE_HREF)).toBe(true);
  });

  it('never prints a lens count, receipts tagline, Concordia or fee rates', () => {
    const { container } = render(<SplashHome quote={quote as never} />);
    const text = container.textContent || '';
    expect(text).not.toMatch(/\d+\s+lenses/i);
    expect(text).not.toMatch(/receipts/i);
    expect(text).not.toMatch(/concordia/i);
    expect(text).not.toMatch(/1\.46|4%|5\.46/);
    expect(text).toMatch(/isn.t on yet/i);
  });
});
