import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Edge-cache headers for HTML.
 *
 * The exact public allowlist renders nonce-free from the static
 * (public) route group, so an anonymous GET/HEAD with no query and no
 * RSC/prefetch markers may enter a shared cache under a hash CSP.
 * Every other shape — auth/refresh cookie, Authorization, RSC family,
 * any query, non-GET/HEAD, redirect, non-allowlist page — stays
 * private/no-store, and non-allowlist pages keep the nonce CSP.
 */

const PUBLIC_CACHE_CONTROL =
  'public, max-age=0, s-maxage=60, stale-while-revalidate=300';
const ALLOWLIST = [
  '/',
  '/about',
  '/hub',
  '/proof',
  '/legal/terms',
  '/legal/privacy',
  '/legal/cookies',
  '/legal/acceptable-use',
  '/legal/ai-disclosure',
  '/legal/dmca',
  '/legal/security',
];

const makeMockHeaders = () => {
  const store = new Map<string, string>();
  return {
    set: vi.fn((k: string, v: string) => store.set(k.toLowerCase(), v)),
    get: (k: string) => store.get(k.toLowerCase()),
    has: (k: string) => store.has(k.toLowerCase()),
    delete: vi.fn((k: string) => store.delete(k.toLowerCase())),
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

type MockResponse = {
  status?: number;
  headers: { get: (k: string) => string | undefined };
};

describe('middleware public HTML caching', () => {
  let middleware: (req: ReturnType<typeof makeRequest>) => MockResponse | Promise<MockResponse>;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const mod = await import('@/middleware');
    middleware = mod.middleware as typeof middleware;
  });

  it.each(ALLOWLIST)(
    'shared-caches anonymous %s under a hash CSP with no nonce',
    async (pathname) => {
      const res = await middleware(makeRequest(pathname));
      expect(res.headers.get('cache-control')).toBe(PUBLIC_CACHE_CONTROL);
      const csp = res.headers.get('content-security-policy') || '';
      expect(csp).toContain("script-src 'self' 'sha256-");
      expect(csp).toContain("'strict-dynamic'");
      expect(csp).toContain("script-src-elem 'self' 'sha256-");
      expect(csp).not.toContain('nonce-');
      expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
      expect(res.headers.get('x-nonce')).toBeUndefined();
      for (const part of [
        'Cookie',
        'Authorization',
        'RSC',
        'Next-Router-State-Tree',
        'Next-Router-Prefetch',
        'Next-Router-Segment-Prefetch',
      ]) {
        expect(res.headers.get('vary')).toContain(part);
      }
    },
  );

  it('shared-caches HEAD on the allowlist', async () => {
    const res = await middleware(makeRequest('/about', {}, {}, 'HEAD'));
    expect(res.headers.get('cache-control')).toBe(PUBLIC_CACHE_CONTROL);
  });

  it.each(ALLOWLIST)(
    'never public-caches %s with a session cookie',
    async (pathname) => {
      const res = await middleware(makeRequest(pathname, { concord_auth: 'tok' }));
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    },
  );

  it('never public-caches with a refresh cookie or Authorization header', async () => {
    const refresh = await middleware(makeRequest('/about', { concord_refresh: 'tok' }));
    expect(refresh.headers.get('cache-control')).toBe('private, no-store');
    const bearer = await middleware(
      makeRequest('/about', {}, { authorization: 'Bearer x' }),
    );
    expect(bearer.headers.get('cache-control')).toBe('private, no-store');
    // The static shell is identical either way, so its CSP stays the
    // hash policy even when the response itself is private.
    expect(bearer.headers.get('content-security-policy')).toContain("'sha256-");
    expect(bearer.headers.get('x-nonce')).toBeUndefined();
  });

  it('does not public-cache RSC, prefetch, segment, state-tree, query, or non-GET/HEAD', async () => {
    for (const headers of [
      { rsc: '1' },
      { 'next-router-prefetch': '1' },
      { 'next-router-segment-prefetch': '/__PAGE__' },
      { 'next-router-state-tree': '%5B%22%22%5D' },
    ]) {
      const res = await middleware(makeRequest('/about', {}, headers));
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
    for (const search of ['?_rsc=abc123', '?utm_source=x', '?view=explore']) {
      const res = await middleware(makeRequest('/hub', {}, {}, 'GET', search));
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const res = await middleware(makeRequest('/about', {}, {}, method));
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
  });

  it.each([
    '/legal/not-a-real-page',
    '/legal',
    '/login',
    '/register',
    '/forgot-password',
    '/reset-password',
    '/onboarding/confirm-age',
    '/conkay/demo',
    '/verify',
    '/lenses/music',
    '/profile/someone',
    '/share/chat/token123',
    '/meet/token123',
    '/lenses/settings',
    '/proof/some-token',
  ])('keeps non-allowlist page %s private with a nonce CSP', async (pathname) => {
    const res = await middleware(makeRequest(pathname));
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const csp = res.headers.get('content-security-policy') || '';
    expect(csp).toContain("'nonce-");
    expect(res.headers.get('x-nonce')).toBeTruthy();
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

  it('authed / redirects to /hub private, never public', async () => {
    const res = await middleware(makeRequest('/', { concord_auth: 'tok' }));
    expect(res.status).toBe(307);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('leaves API and static-asset caching to their own handlers', async () => {
    const api = await middleware(makeRequest('/api/auth/me'));
    expect(api.headers.get('cache-control')).toBeUndefined();
    const asset = await middleware(makeRequest('/logo.svg'));
    expect(asset.headers.get('cache-control')).toBeUndefined();
  });
});
