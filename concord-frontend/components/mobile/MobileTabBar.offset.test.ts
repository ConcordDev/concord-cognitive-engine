// FIX-013: on mobile the lens MobileTabBar and the shell MobileNav were
// both fixed to bottom-0; the shell nav (z-50) painted over the tab bar
// (z-40) and intercepted its taps — the Code lens Search tab read as
// unclickable. Dec 26 (Dutch's call after the walk): an app's tab bar no
// longer shares the bottom edge at all; it pins under the top bar, so it
// can neither stack on the shell nav nor sit under it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = readFileSync(join(__dirname, 'MobileTabBar.tsx'), 'utf8');

describe('MobileTabBar stacking (FIX-013)', () => {
  it('pins under the top bar instead of the bottom edge', () => {
    expect(SRC).toContain("'fixed top-14 left-0 right-0");
    expect(SRC).not.toMatch(/\bbottom-\[calc/);
  });

  it('no longer anchors to bottom-0 unconditionally', () => {
    expect(SRC).not.toContain("'fixed bottom-0 left-0 right-0 z-40");
  });
});
