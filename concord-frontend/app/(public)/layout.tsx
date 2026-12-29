/**
 * Static public shell — its own root layout, separate from the
 * dynamic app segments. No headers, no cookies: these routes
 * prerender nonce-free so the exact allowlist can be shared-cached
 * at the edge under a hash CSP (see middleware.ts).
 */
export const dynamic = 'force-static';

export { default, metadata, viewport } from '@/components/shell/PublicRootLayout';
