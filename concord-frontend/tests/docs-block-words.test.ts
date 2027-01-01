import { describe, it, expect } from 'vitest';
import { BLOCK_WORDS } from '@/components/docs/Herbarium';

describe('docs block type names', () => {
  it('names every block type in plain words, no raw ids', () => {
    expect(BLOCK_WORDS.heading1).toBe('Heading 1');
    expect(BLOCK_WORDS.bulleted_list).toBe('Bulleted list');
    expect(BLOCK_WORDS.todo).toBe('To-do');
    for (const w of Object.values(BLOCK_WORDS)) expect(w).not.toMatch(/_|^[a-z]/);
  });
});
