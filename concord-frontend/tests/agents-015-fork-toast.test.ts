/**
 * FIX-agents-015 leg 2 (toast half): a fork-preview DTU miss must not toast
 * the raw code. ForkPreviewPanel already renders the friendly inline copy
 * ("One or more of those DTU ids do not exist — check the ids and try
 * again."), so the global lens-run toast for `dtu_not_found` is a duplicate
 * that shows the raw code ("dtu not found"). The code is in
 * QUIET_LENS_ERRORS, so lensRun still returns the code to the caller (the
 * panel branches on it) but no toast is added. Fails on the pre-fix build,
 * where the interceptor toasts the humanized raw code.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { api, lensRun } from '../lib/api/client';
import { useUIStore } from '@/store/ui';

describe('lensRun — dtu_not_found is quiet (FIX-agents-015 leg 2)', () => {
  const originalAdapter = api.defaults.adapter;
  afterEach(() => { api.defaults.adapter = originalAdapter; });

  it('a 404 dtu_not_found refusal returns the code and adds no toast', async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      const response = {
        status: 404, statusText: '', headers: {}, config,
        data: { ok: false, error: 'dtu_not_found', reason: 'one or more dtuIds do not exist' },
      } as AxiosResponse;
      return response;
    };
    const before = useUIStore.getState().toasts.length;
    const r = await lensRun('fork', 'instantiate_preview', { dtuIds: ['dtu_x'] });
    expect(r.data.ok).toBe(false);
    expect(r.data.error).toBe('dtu_not_found');
    const after = useUIStore.getState().toasts;
    expect(after.length).toBe(before);
    expect(after.some((t) => /dtu not found/i.test(t.message ?? ''))).toBe(false);
  });
});
