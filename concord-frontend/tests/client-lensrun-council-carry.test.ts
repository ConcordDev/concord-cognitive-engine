/**
 * FIX-wellness-004 (layer 1) — lensRun must carry a Council rejection's
 * reason / score / minScore through to the caller.
 *
 * The WellnessActionPanel names the rejection from these fields via
 * councilRejectSentence. Before this cure both of lensRun's failure paths
 * dropped them (the terminal unwrap path returned only error / message +
 * honestKeyFields, and the catch path the same), so the panel could only
 * ever see 'Council rejected DTU' — or, as filed, mask the refusal as
 * 'No DTU id returned.'.
 *
 * Pattern follows tests/client-lensrun-message.test.ts (Review F15): stub
 * the transport via api.defaults.adapter and call the REAL lensRun. Both
 * refusal tests resolve the shaped body (status 200 and the real status
 * 400 — the client's validateStatus is `status < 500`, so a live 400
 * resolves and lands in lensRun's terminal { ok:false } branch). The
 * catch-path carry-through is NOT exercised by a thrown 400 here: the
 * response error interceptor converts a thrown 400 into a ValidationError
 * carrying only the message (see the note above the last test), so a
 * thrown Council body never reaches lensRun's catch with its fields.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { api, lensRun } from '../lib/api/client';

describe('FIX-wellness-004 — lensRun carries Council rejection fields', () => {
  const originalAdapter = api.defaults.adapter;
  afterEach(() => { api.defaults.adapter = originalAdapter; });

  it('a 200 terminal { ok:false } Council body carries reason/score/minScore', async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
      status: 200, statusText: '', headers: {}, config,
      data: { ok: false, error: 'Council rejected DTU', message: null, reason: 'knowledge_insufficient_structure', score: 1, minScore: 2 },
    } as AxiosResponse);
    const r = await lensRun('dtu', 'create', {});
    expect(r.data.ok).toBe(false);
    expect(r.data.error).toBe('Council rejected DTU');
    expect(r.data.reason).toBe('knowledge_insufficient_structure');
    expect(r.data.score).toBe(1);
    expect(r.data.minScore).toBe(2);
  });

  it('a 400 shaped refusal RESOLVES (validateStatus < 500) and lands in the terminal path carrying reason/score/minScore', async () => {
    // This is the real production flow for a Council rejection: the api
    // client's validateStatus is `status < 500`, so a live 400 resolves
    // (it never throws) and lands in lensRun's terminal { ok:false }
    // branch — the same branch test 1 covers at status 200, here at the
    // status the Council rejection actually arrives with.
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
      status: 400, statusText: '', headers: {}, config,
      data: { ok: false, error: 'Council rejected DTU', message: null, reason: 'knowledge_insufficient_structure', score: 1, minScore: 2 },
    } as AxiosResponse);
    const r = await lensRun('dtu', 'create', {});
    expect(r.data.ok).toBe(false);
    expect(r.data.error).toBe('Council rejected DTU');
    expect(r.data.reason).toBe('knowledge_insufficient_structure');
    expect(r.data.score).toBe(1);
    expect(r.data.minScore).toBe(2);
  });

  // NOTE — no thrown-400 catch test here, deliberately. A thrown 400 does
  // NOT reach lensRun's catch with its body: the response error
  // interceptor (client.ts, the fromAxiosError conversion) turns a thrown
  // 400 into a ValidationError carrying only the message, dropping
  // `response` entirely — pre-existing behaviour, out of scope for this
  // cure. The catch-path carry-through in lensRun covers thrown errors
  // that retain `.response` (e.g. the geocoder bypass, which keeps the
  // raw error) and is kept for symmetry with the existing `message`
  // carry-through in the same return statement; it is verified by
  // code-reading + transpile, not by a live throw through this instance.

  it('missing_api_key still wins: honestKeyFields overrides the carried reason', async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
      status: 200, statusText: '', headers: {}, config,
      data: { ok: false, error: 'missing_api_key', message: 'needs a key', reason: 'missing_api_key', envVar: 'SOME_KEY', signupUrl: 'https://example.test/signup' },
    } as AxiosResponse);
    const r = await lensRun('atlas', 'geocode', {});
    expect(r.data.ok).toBe(false);
    expect(r.data.reason).toBe('missing_api_key');
    expect(r.data.envVar).toBe('SOME_KEY');
    expect(r.data.signupUrl).toBe('https://example.test/signup');
  });

  it('a failure body without reason/score/minScore leaves them undefined (no fabrication)', async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
      status: 200, statusText: '', headers: {}, config,
      data: { ok: false, error: 'upstream_unavailable', message: 'The feed is unreachable right now.' },
    } as AxiosResponse);
    const r = await lensRun('atlas', 'geocode', {});
    expect(r.data.ok).toBe(false);
    expect(r.data.reason).toBeUndefined();
    expect(r.data.score).toBeUndefined();
    expect(r.data.minScore).toBeUndefined();
  });
});
