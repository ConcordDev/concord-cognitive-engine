import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Messages view switch (step 5)', () => {
  it('swaps panels with no exit animation holding the old one on screen', () => {
    const src = readFileSync(join(__dirname, '..', 'app', 'lenses', 'message', 'page.tsx'), 'utf8');
    expect(src).not.toMatch(/AnimatePresence/);
    expect(src).not.toMatch(/mode="wait"/);
    expect(src).toMatch(/active === 'chats' && <TubeDesk/);
  });
});
