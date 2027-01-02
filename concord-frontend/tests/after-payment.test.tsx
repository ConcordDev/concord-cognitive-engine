// A client who pays for a service has no Concord account. Stripe sends them back to us, and that
// page must open without a login; it used to send them to /login.
import { render, screen } from '@testing-library/react';
import { AfterPayment } from '@/components/payment/AfterPayment';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const makeMockHeaders = () => {
  const store = new Map<string, string>();
  return { set: vi.fn((k: string, v: string) => store.set(k, v)), get: (k: string) => store.get(k) };
};
const mockRedirect = vi.fn().mockImplementation((url: URL, status?: number) => ({
  type: 'redirect', url: url.toString(), status, headers: makeMockHeaders(),
}));
const mockNext = vi.fn().mockImplementation((_opts?: { request?: { headers?: Headers } }) => ({ type: 'next', headers: makeMockHeaders() }));
vi.mock('next/server', () => ({
  NextResponse: {
    redirect: (url: URL, status?: number) => mockRedirect(url, status),
    next: (opts?: { request?: { headers?: Headers } }) => mockNext(opts),
  },
}));

function makeRequest(pathname: string, cookies: Record<string, string> = {}) {
  return {
    nextUrl: { pathname, search: '', clone: () => new URL(`http://localhost:3000${pathname}`) },
    url: `http://localhost:3000${pathname}`,
    headers: new Headers(),
    cookies: {
      has: (name: string) => name in cookies,
      get: (name: string) => (cookies[name] ? { value: cookies[name] } : undefined),
    },
  };
}

describe('after paying for a service', () => {
  beforeEach(() => vi.clearAllMocks());
  it.each(['/payment/done', '/payment/stopped'])('%s opens with no account', async (path) => {
    const { middleware } = (await import('@/middleware')) as unknown as { middleware: (r: unknown) => unknown };
    await middleware(makeRequest(path));
    expect(mockRedirect).not.toHaveBeenCalled();
  });
  it('a private page still asks for a login', async () => {
    const { middleware } = (await import('@/middleware')) as unknown as { middleware: (r: unknown) => unknown };
    await middleware(makeRequest('/settings'));
    expect(mockRedirect).toHaveBeenCalled();
  });
  it('says what happened, and claims nothing it cannot see', () => {
    const { unmount } = render(<AfterPayment how="done" />);
    expect(screen.getByRole('heading', { name: 'Thank you' })).toBeTruthy();
    expect(screen.getByText(/Some bank payments take a few days/)).toBeTruthy();
    unmount();
    render(<AfterPayment how="stopped" />);
    expect(screen.getByRole('heading', { name: 'Nothing was charged' })).toBeTruthy();
  });
});
