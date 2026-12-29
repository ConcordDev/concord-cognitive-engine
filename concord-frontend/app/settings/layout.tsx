/**
 * Root layout for this segment (multiple root layouts): the dynamic
 * app shell, re-exported. The static (public) group has its own
 * nonce-free root; every other segment keeps the per-request nonce
 * root in components/shell/AppRootLayout.tsx.
 */
export { default, generateMetadata, viewport } from '@/components/shell/AppRootLayout';
