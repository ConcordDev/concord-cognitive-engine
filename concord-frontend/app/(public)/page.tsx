/**
 * Canonical entry point (`/`).
 *
 * Logged-out visitors can create an account, sign in or explore as a guest.
 * The welcome screen and quote of the day are server-rendered inside
 * #ssr-landing so it is the first paint (and what crawlers see).
 *
 * Signed-in visitors never see it: middleware.ts 307s `/` to `/hub` when a
 * session cookie is present, and HomeClient still runs its client-side
 * session probe (httpOnly session without the `concord_entered` flag ->
 * /hub) and its returning-user checks, exactly as before. In `landing="ssr"`
 * mode HomeClient leaves the splash in place for first-time visitors
 * instead of swapping in the old marketing LandingPage, which now lives at
 * /about.
 */

import type { Metadata } from 'next';
import { HomeClient } from '@/components/home/HomeClient';
import { SplashHome } from '@/components/splash/SplashHome';
import { quoteForDate } from '@/lib/splash/daily-quotes';

// Static public shell: prerendered once per build, never regenerated at run
// time. Its inline scripts are allowed by hashes taken at build time
// (lib/public-csp-hashes.json); a regenerated page has different inline data,
// which the browser then refuses to run. The quote is corrected to the
// visitor's date on the client (see DailyQuoteFigure).
export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'Concord — Everything you need. Bring your agent.',
  description:
    'Make music, design, code, run real engineering checks, and get everyday work done under one free account. Bring your own AI agent to work alongside you. Free, no ads, no subscriptions.',
  alternates: {
    canonical: '/',
  },
};

export default function HomePage() {
  const quote = quoteForDate(new Date());

  return (
    <>
      <div id="ssr-landing">
        <SplashHome quote={quote} />
      </div>

      {/* Auth redirects + returning-user dashboard; keeps the splash for new visitors. */}
      <HomeClient landing="ssr" />
    </>
  );
}
