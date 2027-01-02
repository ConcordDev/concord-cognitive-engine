import { describe, it, expect } from 'vitest';
import { pagesInEighths } from '@/components/film-studios/eighths';

describe('film page counts', () => {
  it('reads in eighths, the way a stripboard counts', () => {
    expect([pagesInEighths(11), pagesInEighths(3), pagesInEighths(8), pagesInEighths(16), pagesInEighths(0)]).toEqual(['1 3/8', '3/8', '1', '2', '0/8']);
  });
});
