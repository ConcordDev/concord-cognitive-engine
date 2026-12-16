// CB-1594: the entry journey never shows the retired tagline, a lens count,
// "Concordos", "sovereign" copy or the owner-access footer.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const read = (f: string) => readFileSync(path.join(root, f), 'utf8');

const ENTRY_FILES = [
  'app/layout.tsx',
  'app/page.tsx',
  'app/about/page.tsx',
  'app/login/page.tsx',
  'app/register/page.tsx',
  'app/hub/page.tsx',
  'components/SplashScreen.tsx',
  'components/splash/SplashHome.tsx',
  'components/landing/LandingPage.tsx',
  'components/auth/AuthPage.tsx',
];

describe('entry-journey copy guard', () => {
  for (const f of ENTRY_FILES) {
    it(`${f} has no retired copy`, () => {
      const s = read(f);
      expect(s).not.toMatch(/shows its receipts/i);
      expect(s).not.toMatch(/>Concordos</);
      expect(s).not.toMatch(/sovereign (account|by design)/i);
      expect(s).not.toMatch(/First user becomes the owner/);
      expect(s).not.toMatch(/\{totalCount\} lenses|lenses across \{/);
    });
  }

  it('the email divider only renders when provider buttons do', () => {
    const s = read('components/auth/AuthPage.tsx');
    expect(s).toMatch(/providerCount > 0 && \(/);
  });
});
