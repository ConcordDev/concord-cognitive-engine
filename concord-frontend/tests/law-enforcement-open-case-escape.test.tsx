// FIX-law-enforcement-003 scoped leg: Escape left the Open Case form
// visible. Escape now dismisses it and returns focus to the Open Case
// toggle; the toggle reopens the form.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));

import { CaseManagementPanel } from '@/components/law-enforcement/CaseManagementPanel';

describe('Open Case form Escape', () => {
  beforeEach(() => {
    lensRun.mockReset();
    lensRun.mockImplementation(async () => ({ data: { ok: true, result: { cases: [] }, error: null } }));
  });

  it('Escape dismisses the form, focus returns to the toggle, toggle reopens', async () => {
    render(<CaseManagementPanel />);
    const title = await screen.findByPlaceholderText('Oak St burglary series');
    fireEvent.keyDown(title, { key: 'Escape' });
    expect(screen.queryByPlaceholderText('Oak St burglary series')).toBeNull();
    const toggle = screen.getByRole('button', { name: /open a case/i });
    await vi.waitFor(() => expect(document.activeElement).toBe(toggle));
    fireEvent.click(toggle);
    expect(await screen.findByPlaceholderText('Oak St burglary series')).toBeTruthy();
  });
});

describe('case status words', () => {
  it('read in sentence case, without underscores', async () => {
    const { statusWord } = await import('@/components/law-enforcement/CaseManagementPanel');
    expect([statusWord('under_investigation'), statusWord('open')]).toEqual(['Under investigation', 'Open']);
  });
});
