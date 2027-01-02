// HR times: until the business picks a time zone, the owner's own zone
// from this device is saved once and used, never UTC by default.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { adoptDeviceZone, _resetAdoptedZone } from '@/components/hr/hrFormat';

beforeEach(() => _resetAdoptedZone());
const device = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe('HR time zone', () => {
  it('keeps a zone the business already chose', async () => {
    const save = vi.fn(async () => ({}));
    expect(await adoptDeviceZone('Europe/London', true, save)).toBe('Europe/London');
    expect(save).not.toHaveBeenCalled();
  });
  it('adopts and saves the device zone once when none was chosen', async () => {
    const save = vi.fn(async () => ({}));
    const current = device === 'UTC' ? 'Asia/Tokyo' : 'UTC';
    const [a, b] = await Promise.all([adoptDeviceZone(current, false, save), adoptDeviceZone(current, false, save)]);
    expect(a).toBe(device);
    expect(b).toBe(device);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(device);
  });
  it('keeps showing the stored zone when saving fails', async () => {
    const current = device === 'UTC' ? 'Asia/Tokyo' : 'UTC';
    expect(await adoptDeviceZone(current, false, async () => { throw new Error('offline'); })).toBe(current);
  });
});
