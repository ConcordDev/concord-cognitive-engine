// Auth pages show the server's reason for a refused request. The API client converts axios
// errors to ConcordError, so reading `response.data.error` alone showed "Registration failed"
// for a taken username (found by the E2E infra suite, 2026-12-10).
import { describe, expect, it } from 'vitest';
import { ConflictError, ForbiddenError, fromAxiosError, serverErrorCode, serverErrorMessage } from '@/lib/errors';

const axiosErr = (status: number, data: Record<string, unknown>) => ({ response: { status, data }, message: 'Request failed' });

describe('serverErrorMessage', () => {
  it('reads the server sentence from a raw axios error', () => {
    expect(serverErrorMessage(axiosErr(409, { error: 'Username already taken' }), 'fallback')).toBe('Username already taken');
  });
  it('reads it from the converted ConcordError', () => {
    expect(serverErrorMessage(fromAxiosError(axiosErr(409, { error: 'Username already taken' })), 'fallback')).toBe('Username already taken');
    expect(serverErrorMessage(new ConflictError('Email already registered'), 'fallback')).toBe('Email already registered');
  });
  it('never shows "Session expired" for a refused sign-in, nor a server fault', () => {
    expect(serverErrorMessage(fromAxiosError(axiosErr(401, { error: 'Invalid credentials' })), 'Invalid credentials')).toBe('Invalid credentials');
    expect(serverErrorMessage(fromAxiosError(axiosErr(500, { error: 'db exploded' })), 'Try again.')).toBe('Try again.');
    expect(serverErrorMessage(new Error('boom'), 'Try again.')).toBe('Try again.');
  });
});

describe('serverErrorCode', () => {
  it('keeps the server code through the conversion (AGE_RESTRICTED stays visible)', () => {
    const e = fromAxiosError(axiosErr(403, { error: 'You must be 18', code: 'AGE_RESTRICTED' }));
    expect(e).toBeInstanceOf(ForbiddenError);
    expect(e.code).toBe('FORBIDDEN');
    expect(serverErrorCode(e)).toBe('AGE_RESTRICTED');
    expect(serverErrorCode(axiosErr(403, { code: 'AGE_RESTRICTED' }))).toBe('AGE_RESTRICTED');
  });
});
