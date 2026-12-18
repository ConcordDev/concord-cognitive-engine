import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';

const redirect = vi.fn();
vi.mock('next/navigation', () => ({ redirect: (p: string) => redirect(p) }));

describe('Messages step 10: Gmail is a tab', () => {
  it('/lenses/mail sends people to the Gmail tab', async () => {
    const mod = await import('@/app/lenses/mail/page');
    mod.default();
    expect(redirect).toHaveBeenCalledWith('/lenses/message?view=gmail');
  });
  it('the Messages page has a Gmail view that mounts the mail client', () => {
    const src = fs.readFileSync('app/lenses/message/page.tsx', 'utf8');
    expect(src).toContain("id: 'gmail'");
    expect(src).toContain('<MailClient');
  });
  it('the compose sheet closes on Escape', () => {
    const src = fs.readFileSync('components/mail/client/ComposeSheet.tsx', 'utf8');
    expect(src).toMatch(/e\.key === 'Escape'/);
  });
});
