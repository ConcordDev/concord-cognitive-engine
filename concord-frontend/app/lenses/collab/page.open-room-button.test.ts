import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Pin test (Collab D2 repair leg, Review 4 grading in collab.md): the
// room composer's own submit button — the "Open room" control the
// accessibility tree presents as the create action — was styled
// sr-only, a 1x1px clipped element the Note field covers, so a pointer
// click on it was refused as covered while keyboard activation worked.
// The cure makes it a real visible button in the form flow. Source-level
// pin in the FIX-agents-007 idiom: the button is inline in the page and
// the defect was a class string.
const src = readFileSync(join(__dirname, 'page.tsx'), 'utf8');
const submit = src.match(/<button type="submit" disabled=\{busy\} className="([^"]+)">Open room<\/button>/);

describe("Collab composer 'Open room' submit button is pointer-clickable (D2 repair)", () => {
  it('the composer has a submit button named Open room', () => {
    expect(submit).not.toBeNull();
  });

  it('is not hidden behind the sr-only clip', () => {
    expect(submit![1]).not.toContain('sr-only');
    expect(submit![1]).not.toContain('hidden');
  });

  it('carries a visible affordance with a real tap target', () => {
    expect(submit![1]).toContain('underline');
    expect(submit![1]).toMatch(/py-\d/);
    expect(submit![1]).toContain('text-[15px]');
  });

  it('the visible "Open a room" pill that also triggers submit is untouched', () => {
    expect(src).toContain('Open a room');
    expect(src).toContain('composerSubmitRef.current?.()');
  });
});
