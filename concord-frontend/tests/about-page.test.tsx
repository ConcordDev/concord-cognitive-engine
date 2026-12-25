// The /about page: its heading, the ways in, and every in-page menu link.
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import AboutPage, { metadata } from '@/app/about/page';
import { isPublicPagePath } from '@/lib/public-pages';

describe('the About page', () => {
  it('leads with the tagline as one heading', () => {
    render(<AboutPage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Everything you need.Bring your agent.');
    expect(metadata.description).toMatch(/^Make music, design, code, run real engineering checks/);
  });

  it('offers sign-up, sign-in and a look around, all open to signed-out visitors', () => {
    render(<AboutPage />);
    expect(screen.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/register');
    expect(screen.getByRole('link', { name: 'Look around first' })).toHaveAttribute('href', '/hub');
    const demo = screen.getByRole('link', { name: 'Open the beam check' }).getAttribute('href') as string;
    expect(demo).toBe('/conkay/demo');
    expect(isPublicPagePath(demo)).toBe(true);
  });

  it('every menu link lands on a section of the page', () => {
    const { container } = render(<AboutPage />);
    const links = within(screen.getByRole('navigation')).getAllByRole('link').map((a) => a.getAttribute('href') as string).filter((h) => h.startsWith('#'));
    expect(links).toEqual(['#features', '#receipts', '#architecture']);
    for (const h of links) expect(container.querySelector(`section${h} h2`), h).toBeTruthy();
  });
});
