import '../../app/globals.css';
import '../../app/always-dark.css';
import { Providers } from '@/components/Providers';
import RefCapture from '@/components/RefCapture';
import type { Metadata, Viewport } from 'next';
import { DM_Sans, JetBrains_Mono, Source_Serif_4 } from 'next/font/google';
import { headers } from 'next/headers';
import { AnonBrowseProvider } from '@/lib/anon-browse';
import { ANON_BROWSE_HEADER } from '@/lib/anon-browse-constants';
import { GuestProvider, GuestAuthProvider } from '@/lib/guest';
import { GUEST_HEADER } from '@/lib/guest-constants';
import { PAGE_PATH_HEADER } from '@/lib/page-path';
import { APP_LINES, SITE_CARD, appAt, cardFor, pageNameAt } from '@/lib/shell/app-lines';

/**
 * Self-hosted fonts via next/font — no render-blocking @import in globals.css.
 * DM Sans is the body + display face; JetBrains Mono is the code face.
 * Exposed as CSS variables so globals.css `--font-*` tokens + tailwind
 * `font-sans`/`font-mono` resolve to the same locally-served files.
 */
const dmSans = DM_Sans({
  subsets: ['latin'],
  variable: '--font-dm-sans',
  display: 'swap',
});
const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

/**
 * Source Serif 4 — TheVault's serif (museum wall label / certificate stock).
 *
 * Chosen against the brief's "print it on paper in 2050 and it still feels
 * appropriate" test. It is a transitional serif in the Fournier/Baskerville
 * lineage — a historical model, so it can never read as trendy — but drawn
 * by Frank Grießhaber for Adobe with no era-specific mannerisms, and
 * engineered for BOTH screen text and print. Its large-ish x-height and open
 * counters hold up at the small caption sizes real museum labels use, where
 * a Garamond revival goes thin and antiquarian. The variable weight axis
 * (200–900) is what lets the Vault build hierarchy out of weight and space
 * instead of color, which is required when the palette is grayscale + one
 * accent.
 *
 * Exposed as `--font-vault-serif`; tailwind maps it to `font-vault` (a
 * distinct key — it deliberately does NOT touch `font-serif`, see
 * tailwind.config.js). Loading it here rather than in the lens keeps it on
 * the same self-hosted, preload-optimized next/font path as the other two.
 */
const sourceSerif = Source_Serif_4({
  subsets: ['latin'],
  variable: '--font-vault-serif',
  display: 'swap',
  /**
   * `preload: false` is deliberate and load-bearing — it is the difference
   * between this being additive and being a regression. next/font preloads by
   * default, which would emit a `<link rel="preload">` for this face on EVERY
   * page: 264 lenses paying download + preload-priority cost for a face that
   * exactly one of them renders. Declaring it here (rather than inside the
   * lens) still buys the self-hosting, the CSS-variable plumbing, and the
   * automatic no-layout-shift fallback metrics; opting out of preload keeps
   * the cost on the lens that actually uses it. DM Sans and JetBrains Mono
   * keep their default preload — they ARE used platform-wide.
   */
  preload: false,
});

/**
 * App root layout — Server Component.
 * Client-side providers (QueryClient, AppShell) are in <Providers>.
 * Fixes FE-002: root layout no longer forces entire tree into client mode.
 */

export const siteMetadata: Metadata = {
  title: {
    default: 'Concord — Everything you need. Bring your agent.',
    template: '%s | Concord OS',
  },
  description:
    'Make music, design, code, run real engineering checks, and get everyday work done under one free account. Bring your own AI agent to work alongside you. Free, no ads, no subscriptions.',
  keywords: [
    'creators',
    'verifiable AI',
    'engineering calculations',
    'beam deflection',
    'hand check',
    'FEA',
    'reproducible results',
    'concord',
  ],
  authors: [{ name: 'Concord OS' }],
  creator: 'Concord OS',
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/favicon.ico' },
      { url: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://concord-os.org'),
  openGraph: {
    type: 'website',
    locale: 'en_US',
    siteName: 'Concord OS',
    title: 'Concord — Everything you need. Bring your agent.',
    description:
      'Make music, design, code, run real engineering checks, and get everyday work done under one free account. Bring your own AI agent to work alongside you. Free, no ads, no subscriptions.',
    images: [
      {
        url: SITE_CARD,
        width: 1200,
        height: 630,
        alt: 'Concord — Everything you need. Bring your agent.',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Concord — Everything you need. Bring your agent.',
    description:
      'Make music, design, code, run real engineering checks, and get everyday work done under one free account. Bring your own AI agent to work alongside you. Free, no ads, no subscriptions.',
    images: [SITE_CARD],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
};

/** A link to an app is shared as that app: its own name, line and picture. */
export async function generateMetadata(): Promise<Metadata> {
  const path = (await headers()).get(PAGE_PATH_HEADER), app = appAt(path);
  if (!path || !app) return siteMetadata;
  const title = `${app.name} on Concord`, description = APP_LINES[app.id], alt = `${app.name}. ${description}`;
  return {
    ...siteMetadata,
    title: { default: `${pageNameAt(path) ?? app.name} | Concord OS`, template: '%s | Concord OS' },
    description,
    openGraph: { type: 'website', locale: 'en_US', siteName: 'Concord OS', url: path, title, description, images: [{ url: cardFor(app), width: 1200, height: 630, alt }] },
    twitter: { card: 'summary_large_image', title, description, images: [{ url: cardFor(app), alt }] },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  interactiveWidget: 'resizes-content',
};

export const rootFontClasses = `dark ${dmSans.variable} ${jetbrainsMono.variable} ${sourceSerif.variable}`;

/**
 * Root layout for every non-public segment. Each top-level segment
 * re-exports this as its own root layout (multiple root layouts), so
 * the static (public) group can have a separate nonce-free root.
 * Reading headers() here keeps these routes dynamic, which the
 * per-request CSP nonce requires.
 */
export default async function AppRootLayout({ children }: { children: React.ReactNode }) {
  // Reading the per-request CSP nonce here (set by middleware.ts) is what
  // actually matters, independent of whether this file interpolates it
  // into markup: calling headers() forces this layout into dynamic
  // rendering, which a per-request nonce requires (a statically-generated
  // page can't carry one). Next.js's own inline bootstrap scripts pick the
  // nonce up automatically from the incoming CSP header at render time.
  const requestHeaders = await headers();
  const anonBrowse = requestHeaders.get(ANON_BROWSE_HEADER) === '1';
  // GB-1536: the middleware-minted guest flag, same pattern as anon-browse.
  const guest = requestHeaders.get(GUEST_HEADER) === '1';

  return (
    <html
      lang="en"
      className={rootFontClasses}
    >
      <head>
        {/* iOS Smart App Banner — surfaces the native app on /dtu/, /quest/,
            /event/, /listing/ pages and deep-links into the matching screen. */}
        <meta name="apple-itunes-app" content="app-id=concordapp, app-argument=https://concord-os.org" />
        {/* Android Chrome equivalent: rel=alternate hints to the OS that a
            native app exists. The actual deep link is owned by the asset
            statements file at /.well-known/assetlinks.json. */}
        <link rel="alternate" href="android-app://org.concord.app" />
      </head>
      <body className="min-h-screen bg-lattice-void">
        <AnonBrowseProvider value={anonBrowse}>
          <GuestProvider value={guest}>
            <GuestAuthProvider>
              <RefCapture />
              <Providers>{children}</Providers>
            </GuestAuthProvider>
          </GuestProvider>
        </AnonBrowseProvider>
      </body>
    </html>
  );
}
