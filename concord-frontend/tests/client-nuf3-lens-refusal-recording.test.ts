/**
 * NU-F3: an answered lens business refusal must not be recorded as a
 * request error.
 *
 * Live repro (2026-12-04, Neuro lens, GB-1842): Epoch on neuro-512.csv
 * is refused by the server at 400 with
 * { ok:false, error:"Recording has no event markers to epoch around." }.
 * That is the server answering correctly — a business refusal, not a
 * failure — but the api client's error interceptor recorded it via
 * addRequestError, so the shell's issue indicator (OperatorErrorBanner
 * counts requestErrorTotal raw) moved to "1 issue" for a non-error.
 *
 * The cure lives in the error interceptor's recording path
 * (lib/api/client.ts): an answered /api/lens/run 4xx with { ok:false }
 * is not recorded — UNLESS it is a handler defect (invalid_input with
 * reason type_error / not_a_function / invalid_time), which stays
 * recorded with reason 'handler_defect' so System Status keeps
 * counting it. 5xx, timeouts and network failures are untouched.
 *
 * These tests drive the refusal through lensRun with a replaced
 * adapter, the way the real transport settles it, and read the UI
 * store's request-error record — the same record the banner counts.
 * The adapter below is transport-faithful: it REJECTS with a real
 * AxiosError for 4xx/5xx, because the real transport's settle does
 * (the request interceptor's `validateStatus = status < 500` override
 * never fires — Axios already supplies a default validateStatus, so
 * the override condition is false; Node probe 2026-12-04). A plain
 * resolving adapter would route every status through the success
 * interceptor instead and never exercise the recording path at all.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { api, lensRun } from '../lib/api/client';
import { useUIStore } from '@/store/ui';

describe('NU-F3 — answered lens business refusals are not request errors', () => {
  const originalAdapter = api.defaults.adapter;

  beforeEach(() => {
    useUIStore.getState().clearRequestErrors();
    useUIStore.setState({ toasts: [] });
  });

  afterEach(() => {
    api.defaults.adapter = originalAdapter;
  });

  function settle(status: number, data: unknown) {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      const response = { status, statusText: '', headers: {}, config, data } as AxiosResponse;
      if (status >= 200 && status < 300) return response;
      throw new axios.AxiosError(
        `Request failed with status code ${status}`,
        status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
        config,
        undefined,
        response,
      );
    };
  }

  it('an Epoch refusal (400, ok:false) records no request error', async () => {
    settle(400, { ok: false, error: 'Recording has no event markers to epoch around.' });
    const r = await lensRun('neuro', 'epoch', { recordingId: 'neuro-512.csv' });
    expect(r.data.ok).toBe(false);
    expect(r.data.error).toBe('Recording has no event markers to epoch around.');
    expect(useUIStore.getState().requestErrorTotal).toBe(0);
    expect(useUIStore.getState().requestErrors).toHaveLength(0);
  });

  it('a handler defect on the same path still records, stamped handler_defect', async () => {
    settle(400, { ok: false, error: 'invalid_input', reason: 'type_error' });
    const r = await lensRun('neuro', 'epoch', { recordingId: 'neuro-512.csv' });
    expect(r.data.ok).toBe(false);
    const errors = useUIStore.getState().requestErrors;
    expect(useUIStore.getState().requestErrorTotal).toBe(1);
    expect(errors).toHaveLength(1);
    expect(errors[0].status).toBe(400);
    expect(errors[0].reason).toBe('handler_defect');
  });

  it('a 5xx on /api/lens/run still records', async () => {
    settle(500, { ok: false, error: 'boom' });
    const r = await lensRun('neuro', 'epoch', { recordingId: 'neuro-512.csv' });
    expect(r.data.ok).toBe(false);
    expect(useUIStore.getState().requestErrorTotal).toBe(1);
    expect(useUIStore.getState().requestErrors[0].status).toBe(500);
  });

  it('a 400 on a non-lens path still records', async () => {
    settle(400, { ok: false, error: 'nope' });
    await expect(api.post('/api/other', {})).rejects.toBeDefined();
    expect(useUIStore.getState().requestErrorTotal).toBe(1);
    expect(useUIStore.getState().requestErrors[0].status).toBe(400);
  });
});
