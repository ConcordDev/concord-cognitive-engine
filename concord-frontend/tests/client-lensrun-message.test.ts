/**
 * lensRun must carry a shaped lens failure's human `message` alongside
 * its machine `error` code (Review F15). The server shapes a macro
 * refusal as a 4xx body { ok:false, error:<code>, message:<human> };
 * lensRun's catch used to read only `error`, so every consumer
 * downstream had nothing but the code — or, in the repos workspace, a
 * flattened "network error" — to show the user.
 *
 * The api client's validateStatus is `status < 500`, so a live 4xx RESOLVES
 * (it never throws): these tests resolve the shaped 4xx from the adapter, the
 * way the real transport settles it, and it lands in lensRun's terminal
 * { ok:false } branch, which carries `message`. `error` keeps the
 * code (callers branch on it); `message` is the display text.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { api, lensRun } from '../lib/api/client';

describe('lensRun — shaped failure message carry', () => {
  const originalAdapter = api.defaults.adapter;
  afterEach(() => { api.defaults.adapter = originalAdapter; });

  it('a 4xx shaped refusal returns the code in error and the human sentence in message', async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      const response = {
        status: 400, statusText: '', headers: {}, config,
        data: { ok: false, error: 'branch_in_open_pr', message: 'Pull request #1 is still open against "feat" — merge or close it first.' },
      } as AxiosResponse;
      return response;
    };
    const r = await lensRun('repos', 'branch-delete', { repoId: 'r1', name: 'feat' });
    expect(r.data.ok).toBe(false);
    expect(r.data.error).toBe('branch_in_open_pr');
    expect(r.data.message).toBe('Pull request #1 is still open against "feat" — merge or close it first.');
  });

  it('an { ok:false, result:null, error, message } envelope keeps the message too', async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
      status: 200, statusText: '', headers: {}, config,
      data: { ok: false, result: null, error: 'calorie_goal_too_low', message: 'A goal under 1000 calories a day is not saved.' },
    } as AxiosResponse);
    const r = await lensRun('food', 'nutrition-goal-set', { calories: 600 });
    expect(r.data.ok).toBe(false);
    expect(r.data.error).toBe('calorie_goal_too_low');
    expect(r.data.message).toBe('A goal under 1000 calories a day is not saved.');
  });

  it('a successful call carries no message', async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
      status: 200, statusText: '', headers: {}, config, data: { ok: true, result: { ok: true, result: { n: 1 } } },
    } as AxiosResponse);
    const r = await lensRun('food', 'x', {});
    expect(r.data).toEqual({ ok: true, result: { n: 1 }, error: null });
  });

  it('a failure body without a message yields message: null (never a fabricated sentence)', async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      const response = {
        status: 422, statusText: '', headers: {}, config,
        data: { ok: false, error: 'commit_message_required' },
      } as AxiosResponse;
      return response;
    };
    const r = await lensRun('repos', 'file-save', {});
    expect(r.data.ok).toBe(false);
    expect(r.data.error).toBe('commit_message_required');
    expect(r.data.message).toBeNull();
  });

  it('a 200 terminal { ok:false } body also carries its message', async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
      status: 200, statusText: '', headers: {}, config,
      data: { ok: false, error: 'upstream_unavailable', message: 'The feed is unreachable right now.' },
    } as AxiosResponse);
    const r = await lensRun('atlas', 'geocode', {});
    expect(r.data.ok).toBe(false);
    expect(r.data.error).toBe('upstream_unavailable');
    expect(r.data.message).toBe('The feed is unreachable right now.');
  });
});

// The adapters above return a response directly, which skips axios's settle step:
// the real transports call settle(), which rejects any status validateStatus refuses.
// This one settles the same way, so it proves a live 4xx refusal really resolves.
describe('lensRun — a 4xx refusal settled the way the real transport settles it', () => {
  const originalAdapter = api.defaults.adapter;
  afterEach(() => { api.defaults.adapter = originalAdapter; });

  it('keeps the server message for a 400 refusal', async () => {
    api.defaults.adapter = (config: InternalAxiosRequestConfig) => new Promise((resolve, reject) => {
      const response = {
        status: 400, statusText: 'Bad Request', headers: {}, config,
        data: { ok: false, error: 'usda_unavailable', reason: 'upstream_backoff', message: "USDA FoodData Central didn't answer. Try again later." },
      } as AxiosResponse;
      const ok = !config.validateStatus || config.validateStatus(response.status);
      if (ok) resolve(response);
      else reject(Object.assign(new Error(`Request failed with status code ${response.status}`), { isAxiosError: true, config, response }));
    });
    const r = await lensRun('food', 'recipe-nutrition-usda', { id: 'r1' });
    expect(r.data.ok).toBe(false);
    expect(r.data.error).toBe('usda_unavailable');
    expect(r.data.message).toBe("USDA FoodData Central didn't answer. Try again later.");
  });
});
