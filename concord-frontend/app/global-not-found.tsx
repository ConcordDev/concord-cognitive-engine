import './globals.css';
import './always-dark.css';
import Link from 'next/link';
import { rootFontClasses } from '@/components/shell/AppRootLayout';

/**
 * Global 404 for unmatched routes. With multiple root layouts there
 * is no single layout to compose a 404 from, so this renders the
 * full document itself (experimental.globalNotFound in
 * next.config.js). Segment-level notFound() still uses
 * app/not-found.tsx inside that segment's root layout.
 */
export default function GlobalNotFound() {
  return (
    <html lang="en" className={rootFontClasses}>
      <body className="min-h-screen bg-lattice-void">
        <div className="flex flex-col items-center justify-center min-h-screen bg-lattice-void text-white px-4">
          <div className="text-center max-w-md">
            <div className="w-16 h-16 mx-auto mb-6 rounded-2xl bg-gradient-to-br from-purple-500/30 to-blue-500/30 border border-purple-500/30 flex items-center justify-center">
              <span className="text-3xl font-bold text-purple-400">?</span>
            </div>
            <h1 className="text-4xl font-bold mb-2">404</h1>
            <h2 className="text-lg text-gray-400 mb-6">Page not found</h2>
            <p className="text-sm text-gray-400 mb-8">
              The page you are looking for does not exist or has been moved.
            </p>
            <Link
              href="/"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-purple-500/20 border border-purple-500/30 text-purple-300 hover:bg-purple-500/30 transition-colors text-sm font-medium"
            >
              Go to Dashboard
            </Link>
          </div>
        </div>
      </body>
    </html>
  );
}
