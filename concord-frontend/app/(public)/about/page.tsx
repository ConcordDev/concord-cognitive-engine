/**
 * The previous marketing homepage (domain
 * lenses, receipts, cognitive architecture), kept reachable here after `/`
 * became the minimal splash. Public (see middleware PUBLIC_PATHS) and
 * rendered without app chrome (AppShell STANDALONE_PREFIXES).
 */

import type { Metadata } from 'next';
import { LandingPage } from '@/components/landing/LandingPage';

export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'About Concord',
  description:
    'Make music, design, code, run real engineering checks, and get everyday work done under one free account. Bring your own AI agent to work alongside you. Free, no ads, no subscriptions.',
  alternates: {
    canonical: '/about',
  },
};

export default function AboutPage() {
  return <LandingPage />;
}
