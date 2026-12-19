// FIX-calendar-010: the "+ Event" button slid under the fixed bottom nav at
// 390px whenever a mobile dynamic toolbar made the layout viewport taller
// than the visual viewport (B9: button 821-868 against nav top 837).
// Root cause: the workbench was sized on 100vh while the shell is 100dvh.
// Source-pin (same idiom as CalendarGridWorkbench.header-wrap.test.ts):
// the workbench root tracks the dynamic viewport with the 100vh class kept
// as the legacy fallback, the 640px floor is scoped to md-and-up (where the
// nav is hidden), and the button row carries a 64px bottom reserve so
// in-flow chrome above #main-content cannot eat the clearance.
// A render pin cannot grade this — jsdom does not compute layout — so the
// pin asserts the sizing the layout depends on.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = readFileSync(
  resolve(__dirname, '..', 'components', 'calendar', 'CalendarGridWorkbench.tsx'),
  'utf8',
);

// The workbench root is the <div> carrying data-lens-theme="calendar".
const rootTag = SRC.match(/<div\s[^>]*data-lens-theme="calendar"[^>]*>/)?.[0] ?? '';
// The "+ Event" button row is the last child of the workbench's main column.
const buttonRow = SRC.match(/<div className="pointer-events-none[^"]*">/)?.[0] ?? '';

describe('FIX-calendar-010 — Event action sits above the bottom nav', () => {
  it('the workbench root exists exactly once', () => {
    expect(rootTag).not.toBe('');
    expect(SRC.match(/data-lens-theme="calendar"/g)?.length).toBe(1);
  });

  it('the workbench height tracks the dynamic viewport', () => {
    // Inline style: it beats the stylesheet class where dvh is supported
    // and drops where it is not, leaving the 100vh class as the fallback.
    expect(rootTag).toContain("style={{ height: 'calc(100dvh - 7rem)' }}");
  });

  it('the 100vh class stays as the legacy fallback', () => {
    expect(rootTag).toContain('h-[calc(100vh-7rem)]');
  });

  it('the height is NOT set by a second Tailwind class', () => {
    // Tailwind 3.4 emits the dvh rule before the vh rule, so
    // h-[calc(100dvh-7rem)] would lose to h-[calc(100vh-7rem)] and the
    // cure would be a no-op. The dvh value must live in the style above.
    expect(rootTag).not.toContain('h-[calc(100dvh-7rem)]');
  });

  it('the 640px floor is scoped to md-and-up, where the nav is hidden', () => {
    expect(rootTag).toContain('md:min-h-[640px]');
    expect(rootTag).not.toContain(' min-h-[640px]');
  });

  it('the phone New button is fixed clear of the bottom nav', () => {
    // Almanac round 2: the floating pill became a 56px round phone
    // button fixed 96px from the bottom (dossier section 4), so the
    // clearance no longer depends on in-flow chrome or viewport math.
    expect(buttonRow).not.toBe('');
    expect(buttonRow).toContain('fixed bottom-24');
    expect(buttonRow).toContain('sm:hidden');
  });
});
