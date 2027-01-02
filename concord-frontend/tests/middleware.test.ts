import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Tests for Next.js auth middleware.
 *
 * We test the middleware function directly by constructing
 * NextRequest-like objects and verifying the response.
 */

// Mock NextResponse and NextRequest
const makeMockHeaders = () => {
  const store = new Map<string, string>();
  return { set: vi.fn((k: string, v: string) => store.set(k, v)), get: (k: string) => store.get(k) };
};

const mockRedirect = vi.fn().mockImplementation((url: URL, status?: number) => ({
  type: 'redirect',
  url: url.toString(),
  status,
  headers: makeMockHeaders(),
}));

const mockNext = vi.fn().mockImplementation((_opts?: { request?: { headers?: Headers } }) => ({ type: 'next', headers: makeMockHeaders() }));

vi.mock('next/server', () => ({
  NextResponse: {
    redirect: (url: URL, status?: number) => mockRedirect(url, status),
    next: (opts?: { request?: { headers?: Headers } }) => mockNext(opts),
  },
}));

function makeRequest(pathname: string, cookies: Record<string, string> = {}, headers: Record<string, string> = {}) {
  const parsed = new URL(pathname, 'http://localhost:3000');
  return {
    nextUrl: { pathname: parsed.pathname, search: parsed.search },
    url: parsed.toString(),
    headers: new Headers(headers),
    cookies: {
      has: (name: string) => name in cookies,
      get: (name: string) => cookies[name] ? { value: cookies[name] } : undefined,
    },
  };
}

describe('Auth Middleware', () => {
  let middleware: (req: ReturnType<typeof makeRequest>) => unknown;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    const mod = await import('@/middleware');
    middleware = mod.middleware as typeof middleware;
  });

  describe('tabLabel lens aliases (308)', () => {
    it('redirects /lenses/threads to /lenses/thread', () => {
      middleware(makeRequest('/lenses/threads'));
      expect(mockNext).not.toHaveBeenCalled();
      expect(mockRedirect).toHaveBeenCalledTimes(1);
      const [url, status] = mockRedirect.mock.calls[0];
      expect(url.pathname).toBe('/lenses/thread');
      expect(status).toBe(308);
    });

    it('redirects /lenses/visuals to /lenses/fractal', () => {
      middleware(makeRequest('/lenses/visuals'));
      expect(mockRedirect).toHaveBeenCalledTimes(1);
      const [url, status] = mockRedirect.mock.calls[0];
      expect(url.pathname).toBe('/lenses/fractal');
      expect(status).toBe(308);
    });

    it('leaves temporary aliases on 307', () => {
      middleware(makeRequest('/chat'));
      expect(mockRedirect.mock.calls[0][0].pathname).toBe('/lenses/chat');
      expect(mockRedirect.mock.calls[0][1]).toBe(307);
    });

    it('308s a shelf app name to its home lens (/lenses/writing)', () => {
      middleware(makeRequest('/lenses/writing'));
      expect(mockNext).not.toHaveBeenCalled();
      const [url, status] = mockRedirect.mock.calls[0];
      expect(url.pathname).toBe('/lenses/creative-writing');
      expect(status).toBe(308);
    });

    it('308s a signed-in /lenses/threads visit before the page renders', () => {
      middleware(makeRequest('/lenses/threads', { concord_auth: 'tok' }));
      expect(mockNext).not.toHaveBeenCalled();
      expect(mockRedirect.mock.calls[0][0].pathname).toBe('/lenses/thread');
      expect(mockRedirect.mock.calls[0][1]).toBe(308);
    });
  });

  describe('public paths', () => {
    it('allows / (landing page) without auth', () => {
      middleware(makeRequest('/'));
      expect(mockNext).toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });

    it('allows /login without auth', () => {
      middleware(makeRequest('/login'));
      expect(mockNext).toHaveBeenCalled();
    });

    it('allows /register without auth', () => {
      middleware(makeRequest('/register'));
      expect(mockNext).toHaveBeenCalled();
    });

    it('allows /forgot-password without auth', () => {
      middleware(makeRequest('/forgot-password'));
      expect(mockNext).toHaveBeenCalled();
    });

    it('allows /download without auth or dropping its install query', () => {
      middleware(makeRequest('/download?from=qr&next=%2Fhub'));
      expect(mockNext).toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });

  describe('public prefixes', () => {
    it('allows /api/* requests through', () => {
      middleware(makeRequest('/api/auth/me'));
      expect(mockNext).toHaveBeenCalled();
    });

    it('allows /_next/* static assets through', () => {
      middleware(makeRequest('/_next/static/chunk.js'));
      expect(mockNext).toHaveBeenCalled();
    });

    it('allows /icons/* through', () => {
      middleware(makeRequest('/icons/icon-192x192.svg'));
      expect(mockNext).toHaveBeenCalled();
    });

    it('allows /manifest.json through', () => {
      middleware(makeRequest('/manifest.json'));
      expect(mockNext).toHaveBeenCalled();
    });

    it('allows /godot-client/* through (Web export index.html/.js/.wasm are not covered by STATIC_ASSET_RE)', () => {
      middleware(makeRequest('/godot-client/index.html'));
      expect(mockNext).toHaveBeenCalled();
      mockNext.mockClear();
      middleware(makeRequest('/godot-client/index.wasm'));
      expect(mockNext).toHaveBeenCalled();
      mockNext.mockClear();
      middleware(makeRequest('/godot-client/index.js'));
      expect(mockNext).toHaveBeenCalled();
    });

    it('allows /pyodide/* through (vendored Python runtime .js/.wasm/.zip are not covered by STATIC_ASSET_RE)', () => {
      for (const f of ['pyodide.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) {
        middleware(makeRequest(`/pyodide/v0.26.4/${f}`));
        expect(mockNext).toHaveBeenCalled();
        mockNext.mockClear();
      }
    });

    it('allows /maplibre/* through (vendored MapLibre worker .mjs is not covered by STATIC_ASSET_RE)', () => {
      middleware(makeRequest('/maplibre/maplibre-gl-worker.mjs'));
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(mockNext).toHaveBeenCalled();
    });

    it('allows /unity-client/* through (Unity WebGL index.html/.js/.wasm are not covered by STATIC_ASSET_RE)', () => {
      middleware(makeRequest('/unity-client/index.html'));
      expect(mockNext).toHaveBeenCalled();
      mockNext.mockClear();
      middleware(makeRequest('/unity-client/index.wasm'));
      expect(mockNext).toHaveBeenCalled();
      mockNext.mockClear();
      middleware(makeRequest('/unity-client/index.js'));
      expect(mockNext).toHaveBeenCalled();
    });

    it('lets /lenses/world iframe /unity-client/ (frame-ancestors self, not none)', () => {
      const player = middleware(makeRequest('/unity-client/index.html')) as { headers: { get: (k: string) => string | undefined } };
      expect(player.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'self'");
      expect(player.headers.get('Content-Security-Policy')).not.toContain("frame-ancestors 'none'");

      const app = middleware(makeRequest('/')) as { headers: { get: (k: string) => string | undefined } };
      expect(app.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    });

    it('allows blob: audio so client-rendered Studio songs play inline (INC-127)', () => {
      const app = middleware(makeRequest('/lenses/chat')) as { headers: { get: (k: string) => string | undefined } };
      const media = (app.headers.get('Content-Security-Policy') || '').split(';').map(d => d.trim()).find(d => d.startsWith('media-src')) || '';
      expect(media).toContain('blob:');
      expect(media).toContain('https:');
    });
  });

  // GB-1536 "Enter means Enter" (founder, 2026-11-14): a signed-out visitor
  // guest-passes to /hub and every non-desk lens READ-ONLY in the normal
  // shell, flagged by an x-concord-guest request header that only this
  // middleware may set. Desk-only lenses and every other app route keep the
  // /login redirect. Writes stay gated server-side regardless of this flag.
  const forwarded = (callIdx = 0): Headers | undefined =>
    (mockNext.mock.calls[callIdx]?.[0] as { request?: { headers?: Headers } } | undefined)?.request?.headers;

  describe('protected routes', () => {
    it('guest-passes a signed-out /hub visit with the guest flag, not a redirect', () => {
      middleware(makeRequest('/hub'));
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(mockNext).toHaveBeenCalledTimes(1);
      expect(forwarded()?.get('x-concord-guest')).toBe('1');
    });

    it('guest-passes a signed-out /lenses/chat visit with the guest flag', () => {
      middleware(makeRequest('/lenses/chat'));
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(forwarded()?.get('x-concord-guest')).toBe('1');
    });

    it('keeps the anon-browse flag for signed-out Music/Market only', () => {
      middleware(makeRequest('/lenses/music'));
      expect(forwarded(0)?.get('x-concord-anon-browse')).toBe('1');
      expect(forwarded(0)?.get('x-concord-guest')).toBe('1');
      middleware(makeRequest('/lenses/chat'));
      expect(forwarded(1)?.get('x-concord-anon-browse')).toBeNull();
    });

    it('redirects a signed-out non-lens app route to /login with from param', () => {
      middleware(makeRequest('/messages'));
      expect(mockRedirect).toHaveBeenCalledTimes(1);
      const url = mockRedirect.mock.calls[0][0];
      expect(url.pathname).toBe('/login');
      expect(url.searchParams.get('from')).toBe('/messages');
      expect(mockNext).not.toHaveBeenCalled();
    });

    it.each(['/lenses/admin', '/lenses/admin/users', '/lenses/security', '/lenses/vault', '/lenses/byo-keys'])(
      'never opens desk-only %s to a guest — /login instead',
      (path) => {
        middleware(makeRequest(path));
        expect(mockNext).not.toHaveBeenCalled();
        const url = mockRedirect.mock.calls[0][0];
        expect(url.pathname).toBe('/login');
        expect(url.searchParams.get('from')).toBe(path);
      },
    );

    it('strips a client-supplied guest / anon-browse header (only middleware may mint them)', () => {
      middleware(makeRequest('/hub', { concord_auth: 'jwt-token' }, { 'x-concord-guest': '1', 'x-concord-anon-browse': '1' }));
      expect(mockNext).toHaveBeenCalledTimes(1);
      expect(forwarded()?.get('x-concord-guest')).toBeNull();
      expect(forwarded()?.get('x-concord-anon-browse')).toBeNull();
    });

    it('allows through with concord_auth cookie, without the guest flag', () => {
      middleware(makeRequest('/hub', { concord_auth: 'jwt-token' }));
      expect(mockNext).toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(forwarded()?.get('x-concord-guest')).toBeNull();
    });

    it('allows through with concord_refresh cookie', () => {
      middleware(makeRequest('/lenses/graph', { concord_refresh: 'refresh-token' }));
      expect(mockNext).toHaveBeenCalled();
      expect(forwarded()?.get('x-concord-guest')).toBeNull();
    });

    it('rejects legacy cookie names that are no longer recognised', () => {
      // A legacy cookie is treated as signed-out: desk-only lens → /login,
      // ordinary lens → guest (read-only) pass, never a member pass.
      middleware(makeRequest('/lenses/admin', { 'connect.sid': 'session-id' }));
      expect(mockRedirect).toHaveBeenCalledTimes(1);
      expect(mockRedirect.mock.calls[0][0].pathname).toBe('/login');
      middleware(makeRequest('/lenses/code', { 'connect.sid': 'session-id' }));
      expect(forwarded()?.get('x-concord-guest')).toBe('1');
    });
  });

  describe('no-login ConKay demo', () => {
    it('allows /conkay/demo without auth', () => {
      middleware(makeRequest('/conkay/demo'));
      expect(mockNext).toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });

    it('allows the read-only results pages without auth', () => {
      middleware(makeRequest('/conkay/designs'));
      middleware(makeRequest('/conkay/designs/car'));
      expect(mockNext).toHaveBeenCalledTimes(2);
      expect(mockRedirect).not.toHaveBeenCalled();
    });

    it('does not open other /conkay paths', () => {
      middleware(makeRequest('/conkay/designsx'));
      expect(mockRedirect).toHaveBeenCalled();
    });

    it('renders a logged-out /lenses/conkay visit in guest mode (GB-1536), not the demo bounce or /login', () => {
      middleware(makeRequest('/lenses/conkay'));
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(forwarded()?.get('x-concord-guest')).toBe('1');
    });

    it('lets a signed-in /lenses/conkay visit through to the full workspace', () => {
      middleware(makeRequest('/lenses/conkay', { concord_auth: 'tok' }));
      expect(mockNext).toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });

    it('other non-lens app routes still go to /login when logged out', () => {
      middleware(makeRequest('/conkay-extra'));
      expect(mockRedirect.mock.calls[0][0].toString()).toContain('/login?from=%2Fconkay-extra');
    });
  });

  describe('CSP nonce (security audit 2026-07-30, flipped to enforced same day)', () => {
    it('sets a fully-enforced Content-Security-Policy header on every response', () => {
      const response = middleware(makeRequest('/')) as { headers: { get: (k: string) => string | undefined } };
      const csp = response.headers.get('Content-Security-Policy');
      expect(csp).toBeDefined();
      expect(csp).toContain(`script-src 'self'`);
      expect(csp).toContain('strict-dynamic');
      // Nonces can't cover the `style` HTML attribute (only <style> elements)
      // and this codebase uses React's style={{}} prop pervasively — see the
      // middleware.ts header comment for the full reasoning.
      expect(csp).toContain(`style-src 'self' 'unsafe-inline'`);
      // Monaco is bundled locally in every editor (air-gap hardening), so
      // no CDN origin is allowlisted for styles or fonts.
      expect(csp).toContain(`font-src 'self' data:`);
      expect(csp).not.toMatch(/jsdelivr/);
      expect(csp).not.toMatch(/style-src[^;]*https:/);
      expect(csp).toContain('frame-ancestors');
    });

    it('does not allow the Cloudflare Web Analytics beacon', () => {
      // docs/PRIVACY_POLICY.md: no analytics, no web beacons, no third-party
      // scripts. The edge may still try to inject static.cloudflareinsights.com;
      // this policy must keep refusing it. 'strict-dynamic' would ignore a
      // host allowlist for that parser-inserted tag anyway.
      const response = middleware(makeRequest('/')) as { headers: { get: (k: string) => string | undefined } };
      const csp = response.headers.get('Content-Security-Policy') || '';
      expect(csp).not.toMatch(/cloudflareinsights\.com/);
      const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src')) || '';
      const connectSrc = csp.split(';').find((d) => d.trim().startsWith('connect-src')) || '';
      expect(scriptSrc).not.toMatch(/cloudflareinsights/);
      expect(connectSrc).not.toMatch(/cloudflareinsights/);
    });

    it('covers the two verified external iframe destinations via frame-src', () => {
      const response = middleware(makeRequest('/')) as { headers: { get: (k: string) => string | undefined } };
      const csp = response.headers.get('Content-Security-Policy');
      expect(csp).toContain(`frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com`);
    });

    it('no longer sets the report-only header (flipped to enforced)', () => {
      const response = middleware(makeRequest('/')) as { headers: { get: (k: string) => string | undefined } };
      expect(response.headers.get('Content-Security-Policy-Report-Only')).toBeUndefined();
    });

    // The public-shell allowlist ('/', '/about', '/hub', ...) is
    // nonce-free by design: its inline scripts are authorized by the
    // hash CSP so a shared-cache copy stays valid (pinned in
    // middleware-public-cache.test.ts). Nonce assertions therefore
    // use a non-allowlist page.
    it('embeds a matching nonce in both the CSP header and the x-nonce header', () => {
      const response = middleware(makeRequest('/login')) as { headers: { get: (k: string) => string | undefined } };
      const nonce = response.headers.get('x-nonce');
      expect(nonce).toBeTruthy();
      expect(response.headers.get('Content-Security-Policy')).toContain(`'nonce-${nonce}'`);
    });

    it('generates a fresh nonce per request (never reused)', () => {
      const n1 = (middleware(makeRequest('/login')) as { headers: { get: (k: string) => string | undefined } }).headers.get('x-nonce');
      const n2 = (middleware(makeRequest('/login')) as { headers: { get: (k: string) => string | undefined } }).headers.get('x-nonce');
      expect(n1).toBeTruthy();
      expect(n2).toBeTruthy();
      expect(n1).not.toBe(n2);
    });

    it('drops strict-dynamic on the studio document and keeps it everywhere else', async () => {
      const { scriptSrcForDocument } = await import('@/middleware');
      const studio = middleware(makeRequest('/lenses/studio', { concord_auth: 'tok' })) as { headers: { get: (k: string) => string | undefined } };
      const other = middleware(makeRequest('/lenses/chat', { concord_auth: 'tok' })) as { headers: { get: (k: string) => string | undefined } };
      const studioScript = (studio.headers.get('Content-Security-Policy') || '').split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src')) || '';
      const otherScript = (other.headers.get('Content-Security-Policy') || '').split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src')) || '';
      expect(studioScript).toContain("'self'");
      expect(studioScript).toContain("'nonce-");
      expect(studioScript).toContain("'wasm-unsafe-eval'");
      expect(studioScript).not.toContain('strict-dynamic');
      expect(studioScript).not.toContain('unsafe-inline');
      expect(studioScript).not.toContain('blob:');
      expect(otherScript).toContain('strict-dynamic');
      expect(otherScript).toContain("'nonce-");
      const tokens = (script: string) => script.replace(/^script-src\s*/, '').split(/\s+/);
      const prodStudio = tokens(scriptSrcForDocument('/lenses/studio', 'abc', 'production'));
      const prodOther = tokens(scriptSrcForDocument('/lenses/chat', 'abc', 'production'));
      expect(prodStudio).not.toContain("'unsafe-eval'");
      expect(prodStudio).not.toContain("'strict-dynamic'");
      expect(prodStudio).not.toContain("'unsafe-inline'");
      expect(prodStudio).not.toContain('blob:');
      expect(prodStudio).toContain("'wasm-unsafe-eval'");
      expect(prodStudio).toContain("'self'");
      expect(prodOther).toContain("'strict-dynamic'");
      expect(prodOther).not.toContain("'unsafe-eval'");
      expect(tokens(scriptSrcForDocument('/lenses/studiox', 'abc', 'production'))).toContain("'strict-dynamic'");
    });

    it('sets the CSP on a redirect response too (protected route, no session)', () => {
      // '/hub' is public-shell allowlisted now and no longer redirects;
      // a protected non-lens route still bounces signed-out visitors.
      const response = middleware(makeRequest('/conkay-extra')) as { headers: { get: (k: string) => string | undefined } };
      expect(response.headers.get('Content-Security-Policy')).toBeTruthy();
      expect(response.headers.get('x-nonce')).toBeTruthy();
    });
  });

  describe('config', () => {
    it('exports matcher config', async () => {
      const mod = await import('@/middleware');
      expect(mod.config).toBeDefined();
      expect(mod.config.matcher).toBeInstanceOf(Array);
      expect(mod.config.matcher.length).toBeGreaterThan(0);
    });
  });
});

describe('telling the layout which page this is (link previews)', () => {
  const told = async (path: string, headers: Record<string, string> = {}) => {
    const { middleware } = await import('@/middleware');
    mockNext.mockClear();
    await middleware({ url: `http://localhost:3000${path}`, nextUrl: new URL(`http://localhost:3000${path}`), headers: new Headers(headers), cookies: { has: () => false, get: () => undefined } } as never);
    return mockNext.mock.calls[0]?.[0]?.request?.headers?.get('x-concord-path');
  };
  it('names the page itself, whatever the visitor claims', async () => {
    expect(await told('/lenses/trades?x=1', { 'x-concord-path': '/lenses/admin' })).toBe('/lenses/trades');
    expect(await told('/about')).toBe('/about');
  });
  it('names the app someone is signing in to reach', async () => {
    expect(await told('/login?from=%2Flenses%2Fvault')).toBe('/lenses/vault');
    expect(await told('/login?from=%2Fa%0D%0Ax')).toBe('/a%0D%0Ax');
  });
});
