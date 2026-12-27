/**
 * Pages a logged-out visitor may stay on. The API client consults this before
 * turning a 401 into a /login redirect: a public page that makes a
 * signed-in-only call (e.g. the ConKay showcase's lens/run probe) must keep
 * showing its public content, not bounce the visitor to sign-in.
 *
 * Every entry must also be public in middleware.ts (PUBLIC_PATHS /
 * PUBLIC_PREFIXES) — tests/public-pages-sync.test.ts holds the two together.
 * The client's old inline list had drifted to six entries, so /conkay/designs
 * ("No account needed") sent every logged-out visitor to /login.
 */
export const PUBLIC_PAGE_PATHS: readonly string[] = [
  '/',
  '/about',
  '/conkay/demo',
  '/conkay/designs',
  '/verify',
  '/proof',
  '/login',
  '/login/2fa',
  '/register',
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/onboarding/confirm-age',
  '/onboarding/brain-mode',
];

export const PUBLIC_PAGE_PREFIXES: readonly string[] = [
  '/conkay/designs/',
  '/legal/',
  '/dtu/',
  '/ar/view/',
  '/profile/',
  // Calendar booking + invite links: a guest with no account books or
  // RSVPs here; a background 401 must not bounce them to /login.
  '/meet/',
  '/invite/',
  '/e/',
  '/w/',
];

/** Pages opened from a link somebody was sent. They open straight in, with no Concord title card first. */
export const SHARED_LINK = /^\/(e|book|card|dtu|give|invite|meet|portal|share|shared|shop|sign|w|welding-portal|conkay\/designs)\//;

export function isPublicPagePath(pathname: string): boolean {
  return PUBLIC_PAGE_PATHS.includes(pathname) || PUBLIC_PAGE_PREFIXES.some((p) => pathname.startsWith(p));
}
