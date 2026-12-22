import { beforeEach, describe, expect, it, vi } from 'vitest';

const lensRun = vi.fn();
const downloadFile = vi.fn();
const showToast = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/lib/utils', async (orig) => ({ ...(await orig<typeof import('@/lib/utils')>()), downloadFile: (...a: unknown[]) => downloadFile(...a) }));
vi.mock('@/components/common/Toasts', () => ({ showToast: (...a: unknown[]) => showToast(...a) }));

import { exportIcs } from '@/components/legal/CalendarPanel';

describe('docket .ics export', () => {
  beforeEach(() => { lensRun.mockReset(); downloadFile.mockReset(); showToast.mockReset(); });
  it('downloads the file the server built, as text/calendar', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, result: { fileName: 'chambers-docket.ics', mime: 'text/calendar', body: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' } } });
    expect(await exportIcs()).toBe(true);
    expect(lensRun).toHaveBeenCalledWith({ domain: 'legal', action: 'calendar-export-ics', input: {} });
    expect(downloadFile).toHaveBeenCalledWith('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', 'chambers-docket.ics', 'text/calendar');
  });
  it('one event sends its id', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, result: { fileName: 'EV-00001.ics', mime: 'text/calendar', body: 'x' } } });
    await exportIcs('ev_1');
    expect(lensRun).toHaveBeenCalledWith({ domain: 'legal', action: 'calendar-export-ics', input: { id: 'ev_1' } });
  });
  it('says so when there is nothing to export, and downloads nothing', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, result: null, error: 'nothing_to_export', message: 'There are no docket events to export yet.' } });
    expect(await exportIcs()).toBe(false);
    expect(downloadFile).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith('error', 'There are no docket events to export yet.');
  });
});
