// CB-1594: the entry journey never shows the retired tagline, a lens count,
// "Concordos", "sovereign" copy or the owner-access footer.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const read = (f: string) => readFileSync(path.join(root, f), 'utf8');

// What a reader sees: tags and line breaks out, so a phrase split across spans
// still reads as one phrase.
const readable = (s: string) => s.replace(/\{\s*(['"])\s*\1\s*\}/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

const TAGLINE = 'Everything you need. Bring your agent.';
const DESCRIPTION =
  'Make music, design, code, run real engineering checks, and get everyday work done under one free account. Bring your own AI agent to work alongside you. Free, no ads, no subscriptions.';

const ENTRY_FILES = [
  'components/shell/AppRootLayout.tsx',
  'app/(public)/page.tsx',
  'app/(public)/about/page.tsx',
  'app/login/page.tsx',
  'app/register/page.tsx',
  'app/(public)/hub/page.tsx',
  'components/SplashScreen.tsx',
  'components/splash/SplashHome.tsx',
  'components/landing/LandingPage.tsx',
  'components/auth/AuthPage.tsx',
];

describe('entry-journey copy guard', () => {
  for (const f of ENTRY_FILES) {
    it(`${f} has no retired copy`, () => {
      const s = read(f);
      expect(readable(s)).not.toMatch(/shows its receipts/i);
      expect(readable(s)).not.toMatch(/create,? sell,? and trade/i);
      expect(s).not.toMatch(/>Concordos</);
      expect(s).not.toMatch(/sovereign (account|by design)/i);
      expect(s).not.toMatch(/First user becomes the owner/);
      expect(s).not.toMatch(/\{totalCount\} lenses|lenses across \{/);
    });
  }

  it('catches a retired phrase split across spans', () => {
    const split = '<span className="a">AI that shows</span>\n <br />\n <span>\n its receipts\n </span>';
    expect(readable(split)).toMatch(/shows its receipts/i);
  });

  it('every entry point carries the same tagline and description', () => {
    for (const f of ['components/landing/LandingPage.tsx', 'components/splash/SplashHome.tsx', 'components/shell/AppRootLayout.tsx', 'app/(public)/page.tsx']) {
      expect(readable(read(f)), f).toContain(TAGLINE);
    }
    for (const f of ['components/shell/AppRootLayout.tsx', 'app/(public)/page.tsx', 'app/(public)/about/page.tsx', 'app/manifest.json']) {
      expect(read(f), f).toContain(DESCRIPTION);
    }
  });

  it('the email divider only renders when provider buttons do', () => {
    const s = read('components/auth/AuthPage.tsx');
    expect(s).toMatch(/providerCount > 0 && \(/);
  });
});
