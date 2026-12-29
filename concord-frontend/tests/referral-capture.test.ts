import { describe, it, expect, beforeEach } from 'vitest';
import { captureRefFromUrl, storedRef } from '@/lib/referral-capture';

describe('referral capture', () => {
  beforeEach(() => window.localStorage.clear());

  it('captures first-touch and never overwrites', () => {
    expect(captureRefFromUrl('?ref=Alpha')).toBe('alpha');
    expect(captureRefFromUrl('?ref=beta')).toBe('alpha');
    expect(storedRef()).toBe('alpha');
  });

  it('ignores organic and malformed refs', () => {
    expect(captureRefFromUrl('?ref=organic')).toBeNull();
    expect(captureRefFromUrl('?ref=bad%20code!')).toBeNull();
    expect(storedRef()).toBeNull();
  });
});
