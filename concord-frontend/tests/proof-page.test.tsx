// The /proof page: verified claims with named basis, money-off stated,
// no fabricated metrics, and public (no-auth) wiring.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import ProofPage, { metadata } from '@/app/(public)/proof/page';
import { isPublicPagePath } from '@/lib/public-pages';

describe('the Proof page', () => {
  it('leads with one heading and a canonical /proof', () => {
    render(<ProofPage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Proof, with receipts');
    expect(metadata.alternates?.canonical).toBe('/proof');
  });

  it('every claim section names its basis', () => {
    const { container } = render(<ProofPage />);
    const sections = container.querySelectorAll('main section');
    expect(sections.length).toBeGreaterThanOrEqual(5);
    // All but the closing "Check it yourself" section carry a Basis line.
    const withBasis = [...sections].filter((s) => s.textContent?.includes('Basis:'));
    expect(withBasis.length).toBe(sections.length - 1);
  });

  it('states money is off and never claims a digest is a signature', () => {
    const { container } = render(<ProofPage />);
    expect(container.textContent).toMatch(/money is off/i);
    expect(container.textContent).toMatch(/cannot move money/i);
    expect(container.textContent).toMatch(/digest-only/i);
  });

  it('carries no fabricated metrics or kernel pass counts', () => {
    const { container } = render(<ProofPage />);
    const text = container.textContent || '';
    expect(text).not.toMatch(/\b81\s*\/\s*81\b/);
    expect(text).not.toMatch(/\b\d[\d,]*\s+(users|customers|signups)\b/i);
    expect(text).not.toMatch(/\$\s?\d/);
    expect(text).not.toMatch(/\b\d+(\.\d+)?%\s+(uptime|faster|accuracy)/i);
  });

  it('links to the public verifier and is itself a public page', () => {
    render(<ProofPage />);
    const verifyLinks = screen.getAllByRole('link', { name: /verify/i });
    expect(verifyLinks.some((a) => a.getAttribute('href') === '/verify')).toBe(true);
    expect(isPublicPagePath('/proof')).toBe(true);
    const mw = readFileSync(path.join(__dirname, '..', 'middleware.ts'), 'utf8');
    expect(mw).toContain("'/proof'");
  });
});
