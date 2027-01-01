import { describe, it, expect } from 'vitest';
import { HISTORY_KIND_WORDS } from '@/components/math/SymbolicWorkbench';

describe('math history labels', () => {
  it('names each kind of entry in plain words', () => {
    expect(HISTORY_KIND_WORDS.naturalQuery).toBe('Question');
    expect(HISTORY_KIND_WORDS.stepSolve).toBe('Solve');
    expect(HISTORY_KIND_WORDS.unitConvert).toBe('Unit conversion');
    expect(Object.values(HISTORY_KIND_WORDS).some((w) => /[a-z][A-Z]/.test(w))).toBe(false);
  });
});
