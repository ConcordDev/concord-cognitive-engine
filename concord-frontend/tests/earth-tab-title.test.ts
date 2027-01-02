import { describe, it, expect } from 'vitest';
import { pageNameAt } from '@/lib/shell/app-lines';

describe('Earth tab title', () => {
  it('the browser tab names Earth, as the page header does', () => {
    expect(pageNameAt('/lenses/environment')).toBe('Earth');
  });
});
