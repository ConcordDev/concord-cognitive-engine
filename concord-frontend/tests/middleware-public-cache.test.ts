import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Edge-cache headers for logged-out public HTML.
 *
 * Only allowlisted marketing/read-only pages may receive a public
 * Cache-Control, and only without a session cookie or Authorization
 * header. Authenticated, login, token, and user-specific pages are
 * private/no-store.
 */

const makeMockHeaders = () => {
  const store = new Map<string, string>();
  return {
    set: vi.fn((k: string, v: string) => store.set(k.toLowerCase(), v)),
    get: (k: string) => store.get(k.toLowerCase()),
  };
};

const mockRedirect = vi.fn().mockImplementation((url: URL, status?: number) => ({
  type: 'redirect',
  url: url.toString(),
  status,
  headers: makeMockHeaders(),
}));

const mockNext = vi.fn().mockImplementation((_opts?: { request?: { headers?: Headers } }) => ({
  type: 'next',
  headers: makeMockHeaders(),
}));

const mockRewrite = vi.fn().mockImplementation((url: URL, opts?: { status?: number }) => ({
  type: 'rewrite',
  url: url.toString(),
  status: opts?.status,
  headers: makeMockHeaders(),
}));

vi.mock('next/server', () => ({
  NextResponse: {
    redirect: (url: URL, status?: number) => mockRedirect(url, status),
    next: (opts?: { request?: { headers?: Headers } }) => mockNext(opts),
    rewrite: (url: URL, opts?: { status?: number }) => mockRewrite(url, opts),
  },
}));

function makeRequest(
  pathname: string,
  cookies: Record<string, string> = {},
  headers: Record<string, string> = {},
  method = 'GET',
) {
  return {
    nextUrl: { pathname, origin: 'http://localhost:3000', clone: () => new URL(`http://localhost:3000${pathname}`) },
    url: `http://localhost:3000${pathname}`,
    method,
    headers: new Headers(headers),
    cookies: {
      has: (name: string) => name in cookies,
      get: (name: string) => (cookies[name] ? { value: cookies[name] } : undefined),
    },
  };
}

type MockResponse = { headers: { get: (k: string) => string | undefined } };

describe('middleware public HTML caching', () => {
  let middleware: (req: ReturnType<typeof makeRequest>) => MockResponse | Promise<MockResponse>;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const mod = await import('@/middleware');
    middleware = mod.middleware as typeof middleware;
  });

  it.each(['/', '/about', '/hub', '/proof', '/legal/terms'])(
    'edge-caches logged-out %s',
    async (pathname) => {
      const res = await middleware(makeRequest(pathname));
      expect(res.headers.get('cache-control')).toBe(
        'public, s-maxage=60, stale-while-revalidate=300',
      );
      expect(res.headers.get('vary')).toContain('Cookie');
    },
  );

  it.each(['/', '/about', '/hub', '/proof', '/legal/terms'])(
    'never public-caches %s with a session cookie',
    async (pathname) => {
      const res = await middleware(makeRequest(pathname, { concord_auth: 'tok' }));
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    },
  );

  it('never public-caches with a refresh cookie or Authorization header', async () => {
    const refresh = await middleware(makeRequest('/about', { concord_refresh: 'tok' }));
    expect(refresh.headers.get('cache-control')).toBe('private, no-store');
    const bearer = await middleware(makeRequest('/about', {}, { authorization: 'Bearer tok' }));
    expect(bearer.headers.get('cache-control')).toBe('private, no-store');
  });

  it.each(['/login', '/register', '/forgot-password', '/reset-password', '/onboarding/confirm-age'])(
    'keeps %s private/no-store even logged out',
    async (pathname) => {
      const res = await middleware(makeRequest(pathname));
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    },
  );

  it.each([
    '/conkay/demo',
    '/conkay/designs',
    '/verify',
    '/lenses/music',
    '/profile/someone',
    '/share/chat/token123',
    '/meet/token123',
    '/lenses/settings',
  ])('leaves unsure/user-specific page %s uncached', async (pathname) => {
    const res = await middleware(makeRequest(pathname, { concord_auth: 'tok' }));
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('does not public-cache RSC payloads or non-GET requests', async () => {
    const rsc = await middleware(makeRequest('/about', {}, { rsc: '1' }));
    expect(rsc.headers.get('cache-control')).toBe('private, no-store');
    const post = await middleware(makeRequest('/about', {}, {}, 'POST'));
    expect(post.headers.get('cache-control')).toBe('private, no-store');
  });

  it('leaves API and static-asset caching to their own handlers', async () => {
    const api = await middleware(makeRequest('/api/auth/me'));
    expect(api.headers.get('cache-control')).toBeUndefined();
    const asset = await middleware(makeRequest('/logo.svg'));
    expect(asset.headers.get('cache-control')).toBeUndefined();
  });
});
