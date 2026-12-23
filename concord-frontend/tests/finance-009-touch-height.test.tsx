// FIX-finance-009: the snapshot-delete control measured 18px tall at 390px
// (B9: Delete snapshot 18px in two methods, Back to what you hold 20px,
// bills + control 24px), against the 44px touch target the rest of the
// finance header already meets (min-h-11). Root cause: the three graded
// controls carried bare text classes with no padding or min-height.
// A render pin cannot grade this by measurement — jsdom does not compute
// layout — so the pin asserts, on the rendered button, the min-h-11 sizing
// the layout depends on (same idiom as calendar-010's source-pin, here
// render-based where the component is renderable; the page-level Back
// button is source-pinned because the full finance page is too heavy to
// mount for one button). Tailwind min-h-11 = 2.75rem = 44px.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { SnapshotHistory } from '@/components/finance/SnapshotHistory';
import { BillReminders } from '@/components/finance/BillReminders';
import { BillsCalendar } from '@/components/finance/BillsCalendar';


beforeEach(() => { lensRunMock.mockReset(); });

// min-h-11 floors the hit area at 44px; inline-flex + items-center keeps
// the small label vertically centred inside it.
function assertTouchHeight(el: HTMLElement) {
  expect(el.classList.contains('min-h-11')).toBe(true);
  expect(el.classList.contains('inline-flex')).toBe(true);
  expect(el.classList.contains('items-center')).toBe(true);
}

describe('FIX-finance-009 — small finance controls are 44px touch targets', () => {
  it('the Delete snapshot arm control is a 44px target', () => {
    render(
      <SnapshotHistory
        snapshots={[{ date: '2026-10-01', total: 1200 }]}
        onDeleted={vi.fn()}
      />,
    );
    const del = screen.getByRole('button', { name: 'Delete snapshot 2026-10-01' });
    assertTouchHeight(del);
    // The 12px label itself is unchanged — only the hit area grew.
    expect(del.className).toContain('text-[12px]');
    expect(del.className).toContain('text-rose-300');
  });

  it('every small control on the Envelope Desk is a 44px target on a phone', () => {
    // jsdom lays nothing out, so this reads the phone rules themselves. The
    // desk was also measured in a real browser at 390px.
    const css = readFileSync(resolve(__dirname, '../components/finance/desk/desk.module.css'), 'utf8');
    const phone = css.slice(css.indexOf('@media (max-width: 719px)'));
    expect(phone).toMatch(/\.rooms > div button \{ min-height: 44px; \}/);
    expect(phone).toMatch(/\.reviewButton \{ min-height: 44px;/);
    const small = phone.match(/([^{}]*)\{ min-height: 44px; \}\s*\.close/)?.[1] ?? '';
    for (const c of ['.link', '.quiet', '.danger', '.seg button', '.sideTabs button', '.brass', '.monthPick button']) expect(small).toContain(c);
    expect(phone).toMatch(/\.close, \.monthPick button \{ width: 44px; height: 44px; \}/);
  });

  it('Snooze and Mark paid are 44px targets', async () => {
    lensRunMock.mockImplementation((...args: unknown[]) => {
      if (args[0] === 'finance' && args[1] === 'bill-reminders') {
        return Promise.resolve({
          data: {
            ok: true,
            result: {
              reminders: [{
                billId: 'b1', name: 'Electric', amount: 85,
                dueDate: '2026-12-10', daysUntil: 1, status: 'due_soon',
                autopay: false, notify: true, message: 'Due in 1 day',
              }],
              actionable: [], overdueCount: 0, dueSoonCount: 1, leadDays: 5,
            },
          },
        });
      }
      return Promise.resolve({ data: { ok: true } });
    });
    render(<BillReminders />);
    const snooze = await screen.findByRole('button', { name: /Snooze/ });
    const markPaid = await screen.findByRole('button', { name: /Mark paid/ });
    assertTouchHeight(snooze);
    assertTouchHeight(markPaid);
  });

  it('the New-bill + button is a 44px target in both dimensions', async () => {
    lensRunMock.mockImplementation((arg: unknown) => {
      const a = arg as { action?: string };
      if (a?.action === 'bills-list') {
        return Promise.resolve({ data: { result: { bills: [] } } });
      }
      return Promise.resolve({ data: { result: null } });
    });
    render(<BillsCalendar />);
    const plus = screen.getByTitle('New bill');
    expect(plus.tagName).toBe('BUTTON');
    assertTouchHeight(plus);
    expect(plus.classList.contains('min-w-11')).toBe(true);
  });

  it('the delete flow still arms and confirms (guard)', async () => {
    lensRunMock.mockResolvedValue({ data: { ok: true, result: { deleted: true, date: '2026-10-01' } } });
    render(
      <SnapshotHistory
        snapshots={[{ date: '2026-10-01', total: 1200 }]}
        onDeleted={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete snapshot 2026-10-01' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete snapshot 2026-10-01' }));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(
      'finance', 'net-worth-snapshot-delete', { date: '2026-10-01' },
    ));
  });

  it('the New-bill + button still opens the create form (guard)', async () => {
    lensRunMock.mockImplementation((arg: unknown) => {
      const a = arg as { action?: string };
      if (a?.action === 'bills-list') {
        return Promise.resolve({ data: { result: { bills: [] } } });
      }
      return Promise.resolve({ data: { result: null } });
    });
    render(<BillsCalendar />);
    fireEvent.click(screen.getByTitle('New bill'));
    expect(await screen.findByPlaceholderText('Name')).toBeTruthy();
  });
});
