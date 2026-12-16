// 390px phones: the Chat blank page must not overflow sideways and the cookie
// notice must not sit over the composer at the bottom.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const read = (f: string) => readFileSync(path.resolve(__dirname, '..', f), 'utf8');

describe('phone layout guards', () => {
  it('chat blank page and starters are shrinkable and wrap long names', () => {
    const s = read('components/chat/ChatWorkspacePanel.tsx');
    expect(s).toMatch(/data-testid="nb-blank-page"/);
    expect(s).toMatch(/min-w-0 w-full flex-1 overflow-y-auto overflow-x-hidden/);
    expect(s).toMatch(/grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2" data-testid="nb-starters"/);
    expect(s).toMatch(/\[overflow-wrap:anywhere\]/);
  });
  it('cookie notice docks just above the bottom nav on phones, bottom-left from sm up', () => {
    // At the top it covered a third of a phone's first screen; it now docks
    // above the 4rem mobile nav (and the safe area), compact.
    const s = read('components/common/CookieConsent.tsx');
    expect(s).toMatch(/bottom-\[calc\(4rem\+env\(safe-area-inset-bottom/);
    expect(s).toMatch(/sm:left-4 sm:bottom-20/);
    expect(s).not.toMatch(/\btop-16\b/);
    expect(s).not.toMatch(/fixed bottom-20 left-4/);
  });
});
