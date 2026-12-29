import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Cache headers for HTML.
 *
 * Every page carries a per-request CSP nonce, so no HTML response may
 * enter a shared cache: a cached copy would hand every later visitor
 * the same nonce. All page and redirect responses are private/no-store
 * with a Vary covering cookie, Authorization, and RSC variants.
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
  search = '',
) {
  return {
    nextUrl: { pathname, search, origin: 'http://localhost:3000', clone: () => new URL(`http://localhost:3000${pathname}${search}`) },
    url: `http://localhost:3000${pathname}${search}`,
    method,
    headers: new Headers(headers),
    cookies: {
      has: (name: string) => name in cookies,
      get: (name: string) => (cookies[name] ? { value: cookies[name] } : undefined),
    },
  };
}

type MockResponse = { status?: number; headers: { get: (k: string) => string | undefined } };

describe('middleware public HTML caching', () => {
  let middleware: (req: ReturnType<typeof makeRequest>) => MockResponse | Promise<MockResponse>;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const mod = await import('@/middleware');
    middleware = mod.middleware as typeof middleware;
  });

  it.each(['/', '/about', '/hub', '/proof', '/legal/terms', '/legal/not-a-real-page'])(
    'never shared-caches nonce HTML at %s, even logged out',
    async (pathname) => {
      const res = await middleware(makeRequest(pathname));
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(res.headers.get('vary')).toContain('Cookie');
      expect(res.headers.get('vary')).toContain('Authorization');
      expect(res.headers.get('vary')).toContain('Next-Router-Segment-Prefetch');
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

  it('does not public-cache RSC, segment-prefetch, ?_rsc, or non-GET requests', async () => {
    for (const headers of [
      { rsc: '1' },
      { 'next-router-prefetch': '1' },
      { 'next-router-segment-prefetch': '/__PAGE__' },
      { 'next-router-state-tree': '%5B%22%22%5D' },
    ]) {
      const res = await middleware(makeRequest('/about', {}, headers));
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
    const queryRsc = await middleware(makeRequest('/about', {}, {}, 'GET', '?_rsc=abc123'));
    expect(queryRsc.headers.get('cache-control')).toBe('private, no-store');
    const post = await middleware(makeRequest('/about', {}, {}, 'POST'));
    expect(post.headers.get('cache-control')).toBe('private, no-store');
  });

  it.each(['/signup', '/explore', '/lenses/threads'])(
    '308 redirect from %s carries private/no-store cache headers',
    async (pathname) => {
      const res = await middleware(makeRequest(pathname));
      expect(res.status).toBe(308);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(res.headers.get('vary')).toContain('Cookie');
      expect(res.headers.get('vary')).toContain('Authorization');
    },
  );

  it('leaves API and static-asset caching to their own handlers', async () => {
    const api = await middleware(makeRequest('/api/auth/me'));
    expect(api.headers.get('cache-control')).toBeUndefined();
    const asset = await middleware(makeRequest('/logo.svg'));
    expect(asset.headers.get('cache-control')).toBeUndefined();
  });
});
