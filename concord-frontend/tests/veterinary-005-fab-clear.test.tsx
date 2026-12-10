/**
 * FIX-veterinary-005 — at 390x844 the fixed Book-an-appointment CTA
 * overlapped the Patients view's Register patient action (measured
 * live 2026-12-04: CTA 736-780 vs Register 772-804). The view-tab
 * strip already scrolls (overflow-x-auto, scrollW 1431 > clientW
 * 356), so that leg needed no build. The page content carries mobile
 * bottom padding so actions scroll clear of the fixed CTA.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

describe('FIX-veterinary-005 — FAB clearance at 390px', () => {
  const s = read('app/lenses/veterinary/page.tsx');

  it('page content carries mobile bottom padding clear of the fixed CTA', () => {
    expect(s).toContain('className="space-y-5 pb-24 sm:pb-0"');
  });
});
