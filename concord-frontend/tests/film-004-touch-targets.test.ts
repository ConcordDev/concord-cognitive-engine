/**
 * film-004-touch-targets.test.ts — FIX-film-studios-004 guard (B8).
 *
 * The 44px bar: every sidebar/action target on the Film Studios lens must
 * be at least 44px tall with a visible target box. Review 5 measured six
 * targets below it (Office 33, Cinema 39, + New production 34, rename
 * field 42 outer / 36 interior, Save 36, Cancel 9px bare text), and the
 * fix of record 3a84d975b does not hold on any of them.
 *
 * Each pin holds one target at the 44px bar in the source, in the same
 * source-assertion idiom as the CB-0463 silent-validation genus pins.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const FE = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(FE, rel), 'utf8');

describe('FIX-film-studios-004 touch targets', () => {
  it('Office and Cinema tabs are at least 44px tall', () => {
    const src = read('components/film-studios/office/Office.tsx');
    expect(src).toContain('fo-slate rounded min-h-[44px] px-3 py-1.5 text-[14px]');
  });

  it('+ New production is at least 44px tall', () => {
    const src = read('components/film-studios/office/Office.tsx');
    expect(src).toContain('fo-btn fo-btn-tape !min-h-[44px] !px-3 text-[13px]');
  });

  it('the rename field is at least 44px tall (outer)', () => {
    const css = read('components/film-studios/office/office.css');
    expect(css).toContain('.fo-input { width: 100%; min-height: 44px;');
  });

  it('Save is at least 44px tall (.fo-btn base)', () => {
    const css = read('components/film-studios/office/office.css');
    expect(css).toContain('.fo-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 44px;');
  });

  it('Cancel has a visible target box at 44px (no quiet style on the rename Cancel)', () => {
    const src = read('components/film-studios/office/Office.tsx');
    expect(src).toContain("setRenamingProduction(false)} className=\"fo-btn\">Cancel</button>");
    expect(src).not.toContain("setRenamingProduction(false)} className=\"fo-btn fo-btn-quiet\">Cancel</button>");
  });
});
