// Mind step 15: sleep form — last night by default, time pickers, edit, delete.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls: Array<[string, any]> = [];
let entries: any[] = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, action: string, input: any) => {
    calls.push([action, input]);
    if (action === 'sleep-history') return { data: { ok: true, result: { series: entries, avgHours: 7, avgQuality: 3 } } };
    if (action === 'sleep-log') { entries = [...entries, { id: 's1', hoursSlept: 8, quality: input.quality, bedtime: input.bedtime, wakeTime: input.wakeTime, date: input.date }]; return { data: { ok: true, result: {} } }; }
    if (action === 'sleep-update') { entries = entries.map((e) => (e.id === input.id ? { ...e, quality: input.quality } : e)); return { data: { ok: true, result: {} } }; }
    if (action === 'sleep-delete') { entries = entries.filter((e) => e.id !== input.id); return { data: { ok: true, result: {} } }; }
    return { data: { ok: true, result: {} } };
  }),
}));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>, BarChart: () => null, Bar: () => null,
  XAxis: () => null, YAxis: () => null, Tooltip: () => null, CartesianGrid: () => null,
}));

import { MhSleepPanel } from '@/components/mental-health/MhSleepPanel';

const yesterday = () => {
  const d = new Date(); d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('Mind step 15 — sleep', () => {
  beforeEach(() => { calls.length = 0; entries = []; });

  it('defaults to last night, logs it, edits it, deletes it', async () => {
    render(<MhSleepPanel onChange={() => {}} />);
    const date = (await screen.findByLabelText('Night of')) as HTMLInputElement;
    expect(date.value).toBe(yesterday());
    expect((screen.getByLabelText('Bedtime') as HTMLInputElement).type).toBe('time');
    expect((screen.getByLabelText('Wake time') as HTMLInputElement).type).toBe('time');

    fireEvent.click(screen.getByRole('button', { name: /log sleep/i }));
    await screen.findByLabelText(`Edit ${yesterday()}`);
    expect(calls.find(([a]) => a === 'sleep-log')![1]).toMatchObject({ date: yesterday(), bedtime: '23:00', wakeTime: '07:00' });

    fireEvent.click(screen.getByLabelText(`Edit ${yesterday()}`));
    fireEvent.change(screen.getByLabelText('Sleep quality'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(calls.some(([a, i]) => a === 'sleep-update' && i.quality === 5)).toBe(true));

    fireEvent.click(await screen.findByLabelText(`Delete ${yesterday()}`));
    fireEvent.click(screen.getByRole('button', { name: /delete this night/i }));
    await waitFor(() => expect(calls.some(([a]) => a === 'sleep-delete')).toBe(true));
    await waitFor(() => expect(screen.queryByLabelText(`Edit ${yesterday()}`)).toBeNull());
  });
});
