import { describe, it, expect, vi } from 'vitest';

const redirect = vi.fn();
vi.mock('next/navigation', () => ({ redirect: (p: string) => redirect(p) }));

describe('Messages step 9: one message system', () => {
  it('the old /messages page sends people to the Messages lens', async () => {
    const mod = await import('@/app/messages/page');
    mod.default();
    expect(redirect).toHaveBeenCalledWith('/lenses/message');
  });
  it('the lens page has no export button that exports nothing', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync('app/lenses/message/page.tsx', 'utf8');
    expect(src).not.toContain('DTUExportButton');
  });
});
