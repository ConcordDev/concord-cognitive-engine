import { describe, it, expect } from 'vitest';
import { cabinetFontVars, monoFont, sansFont, serifFont } from '@/components/healthcare/cabinet/cabinetFonts';

describe('cabinet fonts', () => {
  it('exposes the three cabinet faces and a combined CSS-variable class string', () => {
    expect(serifFont.variable).toBe('--cb-font-serif');
    expect(sansFont.variable).toBe('--cb-font-sans');
    expect(monoFont.variable).toBe('--cb-font-mono');
    expect(cabinetFontVars).toContain('--cb-font-serif');
    expect(cabinetFontVars).toContain('--cb-font-sans');
    expect(cabinetFontVars).toContain('--cb-font-mono');
  });
});
