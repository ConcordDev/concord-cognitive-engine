// A screen that shows a refusal next to its own button asks for no pop-up as
// well; every other refusal still pops up.
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { api, lensRun } from '../lib/api/client';
import { useUIStore } from '@/store/ui';

const originalAdapter = api.defaults.adapter;
beforeEach(() => {
  useUIStore.setState({ toasts: [] });
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
    status: 400, statusText: '', headers: {}, config, data: { ok: false, error: 'needs_price', message: 'Set a price for: Labour.' },
  }) as AxiosResponse;
});
afterEach(() => { api.defaults.adapter = originalAdapter; });

describe('lensRun inlineError', () => {
  it('gives the caller the reason and raises no pop-up', async () => {
    const r = await lensRun({ domain: 'trades', action: 'quotes-send', input: {}, inlineError: true });
    expect(r.data).toMatchObject({ ok: false, message: 'Set a price for: Labour.' });
    expect(useUIStore.getState().toasts).toHaveLength(0);
  });
  it('still pops up when the screen did not ask for that', async () => {
    await lensRun({ domain: 'trades', action: 'quotes-send', input: {} });
    expect(useUIStore.getState().toasts).toHaveLength(1);
  });
});
