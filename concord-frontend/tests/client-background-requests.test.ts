/**
 * Studio "Server busy" / "Concord did not respond" fix: an autosave or a file
 * upload is a background request. It tells the server it can wait
 * (X-Concord-Background), is not retried by the client (the studio backs off
 * on its own), and raises no toast or busy banner. A normal request is unchanged.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { api, lensRun, isBackgroundRequest } from '../lib/api/client';
import { useUIStore } from '@/store/ui';
import { getServerBusy, _resetServerBusyForTest } from '@/lib/realtime/server-busy';

const BUSY = { ok: false, error: 'service_overloaded', code: 'service_overloaded', message: 'Server is busy. Retry shortly.', retryAfterS: 0.5 };

describe('background requests', () => {
  const originalAdapter = api.defaults.adapter;
  let calls: InternalAxiosRequestConfig[] = [];

  beforeEach(() => {
    calls = [];
    useUIStore.getState().clearRequestErrors();
    useUIStore.setState({ toasts: [] });
    _resetServerBusyForTest();
  });
  afterEach(() => { api.defaults.adapter = originalAdapter; });

  function answer(status: number, data: unknown) {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      calls.push(config);
      const response = { status, statusText: '', headers: {}, config, data } as AxiosResponse;
      if (status >= 200 && status < 300) return response;
      throw new axios.AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_RESPONSE', config, undefined, response);
    };
  }

  function dropConnection() {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      calls.push(config);
      throw new axios.AxiosError('Network Error', 'ERR_NETWORK', config, {});
    };
  }

  it('isBackgroundRequest reads the flag', () => {
    expect(isBackgroundRequest({ concordBackground: true })).toBe(true);
    expect(isBackgroundRequest({})).toBe(false);
    expect(isBackgroundRequest(undefined)).toBe(false);
  });

  it('a background lens call sends the background header', async () => {
    answer(200, { ok: true, result: { project: { id: 'p1' } } });
    const r = await lensRun({ domain: 'studio', action: 'project-save', input: {}, background: true });
    expect(r.data.ok).toBe(true);
    expect(calls[0].headers['X-Concord-Background']).toBe('1');
  });

  it('a normal lens call does not', async () => {
    answer(200, { ok: true, result: {} });
    await lensRun('studio', 'project-save', {});
    expect(calls[0].headers['X-Concord-Background']).toBeUndefined();
  });

  it('a busy server: a background call fails once, quietly, with its status', async () => {
    answer(503, BUSY);
    const r = await lensRun({ domain: 'studio', action: 'project-save', input: {}, background: true });
    expect(r.data.ok).toBe(false);
    expect(r.data.status).toBe(503);
    expect(calls).toHaveLength(1);
    expect(useUIStore.getState().toasts).toHaveLength(0);
    expect(getServerBusy()).toBeNull();
  });

  it('no response: a background upload raises no "did not respond" toast', async () => {
    dropConnection();
    await expect(api.put('/api/studio/audio/p/a', new Uint8Array(4), { concordBackground: true })).rejects.toMatchObject({ statusCode: 0 });
    expect(calls).toHaveLength(1);
    expect(useUIStore.getState().toasts).toHaveLength(0);
  });

  it('the same busy answer on a normal call still retries and tells the person', async () => {
    answer(503, BUSY);
    const r = await lensRun('studio', 'project-save', {});
    expect(r.data.ok).toBe(false);
    expect(calls.length).toBeGreaterThan(1);
    expect(useUIStore.getState().toasts.length).toBeGreaterThan(0);
  }, 10000);
});
