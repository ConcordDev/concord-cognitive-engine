/**
 * FIX-settings-002 — bottom clearance for the fixed CTA/help band.
 *
 * At 390px the NorthStar Review CTA and the HelpButton sit fixed at
 * bottom 4rem + safe-area and are 44px tall, so the band's top edge is
 * 4rem + 44px = 108px above the viewport bottom. The shell's
 * .mobile-nav-pad reserved only 4rem (64px) — enough for the MobileNav
 * (56px) but not the band — so at full scroll the footer links were
 * partly under the controls (Privacy Policy's right ~29px under the
 * Review pill; DMCA's ends under the pill and the help button), exactly
 * as filed. The live 390px run proved it; B7 probes settled the
 * mechanism (window.scrollTo is a no-op against this shell — the
 * scroller is #main-content — so the harness's "scrolled" check had
 * measured the unscrolled state).
 *
 * The pin asserts the reservation clears the band: the base
 * .mobile-nav-pad rule carries at least 7rem (112px) plus the safe-area
 * inset, and the desktop rule still zeroes it. It fails on pristine
 * (4rem) and passes with the cure (7rem).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The NorthStar CTA / HelpButton band: bottom 4rem + safe-area, 44px tall.
// Its top edge sits 4rem + 44px = 108px above the viewport bottom.
const BAND_TOP_PX = 4 * 16 + 44;

function mobileNavPadPx(css: string): number {
  const match = css.match(/\.mobile-nav-pad\s*\{[^}]*padding-bottom:\s*calc\(\s*([\d.]+)rem/s);
  expect(match, '.mobile-nav-pad rule with a rem padding-bottom').toBeTruthy();
  return Number(match![1]) * 16;
}

describe('FIX-settings-002 — bottom clearance for the fixed CTA/help band', () => {
  it('reserves at least the 108px CTA/help band below 768px', () => {
    const css = readFileSync(resolve(__dirname, '../app/globals.css'), 'utf8');
    expect(mobileNavPadPx(css)).toBeGreaterThanOrEqual(BAND_TOP_PX);
  });

  it('keeps the safe-area inset in the reservation (INC-129)', () => {
    const css = readFileSync(resolve(__dirname, '../app/globals.css'), 'utf8');
    expect(css).toMatch(/\.mobile-nav-pad\s*\{[^}]*env\(\s*safe-area-inset-bottom/s);
  });

  it('still zeroes the reservation at desktop widths', () => {
    const css = readFileSync(resolve(__dirname, '../app/globals.css'), 'utf8');
    expect(css).toMatch(/@media \(min-width:\s*768px\)\s*\{\s*\.mobile-nav-pad\s*\{\s*padding-bottom:\s*0/s);
  });

  it('inside a lens reserves only the nav, so no empty strip shows above it', () => {
    const css = readFileSync(resolve(__dirname, '../app/globals.css'), 'utf8');
    expect(css).toMatch(/\.mobile-nav-pad--lens\s*\{\s*padding-bottom:\s*calc\(3\.5rem \+ env\(safe-area-inset-bottom/);
    // A lens with its own tab bar reserves room at the top, where that bar
    // now sits (Dec 26), and no extra room at the bottom.
    expect(css).toMatch(/\.mobile-nav-pad--lens:has\(\[data-lens-tabbar\]\)\s*\{\s*padding-top:\s*3\.5rem/);
    expect(css).not.toMatch(/\.mobile-nav-pad--lens:has\(\[data-lens-tabbar\]\)\s*\{\s*padding-bottom:\s*calc\(7rem/);
    expect(css).toMatch(/@media \(min-width: 768px\)[^@]*\.mobile-nav-pad--lens[^{]*\{ padding-bottom: 0; \}/);
  });
});
