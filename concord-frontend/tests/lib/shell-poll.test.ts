import { describe, it, expect, beforeEach } from 'vitest';
import { nextPollDelay, shellPoll, shellRetry, errorStatus, MAX_BACKOFF_MS } from '@/lib/shell-poll';
import { setGuestMode } from '@/lib/guest-bridge';

const axiosErr = (status: number) => ({ response: { status } });
const q = (s: Partial<{ error: unknown; errorUpdateCount: number; errorUpdatedAt: number; dataUpdatedAt: number }>) => ({
  state: { error: null, errorUpdateCount: 0, errorUpdatedAt: 0, dataUpdatedAt: 0, ...s },
});

describe('shell poll policy', () => {
  beforeEach(() => setGuestMode(false));

  it('polls at the base rate when answers are fine', () => {
    expect(nextPollDelay(10_000, { refusals: 0, guest: false, authRequired: true })).toBe(10_000);
  });

  it('does not poll a guest for something that needs a session, but still polls public health', () => {
    expect(nextPollDelay(10_000, { refusals: 0, guest: true, authRequired: true })).toBe(false);
    expect(nextPollDelay(10_000, { refusals: 0, guest: true, authRequired: false })).toBe(10_000);
  });

  it('backs off exponentially on 401/403/429/503, capped', () => {
    for (const status of [401, 403, 429, 503]) {
      expect(nextPollDelay(10_000, { status, refusals: 1, guest: false, authRequired: true })).toBe(20_000);
      expect(nextPollDelay(10_000, { status, refusals: 3, guest: false, authRequired: true })).toBe(80_000);
      expect(nextPollDelay(10_000, { status, refusals: 50, guest: false, authRequired: true })).toBe(MAX_BACKOFF_MS);
    }
    // an ordinary server error is not a reason to slow the shell down
    expect(nextPollDelay(10_000, { status: 500, refusals: 3, guest: false, authRequired: true })).toBe(10_000);
  });

  it('shellPoll: a refusal streak doubles the interval and one success resets it', () => {
    const poll = shellPoll(10_000);
    const query = q({ dataUpdatedAt: 100, errorUpdateCount: 0 });
    expect(poll(query)).toBe(10_000);
    Object.assign(query.state, { error: axiosErr(401), errorUpdateCount: 1, errorUpdatedAt: 200 });
    expect(poll(query)).toBe(20_000);
    Object.assign(query.state, { errorUpdateCount: 2, errorUpdatedAt: 300 });
    expect(poll(query)).toBe(40_000);
    Object.assign(query.state, { dataUpdatedAt: 400 }); // a success
    expect(poll(query)).toBe(10_000);
    Object.assign(query.state, { error: axiosErr(429), errorUpdateCount: 3, errorUpdatedAt: 500 });
    expect(poll(query)).toBe(20_000); // the streak restarts from the success
  });

  it('shellPoll stops for a guest and resumes on sign-in', () => {
    const poll = shellPoll(10_000);
    setGuestMode(true);
    expect(poll(q({}))).toBe(false);
    setGuestMode(false);
    expect(poll(q({}))).toBe(10_000);
  });

  it('never retries a refusal; retries other failures once', () => {
    expect(shellRetry(0, axiosErr(401))).toBe(false);
    expect(shellRetry(0, axiosErr(503))).toBe(false);
    expect(shellRetry(0, axiosErr(500))).toBe(true);
    expect(shellRetry(1, axiosErr(500))).toBe(false);
    expect(errorStatus({ status: 429 })).toBe(429);
    expect(errorStatus(new Error('x'))).toBeUndefined();
  });
});
