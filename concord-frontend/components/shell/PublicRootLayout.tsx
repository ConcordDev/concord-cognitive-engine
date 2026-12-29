import '../../app/globals.css';
import '../../app/always-dark.css';
import type { Metadata } from 'next';
import { Providers } from '@/components/Providers';
import { AnonBrowseProvider } from '@/lib/anon-browse';
import { GuestAuthProvider } from '@/lib/guest';
import { rootFontClasses, siteMetadata, viewport } from './AppRootLayout';
import { PublicGuestProvider } from './PublicGuestProvider';

export { viewport };

export const metadata: Metadata = siteMetadata;

/**
 * Root layout for the static public shell — the exact allowlist in
 * app/(public) (/, /about, /hub, /proof, /legal/*).
 *
 * This layout reads no headers and no cookies, so these routes
 * prerender once and render identically for every visitor: no
 * per-request CSP nonce in the markup, which is what lets a shared
 * edge cache store them under the hash CSP in middleware.ts.
 * Anything visitor-specific (guest vs signed-in) resolves on the
 * client after mount; see PublicGuestProvider.
 */
export default function PublicRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={rootFontClasses}>
      <head>
        <meta name="apple-itunes-app" content="app-id=concordapp, app-argument=https://concord-os.org" />
        <link rel="alternate" href="android-app://org.concord.app" />
      </head>
      <body className="min-h-screen bg-lattice-void">
        <AnonBrowseProvider value={false}>
          <PublicGuestProvider>
            <GuestAuthProvider>
              <Providers>{children}</Providers>
            </GuestAuthProvider>
          </PublicGuestProvider>
        </AnonBrowseProvider>
      </body>
    </html>
  );
}
