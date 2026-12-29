// The /about page: its heading, the ways in, and every in-page menu link.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import AboutPage, { metadata } from '@/app/(public)/about/page';
import { isPublicPagePath } from '@/lib/public-pages';

const LOCAL_AI_CLAIM = /stay on your (machine|computer|device)|running locally|local-first|your machine|local ai\b/i;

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

  it('says where the AI runs, and never that conversations stay on your computer', () => {
    const { container } = render(<AboutPage />);
    expect(screen.getByText(/runs on a cloud model from an outside provider, so what you send to it goes to that provider/)).toBeTruthy();
    expect(container.textContent).not.toMatch(LOCAL_AI_CLAIM);
  });

  it('no public page claims the AI runs on your computer', () => {
    for (const f of ['components/landing/LandingPage.tsx', 'components/splash/SplashHome.tsx', 'app/explore/page.tsx', 'app/explore/engine/page.tsx', 'app/explore/world/page.tsx']) {
      expect(readFileSync(path.resolve(__dirname, '..', f), 'utf8'), f).not.toMatch(LOCAL_AI_CLAIM);
    }
  });

  it('every menu link lands on a section of the page', () => {
    const { container } = render(<AboutPage />);
    const links = within(screen.getByRole('navigation')).getAllByRole('link').map((a) => a.getAttribute('href') as string).filter((h) => h.startsWith('#'));
    expect(links).toEqual(['#features', '#receipts', '#architecture']);
    for (const h of links) expect(container.querySelector(`section${h} h2`), h).toBeTruthy();
  });
});
