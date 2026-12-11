/* eslint-disable lensManifest/lens-page-uses-shell -- redirect page: it renders no lens body (router.replace to /lenses/legal); there is no shell to mount. */
'use client';

/**
 * Law — folded into Chambers (2026-12-11, B6).
 *
 * The Law lens no longer has its own workspace: its contract lifecycle,
 * research and analytics live in the Chambers rooms on /lenses/legal.
 * This route stays alive so old links keep working — it redirects to
 * Chambers at the Contracts room. The Law domain stays registered on the
 * server (law.* actions are unchanged); only the page moved.
 */
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

export default function LawLensPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/lenses/legal?room=contracts');
  }, [router]);

  return (
    <main className="flex min-h-full items-center justify-center p-8">
      <p className="text-sm text-zinc-400">
        Law is now part of Chambers — taking you to the Contracts room.{' '}
        <Link href="/lenses/legal?room=contracts" className="text-cyan-300 underline underline-offset-2">
          Continue to Chambers
        </Link>
      </p>
    </main>
  );
}
