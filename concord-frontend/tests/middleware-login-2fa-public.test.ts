// FIX-settings-005 (completion) pin: /login/2fa must be reachable WITHOUT a
// session cookie — the challenge id arrives via ?challenge= and the session
// is only set by that page's verify call. On the pristine tree the auth
// middleware redirects it to /login, so the challenge page can never render
// and a member who enables 2FA is locked out at their next sign-in.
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

describe('middleware: /login/2fa is public', () => {
  let middleware: (req: ReturnType<typeof makeRequest>) => unknown;
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const mod = await import('@/middleware');
    middleware = mod.middleware as typeof middleware;
  });

  it('passes an unauthenticated /login/2fa request through instead of redirecting to /login', () => {
    middleware(makeRequest('/login/2fa'));
    const redirectedToLogin = mockRedirect.mock.calls.some(([url]) => (url as URL).pathname === '/login');
    expect(redirectedToLogin).toBe(false);
    expect(mockNext).toHaveBeenCalled();
  });
});
